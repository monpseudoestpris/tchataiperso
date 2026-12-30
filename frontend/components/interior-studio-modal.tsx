"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Download,
  FolderPlus,
  GitBranch,
  HardHat,
  Home,
  ImagePlus,
  Layers,
  Loader2,
  Map as MapIcon,
  Maximize2,
  PenTool,
  Plus,
  ScanSearch,
  Sparkles,
  Star,
  Target,
  Trash2,
  Wand2,
  WifiOff,
  X,
} from "lucide-react";
import {
  INTERIOR_GOAL_OPTIONS,
  INTERIOR_ROOM_TYPE_LABELS,
  attachInteriorMaterial,
  clearInteriorArchitectChat,
  createInteriorMaterial,
  createInteriorProject,
  createInteriorRender,
  createInteriorRoom,
  deleteInteriorMaterial,
  deleteInteriorProject,
  deleteInteriorRender,
  deleteInteriorRoom,
  deleteInteriorRoomAsset,
  detachInteriorMaterial,
  generateInteriorFloorplan,
  getInteriorRoomDetail,
  listInteriorMaterials,
  listInteriorProjects,
  runInteriorArtisanAudit,
  scanInteriorRoomDescription,
  sendInteriorArchitectMessage,
  setInteriorPrimaryAsset,
  updateInteriorRender,
  updateInteriorRoom,
  uploadInteriorRoomAsset,
  type InteriorArtisanAudit,
  type InteriorEditMode,
  type InteriorGoalId,
  type InteriorMaterial,
  type InteriorMaterialCategory,
  type InteriorPaletteEntry,
  type InteriorPlanShape,
  type InteriorProject,
  type InteriorProposal,
  type InteriorRender,
  type InteriorResolution,
  type InteriorRoomDetail,
  type InteriorRoomType,
} from "@/lib/interior-api";
import { readOfflineMode, subscribeOfflineMode } from "@/lib/offline-mode";
import { InteriorArchitectChat } from "./interior-architect-chat";
import { InteriorArtisanModal } from "./interior-artisan-modal";
import { InteriorBeforeAfterSlider } from "./interior-before-after-slider";
import { InteriorColorWheel } from "./interior-color-wheel";
import { InteriorFloorplanDrawer } from "./interior-floorplan-drawer";
import { InteriorMaterialsDrawer } from "./interior-materials-drawer";
import { InteriorRendersGallery } from "./interior-renders-gallery";
import styles from "./interior-studio-modal.module.css";

interface InteriorStudioModalProps {
  open: boolean;
  onClose?: () => void;
  standalone?: boolean;
}

interface DroppedMaterialPin {
  materialId: string;
  xPct: number;
  yPct: number;
  zoneLabel: string;
}

const EXCLUSIVE_SURFACE_CATEGORIES: ReadonlySet<InteriorMaterialCategory> = new Set([
  "flooring",
  "tile",
  "wallpaper",
]);

function describeDropZone(xPct: number, yPct: number): string {
  const horiz = xPct < 33 ? "à gauche" : xPct > 67 ? "à droite" : "au centre";
  const vert = yPct < 28 ? "en haut / plafond" : yPct > 68 ? "en bas / sol" : "au mur / milieu";
  return `${vert}, ${horiz}`;
}

const ROOM_TYPES = Object.keys(INTERIOR_ROOM_TYPE_LABELS) as InteriorRoomType[];

export function InteriorStudioModal({ open, onClose, standalone = false }: InteriorStudioModalProps) {
  const [offline, setOffline] = useState<boolean>(() => readOfflineMode());
  const [projects, setProjects] = useState<InteriorProject[]>([]);
  const [allMaterials, setAllMaterials] = useState<InteriorMaterial[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [roomDetail, setRoomDetail] = useState<InteriorRoomDetail | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Forms création projet / pièce
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjectTitle, setNewProjectTitle] = useState("");
  const [showNewRoom, setShowNewRoom] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");
  const [newRoomType, setNewRoomType] = useState<InteriorRoomType>("living_room");

  // Sélection active pour comparateur & rendu
  const [selectedRenderId, setSelectedRenderId] = useState<string | null>(null);
  const [compareVsParent, setCompareVsParent] = useState<boolean>(false);
  // Source explicite du prochain rendu : "asset:<id>" | "render:<id>" | null (auto = photo principale)
  const [renderSourceKey, setRenderSourceKey] = useState<string | null>(null);
  const [selectedMaterialIds, setSelectedMaterialIds] = useState<Set<string>>(new Set());
  const [droppedPins, setDroppedPins] = useState<DroppedMaterialPin[]>([]);
  const [dragOverViewport, setDragOverViewport] = useState(false);
  const [includeFloorplan, setIncludeFloorplan] = useState<boolean>(true);
  const [quickPrompt, setQuickPrompt] = useState("");
  const [editMode, setEditMode] = useState<InteriorEditMode>("targeted");
  const [resolution, setResolution] = useState<InteriorResolution>("1K");
  const [selectedGoals, setSelectedGoals] = useState<InteriorGoalId[]>(["restyle_surfaces"]);
  const [cameraAngle, setCameraAngle] = useState<string>("same");
  const [customCameraAngle, setCustomCameraAngle] = useState<string>("");
  const [sendingChat, setSendingChat] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [uploadingAsset, setUploadingAsset] = useState(false);
  const [showFloorplanDrawer, setShowFloorplanDrawer] = useState(false);
  const [showDescriptionFullscreen, setShowDescriptionFullscreen] = useState(false);
  const [scanningDesc, setScanningDesc] = useState(false);
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [descSavedHint, setDescSavedHint] = useState(false);
  const [auditingArtisan, setAuditingArtisan] = useState(false);
  const [artisanAudit, setArtisanAudit] = useState<InteriorArtisanAudit | null>(null);
  const [artisanAuditTargetTitle, setArtisanAuditTargetTitle] = useState<string>("");
  const [showArtisanModal, setShowArtisanModal] = useState(false);

  const paletteSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const descSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notesSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return subscribeOfflineMode(() => setOffline(readOfflineMode()));
  }, []);

  useEffect(() => {
    if (!showDescriptionFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setShowDescriptionFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [showDescriptionFullscreen]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const [projList, matList] = await Promise.all([listInteriorProjects(), listInteriorMaterials()]);
        if (cancelled) return;
        setProjects(projList);
        setAllMaterials(matList);
        if (projList.length > 0) {
          setActiveProjectId((prev) => (prev && projList.some((p) => p.id === prev) ? prev : projList[0].id));
          setActiveRoomId((prev) => {
            if (prev && projList.some((p) => p.rooms.some((r) => r.id === prev))) return prev;
            return projList[0].rooms[0]?.id ?? null;
          });
        }
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Impossible de charger vos projets d'aménagement.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !activeRoomId) return;
    const controller = new AbortController();
    let cancelled = false;
    (async () => {
      try {
        const detail = await getInteriorRoomDetail(activeRoomId, controller.signal);
        if (cancelled) return;
        setRoomDetail(detail);
        setSelectedMaterialIds(new Set(detail.materials.map((m) => m.id)));
        setDroppedPins([]);
        const latestRender = detail.renders[0] ?? null;
        setSelectedRenderId(latestRender?.id ?? null);
        setRenderSourceKey(
          latestRender
            ? `render:${latestRender.id}`
            : detail.primary_asset_id
              ? `asset:${detail.primary_asset_id}`
              : null,
        );
        setCompareVsParent(false);
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        setError(err instanceof Error ? err.message : "Erreur de chargement de la pièce.");
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, activeRoomId]);

  const effectiveRoomDetail = activeRoomId && roomDetail?.id === activeRoomId ? roomDetail : null;

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0] || null,
    [projects, activeProjectId],
  );

  const photos = useMemo(
    () => (effectiveRoomDetail?.assets || []).filter((a) => a.kind === "photo"),
    [effectiveRoomDetail],
  );
  const floorplans = useMemo(
    () => (effectiveRoomDetail?.assets || []).filter((a) => a.kind === "floorplan"),
    [effectiveRoomDetail],
  );
  const primaryPhoto = useMemo(() => {
    if (!effectiveRoomDetail) return null;
    return photos.find((p) => p.id === effectiveRoomDetail.primary_asset_id) || photos[0] || null;
  }, [photos, effectiveRoomDetail]);

  const selectedRender: InteriorRender | null = useMemo(() => {
    if (!effectiveRoomDetail || !selectedRenderId) return null;
    return effectiveRoomDetail.renders.find((r) => r.id === selectedRenderId) || null;
  }, [effectiveRoomDetail, selectedRenderId]);

  const resolvedRenderSource = useMemo(() => {
    if (!effectiveRoomDetail) return null;
    if (renderSourceKey?.startsWith("render:")) {
      const rId = renderSourceKey.slice("render:".length);
      const found = effectiveRoomDetail.renders.find((r) => r.id === rId);
      if (found) {
        return {
          key: `render:${found.id}`,
          kind: "render" as const,
          id: found.id,
          label: `Rendu · ${found.title}`,
          url: found.url,
        };
      }
    }
    if (renderSourceKey?.startsWith("asset:")) {
      const aId = renderSourceKey.slice("asset:".length);
      const found = photos.find((a) => a.id === aId);
      if (found) {
        return {
          key: `asset:${found.id}`,
          kind: "asset" as const,
          id: found.id,
          label: `Photo · ${found.label}`,
          url: found.url,
        };
      }
    }
    if (primaryPhoto) {
      return {
        key: `asset:${primaryPhoto.id}`,
        kind: "asset" as const,
        id: primaryPhoto.id,
        label: `Photo · ${primaryPhoto.label}`,
        url: primaryPhoto.url,
      };
    }
    return null;
  }, [effectiveRoomDetail, photos, primaryPhoto, renderSourceKey]);

  const compareBeforeSource = useMemo(() => {
    if (!selectedRender || !effectiveRoomDetail) return null;
    if (compareVsParent && selectedRender.parent_render_id) {
      const parent = effectiveRoomDetail.renders.find((r) => r.id === selectedRender.parent_render_id);
      if (parent) return { url: parent.url, label: `Parent · ${parent.title}` };
    }
    const baseAsset =
      photos.find((a) => a.id === selectedRender.base_asset_id) || primaryPhoto;
    if (baseAsset) return { url: baseAsset.url, label: `Avant · ${baseAsset.label}` };
    return null;
  }, [compareVsParent, photos, primaryPhoto, effectiveRoomDetail, selectedRender]);

  const roomMaterialIds = useMemo(
    () => new Set((effectiveRoomDetail?.materials || []).map((m) => m.id)),
    [effectiveRoomDetail],
  );

  const selectedMaterialsList = useMemo(
    () => allMaterials.filter((m) => selectedMaterialIds.has(m.id)),
    [allMaterials, selectedMaterialIds],
  );

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectTitle.trim()) return;
    setError(null);
    try {
      const proj = await createInteriorProject(newProjectTitle.trim());
      setProjects((prev) => [proj, ...prev]);
      setActiveProjectId(proj.id);
      setActiveRoomId(null);
      setNewProjectTitle("");
      setShowNewProject(false);
      setShowNewRoom(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur de création du projet.");
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    setError(null);
    try {
      await deleteInteriorProject(projectId);
      const remaining = projects.filter((p) => p.id !== projectId);
      setProjects(remaining);
      const nextProj = remaining[0] || null;
      setActiveProjectId(nextProj?.id ?? null);
      setActiveRoomId(nextProj?.rooms[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Suppression impossible.");
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !newRoomName.trim()) return;
    setError(null);
    try {
      const created = await createInteriorRoom(activeProject.id, {
        name: newRoomName.trim(),
        room_type: newRoomType,
      });
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id ? { ...p, rooms: [...p.rooms, created] } : p,
        ),
      );
      setActiveRoomId(created.id);
      setRoomDetail(created);
      setNewRoomName("");
      setShowNewRoom(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Création de pièce impossible.");
    }
  };

  const handleDeleteRoom = async (roomId: string) => {
    setError(null);
    try {
      await deleteInteriorRoom(roomId);
      setProjects((prev) =>
        prev.map((p) => ({ ...p, rooms: p.rooms.filter((r) => r.id !== roomId) })),
      );
      const nextRoom = activeProject?.rooms.find((r) => r.id !== roomId) || null;
      setActiveRoomId(nextRoom?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Suppression de pièce impossible.");
    }
  };

  const handleUploadAsset = async (file: File | null, kind: "photo" | "floorplan", label = "") => {
    if (!file || !roomDetail) return;
    setUploadingAsset(true);
    setError(null);
    try {
      const { asset, primary_asset_id } = await uploadInteriorRoomAsset(roomDetail.id, file, kind, label);
      setRoomDetail((prev) =>
        prev
          ? {
              ...prev,
              primary_asset_id,
              assets: [...prev.assets, asset],
            }
          : prev,
      );
      if (kind === "floorplan") {
        setIncludeFloorplan(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload impossible.");
    } finally {
      setUploadingAsset(false);
    }
  };

  const handlePaletteChange = (nextPalette: InteriorPaletteEntry[]) => {
    if (!roomDetail) return;
    const targetRoomId = roomDetail.id;
    setRoomDetail((prev) => (prev ? { ...prev, color_palette: nextPalette } : prev));
    if (paletteSaveTimerRef.current) clearTimeout(paletteSaveTimerRef.current);
    paletteSaveTimerRef.current = setTimeout(() => {
      void updateInteriorRoom(targetRoomId, { color_palette: nextPalette }).catch((err) => {
        setError(err instanceof Error ? err.message : "Sauvegarde de la palette impossible.");
      });
    }, 350);
  };

  const handleRoomDescriptionChange = (nextDesc: string) => {
    if (!roomDetail) return;
    const targetRoomId = roomDetail.id;
    setDescSavedHint(false);
    setRoomDetail((prev) => (prev ? { ...prev, room_description: nextDesc } : prev));
    if (descSaveTimerRef.current) clearTimeout(descSaveTimerRef.current);
    descSaveTimerRef.current = setTimeout(() => {
      void updateInteriorRoom(targetRoomId, { room_description: nextDesc })
        .then(() => setDescSavedHint(true))
        .catch((err) => {
          setError(err instanceof Error ? err.message : "Sauvegarde de la description impossible.");
        });
    }, 450);
  };

  const handleRoomNotesChange = (nextNotes: string) => {
    if (!roomDetail) return;
    const targetRoomId = roomDetail.id;
    setRoomDetail((prev) => (prev ? { ...prev, notes: nextNotes } : prev));
    if (notesSaveTimerRef.current) clearTimeout(notesSaveTimerRef.current);
    notesSaveTimerRef.current = setTimeout(() => {
      void updateInteriorRoom(targetRoomId, { notes: nextNotes }).catch((err) => {
        setError(err instanceof Error ? err.message : "Sauvegarde des contraintes impossible.");
      });
    }, 450);
  };

  const toggleGoal = (goalId: InteriorGoalId) => {
    setSelectedGoals((prev) => {
      const exists = prev.includes(goalId);
      const next = exists ? prev.filter((g) => g !== goalId) : [...prev, goalId];
      if (!exists && goalId === "full_renovation") {
        setEditMode("full");
      } else if (exists && goalId === "full_renovation") {
        setEditMode("targeted");
      }
      return next;
    });
  };

  const handleScanDescription = async () => {
    if (!roomDetail || scanningDesc || offline) return;
    setScanningDesc(true);
    setError(null);
    setDescSavedHint(false);
    try {
      const { room_description } = await scanInteriorRoomDescription(roomDetail.id);
      setRoomDetail((prev) => (prev ? { ...prev, room_description } : prev));
      setDescSavedHint(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Scan architectural impossible.");
    } finally {
      setScanningDesc(false);
    }
  };

  const handleGenerateFloorplan = async (openDrawerAfter = true): Promise<InteriorPlanShape[]> => {
    if (!roomDetail || generatingPlan || offline) return [];
    setGeneratingPlan(true);
    setError(null);
    try {
      const { shapes } = await generateInteriorFloorplan(roomDetail.id);
      setRoomDetail((prev) => (prev ? { ...prev, floorplan_shapes: shapes } : prev));
      if (openDrawerAfter) {
        setShowFloorplanDrawer(true);
      }
      return shapes;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Génération du plan 2D impossible.");
      return [];
    } finally {
      setGeneratingPlan(false);
    }
  };

  const handleSaveFloorplanAndShapes = async (
    file: File,
    label: string,
    shapes: InteriorPlanShape[],
  ) => {
    if (!roomDetail) return;
    await updateInteriorRoom(roomDetail.id, { floorplan_shapes: shapes });
    setRoomDetail((prev) => (prev ? { ...prev, floorplan_shapes: shapes } : prev));
    await handleUploadAsset(file, "floorplan", label);
  };

  const handleRunArtisanAudit = async () => {
    if (!roomDetail || auditingArtisan || offline) return;
    if (!selectedRender && !primaryPhoto) return;
    setAuditingArtisan(true);
    setError(null);
    try {
      const { audit } = await runInteriorArtisanAudit(roomDetail.id, {
        render_id: selectedRender?.id ?? null,
        base_asset_id: primaryPhoto?.id ?? null,
      });
      setArtisanAudit(audit);
      setArtisanAuditTargetTitle(selectedRender ? selectedRender.title : primaryPhoto?.label || roomDetail.name);
      setShowArtisanModal(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Avis Artisan impossible.");
    } finally {
      setAuditingArtisan(false);
    }
  };

  const handleSavePaintFromWheel = async (hex: string, label: string) => {
    setError(null);
    try {
      const created = await createInteriorMaterial({
        name: label,
        category: "paint",
        color_hex: hex,
      });
      setAllMaterials((prev) => [created, ...prev]);
      if (roomDetail) {
        await attachInteriorMaterial(roomDetail.id, created.id);
        setRoomDetail((prev) =>
          prev ? { ...prev, materials: [...prev.materials, created] } : prev,
        );
        setSelectedMaterialIds((prev) => new Set(prev).add(created.id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'ajouter la peinture.");
    }
  };

  const handleSendArchitect = async (text: string) => {
    if (!roomDetail) return;
    setSendingChat(true);
    setError(null);
    try {
      const res = await sendInteriorArchitectMessage(roomDetail.id, {
        message: text,
        selected_material_ids: Array.from(selectedMaterialIds),
        include_floorplan: includeFloorplan,
        base_asset_id: primaryPhoto?.id ?? null,
        color_palette: roomDetail.color_palette,
        goals: selectedGoals,
      });
      setRoomDetail((prev) =>
        prev
          ? { ...prev, messages: [...prev.messages, res.user_message, res.assistant_message] }
          : prev,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur Architecte IA.");
    } finally {
      setSendingChat(false);
    }
  };

  const handleRunRender = async (opts: {
    title?: string;
    prompt: string;
    edit_mode: InteriorEditMode;
    resolution: InteriorResolution;
    material_ids?: string[];
    palette_hex?: string[];
  }) => {
    if (!roomDetail || rendering || !resolvedRenderSource) return;
    setRendering(true);
    setError(null);
    try {
      const effectiveAngle =
        cameraAngle === "custom" ? customCameraAngle.trim() || null : cameraAngle !== "same" ? cameraAngle : null;
      const created = await createInteriorRender(roomDetail.id, {
        title: opts.title,
        prompt: opts.prompt,
        base_asset_id: resolvedRenderSource.kind === "asset" ? resolvedRenderSource.id : null,
        parent_render_id: resolvedRenderSource.kind === "render" ? resolvedRenderSource.id : null,
        edit_mode: opts.edit_mode,
        resolution: opts.resolution,
        material_ids: opts.material_ids ?? Array.from(selectedMaterialIds),
        include_floorplan: includeFloorplan && floorplans.length > 0,
        palette_hex: opts.palette_hex,
        camera_angle: effectiveAngle,
        goals: selectedGoals,
      });
      setRoomDetail((prev) =>
        prev ? { ...prev, renders: [created, ...prev.renders] } : prev,
      );
      setSelectedRenderId(created.id);
      // Enchaîne automatiquement la base du prochain rendu sur cette nouvelle modif
      setRenderSourceKey(`render:${created.id}`);
      setDroppedPins([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de génération du rendu.");
    } finally {
      setRendering(false);
    }
  };

  const handleRenderProposal = async (prop: InteriorProposal, chosenRes: InteriorResolution) => {
    await handleRunRender({
      title: prop.title,
      prompt: prop.prompt,
      edit_mode: prop.edit_mode,
      resolution: chosenRes,
      material_ids: prop.material_ids.length > 0 ? prop.material_ids : Array.from(selectedMaterialIds),
      palette_hex: prop.palette_hex,
    });
  };

  const handleToggleFavorite = async (render: InteriorRender) => {
    setError(null);
    try {
      const updated = await updateInteriorRender(render.id, { is_favorite: !render.is_favorite });
      setRoomDetail((prev) =>
        prev
          ? {
              ...prev,
              renders: prev.renders.map((r) => (r.id === updated.id ? updated : r)),
            }
          : prev,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible de mettre à jour le favori.");
    }
  };

  const handleDeleteRender = async (render: InteriorRender) => {
    setError(null);
    try {
      await deleteInteriorRender(render.id);
      setRoomDetail((prev) => {
        if (!prev) return prev;
        const remaining = prev.renders.filter((r) => r.id !== render.id);
        if (selectedRenderId === render.id) {
          setSelectedRenderId(remaining[0]?.id ?? null);
        }
        return { ...prev, renders: remaining };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Suppression du rendu impossible.");
    }
  };

  const handleDropMaterialOnPhoto = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOverViewport(false);
    const matId = e.dataTransfer.getData("application/x-clair-interior-material");
    if (!matId || !roomDetail) return;
    const mat = allMaterials.find((m) => m.id === matId);
    if (!mat) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const xPct = Math.max(6, Math.min(94, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
    const yPct = Math.max(8, Math.min(92, Math.round(((e.clientY - rect.top) / rect.height) * 100)));
    const zoneLabel = describeDropZone(xPct, yPct);

    const isFloorDrop = yPct > 65 && (mat.category === "flooring" || mat.category === "tile");
    const sameSurfaceIds = EXCLUSIVE_SURFACE_CATEGORIES.has(mat.category)
      ? new Set(
          allMaterials
            .filter((m) => {
              if (m.id === mat.id) return false;
              if (isFloorDrop && (m.category === "flooring" || m.category === "tile")) return true;
              return m.category === mat.category;
            })
            .map((m) => m.id),
        )
      : new Set<string>();

    setSelectedMaterialIds((prev) => {
      const next = new Set(prev);
      for (const oldId of sameSurfaceIds) {
        next.delete(oldId);
      }
      next.add(mat.id);
      return next;
    });
    if (!roomMaterialIds.has(mat.id)) {
      void attachInteriorMaterial(roomDetail.id, mat.id).then((attached) => {
        setRoomDetail((prev) =>
          prev && !prev.materials.some((m) => m.id === attached.id)
            ? { ...prev, materials: [...prev.materials, attached] }
            : prev,
        );
      });
    }
    setDroppedPins((prev) => [
      ...prev.filter((p) => p.materialId !== mat.id && !sameSurfaceIds.has(p.materialId)),
      { materialId: mat.id, xPct, yPct, zoneLabel },
    ]);

    const snippet = `Remplace intégralement par « ${mat.name} » (${zoneLabel})`;
    setQuickPrompt((prev) => {
      const trimmed = prev.trim();
      if (!trimmed || sameSurfaceIds.size > 0) return snippet;
      if (trimmed.includes(mat.name)) return trimmed;
      return `${trimmed} ; ${snippet}`;
    });
  };

  if (!open) return null;

  const content = (
    <div className={`${styles.shell} ${standalone ? styles.shellStandalone : ""}`}>
      <header className={styles.topBar}>
        <div className={styles.topBarLeft}>
          <Home size={18} />
          <h1 className={styles.topTitle}>Studio Aménagement d&apos;Intérieur</h1>
          {offline && (
            <span className={styles.offlineBadge}>
              <WifiOff size={12} /> Hors-ligne (consultation &amp; organisation)
            </span>
          )}
        </div>
        <div className={styles.topBarRight}>
          {!standalone && onClose && (
            <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Fermer">
              <X size={18} />
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className={styles.errorBanner} role="alert">
          <span>{error}</span>
          <button type="button" className={styles.iconTinyBtn} onClick={() => setError(null)} aria-label="Fermer l'alerte">
            <X size={14} />
          </button>
        </div>
      )}

      <div className={styles.workspaceGrid}>
        {/* COLONNE GAUCHE : Projets/Pièces, Photos & Plan, Roue Chromatique, Matériauthèque */}
        <aside className={styles.leftRail}>
          <div className={styles.railBlock}>
            <div className={styles.sectionHeaderRow}>
              <span className={styles.sectionLabel}>Projets &amp; Pièces</span>
              <button
                type="button"
                className={styles.miniActionBtn}
                onClick={() => setShowNewProject((v) => !v)}
              >
                <FolderPlus size={12} /> Projet
              </button>
            </div>

            {showNewProject && (
              <form className={styles.inlineForm} onSubmit={handleCreateProject}>
                <input
                  type="text"
                  className={styles.textInput}
                  placeholder="Nom du projet (ex. Appartement)"
                  value={newProjectTitle}
                  onChange={(e) => setNewProjectTitle(e.target.value)}
                  maxLength={160}
                />
                <button type="submit" className={styles.primarySmallBtn}>
                  Créer
                </button>
              </form>
            )}

            {loading ? (
              <div className={styles.emptyHint}>Chargement...</div>
            ) : projects.length === 0 ? (
              <div className={styles.emptyHint}>
                Crée ton premier projet (ex. « Maison ») puis ajoute une pièce et ses photos.
              </div>
            ) : (
              <div className={styles.projectRow}>
                <select
                  className={styles.selectInput}
                  value={activeProject?.id || ""}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setActiveProjectId(nextId);
                    const p = projects.find((item) => item.id === nextId);
                    setActiveRoomId(p?.rooms[0]?.id ?? null);
                  }}
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
                {activeProject && (
                  <button
                    type="button"
                    className={styles.iconTinyBtn}
                    onClick={() => void handleDeleteProject(activeProject.id)}
                    title="Supprimer ce projet"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            )}

            {activeProject && (
              <div className={styles.roomsList}>
                {activeProject.rooms.map((room) => (
                  <div
                    key={room.id}
                    className={`${styles.roomPill} ${room.id === activeRoomId ? styles.roomPillActive : ""}`}
                  >
                    <button
                      type="button"
                      className={styles.roomPillBtn}
                      onClick={() => setActiveRoomId(room.id)}
                    >
                      <span className={styles.roomPillName}>{room.name}</span>
                      <span className={styles.roomPillMeta}>
                        {INTERIOR_ROOM_TYPE_LABELS[room.room_type]}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={styles.iconTinyBtn}
                      onClick={() => void handleDeleteRoom(room.id)}
                      title="Supprimer cette pièce"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className={styles.addRoomBtn}
                  onClick={() => setShowNewRoom((v) => !v)}
                >
                  <Plus size={12} /> Nouvelle pièce
                </button>
                {showNewRoom && (
                  <form className={styles.inlineForm} onSubmit={handleCreateRoom}>
                    <input
                      type="text"
                      className={styles.textInput}
                      placeholder="Nom (ex. Salon, Cuisine...)"
                      value={newRoomName}
                      onChange={(e) => setNewRoomName(e.target.value)}
                      maxLength={160}
                    />
                    <select
                      className={styles.selectInput}
                      value={newRoomType}
                      onChange={(e) => setNewRoomType(e.target.value as InteriorRoomType)}
                    >
                      {ROOM_TYPES.map((rt) => (
                        <option key={rt} value={rt}>
                          {INTERIOR_ROOM_TYPE_LABELS[rt]}
                        </option>
                      ))}
                    </select>
                    <button type="submit" className={styles.primarySmallBtn}>
                      Ajouter la pièce
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>

          {roomDetail && (
            <>
              {/* Photos & Plan 2D */}
              <div className={styles.railBlock}>
                <div className={styles.sectionHeaderRow}>
                  <span className={styles.sectionLabel}>Photos &amp; Plan ({roomDetail.assets.length})</span>
                  <div className={styles.uploadBtnRow}>
                    <label className={styles.miniActionBtn}>
                      <ImagePlus size={12} /> Photo
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        hidden
                        disabled={uploadingAsset}
                        onChange={(e) => {
                          void handleUploadAsset(e.target.files?.[0] || null, "photo");
                          e.target.value = "";
                        }}
                      />
                    </label>
                    <label className={styles.miniActionBtn}>
                      <MapIcon size={12} /> Plan
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        hidden
                        disabled={uploadingAsset}
                        onChange={(e) => {
                          void handleUploadAsset(e.target.files?.[0] || null, "floorplan");
                          e.target.value = "";
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className={styles.miniActionBtn}
                      onClick={() => setShowFloorplanDrawer(true)}
                      title="Dessiner le plan 2D de la pièce"
                    >
                      <PenTool size={12} /> Dessiner
                    </button>
                  </div>
                </div>

                {roomDetail.assets.length === 0 ? (
                  <div className={styles.emptyHint}>
                    Importe au moins une photo de la pièce (et un plan 2D optionnel).
                  </div>
                ) : (
                  <div className={styles.assetsGrid}>
                    {roomDetail.assets.map((asset) => {
                      const isPrimary = asset.id === primaryPhoto?.id;
                      return (
                        <div
                          key={asset.id}
                          className={`${styles.assetCard} ${isPrimary ? styles.assetCardPrimary : ""}`}
                        >
                          <button
                            type="button"
                            className={styles.assetThumbBtn}
                            onClick={() => {
                              if (asset.kind === "photo") {
                                setRenderSourceKey(`asset:${asset.id}`);
                                void setInteriorPrimaryAsset(roomDetail.id, asset.id).then(({ primary_asset_id }) => {
                                  setRoomDetail((prev) => (prev ? { ...prev, primary_asset_id } : prev));
                                });
                              }
                            }}
                            title={asset.kind === "photo" ? "Définir comme vue principale" : asset.label}
                          >
                            <img src={asset.url} alt={asset.label} className={styles.assetThumbImg} />
                            <span className={styles.assetKindBadge}>
                              {asset.kind === "floorplan" ? "Plan" : isPrimary ? "Principale" : "Angle"}
                            </span>
                          </button>
                          <button
                            type="button"
                            className={styles.assetDelBtn}
                            onClick={() => {
                              void deleteInteriorRoomAsset(roomDetail.id, asset.id).then(({ primary_asset_id }) => {
                                setRoomDetail((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        primary_asset_id,
                                        assets: prev.assets.filter((a) => a.id !== asset.id),
                                      }
                                    : prev,
                                );
                              });
                            }}
                            aria-label="Supprimer l'image"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {floorplans.length > 0 && (
                  <label className={styles.checkboxLine}>
                    <input
                      type="checkbox"
                      checked={includeFloorplan}
                      onChange={(e) => setIncludeFloorplan(e.target.checked)}
                    />
                    <span>Inclure le plan 2D dans l&apos;analyse et les rendus</span>
                  </label>
                )}
              </div>

              {/* Scan Photos -> Description éditable -> Plan 2D IA */}
              <div className={styles.railBlock}>
                <div className={styles.sectionHeaderRow}>
                  <span className={styles.sectionLabel}>
                    <ScanSearch size={13} /> Description &amp; Plan IA
                  </span>
                  <div className={styles.uploadBtnRow}>
                    {descSavedHint && <span className={styles.savedMiniTag}>Enregistré</span>}
                    <button
                      type="button"
                      className={styles.miniActionBtn}
                      onClick={() => setShowDescriptionFullscreen(true)}
                      title="Lire et éditer la description en plein écran"
                    >
                      <Maximize2 size={11} /> Plein écran
                    </button>
                  </div>
                </div>
                <div className={styles.scanActionsRow}>
                  <button
                    type="button"
                    className={styles.miniActionBtn}
                    disabled={offline || scanningDesc || photos.length === 0}
                    onClick={() => void handleScanDescription()}
                    title="Analyser toutes les photos pour déduire la description mur par mur"
                  >
                    {scanningDesc ? <Loader2 size={12} className={styles.spin} /> : <ScanSearch size={12} />}
                    {scanningDesc ? "Scan..." : "1. Scanner photos"}
                  </button>
                  <button
                    type="button"
                    className={styles.miniActionBtn}
                    disabled={offline || generatingPlan || (!roomDetail.room_description.trim() && photos.length === 0)}
                    onClick={() => void handleGenerateFloorplan(true)}
                    title="Déduire le plan 2D modifiable depuis la description et les photos"
                  >
                    {generatingPlan ? <Loader2 size={12} className={styles.spin} /> : <Sparkles size={12} />}
                    {generatingPlan ? "Plan..." : "2. Plan 2D IA"}
                  </button>
                </div>
                <textarea
                  className={styles.descTextarea}
                  rows={5}
                  placeholder="Clique sur « 1. Scanner photos » pour générer la description précise mur par mur (gauche/droite/fond/dimensions), puis ajuste-la librement..."
                  value={roomDetail.room_description || ""}
                  onChange={(e) => handleRoomDescriptionChange(e.target.value)}
                />
              </div>

              {/* Objectifs sur cette pièce & éléments à conserver */}
              <div className={styles.railBlock}>
                <div className={styles.sectionHeaderRow}>
                  <span className={styles.sectionLabel}>
                    <Target size={13} /> Objectifs sur la pièce
                  </span>
                </div>
                <div className={styles.harmonyRow}>
                  {INTERIOR_GOAL_OPTIONS.map((goal) => {
                    const active = selectedGoals.includes(goal.id);
                    return (
                      <button
                        key={goal.id}
                        type="button"
                        className={`${styles.chipBtn} ${active ? styles.chipBtnActive : ""}`}
                        onClick={() => toggleGoal(goal.id)}
                        title={goal.hint}
                      >
                        {goal.label}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  className={styles.textInput}
                  placeholder="À ne pas toucher / contraintes (ex. garder le parquet, budget maîtrisé...)"
                  value={roomDetail.notes || ""}
                  onChange={(e) => handleRoomNotesChange(e.target.value)}
                  maxLength={500}
                />
              </div>

              {/* Roue Chromatique & Noirs/Blancs */}
              <div className={styles.railBlock}>
                <InteriorColorWheel
                  palette={roomDetail.color_palette}
                  onChange={handlePaletteChange}
                  onSavePaintToMaterials={(hex, label) => void handleSavePaintFromWheel(hex, label)}
                />
              </div>

              {/* Matériauthèque */}
              <div className={styles.railBlock}>
                <InteriorMaterialsDrawer
                  allMaterials={allMaterials}
                  roomMaterialIds={roomMaterialIds}
                  selectedForRenderIds={selectedMaterialIds}
                  onToggleSelectForRender={(matId) => {
                    setSelectedMaterialIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(matId)) next.delete(matId);
                      else next.add(matId);
                      return next;
                    });
                  }}
                  onAttachToRoom={async (matId) => {
                    const attached = await attachInteriorMaterial(roomDetail.id, matId);
                    setRoomDetail((prev) =>
                      prev && !prev.materials.some((m) => m.id === attached.id)
                        ? { ...prev, materials: [...prev.materials, attached] }
                        : prev,
                    );
                    setSelectedMaterialIds((prev) => new Set(prev).add(matId));
                  }}
                  onDetachFromRoom={async (matId) => {
                    await detachInteriorMaterial(roomDetail.id, matId);
                    setRoomDetail((prev) =>
                      prev ? { ...prev, materials: prev.materials.filter((m) => m.id !== matId) } : prev,
                    );
                    setSelectedMaterialIds((prev) => {
                      const next = new Set(prev);
                      next.delete(matId);
                      return next;
                    });
                  }}
                  onCreateMaterial={async (payload: {
                    name: string;
                    category: InteriorMaterialCategory;
                    color_hex?: string;
                    dimensions?: string;
                    notes?: string;
                    file?: File | null;
                  }) => {
                    const created = await createInteriorMaterial(payload);
                    setAllMaterials((prev) => [created, ...prev]);
                    await attachInteriorMaterial(roomDetail.id, created.id);
                    setRoomDetail((prev) =>
                      prev ? { ...prev, materials: [...prev.materials, created] } : prev,
                    );
                    setSelectedMaterialIds((prev) => new Set(prev).add(created.id));
                  }}
                  onDeleteMaterial={async (matId) => {
                    await deleteInteriorMaterial(matId);
                    setAllMaterials((prev) => prev.filter((m) => m.id !== matId));
                    setRoomDetail((prev) =>
                      prev ? { ...prev, materials: prev.materials.filter((m) => m.id !== matId) } : prev,
                    );
                    setSelectedMaterialIds((prev) => {
                      const next = new Set(prev);
                      next.delete(matId);
                      return next;
                    });
                  }}
                />
              </div>
            </>
          )}
        </aside>

        {/* SCÈNE CENTRALE : Comparateur Avant/Après + Barre de rendu rapide + Galerie */}
        <main className={styles.centerStage}>
          {!roomDetail ? (
            <div className={styles.stageEmpty}>
              <Layers size={34} />
              <h2>Sélectionne ou crée une pièce</h2>
              <p>
                Importe les photos de ta pièce, un plan optionnel, choisis ta palette de couleurs ou tes meubles/carrelages, puis visualise tes aménagements Avant / Après.
              </p>
            </div>
          ) : (
            <>
              <div className={styles.stageHeader}>
                <div className={styles.stageRoomInfo}>
                  <strong>{roomDetail.name}</strong>
                  <span className={styles.stageSubtle}>
                    {INTERIOR_ROOM_TYPE_LABELS[roomDetail.room_type]} · {selectedMaterialIds.size} matériau(x) actif(s)
                  </span>
                </div>

                <div className={styles.stageActions}>
                  {(selectedRender || primaryPhoto) && (
                    <button
                      type="button"
                      className={`${styles.chipBtn} ${styles.chipBtnActive}`}
                      disabled={offline || auditingArtisan}
                      onClick={() => void handleRunArtisanAudit()}
                      title="Demander à l'agent Artisan un diagnostic de faisabilité technique, difficultés et solutions"
                    >
                      {auditingArtisan ? <Loader2 size={12} className={styles.spin} /> : <HardHat size={12} />}
                      {auditingArtisan ? "Audit Artisan..." : "Avis Artisan"}
                    </button>
                  )}
                  {selectedRender && (
                    <>
                      {selectedRender.parent_render_id && (
                        <button
                          type="button"
                          className={`${styles.chipBtn} ${compareVsParent ? styles.chipBtnActive : ""}`}
                          onClick={() => setCompareVsParent((v) => !v)}
                        >
                          {compareVsParent ? "Vs Parent" : "Vs Origine"}
                        </button>
                      )}
                      <button
                        type="button"
                        className={`${styles.chipBtn} ${selectedRender.is_favorite ? styles.starActive : ""}`}
                        onClick={() => void handleToggleFavorite(selectedRender)}
                      >
                        <Star size={12} fill={selectedRender.is_favorite ? "currentColor" : "none"} /> Favori
                      </button>
                      <button
                        type="button"
                        className={`${styles.chipBtn} ${
                          resolvedRenderSource?.key === `render:${selectedRender.id}` ? styles.chipBtnActive : ""
                        }`}
                        onClick={() => setRenderSourceKey(`render:${selectedRender.id}`)}
                        title="Définir ce rendu comme photo de départ du prochain rendu"
                      >
                        <GitBranch size={12} />{" "}
                        {resolvedRenderSource?.key === `render:${selectedRender.id}`
                          ? "Base active ✓"
                          : "Partir de ce rendu"}
                      </button>
                      <a
                        href={selectedRender.url}
                        download={`${selectedRender.title || "rendu-interieur"}.png`}
                        className={styles.chipBtn}
                      >
                        <Download size={12} /> Télécharger
                      </a>
                      <button
                        type="button"
                        className={styles.iconTinyBtn}
                        onClick={() => void handleDeleteRender(selectedRender)}
                        title="Supprimer ce rendu"
                      >
                        <Trash2 size={13} />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div
                className={`${styles.viewportBox} ${dragOverViewport ? styles.viewportDropActive : ""}`}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes("application/x-clair-interior-material")) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                    setDragOverViewport(true);
                  }
                }}
                onDragLeave={() => setDragOverViewport(false)}
                onDrop={handleDropMaterialOnPhoto}
              >
                {selectedRender && compareBeforeSource ? (
                  <InteriorBeforeAfterSlider
                    beforeUrl={compareBeforeSource.url}
                    afterUrl={selectedRender.url}
                    beforeLabel={compareBeforeSource.label}
                    afterLabel={`Après · ${selectedRender.title} (${selectedRender.resolution})`}
                  />
                ) : primaryPhoto ? (
                  <div className={styles.singlePhotoStage}>
                    <img src={primaryPhoto.url} alt={primaryPhoto.label} className={styles.sliderImg} />
                    <span className={`${styles.sliderBadge} ${styles.sliderBadgeLeft}`}>
                      Photo d&apos;origine · {primaryPhoto.label}
                    </span>
                  </div>
                ) : (
                  <div className={styles.stageEmpty}>
                    <ImagePlus size={30} />
                    <p>Importe une photo de « {roomDetail.name} » dans la colonne de gauche pour commencer.</p>
                  </div>
                )}

                {dragOverViewport && (
                  <div className={styles.viewportDropHint}>
                    Relâche ici pour appliquer cet élément sur cette zone de la photo
                  </div>
                )}

                {droppedPins.map((pin) => {
                  const mat = allMaterials.find((m) => m.id === pin.materialId);
                  if (!mat) return null;
                  return (
                    <div
                      key={pin.materialId}
                      className={styles.droppedPin}
                      style={{ left: `${pin.xPct}%`, top: `${pin.yPct}%` }}
                      title={`${mat.name} (${pin.zoneLabel})`}
                    >
                      {mat.url ? (
                        <img src={mat.url} alt={mat.name} className={styles.droppedPinThumb} />
                      ) : (
                        <span
                          className={styles.droppedPinColor}
                          style={{ backgroundColor: mat.color_hex || "#888" }}
                        />
                      )}
                      <span className={styles.droppedPinLabel}>{mat.name}</span>
                      <button
                        type="button"
                        className={styles.droppedPinRemove}
                        onClick={() => setDroppedPins((prev) => prev.filter((p) => p.materialId !== pin.materialId))}
                        aria-label={`Retirer le repère ${mat.name}`}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  );
                })}
              </div>

              {selectedMaterialsList.length > 0 && (
                <div className={styles.activeMaterialsStrip}>
                  <span className={styles.activeMaterialsLabel}>Envoyés au rendu :</span>
                  {selectedMaterialsList.map((mat) => (
                    <span key={mat.id} className={styles.activeMaterialChip}>
                      {mat.url ? (
                        <img src={mat.url} alt={mat.name} className={styles.activeMaterialChipThumb} />
                      ) : (
                        <span
                          className={styles.activeMaterialChipDot}
                          style={{ backgroundColor: mat.color_hex || "#888" }}
                        />
                      )}
                      <span>{mat.name}</span>
                      <button
                        type="button"
                        className={styles.iconTinyBtn}
                        onClick={() => {
                          setSelectedMaterialIds((prev) => {
                            const next = new Set(prev);
                            next.delete(mat.id);
                            return next;
                          });
                          setDroppedPins((prev) => prev.filter((p) => p.materialId !== mat.id));
                        }}
                        aria-label={`Retirer ${mat.name} du rendu`}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {/* Barre de rendu manuel rapide */}
              <form
                className={styles.quickRenderBar}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!quickPrompt.trim()) return;
                  void handleRunRender({
                    prompt: quickPrompt.trim(),
                    edit_mode: editMode,
                    resolution,
                  });
                }}
              >
                {resolvedRenderSource && (
                  <div className={styles.sourcePickerBar}>
                    <img
                      src={resolvedRenderSource.url}
                      alt={resolvedRenderSource.label}
                      className={styles.sourcePickerThumb}
                    />
                    <span className={styles.sourcePickerLabel}>Repartir de :</span>
                    <select
                      className={styles.sourcePickerSelect}
                      value={resolvedRenderSource.key}
                      onChange={(e) => setRenderSourceKey(e.target.value)}
                      aria-label="Photo ou rendu de départ pour la prochaine génération"
                    >
                      <optgroup label="Photos d'origine de la pièce">
                        {photos.map((photo) => (
                          <option key={photo.id} value={`asset:${photo.id}`}>
                            Photo · {photo.label}
                          </option>
                        ))}
                      </optgroup>
                      {roomDetail.renders.length > 0 && (
                        <optgroup label="Rendus déjà générés">
                          {roomDetail.renders.map((r) => (
                            <option key={r.id} value={`render:${r.id}`}>
                              Rendu · {r.title} ({r.resolution})
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                    <select
                      className={styles.selectCompact}
                      value={cameraAngle}
                      onChange={(e) => setCameraAngle(e.target.value)}
                      aria-label="Angle de caméra du rendu"
                      title="Changer l'angle de caméra du rendu"
                    >
                      <option value="same">Angle identique</option>
                      <option value="wide">Grand angle / Recul</option>
                      <option value="three_quarter">Vue 3/4 plongeante</option>
                      <option value="opposite">Contre-champ / Opposé</option>
                      <option value="corner_left">Coin gauche</option>
                      <option value="corner_right">Coin droit</option>
                      <option value="custom">Angle libre...</option>
                    </select>
                  </div>
                )}
                {cameraAngle === "custom" && (
                  <input
                    type="text"
                    className={styles.textInput}
                    placeholder="Décris l'angle voulu (ex. Depuis la porte d'entrée face à la baie vitrée)..."
                    value={customCameraAngle}
                    onChange={(e) => setCustomCameraAngle(e.target.value)}
                    maxLength={160}
                  />
                )}
                <div className={styles.quickRenderControls}>
                  <input
                    type="text"
                    className={styles.quickRenderInput}
                    placeholder="Consigne de rendu direct (ex. Peins le mur principal en vert sauge et pose le carrelage sélectionné)..."
                    value={quickPrompt}
                    disabled={offline || rendering || !resolvedRenderSource}
                    onChange={(e) => setQuickPrompt(e.target.value)}
                  />
                  <select
                    className={styles.selectCompact}
                    value={editMode}
                    onChange={(e) => setEditMode(e.target.value as InteriorEditMode)}
                    aria-label="Mode de fidélité"
                  >
                    <option value="targeted">Retouche ciblée</option>
                    <option value="full">Réaménagement complet</option>
                  </select>
                  <select
                    className={styles.selectCompact}
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value as InteriorResolution)}
                    aria-label="Résolution"
                  >
                    <option value="1K">1K</option>
                    <option value="2K">2K</option>
                    <option value="4K">4K</option>
                  </select>
                  <button
                    type="submit"
                    className={styles.renderSubmitBtn}
                    disabled={offline || rendering || !resolvedRenderSource || !quickPrompt.trim()}
                  >
                    {rendering ? <Loader2 size={14} className={styles.spin} /> : <Wand2 size={14} />}
                    Rendre
                  </button>
                </div>
              </form>

              {/* Galerie des variantes */}
              <InteriorRendersGallery
                renders={roomDetail.renders}
                selectedRenderId={selectedRenderId}
                onSelect={(r) => {
                  setSelectedRenderId(r.id);
                  setRenderSourceKey(`render:${r.id}`);
                  setCompareVsParent(false);
                }}
                onToggleFavorite={(r) => void handleToggleFavorite(r)}
              />
            </>
          )}
        </main>

        {/* PANNEAU DROIT : Tchat Architecte IA */}
        {roomDetail ? (
          <InteriorArchitectChat
            messages={roomDetail.messages}
            offline={offline}
            sending={sendingChat}
            rendering={rendering}
            hasRoomPhoto={Boolean(primaryPhoto)}
            onSend={handleSendArchitect}
            onClear={async () => {
              await clearInteriorArchitectChat(roomDetail.id);
              setRoomDetail((prev) => (prev ? { ...prev, messages: [] } : prev));
            }}
            onRenderProposal={handleRenderProposal}
          />
        ) : (
          <aside className={styles.architectPane}>
            <div className={styles.chatEmpty}>
              <p className={styles.chatEmptyTitle}>Architecte IA</p>
              <p className={styles.chatEmptyDesc}>
                Choisis une pièce pour démarrer la discussion et obtenir des propositions visuelles.
              </p>
            </div>
          </aside>
        )}
      </div>
      {roomDetail && showFloorplanDrawer && (
        <InteriorFloorplanDrawer
          key={`${roomDetail.id}-${roomDetail.floorplan_shapes.length}`}
          open={showFloorplanDrawer}
          roomName={roomDetail.name}
          initialShapes={roomDetail.floorplan_shapes}
          offline={offline}
          onGenerateAiFloorplan={() => handleGenerateFloorplan(false)}
          onClose={() => setShowFloorplanDrawer(false)}
          onSaveFloorplan={(file, label, shapes) => handleSaveFloorplanAndShapes(file, label, shapes)}
        />
      )}
      {roomDetail && showDescriptionFullscreen && typeof document !== "undefined"
        ? createPortal(
            <div
              className={styles.floorplanBackdrop}
              role="dialog"
              aria-modal="true"
              aria-label="Description architecturale plein écran"
            >
              <div className={styles.descFullscreenModal}>
                <div className={styles.floorplanHeader}>
                  <div className={styles.topBarLeft}>
                    <ScanSearch size={16} />
                    <strong>Description du lieu — {roomDetail.name}</strong>
                    {descSavedHint && <span className={styles.savedMiniTag}>Enregistré automatiquement</span>}
                  </div>
                  <div className={styles.topBarRight}>
                    <button
                      type="button"
                      className={styles.miniActionBtn}
                      disabled={offline || scanningDesc || photos.length === 0}
                      onClick={() => void handleScanDescription()}
                    >
                      {scanningDesc ? <Loader2 size={12} className={styles.spin} /> : <ScanSearch size={12} />}
                      {scanningDesc ? "Scan en cours..." : "Re-scanner les photos"}
                    </button>
                    <button
                      type="button"
                      className={styles.miniActionBtn}
                      disabled={offline || generatingPlan || (!roomDetail.room_description.trim() && photos.length === 0)}
                      onClick={() => {
                        setShowDescriptionFullscreen(false);
                        void handleGenerateFloorplan(true);
                      }}
                    >
                      <Sparkles size={12} /> Générer le plan 2D
                    </button>
                    <button
                      type="button"
                      className={styles.closeBtn}
                      onClick={() => setShowDescriptionFullscreen(false)}
                      aria-label="Fermer la description plein écran"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
                <div className={styles.descFullscreenBody}>
                  <textarea
                    className={styles.descFullscreenTextarea}
                    value={roomDetail.room_description || ""}
                    onChange={(e) => handleRoomDescriptionChange(e.target.value)}
                    placeholder="Description architecturale détaillée de la pièce (dimensions, mur du fond, mur de gauche, mur de droite, mur d'entrée, revêtements, équipements fixes)..."
                  />
                </div>
                <div className={styles.floorplanFooter}>
                  <span className={styles.stageSubtle}>
                    Toute modification est sauvegardée automatiquement et utilisée comme source de vérité par le Plan 2D, l&apos;Architecte IA et Nano Banana 3.
                  </span>
                  <button
                    type="button"
                    className={styles.renderSubmitBtn}
                    onClick={() => setShowDescriptionFullscreen(false)}
                  >
                    Fermer (Échap)
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
      {roomDetail && (
        <InteriorArtisanModal
          open={showArtisanModal}
          roomName={roomDetail.name}
          targetTitle={artisanAuditTargetTitle}
          audit={artisanAudit}
          onClose={() => setShowArtisanModal(false)}
          onSendToArchitect={(prompt) => void handleSendArchitect(prompt)}
        />
      )}
    </div>
  );

  if (standalone) {
    return <div className={styles.standaloneHost}>{content}</div>;
  }
  return (
    <div className={styles.backdrop} role="dialog" aria-modal="true" aria-label="Studio Aménagement d'Intérieur">
      {content}
      {roomDetail && (
        <InteriorArtisanModal
          open={showArtisanModal}
          roomName={roomDetail.name}
          targetTitle={artisanAuditTargetTitle}
          audit={artisanAudit}
          onClose={() => setShowArtisanModal(false)}
          onSendToArchitect={(prompt) => void handleSendArchitect(prompt)}
        />
      )}
    </div>
  );
}
