"use client";

import { useState } from "react";
import { BookOpen, ExternalLink, GraduationCap, MapPin, RefreshCw, Sparkles, Users } from "lucide-react";

import type {
  BookEpistemicBasis,
  BookSheetDetail,
  BookSummaryMode,
} from "@/lib/books-api";
import { studyLevelLabel } from "@/lib/books-helpers";

import styles from "./book-sheets-modal.module.css";

function renderEpistemicBadge(basis: BookEpistemicBasis, sourceRef?: string) {
  const label =
    basis === "sourced"
      ? "Sourcé"
      : basis === "mixed"
        ? "Sourcé + Interprété"
        : "Interprété";
  const badgeStyle =
    basis === "sourced"
      ? {
          background: "var(--status-ok-bg, rgba(16, 185, 129, 0.14))",
          color: "var(--status-ok-ink, #047857)",
          borderColor: "var(--status-ok-border, rgba(16, 185, 129, 0.35))",
        }
      : basis === "mixed"
        ? {
            background: "var(--accent-soft-bg, rgba(124, 58, 237, 0.12))",
            color: "var(--accent-primary, #6d28d9)",
          }
        : {
            background: "var(--bg-subtle, rgba(148, 163, 184, 0.14))",
            color: "var(--ink-secondary, #475569)",
          };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <span className={styles.badge} style={badgeStyle}>
        {label}
      </span>
      {sourceRef && basis !== "interpreted" && (
        <span style={{ fontSize: "0.75rem", color: "var(--ink-muted)" }}>
          Source : {sourceRef}
        </span>
      )}
    </span>
  );
}

function renderParagraphs(text: string) {
  const parts = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 1) {
    return <p className={styles.prose} style={{ margin: 0 }}>{text}</p>;
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {parts.map((para, idx) => (
        <p key={idx} className={styles.prose} style={{ margin: 0 }}>
          {para}
        </p>
      ))}
    </div>
  );
}

export interface BookPurposeTabProps {
  sheet: BookSheetDetail;
  offline: boolean;
  regenerating: boolean;
  onRegeneratePurpose: (refreshWeb: boolean) => Promise<void>;
}

export function BookPurposeTab({
  sheet,
  offline,
  regenerating,
  onRegeneratePurpose,
}: BookPurposeTabProps) {
  const [refreshWeb, setRefreshWeb] = useState<boolean>(false);
  const [purposeBusy, setPurposeBusy] = useState<boolean>(false);
  const purpose = sheet.purpose_and_takeaways ?? sheet.critiques?.purpose_and_takeaways ?? null;
  const hasPurpose = Boolean(
    purpose &&
      (purpose.why_author_wrote?.text ||
        purpose.moral_and_message?.text ||
        purpose.what_it_brings?.text ||
        (purpose.key_takeaways && purpose.key_takeaways.length > 0)),
  );

  return (
    <>
      <div className={styles.card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h3 className={styles.cardTitle}>
            <Sparkles size={17} />
            Pourquoi ce livre ? Intention, morale &amp; essentiel à retenir
            {purpose?.verified_by === "gemini-decision-2" && (
              <span className={styles.badge} title="Statuts Sourcé / Interprété arbitrés par Google Gemini Decision 2">
                Vérifié · Decision 2
              </span>
            )}
          </h3>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: "0.78rem", color: "var(--ink-secondary)" }}>
              <input
                type="checkbox"
                checked={refreshWeb}
                onChange={(e) => setRefreshWeb(e.target.checked)}
              />
              Relancer SearXNG
            </label>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={offline || purposeBusy || regenerating}
              title={
                offline
                  ? "Indisponible en mode hors-ligne"
                  : "Générer ou approfondir l'intention, la morale et les points essentiels"
              }
              onClick={async () => {
                setPurposeBusy(true);
                try {
                  await onRegeneratePurpose(refreshWeb);
                } finally {
                  setPurposeBusy(false);
                }
              }}
            >
              <RefreshCw size={14} />
              {purposeBusy ? "Analyse approfondie…" : hasPurpose ? "Approfondir / Actualiser" : "Générer cette partie"}
            </button>
          </div>
        </div>
        {purpose?.sources_honesty_note && (
          <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--ink-secondary)", fontStyle: "italic" }}>
            Transparence sources : {purpose.sources_honesty_note}
          </p>
        )}
      </div>

      {hasPurpose && purpose ? (
        <>
          {purpose.why_author_wrote?.text && (
            <article className={styles.card}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <h4 className={styles.cardTitle} style={{ margin: 0 }}>
                  Pourquoi l&apos;auteur a écrit ce livre
                </h4>
                {renderEpistemicBadge(purpose.why_author_wrote.basis, purpose.why_author_wrote.source_ref)}
              </div>
              {renderParagraphs(purpose.why_author_wrote.text)}
            </article>
          )}

          {purpose.moral_and_message?.text && (
            <article className={styles.card}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <h4 className={styles.cardTitle} style={{ margin: 0 }}>
                  Morale, thèse &amp; message du livre
                </h4>
                {renderEpistemicBadge(purpose.moral_and_message.basis, purpose.moral_and_message.source_ref)}
              </div>
              {renderParagraphs(purpose.moral_and_message.text)}
            </article>
          )}

          {purpose.what_it_brings?.text && (
            <article className={styles.card}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <h4 className={styles.cardTitle} style={{ margin: 0 }}>
                  Ce qu&apos;apporte ce livre au lecteur
                </h4>
                {renderEpistemicBadge(purpose.what_it_brings.basis, purpose.what_it_brings.source_ref)}
              </div>
              {renderParagraphs(purpose.what_it_brings.text)}
            </article>
          )}

          {purpose.key_takeaways && purpose.key_takeaways.length > 0 && (
            <section className={styles.card} aria-label="Points essentiels à retenir">
              <h4 className={styles.cardTitle} style={{ margin: 0 }}>
                Ce qu&apos;il faut en retenir d&apos;important ({purpose.key_takeaways.length} points clés)
              </h4>
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {purpose.key_takeaways.map((item, idx) => (
                  <div
                    key={`kt-full-${idx}`}
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      border: "1px solid var(--border-subtle)",
                      background: "var(--bg-subtle, rgba(148, 163, 184, 0.05))",
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                      <strong style={{ fontSize: "0.92rem" }}>
                        {idx + 1}. {item.title || `Point essentiel ${idx + 1}`}
                      </strong>
                      {renderEpistemicBadge(item.basis, item.source_ref)}
                    </div>
                    <p className={styles.prose} style={{ margin: 0 }}>
                      {item.point}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      ) : (
        <div className={styles.card}>
          <p className={styles.prose} style={{ margin: 0, color: "var(--ink-secondary)" }}>
            Cette fiche n&apos;a pas encore d&apos;analyse approfondie « Intention, morale &amp; essentiel ». Clique sur{" "}
            <strong>Générer cette partie</strong> ci-dessus pour l&apos;analyser en détail à partir des sources disponibles
            (avec arbitrage <strong>Sourcé / Interprété</strong> par Gemini Decision 2).
          </p>
        </div>
      )}
    </>
  );
}

export interface BookSummaryTabProps {
  sheet: BookSheetDetail;
  offline: boolean;
  regenerating: boolean;
  onRegenerateSummary: (mode: BookSummaryMode, pages: number, refreshWeb: boolean) => Promise<void>;
  onRegeneratePurpose?: (refreshWeb: boolean) => Promise<void>;
}

export function BookSummaryTab({
  sheet,
  offline,
  regenerating,
  onRegenerateSummary,
  onRegeneratePurpose,
}: BookSummaryTabProps) {
  const [targetMode, setTargetMode] = useState<BookSummaryMode>(sheet.summary_mode);
  const [targetPages, setTargetPages] = useState<number>(sheet.summary_pages || 3);
  const [refreshWeb, setRefreshWeb] = useState<boolean>(false);
  const [purposeBusy, setPurposeBusy] = useState<boolean>(false);
  const purpose = sheet.purpose_and_takeaways ?? sheet.critiques?.purpose_and_takeaways ?? null;
  const hasPurpose = Boolean(
    purpose &&
      (purpose.why_author_wrote?.text ||
        purpose.moral_and_message?.text ||
        purpose.what_it_brings?.text ||
        (purpose.key_takeaways && purpose.key_takeaways.length > 0)),
  );

  return (
    <>
      <div className={styles.card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h3 className={styles.cardTitle}>
            <BookOpen size={17} />
            Format du résumé
          </h3>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className={`${styles.chip} ${targetMode === "pages" ? styles.chipActive : ""}`}
              onClick={() => setTargetMode("pages")}
            >
              Résumé en X pages
            </button>
            <button
              type="button"
              className={`${styles.chip} ${targetMode === "chapters" ? styles.chipActive : ""}`}
              onClick={() => setTargetMode("chapters")}
            >
              Chapitre par chapitre
            </button>
            {targetMode === "pages" && (
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.82rem" }}>
                <span>Pages :</span>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={targetPages}
                  onChange={(e) => setTargetPages(Math.max(1, Math.min(15, Number(e.target.value) || 1)))}
                  className={styles.input}
                  style={{ width: 64, padding: "5px 8px" }}
                />
              </label>
            )}
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: "0.78rem", color: "var(--ink-secondary)" }}>
              <input
                type="checkbox"
                checked={refreshWeb}
                onChange={(e) => setRefreshWeb(e.target.checked)}
              />
              Relancer SearXNG
            </label>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={offline || regenerating}
              title={offline ? "Indisponible en mode hors-ligne" : "Régénérer uniquement le résumé sans perdre vos notes"}
              onClick={() => void onRegenerateSummary(targetMode, targetPages, refreshWeb)}
            >
              <RefreshCw size={14} />
              {regenerating ? "Régénération…" : "Appliquer"}
            </button>
          </div>
        </div>
        {sheet.summary.overview && <p className={styles.prose}>{sheet.summary.overview}</p>}
      </div>

      <section className={styles.card} aria-label="Intention de l'auteur, morale et essentiel à retenir">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h3 className={styles.cardTitle}>
            <Sparkles size={16} />
            Pourquoi ce livre ? Intention, morale &amp; essentiel à retenir
            {purpose?.verified_by === "gemini-decision-2" && (
              <span className={styles.badge} title="Statuts Sourcé / Interprété arbitrés par Google Gemini Decision 2">
                Vérifié · Decision 2
              </span>
            )}
          </h3>
          {onRegeneratePurpose && (
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={offline || purposeBusy || regenerating}
              title={
                offline
                  ? "Indisponible en mode hors-ligne"
                  : "Générer ou actualiser l'intention, la morale et les points clés à partir des sources"
              }
              onClick={async () => {
                setPurposeBusy(true);
                try {
                  await onRegeneratePurpose(refreshWeb);
                } finally {
                  setPurposeBusy(false);
                }
              }}
            >
              <RefreshCw size={13} />
              {purposeBusy ? "Analyse…" : hasPurpose ? "Actualiser cette partie" : "Générer cette partie"}
            </button>
          )}
        </div>

        {hasPurpose && purpose ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {purpose.why_author_wrote?.text && (
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                  <strong style={{ fontSize: "0.88rem" }}>Pourquoi l&apos;auteur a écrit ce livre</strong>
                  {renderEpistemicBadge(purpose.why_author_wrote.basis, purpose.why_author_wrote.source_ref)}
                </div>
                <p className={styles.prose} style={{ margin: 0 }}>{purpose.why_author_wrote.text}</p>
              </div>
            )}

            {purpose.moral_and_message?.text && (
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                  <strong style={{ fontSize: "0.88rem" }}>Morale &amp; message du livre</strong>
                  {renderEpistemicBadge(purpose.moral_and_message.basis, purpose.moral_and_message.source_ref)}
                </div>
                <p className={styles.prose} style={{ margin: 0 }}>{purpose.moral_and_message.text}</p>
              </div>
            )}

            {purpose.what_it_brings?.text && (
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                  <strong style={{ fontSize: "0.88rem" }}>Ce qu&apos;apporte ce livre</strong>
                  {renderEpistemicBadge(purpose.what_it_brings.basis, purpose.what_it_brings.source_ref)}
                </div>
                <p className={styles.prose} style={{ margin: 0 }}>{purpose.what_it_brings.text}</p>
              </div>
            )}

            {purpose.key_takeaways && purpose.key_takeaways.length > 0 && (
              <div>
                <strong style={{ fontSize: "0.88rem", display: "block", marginBottom: 6 }}>
                  Ce qu&apos;il faut en retenir d&apos;important
                </strong>
                <ul className={styles.list}>
                  {purpose.key_takeaways.map((item, idx) => (
                    <li key={`kt-${idx}`} style={{ marginBottom: 8 }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        {item.title && <strong style={{ fontSize: "0.88rem" }}>{item.title}</strong>}
                        <span>{item.point}</span>
                        {renderEpistemicBadge(item.basis, item.source_ref)}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {purpose.sources_honesty_note && (
              <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--ink-secondary)", fontStyle: "italic" }}>
                Transparence sources : {purpose.sources_honesty_note}
              </p>
            )}
          </div>
        ) : (
          <p className={styles.prose} style={{ margin: 0, color: "var(--ink-secondary)" }}>
            Cette fiche a été créée avant l&apos;ajout de la section « Intention, morale &amp; essentiel ». Clique sur{" "}
            <strong>Générer cette partie</strong> pour l&apos;analyser à partir des sources disponibles (avec distinction Sourcé / Interprété).
          </p>
        )}
      </section>

      {sheet.summary.mode === "chapters" && sheet.summary.chapters.length > 0 ? (
        sheet.summary.chapters.map((chapter, idx) => {
          const {
            number,
            title,
            summary,
            key_events: events,
            characters_present: chars,
            places,
            key_stakes: stakes,
            key_quote: quote,
          } = chapter;
          return (
            <article key={`${number}-${idx}`} className={styles.card}>
              <h4 className={styles.cardTitle}>
                <span className={`${styles.badge} ${styles.badgeAccent}`}>{number}</span>
                {title}
              </h4>
              {((chars && chars.length > 0) || (places && places.length > 0)) && (
                <div className={styles.chipRow}>
                  {places?.map((pl, pIdx) => (
                    <span key={`pl-${pIdx}`} className={styles.badge}>
                      <MapPin size={11} />
                      {pl}
                    </span>
                  ))}
                  {chars?.map((chName, cIdx) => (
                    <span key={`ch-${cIdx}`} className={styles.badge}>
                      <Users size={11} />
                      {chName}
                    </span>
                  ))}
                </div>
              )}
              <p className={styles.prose}>{summary}</p>
              {events && events.length > 0 && (
                <div>
                  <strong style={{ fontSize: "0.84rem" }}>Scènes & événements clés</strong>
                  <ul style={{ margin: "5px 0 0", paddingLeft: 18 }}>
                    {events.map((ev, eIdx) => (
                      <li key={eIdx} className={styles.prose}>{ev}</li>
                    ))}
                  </ul>
                </div>
              )}
              {stakes && (
                <p className={styles.muted} style={{ margin: 0 }}>
                  <strong>Enjeux narratifs & littéraires :</strong> {stakes}
                </p>
              )}
              {quote && <blockquote className={styles.quoteBox}>{quote}</blockquote>}
            </article>
          );
        })
      ) : sheet.summary.pages.length > 0 ? (
        sheet.summary.pages.map((pg, idx) => (
          <article key={`${pg.page_number}-${idx}`} className={styles.card}>
            <h4 className={styles.cardTitle}>
              <span className={`${styles.badge} ${styles.badgeAccent}`}>Page {pg.page_number}</span>
              {pg.heading}
            </h4>
            <p className={styles.prose}>{pg.content}</p>
          </article>
        ))
      ) : (
        <div className={styles.card}>
          <p className={styles.muted}>Aucun résumé détaillé disponible pour ce format. Cliquez sur « Appliquer » pour le générer.</p>
        </div>
      )}

      {sheet.sources.length > 0 && (
        <details className={styles.card}>
          <summary style={{ cursor: "pointer", fontWeight: 650, fontSize: "0.9rem" }}>
            Sources SearXNG consultées ({sheet.sources.length})
          </summary>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
            {sheet.sources.map((src, idx) => (
              <div key={`${src.url}-${idx}`} style={{ fontSize: "0.84rem" }}>
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.sourceLink}
                >
                  {src.title} <ExternalLink size={12} style={{ display: "inline", verticalAlign: "middle" }} />
                </a>
                <span className={styles.muted}> — {src.domain}</span>
                {src.snippet && <p className={styles.muted} style={{ margin: "2px 0 0" }}>{src.snippet}</p>}
              </div>
            ))}
          </div>
        </details>
      )}
    </>
  );
}

export function BookCharactersPlacesTab({ sheet }: { sheet: BookSheetDetail }) {
  return (
    <>
      <section className={styles.card}>
        <h3 className={styles.cardTitle}>
          <Users size={17} />
          Personnages clés ({sheet.characters.length})
        </h3>
        <div className={styles.grid2}>
          {sheet.characters.map((ch, idx) => {
            const { name, role, portrait, evolution, relationships, key_quote: quote } = ch;
            return (
              <div key={`${name}-${idx}`} className={styles.card}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong>{name}</strong>
                  <span className={`${styles.badge} ${styles.badgeAccent}`}>{role}</span>
                </div>
                {portrait && <p className={styles.prose}>{portrait}</p>}
                {evolution && (
                  <p className={styles.muted} style={{ margin: 0 }}>
                    <strong>Évolution :</strong> {evolution}
                  </p>
                )}
                {relationships && (
                  <p className={styles.muted} style={{ margin: 0 }}>
                    <strong>Relations :</strong> {relationships}
                  </p>
                )}
                {quote && <blockquote className={styles.quoteBox}>{quote}</blockquote>}
              </div>
            );
          })}
        </div>
      </section>

      <section className={styles.card}>
        <h3 className={styles.cardTitle}>
          <MapPin size={17} />
          Lieux clés ({sheet.places.length})
        </h3>
        <div className={styles.grid2}>
          {sheet.places.map((pl, idx) => {
            const { name, description, symbolism, key_scenes: scenes } = pl;
            return (
              <div key={`${name}-${idx}`} className={styles.card}>
                <strong>{name}</strong>
                {description && <p className={styles.prose}>{description}</p>}
                {symbolism && (
                  <p className={styles.muted} style={{ margin: 0 }}>
                    <strong>Symbolique :</strong> {symbolism}
                  </p>
                )}
                {scenes && (
                  <p className={styles.muted} style={{ margin: 0 }}>
                    <strong>Scènes majeures :</strong> {scenes}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}

export function BookPlotsCritiquesTab({ sheet }: { sheet: BookSheetDetail }) {
  const { plots, critiques } = sheet;
  return (
    <>
      <section className={styles.card}>
        <h3 className={styles.cardTitle}>
          <Sparkles size={17} />
          Intrigues & Structure narrative
        </h3>
        {plots.main_plot && <p className={styles.prose}>{plots.main_plot}</p>}

        {plots.narrative_arc.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <strong style={{ fontSize: "0.86rem" }}>Schéma narratif / dramatique</strong>
            {plots.narrative_arc.map((stage, idx) => (
              <div key={`${stage.stage}-${idx}`} style={{ display: "flex", gap: 10, alignItems: "baseline" }}>
                <span className={`${styles.badge} ${styles.badgeAccent}`}>{stage.stage}</span>
                <span className={styles.prose}>{stage.detail}</span>
              </div>
            ))}
          </div>
        )}

        {plots.subplots.length > 0 && (
          <div className={styles.grid2}>
            {plots.subplots.map((sub, idx) => (
              <div key={`${sub.title}-${idx}`} className={styles.card}>
                <strong>{sub.title}</strong>
                <p className={styles.prose}>{sub.summary}</p>
              </div>
            ))}
          </div>
        )}

        {plots.central_conflicts.length > 0 && (
          <div>
            <strong style={{ fontSize: "0.86rem" }}>Conflits moteurs</strong>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {plots.central_conflicts.map((item, idx) => (
                <li key={idx} className={styles.prose}>{item}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className={styles.card}>
        <h3 className={styles.cardTitle}>Critiques & Réception</h3>
        {critiques.historical_reception && (
          <div>
            <strong style={{ fontSize: "0.86rem" }}>Réception à la parution</strong>
            <p className={styles.prose}>{critiques.historical_reception}</p>
          </div>
        )}
        {critiques.modern_analysis && (
          <div>
            <strong style={{ fontSize: "0.86rem" }}>Lectures critiques modernes</strong>
            <p className={styles.prose}>{critiques.modern_analysis}</p>
          </div>
        )}
        <div className={styles.grid2}>
          {critiques.strengths.length > 0 && (
            <div className={styles.card}>
              <strong style={{ color: "#15803d" }}>Points forts salués</strong>
              <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                {critiques.strengths.map((s, idx) => (
                  <li key={idx} className={styles.prose}>{s}</li>
                ))}
              </ul>
            </div>
          )}
          {critiques.debates_and_limits.length > 0 && (
            <div className={styles.card}>
              <strong style={{ color: "#b45309" }}>Débats & réserves critiques</strong>
              <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                {critiques.debates_and_limits.map((d, idx) => (
                  <li key={idx} className={styles.prose}>{d}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
        {critiques.legacy && (
          <p className={styles.muted} style={{ margin: 0 }}>
            <strong>Postérité :</strong> {critiques.legacy}
          </p>
        )}
      </section>
    </>
  );
}

export function BookFrenchStudiesTab({ sheet }: { sheet: BookSheetDetail }) {
  const {
    author_profile: authorProfile,
    historical_context: histCtx,
    historical_facts: histFacts = [],
    style_overview: styleOverview,
    themes,
    essay_topics: essayTopics,
    stylistic_devices: devices,
    key_quotes: quotes,
    comparable_works: comparables,
    exam_tips: examTips,
  } = sheet.french_studies;

  return (
    <>
      {authorProfile && (
        <section className={styles.card}>
          <h3 className={styles.cardTitle}>
            <GraduationCap size={18} />
            L&apos;auteur{sheet.author ? ` — ${sheet.author}` : ""}
          </h3>
          {authorProfile.bio_summary && <p className={styles.prose}>{authorProfile.bio_summary}</p>}
          <div className={styles.grid2}>
            {authorProfile.dates_and_background && (
              <div className={styles.card}>
                <strong>Époque &amp; parcours</strong>
                <p className={styles.prose}>{authorProfile.dates_and_background}</p>
              </div>
            )}
            {authorProfile.literary_position && (
              <div className={styles.card}>
                <strong>Place littéraire &amp; engagements</strong>
                <p className={styles.prose}>{authorProfile.literary_position}</p>
              </div>
            )}
          </div>
          {authorProfile.link_to_book && (
            <div className={styles.card}>
              <strong>Ce qui éclaire ce livre</strong>
              <p className={styles.prose}>{authorProfile.link_to_book}</p>
            </div>
          )}
          {authorProfile.other_key_works?.length > 0 && (
            <div className={styles.chipRow}>
              <strong style={{ fontSize: "0.84rem" }}>Autres œuvres clés :</strong>
              {authorProfile.other_key_works.map((w, idx) => (
                <span key={idx} className={styles.badge}>{w}</span>
              ))}
            </div>
          )}
        </section>
      )}

      {(histCtx || histFacts.length > 0) && (
        <section className={styles.card}>
          <h3 className={styles.cardTitle}>
            Faits historiques pour comprendre le livre
          </h3>
          {histCtx && <p className={styles.prose}>{histCtx}</p>}
          {histFacts.length > 0 && (
            <div className={styles.grid2}>
              {histFacts.map((fact, idx) => (
                <div key={idx} className={styles.card}>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 4 }}>
                    {fact.date_or_period && (
                      <span className={`${styles.badge} ${styles.badgeAccent}`}>{fact.date_or_period}</span>
                    )}
                    <strong>{fact.event}</strong>
                  </div>
                  {fact.explanation && <p className={styles.prose}>{fact.explanation}</p>}
                  {fact.link_to_book && (
                    <p className={styles.muted} style={{ margin: 0 }}>
                      <strong>Lien avec le livre :</strong> {fact.link_to_book}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className={styles.card}>
        <h3 className={styles.cardTitle}>
          <GraduationCap size={18} />
          Études de Français ({studyLevelLabel(sheet.study_level)})
        </h3>
        {themes.length > 0 && (
          <div>
            <strong style={{ fontSize: "0.86rem" }}>Thèmes majeurs &amp; enjeux</strong>
            <div className={styles.chipRow} style={{ marginTop: 6 }}>
              {themes.map((th, idx) => (
                <span key={idx} className={styles.badge}>{th}</span>
              ))}
            </div>
          </div>
        )}
      </section>

      {(styleOverview || devices.length > 0) && (
        <section className={styles.card}>
          <h4 className={styles.cardTitle}>Style, écriture &amp; procédés stylistiques</h4>
          {styleOverview && <p className={styles.prose}>{styleOverview}</p>}
          {devices.length > 0 && (
            <div className={styles.grid2}>
              {devices.map((dev, idx) => (
                <div key={idx} className={styles.card}>
                  <strong>{dev.device}</strong>
                  <p className={styles.prose}>{dev.effect}</p>
                  {dev.example && <p className={styles.muted} style={{ margin: 0 }}><em>Ex. : {dev.example}</em></p>}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {essayTopics.length > 0 && (
        <section className={styles.card}>
          <h4 className={styles.cardTitle}>Problématiques types &amp; Plans (Dissertation / Commentaire)</h4>
          {essayTopics.map((topic, idx) => (
            <div key={idx} className={styles.card}>
              <strong>{topic.question}</strong>
              <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                {topic.axes.map((axe, aIdx) => (
                  <li key={aIdx} className={styles.prose}>{axe}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {quotes.length > 0 && (
        <section className={styles.card}>
          <h4 className={styles.cardTitle}>Citations clés à retenir</h4>
          {quotes.map((q, idx) => (
            <div key={idx} className={styles.card}>
              <blockquote className={styles.quoteBox}>{q.quote}</blockquote>
              {q.context && <p className={styles.muted} style={{ margin: 0 }}><strong>Contexte :</strong> {q.context}</p>}
              {q.analysis && <p className={styles.prose}>{q.analysis}</p>}
            </div>
          ))}
        </section>
      )}

      <div className={styles.grid2}>
        {comparables.length > 0 && (
          <section className={styles.card}>
            <h4 className={styles.cardTitle}>Ouvertures & œuvres comparables</h4>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {comparables.map((w, idx) => (
                <li key={idx} className={styles.prose}>{w}</li>
              ))}
            </ul>
          </section>
        )}
        {examTips.length > 0 && (
          <section className={styles.card}>
            <h4 className={styles.cardTitle}>Conseils méthodologiques pour l&apos;examen</h4>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {examTips.map((tip, idx) => (
                <li key={idx} className={styles.prose}>{tip}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}
