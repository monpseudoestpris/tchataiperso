"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ExternalLink,
  LoaderCircle,
  LogOut,
  Maximize2,
  MessageSquare,
  Minimize2,
  RefreshCw,
  X,
} from "lucide-react";
import { ArenaStudioModal } from "@/components/arena-studio-modal";
import { AuthPanel } from "@/components/auth-panel";
import { BlogModal } from "@/components/blog-modal";
import { DeepSearchModal } from "@/components/deep-search-modal";
import { DynamicComponentsModal, type StudioPosture } from "@/components/dynamic-components-modal";
import { FinanceModal, type FinanceMainTab } from "@/components/finance-modal";
import { useInterfaceTheme } from "@/components/finance-theme-switcher";
import { HermesAgentModal } from "@/components/hermes-agent-modal";
import { ImageStudioModal } from "@/components/image-studio-modal";
import { MiniaturePaintModal, type MiniaturePaintTabId } from "@/components/miniature-paint-modal";
import { BookSheetsModal } from "@/components/book-sheets-modal";
import { DocReaderModal } from "@/components/doc-reader-modal";
import { WritingStudioModal } from "@/components/writing-studio-modal";
import { InteriorStudioModal } from "@/components/interior-studio-modal";
import { LanHttpsSwitchButton } from "@/components/lan-https-switch-button";
import { AiPremiumToggle } from "@/components/ai-premium-toggle";
import { OfflineModeToggle } from "@/components/offline-mode-toggle";
import { QuickGoogleLinksButton } from "@/components/quick-google-links";
import type { AiTierScope } from "@/lib/ai-tier-store";
import { QuitAppButton } from "@/components/quit-app-modal";
import { CourseStudioModal } from "@/components/course-studio-modal";
import { BrainStudio } from "@/components/brain-studio";
import { CodeStudio } from "@/components/code-studio";
import { LanguageStudio } from "@/components/language-studio";
import { PresentationStudioModal } from "@/components/presentation-studio-modal";
import { QuickThemeToggle } from "@/components/quick-theme-toggle";
import { SoundStudioModal } from "@/components/sound-studio-modal";
import { VideoLibraryModal } from "@/components/video-library-modal";
import { VisualDocModal } from "@/components/visual-doc-modal";
import { WebPageModal } from "@/components/web-page-modal";
import {
  ApiError,
  api,
  errorMessage,
  type AuthUser,
  type Config,
  type GeneratedSound,
  type ImageModel,
  type Model,
} from "@/lib/api";
import { completeCatalogRefresh } from "@/lib/model-catalog-diff";
import { hydrateOfflineModeFromServer } from "@/lib/offline-mode";
import {
  broadcastCatalogMutated,
  broadcastCrossTabLogout,
  dispatchToChatTab,
  stashPendingChatHandoff,
  subscribeCrossTabMessages,
  type CrossTabChatPayload,
} from "@/lib/cross-tab-bridge";
import {
  STANDALONE_STUDIO_SPECS,
  buildStandaloneStudioHref,
  resolveStandaloneStudio,
  type StandaloneStudioSlug,
} from "@/lib/studio-standalone-registry";
import {
  isModuleEnabled,
  normalizeDisabledModules,
  standaloneSlugToUserModuleId,
  toggleDisabledModule,
} from "@/lib/user-modules";
import styles from "./studio-standalone-shell.module.css";

function studioAiScopeForSlug(slug: StandaloneStudioSlug): AiTierScope {
  switch (slug) {
    case "study":
    case "learn":
      return "flashback";
    case "finance":
      return "finance";
    case "writing":
      return "writing";
    case "interior":
      return "interior";
    case "presentations":
      return "presentations";
    case "notes":
      return "brain";
    case "books":
      return "books";
    case "doc-reader":
      return "doc-reader";
    case "visual-docs":
      return "visual-docs";
    case "pages":
      return "pages";
    case "blogs":
      return "blogs";
    case "code":
      return "code";
    case "language":
      return "languages";
    case "arena":
      return "arena";
    case "deepsearch":
      return "chat";
    default:
      return "global";
  }
}

export interface StudioStandaloneShellProps {
  rawToolSlug: string;
  initialSymbol?: string | null;
  initialQuery?: string | null;
  initialTab?: string | null;
  initialId?: string | null;
  initialPrompt?: string | null;
  initialKind?: string | null;
  initialRatio?: string | null;
  initialPosture?: string | null;
  initialMode?: string | null;
}

const VALID_FINANCE_TABS: readonly FinanceMainTab[] = [
  "sectors",
  "search_indices",
  "journal",
  "cockpit",
  "fundamentals",
  "chart_tech",
  "screener",
  "earnings",
  "insiders",
  "thematic_reports",
  "portfolio",
  "portfolio_generator",
  "data_sync",
  "trading_game",
  "backtest",
];

const STUDIO_CATEGORIES: ReadonlyArray<{
  label: string;
  accentFrom: string;
  accentTo: string;
  slugs: readonly StandaloneStudioSlug[];
}> = [
  { label: "Savoir & Notes", accentFrom: "var(--chroma-indigo, #4f46e5)", accentTo: "var(--chroma-violet, #7c3aed)", slugs: ["notes", "learn", "study", "visual-docs", "books", "doc-reader"] },
  { label: "Création", accentFrom: "var(--chroma-rose, #e11d48)", accentTo: "var(--chroma-amber, #d97706)", slugs: ["images", "presentations", "pages", "sounds", "blogs", "miniature-paint", "interior"] },
  { label: "Analyse & Marchés", accentFrom: "var(--chroma-emerald, #059669)", accentTo: "var(--chroma-cyan, #0891b2)", slugs: ["finance", "deepsearch", "videos"] },
  { label: "Apprentissage & Dev", accentFrom: "var(--chroma-amber, #d97706)", accentTo: "var(--chroma-indigo, #4f46e5)", slugs: ["code", "language", "components", "hermes", "arena"] },
];

export function StudioStandaloneShell({
  rawToolSlug,
  initialSymbol = null,
  initialQuery = null,
  initialTab = null,
  initialId = null,
  initialPrompt = null,
  initialRatio = null,
  initialPosture = null,
  initialMode = null,
}: StudioStandaloneShellProps) {
  useInterfaceTheme();
  const router = useRouter();
  const suppressNextExitRef = useRef(false);
  const exitStandaloneStudio = useCallback(() => {
    if (suppressNextExitRef.current) {
      suppressNextExitRef.current = false;
      return;
    }
    router.push("/");
  }, [router]);

  const navigateToChatWithPayload = useCallback(
    (payload: CrossTabChatPayload) => {
      stashPendingChatHandoff(payload);
      suppressNextExitRef.current = true;
      router.push("/?handoff=1");
    },
    [router],
  );

  const spec = resolveStandaloneStudio(rawToolSlug);
  const [authState, setAuthState] = useState<"loading" | "unauthenticated" | "ready" | "error">("loading");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [loadError, setLoadError] = useState<string>("");
  const [bridgeToast, setBridgeToast] = useState<string | null>(null);
  const [ribbonHidden, setRibbonHidden] = useState<boolean>(false);
  const [reactivatingModule, setReactivatingModule] = useState<boolean>(false);
  const [reactivateError, setReactivateError] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showBridgeToast = useCallback((text: string) => {
    setBridgeToast(text);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setBridgeToast(null);
      toastTimerRef.current = null;
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const retryBootstrap = useCallback(() => {
    setAuthState("loading");
    setLoadError("");
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api<AuthUser>("/auth/session", { signal: controller.signal })
      .then(async (me) => {
        const cfg = await api<Config>("/config", { signal: controller.signal });
        if (controller.signal.aborted) return;
        setUser(me);
        setConfig(cfg);
        hydrateOfflineModeFromServer(cfg.offline_mode);
        setLoadError("");
        setAuthState("ready");
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 401) {
          setUser(null);
          setConfig(null);
          setAuthState("unauthenticated");
          return;
        }
        setLoadError(errorMessage(err));
        setAuthState("error");
      });
    return () => controller.abort();
  }, [reloadNonce]);

  useEffect(() => {
    if (!spec) {
      document.title = "Studio introuvable · monClair";
      return;
    }
    document.title = `${spec.title} · monClair`;
  }, [spec]);

  useEffect(() => {
    if (authState !== "ready") return;
    return subscribeCrossTabMessages((msg) => {
      if (msg.type === "auth_logout") {
        setUser(null);
        setConfig(null);
        setAuthState("unauthenticated");
      }
    });
  }, [authState]);

  const refreshModels = useCallback(async () => {
    const [llmSettled, imgSettled] = await Promise.allSettled([
      api<{ models: Model[]; default_model?: string }>("/models?refresh=true"),
      api<ImageModel[]>("/images/models?force_refresh=true"),
    ]);

    const freshLlm =
      llmSettled.status === "fulfilled" && Array.isArray(llmSettled.value?.models)
        ? llmSettled.value.models
        : null;
    const freshImg =
      imgSettled.status === "fulfilled" && Array.isArray(imgSettled.value)
        ? imgSettled.value
        : null;

    if (freshLlm) {
      completeCatalogRefresh(freshLlm, "llm");
    }
    if (freshImg) {
      completeCatalogRefresh(freshImg, "image");
    }

    if (freshLlm || freshImg) {
      setConfig((prev) =>
        prev
          ? {
              ...prev,
              ...(freshLlm ? { models: freshLlm } : {}),
              ...(freshImg ? { image_models: freshImg } : {}),
            }
          : prev,
      );
      return;
    }

    const fresh = await api<Config>("/config");
    hydrateOfflineModeFromServer(fresh.offline_mode);
    completeCatalogRefresh(fresh.models ?? [], "llm");
    completeCatalogRefresh(fresh.image_models ?? [], "image");
    setConfig(fresh);
  }, []);

  const sendToChat = useCallback(
    async (payload: CrossTabChatPayload) => {
      showBridgeToast("Transmission vers le Tchat…");
      const res = await dispatchToChatTab(payload);
      if (res.deliveredToLiveTab) {
        showBridgeToast("Transmis à votre onglet Tchat actif");
      } else if (res.openedNewChatTab) {
        showBridgeToast("Ouvert dans un nouvel onglet Tchat");
      } else {
        showBridgeToast("Prêt dans le Tchat (ouvrez l'accueil monClair)");
      }
    },
    [showBridgeToast],
  );

  async function handleLogout() {
    try {
      await api<void>("/auth/logout", { method: "POST" });
    } catch {
      // Ignore network error on logout
    } finally {
      broadcastCrossTabLogout();
      setUser(null);
      setConfig(null);
      setAuthState("unauthenticated");
    }
  }

  if (!spec) {
    return (
      <main className={styles.stateScreen}>
        <section className={styles.stateCard} role="region" aria-labelledby="unknown-studio-title">
          <h1 id="unknown-studio-title" className={styles.stateTitle}>
            Cet outil ou Studio n&apos;existe pas
          </h1>
          <p className={styles.stateDesc}>
            L&apos;identifiant « {rawToolSlug} » ne correspond à aucun Studio autonome de monClair. Choisissez un Studio ci-dessous ou retournez au Tchat principal.
          </p>
          <div className={styles.quickStudioGrid}>
            {STANDALONE_STUDIO_SPECS.slice(0, 6).map((item) => (
              <Link key={item.slug} href={buildStandaloneStudioHref(item.slug)} className={styles.quickStudioLink}>
                <span>{item.shortTitle}</span>
              </Link>
            ))}
          </div>
          <div className={styles.stateActions}>
            <Link href="/" className={styles.primaryAction}>
              <ArrowLeft size={15} />
              <span>Retourner au Tchat monClair</span>
            </Link>
          </div>
        </section>
      </main>
    );
  }

  if (authState === "loading") {
    return (
      <main className={styles.stateScreen} aria-busy="true">
        <section className={styles.stateCard}>
          <LoaderCircle size={22} className="spin" />
          <h1 className={styles.stateTitle}>Ouverture de {spec.title}…</h1>
          <p className={styles.stateDesc}>Vérification de votre session sécurisée et chargement de l&apos;espace de travail.</p>
        </section>
      </main>
    );
  }

  if (authState === "unauthenticated") {
    return (
      <>
        <LanHttpsSwitchButton variant="floating" />
        <AuthPanel
          invitationToken=""
          serviceError=""
          onRegistration={() => undefined}
          onAuthenticated={async (loggedUser) => {
            setUser(loggedUser);
            retryBootstrap();
          }}
        />
      </>
    );
  }

  if (authState === "error" || !user || !config) {
    return (
      <main className={styles.stateScreen}>
        <section className={`${styles.stateCard} ${styles.stateCardError}`} role="alert">
          <AlertTriangle size={22} />
          <h1 className={styles.stateTitle}>Impossible de charger {spec.title}</h1>
          <p className={styles.stateDesc}>
            {loadError || "Le serveur monClair n'a pas répondu à temps. Vérifiez que les services sont démarrés."}
          </p>
          <div className={styles.stateActions}>
            <button type="button" className={styles.primaryAction} onClick={retryBootstrap}>
              <RefreshCw size={15} />
              <span>Réessayer</span>
            </button>
            <Link href="/" className={styles.quickStudioLink}>
              <ArrowLeft size={14} />
              <span>Accueil Tchat</span>
            </Link>
          </div>
        </section>
      </main>
    );
  }

  const userDisabledModules = normalizeDisabledModules(user.disabled_modules);
  const currentModuleId = standaloneSlugToUserModuleId(spec.slug);
  if (currentModuleId && !isModuleEnabled(userDisabledModules, currentModuleId)) {
    const handleReactivateModule = async () => {
      setReactivatingModule(true);
      setReactivateError(null);
      try {
        const nextDisabled = toggleDisabledModule(userDisabledModules, currentModuleId, true);
        const res = await api<{ disabled_modules?: string[] }>("/settings", {
          method: "PATCH",
          body: JSON.stringify({ disabled_modules: nextDisabled }),
        });
        setUser((prev) =>
          prev
            ? {
                ...prev,
                disabled_modules: normalizeDisabledModules(res.disabled_modules ?? nextDisabled),
              }
            : prev,
        );
      } catch (err) {
        setReactivateError(`Impossible de réactiver ce module : ${errorMessage(err)}`);
      } finally {
        setReactivatingModule(false);
      }
    };

    return (
      <main className={styles.stateScreen}>
        <section className={styles.stateCard}>
          <AlertTriangle size={22} />
          <h1 className={styles.stateTitle}>Module désactivé : {spec.title}</h1>
          <p className={styles.stateDesc}>
            Vous avez masqué ce module dans vos paramètres. Vos données sont conservées et vous pouvez le réactiver à
            tout moment.
          </p>
          {reactivateError && (
            <p className={styles.stateDesc} role="alert">
              {reactivateError}
            </p>
          )}
          <div className={styles.stateActions}>
            <button
              type="button"
              className={styles.primaryAction}
              disabled={reactivatingModule}
              onClick={() => void handleReactivateModule()}
            >
              {reactivatingModule ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}
              <span>{reactivatingModule ? "Réactivation…" : "Réactiver ce module"}</span>
            </button>
            <Link href="/" className={styles.quickStudioLink}>
              <ArrowLeft size={14} />
              <span>Retourner au Tchat monClair</span>
            </Link>
          </div>
        </section>
      </main>
    );
  }

  const models = config.models ?? [];
  const defaultModel = config.default_model || models[0]?.id || "";
  const normalizedInitialTab =
    initialTab === "dividends"
      ? "portfolio"
      : initialTab === "chart"
        ? "chart_tech"
        : initialTab === "watchlist"
          ? "search_indices"
          : initialTab;
  const financeTab: FinanceMainTab | null =
    normalizedInitialTab && (VALID_FINANCE_TABS as readonly string[]).includes(normalizedInitialTab)
      ? (normalizedInitialTab as FinanceMainTab)
      : null;

  const compPosture: StudioPosture =
    initialPosture === "design" || initialPosture === "use" || initialPosture === "library"
      ? initialPosture
      : initialId
        ? "use"
        : initialPrompt
          ? "design"
          : "library";

  const activeCategory =
    STUDIO_CATEGORIES.find((c) => c.slugs.includes(spec.slug)) ?? STUDIO_CATEGORIES[0];

  return (
    <div
      className={styles.shell}
      style={
        {
          "--studio-accent-from": activeCategory.accentFrom,
          "--studio-accent-to": activeCategory.accentTo,
        } as React.CSSProperties
      }
    >
      {!ribbonHidden && (
      <header className={styles.ribbon} aria-label="Barre de navigation Studio autonome">
        <div className={styles.ribbonLeft}>
          <Link href="/" target="_blank" rel="noopener noreferrer" className={styles.brandLink} title="Ouvrir l'accueil monClair dans un onglet">
            <span className={styles.brandBadge} aria-hidden="true" />
            <span>
              monClair<span className={styles.brandDot}>.</span>
            </span>
          </Link>
          <span className={styles.divider} aria-hidden="true" />
          <div className={styles.studioSelectWrap}>
            <span className={styles.studioDot} aria-hidden="true" />
            <select
              aria-label="Basculer d'outil dans cet onglet"
              className={styles.studioSelect}
              value={spec.slug}
              onChange={(e) => {
                const nextSlug = e.target.value as StandaloneStudioSlug;
                if (nextSlug && nextSlug !== spec.slug) {
                  window.location.assign(buildStandaloneStudioHref(nextSlug));
                }
              }}
            >
              {STUDIO_CATEGORIES.map((cat) => {
                const items = cat.slugs
                  .map((s) => STANDALONE_STUDIO_SPECS.find((it) => it.slug === s))
                  .filter((it): it is NonNullable<typeof it> => {
                    if (!it) return false;
                    const modId = standaloneSlugToUserModuleId(it.slug);
                    return modId ? isModuleEnabled(userDisabledModules, modId) : true;
                  });
                if (items.length === 0) return null;
                return (
                  <optgroup key={cat.label} label={cat.label}>
                    {items.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {item.title}
                      </option>
                    ))}
                  </optgroup>
                );
              })}
              {STANDALONE_STUDIO_SPECS.filter((it) => {
                if (STUDIO_CATEGORIES.some((c) => c.slugs.includes(it.slug))) return false;
                const modId = standaloneSlugToUserModuleId(it.slug);
                return modId ? isModuleEnabled(userDisabledModules, modId) : true;
              }).map((item) => (
                <option key={item.slug} value={item.slug}>
                  {item.title}
                </option>
              ))}
            </select>
          </div>
          {bridgeToast && (
            <span className={styles.bridgeToast} role="status" aria-live="polite">
              <Check size={13} />
              <span>{bridgeToast}</span>
            </span>
          )}
        </div>

        <div className={styles.ribbonRight}>
          <Link
            href="/"
            target="_blank"
            rel="noopener noreferrer"
            className={styles.chatJumpLink}
            title="Ouvrir le Tchat principal monClair dans un autre onglet"
          >
            <MessageSquare size={14} />
            <span>Tchat</span>
            <ExternalLink size={12} />
          </Link>
          <LanHttpsSwitchButton httpsPort={config.jarvis?.https_port} variant="topbar" />
          <AiPremiumToggle scope={studioAiScopeForSlug(spec.slug)} compact />
          <QuickGoogleLinksButton variant="topbar" />
          <OfflineModeToggle variant="topbar" />
          {user.is_admin && <QuitAppButton variant="topbar" />}
          <QuickThemeToggle />
          <span className={styles.userBadge} title={`Connecté en tant que ${user.username}`}>
            {user.username}
          </span>
          <button
            type="button"
            className={styles.logoutBtn}
            onClick={() => setRibbonHidden(true)}
            aria-label="Passer en plein écran"
            title="Plein écran (masquer le bandeau)"
          >
            <Maximize2 size={15} />
          </button>
          <button
            type="button"
            className={styles.logoutBtn}
            onClick={() => void handleLogout()}
            aria-label="Se déconnecter de tous les onglets"
            title="Se déconnecter"
          >
            <LogOut size={15} />
          </button>
          <button
            type="button"
            className={styles.exitBtn}
            onClick={exitStandaloneStudio}
            aria-label={`Quitter ${spec.title} et revenir au Tchat`}
            title="Quitter le studio"
          >
            <X size={16} />
          </button>
        </div>
      </header>
      )}

      {ribbonHidden && (
        <div className={styles.floatingFsControls} role="toolbar" aria-label="Contrôles plein écran">
          <AiPremiumToggle scope={studioAiScopeForSlug(spec.slug)} compact />
          <QuickGoogleLinksButton variant="icon" />
          <OfflineModeToggle variant="icon" />
          {user.is_admin && <QuitAppButton variant="icon" />}
          <button
            type="button"
            className={styles.floatingFsBtn}
            onClick={() => setRibbonHidden(false)}
            aria-label="Quitter le plein écran"
            title="Afficher le bandeau Studio"
          >
            <Minimize2 size={14} />
          </button>
          <button
            type="button"
            className={styles.floatingFsBtn}
            onClick={exitStandaloneStudio}
            aria-label={`Quitter ${spec.title} et revenir au Tchat`}
            title="Quitter le studio"
          >
            <X size={15} />
          </button>
        </div>
      )}

      <div className={styles.studioViewport} data-standalone-studio-viewport="true">
        {spec.slug === "finance" && (
          <FinanceModal
            isOpen
            standalone
            isAdmin={Boolean(user?.is_admin)}
            onClose={exitStandaloneStudio}
            initialQuery={initialSymbol || initialQuery}
            initialMainTab={financeTab}
            models={models}
            defaultModel={defaultModel}
            onRefreshModels={refreshModels}
            onInsertIntoChat={(promptText) => {
              void sendToChat({
                kind: "insert_draft",
                text: promptText,
                sourceLabel: "Marchés Financiers",
              });
            }}
            onOpenReportAsDoc={(report, openVoiceFullscreen = false) => {
              void sendToChat({
                kind: "open_finance_report_as_doc",
                reportId: report.id,
                openVoiceFullscreen,
              });
            }}
          />
        )}

        {spec.slug === "videos" && (
          <VideoLibraryModal
            open
            defaultModel={defaultModel}
            initialVideoId={initialId}
            initialSearchQuery={initialQuery ?? ""}
            onClose={exitStandaloneStudio}
            onAttachToChat={(att) => {
              void sendToChat({
                kind: "attach_to_chat",
                attachment: att,
                sourceLabel: "Mes Vidéos",
              });
            }}
            onCountChange={() => broadcastCatalogMutated("videos")}
          />
        )}

        {spec.slug === "presentations" && (
          <PresentationStudioModal
            isOpen
            onClose={exitStandaloneStudio}
            initialPrompt={initialPrompt ?? ""}
            initialPresentationId={initialId}
            initialStylePreset={null}
            initialLengthPreset={null}
            initialRenderMode={initialMode === "visual_deck" || initialMode === "hybrid" ? initialMode : null}
            models={models}
            imageModels={config.image_models ?? []}
            currentTextModel={defaultModel}
            onRefreshModels={refreshModels}
            onCountChange={() => broadcastCatalogMutated("presentations")}
          />
        )}

        {spec.slug === "components" && (
          <DynamicComponentsModal
            isOpen
            onClose={exitStandaloneStudio}
            initialPosture={compPosture}
            initialComponentId={initialId}
            initialBuilderMode={initialMode === "wizard" ? "wizard" : "bricks"}
            initialPrompt={initialPrompt ?? ""}
            initialSearchQuery={initialQuery ?? ""}
            conversationId={null}
            models={models}
            currentModel={defaultModel}
            onRefreshModels={refreshModels}
            onComponentsChanged={() => broadcastCatalogMutated("components")}
            onOpenBridgedResource={(res) => {
              if (res.target === "chat" && res.conversation_id) {
                void sendToChat({
                  kind: "open_conversation",
                  conversationId: res.conversation_id,
                });
              } else if (res.target === "page" && res.page_id) {
                window.location.assign(buildStandaloneStudioHref("pages", { id: res.page_id, tab: "pages" }));
              } else if (res.target === "presentation" && res.presentation_id) {
                window.location.assign(buildStandaloneStudioHref("presentations", { id: res.presentation_id }));
              }
            }}
          />
        )}

        {spec.slug === "visual-docs" && (
          <VisualDocModal
            isOpen
            onClose={exitStandaloneStudio}
            activeConversationId={null}
            attachedDocIds={[]}
            initialDocId={initialId}
            initialTab={initialTab === "ingest" ? "ingest" : "library"}
            ocrEnabled={Boolean(config.features.ocr)}
            demoMode={Boolean(config.demo_mode)}
            onAttachToConversation={async (doc) => {
              navigateToChatWithPayload({ kind: "start_chat_with_visual_doc", doc });
            }}
            onDetachFromConversation={async () => undefined}
            onStartChatWithDoc={async (doc, modelId) => {
              navigateToChatWithPayload({ kind: "start_chat_with_visual_doc", doc, modelId });
            }}
            onStartVoiceWithDoc={async (doc, modelId) => {
              navigateToChatWithPayload({
                kind: "start_chat_with_visual_doc",
                doc,
                modelId,
                openVoiceFullscreen: true,
              });
            }}
          />
        )}

        {spec.slug === "pages" && (
          <WebPageModal
            isOpen
            onClose={exitStandaloneStudio}
            initialPrompt={initialPrompt ?? undefined}
            initialTab={initialTab === "apps" ? "apps" : "pages"}
            initialPageId={initialId}
            models={models}
            currentModel={defaultModel}
            onRefreshModels={refreshModels}
            onOpenComponents={() => {
              window.location.assign(buildStandaloneStudioHref("components"));
            }}
          />
        )}

        {spec.slug === "arena" && (
          <ArenaStudioModal
            isOpen
            embedded
            onClose={exitStandaloneStudio}
            models={models}
            defaultModel={defaultModel}
            initialDebateId={initialId}
            initialPrompt={initialPrompt}
            onRefreshModels={refreshModels}
          />
        )}

        {spec.slug === "hermes" && (
          <HermesAgentModal
            key={user?.id ?? "anon"}
            userId={user?.id}
            isOpen
            onClose={exitStandaloneStudio}
            models={models}
            currentModel={defaultModel}
            initialPrompt={initialPrompt ?? ""}
            onRefreshModels={refreshModels}
            onInsertIntoChat={(text) => {
              void sendToChat({
                kind: "insert_draft",
                text,
                append: true,
                sourceLabel: "Hermes Agent",
              });
            }}
            onSkillCreated={() => broadcastCatalogMutated("skills")}
            onMemoryCreated={() => broadcastCatalogMutated("memories")}
          />
        )}

        {spec.slug === "images" && (
          <ImageStudioModal
            config={config}
            initialPrompt={initialPrompt ?? ""}
            initialTab={initialTab === "svg" ? "svg" : initialTab === "upscale" ? "upscale" : "create"}
            initialAspectRatio={initialRatio || "1:1"}
            initialImageId={initialId}
            onClose={exitStandaloneStudio}
          />
        )}

        {spec.slug === "miniature-paint" && (
          <MiniaturePaintModal
            isOpen
            standalone
            initialTab={
              initialTab === "wheel" ||
              initialTab === "volumes" ||
              initialTab === "effects" ||
              initialTab === "gradients" ||
              initialTab === "shades" ||
              initialTab === "mixer" ||
              initialTab === "hueshift" ||
              initialTab === "tips"
                ? (initialTab as MiniaturePaintTabId)
                : null
            }
            onClose={exitStandaloneStudio}
          />
        )}

        {spec.slug === "books" && (
          <BookSheetsModal
            open
            standalone
            initialPrompt={initialPrompt}
            initialTab={initialTab}
            onClose={exitStandaloneStudio}
          />
        )}

        {spec.slug === "writing" && (
          <WritingStudioModal
            open
            standalone
            initialTab={initialTab}
            onClose={exitStandaloneStudio}
          />
        )}

        {spec.slug === "interior" && (
          <InteriorStudioModal
            open
            standalone
            onClose={exitStandaloneStudio}
          />
        )}

        {spec.slug === "doc-reader" && (
          <DocReaderModal
            open
            standalone
            initialRoot={initialTab || "bourse"}
            initialPath={initialQuery}
            onClose={exitStandaloneStudio}
          />
        )}

        {spec.slug === "sounds" && (
          <SoundStudioModal
            config={config}
            initialPrompt={initialPrompt ?? ""}
            initialTab={
              initialTab === "effects" || initialTab === "library" || initialTab === "voice"
                ? initialTab
                : "music"
            }
            onClose={exitStandaloneStudio}
            onSendToChat={(sound: GeneratedSound) => {
              const label = sound.sound_type === "music" ? "Musique" : sound.sound_type === "voice" ? "Voix" : "Effet sonore";
              void sendToChat({
                kind: "insert_draft",
                text: `[${label} : ${sound.prompt}](${sound.url})`,
                append: true,
                sourceLabel: "Sons, Voix & Musique",
              });
            }}
          />
        )}

        {spec.slug === "blogs" && (
          <BlogModal
            initialPrompt={initialPrompt ?? ""}
            initialBlogId={initialId}
            onClose={exitStandaloneStudio}
          />
        )}

        {(spec.slug === "study" || spec.slug === "learn") && (
          <CourseStudioModal
            isOpen
            standalone
            initialTopic={initialPrompt ?? ""}
            initialCourseText={initialPrompt ?? ""}
            initialEntityId={initialId}
            sttEnabled={Boolean(config?.features?.stt)}
            onClose={exitStandaloneStudio}
            onOpenPresentation={(presentationId) => {
              router.push(`/studio/presentations?id=${encodeURIComponent(presentationId)}`);
            }}
            onSendToChat={(text) => {
              void sendToChat({
                kind: "insert_draft",
                text,
                append: true,
                sourceLabel: "Studio Cours & Révision",
              });
            }}
          />
        )}

        {spec.slug === "language" && (
          <LanguageStudio initialTab={initialTab} onClose={exitStandaloneStudio} />
        )}

        {spec.slug === "code" && <CodeStudio initialTab={initialTab} />}

        {spec.slug === "notes" && (
          <BrainStudio initialTab={initialTab} initialNoteId={initialId} initialQuery={initialQuery} />
        )}

        {spec.slug === "deepsearch" && (
          <DeepSearchModal
            isOpen
            question={initialPrompt ?? ""}
            initialTab={initialTab === "plan" && initialPrompt ? "plan" : "reports"}
            initialReportId={initialId}
            models={models}
            onRefreshModels={refreshModels}
            onClose={exitStandaloneStudio}
            onLaunch={async (finalQueries, _detailLevel, selectedModel, interactionId, planFeedback) => {
              await sendToChat({
                kind: "launch_deep_search_or_learn",
                mode: "deep_search",
                queries: finalQueries,
                selectedModel,
                interactionId,
                planFeedback,
              });
            }}
          />
        )}
      </div>
    </div>
  );
}
