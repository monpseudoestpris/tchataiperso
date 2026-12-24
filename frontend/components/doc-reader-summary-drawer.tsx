"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  Check,
  Copy,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";

import {
  fetchSameOriginPdfAsFile,
  summarizeLibraryDoc,
  summarizeRawTextDoc,
  summarizeUploadedDoc,
  type DocSummaryMode,
  type DocSummaryResponse,
  type PdfMetaResponse,
} from "@/lib/doc-reader-api";
import { safeGetStorageItem, safeSetStorageItem } from "@/lib/safe-storage";
import styles from "./document-reader-panel.module.css";

export interface SummaryDocTarget {
  docId: string;
  source: "library" | "local" | "external";
  name: string;
  ext: string;
  root?: string;
  path?: string;
  file?: File;
  pdfUrl?: string | null;
  text?: string | null;
}

export interface DocReaderSummaryDrawerProps {
  doc: SummaryDocTarget;
  pdfMeta: PdfMetaResponse | null;
  pdfHashPage: number | null;
  isOffline: boolean;
  onClose: () => void;
}

const MAX_CACHE_ENTRIES = 25;
const MAX_PDF_SUMMARY_SPAN = 80;
const DEFAULT_PDF_SUMMARY_SPAN = 40;
const SUMMARY_STORAGE_KEY = "clair_doc_reader_summary_cache_v1";

interface LastDocSummaryState {
  mode: DocSummaryMode;
  pageStart: number;
  pageEnd: number;
  focus: string;
  selectedChapter: string;
  result: DocSummaryResponse;
}

const _summaryCache = new Map<string, DocSummaryResponse>();
const _lastStateByDoc = new Map<string, LastDocSummaryState>();
const _lastStateByDocMode = new Map<string, LastDocSummaryState>();
let _storageHydrated = false;

function hydrateSummaryStorage(): void {
  if (_storageHydrated) return;
  _storageHydrated = true;
  const raw = safeGetStorageItem(SUMMARY_STORAGE_KEY);
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as {
      entries?: Array<[string, DocSummaryResponse]>;
      lastByDoc?: Array<[string, LastDocSummaryState]>;
      lastByDocMode?: Array<[string, LastDocSummaryState]>;
    };
    if (Array.isArray(parsed?.entries)) {
      for (const item of parsed.entries.slice(-MAX_CACHE_ENTRIES)) {
        if (Array.isArray(item) && typeof item[0] === "string" && item[1]?.content_markdown) {
          _summaryCache.set(item[0], item[1]);
        }
      }
    }
    if (Array.isArray(parsed?.lastByDoc)) {
      for (const item of parsed.lastByDoc.slice(-MAX_CACHE_ENTRIES)) {
        if (Array.isArray(item) && typeof item[0] === "string" && item[1]?.result?.content_markdown) {
          _lastStateByDoc.set(item[0], item[1]);
        }
      }
    }
    if (Array.isArray(parsed?.lastByDocMode)) {
      for (const item of parsed.lastByDocMode.slice(-(MAX_CACHE_ENTRIES * 2))) {
        if (Array.isArray(item) && typeof item[0] === "string" && item[1]?.result?.content_markdown) {
          _lastStateByDocMode.set(item[0], item[1]);
        }
      }
    }
  } catch {
    // ignore corrupted local storage payload
  }
}

function persistSummaryStorage(): void {
  const payload = {
    entries: Array.from(_summaryCache.entries()).slice(-MAX_CACHE_ENTRIES),
    lastByDoc: Array.from(_lastStateByDoc.entries()).slice(-MAX_CACHE_ENTRIES),
    lastByDocMode: Array.from(_lastStateByDocMode.entries()).slice(-(MAX_CACHE_ENTRIES * 2)),
  };
  safeSetStorageItem(SUMMARY_STORAGE_KEY, JSON.stringify(payload));
}

function saveSummaryEntry(
  cacheId: string,
  docId: string,
  state: LastDocSummaryState,
): void {
  hydrateSummaryStorage();
  if (_summaryCache.size >= MAX_CACHE_ENTRIES && !_summaryCache.has(cacheId)) {
    const first = Array.from(_summaryCache.entries())[0];
    if (first) _summaryCache.delete(first[0]);
  }
  _summaryCache.set(cacheId, state.result);

  if (_lastStateByDoc.size >= MAX_CACHE_ENTRIES && !_lastStateByDoc.has(docId)) {
    const firstDoc = Array.from(_lastStateByDoc.entries())[0];
    if (firstDoc) _lastStateByDoc.delete(firstDoc[0]);
  }
  _lastStateByDoc.set(docId, state);

  const docModeId = `${docId}|${state.mode}`;
  if (_lastStateByDocMode.size >= MAX_CACHE_ENTRIES * 2 && !_lastStateByDocMode.has(docModeId)) {
    const firstDocMode = Array.from(_lastStateByDocMode.entries())[0];
    if (firstDocMode) _lastStateByDocMode.delete(firstDocMode[0]);
  }
  _lastStateByDocMode.set(docModeId, state);
  persistSummaryStorage();
}

function getCachedSummary(cacheId: string): DocSummaryResponse | undefined {
  hydrateSummaryStorage();
  return _summaryCache.get(cacheId);
}

function getLastDocSummary(docId: string): LastDocSummaryState | undefined {
  hydrateSummaryStorage();
  return _lastStateByDoc.get(docId);
}

function getLastDocSummaryForMode(docId: string, mode: DocSummaryMode): LastDocSummaryState | undefined {
  hydrateSummaryStorage();
  return _lastStateByDocMode.get(`${docId}|${mode}`);
}

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function shortModelLabel(model: string): string {
  const clean = (model || "").trim();
  if (!clean) return "Modèle rapide";
  const slashIdx = clean.lastIndexOf("/");
  return slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean;
}

/**
 * Panneau latéral Sprout « Résumé & Analyse IA » pour `DocumentReaderPanel`.
 * Extrait rapidement le texte côté backend (sans OCR) et appelle le modèle rapide configuré.
 */
export function DocReaderSummaryDrawer({
  doc,
  pdfMeta,
  pdfHashPage,
  isOffline,
  onClose,
}: DocReaderSummaryDrawerProps) {
  const initialSaved = useMemo(() => getLastDocSummary(doc.docId), [doc.docId]);

  const [mode, setMode] = useState<DocSummaryMode>(() => initialSaved?.mode ?? "summary");
  const [focus, setFocus] = useState(() => initialSaved?.focus ?? "");
  const [pageStart, setPageStart] = useState<number>(() => initialSaved?.pageStart ?? (pdfHashPage || 1));
  const [pageEnd, setPageEnd] = useState<number>(
    () =>
      initialSaved?.pageEnd ??
      (pdfMeta
        ? Math.min(pdfMeta.page_count, (pdfHashPage || 1) + DEFAULT_PDF_SUMMARY_SPAN - 1)
        : DEFAULT_PDF_SUMMARY_SPAN),
  );
  const [selectedChapter, setSelectedChapter] = useState(() => initialSaved?.selectedChapter ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DocSummaryResponse | null>(() => initialSaved?.result ?? null);
  const [copied, setCopied] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const isMultiPagePdf = Boolean(doc.ext === "pdf" && pdfMeta && pdfMeta.page_count > 1);
  const isGiantPdf = Boolean(pdfMeta && pdfMeta.page_count > MAX_PDF_SUMMARY_SPAN);

  const buildCacheId = useCallback(
    (m: DocSummaryMode, ps: number, pe: number, f: string) =>
      `${doc.docId}|${m}|${isMultiPagePdf ? `${ps}-${pe}` : "all"}|${f.trim().toLowerCase()}`,
    [doc.docId, isMultiPagePdf],
  );

  const runSummary = useCallback(
    async (opts?: { mode?: DocSummaryMode; pageStart?: number; pageEnd?: number; focus?: string; force?: boolean }) => {
      if (isOffline) {
        setError("Résumé IA indisponible en Mode Hors-Ligne.");
        return;
      }

      const targetMode = opts?.mode ?? mode;
      const targetStart = Math.max(1, opts?.pageStart ?? pageStart);
      const rawEnd = opts?.pageEnd ?? pageEnd;
      const maxAllowedEnd = pdfMeta
        ? Math.min(pdfMeta.page_count, targetStart + MAX_PDF_SUMMARY_SPAN - 1)
        : targetStart + MAX_PDF_SUMMARY_SPAN - 1;
      const targetEnd = Math.max(targetStart, Math.min(rawEnd, maxAllowedEnd));
      const targetFocus = (opts?.focus ?? focus).trim();
      const cacheId = buildCacheId(targetMode, targetStart, targetEnd, targetFocus);

      if (!opts?.force) {
        const cached = getCachedSummary(cacheId);
        if (cached) {
          setError(null);
          setResult(cached);
          saveSummaryEntry(cacheId, doc.docId, {
            mode: targetMode,
            pageStart: targetStart,
            pageEnd: targetEnd,
            focus: targetFocus,
            selectedChapter,
            result: cached,
          });
          return;
        }
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);

      try {
        let data: DocSummaryResponse;
        if (doc.source === "library" && doc.root && doc.path) {
          data = await summarizeLibraryDoc(
            {
              root: doc.root,
              path: doc.path,
              mode: targetMode,
              ...(isMultiPagePdf ? { page_start: targetStart, page_end: targetEnd } : {}),
              ...(targetFocus ? { focus: targetFocus } : {}),
            },
            controller.signal,
          );
        } else if (doc.source === "local" && doc.file) {
          data = await summarizeUploadedDoc(
            {
              file: doc.file,
              mode: targetMode,
              ...(doc.ext === "pdf" ? { page_start: targetStart, page_end: targetEnd } : {}),
              ...(targetFocus ? { focus: targetFocus } : {}),
            },
            controller.signal,
          );
        } else if (doc.source === "external" && doc.text && doc.text.trim()) {
          data = await summarizeRawTextDoc(
            {
              title: doc.name,
              text: doc.text.slice(0, 120_000),
              mode: targetMode,
              ...(targetFocus ? { focus: targetFocus } : {}),
            },
            controller.signal,
          );
        } else if (doc.source === "external" && doc.pdfUrl) {
          const file = await fetchSameOriginPdfAsFile(doc.pdfUrl, doc.name, controller.signal);
          data = await summarizeUploadedDoc(
            {
              file,
              mode: targetMode,
              page_start: targetStart,
              page_end: targetEnd,
              ...(targetFocus ? { focus: targetFocus } : {}),
            },
            controller.signal,
          );
        } else {
          throw new Error("Ce document ne dispose d'aucune source extractible pour le résumé.");
        }

        if (controller.signal.aborted) return;

        saveSummaryEntry(cacheId, doc.docId, {
          mode: targetMode,
          pageStart: targetStart,
          pageEnd: targetEnd,
          focus: targetFocus,
          selectedChapter,
          result: data,
        });
        setResult(data);
      } catch (err) {
        if ((err as Error).name === "AbortError" || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Échec de la génération du résumé.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [buildCacheId, doc, focus, isMultiPagePdf, isOffline, mode, pageEnd, pageStart, pdfMeta, selectedChapter],
  );

  // Restauration du résumé conservé ou auto-lancement sur document standard (<= 80 p.)
  useEffect(() => {
    const start = pdfHashPage || 1;
    const end = pdfMeta
      ? Math.min(pdfMeta.page_count, start + DEFAULT_PDF_SUMMARY_SPAN - 1)
      : DEFAULT_PDF_SUMMARY_SPAN;
    const timer = window.setTimeout(() => {
      setError(null);
      const saved = getLastDocSummary(doc.docId);
      if (saved) {
        setMode(saved.mode);
        setPageStart(saved.pageStart);
        setPageEnd(saved.pageEnd);
        setFocus(saved.focus);
        setSelectedChapter(saved.selectedChapter);
        setResult(saved.result);
        return;
      }

      setPageStart(start);
      setPageEnd(end);
      setSelectedChapter("");
      setFocus("");
      setMode("summary");
      setResult(null);
      if (!isOffline && !isGiantPdf) {
        void runSummary({ mode: "summary", pageStart: start, pageEnd: end, focus: "" });
      }
    }, 0);

    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
    // Intentionnellement déclenché uniquement sur changement de document / métadonnées PDF
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.docId, pdfMeta?.page_count]);

  const handleSwitchMode = useCallback(
    (nextMode: DocSummaryMode) => {
      setMode(nextMode);
      setError(null);
      const exactId = buildCacheId(nextMode, pageStart, pageEnd, focus);
      const exactHit = getCachedSummary(exactId);
      if (exactHit) {
        setResult(exactHit);
        saveSummaryEntry(exactId, doc.docId, {
          mode: nextMode,
          pageStart,
          pageEnd,
          focus,
          selectedChapter,
          result: exactHit,
        });
        return;
      }
      const savedForMode = getLastDocSummaryForMode(doc.docId, nextMode);
      if (savedForMode) {
        setPageStart(savedForMode.pageStart);
        setPageEnd(savedForMode.pageEnd);
        setFocus(savedForMode.focus);
        setSelectedChapter(savedForMode.selectedChapter);
        setResult(savedForMode.result);
        const savedId = buildCacheId(nextMode, savedForMode.pageStart, savedForMode.pageEnd, savedForMode.focus);
        saveSummaryEntry(savedId, doc.docId, savedForMode);
        return;
      }
      if (!isOffline) {
        void runSummary({ mode: nextMode });
      } else {
        setResult(null);
      }
    },
    [buildCacheId, doc.docId, focus, isOffline, pageEnd, pageStart, runSummary, selectedChapter],
  );

  const handleCopy = useCallback(async () => {
    if (!result?.content_markdown || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(result.content_markdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  }, [result]);

  const scopeBadge = useMemo(() => {
    if (!result) return null;
    if (result.page_start && result.page_end && result.page_count) {
      return `p. ${result.page_start}–${result.page_end} / ${result.page_count}`;
    }
    return `${result.char_count.toLocaleString("fr-FR")} car.`;
  }, [result]);

  return (
    <aside className={styles.summaryDrawer} aria-label="Résumé et analyse IA du document">
      <div className={styles.summaryHead}>
        <div className={styles.summaryTitleRow}>
          <Sparkles size={14} />
          <strong>Résumé &amp; Analyse IA</strong>
          <button
            type="button"
            className={styles.toolBtn}
            style={{ marginLeft: "auto", padding: "3px 6px" }}
            title="Fermer le panneau Résumé IA"
            onClick={() => {
              abortRef.current?.abort();
              onClose();
            }}
          >
            <X size={13} />
          </button>
        </div>

        <div className={styles.summaryModeRow} role="tablist" aria-label="Mode de synthèse">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "summary"}
            className={`${styles.toolBtn} ${mode === "summary" ? styles.toolBtnActive : ""}`}
            style={{ flex: 1, justifyContent: "center" }}
            disabled={loading}
            onClick={() => handleSwitchMode("summary")}
          >
            Résumé rapide
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "analysis"}
            className={`${styles.toolBtn} ${mode === "analysis" ? styles.toolBtnActive : ""}`}
            style={{ flex: 1, justifyContent: "center" }}
            disabled={loading}
            onClick={() => handleSwitchMode("analysis")}
          >
            Analyse
          </button>
        </div>

        {isMultiPagePdf && pdfMeta && (
          <div className={styles.summaryRangeBox}>
            {pdfMeta.outline.length > 0 && (
              <select
                aria-label="Choisir un chapitre à résumer"
                className={styles.inlineInput}
                value={selectedChapter}
                onChange={(e) => {
                  const chosen = pdfMeta.outline.find((o) => o.title === e.target.value);
                  if (chosen) {
                    setSelectedChapter(chosen.title);
                    setPageStart(chosen.page);
                    setPageEnd(Math.min(chosen.end_page, chosen.page + MAX_PDF_SUMMARY_SPAN - 1));
                  } else {
                    setSelectedChapter("");
                  }
                }}
              >
                <option value="">Chapitre (optionnel)…</option>
                {pdfMeta.outline.map((item, idx) => (
                  <option key={`sum-out-${idx}-${item.page}`} value={item.title}>
                    p.{item.page} · {item.title.slice(0, 44)}
                  </option>
                ))}
              </select>
            )}
            <div className={styles.inlineCardRow}>
              <span className={styles.docMeta}>Pages</span>
              <input
                type="number"
                aria-label="Page de début"
                min={1}
                max={pdfMeta.page_count}
                className={styles.findInput}
                style={{ width: 64 }}
                value={pageStart}
                onChange={(e) => setPageStart(Math.max(1, Number(e.target.value) || 1))}
              />
              <span className={styles.docMeta}>à</span>
              <input
                type="number"
                aria-label="Page de fin"
                min={pageStart}
                max={Math.min(pdfMeta.page_count, pageStart + MAX_PDF_SUMMARY_SPAN - 1)}
                className={styles.findInput}
                style={{ width: 64 }}
                value={pageEnd}
                onChange={(e) => setPageEnd(Math.max(pageStart, Number(e.target.value) || pageStart))}
              />
              <span className={styles.docMeta}>/ {pdfMeta.page_count}</span>
            </div>
          </div>
        )}

        <form
          className={styles.summaryFocusForm}
          onSubmit={(e) => {
            e.preventDefault();
            void runSummary({ force: true });
          }}
        >
          <input
            type="text"
            className={styles.inlineInput}
            placeholder="Angle ou question précise (optionnel)…"
            maxLength={300}
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
          />
          <button
            type="submit"
            className={`${styles.toolBtn} ${styles.toolBtnActive}`}
            disabled={loading || isOffline}
            title={isOffline ? "Indisponible en Mode Hors-Ligne" : "Lancer l'extraction rapide et la synthèse"}
          >
            {loading ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            <span>{result ? "Relancer" : mode === "analysis" ? "Analyser" : "Résumer"}</span>
          </button>
        </form>
      </div>

      <div className={styles.summaryBody}>
        {loading ? (
          <div className={styles.summaryEmpty}>
            <LoaderCircle size={22} className="animate-spin" />
            <span>Extraction rapide du texte et synthèse en cours…</span>
            <button
              type="button"
              className={styles.toolBtn}
              onClick={() => {
                abortRef.current?.abort();
                setLoading(false);
              }}
            >
              Annuler
            </button>
          </div>
        ) : error ? (
          <div className={styles.errorState} style={{ padding: 16 }}>
            <AlertTriangle size={20} />
            <span style={{ fontSize: "0.82rem" }}>{error}</span>
          </div>
        ) : result ? (
          <>
            <div className={styles.summaryMetaRow}>
              <span className={styles.summaryBadge}>{shortModelLabel(result.model)}</span>
              {scopeBadge && <span className={styles.summaryBadge}>{scopeBadge}</span>}
              <span className={styles.summaryBadge}>
                ext. {formatDurationMs(result.extract_ms)} · IA {formatDurationMs(result.llm_ms)}
              </span>
              {result.truncated && (
                <span className={styles.summaryBadge} title="Texte borné aux premiers 120 000 caractères">
                  tronqué
                </span>
              )}
              <button
                type="button"
                className={styles.toolBtn}
                style={{ marginLeft: "auto", padding: "3px 7px" }}
                onClick={() => void handleCopy()}
              >
                {copied ? <Check size={12} /> : <Copy size={12} />}
                <span>{copied ? "Copié" : "Copier"}</span>
              </button>
            </div>
            <div className={styles.summaryMarkdown}>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{result.content_markdown}</ReactMarkdown>
            </div>
          </>
        ) : isOffline ? (
          <div className={styles.summaryEmpty}>
            <AlertTriangle size={20} />
            <span>Mode Hors-Ligne actif : le résumé IA nécessite une connexion au fournisseur LLM.</span>
          </div>
        ) : (
          <div className={styles.summaryEmpty}>
            <Sparkles size={20} />
            <span>
              {isGiantPdf
                ? `Ce PDF compte ${pdfMeta?.page_count.toLocaleString("fr-FR")} pages. Choisissez un chapitre ou une plage de pages ci-dessus puis cliquez sur Résumer.`
                : "Cliquez sur Résumer ou Analyser pour obtenir une synthèse rapide de ce document."}
            </span>
          </div>
        )}
      </div>
    </aside>
  );
}
