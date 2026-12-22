"use client";

import { Check, Folder, Link2, Plus, RefreshCw, Sparkles, Tag, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  analyzeBrainNote,
  fetchBrainNote,
  updateBrainNote,
  type BrainNoteAnalysis,
  type BrainNoteDetail,
  type BrainNoteSummary,
  type BrainRelationType,
  type BrainSuggestedLink,
} from "@/lib/brain-api";
import { getBrainThemeColor } from "@/lib/brain-theme-colors";
import styles from "./brain-studio.module.css";

const REL_LABEL: Record<BrainRelationType, string> = {
  references: "référence",
  depends_on: "dépend de",
  contradicts: "contredit",
  precedes: "précède",
  causes: "cause",
  improves: "améliore",
};

const REL_OPTIONS: BrainRelationType[] = [
  "references",
  "depends_on",
  "improves",
  "precedes",
  "causes",
  "contradicts",
];

export interface BrainAnalyzeModalProps {
  noteId: string | null;
  allNotes?: BrainNoteSummary[];
  existingThemes?: string[];
  onClose: () => void;
  onApplied: (updated: BrainNoteDetail) => Promise<void>;
}

export function BrainAnalyzeModal({
  noteId,
  allNotes = [],
  existingThemes = [],
  onClose,
  onApplied,
}: BrainAnalyzeModalProps) {
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<BrainNoteAnalysis | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState("");
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = useState("");

  const [linkItems, setLinkItems] = useState<BrainSuggestedLink[]>([]);
  const [selectedLinks, setSelectedLinks] = useState<Record<string, boolean>>({});
  const [manualPickId, setManualPickId] = useState("");

  const [summaryPct, setSummaryPct] = useState<number>(0);
  const [initialExistingPct, setInitialExistingPct] = useState<number>(0);
  const [summaryGeneratedPct, setSummaryGeneratedPct] = useState<number>(0);
  const [summaryDraft, setSummaryDraft] = useState<string>("");
  const [applySummary, setApplySummary] = useState<boolean>(false);
  const [summaryBusy, setSummaryBusy] = useState<boolean>(false);
  const [usePara, setUsePara] = useState<boolean>(false);

  useEffect(() => {
    if (!noteId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [noteId, onClose]);

  useEffect(() => {
    if (!noteId) return;
    const controller = new AbortController();
    void Promise.resolve()
      .then(() => {
        if (!controller.signal.aborted) {
          setLoading(true);
          setError(null);
          setAnalysis(null);
        }
        return analyzeBrainNote(noteId, controller.signal, { use_para: usePara });
      })
      .then((res) => {
        if (controller.signal.aborted) return;
        setAnalysis(res);
        setTitle(res.suggested_title);
        setFolder(res.suggested_folder);
        setAvailableTags(res.suggested_tags);
        setSelectedTags(res.suggested_tags);
        setLinkItems(res.suggested_links);
        const initialChecked: Record<string, boolean> = {};
        for (const lnk of res.suggested_links) {
          initialChecked[lnk.note_id] = true;
        }
        setSelectedLinks(initialChecked);
        setManualPickId("");
        setCustomTagInput("");
        const detectedExistingPct = res.existing_summary_pct ?? 0;
        setInitialExistingPct(detectedExistingPct);
        setSummaryPct(res.summary_pct && res.summary_pct > 0 ? res.summary_pct : detectedExistingPct);
        setSummaryGeneratedPct(res.suggested_summary ? (res.summary_pct ?? 0) : 0);
        setSummaryDraft(res.suggested_summary ?? "");
        setApplySummary(Boolean(res.suggested_summary));
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Analyse indisponible.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [noteId, reloadNonce, usePara]);

  const reusableThemes = useMemo(
    () =>
      existingThemes
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t && !availableTags.includes(t))
        .slice(0, 8),
    [existingThemes, availableTags],
  );

  const extraLinkCandidates = useMemo(() => {
    const existingIds = new Set(linkItems.map((l) => l.note_id));
    if (noteId) existingIds.add(noteId);
    return allNotes.filter((n) => !existingIds.has(n.note_id));
  }, [allNotes, linkItems, noteId]);

  const toggleTag = useCallback((tag: string) => {
    setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  }, []);

  const addTag = useCallback((raw: string) => {
    const clean = raw.trim().replace(/^#+/, "").toLowerCase();
    if (!clean) return;
    setAvailableTags((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setSelectedTags((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setCustomTagInput("");
  }, []);

  const handleAddManualLink = useCallback(
    (targetId: string) => {
      if (!targetId) return;
      const found = allNotes.find((n) => n.note_id === targetId);
      if (!found) return;
      setLinkItems((prev) =>
        prev.some((x) => x.note_id === found.note_id)
          ? prev
          : [
              ...prev,
              {
                note_id: found.note_id,
                title: found.title,
                folder: found.folder,
                relation_type: "references",
                reason: "Ajouté manuellement",
              },
            ],
      );
      setSelectedLinks((prev) => ({ ...prev, [found.note_id]: true }));
      setManualPickId("");
    },
    [allNotes],
  );

  const updateLinkRelation = useCallback((targetId: string, relation: BrainRelationType) => {
    setLinkItems((prev) =>
      prev.map((item) => (item.note_id === targetId ? { ...item, relation_type: relation } : item)),
    );
  }, []);

  const handleGenerateSummary = useCallback(
    async (pct: number) => {
      if (!noteId || summaryBusy) return;
      setSummaryPct(pct);
      if (pct <= 0) {
        setSummaryDraft("");
        setSummaryGeneratedPct(0);
        setApplySummary(false);
        return;
      }
      setSummaryBusy(true);
      setError(null);
      try {
        const res = await analyzeBrainNote(noteId, undefined, { summary_pct: pct });
        setSummaryDraft(res.suggested_summary ?? "");
        setSummaryGeneratedPct(res.suggested_summary ? pct : 0);
        setApplySummary(Boolean(res.suggested_summary));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Impossible de générer la synthèse.");
      } finally {
        setSummaryBusy(false);
      }
    },
    [noteId, summaryBusy],
  );

  if (!noteId) return null;

  const chosenLinkCount = linkItems.filter((l) => selectedLinks[l.note_id]).length;

  const upsertSummarySection = (rawBody: string, newSummary: string, pct: number): string => {
    const section = `## Synthèse détaillée (${pct} %)\n\n${newSummary.trim()}`;
    // Remplace l'intégralité de l'ancienne section Synthèse détaillée (y compris ses sous-parties ###/## et --- internes)
    // jusqu'au Transcript intégral, aux Connexions, aux Cartes mémoire ou à la fin de la note.
    const startMatch = /(?:^|\n)##\s+Synth[èe]se\s+d[ée]taill[ée]e[^\n]*\n/i.exec(rawBody);
    if (startMatch) {
      const startIdx = startMatch.index + (rawBody[startMatch.index] === "\n" ? 1 : 0);
      const afterStart = rawBody.slice(startIdx + startMatch[0].trimStart().length);
      const endBoundaryRe =
        /\n(?:---\s*\n+)?(?=##\s+(?:Transcript\s*\/\s*Contenu\s+int[ée]gral|Connexions|Cartes\s+m[ée]moire|Sch[ée]mas\s*&))/i;
      const endMatch = endBoundaryRe.exec(afterStart);
      if (endMatch) {
        const prefix = rawBody.slice(0, startIdx).replace(/\s+$/, "");
        const suffix = afterStart.slice(endMatch.index + endMatch[0].length).trimStart();
        return `${prefix ? `${prefix}\n\n---\n\n` : ""}${section}\n\n---\n\n${suffix}`;
      }
      const prefix = rawBody.slice(0, startIdx).replace(/\s+$/, "");
      return prefix ? `${prefix}\n\n---\n\n${section}\n` : `${section}\n`;
    }
    const trRe = /(?:\n---\s*\n+)?(##\s+Transcript\s*\/\s*Contenu\s+int[ée]gral)/i;
    if (trRe.test(rawBody)) {
      return rawBody.replace(trRe, `\n\n---\n\n${section}\n\n---\n\n$1`);
    }
    return `${section}\n\n---\n\n${rawBody.trimStart()}`;
  };

  const handleApply = async () => {
    if (!analysis || applying) return;
    setApplying(true);
    setError(null);
    try {
      const current = await fetchBrainNote(noteId);
      const chosenLinks = linkItems.filter((l) => selectedLinks[l.note_id]);
      let nextBody = current.body;
      let finalSummary = summaryDraft.trim();
      let shouldWriteSummary = applySummary && Boolean(finalSummary) && summaryPct > 0;

      // Si l'utilisateur a changé le % de résumé (curseur ou bouton) et clique directement sur Appliquer,
      // on régénère automatiquement le résumé au nouveau % pour remplacer l'ancien en place !
      if (
        summaryPct > 0 &&
        summaryGeneratedPct !== summaryPct &&
        (summaryPct !== initialExistingPct || applySummary)
      ) {
        const genRes = await analyzeBrainNote(noteId, undefined, { summary_pct: summaryPct });
        if (genRes.suggested_summary?.trim()) {
          finalSummary = genRes.suggested_summary.trim();
          shouldWriteSummary = true;
        }
      }

      if (shouldWriteSummary && finalSummary && summaryPct > 0) {
        nextBody = upsertSummarySection(nextBody, finalSummary, summaryPct);
      }
      const missingLinks = chosenLinks.filter((l) => !nextBody.includes(`[[${l.title}`));
      if (missingLinks.length > 0) {
        const block = missingLinks
          .map((l) => {
            const suffix = l.relation_type !== "references" ? `::${l.relation_type}` : "";
            return `- [[${l.title}${suffix}]] — ${l.reason}`;
          })
          .join("\n");
        nextBody = `${nextBody.trimEnd()}${nextBody.trim() ? "\n\n" : ""}## Connexions\n\n${block}\n`;
      }
      const updated = await updateBrainNote(noteId, {
        title: title.trim() || current.title,
        folder: folder.trim(),
        tags: selectedTags,
        body: nextBody,
        commit_message: "Analyse IA : titre, tags et connexions",
      });
      // Propager le thème commun principal aux notes liées cochées pour qu'elles apparaissent ensemble dans la barre de gauche
      const primaryTheme = selectedTags.find((t) => t && t !== "import" && t !== "inbox" && t !== "journal");
      if (primaryTheme && chosenLinks.length > 0) {
        await Promise.all(
          chosenLinks.map(async (lnk) => {
            try {
              const target = await fetchBrainNote(lnk.note_id);
              if (!target.tags.includes(primaryTheme)) {
                await updateBrainNote(lnk.note_id, {
                  tags: [...target.tags, primaryTheme],
                  commit_message: `Thème commun ajouté : #${primaryTheme}`,
                });
              }
            } catch {
              // non bloquant
            }
          }),
        );
      }
      await onApplied(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'appliquer les suggestions.");
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className={styles.modalBackdrop} onClick={onClose}>
      <div
        className={styles.modalCard}
        role="dialog"
        aria-modal="true"
        aria-label="Analyse IA : liens et tags proposés"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHeader}>
          <span className={styles.modalTitle}>
            <Sparkles size={15} className={styles.inboxIcon} aria-hidden="true" />
            <span>Analyse — Liens &amp; Tags proposés</span>
            {analysis && (
              <span className={styles.relBadge} style={{ marginLeft: 6 }}>
                {analysis.ai_used ? "Gemini Helium" : "Analyse locale"}
              </span>
            )}
          </span>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <button
              type="button"
              className={styles.ghostIconBtn}
              onClick={() => setReloadNonce((n) => n + 1)}
              disabled={loading}
              title="Relancer l'analyse"
              aria-label="Relancer l'analyse"
            >
              <RefreshCw size={14} aria-hidden="true" />
            </button>
            <button type="button" className={styles.ghostIconBtn} onClick={onClose} aria-label="Fermer">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {loading ? (
          <div className={styles.emptyState} style={{ padding: "28px 12px" }}>
            <p className={styles.emptyTitle}>Analyse en cours (Gemini Helium)…</p>
            <p className={styles.emptyDesc}>
              Recherche d&apos;un titre clair, des meilleurs tags/thèmes et des pages existantes à relier.
            </p>
          </div>
        ) : error ? (
          <div className={styles.modalError}>{error}</div>
        ) : analysis ? (
          <>
            <div
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: 12,
                paddingRight: 4,
              }}
            >
            <div className={styles.triageRow}>
              <input
                type="text"
                className={styles.propInput}
                style={{ flex: 1 }}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Titre proposé"
                aria-label="Titre proposé"
              />
              <span className={styles.folderBadge}>
                <Folder size={13} aria-hidden="true" />
                <input
                  type="text"
                  className={styles.folderInlineInput}
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                  placeholder="Dossier"
                  aria-label="Dossier proposé"
                />
              </span>
              <label
                className={styles.autoFileToggle}
                title="Proposer un dossier selon la méthode PARA (Projets / Domaines / Ressources / Archives)"
              >
                <input
                  type="checkbox"
                  checked={usePara}
                  onChange={(e) => setUsePara(e.target.checked)}
                />
                <span>PARA</span>
              </label>
            </div>

            {analysis.suggested_metadata &&
              (analysis.suggested_metadata.author || analysis.suggested_metadata.source_date) && (
                <div className={styles.linkContext} style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {analysis.suggested_metadata.author && (
                    <span>Auteur : {analysis.suggested_metadata.author}</span>
                  )}
                  {analysis.suggested_metadata.source_date && (
                    <span>Date : {analysis.suggested_metadata.source_date}</span>
                  )}
                  {analysis.suggested_metadata.source_type && (
                    <span>Type : {analysis.suggested_metadata.source_type}</span>
                  )}
                </div>
              )}

            <div>
              <p className={styles.sectionLabel}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Tag size={12} aria-hidden="true" /> Tags &amp; Thèmes proposés ({selectedTags.length})
                </span>
              </p>
              <div className={styles.tagCloud}>
                {availableTags.length === 0 ? (
                  <span className={styles.wikiEmpty}>Aucun tag détecté — ajoutez-en un ci-dessous.</span>
                ) : (
                  availableTags.map((t) => {
                    const active = selectedTags.includes(t);
                    const tone = getBrainThemeColor(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        className={`${styles.tagChip} ${active ? styles.tagChipActive : ""}`}
                        style={
                          active
                            ? {
                                color: tone,
                                borderColor: tone,
                                background: `color-mix(in srgb, ${tone} 14%, transparent)`,
                                fontWeight: 600,
                              }
                            : {
                                color: tone,
                                borderColor: `color-mix(in srgb, ${tone} 35%, transparent)`,
                                opacity: 0.72,
                              }
                        }
                        onClick={() => toggleTag(t)}
                      >
                        {t}
                      </button>
                    );
                  })
                )}
              </div>

              <div className={styles.triageRow} style={{ marginTop: 8 }}>
                <input
                  type="text"
                  className={styles.propInput}
                  style={{ flex: 1 }}
                  value={customTagInput}
                  onChange={(e) => setCustomTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.code === "Enter") {
                      e.preventDefault();
                      addTag(customTagInput);
                    }
                  }}
                  placeholder="Ajouter un tag ou thème (ex: finance, ia)…"
                  aria-label="Ajouter un tag ou thème"
                />
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => addTag(customTagInput)}
                  disabled={!customTagInput.trim()}
                >
                  <Plus size={13} aria-hidden="true" />
                  <span>Ajouter</span>
                </button>
              </div>

              {reusableThemes.length > 0 && (
                <div className={styles.tagCloud} style={{ marginTop: 6 }}>
                  <span className={styles.wikiEmpty} style={{ alignSelf: "center", marginRight: 4 }}>
                    Thèmes existants :
                  </span>
                  {reusableThemes.map((t) => {
                    const tone = getBrainThemeColor(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        className={styles.tagChip}
                        style={{
                          color: tone,
                          borderColor: `color-mix(in srgb, ${tone} 40%, transparent)`,
                          background: `color-mix(in srgb, ${tone} 8%, transparent)`,
                        }}
                        onClick={() => addTag(t)}
                        title={`Ajouter le thème existant ${t}`}
                      >
                        + {t}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <p className={styles.sectionLabel}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Link2 size={12} aria-hidden="true" /> Liens proposés ({chosenLinkCount}/{linkItems.length})
                </span>
              </p>
              {linkItems.length === 0 ? (
                <p className={styles.wikiEmpty}>
                  Aucune autre note proche détectée automatiquement pour le moment.
                </p>
              ) : (
                <div className={styles.noteList}>
                  {linkItems.map((lnk) => (
                    <div key={lnk.note_id} className={styles.taskRow} style={{ alignItems: "center", gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(selectedLinks[lnk.note_id])}
                        onChange={(e) =>
                          setSelectedLinks((prev) => ({ ...prev, [lnk.note_id]: e.target.checked }))
                        }
                        aria-label={`Relier à ${lnk.title}`}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className={styles.linkCardHeader}>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                            <span>{lnk.title}</span>
                            {typeof lnk.similarity_pct === "number" && (
                              <span
                                className={styles.relBadge}
                                style={{ fontVariantNumeric: "tabular-nums" }}
                                title="Pertinence estimée du lien"
                              >
                                {lnk.similarity_pct} %
                              </span>
                            )}
                          </span>
                          <select
                            className={styles.propSelect}
                            style={{ width: "auto", fontSize: "0.72rem", padding: "2px 6px" }}
                            value={lnk.relation_type}
                            onChange={(e) => updateLinkRelation(lnk.note_id, e.target.value as BrainRelationType)}
                            aria-label={`Type de relation avec ${lnk.title}`}
                          >
                            {REL_OPTIONS.map((rel) => (
                              <option key={rel} value={rel}>
                                {REL_LABEL[rel]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className={styles.linkContext}>
                          {lnk.folder ? `${lnk.folder} · ` : ""}
                          {lnk.reason}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {extraLinkCandidates.length > 0 && (
                <div className={styles.triageRow} style={{ marginTop: 8 }}>
                  <select
                    className={styles.propSelect}
                    style={{ flex: 1 }}
                    value={manualPickId}
                    onChange={(e) => handleAddManualLink(e.target.value)}
                    aria-label="Ajouter un autre lien vers une note existante"
                  >
                    <option value="">+ Ajouter un lien vers une autre note…</option>
                    {extraLinkCandidates.map((n) => (
                      <option key={n.note_id} value={n.note_id}>
                        {n.title}
                        {n.folder ? ` (${n.folder})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <p className={styles.sectionLabel} style={{ margin: 0 }}>
                  Synthèse / Résumé ({summaryPct === 0 ? "désactivé" : `${summaryPct} % du texte`})
                </p>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                  {[0, 25, 50, 75, 100].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`${styles.tagChip} ${summaryPct === pct ? styles.tagChipActive : ""}`}
                      style={{ fontVariantNumeric: "tabular-nums" }}
                      disabled={summaryBusy}
                      onClick={() => void handleGenerateSummary(pct)}
                    >
                      {pct === 0 ? "Sans" : `${pct} %`}
                    </button>
                  ))}
                </div>
              </div>
              <div className={styles.triageRow} style={{ marginTop: 8 }}>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={summaryPct}
                  onChange={(e) => setSummaryPct(Number(e.target.value))}
                  style={{ flex: 1 }}
                  aria-label="Pourcentage de longueur du résumé"
                />
                <button
                  type="button"
                  className={styles.iconBtn}
                  disabled={summaryBusy || summaryPct <= 0}
                  onClick={() => void handleGenerateSummary(summaryPct)}
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>{summaryBusy ? "Synthèse…" : `Générer (${summaryPct} %)`}</span>
                </button>
              </div>
              {summaryDraft && (
                <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                  <label className={styles.taskRow} style={{ alignItems: "center", padding: "4px 6px" }}>
                    <input
                      type="checkbox"
                      checked={applySummary}
                      onChange={(e) => setApplySummary(e.target.checked)}
                    />
                    <span style={{ fontSize: "0.78rem" }}>
                      Mettre à jour la section Synthèse détaillée (le transcript / texte intégral est conservé)
                    </span>
                  </label>
                  <textarea
                    className={styles.captureTextarea}
                    style={{ minHeight: 130, fontSize: "0.82rem" }}
                    value={summaryDraft}
                    onChange={(e) => setSummaryDraft(e.target.value)}
                    aria-label="Synthèse détaillée proposée"
                  />
                </div>
              )}
            </div>
            </div>

            <div
              className={styles.modalFooter}
              style={{
                flexShrink: 0,
                paddingTop: 10,
                borderTop: "1px solid var(--border-subtle, var(--line))",
              }}
            >
              <button type="button" className={styles.iconBtn} onClick={onClose}>
                Ignorer
              </button>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
                onClick={() => void handleApply()}
                disabled={applying}
              >
                <Check size={14} aria-hidden="true" />
                <span>
                  {applying
                    ? "Application…"
                    : `Appliquer (${selectedTags.length} tag${selectedTags.length > 1 ? "s" : ""}, ${chosenLinkCount} lien${chosenLinkCount > 1 ? "s" : ""})`}
                </span>
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
