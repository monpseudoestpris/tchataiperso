"use client";

import {
  AlertTriangle,
  Compass,
  LoaderCircle,
  Paintbrush,
  RotateCcw,
  Sparkles,
  SunMedium,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent, type WheelEvent } from "react";
import {
  LIGHT_PRESETS,
  Miniature3DRenderer,
  buildBuiltinMultiPartMesh,
  type Miniature3DRenderMode,
  type Miniature3DShape,
  type MultiPartMesh3D,
  type ShadeRampHex,
} from "@/lib/miniature-paint-3d";
import {
  fetchQuaternius3DMesh,
  listQuaternius3DModels,
  type QuaterniusModelSummary,
} from "@/lib/miniature-paint-api";
import {
  HUE_SHIFT_AMBIANCES,
  MINIATURE_PAINT_THEMES,
  type HueShiftAmbianceId,
  type PaintZoneRole,
} from "@/lib/miniature-paint-catalog";
import {
  computeColorHarmony,
  computeHueShiftedRamp,
  normalizeHex,
} from "@/lib/miniature-paint-color";
import styles from "./miniature-paint-modal.module.css";

export interface MiniaturePaintVolumesTabProps {
  activeHex: string;
  ambianceId: HueShiftAmbianceId;
  themeId: string;
  onChangeTheme: (themeId: string) => void;
  onChangeAmbiance: (id: HueShiftAmbianceId) => void;
}

type BuiltinEntry = {
  id: string;
  label: string;
  shape: Miniature3DShape;
  group: "study" | "builtin_minis";
};

const BUILTIN_MODELS: readonly BuiltinEntry[] = [
  { id: "builtin:knight", label: "Chevalier", shape: "knight", group: "builtin_minis" },
  { id: "builtin:soldier", label: "Soldat / Garde", shape: "soldier", group: "builtin_minis" },
  { id: "builtin:monster", label: "Monstre / Ogre", shape: "monster", group: "builtin_minis" },
  { id: "builtin:sphere", label: "Sphère", shape: "sphere", group: "study" },
  { id: "builtin:shield", label: "Bouclier", shape: "shield", group: "study" },
  { id: "builtin:drape", label: "Drapé / Cape", shape: "drape", group: "study" },
];

const RENDER_MODES: ReadonlyArray<{ id: Miniature3DRenderMode; label: string }> = [
  { id: "smooth", label: "Rendu lisse" },
  { id: "bands_3", label: "3 bandes" },
  { id: "bands_5", label: "5 bandes" },
  { id: "zenithal_bw", label: "Zénithal N&B" },
];

const CATEGORY_BADGES: Record<string, string> = {
  chevaliers: "Chevalier",
  soldats: "Soldat",
  monstres: "Monstre",
  personnages: "Perso",
};

function buildRampForHex(
  hex: string,
  ambianceId: HueShiftAmbianceId,
  useHueShift: boolean,
  ambientBounceHex: string,
): ShadeRampHex {
  const rampResult = computeHueShiftedRamp(
    hex,
    useHueShift ? ambianceId : "neutral_studio",
  );
  const byId = Object.fromEntries(rampResult.steps.map((s) => [s.id, s]));
  const pick = (id: string) =>
    useHueShift ? byId[id]?.shiftedHex ?? hex : byId[id]?.naiveHex ?? hex;
  return {
    deepShadow: pick("deep_shadow"),
    shadow: pick("shadow"),
    base: hex,
    highlight: pick("highlight"),
    maxLight: pick("max_light"),
    ambientBounce: ambientBounceHex,
  };
}

export function MiniaturePaintVolumesTab({
  activeHex,
  ambianceId,
  themeId,
  onChangeTheme,
  onChangeAmbiance,
}: MiniaturePaintVolumesTabProps) {
  const [selectedModelRef, setSelectedModelRef] = useState<string>("builtin:knight");
  const [quaterniusList, setQuaterniusList] = useState<QuaterniusModelSummary[]>([]);
  const [loadedQuaternius, setLoadedQuaternius] = useState<MultiPartMesh3D | null>(null);
  const [loadingModel, setLoadingModel] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const [customPartColors, setCustomPartColors] = useState<Record<string, string>>({});

  const [renderMode, setRenderMode] = useState<Miniature3DRenderMode>("smooth");
  const [lightAzimuth, setLightAzimuth] = useState<number>(-38);
  const [lightElevation, setLightElevation] = useState<number>(48);
  const [useHueShift, setUseHueShift] = useState<boolean>(true);
  const [specular, setSpecular] = useState<number>(0.24);
  const [yaw, setYaw] = useState<number>(0.28);
  const [pitch, setPitch] = useState<number>(0.12);
  const [zoom, setZoom] = useState<number>(1.0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<Miniature3DRenderer | null>(null);
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({
    active: false,
    x: 0,
    y: 0,
  });

  useEffect(() => {
    const controller = new AbortController();
    listQuaternius3DModels(controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return;
        setQuaterniusList(list);
        if (list.length > 0) {
          setSelectedModelRef((prev) =>
            prev === "builtin:knight" ? `quaternius:${list[0].id}` : prev,
          );
        }
      })
      .catch(() => {
        // Silencieux si non authentifié / hors-backend : les 6 modèles intégrés restent actifs
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selectedModelRef.startsWith("quaternius:")) {
      return;
    }
    const modelId = selectedModelRef.slice("quaternius:".length);
    const controller = new AbortController();
    let cancelled = false;

    Promise.resolve()
      .then(() => {
        if (cancelled) return null;
        setLoadingModel(true);
        setLoadError(null);
        return fetchQuaternius3DMesh(modelId, controller.signal);
      })
      .then((mesh) => {
        if (cancelled || !mesh) return;
        setLoadedQuaternius(mesh);
        setLoadingModel(false);
      })
      .catch((err: unknown) => {
        if (cancelled || controller.signal.aborted) return;
        setLoadError(
          err instanceof Error ? err.message : "Erreur de chargement du modèle 3D",
        );
        setLoadingModel(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [selectedModelRef, reloadNonce]);

  const activeModel: MultiPartMesh3D = useMemo(() => {
    if (selectedModelRef.startsWith("quaternius:")) {
      const targetId = selectedModelRef.slice("quaternius:".length);
      if (loadedQuaternius && loadedQuaternius.id === targetId) {
        return loadedQuaternius;
      }
      return buildBuiltinMultiPartMesh("knight");
    }
    const found = BUILTIN_MODELS.find((m) => m.id === selectedModelRef);
    return buildBuiltinMultiPartMesh(found?.shape ?? "knight");
  }, [selectedModelRef, loadedQuaternius]);

  const ambiance = useMemo(
    () => HUE_SHIFT_AMBIANCES.find((a) => a.id === ambianceId) ?? HUE_SHIFT_AMBIANCES[0],
    [ambianceId],
  );

  const activeRoleColors: Record<PaintZoneRole, string> = useMemo(() => {
    if (themeId === "active_mono") {
      return {
        primary: activeHex,
        secondary: activeHex,
        leather: activeHex,
        metal: activeHex,
        accent: activeHex,
        base_plinth: "#3C3A38",
      };
    }
    if (themeId === "scheme_603010") {
      const harm = computeColorHarmony(activeHex, "split_complementary", "ryb");
      return {
        primary: harm.scheme603010.primary60,
        secondary: harm.scheme603010.secondary30,
        leather: "#6A3E24",
        metal: "#9CA7B4",
        accent: harm.scheme603010.accent10,
        base_plinth: "#3C3A38",
      };
    }
    const preset = MINIATURE_PAINT_THEMES.find((t) => t.id === themeId);
    if (preset) return preset.roleColors;
    return {
      primary: activeHex,
      secondary: "#6E3E24",
      leather: "#5B3826",
      metal: "#8F9AA6",
      accent: "#E8C35A",
      base_plinth: "#3C3A38",
    };
  }, [themeId, activeHex]);

  const resolvedPartHexMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const part of activeModel.parts) {
      map[part.id] = customPartColors[part.id] ?? activeRoleColors[part.role] ?? activeHex;
    }
    return map;
  }, [activeModel.parts, customPartColors, activeRoleColors, activeHex]);

  const partRamps = useMemo(() => {
    const ramps: Record<string, ShadeRampHex> = {};
    for (const part of activeModel.parts) {
      const hex = resolvedPartHexMap[part.id] ?? activeHex;
      ramps[part.id] = buildRampForHex(
        hex,
        ambianceId,
        part.role === "base_plinth" ? false : useHueShift,
        ambiance.ambientBounceHex,
      );
    }
    return ramps;
  }, [activeModel.parts, resolvedPartHexMap, activeHex, ambianceId, useHueShift, ambiance.ambientBounceHex]);

  const primaryRamp = useMemo(
    () => buildRampForHex(activeRoleColors.primary, ambianceId, useHueShift, ambiance.ambientBounceHex),
    [activeRoleColors.primary, ambianceId, useHueShift, ambiance.ambientBounceHex],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new Miniature3DRenderer(canvas);
    rendererRef.current = renderer;
    return () => {
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const renderer = rendererRef.current;
    if (!canvas || !renderer) return;

    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(200, Math.round(rect.width * dpr));
      const targetH = Math.max(200, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      renderer.renderMultiPart({
        model: activeModel,
        partRamps,
        fallbackRamp: primaryRamp,
        renderMode,
        yawRad: yaw,
        pitchRad: pitch,
        lightAzimuthDeg: lightAzimuth,
        lightElevationDeg: lightElevation,
        specularStrength: specular,
        zoom,
      });
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [activeModel, partRamps, primaryRamp, renderMode, yaw, pitch, lightAzimuth, lightElevation, specular, zoom]);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    dragRef.current = { active: true, x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    dragRef.current = { active: true, x: e.clientX, y: e.clientY };
    setYaw((prev) => prev + dx * 0.011);
    setPitch((prev) => Math.max(-1.1, Math.min(1.1, prev + dy * 0.011)));
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    setZoom((prev) => Math.max(0.65, Math.min(1.85, prev - e.deltaY * 0.0012)));
  };

  const selectTheme = (nextThemeId: string) => {
    onChangeTheme(nextThemeId);
    setCustomPartColors({});
    const preset = MINIATURE_PAINT_THEMES.find((t) => t.id === nextThemeId);
    if (preset) {
      onChangeAmbiance(preset.ambianceId);
    }
  };

  const paintableParts = activeModel.parts.filter((p) => p.role !== "base_plinth");
  const hasCustomOverrides = Object.entries(customPartColors).length > 0;

  return (
    <div className={styles.splitGridWideLeft}>
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>
            <Compass size={16} />
            Modèles 3D & Étude des ombres
          </h3>
          <div style={{ display: "inline-flex", gap: 6 }}>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => setZoom((z) => Math.min(1.85, z + 0.16))}
              title="Zoomer"
              aria-label="Zoomer"
            >
              <ZoomIn size={14} />
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => setZoom((z) => Math.max(0.65, z - 0.16))}
              title="Dézoomer"
              aria-label="Dézoomer"
            >
              <ZoomOut size={14} />
            </button>
          </div>
        </div>

        {quaterniusList.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span className={styles.presetLabel}>
              Modèles 3D Quaternius ({quaterniusList.length} détectés dans assets/3dmodels)
            </span>
            <div className={styles.pillRow}>
              {quaterniusList.map((m) => {
                const modelRef = `quaternius:${m.id}`;
                return (
                  <button
                    key={modelRef}
                    type="button"
                    className={styles.pillBtn}
                    data-active={selectedModelRef === modelRef}
                    onClick={() => {
                      setSelectedModelRef(modelRef);
                      setCustomPartColors({});
                    }}
                    title={`${m.source_pack} · ${m.parts_count} zones colorables`}
                  >
                    {m.name} · <span style={{ opacity: 0.78 }}>{CATEGORY_BADGES[m.category] ?? m.category}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <div className={styles.segmented} role="group" aria-label="Figurines intégrées">
            {BUILTIN_MODELS.filter((m) => m.group === "builtin_minis").map((m) => (
              <button
                key={m.id}
                type="button"
                className={styles.segBtn}
                data-active={selectedModelRef === m.id}
                onClick={() => {
                  setSelectedModelRef(m.id);
                  setCustomPartColors({});
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div className={styles.segmented} role="group" aria-label="Formes d'étude">
            {BUILTIN_MODELS.filter((m) => m.group === "study").map((m) => (
              <button
                key={m.id}
                type="button"
                className={styles.segBtn}
                data-active={selectedModelRef === m.id}
                onClick={() => {
                  setSelectedModelRef(m.id);
                  setCustomPartColors({});
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {loadError && (
          <div className={styles.warnBanner}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flex: 1, gap: 8 }}>
              <span>{loadError}</span>
              <button
                type="button"
                className={styles.actionBtn}
                onClick={() => setReloadNonce((n) => n + 1)}
              >
                Réessayer
              </button>
            </div>
          </div>
        )}

        <div
          className={styles.viewport3dWrap}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
        >
          <canvas ref={canvasRef} className={styles.canvas3d} aria-label="Aperçu 3D du modèle à peindre" />
          <div className={styles.viewportOverlayTop}>
            <span className={styles.viewportBadge}>
              {loadingModel ? (
                <>
                  <LoaderCircle size={13} className="animate-spin" />
                  Chargement du maillage 3D…
                </>
              ) : (
                "Glissez pour tourner · Molette pour zoomer"
              )}
            </span>
            <button
              type="button"
              className={styles.viewportBadge}
              style={{ cursor: "pointer" }}
              onClick={(e) => {
                e.stopPropagation();
                setYaw(0.28);
                setPitch(0.12);
                setZoom(1.0);
              }}
            >
              <RotateCcw size={12} />
              Recentrer
            </button>
          </div>
          <div className={styles.viewportOverlayBottom}>
            <span className={styles.viewportBadge}>
              Lumière : Az {lightAzimuth}° · Élév {lightElevation}°
            </span>
            <span className={styles.viewportBadge}>
              {paintableParts.length} zone{paintableParts.length > 1 ? "s" : ""} ·{" "}
              {useHueShift ? ambiance.shortName : "Neutre"}
            </span>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span className={styles.presetLabel}>
              Peindre les zones du modèle ({paintableParts.length})
            </span>
            {hasCustomOverrides && (
              <button
                type="button"
                className={styles.segBtn}
                onClick={() => setCustomPartColors({})}
              >
                Réinitialiser le thème
              </button>
            )}
          </div>
          <div className={styles.paintInventoryGrid}>
            {paintableParts.map((part) => {
              const partHex = resolvedPartHexMap[part.id] ?? activeHex;
              return (
                <div
                  key={part.id}
                  className={styles.paintCheckBtn}
                  data-owned="true"
                  style={{ justifyContent: "space-between", cursor: "default", padding: "6px 8px" }}
                >
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 7,
                      minWidth: 0,
                      flex: 1,
                      cursor: "pointer",
                    }}
                    title={`Choisir la couleur pour ${part.label}`}
                  >
                    <span
                      className={styles.colorInputWrap}
                      style={{ width: 20, height: 20, background: partHex }}
                    >
                      <input
                        type="color"
                        className={styles.nativeColorInput}
                        value={partHex}
                        aria-label={`Couleur pour ${part.label}`}
                        onChange={(e) =>
                          setCustomPartColors((prev) => ({
                            ...prev,
                            [part.id]: normalizeHex(e.target.value),
                          }))
                        }
                      />
                    </span>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {part.label}
                    </span>
                  </label>
                  <button
                    type="button"
                    className={styles.copyTinyBtn}
                    onClick={() =>
                      setCustomPartColors((prev) => ({ ...prev, [part.id]: activeHex }))
                    }
                    title={`Appliquer la couleur active (${activeHex}) sur ${part.label}`}
                    aria-label={`Appliquer la couleur active sur ${part.label}`}
                  >
                    <Paintbrush size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>
            <Sparkles size={16} />
            Thèmes de coloration (1 clic)
          </h3>
        </div>

        <div className={styles.pillRow}>
          <button
            type="button"
            className={styles.pillBtn}
            data-active={themeId === "scheme_603010"}
            onClick={() => selectTheme("scheme_603010")}
          >
            Schéma 60/30/10 actif
          </button>
          <button
            type="button"
            className={styles.pillBtn}
            data-active={themeId === "active_mono"}
            onClick={() => selectTheme("active_mono")}
          >
            Teinte active unie
          </button>
          {MINIATURE_PAINT_THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              className={styles.pillBtn}
              data-active={themeId === t.id}
              onClick={() => selectTheme(t.id)}
              title={t.description}
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <span style={{ display: "inline-flex", gap: 2 }}>
                <span className={styles.presetDot} style={{ width: 9, height: 9, background: t.roleColors.primary }} />
                <span className={styles.presetDot} style={{ width: 9, height: 9, background: t.roleColors.secondary }} />
                <span className={styles.presetDot} style={{ width: 9, height: 9, background: t.roleColors.accent }} />
              </span>
              {t.name}
            </button>
          ))}
        </div>

        <hr style={{ border: "none", borderTop: "1px solid var(--border-subtle)", margin: "2px 0" }} />

        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>
            <SunMedium size={16} />
            Lumière & lecture des ombres
          </h3>
        </div>

        <div>
          <span className={styles.presetLabel}>Mode d&apos;affichage pédagogique</span>
          <div className={styles.pillRow} style={{ marginTop: 6 }}>
            {RENDER_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                className={styles.pillBtn}
                data-active={renderMode === m.id}
                onClick={() => setRenderMode(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className={styles.presetLabel}>Préréglages de source lumineuse</span>
          <div className={styles.pillRow} style={{ marginTop: 6 }}>
            {LIGHT_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={styles.pillBtn}
                data-active={
                  Math.abs(lightAzimuth - p.azimuthDeg) <= 4 &&
                  Math.abs(lightElevation - p.elevationDeg) <= 4
                }
                onClick={() => {
                  setLightAzimuth(p.azimuthDeg);
                  setLightElevation(p.elevationDeg);
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <label className={styles.sliderRow}>
          <span className={styles.sliderLabelRow}>
            <span>Azimut (Gauche ↔ Droite)</span>
            <span className={styles.monoValue}>{lightAzimuth}°</span>
          </span>
          <input
            type="range"
            min={-180}
            max={180}
            value={lightAzimuth}
            className={styles.rangeInput}
            onChange={(e) => setLightAzimuth(Number(e.target.value))}
          />
        </label>

        <label className={styles.sliderRow}>
          <span className={styles.sliderLabelRow}>
            <span>Élévation (Bas ↔ Zénith)</span>
            <span className={styles.monoValue}>{lightElevation}°</span>
          </span>
          <input
            type="range"
            min={-65}
            max={90}
            value={lightElevation}
            className={styles.rangeInput}
            onChange={(e) => setLightElevation(Number(e.target.value))}
          />
        </label>

        <label className={styles.sliderRow}>
          <span className={styles.sliderLabelRow}>
            <span>Finition (Mat ↔ Satiné)</span>
            <span className={styles.monoValue}>{Math.round(specular * 100)} %</span>
          </span>
          <input
            type="range"
            min={0}
            max={65}
            value={Math.round(specular * 100)}
            className={styles.rangeInput}
            onChange={(e) => setSpecular(Number(e.target.value) / 100)}
          />
        </label>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span className={styles.presetLabel}>Ambiance Hue Shifting</span>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.78rem", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={useHueShift}
                onChange={(e) => setUseHueShift(e.target.checked)}
              />
              Activer le décalage
            </label>
          </div>
          {useHueShift && (
            <div className={styles.pillRow}>
              {HUE_SHIFT_AMBIANCES.filter((a) => a.id !== "neutral_studio").map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className={styles.pillBtn}
                  data-active={ambianceId === a.id}
                  onClick={() => onChangeAmbiance(a.id)}
                >
                  {a.shortName}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className={styles.zoneLegendGrid}>
          {[
            { label: "Ombre prof.", hex: primaryRamp.deepShadow },
            { label: "Ombre", hex: primaryRamp.shadow },
            { label: "Base", hex: primaryRamp.base },
            { label: "Éclairciss.", hex: primaryRamp.highlight },
            { label: "Lumière max", hex: primaryRamp.maxLight },
          ].map((z) => (
            <div key={z.label} className={styles.zoneChip}>
              <div className={styles.zoneSwatch} style={{ background: z.hex }} />
              <span className={styles.zoneText}>{z.label}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
