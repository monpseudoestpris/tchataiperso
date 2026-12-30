"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  Film,
  Globe2,
  Loader2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";

import type {
  BookSheetDetail,
  BookSourceCategory,
  BookSummaryMode,
} from "@/lib/books-api";
import { sanitizeSafeVideoEmbedUrl } from "@/lib/url-safety";

import styles from "./book-sheets-modal.module.css";

const CATEGORY_FILTERS: ReadonlyArray<{ id: "all" | BookSourceCategory; label: string }> = [
  { id: "all", label: "Toutes" },
  { id: "summary_analysis", label: "Résumés & Analyses" },
  { id: "critiques_press", label: "Critiques & Presse" },
  { id: "videos", label: "Vidéos" },
  { id: "radio_podcasts", label: "Radio & Podcasts" },
  { id: "manual", label: "Mes ajouts" },
];

const COLLECT_STEPS = [
  "1. Recherche SearXNG (Web, Presse, Radio & YouTube)",
  "2. Rédaction des cartes Blog par source",
  "3. Verdict Gemini Decision 2",
] as const;

interface BookSourcesTabProps {
  sheet: BookSheetDetail;
  offline: boolean;
  generatingSheet: boolean;
  onRefreshSources: () => Promise<void>;
  onEvaluateFormat: () => Promise<void>;
  onToggleSource: (sourceId: string, selected: boolean) => Promise<void>;
  onAddManualSource: (payload: { title: string; url: string; text: string }) => Promise<void>;
  onDeleteSource: (sourceId: string) => Promise<void>;
  onGenerateFromSources: (mode: BookSummaryMode, pages: number) => Promise<void>;
}

export function BookSourcesTab({
  sheet,
  offline,
  generatingSheet,
  onRefreshSources,
  onEvaluateFormat,
  onToggleSource,
  onAddManualSource,
  onDeleteSource,
  onGenerateFromSources,
}: BookSourcesTabProps) {
  const dossier = sheet.sources_dossier;
  const verdict = dossier?.verdict;
  const isCollecting = dossier?.job_status === "running";
  const [evaluating, setEvaluating] = useState(false);

  const [categoryFilter, setCategoryFilter] = useState<"all" | BookSourceCategory>("all");
  const [summaryMode, setSummaryMode] = useState<BookSummaryMode>(
    verdict?.recommended_summary_mode ?? sheet.summary_mode ?? "pages",
  );
  const [summaryPages, setSummaryPages] = useState<number>(
    verdict?.recommended_pages ?? sheet.summary_pages ?? 3,
  );
  const [playingVideoId, setPlayingVideoId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [manualTitle, setManualTitle] = useState("");
  const [manualUrl, setManualUrl] = useState("");
  const [manualText, setManualText] = useState("");
  const [addingManual, setAddingManual] = useState(false);

  const sources = useMemo(() => sheet.sources ?? [], [sheet.sources]);
  const selectedCount = useMemo(
    () => sources.filter((s) => s.selected !== false).length,
    [sources],
  );
  const filteredSources = useMemo(() => {
    if (categoryFilter === "all") return sources;
    return sources.filter((s) => (s.category || "summary_analysis") === categoryFilter);
  }, [sources, categoryFilter]);

  const stepIdx = !isCollecting
    ? 2
    : dossier?.job_stage === "collecting"
      ? 0
      : dossier?.job_stage === "synthesizing"
        ? 1
        : 2;

  async function handleAddManual(evt: React.FormEvent) {
    evt.preventDefault();
    if (!manualUrl.trim() && !manualText.trim()) return;
    setAddingManual(true);
    try {
      await onAddManualSource({
        title: manualTitle.trim(),
        url: manualUrl.trim(),
        text: manualText.trim(),
      });
      setManualTitle("");
      setManualUrl("");
      setManualText("");
      setShowAddForm(false);
    } finally {
      setAddingManual(false);
    }
  }

  return (
    <>
      {/* 1. Bandeau de progression asynchrone */}
      {isCollecting && (
        <div className={styles.loadingPanel} role="status" aria-live="polite">
          <div className={styles.loadingHeader}>
            <Loader2 size={16} className={styles.spin} />
            <span>
              Collecte multi-sources en arrière-plan (Web, Presse, Radio & Vidéos YouTube) — vous pouvez changer d&apos;onglet sans rien interrompre !
            </span>
          </div>
          <div className={styles.progressTrack}>
            <div className={styles.progressBar} />
          </div>
          <div className={styles.loadingSteps}>
            {COLLECT_STEPS.map((label, idx) => (
              <span
                key={label}
                className={`${styles.loadingStep} ${idx <= stepIdx ? styles.loadingStepActive : ""}`}
              >
                {label}
              </span>
            ))}
          </div>
        </div>
      )}

      {dossier?.job_status === "error" && dossier.job_error && (
        <div className={styles.bannerError}>{dossier.job_error}</div>
      )}

      {/* 2. Verdict Gemini Decision 2 + Lancement de la fiche depuis les sources retenues */}
      <section className={styles.card} style={{ borderColor: "rgba(180, 83, 9, 0.35)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h3 className={styles.cardTitle}>
            <Globe2 size={17} />
            Dossier Sources ({selectedCount}/{sources.length} retenues)
          </h3>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => setShowAddForm((v) => !v)}
            >
              <Plus size={14} />
              Ajouter URL / Texte
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              disabled={isCollecting || evaluating || selectedCount === 0}
              title="Décider le meilleur type de résumé selon les sources cochées (Gemini Decision 2 en ligne / local hors-ligne)"
              onClick={async () => {
                setEvaluating(true);
                try {
                  await onEvaluateFormat();
                } finally {
                  setEvaluating(false);
                }
              }}
            >
              {evaluating ? <Loader2 size={14} className={styles.spin} /> : <Sparkles size={14} />}
              {evaluating ? "Évaluation…" : "Décider le format"}
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              disabled={offline || isCollecting}
              title={offline ? "Indisponible hors-ligne" : "Relancer la recherche SearXNG + Vidéos"}
              onClick={() => void onRefreshSources()}
            >
              <RefreshCw size={14} className={isCollecting ? styles.spin : undefined} />
              Actualiser
            </button>
          </div>
        </div>

        {verdict && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div className={styles.chipRow}>
              <span className={`${styles.badge} ${styles.badgeAccent}`}>
                {verdict.coverage_level === "rich"
                  ? "Matière riche"
                  : verdict.coverage_level === "moderate"
                    ? "Matière modérée"
                    : verdict.coverage_level === "limited"
                      ? "Matière limitée"
                      : "Couverture insuffisante"}
              </span>
              <span className={styles.badge}>
                {verdict.is_classic
                  ? "Grand classique"
                  : verdict.is_recent
                    ? "Livre récent · Prudence"
                    : "Ouvrage contemporain"}
              </span>
              <span className={styles.badge}>
                {verdict.fetched_pages_count} contenu(s) extrait(s) · {verdict.total_extracted_chars.toLocaleString("fr-FR")} car.
              </span>
              <span className={styles.badge}>Décideur : {verdict.decision_model}</span>
            </div>
            <p className={styles.prose}>{verdict.verdict_summary}</p>
            {verdict.warnings.length > 0 && (
              <div className={styles.bannerWarn}>
                {verdict.warnings.map((w, idx) => (
                  <div key={idx}>• {w}</div>
                ))}
              </div>
            )}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", fontSize: "0.84rem" }}>
              <span>
                <strong>Type de résumé recommandé selon vos sources :</strong>{" "}
                {verdict.chapters_available && verdict.recommended_summary_mode === "chapters"
                  ? `Chapitre par chapitre détaillé (ou jusqu'à ${verdict.recommended_max_pages} pages)`
                  : `Résumé de ${verdict.recommended_pages} page(s) (max conseillé : ${verdict.recommended_max_pages} p.)`}
                {!verdict.chapters_available && " — chapitre par chapitre déconseillé faute de découpage détaillé vérifié"}
              </span>
              <button
                type="button"
                className={styles.chip}
                onClick={() => {
                  setSummaryMode(verdict.recommended_summary_mode);
                  setSummaryPages(verdict.recommended_pages);
                }}
              >
                Appliquer la recommandation
              </button>
            </div>
          </div>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
            paddingTop: 8,
            borderTop: "1px solid var(--border-subtle)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className={`${styles.chip} ${summaryMode === "pages" ? styles.chipActive : ""}`}
              onClick={() => setSummaryMode("pages")}
            >
              Résumé en X pages
            </button>
            <button
              type="button"
              className={`${styles.chip} ${summaryMode === "chapters" ? styles.chipActive : ""}`}
              onClick={() => setSummaryMode("chapters")}
            >
              Chapitre par chapitre
            </button>
            {summaryMode === "pages" && (
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.82rem" }}>
                <span>Pages :</span>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={summaryPages}
                  onChange={(e) => setSummaryPages(Math.max(1, Math.min(15, Number(e.target.value) || 1)))}
                  className={styles.input}
                  style={{ width: 64, padding: "5px 8px" }}
                />
                {verdict && (
                  <span className={styles.muted} style={{ fontSize: "0.76rem" }}>
                    (conseillé ≤ {verdict.recommended_max_pages})
                  </span>
                )}
              </label>
            )}
          </div>

          <button
            type="button"
            className={styles.primaryBtn}
            disabled={offline || isCollecting || generatingSheet || selectedCount === 0}
            onClick={() => void onGenerateFromSources(summaryMode, summaryPages)}
          >
            {generatingSheet ? <Loader2 size={15} className={styles.spin} /> : <Sparkles size={15} />}
            {generatingSheet
              ? "Rédaction de la fiche…"
              : sheet.has_sheet_content
                ? `Régénérer la fiche (${selectedCount} sources)`
                : `Générer la fiche (${selectedCount} sources)`}
          </button>
        </div>
      </section>

      {/* 3. Ajout manuel (URL web/YouTube ou texte / 4e de couverture collé hors-ligne) */}
      {showAddForm && (
        <form className={styles.card} onSubmit={(e) => void handleAddManual(e)}>
          <h4 className={styles.cardTitle}>Ajouter une source manuelle</h4>
          <div className={styles.formGrid}>
            <label className={styles.field}>
              <span className={styles.label}>Titre (optionnel)</span>
              <input
                className={styles.input}
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder="Ex. Quatrième de couverture officielle, Entretien auteur…"
              />
            </label>
            <label className={styles.field}>
              <span className={styles.label}>URL web, PDF, DOCX ou YouTube (en ligne)</span>
              <input
                className={styles.input}
                value={manualUrl}
                onChange={(e) => setManualUrl(e.target.value)}
                disabled={offline}
                placeholder={offline ? "Indisponible hors-ligne — collez du texte ci-dessous" : "https://... (.pdf, .docx, page web, YouTube)"}
              />
            </label>
          </div>
          <label className={styles.field}>
            <span className={styles.label}>Ou texte collé (4e de couverture, extrait, notes — 100 % hors-ligne)</span>
            <textarea
              className={styles.textarea}
              rows={4}
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder="Collez ici le résumé officiel, une critique ou des notes fiables sur ce livre…"
            />
          </label>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className={styles.iconBtn} onClick={() => setShowAddForm(false)}>
              Annuler
            </button>
            <button type="submit" className={styles.primaryBtn} disabled={addingManual || (!manualUrl.trim() && !manualText.trim())}>
              {addingManual ? "Ajout…" : "Ajouter au dossier"}
            </button>
          </div>
        </form>
      )}

      {/* 4. Filtres Magazine par catégorie */}
      <div className={styles.chipRow}>
        {CATEGORY_FILTERS.map((f) => {
          const count =
            f.id === "all"
              ? sources.length
              : sources.filter((s) => (s.category || "summary_analysis") === f.id).length;
          return (
            <button
              key={f.id}
              type="button"
              className={`${styles.chip} ${categoryFilter === f.id ? styles.chipActive : ""}`}
              onClick={() => setCategoryFilter(f.id)}
            >
              {f.label} ({count})
            </button>
          );
        })}
      </div>

      {/* 5. Grille Magazine type Blog Automatique */}
      {filteredSources.length === 0 ? (
        <div className={styles.card}>
          <p className={styles.muted}>
            {isCollecting
              ? "Collecte en cours… les cartes sources vont apparaître automatiquement."
              : "Aucune source dans cette catégorie."}
          </p>
        </div>
      ) : (
        <div className={styles.grid2}>
          {filteredSources.map((src, idx) => {
            const {
              id: srcId,
              selected = true,
              source_type: srcType,
              editorial_title: edTitle,
              title,
              url,
              domain,
              author_or_channel: channel,
              summary,
              snippet,
              key_points: points,
              spoiler_warning: hasSpoiler,
              embed_url: embedUrl,
              thumbnail,
              fetched,
              extracted_chars: extChars,
              document_kind: docKind,
            } = src;
            const docBadge =
              docKind === "full_book_pdf"
                ? "PDF · Livre entier"
                : docKind === "study_sheet_pdf"
                  ? "PDF · Fiche"
                  : docKind === "doc"
                    ? "DOC / DOCX"
                    : null;
            const safeEmbed = embedUrl ? sanitizeSafeVideoEmbedUrl(embedUrl) : null;
            const cardUid = srcId || `${url}-${idx}`;

            return (
              <article
                key={cardUid}
                className={styles.card}
                style={{ opacity: selected ? 1 : 0.55 }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.78rem", fontWeight: 650, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={selected}
                      disabled={!srcId}
                      onChange={(e) => {
                        if (srcId) void onToggleSource(srcId, e.target.checked);
                      }}
                    />
                    {selected ? "Retenue pour la fiche" : "Exclue"}
                  </label>
                  <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                    {srcType === "video" && (
                      <span className={`${styles.badge} ${styles.badgeAccent}`}>
                        <Film size={11} /> Vidéo
                      </span>
                    )}
                    {srcType === "radio" && (
                      <span className={styles.badge}>
                        <Radio size={11} /> Radio / Podcast
                      </span>
                    )}
                    {fetched && (extChars ?? 0) > 0 && (
                      <span className={styles.badge}>Lu ({Math.round((extChars ?? 0) / 100) / 10}k car.)</span>
                    )}
                    {docBadge && (
                      <span className={`${styles.badge} ${styles.badgeAccent}`}>{docBadge}</span>
                    )}
                    {hasSpoiler && (
                      <span className={styles.badge} style={{ color: "#b45309" }}>
                        <AlertTriangle size={11} /> Spoiler
                      </span>
                    )}
                    {srcId && (
                      <button
                        type="button"
                        className={styles.iconBtn}
                        style={{ padding: "4px 6px" }}
                        title="Supprimer cette source"
                        onClick={() => void onDeleteSource(srcId)}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>

                <h4 className={styles.cardTitle}>{edTitle || title}</h4>
                <div className={styles.muted} style={{ fontSize: "0.78rem" }}>
                  {channel || domain}
                  {url && (
                    <>
                      {" · "}
                      <a href={url} target="_blank" rel="noopener noreferrer" className={styles.sourceLink}>
                        Ouvrir <ExternalLink size={11} style={{ display: "inline" }} />
                      </a>
                    </>
                  )}
                </div>

                {safeEmbed && (
                  <div style={{ borderRadius: 10, overflow: "hidden", border: "1px solid var(--border-subtle)" }}>
                    {playingVideoId === cardUid ? (
                      <iframe
                        src={safeEmbed}
                        title={edTitle || title}
                        style={{ width: "100%", aspectRatio: "16 / 9", border: 0, display: "block" }}
                        sandbox="allow-scripts allow-same-origin allow-presentation"
                        referrerPolicy="no-referrer"
                        allow="encrypted-media; picture-in-picture"
                        allowFullScreen
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPlayingVideoId(cardUid)}
                        disabled={offline}
                        style={{
                          position: "relative",
                          width: "100%",
                          padding: 0,
                          border: 0,
                          background: "#111",
                          cursor: offline ? "not-allowed" : "pointer",
                          display: "block",
                        }}
                      >
                        {thumbnail && (
                          <img
                            src={thumbnail}
                            alt={title}
                            style={{ width: "100%", aspectRatio: "16 / 9", objectFit: "cover", opacity: 0.82, display: "block" }}
                          />
                        )}
                        <span
                          style={{
                            position: "absolute",
                            inset: 0,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: "#fff",
                            fontWeight: 700,
                            gap: 6,
                          }}
                        >
                          <Play size={22} /> {offline ? "Vidéo (en ligne)" : "Lire la vidéo"}
                        </span>
                      </button>
                    )}
                  </div>
                )}

                <p className={styles.prose}>{summary || snippet}</p>

                {points && points.length > 0 && (
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {points.map((pt, pIdx) => (
                      <li key={pIdx} className={styles.muted} style={{ lineHeight: 1.45 }}>
                        {pt}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
