"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { BrainNoteDetail, EpistemicStatus } from "./brain-api";
import type { BrainInlineDialogSpec } from "@/components/brain-inline-dialog";
import type { BrainMainMode } from "@/components/brain-sidebar";

export type BrainDynamicView =
  | "knowledge"
  | "table"
  | "gallery"
  | "kanban"
  | "graph"
  | "canvas"
  | "timeline";

/** Résout l'onglet initial URL (`?tab=...`) vers le mode principal et la vue dynamique du Deuxième Cerveau. */
export function resolveBrainInitialState(tab: string | null | undefined): {
  mode: BrainMainMode;
  dynView: BrainDynamicView;
} {
  if (tab === "flux" || tab === "inbox") return { mode: "flux", dynView: "knowledge" };
  if (tab === "review" || tab === "revision") return { mode: "review", dynView: "knowledge" };
  if (
    tab === "knowledge" ||
    tab === "connaissances" ||
    tab === "table" ||
    tab === "gallery" ||
    tab === "kanban" ||
    tab === "graph" ||
    tab === "canvas" ||
    tab === "timeline"
  ) {
    return { mode: "views", dynView: tab === "connaissances" ? "knowledge" : tab };
  }
  return { mode: "workspace", dynView: "knowledge" };
}

/** Centralise l'état d'ouverture des panneaux, tiroirs et modales secondaires de `BrainStudio`. */
export function useBrainModals(initialQuery?: string | null) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [propsOpen, setPropsOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(Boolean(initialQuery));
  const [handwritingOpen, setHandwritingOpen] = useState(false);
  const [audioModalOpen, setAudioModalOpen] = useState(false);
  const [savedVideosModalTarget, setSavedVideosModalTarget] = useState<"note" | "new" | null>(null);
  const [dialogSpec, setDialogSpec] = useState<BrainInlineDialogSpec | null>(null);
  const [synthesisOpen, setSynthesisOpen] = useState(false);
  const [htmlModalScope, setHtmlModalScope] = useState<"note" | "folder" | "all" | null>(null);
  const [analyzeNoteId, setAnalyzeNoteId] = useState<string | null>(null);
  const [briefingDismissed, setBriefingDismissed] = useState(false);

  return {
    sidebarOpen,
    setSidebarOpen,
    connectionsOpen,
    setConnectionsOpen,
    propsOpen,
    setPropsOpen,
    captureOpen,
    setCaptureOpen,
    paletteOpen,
    setPaletteOpen,
    handwritingOpen,
    setHandwritingOpen,
    audioModalOpen,
    setAudioModalOpen,
    savedVideosModalTarget,
    setSavedVideosModalTarget,
    dialogSpec,
    setDialogSpec,
    synthesisOpen,
    setSynthesisOpen,
    htmlModalScope,
    setHtmlModalScope,
    analyzeNoteId,
    setAnalyzeNoteId,
    briefingDismissed,
    setBriefingDismissed,
  };
}

/** Gère le brouillon actif d'une note Brain et son compteur anti-race (`draftStateRef`) pour les sauvegardes async. */
export function useBrainNoteDraft(initialNoteId?: string | null) {
  const [activeNoteId, setActiveNoteId] = useState<string | null>(initialNoteId ?? null);
  const [activeNote, setActiveNote] = useState<BrainNoteDetail | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [draftFolder, setDraftFolder] = useState("");
  const [draftStatus, setDraftStatus] = useState<EpistemicStatus>("seed");
  const [draftTagsText, setDraftTagsText] = useState("");
  const [saving, setSaving] = useState(false);
  const draftStateRef = useRef({ version: 0, noteId: (initialNoteId ?? null) as string | null });

  useEffect(() => {
    draftStateRef.current.noteId = activeNoteId;
  }, [activeNoteId]);

  useEffect(() => {
    draftStateRef.current.version += 1;
  }, [draftTitle, draftBody, draftFolder, draftStatus, draftTagsText]);

  const hydrateNote = useCallback((detail: BrainNoteDetail) => {
    setActiveNote(detail);
    setDraftTitle(detail.title);
    setDraftBody(detail.body);
    setDraftFolder(detail.folder);
    setDraftStatus(detail.status);
    setDraftTagsText(detail.tags.join(", "));
  }, []);

  return {
    activeNoteId,
    setActiveNoteId,
    activeNote,
    setActiveNote,
    draftTitle,
    setDraftTitle,
    draftBody,
    setDraftBody,
    draftFolder,
    setDraftFolder,
    draftStatus,
    setDraftStatus,
    draftTagsText,
    setDraftTagsText,
    saving,
    setSaving,
    draftStateRef,
    hydrateNote,
  };
}
