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
  Mic,
  RefreshCw,
  SlidersHorizontal,
  Target,
  Volume2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  fetchLanguageCatalog,
  fetchLanguageProfiles,
  isLevelInRange,
  saveLanguageProfile,
  type LanguageCatalog,
  type LanguageInfo,
  type LanguageProfile,
} from "@/lib/language-api";
import { useSpeechPlayer } from "@/lib/language-audio";
import { LanguageConversationPanel } from "./language-conversation-panel";
import { LanguageCoursesPanel } from "./language-courses-panel";
import { LanguageGamificationPanel } from "./language-gamification-panel";
import { LanguageLessonsPanel } from "./language-lessons-panel";
import { LanguageMistakesPanel } from "./language-mistakes-panel";
import { LanguagePronunciationPanel } from "./language-pronunciation-panel";
import { LanguageReviewPanel } from "./language-review-panel";
import { OfflineModeToggle } from "./offline-mode-toggle";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";
import styles from "./language-studio.module.css";

type TabId = "home" | "pronunciation" | "lessons" | "courses" | "review" | "conversation" | "mistakes";

export interface LanguageStudioProps {
  onClose?: () => void;
  initialTab?: string | null;
}

export interface LanguageContext {
  profile: LanguageProfile;
  language: LanguageInfo;
  catalog: LanguageCatalog;
  voice: string;
  hasCustomVoice: boolean;
  sttEnabled: boolean;
  geminiAudioEnabled: boolean;
  illustrateEnabled: boolean;
  onProgress: () => void;
}

const ACTIVE_PROFILE_STORAGE = "clair.language.activeProfile";
const GEMINI_AUDIO_STORAGE = "clair.language.geminiAudio";
const ILLUSTRATE_STORAGE = "clair.language.illustrate";
const VOICE_STORAGE = "clair.language.voice";

const VOICE_PREVIEW_SAMPLE: Record<string, string> = {
  en: "Hello! Ready to practice your pronunciation?",
  es: "¡Hola! ¿Listo para practicar tu pronunciación?",
  de: "Hallo! Bereit, deine Aussprache zu üben?",
  it: "Ciao! Pronto a esercitare la tua pronuncia?",
  pt: "Olá! Pronto para praticar a sua pronúncia?",
  nl: "Hallo! Klaar om je uitspraak te oefenen?",
  ja: "こんにちは！発音の練習を始めましょう。",
  zh: "你好！准备好练习发音了吗？",
  ko: "안녕하세요! 발음 연습을 시작해 볼까요?",
  ar: "مرحبًا! هل أنت مستعد لتمرين النطق؟",
  ru: "Привет! Готовы потренировать произношение?",
  pl: "Cześć! Gotowy na ćwiczenie wymowy?",
  tr: "Merhaba! Telaffuz pratiği yapmaya hazır mısın?",
  sv: "Hej! Redo att öva på ditt uttal?",
  el: "Γεια σου! Έτοιμος να εξασκήσεις την προφορά σου;",
};

const FLAG_LISTENERS = new Set<() => void>();

function subscribeFlags(cb: () => void): () => void {
  FLAG_LISTENERS.add(cb);
  return () => {
    FLAG_LISTENERS.delete(cb);
  };
}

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
  FLAG_LISTENERS.forEach((cb) => cb());
}

function readStoredVoice(): string {
  try {
    return typeof window !== "undefined" ? (window.localStorage.getItem(VOICE_STORAGE) ?? "") : "";
  } catch {
    return "";
  }
}

function storeVoice(voiceId: string): void {
  try {
    if (voiceId) {
      window.localStorage.setItem(VOICE_STORAGE, voiceId);
    } else {
      window.localStorage.removeItem(VOICE_STORAGE);
    }
  } catch {
    // stockage indisponible
  }
  FLAG_LISTENERS.forEach((cb) => cb());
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
    value === "pronunciation" ||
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
  const [showSettings, setShowSettings] = useState(false);
  const geminiAudioEnabled = useSyncExternalStore(
    subscribeFlags,
    () => readStoredFlag(GEMINI_AUDIO_STORAGE),
    () => false,
  );
  const illustrateEnabled = useSyncExternalStore(
    subscribeFlags,
    () => readStoredFlag(ILLUSTRATE_STORAGE),
    () => false,
  );
  const storedVoice = useSyncExternalStore(
    subscribeFlags,
    readStoredVoice,
    () => "",
  );
  const [testingVoice, setTestingVoice] = useState(false);
  const previewPlayer = useSpeechPlayer();
  const settingsWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showSettings) return;
    function onPointerDown(evt: MouseEvent) {
      if (settingsWrapRef.current && !settingsWrapRef.current.contains(evt.target as Node)) {
        setShowSettings(false);
      }
    }
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [showSettings]);

  useEffect(() => {
    if (!onClose) return;
    function onKeyDown({ key: pressed }: KeyboardEvent) {
      if (pressed === "Escape") {
        if (showSettings) {
          setShowSettings(false);
        } else {
          onClose?.();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, showSettings]);

  function toggleGeminiAudio(next: boolean) {
    storeFlag(GEMINI_AUDIO_STORAGE, next);
  }

  function toggleIllustrate(next: boolean) {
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
  const { isOffline } = useOfflineMode();
  const availableVoices = catalog?.voices ?? [];
  const defaultVoice = catalog?.default_voice ?? "Kore";
  const resolvedVoice =
    storedVoice && (availableVoices.length === 0 || availableVoices.some((v) => v.id === storedVoice))
      ? storedVoice
      : defaultVoice;
  const hasCustomVoice = Boolean(storedVoice && storedVoice === resolvedVoice);

  async function previewVoice(voiceId: string) {
    if (!profile || isOffline) return;
    setTestingVoice(true);
    try {
      const sample = VOICE_PREVIEW_SAMPLE[profile.language] ?? "Hello! Ready to practice?";
      await previewPlayer.speak(sample, {
        language: profile.language,
        variant: profile.variant,
        voice: voiceId || defaultVoice,
      });
    } catch {
      // ignore preview error
    } finally {
      setTestingVoice(false);
    }
  }

  const ctx: LanguageContext | null =
    profile && language && catalog
      ? {
          profile,
          language,
          catalog,
          voice: resolvedVoice,
          hasCustomVoice,
          sttEnabled: !isOffline,
          geminiAudioEnabled: geminiAudioEnabled && !isOffline,
          illustrateEnabled: illustrateEnabled && !isOffline,
          onProgress: () => void refreshProfiles(),
        }
      : null;

  return (
    <div className={styles.backdrop}>
      <div
        className={styles.root}
        role={onClose ? "dialog" : "region"}
        aria-modal={onClose ? true : undefined}
        aria-label="Studio Langues"
      >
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
        <OfflineModeToggle variant="compact" />
        <div className={styles.settingsWrap} ref={settingsWrapRef}>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => setShowSettings((v) => !v)}
            aria-expanded={showSettings}
            aria-label="Réglages du Studio Langues"
            title="Réglages (Gemini Audio, Illustrations)"
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
          </button>
          {showSettings && (
            <div className={styles.settingsPopover} role="dialog" aria-label="Options du Studio Langues">
              {availableVoices.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <label htmlFor="lang-voice-select" style={{ fontSize: 13, fontWeight: 600 }}>
                    Voix IA ({resolvedVoice} · {availableVoices.find((v) => v.id === resolvedVoice)?.provider ?? "Gemini"})
                  </label>
                  <div className={styles.row} style={{ gap: 6 }}>
                    <select
                      id="lang-voice-select"
                      className={styles.select}
                      style={{ flex: 1, minWidth: 0 }}
                      value={hasCustomVoice ? resolvedVoice : ""}
                      onChange={(e) => storeVoice(e.target.value)}
                      aria-label="Voix IA du Studio Langues"
                    >
                      <option value="">Par défaut ([Gemini] {defaultVoice})</option>
                      {availableVoices.map((v) => (
                        <option key={v.id} value={v.id}>
                          [{v.provider ?? "Gemini"}] {v.name} · {v.tone}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      disabled={testingVoice || !profile || isOffline}
                      onClick={() => void previewVoice(resolvedVoice)}
                      title={isOffline ? OFFLINE_DISABLED_REASON : "Écouter un aperçu de cette voix"}
                      aria-label="Tester la voix"
                    >
                      {testingVoice ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
                    </button>
                  </div>
                </div>
              )}
              <label className={styles.settingsOption} title={isOffline ? OFFLINE_DISABLED_REASON : undefined}>
                <input
                  type="checkbox"
                  checked={geminiAudioEnabled && !isOffline}
                  disabled={isOffline}
                  onChange={(e) => toggleGeminiAudio(e.target.checked)}
                />
                <span>
                  <strong>Gemini Audio auto</strong>
                  <span className={styles.settingsOptionDesc}>
                    Active l&apos;analyse phonétique automatique sur Vocabulaire, Quiz &amp; Shadowing (toujours actif dans Prononciation).
                  </span>
                </span>
              </label>
              <label className={styles.settingsOption} title={isOffline ? OFFLINE_DISABLED_REASON : undefined}>
                <input
                  type="checkbox"
                  checked={illustrateEnabled && !isOffline}
                  disabled={isOffline}
                  onChange={(e) => toggleIllustrate(e.target.checked)}
                />
                <span>
                  <strong>Illustrations auto</strong>
                  <span className={styles.settingsOptionDesc}>
                    Illustre automatiquement les mots, cours et histoires via SearXNG (gratuit).
                  </span>
                </span>
              </label>
            </div>
          )}
        </div>
        <button type="button" className={styles.iconBtn} onClick={() => void loadAll()} aria-label="Actualiser">
          <RefreshCw size={16} aria-hidden="true" />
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
          <TabButton id="pronunciation" current={tab} onSelect={setTab} icon={<Mic size={15} />} label="Prononciation" />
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
          {ctx && !needsSetup && tab === "home" && (
            <HomePanel
              key={ctx.profile.id}
              ctx={ctx}
              onGoto={setTab}
              onSaved={handleSaved}
              onSelectVoice={storeVoice}
              onPreviewVoice={(v) => void previewVoice(v)}
              testingVoice={testingVoice}
            />
          )}
          {ctx && !needsSetup && tab === "pronunciation" && <LanguagePronunciationPanel key={ctx.profile.id} ctx={ctx} />}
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

function HomePanel({
  ctx,
  onGoto,
  onSaved,
  onSelectVoice,
  onPreviewVoice,
  testingVoice,
}: {
  ctx: LanguageContext;
  onGoto: (t: TabId) => void;
  onSaved: (p: LanguageProfile) => Promise<void>;
  onSelectVoice: (voiceId: string) => void;
  onPreviewVoice: (voiceId: string) => void;
  testingVoice: boolean;
}) {
  const { profile, language, catalog } = ctx;
  const { isOffline } = useOfflineMode();
  const [savingLevel, setSavingLevel] = useState(false);
  const [levelError, setLevelError] = useState<string | null>(null);
  const goalRatio = Math.min(1, profile.xp_today / Math.max(1, profile.daily_goal_xp));
  const variantLabel = language.variants.find((v) => v.id === profile.variant)?.label ?? profile.variant;

  async function updateProfileSettings(patch: { level?: string; variant?: string; daily_goal_xp?: number }) {
    setSavingLevel(true);
    setLevelError(null);
    try {
      await onSaved(
        await saveLanguageProfile({
          language: profile.language,
          variant: patch.variant ?? profile.variant,
          level: patch.level ?? profile.level,
          daily_goal_xp: patch.daily_goal_xp ?? profile.daily_goal_xp,
        }),
      );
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
          <div className={styles.row}>
            {language.variants.length > 1 && (
              <select
                className={styles.select}
                value={profile.variant}
                disabled={savingLevel}
                onChange={(e) => void updateProfileSettings({ variant: e.target.value })}
                aria-label="Changer de variante régionale"
              >
                {language.variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            )}
            <select
              className={styles.select}
              value={profile.level}
              disabled={savingLevel}
              onChange={(e) => void updateProfileSettings({ level: e.target.value })}
              aria-label="Changer de niveau"
            >
              {catalog.levels.map((lv) => (
                <option key={lv.id} value={lv.id}>
                  {lv.label}
                </option>
              ))}
            </select>
            <select
              className={styles.select}
              value={profile.daily_goal_xp}
              disabled={savingLevel}
              onChange={(e) => void updateProfileSettings({ daily_goal_xp: Number(e.target.value) })}
              aria-label="Objectif quotidien XP"
            >
              {[15, 30, 50, 80, 100].map((goal) => (
                <option key={goal} value={goal}>
                  Objectif {goal} XP/j
                </option>
              ))}
            </select>
            {(catalog.voices ?? []).length > 0 && (
              <div className={styles.row} style={{ gap: 6 }}>
                <select
                  className={styles.select}
                  value={ctx.hasCustomVoice ? ctx.voice : ""}
                  onChange={(e) => onSelectVoice(e.target.value)}
                  aria-label="Changer de voix IA"
                >
                  <option value="">Voix : [Gemini] {catalog.default_voice ?? "Kore"} (défaut)</option>
                  {(catalog.voices ?? []).map((v) => (
                    <option key={v.id} value={v.id}>
                      [{v.provider ?? "Gemini"}] {v.name} · {v.tone}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={styles.iconBtn}
                  disabled={testingVoice || isOffline}
                  onClick={() => onPreviewVoice(ctx.voice)}
                  title={isOffline ? OFFLINE_DISABLED_REASON : "Écouter cette voix"}
                  aria-label="Tester la voix sélectionnée"
                >
                  {testingVoice ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
                </button>
              </div>
            )}
          </div>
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
        <button type="button" className={styles.tile} onClick={() => onGoto("pronunciation")}>
          <Mic size={18} aria-hidden="true" />
          <span className={styles.tileTitle}>Mode Prononciation</span>
          <span className={styles.tileMeta}>Tapez vos mots ou générez des phrases · l&apos;IA lit &amp; juge</span>
        </button>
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
