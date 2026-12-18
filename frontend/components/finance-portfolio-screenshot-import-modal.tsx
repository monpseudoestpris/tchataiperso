"use client";

import { AlertTriangle, Camera, Check, ChevronDown, ChevronRight, ClipboardPaste, FileText, ImagePlus, LoaderCircle, Plus, Trash2, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  ACCOUNT_TYPE_LABELS,
  analyzePortfolioScreenshots,
  bulkImportPortfolioHoldings,
  createPortfolio,
  parseFrenchNumber,
  type PortfolioAccountType,
  type PortfolioAssetType,
  type PortfolioMeta,
  type ScreenshotResolutionStatus,
} from "@/lib/api";
import type { PortfolioImportSourceSummary } from "@/lib/finance-portfolio-api";
import {
  classifyPortfolioImportFile,
  computeImportRowValuation,
  computePortfolioImportTotals,
  extractClipboardImageFiles,
  MAX_PORTFOLIO_IMPORT_FILES,
  MAX_PORTFOLIO_RAW_TEXT_CHARS,
  mergeExtractedPortfolioRows,
  type PortfolioImportEditableRow,
  type PortfolioImportFileKind,
} from "@/lib/finance-portfolio-import-helpers";

import styles from "./finance-portfolio-screenshot-import-modal.module.css";

type EditableRow = PortfolioImportEditableRow;

type StagedSourceFile = {
  id: string;
  file: File;
  kind: PortfolioImportFileKind;
  previewUrl: string | null;
};

type Props = {
  open: boolean;
  portfolios: PortfolioMeta[];
  defaultPortfolioId: string;
  onClose: () => void;
  onImported: (targetPortfolioId: string) => Promise<void> | void;
};

const MAX_FILES = MAX_PORTFOLIO_IMPORT_FILES;
const ACCOUNT_TYPE_OPTIONS: readonly PortfolioAccountType[] = [
  "pea",
  "cto",
  "assurance_vie",
  "per",
  "pee",
  "compte_bancaire",
  "autre",
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function statusBadge(status: ScreenshotResolutionStatus) {
  if (status === "matched") return <span className={styles.badgeMatched}>Reconnu</span>;
  if (status === "ambiguous") return <span className={styles.badgeAmbiguous}>À vérifier</span>;
  return <span className={styles.badgeUnresolved}>Manuel</span>;
}

function kindBadgeLabel(kind: PortfolioImportFileKind): string {
  if (kind === "pdf") return "PDF";
  if (kind === "docx") return "DOCX";
  if (kind === "doc") return "DOC";
  if (kind === "spreadsheet") return "EXCEL";
  if (kind === "text") return "TXT/CSV";
  return "IMG";
}

export function FinancePortfolioScreenshotImportModal({
  open,
  portfolios,
  defaultPortfolioId,
  onClose,
  onImported,
}: Props) {
  const [stagedFiles, setStagedFiles] = useState<StagedSourceFile[]>([]);
  const [rawText, setRawText] = useState<string>("");
  const [dragActive, setDragActive] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [sourcesSummary, setSourcesSummary] = useState<PortfolioImportSourceSummary[]>([]);
  const [rows, setRows] = useState<EditableRow[]>([]);
  const [hasAnalyzed, setHasAnalyzed] = useState(false);
  const [showAddSources, setShowAddSources] = useState(true);

  const [destinationMode, setDestinationMode] = useState<"existing" | "new">("new");
  const [selectedPocketId, setSelectedPocketId] = useState<string>(() => {
    if (defaultPortfolioId && defaultPortfolioId !== "all") return defaultPortfolioId;
    return portfolios[0]?.id ?? "";
  });
  const [newPocketName, setNewPocketName] = useState<string>("Mon PEA");
  const [newPocketType, setNewPocketType] = useState<PortfolioAccountType>("pea");
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [detectedCash, setDetectedCash] = useState<number | null>(null);
  const [detectedCashCurrency, setDetectedCashCurrency] = useState<string>("EUR");
  const [applyDetectedCash, setApplyDetectedCash] = useState<boolean>(true);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  const revokeUrl = useCallback((url: string | null) => {
    if (!url) return;
    previewUrlsRef.current.delete(url);
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      urls.forEach(u => {
        try {
          URL.revokeObjectURL(u);
        } catch {
          /* ignore */
        }
      });
      urls.clear();
    };
  }, []);

  const appendFiles = useCallback((incoming: File[]) => {
    setError(null);
    const validEntries: StagedSourceFile[] = [];
    for (const f of incoming) {
      const check = classifyPortfolioImportFile(f);
      if (!check.ok) {
        setError(check.error);
        continue;
      }
      let previewUrl: string | null = null;
      if (check.kind === "image" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        previewUrl = URL.createObjectURL(f);
        previewUrlsRef.current.add(previewUrl);
      }
      validEntries.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file: f,
        kind: check.kind,
        previewUrl,
      });
    }
    if (validEntries.length === 0) return;
    setShowAddSources(true);
    setStagedFiles(prev => {
      const merged = [...prev, ...validEntries];
      if (merged.length > MAX_FILES) {
        setError(`Maximum ${MAX_FILES} fichiers par analyse.`);
        const overflow = merged.slice(MAX_FILES);
        overflow.forEach(item => revokeUrl(item.previewUrl));
        return merged.slice(0, MAX_FILES);
      }
      return merged;
    });
  }, [revokeUrl]);

  const removeStagedFile = useCallback((id: string) => {
    setStagedFiles(prev => {
      const target = prev.find(it => it.id === id);
      if (target) revokeUrl(target.previewUrl);
      return prev.filter(it => it.id !== id);
    });
  }, [revokeUrl]);

  const clearStagedFiles = useCallback(() => {
    setStagedFiles(prev => {
      prev.forEach(it => revokeUrl(it.previewUrl));
      return [];
    });
  }, [revokeUrl]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.code === "Escape" && !analyzing && !importing) {
        onClose();
      }
    };
    const onPaste = (ev: ClipboardEvent) => {
      const pastedImages = extractClipboardImageFiles(ev.clipboardData);
      if (pastedImages.length > 0) {
        ev.preventDefault();
        appendFiles(pastedImages);
        return;
      }
      const target = ev.target as HTMLElement | null;
      const isEditableField =
        target != null &&
        (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable);
      if (!isEditableField) {
        const pastedText = ev.clipboardData?.getData("text/plain")?.trim() || "";
        if (pastedText) {
          ev.preventDefault();
          setShowAddSources(true);
          setRawText(prev => {
            const next = prev.trim() ? `${prev.trim()}\n\n${pastedText}` : pastedText;
            return next.slice(0, MAX_PORTFOLIO_RAW_TEXT_CHARS);
          });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
    };
  }, [open, analyzing, importing, onClose, appendFiles]);

  if (!open) return null;

  const effectivePocketId =
    portfolios.some(p => p.id === selectedPocketId) ? selectedPocketId : (portfolios[0]?.id ?? "");

  const hasSources = stagedFiles.length > 0 || rawText.trim().length > 0;

  const handleAnalyze = async (mergeMode: "append" | "replace" = "append") => {
    if (!hasSources || analyzing) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setAnalyzing(true);
    setError(null);
    try {
      const targetId = destinationMode === "existing" ? effectivePocketId : "";
      const res = await analyzePortfolioScreenshots(
        stagedFiles.map(s => s.file),
        targetId,
        ctrl.signal,
        rawText,
      );
      if (ctrl.signal.aborted) return;

      setWarnings(res.warnings || []);
      if (res.sources_summary?.length) {
        setSourcesSummary(prev =>
          mergeMode === "replace" ? res.sources_summary || [] : [...prev, ...(res.sources_summary || [])],
        );
      }
      if (res.detected_account_type) {
        setNewPocketType(res.detected_account_type);
      }
      if (res.detected_account_name) {
        setNewPocketName(res.detected_account_name);
      } else if (res.detected_account_type) {
        setNewPocketName(`Mon ${ACCOUNT_TYPE_LABELS[res.detected_account_type] || "Portefeuille"}`);
      }
      if (res.detected_cash_balance != null) {
        setDetectedCash(res.detected_cash_balance);
        setDetectedCashCurrency(res.detected_cash_currency || "EUR");
        setApplyDetectedCash(true);
      }

      setRows(prev => mergeExtractedPortfolioRows(prev, res.items, mergeMode));
      setHasAnalyzed(true);
      // Libère les sources déjà traitées et replie la zone d'ajout pour donner toute la place au tableau des résultats.
      clearStagedFiles();
      setRawText("");
      if (res.items.length > 0) {
        setShowAddSources(false);
      }
      if (res.items.length === 0) {
        setError("Aucune ligne de titres détectée dans ces sources. Vérifiez que le tableau des positions est bien lisible.");
      }
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Échec de l'analyse des sources.");
    } finally {
      if (!ctrl.signal.aborted) setAnalyzing(false);
    }
  };

  const updateRow = (rowId: string, patch: Partial<EditableRow>) => {
    setRows(prev => prev.map(r => (r.rowId === rowId ? { ...r, ...patch } : r)));
  };

  const selectedRows = rows.filter(r => r.selected);
  const importTotals = computePortfolioImportTotals(
    rows,
    detectedCash,
    detectedCashCurrency,
    applyDetectedCash,
  );

  const fmtAmount = (amount: number, currency: string) =>
    `${amount.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

  const handleImport = async () => {
    if (importing) return;
    if (selectedRows.length === 0 && !(applyDetectedCash && detectedCash != null)) {
      setError("Sélectionnez au moins une ligne à importer.");
      return;
    }

    const parsedItems = [];
    for (const r of selectedRows) {
      const qty = parseFrenchNumber(r.quantity);
      if (qty == null || qty <= 0) {
        setError(`Quantité invalide pour « ${r.name || r.symbol || "ligne"} ».`);
        return;
      }
      const avg = r.avgCost.trim() ? parseFrenchNumber(r.avgCost) : null;
      if (r.avgCost.trim() && (avg == null || avg < 0)) {
        setError(`PRU invalide pour « ${r.name || r.symbol || "ligne"} ».`);
        return;
      }
      if (!r.symbol.trim() && !r.isin.trim() && !r.name.trim()) {
        setError("Chaque ligne cochée doit avoir au moins un nom, un ticker ou un ISIN.");
        return;
      }
      const shouldLockManualPrice =
        r.detectedMarketPrice != null &&
        r.detectedMarketPrice > 0 &&
        (r.eodCurrentPrice == null || Boolean(r.priceWarning));

      parsedItems.push({
        symbol: r.symbol.trim().toUpperCase(),
        isin: r.isin.trim().toUpperCase(),
        name: r.name.trim(),
        asset_type: r.assetType,
        quantity: qty,
        avg_cost: avg,
        cost_currency: r.currency.trim().toUpperCase() || "EUR",
        manual_price: shouldLockManualPrice ? r.detectedMarketPrice : null,
        note: r.note,
      });
    }

    setImporting(true);
    setError(null);
    try {
      let targetId = effectivePocketId;
      if (destinationMode === "new" || !targetId) {
        const cleanName = newPocketName.trim() || "Portefeuille importé";
        const created = await createPortfolio({
          name: cleanName,
          account_type: newPocketType,
          currency: detectedCashCurrency || "EUR",
          cash_balance: applyDetectedCash && detectedCash != null ? detectedCash : 0,
        });
        targetId = created.id;
      }

      await bulkImportPortfolioHoldings(targetId, {
        mode: importMode,
        update_cash_balance:
          destinationMode === "existing" && applyDetectedCash && detectedCash != null ? detectedCash : null,
        items: parsedItems,
      });

      await onImported(targetId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'import du portefeuille.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className={styles.backdrop}
      onClick={ev => {
        if (ev.target === ev.currentTarget && !analyzing && !importing) onClose();
      }}
    >
      <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="screenshot-import-title">
        <div className={styles.header}>
          <div className={styles.titleWrap}>
            <Camera size={18} />
            <div>
              <h2 id="screenshot-import-title" className={styles.title}>
                Importer un portefeuille (Captures, Excel, PDF, Word ou texte)
              </h2>
              <p className={styles.subtitle}>
                Empilez plusieurs captures (<span className={styles.kbd}>Ctrl+V</span>), déposez un <strong>Excel (.xlsx/.xls/.ods) / PDF / Word / CSV</strong> ou collez le texte de votre courtier — les analyses se cumulent automatiquement.
              </p>
            </div>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            disabled={analyzing || importing}
            aria-label="Fermer"
          >
            <X size={16} />
          </button>
        </div>

        <div className={styles.body}>
          <div
            style={{
              padding: "8px 12px",
              borderRadius: 8,
              fontSize: "0.78rem",
              marginBottom: 10,
              background: "color-mix(in srgb, var(--warning, #d97706) 10%, transparent)",
              border: "1px solid color-mix(in srgb, var(--warning, #d97706) 30%, transparent)",
            }}
          >
            <strong>Vigilance devises Londres (.LSE) :</strong> vérifiez que vos actions britanniques ne mélangent pas{" "}
            <strong>GBX (pence)</strong> et <strong>GBP (livres sterling = 100 GBX)</strong> avant de valider le PRU.
          </div>
          {hasAnalyzed && rows.length > 0 && !showAddSources ? (
            <button
              type="button"
              className={styles.collapsedSourcesBar}
              onClick={() => setShowAddSources(true)}
            >
              <span className={styles.collapsedSourcesLeft}>
                <Plus size={14} />
                <span>Ajouter d&apos;autres captures, PDF, Word ou texte</span>
                <span className={styles.collapsedSourcesHint}>
                  (ou faites directement <span className={styles.kbd}>Ctrl+V</span>)
                </span>
              </span>
              <ChevronRight size={15} />
            </button>
          ) : (
            <>
              {hasAnalyzed && rows.length > 0 && (
                <div className={styles.sourcesFoldHeader}>
                  <button
                    type="button"
                    className={styles.clearInlineBtn}
                    onClick={() => setShowAddSources(false)}
                  >
                    <ChevronDown size={13} style={{ verticalAlign: "middle", marginRight: 4 }} />
                    Replier la zone d&apos;ajout (agrandir le tableau des résultats)
                  </button>
                </div>
              )}
              <div
                className={`${styles.dropzone} ${dragActive ? styles.dropzoneActive : ""}`}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={ev => {
                  ev.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={ev => {
                  ev.preventDefault();
                  setDragActive(false);
                  if (ev.dataTransfer.files?.length) {
                    appendFiles(Array.from(ev.dataTransfer.files));
                  }
                }}
              >
                <ImagePlus size={22} />
                <div className={styles.dropTitle}>
                  Cliquez pour choisir des fichiers, glissez-déposez, ou faites <span className={styles.kbd}>Ctrl+V</span>
                </div>
                <div className={styles.dropHint}>
                  PNG, JPEG, WebP, Excel (.xlsx, .xlsm, .xls, .ods), PDF, Word (.doc, .docx), TXT, CSV · jusqu&apos;à {MAX_FILES} fichiers simultanés
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf,.pdf,.xlsx,.xlsm,.xls,.ods,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/vnd.oasis.opendocument.spreadsheet,.doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.txt,.csv,.tsv,text/plain,text/csv"
                  multiple
                  hidden
                  onChange={ev => {
                    if (ev.target.files?.length) {
                      appendFiles(Array.from(ev.target.files));
                      ev.target.value = "";
                    }
                  }}
                />
              </div>

              {stagedFiles.length > 0 && (
                <div className={styles.fileGrid}>
                  {stagedFiles.map((item, idx) => (
                    <div key={item.id} className={styles.fileChip}>
                      <span className={styles.fileIndexBadge}>#{idx + 1}</span>
                      {item.previewUrl ? (
                        <img src={item.previewUrl} alt={`Capture ${idx + 1}`} className={styles.fileThumb} />
                      ) : (
                        <span className={styles.fileKindBadge}>
                          <FileText size={10} style={{ marginRight: 3 }} />
                          {kindBadgeLabel(item.kind)}
                        </span>
                      )}
                      <span className={styles.fileName} title={item.file.name}>
                        {item.file.name}
                      </span>
                      <span className={styles.fileSize}>{formatBytes(item.file.size)}</span>
                      <button
                        type="button"
                        className={styles.removeFileBtn}
                        onClick={() => removeStagedFile(item.id)}
                        aria-label={`Retirer ${item.file.name}`}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className={styles.textPasteSection}>
                <div className={styles.textPasteHeader}>
                  <label htmlFor="portfolio-import-raw-text" className={styles.textPasteLabel}>
                    <ClipboardPaste size={13} />
                    <span>Ou copier-coller directement le texte / tableau du portefeuille</span>
                  </label>
                  {rawText.trim().length > 0 && (
                    <button type="button" className={styles.clearInlineBtn} onClick={() => setRawText("")}>
                      Effacer le texte
                    </button>
                  )}
                </div>
                <textarea
                  id="portfolio-import-raw-text"
                  className={styles.textPasteArea}
                  value={rawText}
                  maxLength={MAX_PORTFOLIO_RAW_TEXT_CHARS}
                  onChange={ev => setRawText(ev.target.value)}
                  placeholder="Collez ici les lignes copiées depuis votre courtier (nom, ISIN, ticker, quantité, PRU…), un tableau Excel ou du CSV."
                />
              </div>
            </>
          )}

          {sourcesSummary.length > 0 && (
            <div className={styles.sourcesSummaryBar}>
              <span>Sources analysées ({sourcesSummary.length}) :</span>
              {sourcesSummary.map((src, i) => (
                <span key={`${src.label}-${i}`} className={styles.sourcePill}>
                  #{i + 1} {src.label} · {src.holdings_count} ligne(s)
                </span>
              ))}
              {rows.length > 0 && (
                <button
                  type="button"
                  className={styles.clearInlineBtn}
                  onClick={() => {
                    setRows([]);
                    setSourcesSummary([]);
                    setWarnings([]);
                    setHasAnalyzed(false);
                    setShowAddSources(true);
                  }}
                >
                  Vider l&apos;aperçu
                </button>
              )}
            </div>
          )}

          {error && <div className={styles.errorBox}>{error}</div>}

          {warnings.length > 0 && (
            <div className={styles.warningBox}>
              {warnings.map((w, i) => (
                <div key={i} className={styles.warningLine}>
                  • {w}
                </div>
              ))}
            </div>
          )}

          {hasAnalyzed && rows.length > 0 && (
            <>
              <div className={styles.targetBar}>
                {portfolios.length > 0 && (
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Destination</span>
                    <select
                      className={styles.select}
                      value={destinationMode}
                      onChange={ev => setDestinationMode(ev.target.value === "new" ? "new" : "existing")}
                    >
                      <option value="existing">Poche existante</option>
                      <option value="new">Créer une nouvelle poche</option>
                    </select>
                  </label>
                )}

                {destinationMode === "existing" && portfolios.length > 0 ? (
                  <>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Poche cible</span>
                      <select
                        className={styles.select}
                        value={effectivePocketId}
                        onChange={ev => setSelectedPocketId(ev.target.value)}
                      >
                        {portfolios.map(p => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({ACCOUNT_TYPE_LABELS[p.account_type] || p.account_type})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Mode de fusion</span>
                      <select
                        className={styles.select}
                        value={importMode}
                        onChange={ev => setImportMode(ev.target.value === "replace" ? "replace" : "merge")}
                      >
                        <option value="merge">Fusionner / mettre à jour</option>
                        <option value="replace">Remplacer toute la poche</option>
                      </select>
                    </label>
                  </>
                ) : (
                  <>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Nom de la nouvelle poche</span>
                      <input
                        type="text"
                        className={styles.input}
                        value={newPocketName}
                        onChange={ev => setNewPocketName(ev.target.value)}
                        placeholder="Ex. PEA Boursorama"
                      />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.fieldLabel}>Enveloppe</span>
                      <select
                        className={styles.select}
                        value={newPocketType}
                        onChange={ev => setNewPocketType(ev.target.value as PortfolioAccountType)}
                      >
                        {ACCOUNT_TYPE_OPTIONS.map(k => (
                          <option key={k} value={k}>
                            {ACCOUNT_TYPE_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}

                {detectedCash != null && (
                  <label className={styles.cashToggle}>
                    <input
                      type="checkbox"
                      checked={applyDetectedCash}
                      onChange={ev => setApplyDetectedCash(ev.target.checked)}
                    />
                    <span>
                      Inclure les espèces détectées ({detectedCash.toLocaleString("fr-FR")} {detectedCashCurrency})
                    </span>
                  </label>
                )}
              </div>

              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th style={{ width: 34 }}>
                        <input
                          type="checkbox"
                          checked={selectedRows.length === rows.length && rows.length > 0}
                          onChange={ev => {
                            const checked = ev.target.checked;
                            setRows(prev => prev.map(r => ({ ...r, selected: checked })));
                          }}
                          aria-label="Tout sélectionner"
                        />
                      </th>
                      <th>Statut</th>
                      <th className={styles.nameCol}>Nom</th>
                      <th style={{ width: 96 }}>Ticker</th>
                      <th style={{ width: 120 }}>ISIN</th>
                      <th style={{ width: 82 }}>Type</th>
                      <th style={{ width: 84 }}>Quantité</th>
                      <th style={{ width: 82 }}>PRU</th>
                      <th style={{ textAlign: "right", width: 92 }}>Cours</th>
                      <th style={{ width: 58 }}>Dev.</th>
                      <th style={{ textAlign: "right", width: 116 }}>Valeur (cours)</th>
                      <th style={{ width: 32 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(r => {
                      const rowVal = computeImportRowValuation(r);
                      const rowCurrency = r.currency.trim().toUpperCase() || "EUR";
                      return (
                      <tr key={r.rowId} className={r.priceWarning ? styles.rowPriceWarning : undefined}>
                        <td>
                          <input
                            type="checkbox"
                            checked={r.selected}
                            onChange={ev => updateRow(r.rowId, { selected: ev.target.checked })}
                          />
                        </td>
                        <td>
                          <div className={styles.statusCellStack}>
                            {statusBadge(r.resolutionStatus)}
                            {r.priceWarning && (
                              <span
                                className={styles.priceWarnBadge}
                                title={r.priceWarning}
                              >
                                <AlertTriangle size={11} />
                                {r.priceGapPct != null
                                  ? `Écart ${r.priceGapPct > 0 ? "+" : ""}${Math.round(r.priceGapPct)} %`
                                  : "Écart cours"}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className={styles.nameCol}>
                          <input
                            type="text"
                            className={styles.cellInput}
                            value={r.name}
                            title={r.name}
                            onChange={ev => updateRow(r.rowId, { name: ev.target.value })}
                          />
                          {r.priceWarning && (
                            <div className={styles.rowPriceWarningHint} title={r.priceWarning}>
                              {r.eodCurrentPrice != null
                                ? `EOD : ${fmtAmount(r.eodCurrentPrice, rowCurrency)}${
                                    r.detectedMarketPrice != null
                                      ? ` vs ${fmtAmount(r.detectedMarketPrice, rowCurrency)} détecté`
                                      : ""
                                  }`
                                : r.priceWarning}
                            </div>
                          )}
                        </td>
                        <td style={{ width: 96 }}>
                          <input
                            type="text"
                            className={styles.cellInput}
                            placeholder="AI.PA"
                            value={r.symbol}
                            onChange={ev => updateRow(r.rowId, { symbol: ev.target.value })}
                          />
                        </td>
                        <td style={{ width: 120 }}>
                          <input
                            type="text"
                            className={styles.cellInput}
                            placeholder="FR000..."
                            value={r.isin}
                            onChange={ev => updateRow(r.rowId, { isin: ev.target.value })}
                          />
                        </td>
                        <td style={{ width: 82 }}>
                          <select
                            className={styles.cellInput}
                            value={r.assetType}
                            onChange={ev => updateRow(r.rowId, { assetType: ev.target.value as PortfolioAssetType })}
                          >
                            <option value="stock">Action</option>
                            <option value="etf">ETF</option>
                            <option value="fund">Fonds</option>
                            <option value="other">Autre</option>
                          </select>
                        </td>
                        <td style={{ width: 84 }}>
                          <input
                            type="text"
                            className={`${styles.cellInput} ${styles.numInput}`}
                            value={r.quantity}
                            onChange={ev => updateRow(r.rowId, { quantity: ev.target.value })}
                          />
                        </td>
                        <td style={{ width: 82 }}>
                          <input
                            type="text"
                            className={`${styles.cellInput} ${styles.numInput}`}
                            placeholder="PRU"
                            value={r.avgCost}
                            onChange={ev => updateRow(r.rowId, { avgCost: ev.target.value })}
                          />
                        </td>
                        <td className={styles.rowPriceCell}>
                          {rowVal != null ? (
                            <>
                              <div>{rowVal.unitPrice.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}</div>
                              <div className={styles.rowValSub}>
                                {rowVal.source === "market"
                                  ? r.eodCurrentPrice != null
                                    ? `Relevé · EOD ${r.eodCurrentPrice.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}`
                                    : "Relevé"
                                  : rowVal.source === "eod"
                                    ? "EOD"
                                    : "PRU"}
                              </div>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td style={{ width: 58 }}>
                          <input
                            type="text"
                            className={styles.cellInput}
                            value={r.currency}
                            onChange={ev => updateRow(r.rowId, { currency: ev.target.value })}
                          />
                        </td>
                        <td className={styles.rowTotalCell}>
                          {rowVal != null ? (
                            <>
                              <div>{fmtAmount(rowVal.value, rowCurrency)}</div>
                              <div className={styles.rowValSub}>
                                {rowVal.source === "market"
                                  ? `Cours ${rowVal.unitPrice.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}`
                                  : rowVal.source === "eod"
                                    ? `EOD ${rowVal.unitPrice.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}`
                                    : "Estim. PRU"}
                              </div>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className={styles.removeFileBtn}
                            onClick={() => setRows(prev => prev.filter(x => x.rowId !== r.rowId))}
                            aria-label="Supprimer cette ligne"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                  {importTotals.byCurrency.length > 0 && (
                    <tfoot>
                      <tr className={styles.totalFooterRow}>
                        <td colSpan={10} className={styles.totalFooterLabel}>
                          <span>
                            Valorisation totale ({selectedRows.length} ligne{selectedRows.length > 1 ? "s" : ""}
                            {applyDetectedCash && detectedCash != null ? " + espèces" : ""})
                          </span>
                          {importTotals.byCurrency.some(b => b.investedPruTotal > 0) && (
                            <span className={styles.totalMissingHint}>
                              · Investi (PRU) :{" "}
                              {importTotals.byCurrency
                                .filter(b => b.investedPruTotal > 0)
                                .map(b => fmtAmount(b.investedPruTotal, b.currency))
                                .join(" + ")}
                            </span>
                          )}
                          {importTotals.missingPriceCount > 0 && (
                            <span className={styles.totalMissingHint}>
                              · {importTotals.missingPriceCount} ligne(s) sans cours
                            </span>
                          )}
                        </td>
                        <td colSpan={2} className={styles.totalFooterValue}>
                          {importTotals.byCurrency.map(b => (
                            <div key={b.currency}>{fmtAmount(b.grandTotal, b.currency)}</div>
                          ))}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </>
          )}
        </div>

        <div className={styles.footer}>
          <div className={styles.footerMeta}>
            {hasAnalyzed && rows.length > 0 ? (
              <>
                {selectedRows.length} / {rows.length} ligne(s)
                {importTotals.byCurrency.length > 0 && (
                  <>
                    {" · "}
                    <strong>
                      Total : {importTotals.byCurrency.map(b => fmtAmount(b.grandTotal, b.currency)).join(" + ")}
                    </strong>
                  </>
                )}
                {stagedFiles.length > 0 ? ` · ${stagedFiles.length} fichier(s) en attente` : ""}
              </>
            ) : (
              `${stagedFiles.length} / ${MAX_FILES} fichier(s)${rawText.trim() ? " + texte collé" : ""}`
            )}
          </div>
          <div className={styles.footerActions}>
            <button type="button" className={styles.btn} onClick={onClose} disabled={analyzing || importing}>
              Annuler
            </button>
            <button
              type="button"
              className={`${styles.btn} ${!hasAnalyzed || rows.length === 0 ? styles.btnPrimary : ""}`}
              disabled={!hasSources || analyzing || importing}
              onClick={() => void handleAnalyze("append")}
            >
              {analyzing ? <LoaderCircle size={14} className={styles.spin} /> : <Upload size={14} />}
              {analyzing
                ? "Analyse IA en cours…"
                : hasAnalyzed && rows.length > 0
                  ? "Analyser et ajouter"
                  : "Analyser les sources"}
            </button>
            {hasAnalyzed && rows.length > 0 && (
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={importing || analyzing || selectedRows.length === 0}
                onClick={() => void handleImport()}
              >
                {importing ? <LoaderCircle size={14} className={styles.spin} /> : <Check size={14} />}
                {importing ? "Import en cours…" : `Importer (${selectedRows.length})`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
