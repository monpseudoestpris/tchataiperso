"use client";

import {
  AlertTriangle,
  Archive,
  Check,
  GitMerge,
  Link2,
  RefreshCw,
  Sprout,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { BrainRichText } from "@/lib/brain-rich-text";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import {
  applyBrainPatch,
  dismissBrainPatch,
  fetchBrainGardener,
  fetchBrainNote,
  mergeBrainOrphan,
  scanBrainGardener,
  updateBrainNote,
  type BrainGardenerState,
  type BrainNoteSummary,
} from "@/lib/brain-api";
import styles from "./brain-studio.module.css";

export interface BrainGardenerPanelProps {
  notes: BrainNoteSummary[];
  onOpenNote: (noteId: string) => void;
  onMutated: (toastMsg: string) => Promise<void>;
}

export function BrainGardenerPanel({ notes, onOpenNote, onMutated }: BrainGardenerPanelProps) {
  const [state, setState] = useState<BrainGardenerState | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const { isOffline } = useOfflineMode();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [customTargetByOrphan, setCustomTargetByOrphan] = useState<Record<string, string>>({});

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchBrainGardener();
      setState(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de charger le Jardinier.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchBrainGardener(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setState(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Impossible de charger le Jardinier.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const handleScan = async () => {
    if (scanning) return;
    setScanning(true);
    setError(null);
    try {
      const res = await scanBrainGardener(180);
      setState(res);
      await onMutated(
        res.created_patches
          ? `${res.created_patches} nouvelle(s) proposition(s) détectée(s) par le Jardinier.`
          : "Analyse terminée : aucune nouvelle contradiction ni note froide détectée.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'analyse du Jardinier.");
    } finally {
      setScanning(false);
    }
  };

  const handleApplyPatch = async (patchId: string) => {
    if (busyKey) return;
    setBusyKey(patchId);
    try {
      await applyBrainPatch(patchId);
      await loadState();
      await onMutated("Proposition validée et enregistrée sous Git.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'appliquer la proposition.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleDismissPatch = async (patchId: string) => {
    if (busyKey) return;
    setBusyKey(patchId);
    try {
      await dismissBrainPatch(patchId);
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'ignorer la proposition.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleLinkOrphan = async (orphanId: string, targetId: string) => {
    const target = notes.find((n) => n.note_id === targetId);
    if (!target || busyKey) return;
    setBusyKey(orphanId);
    try {
      const detail = await fetchBrainNote(orphanId);
      const nextBody = `${detail.body.trimEnd()}\n\nVoir aussi : [[${target.title}]]\n`;
      await updateBrainNote(orphanId, {
        body: nextBody,
        commit_message: `Jardinier : reliée à ${target.title}`,
      });
      await loadState();
      await onMutated(`Note reliée à « ${target.title} ».`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la liaison.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleMergeOrphan = async (orphanId: string, targetId: string) => {
    if (!targetId || busyKey) return;
    setBusyKey(orphanId);
    try {
      const res = await mergeBrainOrphan(orphanId, targetId);
      await loadState();
      await onMutated(`Fusionnée sans perte dans « ${res.target_title} ».`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la fusion.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleCompostOrphan = async (orphanId: string) => {
    if (busyKey) return;
    setBusyKey(orphanId);
    try {
      await updateBrainNote(orphanId, {
        status: "archive",
        folder: "Archives",
        commit_message: "Jardinier : mise au compost",
      });
      await loadState();
      await onMutated("Note orpheline déplacée au compost.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de composter cette note.");
    } finally {
      setBusyKey(null);
    }
  };

  const patches = state?.patches ?? [];
  const orphans = state?.orphan_trio ?? [];

  return (
    <div className={styles.fluxList}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <p className={styles.modeSubtitle} style={{ margin: 0 }}>
          Détecte les contradictions avec vos anciennes notes, propose le compost des notes froides et présente 3 notes isolées à relier ou fusionner.
        </p>
        <button
          type="button"
          className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
          onClick={() => void handleScan()}
          disabled={scanning || isOffline}
          title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span>{scanning ? "Inspection en cours…" : "Lancer l'inspection"}</span>
        </button>
      </div>

      {error && <div className={styles.modalError}>{error}</div>}

      {/* 1. Propositions Patch-Only (Contradictions & Compost) */}
      <section className={styles.fluxList} aria-label="Propositions du Jardinier">
        <p className={styles.sectionLabel} style={{ margin: "6px 0 0" }}>
          Propositions à valider ({loading ? "…" : patches.length})
        </p>
        {patches.length === 0 && !loading ? (
          <p className={styles.wikiEmpty}>
            Aucune contradiction ni proposition de compost en attente. Cliquez sur « Lancer l&apos;inspection » pour analyser le coffre.
          </p>
        ) : (
          patches.map((p) => {
            const isContradiction = p.source_kind === "contradiction";
            const isBusy = busyKey === p.id;
            return (
              <article key={p.id} className={styles.fluxCard}>
                <div className={styles.fluxCardMain}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span
                      className={styles.relBadge}
                      style={
                        isContradiction
                          ? { color: "#dc2626", background: "color-mix(in srgb, #dc2626 12%, transparent)" }
                          : undefined
                      }
                    >
                      {isContradiction ? (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <AlertTriangle size={11} aria-hidden="true" /> Contradiction
                        </span>
                      ) : (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <Archive size={11} aria-hidden="true" /> Compost proposé
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      className={styles.fluxCardTitle}
                      onClick={() => onOpenNote(p.note_id)}
                    >
                      {p.title}
                    </button>
                  </div>
                  <p className={styles.linkContext} style={{ margin: "2px 0 0" }}>
                    <BrainRichText text={p.rationale} />
                  </p>
                </div>

                <div className={styles.fluxCardActions}>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    disabled={isBusy}
                    onClick={() => void handleDismissPatch(p.id)}
                  >
                    <X size={13} aria-hidden="true" />
                    <span>Ignorer</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
                    disabled={isBusy}
                    onClick={() => void handleApplyPatch(p.id)}
                  >
                    <Check size={13} aria-hidden="true" />
                    <span>Valider</span>
                  </button>
                </div>
              </article>
            );
          })
        )}
      </section>

      {/* 2. Trio hebdomadaire de notes orphelines */}
      <section className={styles.fluxList} aria-label="3 notes orphelines à traiter">
        <p className={styles.sectionLabel} style={{ margin: "10px 0 0" }}>
          3 notes isolées (sans aucun lien) ({orphans.length})
        </p>
        {orphans.length === 0 && !loading ? (
          <div className={styles.emptyState} style={{ padding: "24px 12px" }}>
            <Sprout size={22} className={styles.inboxIcon} aria-hidden="true" />
            <p className={styles.emptyDesc}>Aucune note isolée : toutes vos notes actives sont reliées !</p>
          </div>
        ) : (
          orphans.map((o) => {
            const pickedTarget = customTargetByOrphan[o.note_id] ?? o.suggested_target?.note_id ?? "";
            const isBusy = busyKey === o.note_id;
            const otherNotes = notes.filter((n) => n.note_id !== o.note_id && n.status !== "archive");
            return (
              <article key={o.note_id} className={styles.fluxCard}>
                <div className={styles.fluxCardMain}>
                  <button
                    type="button"
                    className={styles.fluxCardTitle}
                    onClick={() => onOpenNote(o.note_id)}
                  >
                    {o.title}
                  </button>
                  <div className={styles.fluxCardMeta}>
                    <span>{o.folder || "Racine"}</span>
                    {o.suggested_target && (
                      <span>
                        · Proche de « {o.suggested_target.title} » ({o.suggested_target.similarity_pct} %)
                      </span>
                    )}
                  </div>
                </div>

                <div className={styles.fluxCardActions}>
                  {otherNotes.length > 0 && (
                    <>
                      <select
                        className={styles.propSelect}
                        style={{ width: "auto", maxWidth: 190, fontSize: "0.75rem", padding: "3px 7px" }}
                        value={pickedTarget}
                        aria-label={`Choisir la note cible pour ${o.title}`}
                        onChange={(e) =>
                          setCustomTargetByOrphan((prev) => ({ ...prev, [o.note_id]: e.target.value }))
                        }
                      >
                        <option value="">Cible…</option>
                        {otherNotes.map((cand) => (
                          <option key={cand.note_id} value={cand.note_id}>
                            {cand.title}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        className={styles.ghostIconBtn}
                        disabled={!pickedTarget || isBusy}
                        onClick={() => void handleLinkOrphan(o.note_id, pickedTarget)}
                        title="Relier à la note sélectionnée"
                      >
                        <Link2 size={13} aria-hidden="true" />
                        <span>Relier</span>
                      </button>

                      <button
                        type="button"
                        className={styles.ghostIconBtn}
                        disabled={!pickedTarget || isBusy}
                        onClick={() => void handleMergeOrphan(o.note_id, pickedTarget)}
                        title="Fusionner le contenu dans la note cible et archiver celle-ci"
                      >
                        <GitMerge size={13} aria-hidden="true" />
                        <span>Fusionner</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    className={styles.ghostIconBtn}
                    disabled={isBusy}
                    onClick={() => void handleCompostOrphan(o.note_id)}
                  >
                    <Archive size={13} aria-hidden="true" />
                    <span>Compost</span>
                  </button>
                </div>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
