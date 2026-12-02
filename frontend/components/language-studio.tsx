"use client";

import {
  AlertCircle,
  BookOpen,
  Flame,
  GraduationCap,
  Heart,
  Home,
  Languages,
  Layers,
  LoaderCircle,
  MessagesSquare,
  RefreshCw,
  Target,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchLanguageCatalog,
  fetchLanguageProfiles,
  isLevelInRange,
  saveLanguageProfile,
  type LanguageCatalog,
  type LanguageInfo,
  type LanguageProfile,
} from "@/lib/language-api";
import { LanguageConversationPanel } from "./language-conversation-panel";
import { LanguageCoursesPanel } from "./language-courses-panel";
import { LanguageGamificationPanel } from "./language-gamification-panel";
import { LanguageLessonsPanel } from "./language-lessons-panel";
import { LanguageMistakesPanel } from "./language-mistakes-panel";
import { LanguageReviewPanel } from "./language-review-panel";
import styles from "./language-studio.module.css";

type TabId = "home" | "lessons" | "courses" | "review" | "conversation" | "mistakes";

export interface LanguageStudioProps {
  onClose?: () => void;
  initialTab?: string | null;
}

export interface LanguageContext {
  profile: LanguageProfile;
  language: LanguageInfo;
  catalog: LanguageCatalog;
  sttEnabled: boolean;
  geminiAudioEnabled: boolean;
  illustrateEnabled: boolean;
  onProgress: () => void;
}

const ACTIVE_PROFILE_STORAGE = "clair.language.activeProfile";
const GEMINI_AUDIO_STORAGE = "clair.language.geminiAudio";
const ILLUSTRATE_STORAGE = "clair.language.illustrate";

function readStoredFlag(key: string): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function storeFlag(key: string, enabled: boolean): void {
  try {
    window.localStorage.setItem(key, enabled ? "1" : "0");
  } catch {
    // stockage indisponible
  }
}

function readStoredProfileId(): string {
  try {
    return typeof window !== "undefined" ? (window.localStorage.getItem(ACTIVE_PROFILE_STORAGE) ?? "") : "";
  } catch {
    return "";
  }
}

function storeProfileId(id: string): void {
  try {
    window.localStorage.setItem(ACTIVE_PROFILE_STORAGE, id);
  } catch {
    // stockage indisponible (navigation privée / sandbox) : sans conséquence
  }
}

function isTab(value: string | null | undefined): value is TabId {
  return (
    value === "home" ||
    value === "lessons" ||
    value === "courses" ||
    value === "review" ||
    value === "conversation" ||
    value === "mistakes"
  );
}

export function LanguageStudio({ onClose, initialTab }: LanguageStudioProps) {
  const [catalog, setCatalog] = useState<LanguageCatalog | null>(null);
  const [profiles, setProfiles] = useState<LanguageProfile[] | null>(null);
  const [activeId, setActiveId] = useState<string>("");
  const [tab, setTab] = useState<TabId>(isTab(initialTab) ? initialTab : "home");
  const [error, setError] = useState<string | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [geminiAudioEnabled, setGeminiAudioEnabled] = useState<boolean>(() => readStoredFlag(GEMINI_AUDIO_STORAGE));
  const [illustrateEnabled, setIllustrateEnabled] = useState<boolean>(() => readStoredFlag(ILLUSTRATE_STORAGE));

  function toggleGeminiAudio(next: boolean) {
    setGeminiAudioEnabled(next);
    storeFlag(GEMINI_AUDIO_STORAGE, next);
  }

  function toggleIllustrate(next: boolean) {
    setIllustrateEnabled(next);
    storeFlag(ILLUSTRATE_STORAGE, next);
  }

  const applyLoaded = useCallback((cat: LanguageCatalog, profs: LanguageProfile[]) => {
    setError(null);
    setCatalog(cat);
    setProfiles(profs);
    setActiveId((current) => {
      if (current && profs.some((p) => p.id === current)) return current;
      const stored = readStoredProfileId();
      if (stored && profs.some((p) => p.id === stored)) return stored;
      return profs[0]?.id ?? "";
    });
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [cat, profs] = await Promise.all([fetchLanguageCatalog(), fetchLanguageProfiles()]);
      applyLoaded(cat, profs);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [applyLoaded]);

  const refreshProfiles = useCallback(async () => {
    try {
      setProfiles(await fetchLanguageProfiles());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [cat, profs] = await Promise.all([fetchLanguageCatalog(), fetchLanguageProfiles()]);
        if (!cancelled) applyLoaded(cat, profs);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyLoaded]);

  const profile = profiles?.find((p) => p.id === activeId) ?? null;
  const language = useMemo(
    () => (profile && catalog ? catalog.languages.find((l) => l.code === profile.language) ?? null : null),
    [profile, catalog],
  );

  function selectProfile(id: string) {
    setActiveId(id);
    storeProfileId(id);
    setShowSetup(false);
  }

  async function handleSaved(saved: LanguageProfile) {
    await refreshProfiles();
    selectProfile(saved.id);
  }

  const loading = catalog === null || profiles === null;
  const needsSetup = !loading && (profiles.length === 0 || showSetup);
  const ctx: LanguageContext | null =
    profile && language && catalog
      ? {
          profile,
          language,
          catalog,
          sttEnabled: true,
          geminiAudioEnabled,
          illustrateEnabled,
          onProgress: () => void refreshProfiles(),
        }
      : null;

  return (
    <div className={styles.backdrop}>
      <div className={styles.root} role="region" aria-label="Studio Langues">
      <header className={styles.header}>
        <div className={styles.brand}>
          <Languages size={18} aria-hidden="true" />
          <span>Studio Langues</span>
        </div>
        {profiles && profiles.length > 0 && catalog && (
          <select
            className={styles.select}
            value={activeId}
            onChange={(e) => (e.target.value === "__new" ? setShowSetup(true) : selectProfile(e.target.value))}
            aria-label="Langue active"
          >
            {profiles.map((p) => {
              const info = catalog.languages.find((l) => l.code === p.language);
              return (
                <option key={p.id} value={p.id}>
                  {info ? `${info.flag} ${info.name_fr}` : p.language} · {p.level}
                </option>
              );
            })}
            <option value="__new">+ Nouvelle langue…</option>
          </select>
        )}
        {profile && (
          <div className={styles.headerStats}>
            <span className={styles.stat} title="Série de jours">
              <Flame size={15} aria-hidden="true" />
              <span className={styles.statStrong}>{profile.streak_days}</span> j
            </span>
            <span className={styles.stat} title="Objectif du jour">
              <Target size={15} aria-hidden="true" />
              <span className={styles.statStrong}>{profile.xp_today}</span>/{profile.daily_goal_xp} XP
            </span>
            {profile.gamification && (
              <span className={styles.stat} title="Cœurs (mode Défi uniquement, jamais bloquants)">
                <Heart size={15} aria-hidden="true" />
                <span className={styles.statStrong}>{profile.gamification.hearts}</span>/{profile.gamification.max_hearts}
              </span>
            )}
          </div>
        )}
        <label
          className={styles.stat}
          style={{
            cursor: "pointer",
            userSelect: "none",
            padding: "5px 10px",
            borderRadius: 8,
            border: "1px solid var(--line)",
            background: "var(--bg)",
            fontSize: 13,
          }}
          title="Coché : analyse phonétique Gemini Audio automatique sur chaque répétition (vocabulaire, flashcards, quiz, shadowing). Décoché : comparaison texte rapide uniquement."
        >
          <input
            type="checkbox"
            checked={geminiAudioEnabled}
            onChange={(e) => toggleGeminiAudio(e.target.checked)}
          />
          <span>Gemini Audio</span>
        </label>
        <label
          className={styles.stat}
          style={{
            cursor: "pointer",
            userSelect: "none",
            padding: "5px 10px",
            borderRadius: 8,
            border: "1px solid var(--line)",
            background: "var(--bg)",
            fontSize: 13,
          }}
          title="Coché : illustre automatiquement les mots, cours et histoires via SearXNG (gratuit). Décoché : emojis uniquement."
        >
          <input
            type="checkbox"
            checked={illustrateEnabled}
            onChange={(e) => toggleIllustrate(e.target.checked)}
          />
          <span>Illustrer</span>
        </label>
        <button type="button" className={styles.iconBtn} onClick={() => void loadAll()} aria-label="Actualiser">
          <RefreshCw size={16} />
        </button>
        {onClose && (
          <button type="button" className={styles.iconBtn} onClick={onClose} aria-label="Fermer le Studio Langues">
            <X size={16} />
          </button>
        )}
      </header>

      {ctx && !needsSetup && (
        <nav className={styles.tabs} aria-label="Sections du Studio Langues">
          <TabButton id="home" current={tab} onSelect={setTab} icon={<Home size={15} />} label="Accueil" />
          <TabButton id="lessons" current={tab} onSelect={setTab} icon={<BookOpen size={15} />} label="Vocabulaire" />
          <TabButton id="courses" current={tab} onSelect={setTab} icon={<GraduationCap size={15} />} label="Cours & oral" />
          <TabButton
            id="review"
            current={tab}
            onSelect={setTab}
            icon={<Layers size={15} />}
            label="Révisions"
            badge={ctx.profile.cards_due}
          />
          <TabButton
            id="conversation"
            current={tab}
            onSelect={setTab}
            icon={<MessagesSquare size={15} />}
            label="Conversation"
          />
          <TabButton id="mistakes" current={tab} onSelect={setTab} icon={<AlertCircle size={15} />} label="Erreurs" />
        </nav>
      )}

      <main className={styles.body}>
        <div className={styles.container}>
          {error && (
            <div className={styles.error} role="alert">
              <span>{error}</span>
              <button type="button" className={styles.btnGhost} onClick={() => void loadAll()}>
                Réessayer
              </button>
            </div>
          )}
          {loading && !error && (
            <>
              <div className={styles.skeleton} />
              <div className={styles.skeleton} />
            </>
          )}
          {needsSetup && catalog && (
            <ProfileSetup
              catalog={catalog}
              existing={profiles ?? []}
              onSaved={handleSaved}
              onCancel={profiles && profiles.length > 0 ? () => setShowSetup(false) : undefined}
            />
          )}
          {ctx && !needsSetup && tab === "home" && <HomePanel ctx={ctx} onGoto={setTab} onSaved={handleSaved} />}
          {ctx && !needsSetup && tab === "lessons" && <LanguageLessonsPanel key={ctx.profile.id} ctx={ctx} />}
          {ctx && !needsSetup && tab === "courses" && <LanguageCoursesPanel key={ctx.profile.id} ctx={ctx} />}
          {ctx && !needsSetup && tab === "review" && <LanguageReviewPanel key={ctx.profile.id} ctx={ctx} />}
          {ctx && !needsSetup && tab === "conversation" && <LanguageConversationPanel key={ctx.profile.id} ctx={ctx} />}
          {ctx && !needsSetup && tab === "mistakes" && <LanguageMistakesPanel key={ctx.profile.id} ctx={ctx} />}
        </div>
      </main>
      </div>
    </div>
  );
}

function TabButton(props: {
  id: TabId;
  current: TabId;
  onSelect: (id: TabId) => void;
  icon: React.ReactNode;
  label: string;
  badge?: number;
}) {
  const active = props.id === props.current;
  return (
    <button
      type="button"
      className={`${styles.tab} ${active ? styles.tabActive : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={() => props.onSelect(props.id)}
    >
      {props.icon}
      {props.label}
      {props.badge ? <span className={styles.badge}>{props.badge > 99 ? "99+" : props.badge}</span> : null}
    </button>
  );
}

function ProfileSetup(props: {
  catalog: LanguageCatalog;
  existing: LanguageProfile[];
  onSaved: (p: LanguageProfile) => Promise<void>;
  onCancel?: () => void;
}) {
  const { catalog } = props;
  const [code, setCode] = useState<string>("");
  const [variant, setVariant] = useState<string>("");
  const [level, setLevel] = useState<string>("A1");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lang = catalog.languages.find((l) => l.code === code) ?? null;
  const taken = new Set(props.existing.map((p) => p.language));

  async function submit() {
    if (!lang) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveLanguageProfile({ language: lang.code, variant: variant || lang.variants[0]?.id, level });
      await props.onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.card} aria-labelledby="lang-setup-title">
      <h2 id="lang-setup-title" className={styles.sectionTitle}>
        Quelle langue voulez-vous apprendre ?
      </h2>
      <p className={styles.muted}>Les explications sont toujours en français. Vous pourrez ajouter d&apos;autres langues ensuite.</p>
      <div className={styles.grid} style={{ marginTop: 12 }}>
        {catalog.languages.map((l) => (
          <button
            key={l.code}
            type="button"
            className={`${styles.tile} ${code === l.code ? styles.tileSelected : ""}`}
            onClick={() => {
              setCode(l.code);
              setVariant(l.variants[0]?.id ?? "");
            }}
            aria-pressed={code === l.code}
          >
            <span className={styles.tileTitle}>
              {l.flag} {l.name_fr}
            </span>
            <span className={styles.tileMeta}>
              {l.native_name}
              {taken.has(l.code) ? " · déjà suivie" : ""}
            </span>
          </button>
        ))}
      </div>
      {lang && (
        <div className={styles.row} style={{ marginTop: 16 }}>
          {lang.variants.length > 1 && (
            <select className={styles.select} value={variant} onChange={(e) => setVariant(e.target.value)} aria-label="Variante régionale">
              {lang.variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label} ({v.id})
                </option>
              ))}
            </select>
          )}
          <select className={styles.select} value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Niveau CECRL">
            {catalog.levels.map((lv) => (
              <option key={lv.id} value={lv.id}>
                {lv.label}
              </option>
            ))}
          </select>
          <button type="button" className={styles.btnPrimary} onClick={() => void submit()} disabled={saving}>
            {saving ? <LoaderCircle size={15} className="spin" /> : null}
            Commencer
          </button>
          {props.onCancel && (
            <button type="button" className={styles.btnGhost} onClick={props.onCancel}>
              Annuler
            </button>
          )}
        </div>
      )}
      {error && (
        <div className={styles.error} role="alert" style={{ marginTop: 12 }}>
          {error}
        </div>
      )}
    </section>
  );
}

function HomePanel({ ctx, onGoto, onSaved }: { ctx: LanguageContext; onGoto: (t: TabId) => void; onSaved: (p: LanguageProfile) => Promise<void> }) {
  const { profile, language, catalog } = ctx;
  const [savingLevel, setSavingLevel] = useState(false);
  const [levelError, setLevelError] = useState<string | null>(null);
  const goalRatio = Math.min(1, profile.xp_today / Math.max(1, profile.daily_goal_xp));
  const variantLabel = language.variants.find((v) => v.id === profile.variant)?.label ?? profile.variant;

  async function changeLevel(level: string) {
    setSavingLevel(true);
    setLevelError(null);
    try {
      await onSaved(await saveLanguageProfile({ language: profile.language, variant: profile.variant, level }));
    } catch (err) {
      setLevelError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingLevel(false);
    }
  }

  return (
    <>
      <section className={styles.card}>
        <div className={styles.row} style={{ justifyContent: "space-between" }}>
          <div>
            <h2 className={styles.sectionTitle}>
              {language.flag} {language.name_fr} · {variantLabel}
            </h2>
            <p className={styles.muted}>
              {profile.xp_total} XP au total · {profile.cards_total} mots appris · {profile.cards_mastered} maîtrisés
            </p>
          </div>
          <select
            className={styles.select}
            value={profile.level}
            disabled={savingLevel}
            onChange={(e) => void changeLevel(e.target.value)}
            aria-label="Changer de niveau"
          >
            {catalog.levels.map((lv) => (
              <option key={lv.id} value={lv.id}>
                {lv.label}
              </option>
            ))}
          </select>
        </div>
        <div style={{ marginTop: 14 }}>
          <div className={styles.row} style={{ justifyContent: "space-between" }}>
            <span className={styles.muted}>Objectif du jour</span>
            <span className={styles.tileMeta}>
              {profile.xp_today} / {profile.daily_goal_xp} XP
            </span>
          </div>
          <div className={styles.progressBar} aria-hidden="true">
            <div className={styles.progressFill} style={{ transform: `scaleX(${goalRatio})` }} />
          </div>
        </div>
        {levelError && <div className={styles.error} role="alert">{levelError}</div>}
      </section>
      <section className={styles.grid}>
        <button type="button" className={styles.tile} onClick={() => onGoto("review")}>
          <Layers size={18} aria-hidden="true" />
          <span className={styles.tileTitle}>Réviser</span>
          <span className={styles.tileMeta}>{profile.cards_due} carte(s) à revoir aujourd&apos;hui</span>
        </button>
        <button type="button" className={styles.tile} onClick={() => onGoto("lessons")}>
          <BookOpen size={18} aria-hidden="true" />
          <span className={styles.tileTitle}>Nouvelle leçon</span>
          <span className={styles.tileMeta}>
            {catalog.themes.filter((t) => isLevelInRange(profile.level, t.min_level, t.max_level)).length} thèmes · niveau{" "}
            {profile.level}
          </span>
        </button>
        <button type="button" className={styles.tile} onClick={() => onGoto("conversation")}>
          <MessagesSquare size={18} aria-hidden="true" />
          <span className={styles.tileTitle}>Converser</span>
          <span className={styles.tileMeta}>
            {catalog.scenarios.filter((s) => isLevelInRange(profile.level, s.min_level, s.max_level)).length} situations ·
            niveau {profile.level}
          </span>
        </button>
        <button type="button" className={styles.tile} onClick={() => onGoto("courses")}>
          <GraduationCap size={18} aria-hidden="true" />
          <span className={styles.tileTitle}>Cours, grammaire &amp; shadowing</span>
          <span className={styles.tileMeta}>Petits cours, conjugaison, histoires</span>
        </button>
        <button type="button" className={styles.tile} onClick={() => onGoto("mistakes")}>
          <AlertCircle size={18} aria-hidden="true" />
          <span className={styles.tileTitle}>Carnet d&apos;erreurs</span>
          <span className={styles.tileMeta}>Fautes corrigées → exercices ciblés</span>
        </button>
      </section>
      <LanguageGamificationPanel ctx={ctx} />
    </>
  );
}
