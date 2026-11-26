"use client";

import {
  Compass,
  ExternalLink,
  GitBranch,
  Layers,
  MapPin,
  Maximize2,
  Minimize2,
  Scan,
} from "lucide-react";
import type {
  Map as MapLibreInstance,
  Marker as MapLibreMarker,
  StyleSpecification,
} from "maplibre-gl";
import type { INode, IPureNode } from "markmap-common";
import type { Markmap as MarkmapInstance } from "markmap-view";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MapOutputData, MapPointOutput, MindMapOutputData } from "@/lib/api";
import styles from "./dynamic-component-renderer.module.css";

export function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type BasemapId = "osm" | "topo";

const BASEMAP_LABELS: ReadonlyArray<{ id: BasemapId; label: string }> = [
  { id: "osm", label: "OSM" },
  { id: "topo", label: "Relief" },
];

const WEB_MERCATOR_MAX_LAT = 85.051129;

function buildDualRasterStyle(initialBasemap: BasemapId): StyleSpecification {
  return {
    version: 8,
    projection: { type: "mercator" },
    sources: {
      "osm-tiles": {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        attribution: "© OpenStreetMap contributors",
      },
      "topo-tiles": {
        type: "raster",
        tiles: [
          "https://a.tile.opentopomap.org/{z}/{x}/{y}.png",
          "https://b.tile.opentopomap.org/{z}/{x}/{y}.png",
          "https://c.tile.opentopomap.org/{z}/{x}/{y}.png",
        ],
        tileSize: 256,
        attribution: "© OpenTopoMap (CC-BY-SA) · © OpenStreetMap",
      },
    },
    layers: [
      {
        id: "osm-layer",
        type: "raster",
        source: "osm-tiles",
        minzoom: 0,
        maxzoom: 19,
        layout: {
          visibility: initialBasemap === "osm" ? "visible" : "none",
        },
      },
      {
        id: "topo-layer",
        type: "raster",
        source: "topo-tiles",
        minzoom: 0,
        maxzoom: 17,
        layout: {
          visibility: initialBasemap === "topo" ? "visible" : "none",
        },
      },
    ],
  };
}

export function normalizeGeoPoints(rawPoints: MapPointOutput[]): MapPointOutput[] {
  const normalized: MapPointOutput[] = [];

  for (const pt of rawPoints) {
    const record = pt as MapPointOutput & {
      lng?: number | string;
      longitude?: number | string;
      latitude?: number | string;
    };
    let lat = Number(pt.lat ?? record.latitude);
    let lon = Number(pt.lon ?? record.lng ?? record.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    // Auto-corrige une éventuelle inversion [lon, lat] produite par un modèle IA
    if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) {
      const tmp = lat;
      lat = lon;
      lon = tmp;
    }

    // Normalise la longitude dans [-180, 180] et borne la latitude au domaine Web Mercator (EPSG:3857)
    lon = ((((lon + 180) % 360) + 360) % 360) - 180;
    lat = Math.max(-WEB_MERCATOR_MAX_LAT, Math.min(WEB_MERCATOR_MAX_LAT, lat));

    normalized.push({
      ...pt,
      lat,
      lon,
    });
  }

  return normalized;
}

function buildPopupMarkup(pt: MapPointOutput, index: number): string {
  const safeName = escapeHtml(pt.name || `Lieu ${index + 1}`);
  const safeCat = pt.category ? escapeHtml(pt.category) : "";
  const safeVal = pt.value ? escapeHtml(pt.value) : "";
  const safeDesc = pt.description ? escapeHtml(pt.description) : "";
  const metaBadges = [safeCat, safeVal]
    .filter(Boolean)
    .map(
      (b) =>
        `<span style="display:inline-block;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:600;background:var(--bg-subtle);border:1px solid var(--border-subtle);color:var(--ink-muted);">${b}</span>`,
    )
    .join(" ");

  return [
    `<div style="display:flex;flex-direction:column;gap:5px;min-width:160px;max-width:240px;font-family:inherit;color:var(--ink-primary);">`,
    `<div style="font-weight:700;font-size:13px;line-height:1.3;">${index + 1}. ${safeName}</div>`,
    metaBadges ? `<div style="display:flex;flex-wrap:wrap;gap:4px;">${metaBadges}</div>` : "",
    safeDesc
      ? `<div style="font-size:12px;line-height:1.45;color:var(--ink-muted);">${safeDesc}</div>`
      : "",
    `</div>`,
  ]
    .filter(Boolean)
    .join("");
}

export function MapBrickWidget({
  title,
  data,
}: {
  title: string;
  data: MapOutputData;
}) {
  const points = useMemo(() => normalizeGeoPoints(data.points ?? []), [data.points]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [basemap, setBasemap] = useState<BasemapId>("osm");

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreInstance | null>(null);
  const basemapRef = useRef<BasemapId>(basemap);
  const markersRef = useRef<MapLibreMarker[]>([]);
  const markerElsRef = useRef<HTMLButtonElement[]>([]);

  useEffect(() => {
    basemapRef.current = basemap;
    const map = mapRef.current;
    if (!map || !map.getLayer("osm-layer") || !map.getLayer("topo-layer")) return;
    map.setLayoutProperty("osm-layer", "visibility", basemap === "osm" ? "visible" : "none");
    map.setLayoutProperty("topo-layer", "visibility", basemap === "topo" ? "visible" : "none");
  }, [basemap]);

  const safeSelectedIndex = points[selectedIndex] ? selectedIndex : 0;
  const activePoint = points[safeSelectedIndex] ?? null;

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || points.length === 0) return;

    let cancelled = false;
    let localMap: MapLibreInstance | null = null;
    let resizeObserver: ResizeObserver | null = null;
    const localMarkers: MapLibreMarker[] = [];
    const localEls: HTMLButtonElement[] = [];

    void (async () => {
      const maplibregl = await import("maplibre-gl");
      if (cancelled || !mapContainerRef.current) return;

      const first = points[0];
      const initialBounds = new maplibregl.LngLatBounds(
        [first.lon, first.lat],
        [first.lon, first.lat],
      );
      for (const p of points) {
        initialBounds.extend([p.lon, p.lat]);
      }

      const hasDistinctBounds =
        points.length >= 2 &&
        (Math.abs(initialBounds.getEast() - initialBounds.getWest()) > 1e-5 ||
          Math.abs(initialBounds.getNorth() - initialBounds.getSouth()) > 1e-5);

      const map = new maplibregl.Map({
        container: mapContainerRef.current,
        style: buildDualRasterStyle(basemapRef.current),
        ...(hasDistinctBounds
          ? {
              bounds: initialBounds,
              fitBoundsOptions: { padding: 54, maxZoom: 12 },
            }
          : {
              center: [first.lon, first.lat],
              zoom: 10.5,
            }),
        attributionControl: { compact: true },
      });

      localMap = map;
      mapRef.current = map;

      if (typeof ResizeObserver !== "undefined" && mapContainerRef.current) {
        resizeObserver = new ResizeObserver(() => {
          map.resize();
        });
        resizeObserver.observe(mapContainerRef.current);
      }

      map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
      map.addControl(new maplibregl.FullscreenControl(), "top-right");

      points.forEach((pt, idx) => {
        // Wrapper neutre sans transition/transform CSS : MapLibre pilote sa matrice translate(x,y)
        const anchorEl = document.createElement("div");
        anchorEl.className = styles.mapMarkerAnchor;

        const pinBtn = document.createElement("button");
        pinBtn.type = "button";
        pinBtn.className = `${styles.mapMarkerPin}${
          idx === 0 ? ` ${styles.mapMarkerPinActive}` : ""
        }`;
        pinBtn.textContent = String(idx + 1);
        pinBtn.title = `${idx + 1}. ${pt.name} (${pt.lat.toFixed(4)}°, ${pt.lon.toFixed(4)}°)`;
        pinBtn.setAttribute("aria-label", `${idx + 1}. ${pt.name}`);
        anchorEl.appendChild(pinBtn);

        const popup = new maplibregl.Popup({
          offset: 18,
          closeButton: true,
          maxWidth: "260px",
        }).setHTML(buildPopupMarkup(pt, idx));

        pinBtn.addEventListener("click", () => {
          setSelectedIndex(idx);
        });

        const marker = new maplibregl.Marker({ element: anchorEl, anchor: "center" })
          .setLngLat([pt.lon, pt.lat])
          .setPopup(popup)
          .addTo(map);

        localMarkers.push(marker);
        localEls.push(pinBtn);
      });

      markersRef.current = localMarkers;
      markerElsRef.current = localEls;

      map.on("load", () => {
        if (cancelled) return;
        // Applique le dernier fond choisi si l'utilisateur a cliqué pendant le chargement initial
        if (map.getLayer("osm-layer") && map.getLayer("topo-layer")) {
          map.setLayoutProperty(
            "osm-layer",
            "visibility",
            basemapRef.current === "osm" ? "visible" : "none",
          );
          map.setLayoutProperty(
            "topo-layer",
            "visibility",
            basemapRef.current === "topo" ? "visible" : "none",
          );
        }

        if (points.length >= 2 && !map.getSource("clair-route")) {
          map.addSource("clair-route", {
            type: "geojson",
            data: {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: points.map((p) => [p.lon, p.lat]),
              },
            },
          });

          map.addLayer({
            id: "clair-route-halo",
            type: "line",
            source: "clair-route",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "rgb(37, 99, 235)",
              "line-width": 6,
              "line-opacity": 0.2,
            },
          });

          map.addLayer({
            id: "clair-route-line",
            type: "line",
            source: "clair-route",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": "rgb(59, 130, 246)",
              "line-width": 2.6,
              "line-dasharray": [2, 2],
              "line-opacity": 0.9,
            },
          });
        }
      });
    })();

    return () => {
      cancelled = true;
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      for (const mk of localMarkers) {
        mk.remove();
      }
      markersRef.current = [];
      markerElsRef.current = [];
      if (localMap) {
        localMap.remove();
      }
      mapRef.current = null;
    };
  }, [points]);

  useEffect(() => {
    markerElsRef.current.forEach((el, idx) => {
      if (idx === safeSelectedIndex) {
        el.classList.add(styles.mapMarkerPinActive);
      } else {
        el.classList.remove(styles.mapMarkerPinActive);
      }
    });
  }, [safeSelectedIndex]);

  function focusPointOnMap(idx: number) {
    setSelectedIndex(idx);
    const pt = points[idx];
    const map = mapRef.current;
    if (!pt || !map) return;

    map.flyTo({
      center: [pt.lon, pt.lat],
      zoom: Math.max(map.getZoom(), 9.5),
      duration: 680,
      essential: true,
    });

    markersRef.current.forEach((mk, mIdx) => {
      const popup = mk.getPopup();
      if (!popup) return;
      if (mIdx === idx) {
        if (!popup.isOpen()) mk.togglePopup();
      } else if (popup.isOpen()) {
        mk.togglePopup();
      }
    });
  }

  async function fitAllPoints() {
    const map = mapRef.current;
    if (!map || points.length === 0) return;
    if (points.length === 1) {
      map.flyTo({ center: [points[0].lon, points[0].lat], zoom: 10.5, duration: 550 });
      return;
    }
    const maplibregl = await import("maplibre-gl");
    const bounds = new maplibregl.LngLatBounds(
      [points[0].lon, points[0].lat],
      [points[0].lon, points[0].lat],
    );
    for (const p of points) {
      bounds.extend([p.lon, p.lat]);
    }
    map.fitBounds(bounds, { padding: 58, maxZoom: 12, duration: 600 });
  }

  if (!points.length) return null;

  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <div>
          <h4 className={styles.panelTitle}>{data.title || title}</h4>
          <p className={styles.panelSub}>
            {points.length} point(s) GPS · Glissez, zoomez ou cliquez sur une étape pour explorer
          </p>
        </div>

        <div className={styles.topBarActions}>
          <div className={styles.segmentedGroup} role="group" aria-label="Fond de carte">
            <Layers size={13} style={{ marginLeft: 6, opacity: 0.7 }} />
            {BASEMAP_LABELS.map((bm) => (
              <button
                key={bm.id}
                type="button"
                className={`${styles.segmentedBtn} ${
                  basemap === bm.id ? styles.segmentedBtnActive : ""
                }`}
                onClick={() => setBasemap(bm.id)}
              >
                {bm.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={styles.btn}
            style={{ minHeight: 30, padding: "4px 9px", fontSize: 11.5 }}
            onClick={() => void fitAllPoints()}
            title="Recadrer sur tous les points"
          >
            <Compass size={13} />
            <span>Vue globale</span>
          </button>
        </div>
      </div>

      <div className={styles.mapLayout}>
        <div className={styles.mapCanvasWrap}>
          <div
            ref={mapContainerRef}
            className={styles.mapLibreContainer}
            role="region"
            aria-label={data.title || title}
          />
        </div>

        <div className={styles.mapSidebar}>
          {activePoint && (
            <div className={styles.bentoCard}>
              <div className={styles.panelHeader} style={{ marginBottom: 2 }}>
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontWeight: 700,
                    fontSize: 13,
                  }}
                >
                  <MapPin size={14} />
                  {safeSelectedIndex + 1}. {activePoint.name}
                </span>
                {activePoint.value && <span className={styles.badge}>{activePoint.value}</span>}
              </div>
              {activePoint.category && (
                <span className={styles.badge} style={{ alignSelf: "flex-start" }}>
                  {activePoint.category}
                </span>
              )}
              {activePoint.description && (
                <p className={styles.bentoBody}>{activePoint.description}</p>
              )}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  marginTop: 4,
                  fontSize: 11.5,
                }}
              >
                <span className={styles.badge}>
                  {Number(activePoint.lat).toFixed(3)}°, {Number(activePoint.lon).toFixed(3)}°
                </span>
                <a
                  href={`https://www.openstreetmap.org/?mlat=${encodeURIComponent(
                    String(activePoint.lat),
                  )}&mlon=${encodeURIComponent(String(activePoint.lon))}#map=12/${encodeURIComponent(
                    String(activePoint.lat),
                  )}/${encodeURIComponent(String(activePoint.lon))}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.btn}
                  style={{
                    minHeight: 26,
                    padding: "2px 8px",
                    fontSize: 11.5,
                    textDecoration: "none",
                  }}
                >
                  <span>Ouvrir OSM</span>
                  <ExternalLink size={11} />
                </a>
              </div>
            </div>
          )}

          {points.map((pt, idx) => (
            <button
              key={`list-${pt.name}-${idx}`}
              type="button"
              className={`${styles.mapPinItem} ${
                idx === safeSelectedIndex ? styles.mapPinItemActive : ""
              }`}
              onClick={() => focusPointOnMap(idx)}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  width: "100%",
                  gap: 6,
                }}
              >
                <strong style={{ fontSize: 12.5 }}>
                  {idx + 1}. {pt.name}
                </strong>
                {pt.category && <span className={styles.badge}>{pt.category}</span>}
              </div>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Brique Mind Map interactive (Markmap SVG avec courbes organiques & zoom/pan)
// ---------------------------------------------------------------------------

const MARKMAP_PALETTE = [
  "rgb(37, 99, 235)",
  "rgb(16, 185, 129)",
  "rgb(217, 119, 6)",
  "rgb(139, 92, 246)",
  "rgb(236, 72, 153)",
  "rgb(14, 165, 233)",
];

export function buildMarkmapTree(
  title: string,
  data: MindMapOutputData,
  foldBranches: boolean,
): IPureNode {
  const rootLabel = escapeHtml(data.root || title || " Carte mentale");
  const branches = data.branches ?? [];

  return {
    content: `<strong style="font-size:14.5px;font-weight:700;">${rootLabel}</strong>`,
    children: branches.map((br) => {
      const safeLabel = escapeHtml(br.label);
      const safeSummary = br.summary ? escapeHtml(br.summary) : "";
      const branchContent = safeSummary
        ? `<div><strong style="font-weight:600;">${safeLabel}</strong><div style="font-size:11.5px;opacity:0.78;margin-top:2px;">${safeSummary}</div></div>`
        : `<strong style="font-weight:600;">${safeLabel}</strong>`;

      const children = (br.children ?? []).map((ch) => {
        const cLabel = escapeHtml(ch.label);
        const cDetail = ch.detail ? escapeHtml(ch.detail) : "";
        return {
          content: cDetail
            ? `<div><span style="font-weight:600;">${cLabel}</span><div style="font-size:11.5px;opacity:0.75;">${cDetail}</div></div>`
            : `<span>${cLabel}</span>`,
          children: [],
        };
      });

      return {
        content: branchContent,
        payload: foldBranches && children.length > 0 ? { fold: 1 } : undefined,
        children,
      };
    }),
  };
}

export function MindMapBrickWidget({
  title,
  data,
}: {
  title: string;
  data: MindMapOutputData;
}) {
  const branches = data.branches ?? [];
  const [foldBranches, setFoldBranches] = useState(false);
  const [expandedHeight, setExpandedHeight] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const mmRef = useRef<MarkmapInstance | null>(null);

  const rootTree = useMemo(
    () => buildMarkmapTree(title, data, foldBranches),
    [data, foldBranches, title],
  );

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || (!data.root && branches.length === 0)) return;

    let cancelled = false;

    void (async () => {
      const { Markmap } = await import("markmap-view");
      if (cancelled || !svgRef.current) return;

      if (!mmRef.current) {
        svgRef.current.innerHTML = "";
        const mm = Markmap.create(
          svgRef.current,
          {
            autoFit: true,
            duration: 240,
            fitRatio: 0.92,
            maxWidth: 270,
            paddingX: 16,
            spacingHorizontal: 58,
            spacingVertical: 10,
            pan: true,
            zoom: true,
            color: (node: INode) => {
              const pathPart = String(node.state?.path ?? "0").split(".")[1];
              const branchIdx = Number.parseInt(pathPart || "0", 10) || 0;
              return MARKMAP_PALETTE[branchIdx % MARKMAP_PALETTE.length];
            },
            style: (id: string) =>
              `#${id} { color: var(--ink-primary); font-family: inherit; } #${id} .markmap-foreign { color: var(--ink-primary); font-size: 13px; line-height: 1.4; }`,
          },
          rootTree,
        );
        mmRef.current = mm;
      } else {
        await mmRef.current.setData(rootTree);
        await mmRef.current.fit();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [branches.length, data.root, rootTree]);

  useEffect(() => {
    return () => {
      if (mmRef.current) {
        mmRef.current.destroy();
        mmRef.current = null;
      }
    };
  }, []);

  if (!data.root && !branches.length) return null;

  return (
    <section className={styles.panelCard}>
      <div className={styles.panelHeader}>
        <div>
          <h4 className={styles.panelTitle}>{title}</h4>
          <p className={styles.panelSub}>
            Cliquez sur les pastilles des nœuds pour déplier/replier · Molette et glisser pour naviguer
          </p>
        </div>

        <div className={styles.topBarActions}>
          {branches.length > 0 && (
            <button
              type="button"
              className={styles.btn}
              style={{ minHeight: 30, padding: "4px 9px", fontSize: 11.5 }}
              onClick={() => setFoldBranches((prev) => !prev)}
            >
              <GitBranch size={13} />
              <span>{foldBranches ? "Tout déplier" : "Synthétiser"}</span>
            </button>
          )}

          <button
            type="button"
            className={styles.btn}
            style={{ minHeight: 30, padding: "4px 9px", fontSize: 11.5 }}
            onClick={() => void mmRef.current?.fit()}
            title="Recadrer la carte mentale"
          >
            <Scan size={13} />
            <span>Recadrer</span>
          </button>

          <button
            type="button"
            className={styles.btn}
            style={{ minHeight: 30, padding: "4px 9px", fontSize: 11.5 }}
            onClick={() => {
              setExpandedHeight((prev) => !prev);
              window.setTimeout(() => {
                void mmRef.current?.fit();
              }, 60);
            }}
            title={expandedHeight ? "Hauteur standard" : "Agrandir le canevas"}
          >
            {expandedHeight ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
        </div>
      </div>

      <div
        className={`${styles.markmapWrap} ${
          expandedHeight ? styles.markmapWrapExpanded : ""
        }`}
      >
        <svg
          ref={svgRef}
          className={styles.markmapSvg}
          role="img"
          aria-label={data.root || title}
        />
      </div>
    </section>
  );
}
