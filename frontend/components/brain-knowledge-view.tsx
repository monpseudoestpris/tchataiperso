"use client";

/**
 * Base de Connaissances & Enseignements classée par thèmes (consultable, extraction à la demande).
 * Consomme `/api/brain/knowledge*` et rend tout contenu via `<BrainRichText />`.
 */

import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Compass,
  Hash,
  Layers,
  Lightbulb,
  Loader2,
  Pin,
  Search,
  Sparkles,
  Trash2,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  deleteBrainKnowledgeItem,
  extractBrainKnowledge,
  fetchBrainKnowledge,
  updateBrainKnowledgeItem,
  type BrainKnowledgeItem,
  type BrainKnowledgeListResponse,
  type BrainNoteSummary,
} from "@/lib/brain-api";
import { BrainRichText } from "@/lib/brain-rich-text";
import { getBrainThemeColor } from "@/lib/brain-theme-colors";
import styles from "./brain-studio.module.css";

export interface BrainKnowledgeViewProps {
  notes: BrainNoteSummary[];
  activeNoteId?: string | null;
  activeFolder?: string;
  onOpenNote: (noteId: string) => void;
}

const KIND_META: Readonly<
  Record<string, { label: string; icon: typeof Lightbulb; tone: string }>
> = {
  enseignement: { label: "Enseignement", icon: Lightbulb, tone: "#6366f1" },
  concept: { label: "Concept", icon: BookOpen, tone: "#0284c7" },
  principe: { label: "Principe", icon: Compass, tone: "#059669" },
  methode: { label: "Méthode", icon: Wrench, tone: "#d97706" },
  chiffre_cle: { label: "Chiffre clé", icon: Hash, tone: "#7c3aed" },
  attention: { label: "Vigilance", icon: AlertTriangle, tone: "#dc2626" },
};

export function BrainKnowledgeView({
  notes,
  activeNoteId = null,
  activeFolder = "",
  onOpenNote,
}: BrainKnowledgeViewProps) {
  const activeNotes = useMemo(() => notes.filter((n) => n.status !== "archive"), [notes]);
  const [data, setData] = useState<BrainKnowledgeListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [selectedTheme, setSelectedTheme] = useState<string>("");
  const [selectedKind, setSelectedKind] = useState<string>("");
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const [extractTarget, setExtractTarget] = useState<string>(activeNoteId ? `note:${activeNoteId}` : "all");
  const [extracting, setExtracting] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);

  const loadKnowledge = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetchBrainKnowledge(
          {
            theme: selectedTheme || undefined,
            kind: selectedKind || undefined,
            q: searchQuery.trim() || undefined,
            pinned_only: pinnedOnly || undefined,
          },
          signal,
        );
        if (!signal?.aborted) {
          setData(res);
          setError(null);
        }
      } catch (err) {
        if (!signal?.aborted) {
          setError(err instanceof Error ? err.message : "Impossible de charger la base de connaissances.");
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [selectedTheme, selectedKind, searchQuery, pinnedOnly],
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadKnowledge(controller.signal);
    }, searchQuery.trim() ? 180 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadKnowledge, searchQuery]);

  const handleExtractOnDemand = async () => {
    if (extracting) return;
    setExtracting(true);
    setError(null);
    setStatusMsg(null);
    try {
      const payload = extractTarget.startsWith("note:")
        ? { note_id: extractTarget.slice(5) }
        : extractTarget.startsWith("folder:")
          ? { folder: extractTarget.slice(7) }
          : activeFolder
            ? { folder: activeFolder }
            : {};
      const res = await extractBrainKnowledge(payload);
      setStatusMsg(
        res.extracted_count > 0
          ? `${res.extracted_count} connaissance(s) extraite(s) depuis ${res.notes_processed} note(s) et classée(s) par thème.`
          : "Aucune nouvelle connaissance substantielle détectée sur cette sélection.",
      );
      await loadKnowledge();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'extraction des connaissances.");
    } finally {
      setExtracting(false);
    }
  };

  const handleTogglePin = async (item: BrainKnowledgeItem) => {
    if (busyItemId) return;
    setBusyItemId(item.id);
    try {
      await updateBrainKnowledgeItem(item.id, { pinned: !item.pinned });
      await loadKnowledge();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de mettre à jour l'épinglage.");
    } finally {
      setBusyItemId(null);
    }
  };

  const handleDelete = async (itemId: string) => {
    if (busyItemId) return;
    setBusyItemId(itemId);
    try {
      await deleteBrainKnowledgeItem(itemId);
      await loadKnowledge();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de supprimer cet élément.");
    } finally {
      setBusyItemId(null);
    }
  };

  const groupedByTheme = useMemo(() => {
    const map = new Map<string, BrainKnowledgeItem[]>();
    for (const item of data?.items ?? []) {
      const list = map.get(item.theme) ?? [];
      list.push(item);
      map.set(item.theme, list);
    }
    return Array.from(map.entries());
  }, [data]);

  const distinctFolders = useMemo(() => {
    const s = new Set<string>();
    for (const n of activeNotes) {
      if (n.folder) s.add(n.folder);
    }
    return Array.from(s).sort();
  }, [activeNotes]);

  return (
    <main className={styles.paperPane} style={{ overflowY: "auto" }}>
      <div className={styles.knowledgeWrap}>
        <header className={styles.modeHeader}>
          <div>
            <h1 className={styles.modeTitle}>
              <Layers size={18} className={styles.inboxIcon} aria-hidden="true" />
              <span>Base de Connaissances &amp; Enseignements</span>
            </h1>
            <p className={styles.modeSubtitle}>
              Extrayez à la demande les principes, concepts et enseignements clés de vos notes, audios et vidéos, classés par thèmes.
            </p>
          </div>

          <div className={styles.fluxCardActions}>
            <select
              className={styles.propSelect}
              style={{ width: "auto", maxWidth: 250 }}
              value={extractTarget}
              onChange={(e) => setExtractTarget(e.target.value)}
              aria-label="Source d'extraction des connaissances"
            >
              <option value="all">
                {activeFolder ? `Dossier actif (${activeFolder})` : "Notes récentes du coffre"}
              </option>
              {distinctFolders.map((f) => (
                <option key={`folder:${f}`} value={`folder:${f}`}>
                  Dossier : {f}
                </option>
              ))}
              {activeNotes.slice(0, 40).map((n) => (
                <option key={`note:${n.note_id}`} value={`note:${n.note_id}`}>
                  Note : {n.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
              onClick={() => void handleExtractOnDemand()}
              disabled={extracting || activeNotes.length === 0}
            >
              {extracting ? <Loader2 size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
              <span>{extracting ? "Extraction en cours…" : "Extraire à la demande"}</span>
            </button>
          </div>
        </header>

        {/* Statistiques compactes */}
        <div className={styles.reviewStatsRow}>
          <div className={styles.reviewStatCard}>
            <span className={styles.reviewStatValue}>{data?.total_count ?? 0}</span>
            <span className={styles.reviewStatLabel}>Enseignements capitalisés</span>
          </div>
          <div className={styles.reviewStatCard}>
            <span className={styles.reviewStatValue}>{data?.themes.length ?? 0}</span>
            <span className={styles.reviewStatLabel}>Thèmes structurés</span>
          </div>
          <div className={styles.reviewStatCard}>
            <span className={styles.reviewStatValue}>{data?.pinned_count ?? 0}</span>
            <span className={styles.reviewStatLabel}>Essentiels épinglés</span>
          </div>
        </div>

        {statusMsg && (
          <div className={styles.statusToast} style={{ borderRadius: 10, border: "1px solid color-mix(in srgb, #16a34a 28%, transparent)" }}>
            <span>{statusMsg}</span>
            <button type="button" className={styles.ghostIconBtn} onClick={() => setStatusMsg(null)}>
              Fermer
            </button>
          </div>
        )}

        {error && (
          <div className={styles.fluxCard} style={{ borderColor: "#dc2626" }}>
            <span className={styles.modalError}>{error}</span>
            <button type="button" className={styles.iconBtn} onClick={() => void loadKnowledge()}>
              Réessayer
            </button>
          </div>
        )}

        {/* Barre de recherche & filtres par nature */}
        <div className={styles.knowledgeFilterBar}>
          <div className={styles.searchWrap} style={{ margin: 0, flex: "1 1 240px" }}>
            <Search size={14} aria-hidden="true" />
            <input
              type="text"
              className={styles.searchInput}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher un enseignement, un thème, une formule…"
              aria-label="Rechercher dans la base de connaissances"
            />
          </div>

          <div className={styles.docModeSwitch} role="group" aria-label="Filtrer par nature">
            <button
              type="button"
              className={`${styles.docModeBtn} ${selectedKind === "" ? styles.docModeBtnActive : ""}`}
              onClick={() => setSelectedKind("")}
            >
              Tout
            </button>
            {Object.entries(KIND_META).map(([k, meta]) => (
              <button
                key={k}
                type="button"
                className={`${styles.docModeBtn} ${selectedKind === k ? styles.docModeBtnActive : ""}`}
                onClick={() => setSelectedKind((prev) => (prev === k ? "" : k))}
              >
                {meta.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`${styles.iconBtn} ${pinnedOnly ? styles.ghostIconBtnActive : ""}`}
            onClick={() => setPinnedOnly((v) => !v)}
          >
            <Pin size={13} aria-hidden="true" />
            <span>Épinglés</span>
          </button>
        </div>

        {/* Bandeau des thèmes */}
        {(data?.themes.length ?? 0) > 0 && (
          <div className={styles.tagCloud} role="group" aria-label="Filtrer par thème">
            <button
              type="button"
              className={`${styles.tagChip} ${selectedTheme === "" ? styles.tagChipActive : ""}`}
              onClick={() => setSelectedTheme("")}
            >
              Tous les thèmes ({data?.total_count ?? 0})
            </button>
            {data?.themes.map((t) => {
              const tone = getBrainThemeColor(t.theme);
              const active = selectedTheme.toLowerCase() === t.theme.toLowerCase();
              return (
                <button
                  key={t.theme}
                  type="button"
                  className={styles.tagChip}
                  style={{
                    color: active ? "#ffffff" : tone,
                    borderColor: `color-mix(in srgb, ${tone} ${active ? "90%" : "36%"}, transparent)`,
                    background: active ? tone : `color-mix(in srgb, ${tone} 10%, transparent)`,
                    fontWeight: active ? 650 : 550,
                  }}
                  onClick={() => setSelectedTheme((prev) => (prev.toLowerCase() === t.theme.toLowerCase() ? "" : t.theme))}
                >
                  {t.theme} · {t.count}
                </button>
              );
            })}
          </div>
        )}

        {/* Contenu principal */}
        {loading ? (
          <div className={styles.emptyState} style={{ padding: "48px 16px" }}>
            <Loader2 size={24} className={styles.inboxIcon} aria-hidden="true" />
            <p className={styles.emptyDesc}>Chargement de votre base de connaissances…</p>
          </div>
        ) : groupedByTheme.length === 0 ? (
          <div className={styles.emptyState} style={{ padding: "48px 16px" }}>
            <Lightbulb size={28} className={styles.inboxIcon} aria-hidden="true" />
            <p className={styles.emptyTitle}>
              {(data?.total_count ?? 0) === 0
                ? "Votre base de connaissances est prête"
                : "Aucun enseignement ne correspond à ces filtres"}
            </p>
            <p className={styles.emptyDesc}>
              {(data?.total_count ?? 0) === 0
                ? "Choisissez une note, un enregistrement audio ou un dossier ci-dessus et cliquez sur « Extraire à la demande » pour capitaliser vos enseignements."
                : "Effacez le filtre de thème ou de recherche pour revoir tous vos enseignements."}
            </p>
            {(data?.total_count ?? 0) === 0 && activeNotes.length > 0 && (
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
                onClick={() => void handleExtractOnDemand()}
                disabled={extracting}
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>Extraire depuis mes notes</span>
              </button>
            )}
          </div>
        ) : (
          <div className={styles.knowledgeThemesStack}>
            {groupedByTheme.map(([themeName, themeItems]) => {
              const tone = getBrainThemeColor(themeName);
              return (
                <section key={themeName} className={styles.knowledgeThemeGroup}>
                  <div className={styles.knowledgeThemeHeader}>
                    <span
                      className={styles.themeIdeaBadge}
                      style={{
                        color: tone,
                        background: `color-mix(in srgb, ${tone} 13%, transparent)`,
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{ width: 7, height: 7, borderRadius: 999, background: tone }}
                      />
                      {themeName}
                    </span>
                    <span className={styles.countBadge}>
                      {themeItems.length} enseignement{themeItems.length > 1 ? "s" : ""}
                    </span>
                  </div>

                  <div className={styles.knowledgeGrid}>
                    {themeItems.map((item) => {
                      const meta = KIND_META[item.kind] ?? KIND_META.enseignement;
                      const KindIcon = meta.icon;
                      const isBusy = busyItemId === item.id;
                      return (
                        <article
                          key={item.id}
                          className={styles.knowledgeCard}
                          style={{ borderTop: `3px solid ${tone}` }}
                        >
                          <div className={styles.knowledgeCardTop}>
                            <span
                              className={styles.knowledgeKindPill}
                              style={{
                                color: meta.tone,
                                background: `color-mix(in srgb, ${meta.tone} 11%, transparent)`,
                              }}
                            >
                              <KindIcon size={11} aria-hidden="true" />
                              <span>{meta.label}</span>
                            </span>
                            <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                              <button
                                type="button"
                                className={`${styles.ghostIconBtn} ${item.pinned ? styles.ghostIconBtnActive : ""}`}
                                style={{ minHeight: 24, padding: "2px 5px" }}
                                disabled={isBusy}
                                onClick={() => void handleTogglePin(item)}
                                title={item.pinned ? "Désépingler" : "Épingler cet enseignement"}
                                aria-label="Épingler"
                              >
                                <Pin size={12} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className={styles.ghostIconBtn}
                                style={{ minHeight: 24, padding: "2px 5px" }}
                                disabled={isBusy}
                                onClick={() => void handleDelete(item.id)}
                                title="Retirer de la base de connaissances"
                                aria-label="Supprimer"
                              >
                                <Trash2 size={12} aria-hidden="true" />
                              </button>
                            </div>
                          </div>

                          <h3 className={styles.knowledgeCardTitle}>
                            <BrainRichText text={item.title} />
                          </h3>

                          <p className={styles.knowledgeCardSummary}>
                            <BrainRichText text={item.summary} />
                          </p>

                          {item.application && (
                            <div className={styles.knowledgeAppBox}>
                              <span className={styles.knowledgeAppLabel}>Mise en pratique</span>
                              <p className={styles.knowledgeAppText}>
                                <BrainRichText text={item.application} />
                              </p>
                            </div>
                          )}

                          {item.quote && (
                            <blockquote className={styles.knowledgeQuote}>
                              « <BrainRichText text={item.quote} /> »
                            </blockquote>
                          )}

                          <footer className={styles.knowledgeCardFooter}>
                            <button
                              type="button"
                              className={styles.tableLink}
                              onClick={() => onOpenNote(item.note_id)}
                            >
                              <span>{item.note_title}</span>
                              <ArrowUpRight size={11} style={{ marginLeft: 3, display: "inline" }} aria-hidden="true" />
                            </button>
                          </footer>
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
