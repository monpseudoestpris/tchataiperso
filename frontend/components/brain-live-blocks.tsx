"use client";

import { useEffect, useMemo, useState } from "react";
import { ChatDiagramBlock } from "@/components/diagrams/ChatDiagramBlock";
import { diagramKindFromLang, type DiagramKind } from "@/lib/diagrams/diagram-registry";
import {
  runBrainCalc,
  runBrainQuery,
  type BrainCalcResult,
  type BrainQueryResult,
} from "@/lib/brain-api";
import styles from "./brain-views.module.css";

interface ExtractedBlock {
  kind: "query" | "calc";
  code: string;
}

interface ExtractedDiagramBlock {
  kind: DiagramKind;
  code: string;
}

export interface BrainLiveBlocksProps {
  body: string;
  onOpenNote: (noteId: string) => void;
}

export function BrainLiveBlocks({ body, onOpenNote }: BrainLiveBlocksProps) {
  const { blocks, diagramBlocks } = useMemo(() => {
    const found: ExtractedBlock[] = [];
    const diagrams: ExtractedDiagramBlock[] = [];
    const regex = /```([a-z0-9_-]+)\s*\n([\s\S]*?)```/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(body)) !== null) {
      const lang = (m[1] ?? "").toLowerCase();
      const code = (m[2] ?? "").trim();
      if (!code) continue;
      if ((lang === "query" || lang === "calc") && found.length < 6) {
        found.push({ kind: lang, code });
      } else {
        const dKind = diagramKindFromLang(lang);
        if (dKind && diagrams.length < 6) {
          diagrams.push({ kind: dKind, code });
        }
      }
    }
    return { blocks: found, diagramBlocks: diagrams };
  }, [body]);

  const [results, setResults] = useState<
    Array<{ kind: "query" | "calc"; query?: BrainQueryResult; calc?: BrainCalcResult; error?: string }>
  >([]);

  useEffect(() => {
    if (blocks.length === 0) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void Promise.all(
        blocks.map(async (blk) => {
          try {
            if (blk.kind === "query") {
              const res = await runBrainQuery(blk.code, controller.signal);
              return { kind: "query" as const, query: res };
            }
            const res = await runBrainCalc(blk.code, controller.signal);
            return { kind: "calc" as const, calc: res };
          } catch (err) {
            return {
              kind: blk.kind,
              error: err instanceof Error ? err.message : "Erreur d'évaluation",
            };
          }
        }),
      ).then((out) => {
        if (!controller.signal.aborted) setResults(out);
      });
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [blocks]);

  if (blocks.length === 0 && diagramBlocks.length === 0) return null;

  return (
    <div className={styles.liveBlocksBar} aria-label="Blocs dynamiques et schémas évalués">
      {diagramBlocks.map((diag, idx) => (
        <div key={`diag-${diag.kind}-${idx}`} className={styles.liveBlockCard}>
          <ChatDiagramBlock kind={diag.kind} source={diag.code} compact />
        </div>
      ))}
      {results.map((item, idx) => (
        <div key={`${item.kind}-${idx}`} className={styles.liveBlockCard}>
          <div className={styles.liveBlockTitle}>
            <span>{item.kind === "query" ? "Requête Dataview" : "Calcul dynamique"}</span>
          </div>
          {item.error ? (
            <div className={styles.liveBlockError}>{item.error}</div>
          ) : item.kind === "calc" && item.calc ? (
            <div className={styles.liveCalcGrid}>
              {item.calc.rows.map((r) => (
                <div key={r.line} className={styles.liveCalcPill}>
                  <span>{r.label}</span>
                  <strong>{r.value}</strong>
                </div>
              ))}
            </div>
          ) : item.kind === "query" && item.query ? (
            item.query.rows.length === 0 ? (
              <div className={styles.liveBlockError} style={{ color: "var(--muted)" }}>
                Aucun résultat.
              </div>
            ) : (
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    {item.query.columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {item.query.rows.slice(0, 20).map((row, rIdx) => {
                    const noteId = String(row.note_id ?? "");
                    const vals = (row.values as Record<string, unknown> | undefined) ?? row;
                    return (
                      <tr key={`${noteId}-${rIdx}`}>
                        {item.query!.columns.map((col) => (
                          <td key={col}>
                            {col === "title" || col === "note_title" ? (
                              <button
                                type="button"
                                className={styles.tableLink}
                                onClick={() => noteId && onOpenNote(noteId)}
                              >
                                {String(row[col] ?? "")}
                              </button>
                            ) : (
                              String(vals[col] ?? row[col] ?? "—")
                            )}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : null}
        </div>
      ))}
    </div>
  );
}
