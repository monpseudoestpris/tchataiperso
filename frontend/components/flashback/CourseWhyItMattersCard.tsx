"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Compass,
  Flame,
  GraduationCap,
  Lightbulb,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import { SmartMathContent } from "./RichMarkdownMath";
import wStyles from "./CourseWhyItMattersCard.module.css";

interface WhyUseItem {
  domain: string;
  title: string;
  detail: string;
  personalized: boolean;
}

interface WhyAnalogyMapping {
  image_part: string;
  course_concept: string;
}

interface WhyBigAnalogy {
  title: string;
  story: string;
  mapping: WhyAnalogyMapping[];
}

export interface ThemeWhyItMattersDto {
  theme_title: string;
  problem_without_course: string;
  real_world_uses: WhyUseItem[];
  fun_fact_anecdote: string;
  for_whats_next: {
    unlocks_chapters: string;
    typical_exam_question: string;
    honest_note: string;
  };
  big_analogies: WhyBigAnalogy[];
  personalized_interest: string;
  updated_at: string;
}

type MiniTab = "problem" | "real" | "next" | "analogy";

const SECTION_ORDER: readonly MiniTab[] = ["problem", "real", "next", "analogy"];

function hasSectionData(d: ThemeWhyItMattersDto | null, sec: MiniTab): boolean {
  if (!d) return false;
  if (sec === "problem") return Boolean(d.problem_without_course);
  if (sec === "real") return d.real_world_uses.length > 0;
  if (sec === "next") return Boolean(d.for_whats_next?.unlocks_chapters || d.for_whats_next?.typical_exam_question);
  return d.big_analogies.length > 0;
}

export interface CourseWhyItMattersCardProps {
  themeId: string;
  open: boolean;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function CourseWhyItMattersCard({
  themeId,
  open,
  onClose,
  onError,
}: CourseWhyItMattersCardProps) {
  const { isOffline } = useOfflineMode();
  const [miniTab, setMiniTab] = useState<MiniTab>("problem");
  const [data, setData] = useState<ThemeWhyItMattersDto | null>(null);
  const [loadedThemeId, setLoadedThemeId] = useState<string | null>(null);
  const [loadingSection, setLoadingSection] = useState<MiniTab | null>(null);

  const activeData = loadedThemeId === themeId ? data : null;
  const isBusy = loadingSection !== null || (open && loadedThemeId !== themeId);

  const generateProgressive = useCallback(
    async (startTab: MiniTab, force: boolean, currentSnapshot: ThemeWhyItMattersDto | null) => {
      if (isOffline) return;
      const ordered: MiniTab[] = [
        startTab,
        ...SECTION_ORDER.filter((s) => s !== startTab),
      ];
      let latest = currentSnapshot;
      for (const sec of ordered) {
        if (!force && hasSectionData(latest, sec)) {
          continue;
        }
        setLoadingSection(sec);
        try {
          const resp = await fetch(
            `/api/flashback/themes/${encodeURIComponent(themeId)}/why-it-matters`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ force, section: sec }),
            },
          );
          if (!resp.ok) {
            throw new Error(`Impossible de générer la carte « À quoi ça sert ? » (HTTP ${resp.status}).`);
          }
          const payload = (await resp.json()) as { data?: ThemeWhyItMattersDto | null };
          if (payload.data) {
            latest = payload.data;
            setData(payload.data);
            setLoadedThemeId(themeId);
          }
        } catch (err) {
          onError(err instanceof Error ? err.message : "Erreur génération « À quoi ça sert ? ».");
          break;
        }
      }
      setLoadingSection(null);
    },
    [isOffline, onError, themeId],
  );

  useEffect(() => {
    if (!open || loadedThemeId === themeId) return;
    let cancelled = false;
    void fetch(`/api/flashback/themes/${encodeURIComponent(themeId)}/why-it-matters`)
      .then(async (resp) => {
        if (!resp.ok || cancelled) return;
        const payload = (await resp.json()) as { data?: ThemeWhyItMattersDto | null };
        if (cancelled) return;
        const existing = payload.data ?? null;
        setData(existing);
        setLoadedThemeId(themeId);
        const missingAny = SECTION_ORDER.some((sec) => !hasSectionData(existing, sec));
        if (missingAny && !isOffline) {
          void generateProgressive("problem", false, existing);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedThemeId(themeId);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [generateProgressive, isOffline, loadedThemeId, open, themeId]);

  if (!open) {
    return null;
  }

  return (
    <section className={wStyles.card} aria-label="À quoi ça sert et grosses analogies">
      <div className={wStyles.header}>
        <div className={wStyles.tabs} role="tablist" aria-label="Angles de lecture rapide">
          <button
            type="button"
            role="tab"
            aria-selected={miniTab === "problem"}
            className={`${wStyles.tabBtn} ${miniTab === "problem" ? wStyles.tabBtnActive : ""}`}
            onClick={() => setMiniTab("problem")}
          >
            <Flame size={13} aria-hidden="true" />
            Le problème
            {loadingSection === "problem" && <Loader2 size={11} className="animate-spin" aria-hidden="true" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={miniTab === "real"}
            className={`${wStyles.tabBtn} ${miniTab === "real" ? wStyles.tabBtnActive : ""}`}
            onClick={() => setMiniTab("real")}
          >
            <Compass size={13} aria-hidden="true" />
            En vrai
            {loadingSection === "real" && <Loader2 size={11} className="animate-spin" aria-hidden="true" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={miniTab === "next"}
            className={`${wStyles.tabBtn} ${miniTab === "next" ? wStyles.tabBtnActive : ""}`}
            onClick={() => setMiniTab("next")}
          >
            <GraduationCap size={13} aria-hidden="true" />
            Pour la suite
            {loadingSection === "next" && <Loader2 size={11} className="animate-spin" aria-hidden="true" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={miniTab === "analogy"}
            className={`${wStyles.tabBtn} ${miniTab === "analogy" ? wStyles.tabBtnActive : ""}`}
            onClick={() => setMiniTab("analogy")}
          >
            <Lightbulb size={13} aria-hidden="true" />
            Grosse analogie
            {loadingSection === "analogy" && <Loader2 size={11} className="animate-spin" aria-hidden="true" />}
          </button>
        </div>

        <div className={wStyles.headerActions}>
          <button
            type="button"
            className={wStyles.iconBtn}
            disabled={isBusy || isOffline}
            title={isOffline ? OFFLINE_DISABLED_REASON : "Régénérer progressivement cette carte"}
            onClick={() => void generateProgressive(miniTab, true, activeData)}
          >
            {isBusy ? (
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw size={12} aria-hidden="true" />
            )}
            Actualiser
          </button>
          <button
            type="button"
            className={wStyles.iconBtn}
            aria-label="Fermer la carte À quoi ça sert"
            onClick={onClose}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className={wStyles.body}>
        {isBusy && !hasSectionData(activeData, miniTab) && (
          <div className={wStyles.statusRow} role="status">
            <Loader2 size={15} className="animate-spin" aria-hidden="true" />
            <span>
              {miniTab === "problem"
                ? "Rédaction du problème sans ce cours (Gemini 4 Neon)…"
                : miniTab === "real"
                  ? "Recherche d'usages réels et d'une anecdote (Gemini 4 Neon)…"
                  : miniTab === "next"
                    ? "Analyse de ce que ce cours débloque pour la suite…"
                    : "Création de grosses analogies parlantes (Gemini 4 Neon)…"}
            </span>
          </div>
        )}

        {!isBusy && !hasSectionData(activeData, miniTab) && (
          <div className={wStyles.statusRow}>
            <span>
              {isOffline
                ? `Onglet non encore généré pour ce cours. ${OFFLINE_DISABLED_REASON}`
                : "Clique sur Actualiser pour générer cet onglet."}
            </span>
          </div>
        )}

        {activeData && miniTab === "problem" && activeData.problem_without_course && (
          <div className={wStyles.problemLead}>
            <SmartMathContent text={activeData.problem_without_course} />
          </div>
        )}

        {activeData && miniTab === "real" && activeData.real_world_uses.length > 0 && (
          <>
            <div className={wStyles.usesGrid}>
              {activeData.real_world_uses.map((u, idx) => (
                <article key={`${u.title}-${idx}`} className={wStyles.useCard}>
                  <div className={wStyles.useDomainRow}>
                    <span>{u.domain}</span>
                    {u.personalized && (
                      <span className={wStyles.persBadge}>
                        <Sparkles size={10} style={{ verticalAlign: "middle" }} aria-hidden="true" />{" "}
                        Ton profil
                      </span>
                    )}
                  </div>
                  <strong>{u.title}</strong>
                  <SmartMathContent text={u.detail} />
                </article>
              ))}
            </div>
            {activeData.fun_fact_anecdote && (
              <div className={wStyles.anecdoteBox}>
                <Sparkles size={14} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                <div>
                  <strong>Ah tiens ! </strong>
                  <SmartMathContent text={activeData.fun_fact_anecdote} />
                </div>
              </div>
            )}
          </>
        )}

        {activeData && miniTab === "next" && (
          <>
            <div className={wStyles.nextGrid}>
              {activeData.for_whats_next.unlocks_chapters && (
                <div className={wStyles.nextCard}>
                  <span className={wStyles.nextLabel}>Ce que ça débloque</span>
                  <SmartMathContent text={activeData.for_whats_next.unlocks_chapters} />
                </div>
              )}
              {activeData.for_whats_next.typical_exam_question && (
                <div className={wStyles.nextCard}>
                  <span className={wStyles.nextLabel}>Question type au contrôle</span>
                  <SmartMathContent text={activeData.for_whats_next.typical_exam_question} />
                </div>
              )}
            </div>
            {activeData.for_whats_next.honest_note && (
              <p className={wStyles.honestNote}>{activeData.for_whats_next.honest_note}</p>
            )}
          </>
        )}

        {activeData && miniTab === "analogy" && (
          <div className={wStyles.analogyList}>
            {activeData.big_analogies.length > 0 ? (
              activeData.big_analogies.map((an, idx) => (
                <article key={`${an.title}-${idx}`} className={wStyles.analogyCard}>
                  <div className={wStyles.analogyTitle}>{an.title}</div>
                  <SmartMathContent text={an.story} />
                  {an.mapping.length > 0 && (
                    <div className={wStyles.mappingList}>
                      {an.mapping.map((pair, pIdx) => (
                        <span key={`${pair.image_part}-${pIdx}`} className={wStyles.mappingChip}>
                          <strong>{pair.image_part}</strong>
                          <ArrowRight size={11} aria-hidden="true" />
                          <span>{pair.course_concept}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </article>
              ))
            ) : (
              <div className={wStyles.statusRow}>
                <span>Clique sur Actualiser pour générer les grosses analogies de ce cours.</span>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
