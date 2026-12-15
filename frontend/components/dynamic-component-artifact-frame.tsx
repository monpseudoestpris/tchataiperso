"use client";

import { LoaderCircle, Send, Sparkles, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import {
  errorMessage,
  streamComponentArtifactUi,
  type DynamicComponentDetail,
} from "@/lib/api";
import {
  injectArtifactInspectorHtml,
  type PickedArtifactElement,
} from "@/lib/artifacts";
import { injectSandboxStorageShim } from "@/lib/code-canvas";
import { ArtifactPreviewToolbar, type ArtifactViewport } from "./artifact-toolbar";
import styles from "./dynamic-component-renderer.module.css";

export function DynamicComponentArtifactFrame({
  componentId,
  componentName,
  initialHtml,
  currentModel,
  iframeRef,
  onEnsureSaved,
  onArtifactUpdated,
}: {
  componentId: string;
  componentName: string;
  initialHtml: string;
  currentModel?: string;
  iframeRef: RefObject<HTMLIFrameElement | null>;
  onEnsureSaved?: () => Promise<DynamicComponentDetail | null>;
  onArtifactUpdated?: (detail: DynamicComponentDetail) => void;
}) {
  const [streamedHtml, setStreamedHtml] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [streamLines, setStreamLines] = useState(0);
  const [promptText, setPromptText] = useState("");
  const [streamError, setStreamError] = useState<string | null>(null);
  const [viewport, setViewport] = useState<ArtifactViewport>("desktop");
  const [inspectorActive, setInspectorActive] = useState(false);
  const [pickedElement, setPickedElement] = useState<PickedArtifactElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const effectiveHtml = streamedHtml ?? initialHtml;

  useEffect(() => {
    function onPickMessage(ev: MessageEvent) {
      const iframeWin = iframeRef.current?.contentWindow;
      if (!iframeWin || ev.source !== iframeWin) return;
      const d = ev.data as { type?: string; payload?: PickedArtifactElement } | null;
      if (d?.type === "CLAIR_ARTIFACT_PICK" && d.payload) {
        setInspectorActive(false);
        setPickedElement(d.payload);
      }
    }
    window.addEventListener("message", onPickMessage);
    return () => window.removeEventListener("message", onPickMessage);
  }, [iframeRef]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  async function runArtifactStream(
    notes: string,
    targetEl?: PickedArtifactElement | null,
  ) {
    setStreamError(null);
    let targetId = componentId;
    if (!targetId && onEnsureSaved) {
      const saved = await onEnsureSaved();
      if (!saved) return;
      targetId = saved.id;
    }
    if (!targetId) return;

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setStreaming(true);
    setStreamLines(0);

    try {
      await streamComponentArtifactUi(
        targetId,
        {
          design_notes: notes,
          picked_selector: targetEl?.selector ?? "",
          picked_html: targetEl?.htmlSnippet ?? "",
          model: currentModel,
        },
        {
          onChunk: (_delta, accumulated) => {
            // Ne jamais réinjecter srcDoc à chaque chunk : on met seulement à jour le compteur
            // de lignes pour éviter le clignotement continu de l'iframe pendant la génération.
            const nextLines = accumulated ? accumulated.split("\n").length : 0;
            setStreamLines(prev => (prev === nextLines ? prev : nextLines));
          },
          onDone: (detail) => {
            setStreamedHtml(detail.custom_html || "");
            onArtifactUpdated?.(detail);
          },
          onError: (detail) => {
            setStreamError(detail);
          },
        },
        ctrl.signal,
      );
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        setStreamError(errorMessage(err));
      }
    } finally {
      setStreaming(false);
      setStreamLines(0);
    }
  }

  function handleFormSubmit(ev: FormEvent) {
    ev.preventDefault();
    if (streaming) return;
    void runArtifactStream(promptText.trim(), pickedElement);
    setPromptText("");
    setPickedElement(null);
  }

  const renderedSrcDoc = useMemo(
    () => (effectiveHtml ? injectArtifactInspectorHtml(injectSandboxStorageShim(effectiveHtml)) : ""),
    [effectiveHtml],
  );

  return (
    <div className={styles.panelCard} style={{ padding: 0, overflow: "hidden" }}>
      <form
        onSubmit={handleFormSubmit}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
          padding: "10px 14px",
          borderBottom: "1px solid var(--border-subtle)",
          background: "var(--bg-subtle)",
        }}
      >
        <Sparkles size={15} style={{ color: "var(--comp-accent, var(--action-bg))", flexShrink: 0 }} />
        <input
          type="text"
          className={styles.input}
          style={{ flex: 1, minWidth: 220 }}
          placeholder={
            effectiveHtml
              ? "Faire évoluer cet Artifact UI en direct (ex: passe en 3 colonnes, ajoute une jauge circulaire…)"
              : "Décrivez la mise en page souhaitée puis lancez la création en direct…"
          }
          value={promptText}
          onChange={(ev) => setPromptText(ev.target.value)}
        />
        {streaming ? (
          <button
            type="button"
            className={styles.btn}
            onClick={() => abortRef.current?.abort()}
          >
            <Square size={12} fill="currentColor" />
            <span>Stopper</span>
          </button>
        ) : (
          <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`}>
            <Send size={13} />
            <span>{effectiveHtml ? "Affiner en direct" : "Générer l'Artifact UI"}</span>
          </button>
        )}
      </form>

      {streamError && (
        <div
          style={{
            padding: "8px 14px",
            fontSize: 12.5,
            color: "var(--status-danger)",
            borderBottom: "1px solid var(--border-subtle)",
          }}
          role="alert"
        >
          {streamError}
        </div>
      )}

      {renderedSrcDoc ? (
        <>
          <ArtifactPreviewToolbar
            viewport={viewport}
            onChangeViewport={setViewport}
            inspectorActive={inspectorActive}
            onToggleInspector={setInspectorActive}
            pickedElement={pickedElement}
            onClearPickedElement={() => setPickedElement(null)}
            onSubmitElementEdit={(instruction, el) => {
              void runArtifactStream(instruction, el);
            }}
            iframeRef={iframeRef}
          />
          {streaming && (
            <div
              role="status"
              aria-live="polite"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 14px",
                fontSize: 12.5,
                color: "var(--ink-secondary)",
                background: "var(--bg-subtle)",
                borderBottom: "1px solid var(--border-subtle)",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              <LoaderCircle size={14} className={styles.spin} />
              <span>
                Mise à jour de l&apos;Artifact UI en cours
                {streamLines > 0 ? ` (${streamLines} lignes)` : ""}… L&apos;aperçu s&apos;actualisera dès la fin sans clignotement.
              </span>
            </div>
          )}
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              background: viewport === "desktop" ? "transparent" : "var(--bg-subtle)",
              padding: viewport === "desktop" ? 0 : 14,
            }}
          >
            <iframe
              ref={iframeRef}
              title={`Aperçu isolé ${componentName}`}
              className={styles.sandboxFrame}
              style={
                viewport === "desktop"
                  ? { width: "100%", border: "none", borderRadius: 0 }
                  : {
                      width: viewport === "tablet" ? 768 : 390,
                      maxWidth: "100%",
                    }
              }
              sandbox="allow-scripts allow-forms allow-modals allow-downloads"
              srcDoc={renderedSrcDoc}
            />
          </div>
        </>
      ) : (
        <div style={{ padding: 28, textAlign: "center", color: "var(--ink-muted)", fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
          {streaming ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <LoaderCircle size={16} className={styles.spin} />
              Construction de votre Artifact UI sur-mesure en direct
              {streamLines > 0 ? ` (${streamLines} lignes)` : ""}…
            </span>
          ) : (
            "Cliquez sur « Générer l'Artifact UI » ci-dessus pour voir la page dédiée du composant se construire en temps réel."
          )}
        </div>
      )}
    </div>
  );
}
