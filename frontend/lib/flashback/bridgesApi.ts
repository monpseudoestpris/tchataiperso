export interface ClairFamilyMemberDto {
  id: string;
  username: string;
}

export interface ClairConversationPreviewDto {
  id: string;
  title: string;
  theme: string | null;
  updated_at: string;
}

export interface ClairVisualDocPreviewDto {
  id: string;
  title: string;
  page_count: number;
  figure_count: number;
}

export interface ClairBrainNotePreviewDto {
  rel_path: string;
  title: string;
  folder: string;
  updated_at?: string;
}

export interface ClairBridgesCatalogDto {
  family_members: ClairFamilyMemberDto[];
  conversations: ClairConversationPreviewDto[];
  visual_docs: ClairVisualDocPreviewDto[];
  brain_notes: ClairBrainNotePreviewDto[];
  can_import_flash2_host: boolean;
}

export interface BridgeCreatedCourseDto {
  course_id: string;
  theme_id: string;
  title: string;
}

export interface FamilyShareResultDto {
  mode: "copy" | "move";
  recipient_count: number;
  copied_course_ids?: string[];
  copied_theme_ids?: string[];
  moved_to_user_id?: string | null;
}

export interface ExportToBrainResultDto {
  rel_path: string;
  title: string;
}

export interface ExportDeckToClairPresentationsResultDto {
  presentation_id: string;
  title: string;
  slide_count: number;
}

export interface RestoreBackupZipResultDto {
  status: string;
  restored_rows: number;
  restored_raw_files: number;
  restored_derived_files: number;
}

export interface ImportFlash2ResultDto {
  subjects_imported: number;
  themes_imported: number;
  courses_imported: number;
  flashcards_imported: number;
  raw_files_copied: number;
  derived_files_copied: number;
}

async function readBridgeError(resp: Response, fallback: string): Promise<string> {
  try {
    const body = (await resp.json()) as { detail?: string };
    if (typeof body.detail === "string" && body.detail.trim()) {
      return body.detail.trim();
    }
  } catch {
    // Corps non JSON
  }
  return `${fallback} (HTTP ${resp.status}).`;
}

export async function fetchClairBridgesCatalog(): Promise<ClairBridgesCatalogDto> {
  const resp = await fetch("/api/flashback/bridges/clair-catalog");
  if (!resp.ok) {
    throw new Error(await readBridgeError(resp, "Impossible de charger le catalogue monClair"));
  }
  return (await resp.json()) as ClairBridgesCatalogDto;
}

export async function createCourseFromConversation(params: {
  conversation_id: string;
  theme_id?: string | null;
  target_course_id?: string | null;
  subject_name?: string;
  theme_title?: string;
  custom_title?: string;
  only_assistant_messages?: boolean;
}): Promise<BridgeCreatedCourseDto> {
  const resp = await fetch("/api/flashback/bridges/from-conversation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      conversation_id: params.conversation_id,
      theme_id: params.theme_id ?? null,
      target_course_id: params.target_course_id ?? null,
      subject_name: params.subject_name ?? "",
      theme_title: params.theme_title ?? "",
      custom_title: params.custom_title ?? "",
      only_assistant_messages: Boolean(params.only_assistant_messages),
    }),
  });
  if (!resp.ok) {
    throw new Error(await readBridgeError(resp, "Échec de la création depuis la conversation"));
  }
  return (await resp.json()) as BridgeCreatedCourseDto;
}

export async function importCourseFromBrainNote(params: {
  note_rel_path: string;
  theme_id?: string | null;
  target_course_id?: string | null;
  subject_name?: string;
  theme_title?: string;
}): Promise<BridgeCreatedCourseDto> {
  const resp = await fetch("/api/flashback/bridges/from-brain", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      note_rel_path: params.note_rel_path,
      theme_id: params.theme_id ?? null,
      target_course_id: params.target_course_id ?? null,
      subject_name: params.subject_name ?? "",
      theme_title: params.theme_title ?? "",
    }),
  });
  if (!resp.ok) {
    throw new Error(await readBridgeError(resp, "Échec de l'import depuis Second Brain"));
  }
  return (await resp.json()) as BridgeCreatedCourseDto;
}

export async function importCourseFromVisualDocument(params: {
  visual_doc_id: string;
  theme_id?: string | null;
  target_course_id?: string | null;
  subject_name?: string;
  theme_title?: string;
}): Promise<BridgeCreatedCourseDto> {
  const resp = await fetch("/api/flashback/bridges/from-visual-doc", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      visual_doc_id: params.visual_doc_id,
      theme_id: params.theme_id ?? null,
      target_course_id: params.target_course_id ?? null,
      subject_name: params.subject_name ?? "",
      theme_title: params.theme_title ?? "",
    }),
  });
  if (!resp.ok) {
    throw new Error(await readBridgeError(resp, "Échec de l'import du Document Illustré"));
  }
  return (await resp.json()) as BridgeCreatedCourseDto;
}

export async function exportFlashbackToBrain(params: {
  entity_kind: "course" | "memo_sheet";
  entity_id: string;
  folder?: string;
}): Promise<ExportToBrainResultDto> {
  const resp = await fetch("/api/flashback/bridges/to-brain", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      entity_kind: params.entity_kind,
      entity_id: params.entity_id,
      folder: params.folder?.trim() || "cours-flashback",
    }),
  });
  if (!resp.ok) {
    throw new Error(await readBridgeError(resp, "Échec de l'export vers Second Brain"));
  }
  return (await resp.json()) as ExportToBrainResultDto;
}

export async function shareCourseWithFamily(params: {
  courseId: string;
  mode: "copy" | "move";
  recipientUserIds: string[];
  entireFamily?: boolean;
}): Promise<FamilyShareResultDto> {
  const resp = await fetch(
    `/api/flashback/courses/${encodeURIComponent(params.courseId)}/share-family`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: params.mode,
        recipient_user_ids: params.recipientUserIds,
        entire_family: Boolean(params.entireFamily),
      }),
    },
  );
  if (!resp.ok) {
    throw new Error(await readBridgeError(resp, "Échec du partage familial du cours"));
  }
  return (await resp.json()) as FamilyShareResultDto;
}

export async function shareThemeWithFamily(params: {
  themeId: string;
  mode: "copy" | "move";
  recipientUserIds: string[];
  entireFamily?: boolean;
}): Promise<FamilyShareResultDto> {
  const resp = await fetch(
    `/api/flashback/themes/${encodeURIComponent(params.themeId)}/share-family`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: params.mode,
        recipient_user_ids: params.recipientUserIds,
        entire_family: Boolean(params.entireFamily),
      }),
    },
  );
  if (!resp.ok) {
    throw new Error(await readBridgeError(resp, "Échec du partage familial du thème"));
  }
  return (await resp.json()) as FamilyShareResultDto;
}

export async function exportSlideDeckToClairPresentations(
  deckId: string,
): Promise<ExportDeckToClairPresentationsResultDto> {
  const resp = await fetch(
    `/api/flashback/studio/slides/${encodeURIComponent(deckId)}/export-to-clair-presentations`,
    { method: "POST" },
  );
  if (!resp.ok) {
    throw new Error(await readBridgeError(resp, "Échec de l'ouverture dans Studio Présentations"));
  }
  return (await resp.json()) as ExportDeckToClairPresentationsResultDto;
}

export async function restoreFlashbackBackupZip(file: File): Promise<RestoreBackupZipResultDto> {
  const form = new FormData();
  form.append("file", file);
  const resp = await fetch("/api/flashback/backup-zip/restore", {
    method: "POST",
    body: form,
  });
  if (!resp.ok) {
    throw new Error(await readBridgeError(resp, "Échec de la restauration du Backup ZIP"));
  }
  return (await resp.json()) as RestoreBackupZipResultDto;
}

export async function importExternalFlash2HostDirectory(params?: {
  enqueueOcrForRawFiles?: boolean;
}): Promise<ImportFlash2ResultDto> {
  const resp = await fetch("/api/flashback/bridges/import-flash2", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      enqueue_ocr_for_raw_files: Boolean(params?.enqueueOcrForRawFiles),
    }),
  });
  if (!resp.ok) {
    throw new Error(await readBridgeError(resp, "Échec de l'import des données flash2"));
  }
  return (await resp.json()) as ImportFlash2ResultDto;
}
