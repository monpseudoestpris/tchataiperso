"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Award,
  BookOpen,
  FolderPlus,
  GitBranch,
  Layers,
  LifeBuoy,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Presentation,
  RefreshCw,
  Sparkles,
  Wand2,
  Zap,
} from "lucide-react";
import {
  backgroundJobsStore,
  taskKeys,
  useImportPollingState,
  useInboxSummary,
  useIngestionJobs,
  useRunningBackgroundKeys,
} from "@/lib/flashback/backgroundJobsStore";
import {
  chatStreamsStore,
  useRunningChatChannels,
} from "@/lib/flashback/chatStreamsStore";
import { getSubjectCourseCounts } from "@/lib/flashback/courseCatalog";
import {
  type CourseAiDigestDto,
  type CourseDocumentRecord,
  deleteCourseDocument,
  regenerateCourseFull,
  renameCourseTitle,
  reorderCourseDocuments,
} from "@/lib/flashback/courseDocuments";
import {
  type CourseRecord,
  getCourseThemeIds,
  LocalFirstWorkspaceEngine,
  type SubjectRecord,
  type ThemeRecord,
  type WorkspaceSnapshot,
} from "@/lib/flashback/localFirstStore";
import {
  loadStoredThemeId,
  saveStoredThemeId,
  type ThemeId,
} from "@/lib/flashback/themes";
import { saveLastOpenedChapter } from "@/lib/flashback/lastChapterStorage";
import type { OscoursContextualTrigger } from "@/lib/flashback/oscoursApi";
import type { IngestionJobItemDto } from "@/lib/flashback/processInboxApi";
import type { UrlSourceKind } from "@/lib/flashback/ingestionApi";
import { AiPremiumToggle } from "@/components/ai-premium-toggle";
import { OfflineModeToggle } from "@/components/offline-mode-toggle";
import { QuickGoogleLinksButton } from "@/components/quick-google-links";
import { useOfflineMode } from "@/lib/offline-mode";
import { AudioRecorderPanel } from "./AudioRecorderPanel";
import { ChatPersonasPanel } from "./ChatPersonasPanel";
import { CourseAppendDialog } from "./CourseAppendDialog";
import { CourseBuilderModal } from "./CourseBuilderModal";
import { CourseTripleViewer } from "./CourseTripleViewer";
import { EditThemeDialog } from "./EditThemeDialog";
import { type AutoClassifiedMeta, ImportAndMemoBar } from "./ImportAndMemoBar";
import { MagicImportDialog } from "./MagicImportDialog";
import { MindmapFlowCanvas } from "./MindmapFlowCanvas";
import { OscoursPanel } from "./OscoursPanel";
import { ProcessInboxDrawer } from "./ProcessInboxDrawer";
import { MasteryDashboardPanel, StudioRestitutionPanel } from "./StudioAndMasteryPanel";
import { StudioNoticeToast } from "./StudioNoticeToast";
import styles from "./StudioShell.module.css";
import mStyles from "./StudioToolsMenu.module.css";
import { SubjectCourseCatalog } from "./SubjectCourseCatalog";
import { ThemeAmbientBackdrop } from "./ThemeAmbientBackdrop";
import { ThemeExplorerModal, type TargetWorkspaceModule } from "./ThemeExplorerModal";
import { WorkshopsPanel } from "./WorkshopsPanel";
import { ClairBridgesModal, type ClairBridgeTab } from "./ClairBridgesModal";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import {
  ConfirmDeleteDialog,
  CreateEntityDialog,
  type CreateEntityPayload,
  type PendingDeleteTarget,
  ProfileDialog,
  StudioTopbar,
  TrashRecoveryDialog,
  type UserProfileDto,
} from "./WorkspaceDialogs";

export interface FlashbackStudioShellProps {
  standalone?: boolean;
  initialTopic?: string;
  initialCourseText?: string;
  initialEntityId?: string | null;
  conversationId?: string | null;
  sttEnabled?: boolean;
  windowControls?: React.ReactNode;
  onClose?: () => void;
  onOpenPresentation?: (presentationId: string) => void;
  onSendToChat?: (text: string) => void;
}

interface AuthUserDto {
  id: string;
  email: string;
  profile: UserProfileDto;
}

type BootPhase =
  | { status: "loading" }
  | { status: "unauthenticated" }
  | { status: "authenticated"; user: AuthUserDto }
  | { status: "error"; message: string };

type EcosystemModule = TargetWorkspaceModule;

function createClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export default function StudioShell({
  initialTopic,
  initialEntityId = null,
  conversationId = null,
  sttEnabled = true,
  windowControls,
  onClose,
  onOpenPresentation,
  onSendToChat,
}: FlashbackStudioShellProps = {}) {
  const engineRef = useRef<LocalFirstWorkspaceEngine | null>(null);
  const engineUserIdRef = useRef<string | null>(null);
  const engineUnsubRef = useRef<(() => void) | null>(null);
  const handledInitialHandoffRef = useRef(false);
  // Cours dont la version serveur a déjà été revalidée pendant cette session
  const revalidatedCourseIdsRef = useRef<Set<string>>(new Set());

  const [boot, setBoot] = useState<BootPhase>({ status: "loading" });
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>({
    subjects: [],
    themes: [],
    courses: [],
    trashedCourses: [],
    syncStatus: { kind: "saved", pendingCount: 0, lastSyncedAt: null },
  });
  const [themeId, setThemeId] = useState<ThemeId>(() => loadStoredThemeId(null));
  const [workspaceView, setWorkspaceView] = useState<"catalog" | "course">("catalog");
  const [catalogSubjectId, setCatalogSubjectId] = useState<string | null>(null);
  const [catalogThemeFilterId, setCatalogThemeFilterId] = useState<string | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedThemeId, setSelectedThemeId] = useState<string | null>(null);
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [courseJumpTarget, setCourseJumpTarget] = useState<{
    courseId: string;
    anchorCode?: string;
    pageNumber?: number | null;
    nonce: number;
  } | null>(null);
  const [activeModule, setActiveModule] = useState<EcosystemModule>("courses");
  const [oscoursTrigger, setOscoursTrigger] = useState<OscoursContextualTrigger | null>(null);
  const [discoveryQuizTrigger, setDiscoveryQuizTrigger] = useState<{
    nonce: number;
    topic: string;
  } | null>(null);
  const [uiBannerError, setUiBannerError] = useState<string | null>(null);
  const [uiNotice, setUiNotice] = useState<string | null>(null);
  const [quickAutoImportOpen, setQuickAutoImportOpen] = useState(false);
  const [courseBuilderState, setCourseBuilderState] = useState<
    | { open: false }
    | { open: true; mode: "new_course"; subjectId?: string | null; themeId?: string | null }
    | { open: true; mode: "append_course"; course: CourseRecord }
  >({ open: false });
  const [appendCourseTarget, setAppendCourseTarget] = useState<{
    course: CourseRecord;
    initialChannel?: "file" | "url";
    initialUrlKind?: UrlSourceKind;
  } | null>(null);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<"subjects" | "themes">("subjects");
  const [themeExplorerOpen, setThemeExplorerOpen] = useState(false);
  const [editingTheme, setEditingTheme] = useState<ThemeRecord | null>(null);
  const [focusMode, setFocusMode] = useState<boolean>(() => {
    if (typeof window === "undefined") {
      return false;
    }
    try {
      return window.localStorage.getItem("flashback:focus_mode") === "1";
    } catch {
      return false;
    }
  });
  const [courseToolsOpen, setCourseToolsOpen] = useState(false);
  const [audioRecordingActive, setAudioRecordingActive] = useState(false);

  const [profileOpen, setProfileOpen] = useState(false);
  const [bridgesModal, setBridgesModal] = useState<{ open: boolean; tab: ClairBridgeTab }>({
    open: false,
    tab: "import",
  });
  const [createModal, setCreateModal] = useState<"subject" | "theme" | "course" | "trash" | null>(
    null,
  );
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteTarget | null>(null);
  const runningBackgroundKeys = useRunningBackgroundKeys();
  const runningChatChannels = useRunningChatChannels();
  const inboxSummary = useInboxSummary();
  const ingestionJobs = useIngestionJobs();
  const completedRegenJobsRef = useRef<Set<string>>(new Set());
  const markdownFlushTimerRef = useRef<number | null>(null);
  const magicImportState = useImportPollingState(taskKeys.importScope(null));
  const magicImportBusy = magicImportState.isPolling;

  useEffect(() => {
    return () => {
      if (markdownFlushTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(markdownFlushTimerRef.current);
        markdownFlushTimerRef.current = null;
      }
      engineUnsubRef.current?.();
      engineUnsubRef.current = null;
      void engineRef.current?.dispose();
      engineRef.current = null;
      engineUserIdRef.current = null;
    };
  }, []);

  const toggleFocusMode = useCallback(() => {
    setFocusMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("flashback:focus_mode", next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleSelectTheme = useCallback((next: ThemeId) => {
    setThemeId(next);
    saveStoredThemeId(next, engineUserIdRef.current);
  }, []);

  // Accessibilité clavier WCAG AA : Échap ferme les modales internes, Ctrl/Cmd+K ouvre la recherche rapide
  useEffect(() => {
    function onWindowKeyDown(ev: KeyboardEvent) {
      if ((ev.metaKey || ev.ctrlKey) && ev.code === "KeyK") {
        ev.preventDefault();
        setThemeExplorerOpen((open) => !open);
        return;
      }
      if (ev.altKey && ev.code === "KeyF") {
        ev.preventDefault();
        toggleFocusMode();
        return;
      }
      if (ev.code === "Escape") {
        setProfileOpen(false);
        setBridgesModal((prev) => (prev.open ? { ...prev, open: false } : prev));
        setCreateModal(null);
        setPendingDelete(null);
        setThemeExplorerOpen(false);
        setEditingTheme(null);
        setQuickAutoImportOpen(false);
        setAppendCourseTarget(null);
        setInboxOpen(false);
        setCourseBuilderState({ open: false });
        setUiNotice(null);
        setUiBannerError(null);
      }
    }
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [toggleFocusMode]);

  const hydrateWorkspace = useCallback(async (signal?: AbortSignal) => {
    const meResp = await fetch("/api/flashback/auth/me", { signal });
    if (meResp.status === 401) {
      setBoot({ status: "unauthenticated" });
      return;
    }
    if (!meResp.ok) {
      throw new Error(`Impossible de vérifier la session (HTTP ${meResp.status}).`);
    }
    const user = (await meResp.json()) as AuthUserDto;

    if (engineRef.current === null || engineUserIdRef.current !== user.id) {
      engineUnsubRef.current?.();
      if (engineRef.current !== null) {
        await engineRef.current.dispose();
        backgroundJobsStore.resetForUserSwitch();
        chatStreamsStore.resetForUserSwitch();
        revalidatedCourseIdsRef.current.clear();
      }
      const nextEngine = new LocalFirstWorkspaceEngine({ userId: user.id });
      engineRef.current = nextEngine;
      engineUserIdRef.current = user.id;
      engineUnsubRef.current = nextEngine.subscribe((nextSnap) => {
        setSnapshot(nextSnap);
      });
      setThemeId(loadStoredThemeId(user.id));
      await nextEngine.getSnapshot().then(setSnapshot);
    }

    const engine = engineRef.current;
    setBoot({ status: "authenticated", user });

    const bootResp = await fetch("/api/flashback/workspace/bootstrap", { signal });
    if (bootResp.ok && engine) {
      const data = (await bootResp.json()) as {
        subjects: SubjectRecord[];
        themes: ThemeRecord[];
        courses: CourseRecord[];
        trash?: { courses?: CourseRecord[] };
      };
      await engine.hydrateFromServerBootstrap(data);

      if (!handledInitialHandoffRef.current) {
        handledInitialHandoffRef.current = true;
        if (initialEntityId) {
          const matchedCourse = data.courses.find((c) => c.id === initialEntityId);
          if (matchedCourse) {
            const pTheme = data.themes.find((t) => t.id === matchedCourse.theme_id);
            if (pTheme) {
              setSelectedSubjectId(pTheme.subject_id);
              setCatalogSubjectId(pTheme.subject_id);
            }
            setSelectedThemeId(matchedCourse.theme_id);
            setSelectedCourseId(matchedCourse.id);
            setActiveModule("courses");
            setWorkspaceView("course");
          } else {
            const matchedTheme = data.themes.find((t) => t.id === initialEntityId);
            if (matchedTheme) {
              setSelectedSubjectId(matchedTheme.subject_id);
              setCatalogSubjectId(matchedTheme.subject_id);
              setSelectedThemeId(matchedTheme.id);
              setCatalogThemeFilterId(matchedTheme.id);
              setWorkspaceView("course");
              setActiveModule("courses");
            }
          }
        } else if (initialTopic && initialTopic.trim().length > 0) {
          setCourseBuilderState({ open: true, mode: "new_course" });
        }
      }
    }
    void backgroundJobsStore.syncIngestionJobs();
  }, [initialEntityId, initialTopic]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) {
        return;
      }
      hydrateWorkspace(controller.signal).catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setBoot({
          status: "error",
          message:
            err instanceof Error
              ? err.message
              : "Connexion au serveur momentanément indisponible.",
        });
      });
    });
    return () => controller.abort();
  }, [hydrateWorkspace]);

  const subjectCourseCounts = useMemo(
    () => getSubjectCourseCounts(snapshot.subjects, snapshot.themes, snapshot.courses),
    [snapshot.subjects, snapshot.themes, snapshot.courses],
  );

  const catalogSubject = useMemo(
    () =>
      catalogSubjectId
        ? (snapshot.subjects.find((s) => s.id === catalogSubjectId) ?? null)
        : null,
    [snapshot.subjects, catalogSubjectId],
  );

  const activeSubject = useMemo(
    () =>
      snapshot.subjects.find((s) => s.id === selectedSubjectId) ?? snapshot.subjects[0] ?? null,
    [snapshot.subjects, selectedSubjectId],
  );

  const courseTitlesById = useMemo(
    () => new Map(snapshot.courses.map((c) => [c.id, c.title])),
    [snapshot.courses],
  );

  const visibleThemes = useMemo(
    () =>
      activeSubject ? snapshot.themes.filter((t) => t.subject_id === activeSubject.id) : [],
    [snapshot.themes, activeSubject],
  );

  const activeTheme = useMemo(
    () => visibleThemes.find((t) => t.id === selectedThemeId) ?? visibleThemes[0] ?? null,
    [visibleThemes, selectedThemeId],
  );

  const visibleCourses = useMemo(
    () =>
      activeTheme
        ? snapshot.courses.filter((c) => getCourseThemeIds(c).includes(activeTheme.id))
        : [],
    [snapshot.courses, activeTheme],
  );

  const activeCourse = useMemo(
    () => visibleCourses.find((c) => c.id === selectedCourseId) ?? visibleCourses[0] ?? null,
    [visibleCourses, selectedCourseId],
  );
  const { isOffline } = useOfflineMode();

  // Warm-on-Open : pré-chauffe proactivement le cache de contexte intégral (800k) dès l'ouverture d'un thème
  useEffect(() => {
    if (boot.status !== "authenticated" || !activeTheme || isOffline) {
      return;
    }
    const ctrl = new AbortController();
    fetch(`/api/flashback/themes/${activeTheme.id}/warm-cache`, {
      method: "POST",
      signal: ctrl.signal,
    }).catch(() => undefined);
    return () => ctrl.abort();
  }, [boot.status, activeTheme, isOffline]);

  const refreshCourseDetail = useCallback(async (courseId: string) => {
    try {
      const resp = await fetch(`/api/flashback/courses/${encodeURIComponent(courseId)}`);
      if (!resp.ok) {
        return;
      }
      const detail = (await resp.json()) as {
        id: string;
        theme_id: string;
        theme_ids?: string[];
        source_id: string | null;
        title: string;
        course_mode: "standard" | "language";
        native_language: string;
        target_language: string | null;
        token_estimate: number;
        version: number;
        created_at?: string;
        updated_at: string;
        document_count?: number;
        documents?: CourseDocumentRecord[];
        ai_digest?: CourseAiDigestDto;
        triple_view?: {
          ocr_markdown?: string;
          styled_html?: string;
          original_mime_type?: string | null;
          original_filename?: string | null;
        };
      };
      if (detail?.triple_view && engineRef.current) {
        await engineRef.current.hydrateFromServerBootstrap({
          subjects: [],
          themes: [],
          courses: [
            {
              id: detail.id,
              theme_id: detail.theme_id,
              theme_ids: detail.theme_ids,
              source_id: detail.source_id,
              title: detail.title,
              course_mode: detail.course_mode,
              native_language: detail.native_language,
              target_language: detail.target_language,
              token_estimate: detail.token_estimate,
              version: detail.version,
              deleted_at: null,
              created_at: detail.created_at,
              updated_at: detail.updated_at,
              ocr_markdown: detail.triple_view.ocr_markdown ?? "",
              styled_html: detail.triple_view.styled_html ?? "",
              source_mime_type: detail.triple_view.original_mime_type ?? null,
              source_filename: detail.triple_view.original_filename ?? null,
              document_count: detail.document_count ?? detail.documents?.length ?? 1,
              documents: detail.documents ?? [],
              ai_digest: detail.ai_digest,
            },
          ],
        });
      }
    } catch {
      // Silencieux si hors-ligne
    }
  }, []);

  // Charge les détails complets de la Triple Vue (et documents multi-sources) à l'ouverture d'un cours
  useEffect(() => {
    // Une revalidation serveur par cours et par session (et immédiatement si des champs manquent),
    // sans boucle : l'identifiant est marqué avant la requête et retiré seulement en cas d'échec.
    const alreadyRevalidated = activeCourse != null && revalidatedCourseIdsRef.current.has(activeCourse.id);
    if (boot.status !== "authenticated" || !activeCourse || alreadyRevalidated) {
      return;
    }
    revalidatedCourseIdsRef.current.add(activeCourse.id);
    const courseId = activeCourse.id;
    // Pas d'annulation au re-rendu : l'objet `activeCourse` change d'identité après hydratation,
    // et annuler laisserait le cours marqué « revalidé » sans réponse serveur.
    fetch(`/api/flashback/courses/${courseId}`)
      .then((r) => {
        if (!r.ok) {
          revalidatedCourseIdsRef.current.delete(courseId);
          return null;
        }
        return r.json();
      })
      .then(
        (
          detail: {
            document_count?: number;
            documents?: CourseDocumentRecord[];
            ai_digest?: CourseAiDigestDto;
            triple_view?: {
              ocr_markdown?: string;
              styled_html?: string;
              original_mime_type?: string | null;
              original_filename?: string | null;
            };
          } | null,
        ) => {
          if (detail?.triple_view && engineRef.current) {
            void engineRef.current.hydrateFromServerBootstrap({
              subjects: [],
              themes: [],
              courses: [
                {
                  ...activeCourse,
                  ocr_markdown: detail.triple_view.ocr_markdown ?? activeCourse.ocr_markdown,
                  styled_html: detail.triple_view.styled_html ?? activeCourse.styled_html,
                  source_mime_type:
                    detail.triple_view.original_mime_type ?? activeCourse.source_mime_type ?? null,
                  source_filename:
                    detail.triple_view.original_filename ?? activeCourse.source_filename ?? null,
                  document_count:
                    detail.document_count ??
                    detail.documents?.length ??
                    activeCourse.document_count,
                  documents: detail.documents ?? [],
                  ai_digest: detail.ai_digest ?? activeCourse.ai_digest,
                },
              ],
            });
          }
        },
      )
      .catch(() => {
        revalidatedCourseIdsRef.current.delete(courseId);
      });
  }, [boot.status, activeCourse]);

  // Synchronisation automatique dès qu'un import arrière-plan (Inbox) se termine
  useEffect(() => {
    if (boot.status !== "authenticated") {
      return;
    }
    return backgroundJobsStore.subscribeImportCompleted((completedJob) => {
      void hydrateWorkspace().then(() => {
        if (completedJob.course_id) {
          return refreshCourseDetail(completedJob.course_id);
        }
        return undefined;
      });
      if (completedJob.course_title) {
        setUiNotice(`Import terminé : « ${completedJob.course_title} » est prêt dans ton cours.`);
      }
    });
  }, [boot.status, hydrateWorkspace, refreshCourseDetail]);

  async function handleAutoClassifyCourse(courseId: string) {
    try {
      const resp = await fetch(`/api/flashback/courses/${courseId}/auto-classify`, {
        method: "POST",
      });
      if (!resp.ok) {
        throw new Error(`Reclassement impossible (HTTP ${resp.status}).`);
      }
      const data = (await resp.json()) as {
        moved?: boolean;
        subject_name?: string;
        target_theme_id?: string;
      };
      await hydrateWorkspace();
      if (data.target_theme_id) {
        setSelectedThemeId(data.target_theme_id);
      }
      setUiNotice(
        data.moved && data.subject_name
          ? `Cours reclassé dans « ${data.subject_name} ».`
          : `Matière détectée : « ${data.subject_name ?? "inchangée"} » (dossier verrouillé ou déjà bien classé).`,
      );
    } catch (err) {
      setUiBannerError(err instanceof Error ? err.message : "Erreur lors du reclassement.");
    }
  }

  const activeCourseRegenJob = useMemo(() => {
    if (!activeCourse) {
      return null;
    }
    return (
      ingestionJobs.find(
        (job) =>
          job.job_kind === "regenerate_course_full" &&
          job.course_id === activeCourse.id &&
          (job.status === "queued" || job.status === "running"),
      ) ?? null
    );
  }, [ingestionJobs, activeCourse]);

  useEffect(() => {
    for (const job of ingestionJobs) {
      if (
        job.job_kind === "regenerate_course_full" &&
        job.status === "completed" &&
        job.course_id &&
        !completedRegenJobsRef.current.has(job.job_id)
      ) {
        completedRegenJobsRef.current.add(job.job_id);
        const completedCourseId = job.course_id;
        void hydrateWorkspace()
          .then(() => refreshCourseDetail(completedCourseId))
          .then(() => {
            if (activeCourse?.id === completedCourseId) {
              setUiNotice("Cours mis à jour : HTML illustré et condensé IA régénérés !");
            }
          });
      }
    }
  }, [ingestionJobs, activeCourse?.id, hydrateWorkspace, refreshCourseDetail]);

  const handleRenameCourseTitle = useCallback(
    async (courseId: string, nextTitle: string) => {
      try {
        const updated = await renameCourseTitle(courseId, nextTitle);
        const target = snapshot.courses.find((c) => c.id === courseId);
        if (target && engineRef.current) {
          await engineRef.current.hydrateFromServerBootstrap({
            subjects: [],
            themes: [],
            courses: [
              {
                ...target,
                title: updated.title,
                styled_html: updated.styled_html,
                version: updated.version,
                updated_at: updated.updated_at,
              },
            ],
          });
        }
        setUiNotice(`Titre mis à jour : « ${updated.title} ».`);
      } catch (err) {
        setUiBannerError(
          err instanceof Error ? err.message : "Impossible de renommer le cours.",
        );
      }
    },
    [snapshot.courses],
  );

  const handleRegenerateCourseFull = useCallback(async (courseId: string) => {
    try {
      const res = await regenerateCourseFull(courseId);
      void backgroundJobsStore.syncIngestionJobs();
      setUiNotice(
        res.already_queued
          ? "La régénération complète de ce cours est déjà en file d'attente (suivi dans l'Inbox)."
          : "Régénération complète lancée en arrière-plan : le cours se mettra à jour automatiquement.",
      );
    } catch (err) {
      setUiBannerError(
        err instanceof Error ? err.message : "Impossible de lancer la régénération du cours.",
      );
    }
  }, []);

  function handleOpenCourseFromCatalog(course: CourseRecord) {
    const primaryTheme = snapshot.themes.find((t) => t.id === course.theme_id);
    if (primaryTheme) {
      setSelectedSubjectId(primaryTheme.subject_id);
      setCatalogSubjectId(primaryTheme.subject_id);
    }
    setSelectedThemeId(course.theme_id);
    setSelectedCourseId(course.id);
    setActiveModule("courses");
    setWorkspaceView("course");
    if (!course.styled_html || !course.documents) {
      void refreshCourseDetail(course.id);
    }
  }

  function handleOpenCourseFromInbox(job: IngestionJobItemDto) {
    if (job.subject_id) {
      setSelectedSubjectId(job.subject_id);
      setCatalogSubjectId(job.subject_id);
    }
    if (job.theme_id) {
      setSelectedThemeId(job.theme_id);
    }
    if (job.course_id) {
      setSelectedCourseId(job.course_id);
      void hydrateWorkspace().then(() => refreshCourseDetail(job.course_id!));
    }
    setActiveModule("courses");
    setWorkspaceView("course");
    setInboxOpen(false);
  }

  function handleAutoImportedCourse(newCourseId: string, meta?: AutoClassifiedMeta) {
    if (meta?.subjectId) {
      setSelectedSubjectId(meta.subjectId);
      setCatalogSubjectId(meta.subjectId);
    }
    if (meta?.themeId) {
      setSelectedThemeId(meta.themeId);
    }
    setSelectedCourseId(newCourseId);
    setActiveModule("courses");
    setWorkspaceView("course");
    setQuickAutoImportOpen(false);
    if (meta?.subjectName && meta?.themeTitle) {
      setUiNotice(`Classé automatiquement par l'Agent Bibliothécaire : ${meta.subjectName} › ${meta.themeTitle}`);
    }
    void hydrateWorkspace().then(() => refreshCourseDetail(newCourseId));
  }

  function requestDeleteSubject(subj: SubjectRecord) {
    const subjThemes = snapshot.themes.filter((t) => t.subject_id === subj.id);
    const themeIds = new Set(subjThemes.map((t) => t.id));
    const subjCourses = snapshot.courses.filter((c) => themeIds.has(c.theme_id));
    setPendingDelete({
      kind: "subject",
      id: subj.id,
      label: subj.name,
      themesCount: subjThemes.length,
      coursesCount: subjCourses.length,
    });
  }

  function requestDeleteCourse(courseId: string) {
    const found = snapshot.courses.find((c) => c.id === courseId);
    if (!found) {
      return;
    }
    setPendingDelete({
      kind: "course",
      id: found.id,
      label: found.title,
    });
  }

  async function confirmPendingDelete() {
    if (!pendingDelete || !engineRef.current) {
      return;
    }
    const target = pendingDelete;
    setPendingDelete(null);
    if (target.kind === "subject") {
      await engineRef.current.softDeleteSubject(target.id);
      if (selectedSubjectId === target.id) {
        setSelectedSubjectId(null);
        setSelectedThemeId(null);
        setSelectedCourseId(null);
      }
      setUiNotice(`Matière « ${target.label} » supprimée (récupérable 30 jours dans la corbeille).`);
    } else {
      await engineRef.current.softDeleteCourse(target.id);
      if (selectedCourseId === target.id) {
        setSelectedCourseId(null);
      }
      setUiNotice(`Cours « ${target.label} » déplacé dans la corbeille (30 jours).`);
    }
  }

  const handleSendCourseToClairChat = useCallback(
    (course: CourseRecord) => {
      const excerpt = course.ocr_markdown.trim().slice(0, 6000);
      const formatted = `Voici mon cours « ${course.title} » :\n\n${excerpt}\n\nPeux-tu m'aider à approfondir ou m'interroger dessus ?`;
      if (onSendToChat) {
        onSendToChat(formatted);
        return;
      }
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        void navigator.clipboard.writeText(formatted);
        setUiNotice("Extrait du cours copié dans le presse-papiers pour le Tchat monClair.");
      }
    },
    [onSendToChat],
  );

  async function handleCreateEntity(payload: CreateEntityPayload) {
    const engine = engineRef.current;
    const trimmed = payload.title.trim();
    if (!engine || !trimmed) {
      return;
    }
    try {
      if (createModal === "subject") {
        const id = createClientId();
        await engine.upsertSubject({
          id,
          name: trimmed,
          color_token: payload.color,
          icon_name: "book-open",
          is_locked_by_user: true,
        });
        setSelectedSubjectId(id);
      } else if (createModal === "theme" && activeSubject) {
        const id = createClientId();
        await engine.upsertTheme({
          id,
          subject_id: activeSubject.id,
          parent_theme_id: null,
          title: trimmed,
          course_mode: payload.courseMode,
          native_language: payload.nativeLanguage,
          target_language: payload.courseMode === "language" ? payload.targetLanguage : null,
          is_locked_by_user: true,
        });
        setSelectedThemeId(id);
      } else if (createModal === "course" && activeTheme) {
        const id = createClientId();
        const initialMd = `# ${trimmed}\n\nCommence tes notes ici — sauvegardées instantanément en local et sur PostgreSQL.`;
        const initialHtml = `<article><h1>${trimmed}</h1><p>Commence tes notes ici — sauvegardées instantanément en local et sur PostgreSQL.</p></article>`;
        await engine.upsertCourse(
          {
            id,
            theme_id: activeTheme.id,
            source_id: null,
            title: trimmed,
            course_mode: payload.courseMode,
            native_language: payload.nativeLanguage,
            target_language: payload.courseMode === "language" ? payload.targetLanguage : null,
            ocr_markdown: initialMd,
            styled_html: initialHtml,
            token_estimate: 24,
            version: 1,
            deleted_at: null,
            updated_at: new Date().toISOString(),
          },
          "initial_create",
        );
        setSelectedCourseId(id);
        revalidatedCourseIdsRef.current.delete(id);
        void engine.flushOutbox().then(() => refreshCourseDetail(id));
      }
      setCreateModal(null);
    } catch (err) {
      setUiBannerError(err instanceof Error ? err.message : "Création impossible.");
    }
  }

  async function handleMarkdownChange(nextMarkdown: string, reason: string = "user_edit") {
    if (!activeCourse || !engineRef.current) {
      return;
    }

    const courseId = activeCourse.id;
    await engineRef.current.upsertCourse(
      {
        ...activeCourse,
        ocr_markdown: nextMarkdown,
        styled_html: activeCourse.styled_html,
      },
      reason,
    );
    revalidatedCourseIdsRef.current.delete(courseId);
    if (typeof window !== "undefined") {
      if (markdownFlushTimerRef.current !== null) {
        window.clearTimeout(markdownFlushTimerRef.current);
      }
      markdownFlushTimerRef.current = window.setTimeout(() => {
        markdownFlushTimerRef.current = null;
        void engineRef.current?.flushOutbox().then(() => refreshCourseDetail(courseId));
      }, 800);
    } else {
      void engineRef.current.flushOutbox().then(() => refreshCourseDetail(courseId));
    }
  }

  const authUserId = boot.status === "authenticated" ? boot.user.id : null;
  const inCourseStage = workspaceView === "course" && Boolean(activeSubject) && Boolean(activeTheme);

  useEffect(() => {
    if (!authUserId || !inCourseStage || !activeSubject || !activeTheme) {
      return;
    }
    saveLastOpenedChapter(authUserId, {
      subjectId: activeSubject.id,
      themeId: activeTheme.id,
      courseId: activeCourse?.id ?? null,
    });
  }, [authUserId, inCourseStage, activeSubject, activeTheme, activeCourse?.id]);

  if (boot.status === "loading") {
    return (
      <div
        className="flashbackStudioRoot"
        data-fb-theme={themeId}
        style={{ width: "100%", height: "100%", position: "relative", overflow: "hidden" }}
      >
        <ThemeAmbientBackdrop themeId={themeId} />
        <div className={styles.shell}>
          <header className={styles.topbar}>
            <div className={styles.brandGroup}>
              <span className={styles.brandMark}>
                <Zap size={18} strokeWidth={2.1} fill="currentColor" aria-hidden="true" />
              </span>
              <h1 className={styles.brandTitle}>Mes Cours</h1>
            </div>
          </header>
          <main className={styles.mainStage}>
            <div className={styles.skeletonBlock} />
            <div className={styles.skeletonBlock} />
          </main>
        </div>
      </div>
    );
  }

  if (boot.status === "error" || boot.status === "unauthenticated") {
    return (
      <div
        className="flashbackStudioRoot"
        data-fb-theme={themeId}
        style={{ width: "100%", height: "100%", position: "relative", overflow: "hidden" }}
      >
        <ThemeAmbientBackdrop themeId={themeId} />
        <div className={styles.authWrapper}>
          <section className={styles.authStage} role="alert">
            <h1 className={styles.brandTitle}>
              {boot.status === "unauthenticated"
                ? "Session monClair requise"
                : "Connexion au serveur interrompue"}
            </h1>
            <p>
              {boot.status === "unauthenticated"
                ? "Reconnectez-vous à votre espace monClair pour accéder à vos cours et cartes FSRS."
                : boot.message}
            </p>
            <div className={styles.topbarActions}>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() => {
                  setBoot({ status: "loading" });
                  hydrateWorkspace().catch((err: unknown) =>
                    setBoot({
                      status: "error",
                      message: err instanceof Error ? err.message : "Échec de reconnexion.",
                    }),
                  );
                }}
              >
                <RefreshCw size={16} strokeWidth={1.75} aria-hidden="true" />
                Réessayer maintenant
              </button>
              {onClose && (
                <button type="button" className={styles.btnSecondary} onClick={onClose}>
                  Retour à monClair
                </button>
              )}
            </div>
          </section>
        </div>
      </div>
    );
  }

  const sync = snapshot.syncStatus;
  const userNativeLang = boot.user.profile.native_language || "fr";
  const activeTid = activeTheme?.id ?? null;

  const coursesBusy =
    activeTid !== null &&
    (runningBackgroundKeys.has(`courses:memo:${activeTid}`) ||
      runningBackgroundKeys.has(`courses:custom_course:${activeTid}`) ||
      runningBackgroundKeys.has(`import:${activeTid}`) ||
      runningBackgroundKeys.has("import:__auto__"));
  const chatsBusy =
    activeTid !== null &&
    Array.from(runningChatChannels).some((k) => k.startsWith(`${activeTid}::`));
  const oscoursBusy =
    activeTid !== null &&
    Array.from(runningBackgroundKeys).some(
      (k) => k.startsWith("oscours:") && k.endsWith(`:${activeTid}`),
    );
  const workshopsBusy =
    activeTid !== null &&
    Array.from(runningBackgroundKeys).some(
      (k) => k.startsWith("workshops:") && k.endsWith(`:${activeTid}`),
    );
  const mindmapBusy = activeTid !== null && runningBackgroundKeys.has(`mindmap:${activeTid}`);
  const studioBusy =
    activeTid !== null &&
    Array.from(runningBackgroundKeys).some(
      (k) => k.startsWith("studio:") && k.endsWith(`:${activeTid}`),
    );

  const isSidebarVisible = !focusMode && !sidebarCollapsed;

  function handleToggleSidebar() {
    if (isSidebarVisible) {
      setSidebarCollapsed(true);
      return;
    }
    if (focusMode) {
      setFocusMode(false);
      try {
        window.localStorage.setItem("flashback:focus_mode", "0");
      } catch {
        // ignore
      }
    }
    setSidebarCollapsed(false);
  }

  function handleSelectThemeFromSidebar(theme: ThemeRecord) {
    setSelectedSubjectId(theme.subject_id);
    setCatalogSubjectId(theme.subject_id);
    setSelectedThemeId(theme.id);
    setCatalogThemeFilterId(theme.id);
    setSelectedCourseId(null);
    setWorkspaceView("course");
  }

  async function handleUpdateTheme(updated: ThemeRecord) {
    const engine = engineRef.current;
    if (!engine) {
      return;
    }
    await engine.upsertTheme(updated);
    if (selectedThemeId === updated.id || activeTheme?.id === updated.id) {
      setSelectedSubjectId(updated.subject_id);
    }
    if (
      catalogThemeFilterId === updated.id &&
      catalogSubjectId !== null &&
      catalogSubjectId !== updated.subject_id
    ) {
      setCatalogSubjectId(updated.subject_id);
    }
    setEditingTheme(null);
    setUiNotice(`Thème « ${updated.title} » mis à jour.`);
  }

  const themeCapacityPct = activeTheme
    ? Math.min(
        100,
        Math.round(
          (visibleCourses.reduce((acc, c) => acc + c.token_estimate, 0) / 800_000) * 100,
        ),
      )
    : 0;

  return (
    <div
      className="flashbackStudioRoot"
      data-fb-theme={themeId}
      style={{ width: "100%", height: "100%", position: "relative", overflow: "hidden" }}
    >
      <ThemeAmbientBackdrop themeId={themeId} />
      <div className={styles.shell}>
        <StudioTopbar
          sync={sync}
          userNativeLang={userNativeLang}
          trashedCount={snapshot.trashedCourses.length}
          inboxActiveCount={inboxSummary.totalRunning}
          inboxFailedCount={inboxSummary.failedCount}
          themeId={themeId}
          sidebarToggle={
            <button
              type="button"
              className={`${styles.btnGhost} ${styles.iconBtnCompact}`}
              onClick={handleToggleSidebar}
              aria-expanded={isSidebarVisible}
              aria-controls="workspace-sidebar"
              aria-label={
                isSidebarVisible
                  ? "Masquer la barre latérale des matières"
                  : "Afficher la barre latérale des matières"
              }
              title={
                isSidebarVisible
                  ? "Masquer la barre latérale"
                  : "Afficher la barre latérale"
              }
            >
              {isSidebarVisible ? (
                <PanelLeftClose size={15} strokeWidth={1.9} aria-hidden="true" />
              ) : (
                <PanelLeftOpen size={15} strokeWidth={1.9} aria-hidden="true" />
              )}
            </button>
          }
          onBrandClick={() => setWorkspaceView("catalog")}
          leftExtra={
            inCourseStage && activeSubject && activeTheme ? (
              <div className={styles.topbarThemeContext}>
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.iconBtnCompact}`}
                  onClick={() => setWorkspaceView("catalog")}
                  title="Revenir à l'accueil"
                  aria-label="Revenir à l'accueil"
                >
                  <ArrowLeft size={13} strokeWidth={2} aria-hidden="true" />
                </button>
                <div className={mStyles.breadcrumbWrap} aria-label="Fil d'Ariane du chapitre">
                  <button
                    type="button"
                    className={mStyles.breadcrumbSubject}
                    onClick={() => {
                      setCatalogSubjectId(activeSubject.id);
                      setCatalogThemeFilterId(null);
                      setWorkspaceView("catalog");
                    }}
                    title={`Voir tous les chapitres de ${activeSubject.name}`}
                  >
                    {activeSubject.name}
                  </button>
                  <span className={mStyles.breadcrumbSep} aria-hidden="true">
                    ›
                  </span>
                  <span
                    className={mStyles.breadcrumbChapter}
                    title={`${activeTheme.title} · ${activeSubject.name} (${activeTheme.native_language.toUpperCase()}) · Capacité ${themeCapacityPct} %`}
                  >
                    {activeTheme.title}
                  </span>
                </div>
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.iconBtnCompact}`}
                  onClick={() => setEditingTheme(activeTheme)}
                  title={`Modifier le chapitre « ${activeTheme.title} »`}
                  aria-label={`Modifier le chapitre ${activeTheme.title}`}
                >
                  <Pencil size={12} strokeWidth={1.9} aria-hidden="true" />
                </button>
              </div>
            ) : undefined
          }
          centerSlot={
            inCourseStage && activeTheme ? (
              <nav className={styles.tripleViewTabs} aria-label="Espaces pédagogiques du chapitre">
                <button
                  type="button"
                  className={`${styles.tabBtn} ${activeModule === "courses" ? styles.tabBtnActive : ""}`}
                  onClick={() => setActiveModule("courses")}
                  title="Lire le cours et le document original"
                >
                  <BookOpen size={13} strokeWidth={1.9} aria-hidden="true" />
                  Le Cours
                  {coursesBusy && (
                    <span className={styles.livePulseDot} aria-label="Opération en cours" />
                  )}
                </button>
                <button
                  type="button"
                  className={`${styles.tabBtn} ${activeModule === "workshops" ? styles.tabBtnActive : ""}`}
                  onClick={() => setActiveModule("workshops")}
                  title="Cartes mémoire, Quiz, Exercices et ateliers"
                >
                  <Layers size={13} strokeWidth={1.9} aria-hidden="true" />
                  S&apos;entraîner
                  {workshopsBusy && (
                    <span className={styles.livePulseDot} aria-label="Génération en cours" />
                  )}
                </button>
                <button
                  type="button"
                  className={`${styles.tabBtn} ${
                    activeModule === "oscours" || activeModule === "chats" ? styles.tabBtnActive : ""
                  }`}
                  onClick={() => {
                    if (activeModule !== "oscours" && activeModule !== "chats") {
                      setActiveModule("oscours");
                    }
                  }}
                  title="Se faire expliquer simplement (Oscours !) ou poser une question à un tuteur"
                >
                  <LifeBuoy size={13} strokeWidth={1.9} aria-hidden="true" />
                  Besoin d&apos;aide
                  {(chatsBusy || oscoursBusy) && (
                    <span className={styles.livePulseDot} aria-label="Génération en cours" />
                  )}
                </button>
                <button
                  type="button"
                  className={`${styles.tabBtn} ${activeModule === "mindmap" ? styles.tabBtnActive : ""}`}
                  onClick={() => setActiveModule("mindmap")}
                  title="Voir la carte mentale visuelle du chapitre"
                >
                  <GitBranch size={13} strokeWidth={1.9} aria-hidden="true" />
                  Carte mentale
                  {mindmapBusy && (
                    <span className={styles.livePulseDot} aria-label="Génération en cours" />
                  )}
                </button>
                <button
                  type="button"
                  className={`${styles.tabBtn} ${
                    activeModule === "mastery" || activeModule === "studio" ? styles.tabBtnActive : ""
                  }`}
                  onClick={() => {
                    if (activeModule !== "mastery" && activeModule !== "studio") {
                      setActiveModule("mastery");
                    }
                  }}
                  title="Suivre sa progression et accéder aux podcasts, diapos et fiches mémo"
                >
                  <Award size={13} strokeWidth={1.9} aria-hidden="true" />
                  Progression &amp; Médias
                  {studioBusy && (
                    <span className={styles.livePulseDot} aria-label="Génération en cours" />
                  )}
                </button>
              </nav>
            ) : undefined
          }
          rightExtra={
            inCourseStage ? (
              <>
                {windowControls && <AiPremiumToggle scope="flashback" compact />}
                {windowControls && <QuickGoogleLinksButton variant="compact" />}
                {windowControls && <OfflineModeToggle variant="compact" />}
                <button
                  type="button"
                  className={`${focusMode ? styles.btnPrimary : styles.btnGhost} ${styles.iconBtnCompact}`}
                  onClick={toggleFocusMode}
                  aria-pressed={focusMode}
                  aria-label="Mode Focus (Alt+F)"
                  title={
                    focusMode
                      ? "Quitter le Mode Focus (Alt+F)"
                      : "Mode Focus (Alt+F) : masquer la barre latérale"
                  }
                >
                  {focusMode ? (
                    <Minimize2 size={14} strokeWidth={1.9} aria-hidden="true" />
                  ) : (
                    <Maximize2 size={14} strokeWidth={1.9} aria-hidden="true" />
                  )}
                </button>
                {windowControls}
              </>
            ) : (
              <>
                {windowControls && <AiPremiumToggle scope="flashback" compact />}
                {windowControls && <QuickGoogleLinksButton variant="compact" />}
                {windowControls && <OfflineModeToggle variant="compact" />}
                {windowControls}
              </>
            )
          }
          courseToolsAvailable={inCourseStage && activeModule === "courses"}
          courseToolsOpen={courseToolsOpen}
          audioRecordingActive={audioRecordingActive}
          onToggleCourseTools={() => setCourseToolsOpen((v) => !v)}
          onOpenInbox={() => setInboxOpen(true)}
          onOpenProfile={() => setProfileOpen(true)}
          onOpenTrash={() => setCreateModal("trash")}
          onSelectTheme={handleSelectTheme}
          onOpenClairBridges={() => setBridgesModal({ open: true, tab: "import" })}
          onCloseStudio={windowControls ? undefined : onClose}
          closeStudioLabel="Fermer le Studio Cours & Révision"
        />

      <div
        className={`${styles.workspaceGrid} ${
          focusMode
            ? styles.workspaceGridFocus
            : sidebarCollapsed
              ? styles.workspaceGridCollapsed
              : ""
        }`}
      >
        {!focusMode && (
          <WorkspaceSidebar
            collapsed={sidebarCollapsed}
            activeTab={sidebarTab}
            subjects={snapshot.subjects}
            themes={snapshot.themes}
            courses={snapshot.courses}
            subjectCourseCounts={subjectCourseCounts}
            totalCoursesCount={snapshot.courses.length}
            totalThemesCount={snapshot.themes.length}
            activeSubjectId={
              workspaceView === "catalog" ? catalogSubjectId : (activeSubject?.id ?? null)
            }
            isAllCoursesActive={workspaceView === "catalog" && catalogSubjectId === null}
            selectedThemeId={
              workspaceView === "catalog" ? catalogThemeFilterId : (activeTheme?.id ?? null)
            }
            activeTheme={activeTheme}
            activeModule={activeModule}
            isCourseViewOpen={workspaceView === "course"}
            magicImportBusy={magicImportBusy}
            quickAutoImportOpen={quickAutoImportOpen}
            onToggleCollapsed={() => setSidebarCollapsed((v) => !v)}
            onChangeTab={setSidebarTab}
            onOpenThemesSidebar={() => {
              setSidebarCollapsed(false);
              setSidebarTab("themes");
            }}
            onOpenQuickImport={() => setQuickAutoImportOpen(true)}
            onOpenCourseBuilder={() =>
              setCourseBuilderState({
                open: true,
                mode: "new_course",
                subjectId:
                  workspaceView === "catalog" ? catalogSubjectId : (activeSubject?.id ?? null),
                themeId: workspaceView === "course" ? (activeTheme?.id ?? null) : catalogThemeFilterId,
              })
            }
            onOpenThemeExplorer={() => setThemeExplorerOpen(true)}
            onSelectAllCourses={() => {
              setCatalogSubjectId(null);
              setCatalogThemeFilterId(null);
              setWorkspaceView("catalog");
            }}
            onSelectSubject={(subjId) => {
              setSelectedSubjectId(subjId);
              setCatalogSubjectId(subjId);
              setCatalogThemeFilterId(null);
              setSelectedThemeId(null);
              setSelectedCourseId(null);
              setWorkspaceView("catalog");
            }}
            onSelectTheme={handleSelectThemeFromSidebar}
            onEditTheme={setEditingTheme}
            onCreateSubject={() => setCreateModal("subject")}
            onCreateTheme={() => {
              if (workspaceView === "catalog" && catalogSubject) {
                setSelectedSubjectId(catalogSubject.id);
              }
              setCreateModal("theme");
            }}
            onRequestDeleteSubject={requestDeleteSubject}
            onSelectModule={(mod) => {
              setActiveModule(mod);
              setWorkspaceView("course");
            }}
          />
        )}

        <main className={styles.mainStage}>
          <StudioNoticeToast
            notice={uiNotice}
            error={uiBannerError}
            onAcknowledgeNotice={() => setUiNotice(null)}
            onAcknowledgeError={() => setUiBannerError(null)}
          />

          {!quickAutoImportOpen &&
            (magicImportState.isPolling ||
              magicImportState.liveStatus?.ingestion_status === "failed") && (
              <div
                className={
                  magicImportState.liveStatus?.ingestion_status === "failed"
                    ? styles.bannerError
                    : styles.bannerNotice
                }
                role="status"
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem" }}>
                  {magicImportState.liveStatus?.ingestion_status === "failed" ? (
                    <Sparkles size={15} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Loader2 size={15} strokeWidth={2.1} className={styles.spinIcon} aria-hidden="true" />
                  )}
                  {magicImportState.liveStatus?.ingestion_status === "failed"
                    ? "Import Magique interrompu (fichier préservé dans le coffre)."
                    : `${magicImportState.liveStatus?.job?.progress_message || "Import Magique en cours..."} (${magicImportState.liveStatus?.job?.progress_pct ?? 15} %)`}
                </span>
                <button
                  type="button"
                  className={styles.btnGhost}
                  style={{ padding: "0.22rem 0.55rem", fontSize: "0.8rem" }}
                  onClick={() => setInboxOpen(true)}
                >
                  Ouvrir l&apos;Inbox ({inboxSummary.activeCount || 1})
                </button>
              </div>
            )}

          {workspaceView === "catalog" ? (
            <SubjectCourseCatalog
              userId={boot.user.id}
              activeSubject={catalogSubject}
              subjects={snapshot.subjects}
              themes={snapshot.themes}
              courses={snapshot.courses}
              selectedThemeFilterId={catalogThemeFilterId}
              onSelectThemeFilter={setCatalogThemeFilterId}
              onSelectSubjectFilter={(sid) => {
                setCatalogSubjectId(sid);
                setCatalogThemeFilterId(null);
              }}
              onOpenCourse={handleOpenCourseFromCatalog}
              onOpenThemeModule={(th, mod) => {
                setSelectedSubjectId(th.subject_id);
                setCatalogSubjectId(th.subject_id);
                setSelectedThemeId(th.id);
                setSelectedCourseId(null);
                setActiveModule(mod);
                setWorkspaceView("course");
              }}
              onSoftDeleteCourse={requestDeleteCourse}
              onOpenQuickImport={() => setQuickAutoImportOpen(true)}
              onOpenCourseBuilder={() =>
                setCourseBuilderState({
                  open: true,
                  mode: "new_course",
                  subjectId: catalogSubject?.id ?? null,
                  themeId: catalogThemeFilterId,
                })
              }
              onCreateTheme={
                catalogSubject
                  ? () => {
                      setSelectedSubjectId(catalogSubject.id);
                      setCreateModal("theme");
                    }
                  : undefined
              }
              onEditTheme={setEditingTheme}
              onOpenThemeExplorer={() => setThemeExplorerOpen(true)}
            />
          ) : !activeSubject ? (
            <section className={styles.emptyStage}>
              <h2 className={styles.themeTitle}>Bienvenue dans ton atelier chromatique</h2>
              <p>
                Importe directement un PDF, une photo, un DOCX/PPTX ou un lien : l&apos;Agent
                Bibliothécaire détecte la matière, crée le thème et met ton cours en forme tout seul.
              </p>
              <div style={{ width: "100%", maxWidth: "780px" }}>
                <ImportAndMemoBar
                  themeId={null}
                  defaultCourseMode="standard"
                  defaultNativeLanguage={userNativeLang}
                  defaultTargetLanguage="en"
                  onCourseReady={handleAutoImportedCourse}
                  onOpenCourseBuilder={() =>
                    setCourseBuilderState({ open: true, mode: "new_course" })
                  }
                  onError={setUiBannerError}
                />
              </div>
              <div className={styles.topbarActions}>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={() => setCourseBuilderState({ open: true, mode: "new_course" })}
                >
                  <Wand2 size={16} strokeWidth={1.85} aria-hidden="true" />
                  Créer un cours de zéro (IA)
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => setCreateModal("subject")}
                >
                  <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
                  Ou créer une matière manuellement
                </button>
              </div>
            </section>
          ) : !activeTheme ? (
            <section className={styles.emptyStage}>
              <h2 className={styles.themeTitle}>{activeSubject.name}</h2>
              <p>
                Importe directement un document pour créer le thème automatiquement, ou crée un
                thème manuellement dans {activeSubject.name}.
              </p>
              <div style={{ width: "100%", maxWidth: "780px" }}>
                <ImportAndMemoBar
                  themeId={null}
                  defaultCourseMode="standard"
                  defaultNativeLanguage={userNativeLang}
                  defaultTargetLanguage="en"
                  onCourseReady={handleAutoImportedCourse}
                  onOpenCourseBuilder={() =>
                    setCourseBuilderState({
                      open: true,
                      mode: "new_course",
                      subjectId: activeSubject.id,
                    })
                  }
                  onError={setUiBannerError}
                />
              </div>
              <div className={styles.topbarActions}>
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={() =>
                    setCourseBuilderState({
                      open: true,
                      mode: "new_course",
                      subjectId: activeSubject.id,
                    })
                  }
                >
                  <Wand2 size={16} strokeWidth={1.85} aria-hidden="true" />
                  Créer un cours de zéro dans {activeSubject.name}
                </button>
                <button
                  type="button"
                  className={styles.btnSecondary}
                  onClick={() => setCreateModal("theme")}
                >
                  <FolderPlus size={16} strokeWidth={1.75} aria-hidden="true" />
                  Ou créer un thème dans {activeSubject.name}
                </button>
              </div>
            </section>
          ) : (
            <>
              {/* Enregistreur audio monté hors key={activeModule} pour ne jamais couper le micro */}
              <div
                className={styles.courseToolsDrawer}
                hidden={activeModule !== "courses" || !courseToolsOpen}
              >
                <AudioRecorderPanel
                  userId={boot.user.id}
                  themeId={activeTheme.id}
                  courseMode={activeTheme.course_mode}
                  nativeLanguage={activeTheme.native_language}
                  targetLanguage={activeTheme.target_language}
                  onLectureFinalized={(newCourseId) => {
                    setSelectedCourseId(newCourseId);
                    void hydrateWorkspace();
                  }}
                  onRecordingStateChange={setAudioRecordingActive}
                  onError={setUiBannerError}
                />
                {activeModule === "courses" && (
                  <>
                    <ImportAndMemoBar
                      themeId={activeTheme.id}
                      defaultCourseMode={activeTheme.course_mode}
                      defaultNativeLanguage={activeTheme.native_language}
                      defaultTargetLanguage={activeTheme.target_language}
                      onCourseReady={(newCourseId) => {
                        setSelectedCourseId(newCourseId);
                        void hydrateWorkspace().then(() => refreshCourseDetail(newCourseId));
                      }}
                      onOpenCourseBuilder={() =>
                        setCourseBuilderState({
                          open: true,
                          mode: "new_course",
                          subjectId: activeSubject.id,
                          themeId: activeTheme.id,
                        })
                      }
                      onError={setUiBannerError}
                    />
                    {activeCourse && getCourseThemeIds(activeCourse).length > 1 && (
                      <div
                        className={styles.themeMetaRow}
                        style={{ flexWrap: "wrap", gap: "0.35rem" }}
                        aria-label="Thèmes liés à ce cours"
                      >
                        <span style={{ fontSize: "0.76rem", color: "var(--ink-secondary)" }}>
                          Thèmes liés ({getCourseThemeIds(activeCourse).length}) :
                        </span>
                        {getCourseThemeIds(activeCourse).map((linkedTid) => {
                          const linkedTheme = snapshot.themes.find((t) => t.id === linkedTid);
                          if (!linkedTheme) {
                            return null;
                          }
                          const isCurrentTheme = linkedTid === activeTheme.id;
                          return (
                            <button
                              key={linkedTid}
                              type="button"
                              className={styles.modeChip}
                              style={{
                                cursor: isCurrentTheme ? "default" : "pointer",
                                opacity: isCurrentTheme ? 1 : 0.85,
                                border: isCurrentTheme
                                  ? "1px solid var(--accent-primary)"
                                  : "1px solid var(--border-subtle)",
                              }}
                              onClick={() => {
                                if (!isCurrentTheme) {
                                  setSelectedSubjectId(linkedTheme.subject_id);
                                  setSelectedThemeId(linkedTheme.id);
                                  setSelectedCourseId(activeCourse.id);
                                }
                              }}
                              title={
                                isCurrentTheme
                                  ? "Thème actuellement ouvert"
                                  : `Basculer vers le thème lié « ${linkedTheme.title} »`
                              }
                            >
                              {linkedTheme.title}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>

              {(activeModule === "oscours" || activeModule === "chats") && (
                <div className={mStyles.subModeBar} role="tablist" aria-label="Mode d'aide">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeModule === "oscours"}
                    className={`${mStyles.subModeBtn} ${
                      activeModule === "oscours" ? mStyles.subModeBtnActive : ""
                    }`}
                    onClick={() => setActiveModule("oscours")}
                  >
                    <LifeBuoy size={15} strokeWidth={2} aria-hidden="true" />
                    <span>Je n&apos;ai rien compris (Oscours !)</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeModule === "chats"}
                    className={`${mStyles.subModeBtn} ${
                      activeModule === "chats" ? mStyles.subModeBtnActive : ""
                    }`}
                    onClick={() => setActiveModule("chats")}
                  >
                    <MessageSquare size={15} strokeWidth={2} aria-hidden="true" />
                    <span>Discuter avec un tuteur</span>
                  </button>
                </div>
              )}

              {(activeModule === "mastery" || activeModule === "studio") && (
                <div className={mStyles.subModeBar} role="tablist" aria-label="Progression et médias">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeModule === "mastery"}
                    className={`${mStyles.subModeBtn} ${
                      activeModule === "mastery" ? mStyles.subModeBtnActive : ""
                    }`}
                    onClick={() => setActiveModule("mastery")}
                  >
                    <Award size={15} strokeWidth={2} aria-hidden="true" />
                    <span>Ma progression</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeModule === "studio"}
                    className={`${mStyles.subModeBtn} ${
                      activeModule === "studio" ? mStyles.subModeBtnActive : ""
                    }`}
                    onClick={() => setActiveModule("studio")}
                  >
                    <Presentation size={15} strokeWidth={2} aria-hidden="true" />
                    <span>Podcast, Diapos &amp; Mémo</span>
                  </button>
                </div>
              )}

              <div key={activeModule} className={styles.moduleStage}>
                {activeModule === "oscours" && (
                  <OscoursPanel
                    themeId={activeTheme.id}
                    themeTitle={activeTheme.title}
                    pendingTrigger={oscoursTrigger}
                    onTriggerConsumed={() => setOscoursTrigger(null)}
                    onLaunchDiscoveryQuiz={(topic) => {
                      setDiscoveryQuizTrigger({ nonce: Date.now(), topic });
                      setActiveModule("workshops");
                    }}
                    onReturnToOrigin={(origin) => {
                      if (origin === "quiz" || origin === "exercise") {
                        setActiveModule("workshops");
                      } else {
                        setActiveModule("courses");
                      }
                    }}
                    onError={setUiBannerError}
                  />
                )}

                {activeModule === "chats" && (
                  <ChatPersonasPanel
                    themeId={activeTheme.id}
                    courseTitlesById={courseTitlesById}
                    onJumpToCourse={(cid, target) => {
                      setSelectedCourseId(cid);
                      setCourseJumpTarget(
                        target ? { courseId: cid, ...target, nonce: Date.now() } : null,
                      );
                      setActiveModule("courses");
                    }}
                    onOpenCourse={() => setActiveModule("courses")}
                    onError={setUiBannerError}
                  />
                )}

                {activeModule === "workshops" && (
                  <WorkshopsPanel
                    themeId={activeTheme.id}
                    themeTitle={activeTheme.title}
                    subjectName={activeSubject?.name}
                    courseMode={activeTheme.course_mode}
                    targetLanguage={activeTheme.target_language}
                    courses={visibleCourses}
                    sttEnabled={sttEnabled}
                    onOpenOscours={({ sourceOrigin, topic, context }) => {
                      setOscoursTrigger({
                        nonce: Date.now(),
                        source_origin: sourceOrigin,
                        target_topic: topic,
                        source_context: context,
                      });
                      setActiveModule("oscours");
                    }}
                    discoveryQuizTrigger={discoveryQuizTrigger}
                    onDiscoveryQuizConsumed={() => setDiscoveryQuizTrigger(null)}
                    onError={setUiBannerError}
                  />
                )}

                {activeModule === "mindmap" && (
                  <MindmapFlowCanvas
                    key={activeTheme.id}
                    themeId={activeTheme.id}
                    themeTitle={activeTheme.title}
                    onError={setUiBannerError}
                  />
                )}

                {activeModule === "studio" && (
                  <StudioRestitutionPanel
                    key={activeTheme.id}
                    themeId={activeTheme.id}
                    onError={setUiBannerError}
                    onOpenPresentation={onOpenPresentation}
                  />
                )}

                {activeModule === "mastery" && (
                  <MasteryDashboardPanel
                    onSelectTheme={(tid) => {
                      const targetTheme = snapshot.themes.find((t) => t.id === tid);
                      if (targetTheme) {
                        setSelectedSubjectId(targetTheme.subject_id);
                      }
                      setSelectedThemeId(tid);
                      setActiveModule("workshops");
                    }}
                    onWorkspaceRestored={() => void hydrateWorkspace()}
                  />
                )}

                {activeModule === "courses" && (
                  <>
                    {visibleCourses.length === 0 ? (
                      <section className={styles.emptyStage}>
                        <h3 className={styles.sectionHeading}>Aucun cours dans ce thème</h3>
                        <p>
                          Ajoute un cours écrit ou importe un PDF / audio pour profiter de la Triple
                          Vue (Original, OCR fidèle et HTML éditorial mis en forme).
                        </p>
                        <button
                          type="button"
                          className={styles.btnPrimary}
                          onClick={() => setCreateModal("course")}
                        >
                          <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
                          Créer le premier cours
                        </button>
                      </section>
                    ) : (
                      <CourseTripleViewer
                        visibleCourses={visibleCourses}
                        activeCourse={activeCourse}
                        subjectLabel={activeSubject.name}
                        themeId={themeId}
                        jumpTarget={courseJumpTarget}
                        regenerating={Boolean(activeCourseRegenJob)}
                        regenerationProgress={
                          activeCourseRegenJob
                            ? {
                                pct: activeCourseRegenJob.progress_pct,
                                message:
                                  activeCourseRegenJob.progress_message ||
                                  "Synthèse complète du cours en cours…",
                              }
                            : null
                        }
                        onBackToCatalog={() => setWorkspaceView("catalog")}
                        onSelectCourse={setSelectedCourseId}
                        onSoftDeleteCourse={requestDeleteCourse}
                        onAutoClassifyCourse={handleAutoClassifyCourse}
                        onRegenerateCourse={handleRegenerateCourseFull}
                        onRenameCourseTitle={handleRenameCourseTitle}
                        onOpenAppendDialog={(course, opts) =>
                          setAppendCourseTarget({
                            course,
                            initialChannel: opts?.channel,
                            initialUrlKind: opts?.urlKind,
                          })
                        }
                        onOpenCourseBuilderAppend={(course) =>
                          setCourseBuilderState({
                            open: true,
                            mode: "append_course",
                            course,
                          })
                        }
                        onCourseRefreshRequested={(cid) => {
                          void hydrateWorkspace().then(() => refreshCourseDetail(cid));
                          setUiNotice(
                            "Ajout envoyé vers l'Inbox : le cours se mettra à jour dès la fin du traitement.",
                          );
                        }}
                        onDeleteDocument={async (cid, docId) => {
                          try {
                            await deleteCourseDocument(cid, docId);
                            await refreshCourseDetail(cid);
                            setUiNotice("Document retiré et cours HTML recompilé.");
                          } catch (err) {
                            setUiBannerError(
                              err instanceof Error ? err.message : "Suppression impossible.",
                            );
                          }
                        }}
                        onReorderDocuments={async (cid, items, regenerate) => {
                          try {
                            await reorderCourseDocuments(cid, items, regenerate);
                            await hydrateWorkspace().then(() => refreshCourseDetail(cid));
                            if (regenerate) {
                              void backgroundJobsStore.syncIngestionJobs();
                              backgroundJobsStore.ensureInboxPolling();
                              setUiNotice(
                                "Ordre et importance enregistrés : régénération du cours HTML et du condensé IA en cours…",
                              );
                            } else {
                              setUiNotice("Ordre et importance des documents enregistrés.");
                            }
                          } catch (err) {
                            setUiBannerError(
                              err instanceof Error
                                ? err.message
                                : "Impossible d'enregistrer l'ordre des documents.",
                            );
                          }
                        }}
                        onChangeMarkdown={(md, reason) => void handleMarkdownChange(md, reason)}
                        onRestoredFromServer={(md, htmlDoc) => {
                          if (activeCourse && engineRef.current) {
                            void engineRef.current.upsertCourse(
                              { ...activeCourse, ocr_markdown: md, styled_html: htmlDoc },
                              "restored_sync",
                            );
                          }
                        }}
                        onDigestUpdated={(cid, digest) => {
                          if (activeCourse && activeCourse.id === cid && engineRef.current) {
                            void engineRef.current.hydrateFromServerBootstrap({
                              subjects: [],
                              themes: [],
                              courses: [{ ...activeCourse, ai_digest: digest }],
                            });
                          }
                        }}
                        onSendCourseToChat={handleSendCourseToClairChat}
                        onOpenOscours={(course) => {
                          setOscoursTrigger({
                            nonce: Date.now(),
                            source_origin: "course",
                            target_topic: course.title,
                            source_context: { course_id: course.id, course_title: course.title },
                          });
                          setActiveModule("oscours");
                        }}
                        onExportCourseToBrain={(course) => {
                          setSelectedCourseId(course.id);
                          setBridgesModal({ open: true, tab: "export" });
                        }}
                        onShareCourseWithFamily={(course) => {
                          setSelectedCourseId(course.id);
                          setBridgesModal({ open: true, tab: "family" });
                        }}
                        onError={(msg) => setUiBannerError(msg)}
                      />
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </main>
      </div>

      {profileOpen && (
        <ProfileDialog
          initialProfile={boot.user.profile}
          onSaved={(updated) => {
            setBoot({ status: "authenticated", user: { ...boot.user, profile: updated } });
            setProfileOpen(false);
          }}
          onClose={() => setProfileOpen(false)}
          onError={setUiBannerError}
        />
      )}

      {(createModal === "subject" || createModal === "theme" || createModal === "course") && (
        <CreateEntityDialog
          kind={createModal}
          defaultCourseMode={
            createModal === "course" && activeTheme ? activeTheme.course_mode : "standard"
          }
          defaultNativeLang={
            createModal === "course" && activeTheme
              ? activeTheme.native_language || userNativeLang
              : userNativeLang
          }
          defaultTargetLang={
            createModal === "course" && activeTheme ? activeTheme.target_language || "en" : "en"
          }
          onSubmitEntity={handleCreateEntity}
          onClose={() => setCreateModal(null)}
        />
      )}

      {createModal === "trash" && (
        <TrashRecoveryDialog
          trashedCourses={snapshot.trashedCourses}
          onRestore={(cid) => void engineRef.current?.restoreCourse(cid)}
          onClose={() => setCreateModal(null)}
        />
      )}

      {themeExplorerOpen && (
        <ThemeExplorerModal
          subjects={snapshot.subjects}
          themes={snapshot.themes}
          courses={snapshot.courses}
          activeThemeId={activeTheme?.id ?? null}
          onSelectThemeAndModule={(subjId, thId, mod) => {
            setSelectedSubjectId(subjId);
            setCatalogSubjectId(subjId);
            setSelectedThemeId(thId);
            setSelectedCourseId(null);
            if (mod === "courses") {
              setCatalogThemeFilterId(thId);
              setWorkspaceView("catalog");
            } else {
              setActiveModule(mod);
              setWorkspaceView("course");
            }
          }}
          onOpenCourse={handleOpenCourseFromCatalog}
          onEditTheme={setEditingTheme}
          onClose={() => setThemeExplorerOpen(false)}
        />
      )}

      {quickAutoImportOpen && (
        <MagicImportDialog
          defaultNativeLanguage={userNativeLang}
          onCourseReady={handleAutoImportedCourse}
          onClose={() => setQuickAutoImportOpen(false)}
          onError={setUiBannerError}
        />
      )}

      {appendCourseTarget && (
        <CourseAppendDialog
          course={appendCourseTarget.course}
          initialChannel={appendCourseTarget.initialChannel}
          initialUrlKind={appendCourseTarget.initialUrlKind}
          onOpenInbox={() => {
            setAppendCourseTarget(null);
            setInboxOpen(true);
          }}
          onCourseUpdated={(cid) => {
            void hydrateWorkspace().then(() => refreshCourseDetail(cid));
            void backgroundJobsStore.syncIngestionJobs();
            backgroundJobsStore.ensureInboxPolling();
            setUiNotice(
              "Document ajouté : régénération du cours HTML illustré et du condensé IA en cours…",
            );
          }}
          onSwitchToAiBuilder={(course) => {
            setCourseBuilderState({
              open: true,
              mode: "append_course",
              course,
            });
          }}
          onClose={() => setAppendCourseTarget(null)}
          onError={setUiBannerError}
        />
      )}

      <ProcessInboxDrawer
        open={inboxOpen}
        onClose={() => setInboxOpen(false)}
        onOpenNewImport={() => setQuickAutoImportOpen(true)}
        onOpenCourse={handleOpenCourseFromInbox}
        onResumeBuilderSession={(sess) => {
          if (sess.mode === "append_course" && sess.course_id) {
            const target = snapshot.courses.find((c) => c.id === sess.course_id);
            if (target) {
              setCourseBuilderState({ open: true, mode: "append_course", course: target });
              return;
            }
          }
          setCourseBuilderState({
            open: true,
            mode: "new_course",
            subjectId: sess.subject_id,
            themeId: sess.theme_id,
          });
        }}
        onError={setUiBannerError}
      />

      {courseBuilderState.open && (
        <CourseBuilderModal
          mode={courseBuilderState.mode}
          subjects={snapshot.subjects}
          themes={snapshot.themes}
          initialSubjectId={
            courseBuilderState.mode === "new_course" ? courseBuilderState.subjectId : null
          }
          initialThemeId={
            courseBuilderState.mode === "new_course" ? courseBuilderState.themeId : null
          }
          targetCourse={
            courseBuilderState.mode === "append_course" ? courseBuilderState.course : null
          }
          defaultNativeLanguage={userNativeLang}
          onCourseUpdated={(cid) => {
            void hydrateWorkspace().then(() => refreshCourseDetail(cid));
          }}
          onOpenCourse={(cid) => {
            void hydrateWorkspace().then(async () => {
              await refreshCourseDetail(cid);
              setSelectedCourseId(cid);
              setActiveModule("courses");
              setWorkspaceView("course");
            });
          }}
          onClose={() => setCourseBuilderState({ open: false })}
          onError={setUiBannerError}
        />
      )}

      {pendingDelete && (
        <ConfirmDeleteDialog
          target={pendingDelete}
          onConfirm={() => void confirmPendingDelete()}
          onCancel={() => setPendingDelete(null)}
        />
      )}

      {editingTheme && (
        <EditThemeDialog
          key={editingTheme.id}
          theme={editingTheme}
          subjects={snapshot.subjects}
          themes={snapshot.themes}
          courseCount={
            snapshot.courses.filter((c) => getCourseThemeIds(c).includes(editingTheme.id)).length
          }
          onSave={handleUpdateTheme}
          onClose={() => setEditingTheme(null)}
        />
      )}
      {bridgesModal.open && (
        <ClairBridgesModal
          initialTab={bridgesModal.tab}
          initialConversationId={conversationId}
          subjects={snapshot.subjects}
          themes={snapshot.themes}
          courses={snapshot.courses}
          activeThemeId={activeTheme?.id ?? null}
          activeCourseId={activeCourse?.id ?? null}
          onClose={() => setBridgesModal((prev) => ({ ...prev, open: false }))}
          onWorkspaceMutated={async (focus) => {
            await hydrateWorkspace();
            if (focus?.themeId) {
              const targetTh = snapshot.themes.find((t) => t.id === focus.themeId);
              if (targetTh) {
                setSelectedSubjectId(targetTh.subject_id);
                setCatalogSubjectId(targetTh.subject_id);
              }
              setSelectedThemeId(focus.themeId);
            }
            if (focus?.courseId) {
              await refreshCourseDetail(focus.courseId);
              setSelectedCourseId(focus.courseId);
              setActiveModule("courses");
              setWorkspaceView("course");
            }
          }}
          onSendCourseToChat={(course) => {
            setBridgesModal((prev) => ({ ...prev, open: false }));
            handleSendCourseToClairChat(course);
          }}
        />
      )}
      </div>
    </div>
  );
}
