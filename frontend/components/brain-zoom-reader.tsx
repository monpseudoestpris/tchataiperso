"use client";

import {
  Bookmark,
  GraduationCap,
  Layers,
  Loader2,
  RefreshCw,
  Sparkles,
  StickyNote,
  ZoomIn,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { fetchBrainNoteZoom, type BrainZoomResponse } from "@/lib/brain-api";
import { BrainRichText } from "@/lib/brain-rich-text";
import { getBrainThemeColor } from "@/lib/brain-theme-colors";
import styles from "./brain-studio.module.css";

export type BrainZoomLevel = 1 | 2 | 3 | 4;

export interface BrainZoomBarProps {
  zoomLevel: BrainZoomLevel;
  onChangeZoom: (level: BrainZoomLevel) => void;
  onGenerateFlashcards?: () => void;
  generatingFlashcards?: boolean;
  onExtractKnowledge?: () => void;
  extractingKnowledge?: boolean;
}

const ZOOM_LABELS: ReadonlyArray<{ level: BrainZoomLevel; short: string; title: string }> = [
  { level: 1, short: "1 · Brut", title: "Niveau 1 : Texte complet éditable" },
  { level: 2, short: "2 · Idées clés", title: "Niveau 2 : Idées clés classées par thèmes" },
  { level: 3, short: "3 · Fiches bristol", title: "Niveau 3 : Fiches de synthèse type carte mémoire cartonnée à petits carreaux" },
  { level: 4, short: "4 · 3 lignes", title: "Niveau 4 : Synthèse exécutive en 3 lignes" },
];

export function BrainZoomBar({
  zoomLevel,
  onChangeZoom,
  onGenerateFlashcards,
  generatingFlashcards = false,
  onExtractKnowledge,
  extractingKnowledge = false,
}: BrainZoomBarProps) {
  return (
    <div className={styles.zoomBarRow}>
      <div className={styles.docModeSwitch} role="group" aria-label="Niveau de lecture et synthèse">
        <span className={styles.zoomBarPrefix} title="Modes de lecture synthétique">
          <ZoomIn size={12} aria-hidden="true" />
          <span>Vue</span>
        </span>
        {ZOOM_LABELS.map((z) => (
          <button
            key={z.level}
            type="button"
            className={`${styles.docModeBtn} ${zoomLevel === z.level ? styles.docModeBtnActive : ""}`}
            onClick={() => onChangeZoom(z.level)}
            title={z.title}
          >
            {z.short}
          </button>
        ))}
      </div>

      <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
        {onExtractKnowledge && (
          <button
            type="button"
            className={styles.ghostIconBtn}
            style={{ padding: "4px 9px", minHeight: 30 }}
            onClick={onExtractKnowledge}
            disabled={extractingKnowledge}
            title="Extraire les enseignements et concepts clés de cette note dans la Base de Connaissances par thèmes"
          >
            {extractingKnowledge ? <Loader2 size={12} aria-hidden="true" /> : <Sparkles size={12} aria-hidden="true" />}
            <span>{extractingKnowledge ? "Extraction…" : "+ Connaissances"}</span>
          </button>
        )}
        {onGenerateFlashcards && (
          <button
            type="button"
            className={styles.ghostIconBtn}
            style={{ padding: "4px 9px", minHeight: 30 }}
            onClick={onGenerateFlashcards}
            disabled={generatingFlashcards}
            title="Générer automatiquement 5 cartes mémoire SM-2 à partir de cette note, ce cours ou cette vidéo"
          >
            {generatingFlashcards ? <Loader2 size={12} aria-hidden="true" /> : <GraduationCap size={12} aria-hidden="true" />}
            <span>{generatingFlashcards ? "Cartes…" : "+ Cartes SRS"}</span>
          </button>
        )}
      </div>
    </div>
  );
}

export interface BrainZoomReaderPaneProps {
  noteId: string;
  zoomLevel: Exclude<BrainZoomLevel, 1>;
  onResetZoom: () => void;
}

type ZoomKind = "key_ideas" | "index_cards" | "three_lines";

function levelToKind(level: Exclude<BrainZoomLevel, 1>): ZoomKind {
  if (level === 2) return "key_ideas";
  if (level === 3) return "index_cards";
  return "three_lines";
}

export function BrainZoomReaderPane({
  noteId,
  zoomLevel,
  onResetZoom,
}: BrainZoomReaderPaneProps) {
  const activeKind = levelToKind(zoomLevel);
  const cacheKey = `${noteId}:${activeKind}`;

  const [cache, setCache] = useState<Record<string, BrainZoomResponse>>({});
  const [refreshingKey, setRefreshingKey] = useState<string | null>(null);
  const [errorByKey, setErrorByKey] = useState<Record<string, string>>({});

  const currentData = cache[cacheKey] ?? null;
  const currentError = errorByKey[cacheKey] ?? null;
  const isInitialLoading = !currentData && !currentError;
  const isRefreshing = refreshingKey === cacheKey;

  useEffect(() => {
    if (currentData) return;
    const controller = new AbortController();
    void fetchBrainNoteZoom(noteId, activeKind, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          setCache((prev) => ({ ...prev, [cacheKey]: res }));
          setErrorByKey((prev) => {
            const next = { ...prev };
            delete next[cacheKey];
            return next;
          });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setErrorByKey((prev) => ({
            ...prev,
            [cacheKey]: err instanceof Error ? err.message : "Impossible de générer cette vue synthétique.",
          }));
        }
      });
    return () => controller.abort();
  }, [noteId, activeKind, cacheKey, currentData]);

  const handleRegenerate = useCallback(async () => {
    if (isRefreshing) return;
    setRefreshingKey(cacheKey);
    setErrorByKey((prev) => {
      const next = { ...prev };
      delete next[cacheKey];
      return next;
    });
    try {
      const fresh = await fetchBrainNoteZoom(noteId, activeKind, { refresh: true });
      setCache((prev) => ({ ...prev, [cacheKey]: fresh }));
    } catch (err) {
      setErrorByKey((prev) => ({
        ...prev,
        [cacheKey]: err instanceof Error ? err.message : "Échec de la régénération.",
      }));
    } finally {
      setRefreshingKey(null);
    }
  }, [noteId, activeKind, cacheKey, isRefreshing]);

  return (
    <div
      className={styles.modeContainer}
      style={{ paddingTop: 14, maxWidth: zoomLevel === 3 ? "920px" : "76ch" }}
    >
      <div className={styles.zoomHeaderBar}>
        <span className={styles.sectionLabel} style={{ margin: 0, display: "inline-flex", alignItems: "center", gap: 6 }}>
          {zoomLevel === 2 ? (
            <>
              <Layers size={13} aria-hidden="true" />
              <span>Idées clés classées par thèmes</span>
            </>
          ) : zoomLevel === 3 ? (
            <>
              <StickyNote size={13} aria-hidden="true" />
              <span>Fiches de synthèse cartonnées (petits carreaux)</span>
            </>
          ) : (
            <>
              <Sparkles size={13} aria-hidden="true" />
              <span>L&apos;essentiel en 3 lignes</span>
            </>
          )}
        </span>

        <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            className={styles.ghostIconBtn}
            style={{ minHeight: 24, padding: "2px 8px" }}
            disabled={isInitialLoading || isRefreshing}
            onClick={() => void handleRegenerate()}
            title="Relancer l'extraction IA pour cette vue"
          >
            <RefreshCw size={12} aria-hidden="true" />
            <span>{isRefreshing ? "Régénération…" : "Régénérer"}</span>
          </button>
        </div>
      </div>

      {currentError && (
        <div className={styles.fluxCard} style={{ borderColor: "#dc2626" }}>
          <span className={styles.modalError}>{currentError}</span>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className={styles.iconBtn} onClick={() => void handleRegenerate()}>
              Réessayer
            </button>
            <button type="button" className={styles.iconBtn} onClick={onResetZoom}>
              Retour au texte brut
            </button>
          </div>
        </div>
      )}

      {isInitialLoading && !currentError ? (
        <div className={styles.emptyState} style={{ padding: "44px 16px" }}>
          <Loader2 size={24} className={styles.inboxIcon} aria-hidden="true" />
          <p className={styles.emptyTitle}>
            {zoomLevel === 2
              ? "Classement des idées clés par thèmes…"
              : zoomLevel === 3
                ? "Préparation de vos fiches Bristol à petits carreaux…"
                : "Condensation en 3 lignes…"}
          </p>
          <p className={styles.emptyDesc}>
            Le résultat est mis en cache pour s&apos;afficher instantanément aux prochaines ouvertures.
          </p>
        </div>
      ) : null}

      {/* Niveau 2 : Idées clés classées par thèmes */}
      {currentData?.kind === "key_ideas" && (
        currentData.themes.length === 0 ? (
          <div className={styles.emptyState} style={{ padding: "32px 16px" }}>
            <p className={styles.emptyDesc}>Cette note est encore trop courte pour en extraire des thèmes.</p>
            <button type="button" className={styles.iconBtn} onClick={onResetZoom}>
              Écrire dans la note
            </button>
          </div>
        ) : (
          <div className={styles.themeIdeasStack}>
            {currentData.themes.map((grp, idx) => {
              const tone = getBrainThemeColor(grp.theme);
              return (
                <article
                  key={`${grp.theme}-${idx}`}
                  className={styles.themeIdeaCard}
                  style={{ borderLeftColor: tone }}
                >
                  <header className={styles.themeIdeaHeader}>
                    <span
                      className={styles.themeIdeaBadge}
                      style={{
                        color: tone,
                        background: `color-mix(in srgb, ${tone} 13%, transparent)`,
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{ width: 7, height: 7, borderRadius: 999, background: tone, flexShrink: 0 }}
                      />
                      {grp.theme}
                    </span>
                    <span className={styles.countBadge}>
                      {grp.ideas.length} idée{grp.ideas.length > 1 ? "s" : ""}
                    </span>
                  </header>

                  {grp.summary && (
                    <p className={styles.themeIdeaSummary}><BrainRichText text={grp.summary} /></p>
                  )}

                  <ul className={styles.themeIdeaList}>
                    {grp.ideas.map((idea, iIdx) => (
                      <li key={iIdx}><BrainRichText text={idea} /></li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
        )
      )}

      {/* Niveau 3 : Fiches de synthèse type carte mémoire cartonnée à petits carreaux */}
      {currentData?.kind === "index_cards" && (
        currentData.cards.length === 0 ? (
          <div className={styles.emptyState} style={{ padding: "32px 16px" }}>
            <p className={styles.emptyDesc}>Cette note est encore trop courte pour en dresser des fiches Bristol.</p>
            <button type="button" className={styles.iconBtn} onClick={onResetZoom}>
              Écrire dans la note
            </button>
          </div>
        ) : (
          <div className={styles.bristolDeckGrid}>
            {currentData.cards.map((card) => {
              const tone = getBrainThemeColor(card.theme);
              const totalStr = String(currentData.cards.length).padStart(2, "0");
              const numStr = String(card.number).padStart(2, "0");
              return (
                <article key={`${card.number}-${card.title}`} className={styles.bristolCard}>
                  <div className={styles.bristolTopHoleRow}>
                    <span
                      className={styles.bristolCategoryTab}
                      style={{
                        color: tone,
                        borderColor: `color-mix(in srgb, ${tone} 38%, transparent)`,
                        background: `color-mix(in srgb, ${tone} 12%, var(--bg-surface, #ffffff))`,
                      }}
                    >
                      {card.theme}
                    </span>
                    <span className={styles.bristolIndexStamp}>
                      FICHE {numStr} / {totalStr}
                    </span>
                  </div>

                  <header className={styles.bristolHeaderRule}>
                    <h3 className={styles.bristolTitle}><BrainRichText text={card.title} /></h3>
                  </header>

                  <div className={styles.bristolGridBody}>
                    <ul className={styles.bristolPointList}>
                      {card.points.map((pt, pIdx) => (
                        <li key={pIdx}><BrainRichText text={pt} /></li>
                      ))}
                    </ul>

                    {card.takeaway && (
                      <footer className={styles.bristolTakeawayBox}>
                        <span className={styles.bristolTakeawayLabel}>
                          <Bookmark size={11} aria-hidden="true" />
                          <span>À retenir</span>
                        </span>
                        <p className={styles.bristolTakeawayText}>
                          <BrainRichText text={card.takeaway} />
                        </p>
                      </footer>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )
      )}

      {/* Niveau 4 : L'essentiel en 3 lignes */}
      {currentData?.kind === "three_lines" && (
        <ol className={styles.zoomThreeLinesCard}>
          {currentData.lines.map((line, idx) => (
            <li key={idx}><BrainRichText text={line} /></li>
          ))}
        </ol>
      )}
    </div>
  );
}
