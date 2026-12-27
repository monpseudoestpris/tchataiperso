"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, ChevronDown, LoaderCircle, RotateCcw, Save, Sparkles, Zap } from "lucide-react";
import { api, errorMessage, type Config, type Model } from "@/lib/api";
import { ModelModal } from "@/components/model-modal";
import {
  fetchAdminModelsConfig,
  resetAdminModelsConfig,
  saveAdminModelsConfig,
  type AdminModelOption,
  type AdminModelsConfig,
  type AdminTaskMeta,
} from "@/lib/admin-usage-api";
import styles from "./admin-usage-dashboard.module.css";

function formatModelCostBadge(opt: AdminModelOption | undefined): string {
  if (!opt || (opt.input_eur_1m === 0 && opt.output_eur_1m === 0)) {
    return "";
  }
  const inStr = opt.input_eur_1m.toFixed(2).replace(".", ",");
  const outStr = opt.output_eur_1m.toFixed(2).replace(".", ",");
  return `${inStr} € / ${outStr} €`;
}

function modelSupportsReasoning(modelId: string, catalogOpt?: Model): boolean {
  const low = (modelId || "").trim().toLowerCase();
  if (!low) return false;
  if (
    low.includes("flash-lite") ||
    low.includes("-tts") ||
    low.includes("-image") ||
    low.includes("embedding") ||
    low.includes("gpt-4o-mini")
  ) {
    return false;
  }
  if (catalogOpt) {
    if (catalogOpt.reasoning === true) return true;
    if (catalogOpt.supported_parameters?.includes("reasoning_effort")) return true;
    if (catalogOpt.reasoning === false) return false;
  }
  return (
    low.includes("gemini-4") ||
    low.includes("gemini-helium") ||
    low.includes("gemini-3") ||
    low.includes("gemini-2.5-pro") ||
    low.includes("gemini-2.5-flash") ||
    low.includes("reasoner") ||
    low.includes("thinking") ||
    /\b(o1|o3|o4|r1)\b/.test(low)
  );
}

type PickerTarget = {
  kind: "tier" | "task";
  key: string;
  label: string;
};

export function AdminModelsConfigTab() {
  const [config, setConfig] = useState<AdminModelsConfig | null>(null);
  const [tiersDraft, setTiersDraft] = useState<Record<string, string>>({});
  const [tasksDraft, setTasksDraft] = useState<Record<string, string>>({});
  const [tierReasoningDraft, setTierReasoningDraft] = useState<Record<string, string>>({});
  const [taskReasoningDraft, setTaskReasoningDraft] = useState<Record<string, string>>({});
  const [rateDraft, setRateDraft] = useState("0.92");
  const [catalogModels, setCatalogModels] = useState<Model[]>([]);
  const [serverDefaultModel, setServerDefaultModel] = useState<string>("");
  const [pickerTarget, setPickerTarget] = useState<PickerTarget | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadCatalogModels = useCallback(async (forceRefresh = false) => {
    try {
      const cfg = await api<Config>(forceRefresh ? "/config?refresh_models=true" : "/config");
      if (Array.isArray(cfg.models)) setCatalogModels(cfg.models);
      if (cfg.default_model) setServerDefaultModel(cfg.default_model);
    } catch {
      // Fallback sur config.available_models si /config échoue
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setLoading(true);
      setError("");
    });
    Promise.all([fetchAdminModelsConfig(), api<Config>("/config").catch(() => null)])
      .then(([data, appCfg]) => {
        if (!active) return;
        setConfig(data);
        setTiersDraft({ ...data.tiers });
        setTasksDraft({ ...data.tasks });
        setTierReasoningDraft({ ...(data.tier_reasoning ?? {}) });
        setTaskReasoningDraft({ ...(data.task_reasoning ?? {}) });
        setRateDraft(String(data.usd_to_eur));
        if (appCfg && Array.isArray(appCfg.models)) {
          setCatalogModels(appCfg.models);
          setServerDefaultModel(appCfg.default_model || "");
        }
      })
      .catch(reason => {
        if (active) setError(errorMessage(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const hasChanges = useMemo(() => {
    if (!config) return false;
    if (Math.abs(Number(rateDraft) - config.usd_to_eur) > 1e-5) return true;
    for (const [k, v] of Object.entries(tiersDraft)) {
      if (config.tiers[k] !== v) return true;
    }
    for (const [k, v] of Object.entries(tasksDraft)) {
      if (config.tasks[k] !== v) return true;
    }
    for (const [k, v] of Object.entries(tierReasoningDraft)) {
      if ((config.tier_reasoning?.[k] ?? "auto") !== v) return true;
    }
    for (const [k, v] of Object.entries(taskReasoningDraft)) {
      if ((config.task_reasoning?.[k] ?? "auto") !== v) return true;
    }
    return false;
  }, [config, tiersDraft, tasksDraft, tierReasoningDraft, taskReasoningDraft, rateDraft]);

  const groupedTasks = useMemo(() => {
    const groups = new Map<string, AdminTaskMeta[]>();
    for (const item of config?.task_catalog ?? []) {
      const list = groups.get(item.group) ?? [];
      list.push(item);
      groups.set(item.group, list);
    }
    return Array.from(groups.entries());
  }, [config?.task_catalog]);

  const availableById = useMemo(() => {
    const map = new Map<string, AdminModelOption>();
    for (const opt of config?.available_models ?? []) {
      map.set(opt.id, opt);
    }
    return map;
  }, [config?.available_models]);

  const modalModels = useMemo<Model[]>(() => {
    const byId = new Map<string, Model>();
    for (const m of catalogModels) {
      byId.set(m.id, m);
    }
    for (const opt of config?.available_models ?? []) {
      if (!byId.has(opt.id)) {
        const provider = opt.id.includes("/") ? opt.id.split("/")[0] : "google";
        byId.set(opt.id, {
          id: opt.id,
          name: opt.label || opt.id,
          vision: opt.id.includes("gemini"),
          provider,
          prompt_price_1m: opt.input_eur_1m > 0 ? opt.input_eur_1m : undefined,
          completion_price_1m: opt.output_eur_1m > 0 ? opt.output_eur_1m : undefined,
        });
      }
    }
    return Array.from(byId.values());
  }, [catalogModels, config?.available_models]);

  const catalogById = useMemo(() => {
    const map = new Map<string, Model>();
    for (const m of modalModels) map.set(m.id, m);
    return map;
  }, [modalModels]);

  const activePickerModel = useMemo(() => {
    if (!pickerTarget) return "";
    return pickerTarget.kind === "tier"
      ? (tiersDraft[pickerTarget.key] ?? "")
      : (tasksDraft[pickerTarget.key] ?? "");
  }, [pickerTarget, tiersDraft, tasksDraft]);

  function renderModelPickerButton(kind: "tier" | "task", key: string, label: string, currentVal: string) {
    const adminOpt = availableById.get(currentVal);
    const catalogOpt = catalogById.get(currentVal);
    const displayName = adminOpt?.label || catalogOpt?.name || currentVal || "Choisir un modèle…";
    const costBadge = formatModelCostBadge(adminOpt);
    return (
      <button
        type="button"
        className={styles.selectInput}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          textAlign: "left",
          cursor: "pointer",
          padding: "7px 10px",
        }}
        aria-label={`Choisir le modèle pour ${label}`}
        title={`${displayName} (${currentVal}) — cliquer pour ouvrir le sélecteur complet`}
        onClick={() => setPickerTarget({ kind, key, label })}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0, flex: 1 }}>
          <Sparkles size={13} style={{ flexShrink: 0, opacity: 0.75 }} aria-hidden="true" />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 600 }}>
            {displayName}
          </span>
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          {costBadge && (
            <span
              style={{
                fontSize: 11,
                color: "var(--ink-muted)",
                fontVariantNumeric: "tabular-nums",
                whiteSpace: "nowrap",
              }}
            >
              {costBadge}
            </span>
          )}
          <ChevronDown size={14} style={{ opacity: 0.7 }} aria-hidden="true" />
        </span>
      </button>
    );
  }

  async function handleSave() {
    setSaving(true);
    setError("");
    setNotice("");
    const parsedRate = Number(rateDraft.replace(",", "."));
    if (!Number.isFinite(parsedRate) || parsedRate < 0.1 || parsedRate > 5.0) {
      setError("Le taux USD → EUR doit être un nombre entre 0,10 et 5,00.");
      setSaving(false);
      return;
    }
    try {
      const updated = await saveAdminModelsConfig({
        tiers: tiersDraft,
        tasks: tasksDraft,
        tier_reasoning: tierReasoningDraft,
        task_reasoning: taskReasoningDraft,
        usd_to_eur: parsedRate,
      });
      setConfig(updated);
      setTiersDraft({ ...updated.tiers });
      setTasksDraft({ ...updated.tasks });
      setTierReasoningDraft({ ...(updated.tier_reasoning ?? {}) });
      setTaskReasoningDraft({ ...(updated.task_reasoning ?? {}) });
      setRateDraft(String(updated.usd_to_eur));
      setNotice("Affectation enregistrée dans ai_models.yaml et appliquée immédiatement à chaud.");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const updated = await resetAdminModelsConfig();
      setConfig(updated);
      setTiersDraft({ ...updated.tiers });
      setTasksDraft({ ...updated.tasks });
      setTierReasoningDraft({ ...(updated.tier_reasoning ?? {}) });
      setTaskReasoningDraft({ ...(updated.task_reasoning ?? {}) });
      setRateDraft(String(updated.usd_to_eur));
      setNotice("Configuration réinitialisée aux 4 paliers recommandés.");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSaving(false);
    }
  }

  function applyEcoPreset() {
    if (!config) return;
    const nextTasks: Record<string, string> = { ...tasksDraft };
    const nextTaskReasoning: Record<string, string> = { ...taskReasoningDraft };
    for (const item of config.task_catalog) {
      if (item.key === "courses_stt") continue;
      if (item.key === "summary" || item.key === "search_query" || item.key === "web_search_decision") {
        nextTasks[item.key] = "google/gemini-3.5-flash-lite";
        nextTaskReasoning[item.key] = "minimal";
      } else {
        nextTasks[item.key] = "google/gemini-3.8-flash";
        nextTaskReasoning[item.key] = "low";
      }
    }
    setTasksDraft(nextTasks);
    setTaskReasoningDraft(nextTaskReasoning);
    setNotice("Préréglage Ultra-Éco (Flash + réflexion faible/minimale) appliqué au brouillon — cliquez sur Enregistrer.");
  }

  if (loading) {
    return (
      <div className={styles.emptyState}>
        <LoaderCircle size={16} className="spin" /> Chargement de <code>ai_models.yaml</code>…
      </div>
    );
  }

  return (
    <div className={styles.shell}>
      <div className={styles.filterBar} style={{ justifyContent: "space-between" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600 }}>
            Taux 1 $ =
            <input
              type="text"
              inputMode="decimal"
              className={styles.dateInput}
              style={{ width: 68, textAlign: "right" }}
              value={rateDraft}
              onChange={e => setRateDraft(e.target.value)}
            />
            €
          </label>
          <button type="button" className={styles.actionBtn} onClick={applyEcoPreset} disabled={saving}>
            <Zap size={13} />
            Tout en Éco (Flash)
          </button>
          <button type="button" className={styles.actionBtn} onClick={() => void handleReset()} disabled={saving}>
            <RotateCcw size={13} />
            Défauts recommandés
          </button>
        </div>

        <button
          type="button"
          className={styles.actionBtn}
          disabled={saving || !hasChanges}
          onClick={() => void handleSave()}
          style={
            hasChanges
              ? { background: "var(--action-bg)", color: "var(--action-ink)", borderColor: "var(--action-bg)" }
              : undefined
          }
        >
          {saving ? <LoaderCircle size={13} className="spin" /> : <Save size={13} />}
          Enregistrer à chaud
        </button>
      </div>

      {config && !config.writable && (
        <p className="auth-message is-error" role="alert">
          Le fichier <code>{config.config_path || "ai_models.yaml"}</code> est actuellement monté en lecture seule.
          Relancez <code>./scripts/start.sh restart</code> pour appliquer le montage en écriture.
        </p>
      )}
      {error && (
        <p className="auth-message is-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            margin: 0,
            padding: "9px 12px",
            borderRadius: 10,
            fontSize: 12.5,
            background: "var(--status-success-bg)",
            color: "var(--status-success-ink)",
            border: "1px solid var(--status-success-border)",
          }}
        >
          <CheckCircle2 size={15} />
          {notice}
        </p>
      )}

      {/* Paliers globaux */}
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Palier global</th>
              <th>Rôle</th>
              <th style={{ width: "36%" }}>Modèle affecté</th>
              <th style={{ width: "170px" }}>Réflexion</th>
            </tr>
          </thead>
          <tbody>
            {(config?.tier_catalog ?? []).map(tier => {
              const currentVal = tiersDraft[tier.key] ?? "";
              const currentEffort = tierReasoningDraft[tier.key] ?? "auto";
              const changed =
                config?.tiers[tier.key] !== currentVal ||
                (config?.tier_reasoning?.[tier.key] ?? "auto") !== currentEffort;
              return (
                <tr key={tier.key}>
                  <td>
                    <strong>{tier.label}</strong>{" "}
                    {changed && <span className={styles.badgePremium}>Modifié</span>}
                  </td>
                  <td style={{ color: "var(--ink-secondary)" }}>{tier.description}</td>
                  <td>
                    {renderModelPickerButton("tier", tier.key, tier.label, currentVal)}
                  </td>
                  <td>
                    {modelSupportsReasoning(currentVal, catalogById.get(currentVal)) ? (
                      <select
                        className={styles.selectInput}
                        style={{ width: "100%" }}
                        aria-label={`Réflexion pour le palier ${tier.label}`}
                        value={currentEffort}
                        onChange={e => setTierReasoningDraft(prev => ({ ...prev, [tier.key]: e.target.value }))}
                      >
                        {(config?.reasoning_options ?? []).map(opt => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span
                        style={{ fontSize: 12, color: "var(--ink-muted)", fontStyle: "italic" }}
                        title="Ce modèle ne supporte pas le paramètre de réflexion (ignoré automatiquement)."
                      >
                        Sans réflexion
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Affectations par domaine / tâche */}
      {groupedTasks.map(([groupName, items]) => (
        <div key={groupName} className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th style={{ width: "24%" }}>{groupName}</th>
                <th>Description</th>
                <th style={{ width: "36%" }}>Modèle affecté</th>
                <th style={{ width: "170px" }}>Réflexion</th>
              </tr>
            </thead>
            <tbody>
              {items.map(task => {
                const currentVal = tasksDraft[task.key] ?? "";
                const currentEffort = taskReasoningDraft[task.key] ?? "auto";
                const changed =
                  config?.tasks[task.key] !== currentVal ||
                  (config?.task_reasoning?.[task.key] ?? "auto") !== currentEffort;
                return (
                  <tr key={task.key}>
                    <td>
                      <div>
                        <strong>{task.label}</strong>{" "}
                        {changed && <span className={styles.badgePremium}>Modifié</span>}
                      </div>
                      <small className={styles.mono} style={{ color: "var(--ink-muted)" }}>
                        {task.key}
                      </small>
                    </td>
                    <td style={{ color: "var(--ink-secondary)" }}>{task.description}</td>
                    <td>
                      {renderModelPickerButton("task", task.key, task.label, currentVal)}
                    </td>
                    <td>
                      {task.key !== "courses_stt" && modelSupportsReasoning(currentVal, catalogById.get(currentVal)) ? (
                        <select
                          className={styles.selectInput}
                          style={{ width: "100%" }}
                          aria-label={`Réflexion pour ${task.label}`}
                          value={currentEffort}
                          onChange={e => setTaskReasoningDraft(prev => ({ ...prev, [task.key]: e.target.value }))}
                        >
                          {(config?.reasoning_options ?? []).map(opt => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span
                          style={{ fontSize: 12, color: "var(--ink-muted)", fontStyle: "italic" }}
                          title="Ce modèle ne supporte pas le paramètre de réflexion (ignoré automatiquement)."
                        >
                          Sans réflexion
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}

      <p className={styles.footerNote}>
        Fichier source : <code>{config?.config_path || "ai_models.yaml"}</code>. Toute modification est prise en
        compte instantanément par le backend sur les prochains appels IA, sans redémarrage.
      </p>

      {pickerTarget &&
        typeof document !== "undefined" &&
        createPortal(
          <div style={{ position: "fixed", inset: 0, zIndex: 10100 }}>
            <ModelModal
              currentModel={activePickerModel}
              models={modalModels}
              serverDefaultModel={serverDefaultModel}
              onSelectModel={mid => {
                if (pickerTarget.kind === "tier") {
                  setTiersDraft(prev => ({ ...prev, [pickerTarget.key]: mid }));
                } else {
                  setTasksDraft(prev => ({ ...prev, [pickerTarget.key]: mid }));
                }
                setPickerTarget(null);
              }}
              onClose={() => setPickerTarget(null)}
              onRefreshModels={() => loadCatalogModels(true)}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
