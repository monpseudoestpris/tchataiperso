"use client";

import { GitBranch, Plus, RefreshCw, RotateCcw } from "lucide-react";
import { useState } from "react";
import type { BrainConnections, BrainGitCommit, BrainNoteSummary } from "@/lib/brain-api";
import { BrainRichText } from "@/lib/brain-rich-text";
import styles from "./brain-studio.module.css";

export interface BrainInspectorDrawerProps {
  activeNoteId: string;
  notes: BrainNoteSummary[];
  connections: BrainConnections | null;
  connectionsBusy: boolean;
  commits: BrainGitCommit[];
  onRefreshConnections: () => void;
  onInsertLink: (title: string, relation?: string, commonTheme?: string) => void;
  onOpenNote: (noteId: string) => void;
  onRestoreCommit: (sha: string) => Promise<void>;
}

export function BrainInspectorDrawer({
  activeNoteId,
  notes,
  connections,
  connectionsBusy,
  commits,
  onRefreshConnections,
  onInsertLink,
  onOpenNote,
  onRestoreCommit,
}: BrainInspectorDrawerProps) {
  const [manualLinkTarget, setManualLinkTarget] = useState("");
  const [manualLinkRel, setManualLinkRel] = useState("references");
  const [manualLinkTheme, setManualLinkTheme] = useState("");

  return (
    <aside className={styles.connectionsDrawer}>
      <div>
        <p className={styles.sectionLabel}>Lier manuellement</p>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <select
            className={styles.propSelect}
            value={manualLinkTarget}
            onChange={(e) => setManualLinkTarget(e.target.value)}
            aria-label="Choisir une note à relier"
          >
            <option value="">Choisir une note…</option>
            {notes
              .filter((n) => n.note_id !== activeNoteId)
              .map((n) => (
                <option key={n.note_id} value={n.title}>
                  {n.title}
                </option>
              ))}
          </select>
          <input
            type="text"
            className={styles.propInput}
            style={{ width: "100%" }}
            value={manualLinkTheme}
            onChange={(e) => setManualLinkTheme(e.target.value)}
            placeholder="Thème commun (optionnel, ex. finance)"
            aria-label="Thème commun"
          />
          <div style={{ display: "flex", gap: 6 }}>
            <select
              className={styles.propSelect}
              style={{ flex: 1 }}
              value={manualLinkRel}
              onChange={(e) => setManualLinkRel(e.target.value)}
              aria-label="Type de lien"
            >
              <option value="references">Référence</option>
              <option value="depends_on">Dépend de</option>
              <option value="contradicts">Contredit</option>
              <option value="precedes">Précède</option>
              <option value="causes">Cause</option>
              <option value="improves">Améliore</option>
            </select>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
              style={{ minHeight: 30, padding: "4px 10px" }}
              disabled={!manualLinkTarget}
              onClick={() => {
                if (!manualLinkTarget) return;
                onInsertLink(manualLinkTarget, manualLinkRel, manualLinkTheme);
                setManualLinkTarget("");
                setManualLinkTheme("");
              }}
            >
              <Plus size={13} aria-hidden="true" />
              <span>Lier</span>
            </button>
          </div>
        </div>
      </div>

      <div>
        <div className={styles.sectionLabel}>
          <span>3 notes les plus proches</span>
          <button
            type="button"
            className={styles.ghostIconBtn}
            style={{ padding: "2px 6px", minHeight: 22, fontSize: "0.72rem" }}
            onClick={onRefreshConnections}
            disabled={connectionsBusy}
            title="Relancer la recherche de connexions sur le contenu actuel"
          >
            <RefreshCw size={11} aria-hidden="true" />
            <span>{connectionsBusy ? "Analyse…" : "Actualiser"}</span>
          </button>
        </div>
        {!connections || connections.similar.length === 0 ? (
          <p className={styles.wikiEmpty}>
            Aucune note proche détectée (créez au moins 2 notes avec du texte puis cliquez sur Actualiser).
          </p>
        ) : (
          <div className={styles.noteList}>
            {connections.similar.map((sim) => (
              <div key={sim.note_id} className={styles.commitCard}>
                <button
                  type="button"
                  className={styles.tableLink}
                  style={{ textAlign: "left" }}
                  onClick={() => onOpenNote(sim.note_id)}
                >
                  {sim.title}
                </button>
                {sim.excerpt && (
                  <span className={styles.linkContext}>
                    <BrainRichText text={sim.excerpt} />
                  </span>
                )}
                <div className={styles.commitMeta}>
                  <span>{sim.folder || "Racine"}</span>
                  <button
                    type="button"
                    className={styles.ghostIconBtn}
                    style={{ padding: "2px 6px", minHeight: 22 }}
                    onClick={() => onInsertLink(sim.title)}
                  >
                    <Plus size={11} aria-hidden="true" />
                    <span>Relier</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <p className={styles.sectionLabel}>Rétro-liens ({connections?.backlinks.length ?? 0})</p>
        {!connections || connections.backlinks.length === 0 ? (
          <p className={styles.wikiEmpty}>Aucune note ne cite cette page.</p>
        ) : (
          <div className={styles.noteList}>
            {connections.backlinks.map((bl, idx) => (
              <button
                key={`${bl.source_note_id}-${idx}`}
                type="button"
                className={styles.linkCard}
                onClick={() => onOpenNote(bl.source_note_id)}
              >
                <span className={styles.linkCardHeader}>{bl.source_title}</span>
                {bl.context && (
                  <span className={styles.linkContext}>
                    <BrainRichText text={bl.context} />
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      <div>
        <p className={styles.sectionLabel}>
          <span>Versions Git ({commits.length})</span>
          <GitBranch size={12} aria-hidden="true" />
        </p>
        <div className={styles.noteList}>
          {commits.slice(0, 8).map((c) => (
            <div key={c.sha} className={styles.commitCard}>
              <div className={styles.commitMsg}>{c.message}</div>
              <div className={styles.commitMeta}>
                <span>{c.timestamp.slice(0, 16).replace("T", " ")}</span>
                <button
                  type="button"
                  className={styles.ghostIconBtn}
                  style={{ padding: "2px 6px", minHeight: 22 }}
                  onClick={() => void onRestoreCommit(c.sha)}
                >
                  <RotateCcw size={11} aria-hidden="true" />
                  <span>Restaurer</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}
