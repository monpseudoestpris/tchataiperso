"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, LoaderCircle, RotateCcw, Save, Zap } from "lucide-react";
import { errorMessage } from "@/lib/api";
import {
  fetchAdminModelsConfig,
  resetAdminModelsConfig,
  saveAdminModelsConfig,
  type AdminModelOption,
  type AdminModelsConfig,
  type AdminTaskMeta,
} from "@/lib/admin-usage-api";
import styles from "./admin-usage-dashboard.module.css";

function formatModelOptionLabel(opt: AdminModelOption): string {
  if (opt.input_eur_1m === 0 && opt.output_eur_1m === 0) {
    return `${opt.label} (${opt.id})`;
  }
  const inStr = opt.input_eur_1m.toFixed(2).replace(".", ",");
  const outStr = opt.output_eur_1m.toFixed(2).replace(".", ",");
  return `${opt.label} — ${inStr} € / ${outStr} € (1M tok)`;
}

export function AdminModelsConfigTab() {
  const [config, setConfig] = useState<AdminModelsConfig | null>(null);
  const [tiersDraft, setTiersDraft] = useState<Record<string, string>>({});
  const [tasksDraft, setTasksDraft] = useState<Record<string, string>>({});
  const [rateDraft, setRateDraft] = useState("0.92");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setLoading(true);
      setError("");
    });
    fetchAdminModelsConfig()
      .then(data => {
        if (!active) return;
        setConfig(data);
        setTiersDraft({ ...data.tiers });
        setTasksDraft({ ...data.tasks });
        setRateDraft(String(data.usd_to_eur));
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
    return false;
  }, [config, tiersDraft, tasksDraft, rateDraft]);

  const groupedTasks = useMemo(() => {
    const groups = new Map<string, AdminTaskMeta[]>();
    for (const item of config?.task_catalog ?? []) {
      const list = groups.get(item.group) ?? [];
      list.push(item);
      groups.set(item.group, list);
    }
    return Array.from(groups.entries());
  }, [config?.task_catalog]);

  const knownModelIds = useMemo(
    () => new Set((config?.available_models ?? []).map(m => m.id)),
    [config?.available_models],
  );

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
        usd_to_eur: parsedRate,
      });
      setConfig(updated);
      setTiersDraft({ ...updated.tiers });
      setTasksDraft({ ...updated.tasks });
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
    for (const item of config.task_catalog) {
      if (item.key === "courses_stt") continue;
      if (item.key === "summary" || item.key === "search_query" || item.key === "web_search_decision") {
        nextTasks[item.key] = "google/gemini-3.5-flash-lite";
      } else {
        nextTasks[item.key] = "google/gemini-3.8-flash";
      }
    }
    setTasksDraft(nextTasks);
    setNotice("Préréglage Ultra-Éco appliqué au brouillon — cliquez sur Enregistrer pour activer.");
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
              <th style={{ width: "44%" }}>Modèle affecté</th>
            </tr>
          </thead>
          <tbody>
            {(config?.tier_catalog ?? []).map(tier => {
              const currentVal = tiersDraft[tier.key] ?? "";
              const changed = config?.tiers[tier.key] !== currentVal;
              return (
                <tr key={tier.key}>
                  <td>
                    <strong>{tier.label}</strong>{" "}
                    {changed && <span className={styles.badgePremium}>Modifié</span>}
                  </td>
                  <td style={{ color: "var(--ink-secondary)" }}>{tier.description}</td>
                  <td>
                    <select
                      className={styles.selectInput}
                      style={{ width: "100%" }}
                      aria-label={`Modèle pour le palier ${tier.label}`}
                      value={currentVal}
                      onChange={e => setTiersDraft(prev => ({ ...prev, [tier.key]: e.target.value }))}
                    >
                      {!knownModelIds.has(currentVal) && currentVal && (
                        <option value={currentVal}>{currentVal}</option>
                      )}
                      {(config?.available_models ?? []).map(opt => (
                        <option key={opt.id} value={opt.id}>
                          {formatModelOptionLabel(opt)}
                        </option>
                      ))}
                    </select>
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
                <th style={{ width: "28%" }}>{groupName}</th>
                <th>Description</th>
                <th style={{ width: "44%" }}>Modèle affecté</th>
              </tr>
            </thead>
            <tbody>
              {items.map(task => {
                const currentVal = tasksDraft[task.key] ?? "";
                const changed = config?.tasks[task.key] !== currentVal;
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
                      <select
                        className={styles.selectInput}
                        style={{ width: "100%" }}
                        aria-label={`Modèle pour ${task.label}`}
                        value={currentVal}
                        onChange={e => setTasksDraft(prev => ({ ...prev, [task.key]: e.target.value }))}
                      >
                        {!knownModelIds.has(currentVal) && currentVal && (
                          <option value={currentVal}>{currentVal}</option>
                        )}
                        {(config?.available_models ?? []).map(opt => (
                          <option key={opt.id} value={opt.id}>
                            {formatModelOptionLabel(opt)}
                          </option>
                        ))}
                      </select>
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
    </div>
  );
}
