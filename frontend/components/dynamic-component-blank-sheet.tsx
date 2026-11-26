"use client";

import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  LoaderCircle,
  PenTool,
  RotateCcw,
  Send,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import type { BlankSheetOutputData } from "@/lib/api";
import { MathMarkdown } from "./math-markdown";
import styles from "./dynamic-component-renderer.module.css";

export function BlankSheetBrickWidget({
  title,
  subtitle,
  data,
  running,
  onSubmitAttempt,
}: {
  title: string;
  subtitle?: string;
  data?: BlankSheetOutputData;
  running: boolean;
  onSubmitAttempt: (text: string, nextRound: number) => Promise<void>;
}) {
  const isGraded = data?.status === "graded" && typeof data?.score === "number";
  const currentRound = isGraded ? Number(data?.round || 1) : 0;
  const nextRound = currentRound + 1;

  const [draftText, setDraftText] = useState<string>(() => data?.user_text ?? "");
  const [showSpoilerSynthesis, setShowSpoilerSynthesis] = useState(false);

  const wordCount = draftText.trim() ? draftText.trim().split(/\s+/).length : 0;
  const rounds = data?.rounds_history ?? [];
  const mastered = data?.mastered ?? [];
  const corrections = data?.corrections ?? [];
  const missing = data?.missing_concepts ?? [];
  const pillars = data?.expected_pillars ?? [];

  async function handleSend() {
    const cleaned = draftText.trim();
    if (!cleaned || running) return;
    await onSubmitAttempt(cleaned, nextRound);
  }

  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <div>
          <h4 className={styles.panelTitle} style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
            <PenTool size={15} />
            <span>{title}</span>
          </h4>
          <p className={styles.panelSub}>
            {subtitle ||
              data?.prompt_consigne ||
              "Sans regarder vos notes, écrivez tout ce que vous savez sur le sujet : l'agent corrige vos erreurs, pointe vos oublis et vous relance."}
          </p>
        </div>

        <div className={styles.topBarActions}>
          {isGraded && (
            <>
              <span className={styles.badge}>Tour #{currentRound}</span>
              <span className={styles.badge}>{data?.grade_20 || `${Math.round((data?.score ?? 0) / 5)} / 20`}</span>
              {data?.progress_delta && (
                <span className={`${styles.badge} ${styles.tonePositive}`}>
                  {data.progress_delta}
                </span>
              )}
            </>
          )}
        </div>
      </div>

      {/* Historique visuel de progression des allers-retours */}
      {rounds.length > 0 && (
        <div className={styles.chipRow} style={{ marginBottom: 12 }}>
          {rounds.map((r) => (
            <button
              key={`round-${r.round}`}
              type="button"
              className={`${styles.chip} ${r.round === currentRound ? styles.chipActive : ""}`}
              onClick={() => {
                if (r.user_text) setDraftText(r.user_text);
              }}
              title="Cliquer pour recharger le texte de ce tour dans l'éditeur"
            >
              Tour {r.round} · {r.score}/100 ({r.grade_20 || `${Math.round(r.score / 5)}/20`})
            </button>
          ))}
        </div>
      )}

      {/* Axes suggérés avant la 1re soumission (sans dévoiler les réponses) */}
      {!isGraded && pillars.length > 0 && (
        <div className={styles.bentoCard} style={{ marginBottom: 12 }}>
          <strong style={{ fontSize: 12.5 }}>Pistes de structure (sans spoiler) :</strong>
          <div className={styles.chipRow}>
            {pillars.map((p) => (
              <span key={p} className={styles.badge}>
                {p}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Retour détaillé de l'Agent Correcteur */}
      {isGraded && (
        <div className={styles.formStack} style={{ marginBottom: 14 }}>
          {/* Jauge de maîtrise + Verdict */}
          <div className={styles.bentoCard}>
            <div className={styles.gaugeWrap}>
              <div className={styles.gaugeNumber}>{Math.max(0, Math.min(100, data?.score ?? 0))}%</div>
              <div className={styles.gaugeTrack}>
                <div
                  className={styles.gaugeFill}
                  style={{
                    transform: `scaleX(${Math.max(0, Math.min(100, data?.score ?? 0)) / 100})`,
                  }}
                />
              </div>
            </div>
            {data?.verdict && <p className={styles.bentoBody}>{data.verdict}</p>}
          </div>

          {/* 1. Ce qui est maîtrisé */}
          {mastered.length > 0 && (
            <div className={styles.bentoCard}>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <CheckCircle2 size={15} className={styles.tonePositive} />
                <strong className={styles.tonePositive} style={{ fontSize: 13 }}>
                  Acquis & Bien restitué ({mastered.length})
                </strong>
              </div>
              <ul style={{ margin: "2px 0 0", paddingLeft: 18, fontSize: 12.5, lineHeight: 1.5 }}>
                {mastered.map((m, idx) => (
                  <li key={`mast-${idx}`}>
                    <MathMarkdown content={m} inline />
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* 2. Corrections chirurgicales (Ce que vous avez dit -> Correction) */}
          {corrections.length > 0 && (
            <div className={styles.formStack}>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <AlertCircle size={15} className={styles.toneNegative} />
                <strong className={styles.toneNegative} style={{ fontSize: 13 }}>
                  Erreurs & Imprécisions corrigées ({corrections.length})
                </strong>
              </div>
              <div className={styles.bentoGrid}>
                {corrections.map((c, idx) => (
                  <article key={`corr-${idx}`} className={styles.bentoCard}>
                    <div style={{ fontSize: 12, opacity: 0.85 }}>
                      <strong>Votre passage :</strong> « {c.user_quote} »
                    </div>
                    <div className={styles.toneNegative} style={{ fontSize: 12 }}>
                      <strong>Problème :</strong> {c.issue}
                    </div>
                    <div style={{ fontSize: 12.5 }}>
                      <strong className={styles.tonePositive}>Correction exacte :</strong>{" "}
                      <MathMarkdown content={c.correction} inline />
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}

          {/* 3. Oublis & Questions de relance socratiques */}
          {missing.length > 0 && (
            <div className={styles.bentoCard}>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <HelpCircle size={15} />
                <strong style={{ fontSize: 13 }}>
                  Notions oubliées à compléter au prochain tour ({missing.length})
                </strong>
              </div>
              <div className={styles.formStack} style={{ marginTop: 4 }}>
                {missing.map((m, idx) => (
                  <div key={`miss-${idx}`} style={{ fontSize: 12.5 }}>
                    <span className={styles.badge} style={{ marginRight: 6 }}>
                      {m.concept}
                    </span>
                    <span className={styles.bentoBody}>{m.hint_question}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. Défi pour l'aller-retour suivant */}
          {data?.next_challenge && (
            <div className={styles.noticeBanner}>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                <Sparkles size={14} />
                <strong>Relance pour le Tour #{nextRound} :</strong>
              </div>
              <div>
                <MathMarkdown content={data.next_challenge} />
              </div>
            </div>
          )}

          {/* 5. Synthèse modèle idéale (masquée par défaut pour ne pas gâcher l'aller-retour) */}
          {data?.ideal_synthesis && (
            <div>
              <button
                type="button"
                className={styles.btn}
                style={{ minHeight: 30, padding: "4px 10px", fontSize: 12 }}
                onClick={() => setShowSpoilerSynthesis((v) => !v)}
              >
                {showSpoilerSynthesis ? <EyeOff size={13} /> : <Eye size={13} />}
                <span>
                  {showSpoilerSynthesis
                    ? "Refermer la synthèse de référence"
                    : "Terminer et voir la copie idéale complète (Spoiler)"}
                </span>
              </button>
              {showSpoilerSynthesis && (
                <div className={styles.examAnswerBox} style={{ marginTop: 8 }}>
                  <div className={styles.markdownProse}>
                    <MathMarkdown content={data.ideal_synthesis} />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Zone d'écriture de la Page Blanche (initiale ou aller-retour d'amélioration) */}
      <div className={styles.blankSheetComposer}>
        <div className={styles.fieldLabel}>
          <span>
            {isGraded
              ? `Améliorez et complétez votre copie (Tour #${nextRound})`
              : "Votre Feuille Blanche — écrivez de mémoire tout ce que vous savez"}
          </span>
          <span className={styles.badge}>{wordCount} mot(s)</span>
        </div>

        <textarea
          className={styles.textarea}
          style={{ minHeight: isGraded ? 135 : 185, lineHeight: 1.6 }}
          placeholder="Lancez-vous librement : définitions, dates, formules, raisonnements, schémas expliqués avec vos mots, exemples… Même si vous hésitez sur un détail, écrivez votre hypothèse pour que le correcteur la vérifie !"
          value={draftText}
          disabled={running}
          onChange={(ev) => setDraftText(ev.target.value)}
        />

        <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <button
            type="button"
            className={styles.btn}
            disabled={running || !draftText}
            onClick={() => setDraftText("")}
          >
            <RotateCcw size={13} />
            <span>Vider la feuille</span>
          </button>

          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={running || !draftText.trim()}
            onClick={() => void handleSend()}
          >
            {running ? (
              <>
                <LoaderCircle size={14} className={styles.spin} />
                <span>Correction par l&apos;agent en cours…</span>
              </>
            ) : isGraded ? (
              <>
                <ArrowRight size={14} />
                <span>Soumettre ma version corrigée (Tour #{nextRound})</span>
              </>
            ) : (
              <>
                <Send size={14} />
                <span>Soumettre ma Page Blanche au Correcteur</span>
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
