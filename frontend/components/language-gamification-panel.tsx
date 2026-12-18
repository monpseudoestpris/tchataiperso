"use client";

import { Award, Check, Compass, Gift, Heart, LoaderCircle, Shield, Sparkles, Trophy, X } from "lucide-react";
import { useState } from "react";
import {
  claimQuest,
  openChest,
  startPlacement,
  submitPlacement,
  type PlacementQuestion,
  type PlacementResult,
} from "@/lib/language-api";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import type { LanguageContext } from "./language-studio";
import styles from "./language-studio.module.css";

export function LanguageGamificationPanel({ ctx }: { ctx: LanguageContext }) {
  const g = ctx.profile.gamification;
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Test de positionnement CECRL
  const [placementQs, setPlacementQs] = useState<PlacementQuestion[] | null>(null);
  const [qIdx, setQIdx] = useState(0);
  const [answers, setAnswers] = useState<Array<{ level: string; correct: boolean }>>([]);
  const [placementResult, setPlacementResult] = useState<PlacementResult | null>(null);
  const { isOffline } = useOfflineMode();

  async function handleClaimQuest(questId: string) {
    setBusy(questId);
    setError(null);
    setNotice(null);
    try {
      const res = await claimQuest(ctx.profile.id, questId);
      setNotice(`+${res.reward_xp} XP et 1 coffre gagné !`);
      ctx.onProgress();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleOpenChest() {
    setBusy("chest");
    setError(null);
    setNotice(null);
    try {
      const res = await openChest(ctx.profile.id);
      setNotice(`Coffre ouvert : ${res.reward.label} !`);
      ctx.onProgress();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function launchPlacement() {
    setBusy("placement");
    setError(null);
    setPlacementResult(null);
    try {
      const res = await startPlacement(ctx.profile.id);
      setPlacementQs(res.questions);
      setQIdx(0);
      setAnswers([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function answerPlacement(q: PlacementQuestion, option: string) {
    const nextAnswers = [...answers, { level: q.level, correct: option === q.answer }];
    setAnswers(nextAnswers);
    if (!placementQs || qIdx + 1 < placementQs.length) {
      setQIdx((i) => i + 1);
      return;
    }
    setBusy("placement-submit");
    try {
      const res = await submitPlacement(ctx.profile.id, nextAnswers, true);
      setPlacementResult(res.result);
      setPlacementQs(null);
      ctx.onProgress();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  if (!g) return null;

  const levelRatio = Math.min(1, g.xp_in_level / Math.max(1, g.xp_next_level));
  const unlockedCount = g.badges.filter((b) => b.unlocked).length;

  return (
    <>
      {notice && (
        <div className={styles.card} role="status" style={{ borderColor: "var(--primary)" }}>
          <div className={styles.row}>
            <Sparkles size={16} aria-hidden="true" />
            <strong>{notice}</strong>
          </div>
        </div>
      )}
      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}

      {/* Bandeau Niveau XP / Cœurs / Gel de série / Coffres */}
      <section className={styles.card}>
        <div className={styles.row} style={{ justifyContent: "space-between" }}>
          <div className={styles.row}>
            <span className={styles.stat} title="Niveau d'expérience dans cette langue">
              <Trophy size={16} aria-hidden="true" />
              <strong>Niveau {g.xp_level}</strong>
              <span className={styles.tileMeta}>
                ({g.xp_in_level}/{g.xp_next_level} XP)
              </span>
            </span>
            <span className={styles.stat} title="Cœurs (uniquement en mode Défi, jamais bloquants ; rechargés en révisant)">
              <Heart size={15} aria-hidden="true" />
              <span className={styles.statStrong}>
                {g.hearts}/{g.max_hearts}
              </span>
            </span>
            <span className={styles.stat} title="Gels de série : protège votre série si vous manquez 1 jour">
              <Shield size={15} aria-hidden="true" />
              <span className={styles.statStrong}>{g.streak_freezes}</span> gel(s)
            </span>
          </div>
          <div className={styles.row}>
            {g.unopened_chests > 0 && (
              <button type="button" className={styles.btnPrimary} onClick={() => void handleOpenChest()} disabled={busy !== null}>
                {busy === "chest" ? <LoaderCircle size={15} className="spin" /> : <Gift size={15} />}
                Ouvrir un coffre ({g.unopened_chests})
              </button>
            )}
            <button
              type="button"
              className={styles.btn}
              onClick={() => void launchPlacement()}
              disabled={busy !== null || isOffline}
              title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
            >
              {busy === "placement" ? <LoaderCircle size={15} className="spin" /> : <Compass size={15} />}
              Test de positionnement CECRL
            </button>
          </div>
        </div>
        <div className={styles.progressBar} aria-hidden="true" style={{ marginTop: 10 }}>
          <div className={styles.progressFill} style={{ transform: `scaleX(${levelRatio})` }} />
        </div>
      </section>

      {/* Test de positionnement actif */}
      {placementQs && placementQs[qIdx] && (
        <section className={styles.card} aria-live="polite">
          <div className={styles.row} style={{ justifyContent: "space-between" }}>
            <h3 className={styles.sectionTitle}>
              Test de positionnement · Palier {placementQs[qIdx].level}
            </h3>
            <div className={styles.row}>
              <span className={styles.tileMeta}>
                {qIdx + 1} / {placementQs.length}
              </span>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => {
                  setPlacementQs(null);
                  setAnswers([]);
                  setQIdx(0);
                }}
              >
                <X size={14} aria-hidden="true" /> Abandonner
              </button>
            </div>
          </div>
          <div className={styles.wordCard}>
            <span className={styles.wordTranslation}>{placementQs[qIdx].prompt_fr}</span>
            {placementQs[qIdx].excerpt && (
              <p className={styles.example} lang={ctx.profile.variant}>
                {placementQs[qIdx].excerpt}
              </p>
            )}
            <div className={styles.options}>
              {placementQs[qIdx].options.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className={styles.option}
                  disabled={busy === "placement-submit"}
                  onClick={() => void answerPlacement(placementQs[qIdx], opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {placementResult && (
        <section className={styles.card} role="status" style={{ borderColor: "var(--primary)" }}>
          <div className={styles.row} style={{ justifyContent: "space-between" }}>
            <div>
              <h3 className={styles.sectionTitle}>Niveau recommandé : {placementResult.recommended_level}</h3>
              <p className={styles.muted}>{placementResult.summary_fr} Votre profil a été mis à jour.</p>
            </div>
            <button type="button" className={styles.btnGhost} onClick={() => setPlacementResult(null)}>
              Fermer
            </button>
          </div>
        </section>
      )}

      {/* Quêtes quotidiennes */}
      <section className={styles.card}>
        <h3 className={styles.sectionTitle}>Quêtes du jour</h3>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
          {g.quests.map((q) => {
            const done = q.progress >= q.target;
            const ratio = Math.min(1, q.progress / Math.max(1, q.target));
            return (
              <div key={q.id} className={styles.row} style={{ justifyContent: "space-between" }}>
                <div style={{ flex: 1, minWidth: 180 }}>
                  <div className={styles.row} style={{ justifyContent: "space-between" }}>
                    <span style={{ fontSize: 14, fontWeight: 550 }}>{q.label}</span>
                    <span className={styles.tileMeta}>
                      {q.progress}/{q.target} · +{q.reward_xp} XP + coffre
                    </span>
                  </div>
                  <div className={styles.progressBar} aria-hidden="true" style={{ marginTop: 5 }}>
                    <div className={styles.progressFill} style={{ transform: `scaleX(${ratio})` }} />
                  </div>
                </div>
                {q.claimed ? (
                  <span className={styles.muted}>
                    <Check size={14} style={{ verticalAlign: "middle" }} /> Réclamée
                  </span>
                ) : (
                  <button
                    type="button"
                    className={done ? styles.btnPrimary : styles.btnGhost}
                    disabled={!done || busy !== null}
                    onClick={() => void handleClaimQuest(q.id)}
                  >
                    {busy === q.id ? <LoaderCircle size={14} className="spin" /> : "Réclamer"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Badges */}
      <section className={styles.card}>
        <div className={styles.row} style={{ justifyContent: "space-between" }}>
          <h3 className={styles.sectionTitle}>Badges</h3>
          <span className={styles.tileMeta}>
            {unlockedCount} / {g.badges.length} débloqués
          </span>
        </div>
        <div className={styles.grid} style={{ marginTop: 10 }}>
          {g.badges.map((b) => (
            <div
              key={b.id}
              className={styles.tile}
              style={{ cursor: "default", opacity: b.unlocked ? 1 : 0.48 }}
            >
              <span className={styles.row}>
                <Award size={15} aria-hidden="true" />
                <span className={styles.tileTitle}>{b.label}</span>
              </span>
              <span className={styles.tileMeta}>{b.desc}</span>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
