"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import styles from "./ChatDiagramBlock.module.css";

export interface ParsedMoleculeSpec {
  smiles: string;
  title?: string;
  formula?: string;
  note?: string;
}

export function parseMoleculeSpec(rawSource: string): ParsedMoleculeSpec {
  const trimmed = rawSource.trim();
  if (!trimmed) {
    throw new Error("Bloc clair-molecule vide.");
  }
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("JSON clair-molecule invalide.");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("Le bloc clair-molecule doit être un objet JSON.");
    }
    const obj = parsed as Record<string, unknown>;
    const smiles = typeof obj.smiles === "string" ? obj.smiles.trim() : "";
    if (!smiles) {
      throw new Error("Champ 'smiles' manquant dans clair-molecule.");
    }
    return {
      smiles,
      title: typeof obj.title === "string" ? obj.title.trim() : undefined,
      formula: typeof obj.formula === "string" ? obj.formula.trim() : undefined,
      note: typeof obj.note === "string" ? obj.note.trim() : undefined,
    };
  }
  // Supporte aussi une chaîne SMILES brute sur une ligne
  const firstLine = trimmed.split(/\r?\n/)[0]?.trim() ?? "";
  if (!firstLine) {
    throw new Error("Chaîne SMILES vide.");
  }
  return { smiles: firstLine };
}

function detectDarkTheme(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.theme === "dark";
}

export function MoleculeSmilesView({
  source,
  streaming = false,
  svgRef,
}: {
  source: string;
  streaming?: boolean;
  svgRef?: RefObject<SVGSVGElement | null>;
}) {
  const localSvgRef = useRef<SVGSVGElement | null>(null);
  const reactId = useId().replace(/:/g, "");
  const [drawState, setDrawState] = useState<{
    smiles: string;
    ready: boolean;
    error: string | null;
  } | null>(null);

  let parsed: ParsedMoleculeSpec | null = null;
  let parseErr: string | null = null;
  if (!streaming) {
    try {
      parsed = parseMoleculeSpec(source);
    } catch (err) {
      parseErr = err instanceof Error ? err.message : "Structure SMILES illisible.";
    }
  }

  const smiles = parsed?.smiles ?? "";

  useEffect(() => {
    if (streaming || !smiles) return;
    let cancelled = false;
    const svgEl = localSvgRef.current;
    if (!svgEl) return;

    void import("smiles-drawer")
      .then((mod) => {
        if (cancelled || !localSvgRef.current) return;
        const SmilesDrawer = mod.default;
        const target = localSvgRef.current;
        while (target.firstChild) target.removeChild(target.firstChild);

        const isDark = detectDarkTheme();
        const themeName = isDark ? "dark" : "light";
        const isReaction = smiles.includes(">");

        if (isReaction) {
          const rxnDrawer = new SmilesDrawer.ReactionDrawer(
            { width: 520, height: 280, bondThickness: 1.6, fontSizeLarge: 11, fontSizeSmall: 7 },
            { bondThickness: 1.6 },
          );
          SmilesDrawer.parseReaction(
            smiles,
            (tree) => {
              if (cancelled || !localSvgRef.current) return;
              rxnDrawer.draw(tree, localSvgRef.current, themeName);
              if (svgRef) svgRef.current = localSvgRef.current;
              setDrawState({ smiles, ready: true, error: null });
            },
            (err) => {
              if (cancelled) return;
              setDrawState({ smiles, ready: true, error: err?.message || "SMILES réactionnel invalide." });
            },
          );
        } else {
          const svgDrawer = new SmilesDrawer.SvgDrawer({
            width: 480,
            height: 300,
            bondThickness: 1.6,
            bondLength: 20,
            fontSizeLarge: 12,
            fontSizeSmall: 8,
            padding: 18,
          });
          SmilesDrawer.parse(
            smiles,
            (tree) => {
              if (cancelled || !localSvgRef.current) return;
              svgDrawer.draw(tree, localSvgRef.current, themeName);
              localSvgRef.current.style.maxWidth = "100%";
              localSvgRef.current.style.height = "auto";
              if (svgRef) svgRef.current = localSvgRef.current;
              setDrawState({ smiles, ready: true, error: null });
            },
            (err) => {
              if (cancelled) return;
              setDrawState({ smiles, ready: true, error: err?.message || "Notation SMILES invalide." });
            },
          );
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setDrawState({
          smiles,
          ready: true,
          error: err instanceof Error ? err.message : "Chargement SmilesDrawer impossible.",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [smiles, streaming, svgRef]);

  const active = drawState && drawState.smiles === smiles ? drawState : null;
  const loading = !active?.ready;

  if (parseErr) {
    throw new Error(parseErr);
  }
  if (active?.error) {
    throw new Error(active.error);
  }

  return (
    <div className={styles.svgFrame} style={{ flexDirection: "column", gap: 6 }}>
      {loading && (
        <span className={styles.noteCaption}>Dessin de la structure moléculaire…</span>
      )}
      <svg
        ref={localSvgRef}
        id={`mol-${reactId}`}
        role="img"
        aria-label={parsed?.title || `Molécule ${smiles}`}
        style={{ width: "100%", maxWidth: 480, height: "auto", minHeight: loading ? 120 : undefined }}
      />
      {parsed?.note && <p className={styles.noteCaption}>{parsed.note}</p>}
    </div>
  );
}
