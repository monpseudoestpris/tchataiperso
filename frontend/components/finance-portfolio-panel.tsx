"use client";

import {
  BarChart3,
  Briefcase,
  Camera,
  Coins,
  Compass,
  Download,
  FileText,
  FolderPlus,
  Layers,
  LineChart,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Scale,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FinanceConfirmDeleteButton } from "@/components/finance-confirm-delete-button";
import { FinancePortfolioArchitect } from "@/components/finance-portfolio-architect";
import { FinancePortfolioGenerator } from "@/components/finance-portfolio-generator";
import { FinancePortfolioOptimizer } from "@/components/finance-portfolio-optimizer";
import { FinancePortfolioScreenshotImportModal } from "@/components/finance-portfolio-screenshot-import-modal";
import { FinanceInteractiveDataTable, type FinanceInteractiveCol } from "@/components/finance-reorderable-th";
import {
  formatEarningsCountdown,
  formatEarningsDateShort,
  formatEarningsTimingShort,
} from "@/lib/finance-api";
import {
  ACCOUNT_TYPE_LABELS,
  addPortfolioHolding,
  createPortfolio,
  deletePortfolio,
  deletePortfolioHolding,
  downloadPortfoliosJson,
  fetchPortfolioSnapshot,
  importPortfoliosJson,
  MONTH_LABELS_FR,
  parseFrenchNumber,
  searchFinanceCatalog,
  syncPortfolioPrices,
  updatePortfolio,
  updatePortfolioHolding,
  type CatalogSearchItem,
  type Model,
  type PortfolioAccountType,
  type PortfolioAssetType,
  type PortfolioHoldingRow,
  type PortfolioMeta,
  type PortfolioSnapshotResponse,
} from "@/lib/api";

import styles from "./finance-portfolio-panel.module.css";
import {
  inspectPortfolioJsonBackup,
  type PortfolioJsonBackupPreview,
} from "@/lib/finance-portfolio-import-helpers";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

type SubView = "my_portfolio" | "generator" | "architect" | "optimizer";
type PortfolioLens = "overview" | "dividends" | "valuation";

type FinancePortfolioPanelProps = {
  initialSubView?: SubView;
  models?: Model[];
  onRefreshModels?: () => Promise<void>;
  selectedModel?: string;
  selectedModelInfo?: Model;
  onOpenModelModal?: () => void;
  onOpenStock: (target: string, displayName: string, openTab: "fundamentals" | "chart_tech") => void | Promise<void>;
};

function fmtEur(v: number | null | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })} €`;
}

function fmtPct(v: number | null | undefined, digits = 2, signed = false): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const prefix = signed && v >= 0 ? "+" : "";
  return `${prefix}${v.toFixed(digits)} %`;
}

export function FinancePortfolioPanel({
  initialSubView,
  models = [],
  onRefreshModels,
  onOpenStock,
}: FinancePortfolioPanelProps) {
  const [selectedPocketId, setSelectedPocketId] = useState<string>("all");
  const [rangeKey, setRangeKey] = useState<string>("1y");
  const [subView, setSubView] = useState<SubView>(initialSubView ?? "my_portfolio");
  const [syncedInitialSubView, setSyncedInitialSubView] = useState<SubView | undefined>(initialSubView);
  if (initialSubView && initialSubView !== syncedInitialSubView) {
    setSyncedInitialSubView(initialSubView);
    setSubView(initialSubView);
  }
  const [tableLens, setTableLens] = useState<PortfolioLens>("overview");

  const [snapshot, setSnapshot] = useState<PortfolioSnapshotResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [showNewPocket, setShowNewPocket] = useState<boolean>(false);
  const [pocketName, setPocketName] = useState<string>("");
  const [pocketType, setPocketType] = useState<PortfolioAccountType>("pea");
  const [pocketCash, setPocketCash] = useState<string>("0");
  const [confirmDeletePocketId, setConfirmDeletePocketId] = useState<string | null>(null);

  const [showAddHolding, setShowAddHolding] = useState<boolean>(false);
  const [showScreenshotImport, setShowScreenshotImport] = useState<boolean>(false);
  const [exportingJson, setExportingJson] = useState<boolean>(false);
  const [pendingJsonRestore, setPendingJsonRestore] = useState<{
    filename: string;
    data: Record<string, unknown> | Array<Record<string, unknown>>;
    preview: PortfolioJsonBackupPreview;
    mode: "merge" | "replace";
  } | null>(null);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);
  const { isOffline } = useOfflineMode();
  const initialSeedRequestedRef = useRef<boolean>(false);
  const [targetPocketId, setTargetPocketId] = useState<string>("");
  const [searchInput, setSearchInput] = useState<string>("");
  const [suggestions, setSuggestions] = useState<CatalogSearchItem[]>([]);
  const [holdingSymbol, setHoldingSymbol] = useState<string>("");
  const [holdingIsin, setHoldingIsin] = useState<string>("");
  const [holdingName, setHoldingName] = useState<string>("");
  const [holdingType, setHoldingType] = useState<PortfolioAssetType>("stock");
  const [holdingQty, setHoldingQty] = useState<string>("1");
  const [holdingAvgCost, setHoldingAvgCost] = useState<string>("");
  const [holdingManualPrice, setHoldingManualPrice] = useState<string>("");
  const [holdingManualDiv, setHoldingManualDiv] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);

  // Édition inline d'une poche
  const [editingPocketId, setEditingPocketId] = useState<string | null>(null);
  const [editPocketName, setEditPocketName] = useState<string>("");
  const [editPocketType, setEditPocketType] = useState<PortfolioAccountType>("pea");
  const [editPocketCurrency, setEditPocketCurrency] = useState<string>("EUR");
  const [editPocketCash, setEditPocketCash] = useState<string>("0");
  const [editPocketNotes, setEditPocketNotes] = useState<string>("");

  // Édition inline d'une ligne (holding)
  const [editingHoldingId, setEditingHoldingId] = useState<string | null>(null);
  const [editHoldingPocketId, setEditHoldingPocketId] = useState<string>("");
  const [editHoldingSymbol, setEditHoldingSymbol] = useState<string>("");
  const [editHoldingIsin, setEditHoldingIsin] = useState<string>("");
  const [editHoldingName, setEditHoldingName] = useState<string>("");
  const [editHoldingType, setEditHoldingType] = useState<PortfolioAssetType>("stock");
  const [editHoldingQty, setEditHoldingQty] = useState<string>("0");
  const [editHoldingAvgCost, setEditHoldingAvgCost] = useState<string>("");
  const [editHoldingCostCurrency, setEditHoldingCostCurrency] = useState<string>("EUR");
  const [editHoldingPurchaseDate, setEditHoldingPurchaseDate] = useState<string>("");
  const [editHoldingManualPrice, setEditHoldingManualPrice] = useState<string>("");
  const [editHoldingManualDiv, setEditHoldingManualDiv] = useState<string>("");
  const [editHoldingNote, setEditHoldingNote] = useState<string>("");

  const reqIdRef = useRef(0);
  const snapshotCacheRef = useRef<Map<string, PortfolioSnapshotResponse>>(new Map());

  const handleSelectPocket = useCallback(
    (nextPocketId: string) => {
      setEditingHoldingId(null);
      setEditingPocketId(null);
      setConfirmDeletePocketId(null);
      setSelectedPocketId(nextPocketId);
      const cached = snapshotCacheRef.current.get(`${nextPocketId}:${rangeKey}`);
      if (cached) {
        setSnapshot(cached);
      }
    },
    [rangeKey],
  );

  const reloadSnapshot = useCallback(async (pocketId: string, range: string) => {
    const rid = ++reqIdRef.current;
    snapshotCacheRef.current.clear();
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPortfolioSnapshot(pocketId, range);
      if (rid !== reqIdRef.current) return;
      snapshotCacheRef.current.set(`${pocketId}:${range}`, res);
      setSnapshot(res);
    } catch (err) {
      if (rid !== reqIdRef.current) return;
      setError(err instanceof Error ? err.message : "Impossible de charger le portefeuille.");
    } finally {
      if (rid === reqIdRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const rid = ++reqIdRef.current;
    const ctrl = new AbortController();
    const cacheSlot = `${selectedPocketId}:${rangeKey}`;
    const cached = snapshotCacheRef.current.get(cacheSlot);
    if (cached) {
      setSnapshot(cached);
    } else {
      setLoading(true);
    }
    const askSeed = !initialSeedRequestedRef.current && selectedPocketId === "all";
    initialSeedRequestedRef.current = true;
    fetchPortfolioSnapshot(selectedPocketId, rangeKey, {
      seedExample: askSeed || undefined,
      signal: ctrl.signal,
    })
      .then(res => {
        if (ctrl.signal.aborted || rid !== reqIdRef.current) return;
        snapshotCacheRef.current.set(cacheSlot, res);
        setSnapshot(res);
      })
      .catch(err => {
        if (ctrl.signal.aborted || rid !== reqIdRef.current) return;
        setError(err instanceof Error ? err.message : "Impossible de charger le portefeuille.");
      })
      .finally(() => {
        if (!ctrl.signal.aborted && rid === reqIdRef.current) setLoading(false);
      });
    return () => {
      ctrl.abort();
    };
  }, [selectedPocketId, rangeKey]);

  useEffect(() => {
    const q = searchInput.trim();
    if (!showAddHolding || q.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchFinanceCatalog(q, 12)
        .then(items => {
          if (!cancelled) setSuggestions(items);
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchInput, showAddHolding]);

  const portfolios = useMemo(() => snapshot?.portfolios || [], [snapshot]);
  const isSnapshotStale = Boolean(snapshot && snapshot.portfolio_id !== selectedPocketId);
  const activeSnapshot = isSnapshotStale ? null : snapshot;
  const holdings = useMemo(() => {
    if (!activeSnapshot) return [];
    const list = activeSnapshot.holdings || [];
    return selectedPocketId === "all" ? list : list.filter(h => h.portfolio_id === selectedPocketId);
  }, [activeSnapshot, selectedPocketId]);
  const summary = activeSnapshot?.summary;

  const effectiveTargetPocketId =
    targetPocketId && portfolios.some(p => p.id === targetPocketId)
      ? targetPocketId
      : selectedPocketId !== "all" && portfolios.some(p => p.id === selectedPocketId)
        ? selectedPocketId
        : portfolios[0]?.id || "";

  async function handleExportJson() {
    if (exportingJson) return;
    setExportingJson(true);
    setError(null);
    try {
      const { filename } = await downloadPortfoliosJson(selectedPocketId);
      setInfoMsg(`Sauvegarde téléchargée : ${filename}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la sauvegarde JSON.");
    } finally {
      setExportingJson(false);
    }
  }

  async function handlePickJsonBackupFile(file: File) {
    setError(null);
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const preview = inspectPortfolioJsonBackup(parsed);
      if (!preview) {
        setError("Ce fichier JSON ne correspond pas à une sauvegarde de portefeuille clAIr valide.");
        return;
      }
      setPendingJsonRestore({
        filename: file.name,
        data: parsed as Record<string, unknown> | Array<Record<string, unknown>>,
        preview,
        mode: "merge",
      });
    } catch {
      setError("Impossible de lire ce fichier JSON (syntaxe invalide).");
    }
  }

  async function handleConfirmJsonRestore() {
    if (!pendingJsonRestore) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await importPortfoliosJson(pendingJsonRestore.data, pendingJsonRestore.mode);
      setPendingJsonRestore(null);
      const targetId = res.first_portfolio_id || "all";
      setSelectedPocketId(targetId);
      setInfoMsg(
        `Restauration terminée : ${res.portfolios_created} poche(s) créée(s), ${res.portfolios_updated} mise(s) à jour, ${res.holdings_created} position(s) ajoutée(s), ${res.holdings_updated} mise(s) à jour.`,
      );
      await reloadSnapshot(targetId, rangeKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la restauration JSON.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreatePocket() {
    if (!pocketName.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await createPortfolio({
        name: pocketName.trim(),
        account_type: pocketType,
        currency: "EUR",
        cash_balance: Math.max(0, parseFrenchNumber(pocketCash) ?? 0),
      });
      setPocketName("");
      setPocketCash("0");
      setShowNewPocket(false);
      setSelectedPocketId(created.id);
      setInfoMsg(`Poche « ${created.name} » créée.`);
      await reloadSnapshot(created.id, rangeKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Création de la poche impossible.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeletePocket(pid: string) {
    setSubmitting(true);
    setError(null);
    try {
      await deletePortfolio(pid);
      setConfirmDeletePocketId(null);
      setSelectedPocketId("all");
      setInfoMsg("Poche supprimée.");
      await reloadSnapshot("all", rangeKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Suppression impossible.");
    } finally {
      setSubmitting(false);
    }
  }

  function handlePickSuggestion(item: CatalogSearchItem) {
    const tkr = item.eod_ticker || item.symbol;
    setHoldingSymbol(tkr);
    setHoldingIsin(/^[A-Z]{2}[A-Z0-9]{10}$/.test(item.symbol) ? item.symbol : "");
    setHoldingName(item.name || item.symbol);
    if (tkr.toUpperCase().endsWith(".EUFUND") || (item.exchange || "").toUpperCase() === "EUFUND") {
      setHoldingType("fund");
    } else if ((item.sector || "").toLowerCase().includes("etf")) {
      setHoldingType("etf");
    } else {
      setHoldingType("stock");
    }
    setSearchInput(`${tkr} — ${item.name}`);
    setSuggestions([]);
  }

  async function handleAddHolding() {
    if (!effectiveTargetPocketId) {
      setError("Créez d'abord une poche (ex. PEA, CTO, Assurance Vie 1).");
      return;
    }
    const qty = parseFrenchNumber(holdingQty);
    if (qty == null || qty < 0) {
      setError("Saisissez une quantité valide (ex. 10 ou 12,45).");
      return;
    }
    const rawFallback = searchInput.trim();
    const symToSend = holdingSymbol.trim() || (!holdingIsin.trim() && /^[A-Za-z0-9._-]{1,20}$/.test(rawFallback) ? rawFallback.toUpperCase() : "");
    const isinToSend = holdingIsin.trim() || (/^[A-Za-z]{2}[A-Za-z0-9]{10}$/.test(rawFallback) ? rawFallback.toUpperCase() : "");
    const nameToSend = holdingName.trim() || rawFallback;
    if (!symToSend && !isinToSend && !nameToSend) {
      setError("Saisissez un nom, un ticker ou un code ISIN.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await addPortfolioHolding(effectiveTargetPocketId, {
        symbol: symToSend,
        isin: isinToSend,
        name: nameToSend,
        asset_type: holdingType,
        quantity: qty,
        avg_cost: parseFrenchNumber(holdingAvgCost),
        manual_price: parseFrenchNumber(holdingManualPrice),
        manual_dividend_yield_pct: parseFrenchNumber(holdingManualDiv),
      });
      setSearchInput("");
      setHoldingSymbol("");
      setHoldingIsin("");
      setHoldingName("");
      setHoldingQty("1");
      setHoldingAvgCost("");
      setHoldingManualPrice("");
      setHoldingManualDiv("");
      setSuggestions([]);
      setShowAddHolding(false);
      setInfoMsg("Position ajoutée au portefeuille.");
      await reloadSnapshot(selectedPocketId, rangeKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ajout de la position impossible.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteHolding(hid: string) {
    setError(null);
    try {
      await deletePortfolioHolding(hid);
      if (editingHoldingId === hid) setEditingHoldingId(null);
      await reloadSnapshot(selectedPocketId, rangeKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Suppression de la position impossible.");
    }
  }

  function startEditPocket(p: PortfolioMeta) {
    setShowNewPocket(false);
    setShowAddHolding(false);
    setEditingHoldingId(null);
    setEditingPocketId(p.id);
    setEditPocketName(p.name);
    setEditPocketType(p.account_type);
    setEditPocketCurrency(p.currency || "EUR");
    setEditPocketCash(String(p.cash_balance ?? 0));
    setEditPocketNotes(p.notes || "");
  }

  async function handleSavePocket() {
    if (!editingPocketId || !editPocketName.trim()) return;
    const cashVal = parseFrenchNumber(editPocketCash);
    if (cashVal == null || cashVal < 0) {
      setError("Saisissez un montant de liquidités valide (≥ 0).");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await updatePortfolio(editingPocketId, {
        name: editPocketName.trim(),
        account_type: editPocketType,
        currency: (editPocketCurrency || "EUR").trim().toUpperCase(),
        cash_balance: cashVal,
        notes: editPocketNotes.trim(),
      });
      setEditingPocketId(null);
      setInfoMsg(`Poche « ${editPocketName.trim()} » mise à jour.`);
      await reloadSnapshot(selectedPocketId, rangeKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Modification de la poche impossible.");
    } finally {
      setSubmitting(false);
    }
  }

  function startEditHolding(h: PortfolioHoldingRow) {
    setShowNewPocket(false);
    setShowAddHolding(false);
    setEditingPocketId(null);
    setEditingHoldingId(h.id);
    setEditHoldingPocketId(h.portfolio_id);
    setEditHoldingSymbol(h.symbol);
    setEditHoldingIsin(h.isin || "");
    setEditHoldingName(h.name);
    setEditHoldingType(h.asset_type);
    setEditHoldingQty(String(h.quantity));
    setEditHoldingAvgCost(h.avg_cost != null ? String(h.avg_cost) : "");
    setEditHoldingCostCurrency(h.cost_currency || h.currency || "EUR");
    setEditHoldingPurchaseDate(h.purchase_date || "");
    setEditHoldingManualPrice(h.manual_price != null ? String(h.manual_price) : "");
    setEditHoldingManualDiv(h.manual_dividend_yield_pct != null ? String(h.manual_dividend_yield_pct) : "");
    setEditHoldingNote(h.note || "");
  }

  async function handleSaveHolding() {
    if (!editingHoldingId) return;
    const qty = parseFrenchNumber(editHoldingQty);
    if (qty == null || qty < 0) {
      setError("Saisissez une quantité valide (≥ 0).");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await updatePortfolioHolding(editingHoldingId, {
        portfolio_id: editHoldingPocketId || undefined,
        symbol: editHoldingSymbol.trim() || undefined,
        isin: editHoldingIsin.trim().toUpperCase(),
        name: editHoldingName.trim() || undefined,
        asset_type: editHoldingType,
        quantity: qty,
        avg_cost: parseFrenchNumber(editHoldingAvgCost),
        cost_currency: (editHoldingCostCurrency || "EUR").trim().toUpperCase(),
        purchase_date: editHoldingPurchaseDate.trim() || null,
        manual_price: parseFrenchNumber(editHoldingManualPrice),
        manual_dividend_yield_pct: parseFrenchNumber(editHoldingManualDiv),
        note: editHoldingNote.trim(),
      });
      setEditingHoldingId(null);
      setInfoMsg("Position mise à jour.");
      await reloadSnapshot(selectedPocketId, rangeKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Modification de la position impossible.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSyncPrices() {
    setSyncing(true);
    setError(null);
    setInfoMsg(null);
    try {
      const res = await syncPortfolioPrices(selectedPocketId);
      setInfoMsg(`${res.refreshed_count} titre(s) synchronisés (cours & dividendes).`);
      await reloadSnapshot(selectedPocketId, rangeKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Synchronisation impossible.");
    } finally {
      setSyncing(false);
    }
  }

  const historyPath = useMemo(() => {
    const pts = snapshot?.history || [];
    if (pts.length < 2) return null;
    const vals = pts.map(p => p.value_eur);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(maxV - minV, 1);
    const w = 640;
    const h = 150;
    const path = pts
      .map((p, i) => {
        const x = (i / (pts.length - 1)) * w;
        const y = h - 10 - ((p.value_eur - minV) / span) * (h - 20);
        return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(" ");
    const positive = pts[pts.length - 1].value_eur >= pts[0].value_eur;
    return { w, h, path, positive, first: pts[0], last: pts[pts.length - 1] };
  }, [snapshot]);

  const maxCalMonth = useMemo(() => {
    const cal = snapshot?.dividend_calendar || [];
    return Math.max(1, ...cal.map(c => c.amount_eur));
  }, [snapshot]);

  const stockHoldings = useMemo(() => holdings.filter(h => h.asset_type === "stock"), [holdings]);
  const selectedPocketObj = useMemo(() => portfolios.find(p => p.id === selectedPocketId) || null, [portfolios, selectedPocketId]);

  return (
    <div className={styles.root}>
      {/* Barre des poches (AV1, AV2, PEA, CTO...) */}
      <div className={styles.pocketsHeaderStack}>
        <div className={styles.pocketsBar} role="tablist" aria-label="Poches du portefeuille">
          <span className={styles.barSectionLabel}>Poches</span>
          <button
            type="button"
            role="tab"
            aria-selected={selectedPocketId === "all"}
            className={`${styles.pocketPill} ${selectedPocketId === "all" ? styles.pocketPillActive : ""}`}
            onClick={() => handleSelectPocket("all")}
          >
            <Layers size={14} />
            <span>Tout le portefeuille</span>
            {summary && <span className={styles.pocketMeta}>{fmtEur(summary.all_portfolios_total_eur ?? summary.total_value_eur)}</span>}
          </button>

          {portfolios.map(p => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={selectedPocketId === p.id}
              className={`${styles.pocketPill} ${selectedPocketId === p.id ? styles.pocketPillActive : ""}`}
              onClick={() => handleSelectPocket(p.id)}
            >
              <span className={styles.pocketTypeTag}>{ACCOUNT_TYPE_LABELS[p.account_type] || p.account_type}</span>
              <span>{p.name}</span>
              <span className={styles.pocketMeta}>{fmtEur(p.value_eur ?? p.cash_balance)}</span>
            </button>
          ))}
        </div>

        <div className={styles.actionsBar} role="toolbar" aria-label="Actions du portefeuille">
          <span className={styles.barSectionLabel}>Actions</span>
          <button
            type="button"
            className={`${styles.actionBtn} ${styles.actionBtnAccent}`}
            onClick={() => setShowScreenshotImport(true)}
            title={
              isOffline
                ? "Importer ou compléter un portefeuille hors-ligne depuis CSV, TSV, Excel (.xlsx) ou LibreOffice (.ods)"
                : "Importer ou compléter un portefeuille depuis des captures d'écran (Ctrl+V), Excel, PDF, Word (.doc/.docx) ou texte collé"
            }
          >
            <Camera size={14} />
            Importer
          </button>
          <button type="button" className={styles.actionBtn} onClick={() => setShowNewPocket(v => !v)}>
            <FolderPlus size={14} />
            Nouvelle poche
          </button>
          <button
            type="button"
            className={`${styles.actionBtn} ${styles.btnPrimary}`}
            disabled={portfolios.length === 0}
            onClick={() => setShowAddHolding(v => !v)}
          >
            <Plus size={14} />
            Ajouter une ligne
          </button>
          <button
            type="button"
            className={styles.actionBtn}
            disabled={syncing || holdings.length === 0 || isOffline}
            onClick={() => void handleSyncPrices()}
            title={isOffline ? OFFLINE_DISABLED_REASON : "Synchronise les cours EOD et historiques de dividendes des actifs détenus"}
          >
            {syncing ? <LoaderCircle size={14} className={styles.spin} /> : <RefreshCw size={14} />}
            Rafraîchir cours
          </button>

          <div className={styles.spacer} />

          <button
            type="button"
            className={styles.actionBtn}
            disabled={exportingJson || portfolios.length === 0}
            onClick={() => void handleExportJson()}
            title="Télécharger une sauvegarde JSON complète de vos portefeuilles et positions (fonctionne hors-ligne)"
          >
            {exportingJson ? <LoaderCircle size={14} className={styles.spin} /> : <Download size={14} />}
            Sauvegarder
          </button>
          <button
            type="button"
            className={styles.actionBtn}
            disabled={submitting}
            onClick={() => jsonFileInputRef.current?.click()}
            title="Réimporter un fichier JSON sauvegardé (ou data/finance_backups/latest.json) — fonctionne hors-ligne"
          >
            <Upload size={14} />
            Restaurer JSON
          </button>
          <input
            ref={jsonFileInputRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={ev => {
              const picked = ev.target.files?.[0];
              ev.target.value = "";
              if (picked) void handlePickJsonBackupFile(picked);
            }}
          />
        </div>
      </div>

      {pendingJsonRestore && (
        <div className={styles.inlineFormCard}>
          <div className={styles.chartHeader}>
            <h3 className={styles.sectionTitle}>
              Restaurer la sauvegarde JSON : {pendingJsonRestore.filename}
            </h3>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => setPendingJsonRestore(null)}
              aria-label="Fermer"
            >
              <X size={14} />
            </button>
          </div>
          <div className={styles.formRow}>
            <div className={styles.field} style={{ flex: "1 1 240px" }}>
              <span className={styles.fieldLabel}>Contenu détecté</span>
              <span style={{ fontSize: 13, fontWeight: 600 }}>
                {pendingJsonRestore.preview.portfoliosCount} poche(s) ·{" "}
                {pendingJsonRestore.preview.holdingsCount} position(s)
                {pendingJsonRestore.preview.exportedAt
                  ? ` (export du ${pendingJsonRestore.preview.exportedAt.slice(0, 10)})`
                  : ""}
              </span>
            </div>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Mode d&apos;import</span>
              <select
                className={styles.select}
                value={pendingJsonRestore.mode}
                onChange={ev =>
                  setPendingJsonRestore(prev =>
                    prev ? { ...prev, mode: ev.target.value === "replace" ? "replace" : "merge" } : null,
                  )
                }
              >
                <option value="merge">Fusionner / compléter (sans supprimer)</option>
                <option value="replace">Remplacer tous mes portefeuilles</option>
              </select>
            </label>
          </div>
          <div className={styles.formActions}>
            <button
              type="button"
              className={styles.btn}
              disabled={submitting}
              onClick={() => setPendingJsonRestore(null)}
            >
              Annuler
            </button>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={submitting}
              onClick={() => void handleConfirmJsonRestore()}
            >
              {submitting ? <LoaderCircle size={14} className={styles.spin} /> : <Upload size={14} />}
              {pendingJsonRestore.mode === "replace" ? "Remplacer maintenant" : "Restaurer / fusionner"}
            </button>
          </div>
        </div>
      )}

      {showNewPocket && (
        <div className={styles.inlineFormCard}>
          <div className={styles.chartHeader}>
            <h3 className={styles.sectionTitle}>Créer une poche (Assurance Vie, PEA, CTO, PER…)</h3>
            <button type="button" className={styles.iconBtn} onClick={() => setShowNewPocket(false)} aria-label="Fermer">
              <X size={14} />
            </button>
          </div>
          <div className={styles.formRow}>
            <label className={`${styles.field} ${styles.fieldWide}`}>
              <span className={styles.fieldLabel}>Nom de la poche</span>
              <input
                type="text"
                className={styles.input}
                placeholder="Ex. Assurance Vie 1, PEA Boursorama, CTO…"
                value={pocketName}
                onChange={e => setPocketName(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Enveloppe</span>
              <select
                className={styles.select}
                value={pocketType}
                onChange={e => setPocketType(e.target.value as PortfolioAccountType)}
              >
                <option value="pea">PEA</option>
                <option value="cto">CTO</option>
                <option value="assurance_vie">Assurance Vie</option>
                <option value="per">PER</option>
                <option value="pee">PEE</option>
                <option value="compte_bancaire">Compte bancaire</option>
                <option value="autre">Autres</option>
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Liquidités (€)</span>
              <input
                type="text"
                inputMode="decimal"
                className={styles.input}
                value={pocketCash}
                onChange={e => setPocketCash(e.target.value)}
              />
            </label>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={submitting || !pocketName.trim()}
              onClick={() => void handleCreatePocket()}
            >
              Créer la poche
            </button>
          </div>
        </div>
      )}

      {showAddHolding && (
        <div className={styles.inlineFormCard}>
          <div className={styles.chartHeader}>
            <h3 className={styles.sectionTitle}>Ajouter une action, un ETF ou un fonds (Nom, Ticker ou ISIN)</h3>
            <button type="button" className={styles.iconBtn} onClick={() => setShowAddHolding(false)} aria-label="Fermer">
              <X size={14} />
            </button>
          </div>
          <div className={styles.formRow}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Poche</span>
              <select
                className={styles.select}
                value={effectiveTargetPocketId}
                onChange={e => setTargetPocketId(e.target.value)}
              >
                {portfolios.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({ACCOUNT_TYPE_LABELS[p.account_type] || p.account_type})
                  </option>
                ))}
              </select>
            </label>

            <label className={`${styles.field} ${styles.fieldWide}`}>
              <span className={styles.fieldLabel}>Recherche Nom, Ticker ou ISIN</span>
              <input
                type="text"
                className={styles.input}
                placeholder="Ex. Air Liquide, AI.PA, FR0000120073, CW8, KO.US…"
                value={searchInput}
                onChange={e => {
                  setSearchInput(e.target.value);
                  setHoldingSymbol("");
                  setHoldingIsin("");
                  setHoldingName("");
                }}
              />
              {suggestions.length > 0 && (
                <div className={styles.suggestList} role="listbox">
                  {suggestions.map(item => (
                    <button
                      key={`${item.eod_ticker || item.symbol}-${item.exchange}`}
                      type="button"
                      className={styles.suggestItem}
                      onClick={() => handlePickSuggestion(item)}
                    >
                      <span>
                        <span className={styles.suggestSym}>{item.eod_ticker || item.symbol}</span> · {item.name}
                      </span>
                      <span className={styles.suggestMeta}>
                        {item.exchange || ""}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Type</span>
              <select
                className={styles.select}
                value={holdingType}
                onChange={e => setHoldingType(e.target.value as PortfolioAssetType)}
              >
                <option value="stock">Action</option>
                <option value="etf">ETF</option>
                <option value="fund">Fonds / OPCVM</option>
                <option value="other">Autre / Fonds €</option>
              </select>
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Quantité / Parts</span>
              <input
                type="text"
                inputMode="decimal"
                className={styles.input}
                value={holdingQty}
                onChange={e => setHoldingQty(e.target.value)}
              />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>PRU (optionnel)</span>
              <input
                type="text"
                inputMode="decimal"
                className={styles.input}
                placeholder="Prix moyen"
                value={holdingAvgCost}
                onChange={e => setHoldingAvgCost(e.target.value)}
              />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Prix manuel (fonds €)</span>
              <input
                type="text"
                inputMode="decimal"
                className={styles.input}
                placeholder="Optionnel"
                value={holdingManualPrice}
                onChange={e => setHoldingManualPrice(e.target.value)}
              />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Rdt manuel %</span>
              <input
                type="text"
                inputMode="decimal"
                className={styles.input}
                placeholder="Ex. 3,2"
                value={holdingManualDiv}
                onChange={e => setHoldingManualDiv(e.target.value)}
              />
            </label>

            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={submitting}
              onClick={() => void handleAddHolding()}
            >
              Ajouter
            </button>
          </div>
        </div>
      )}

      {editingPocketId && (
        <div className={styles.inlineFormCard}>
          <div className={styles.chartHeader}>
            <h3 className={styles.sectionTitle}>Modifier la poche</h3>
            <button type="button" className={styles.iconBtn} onClick={() => setEditingPocketId(null)} aria-label="Fermer">
              <X size={14} />
            </button>
          </div>
          <div className={styles.formRow}>
            <label className={`${styles.field} ${styles.fieldWide}`}>
              <span className={styles.fieldLabel}>Nom de la poche</span>
              <input
                type="text"
                className={styles.input}
                value={editPocketName}
                onChange={e => setEditPocketName(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Enveloppe</span>
              <select
                className={styles.select}
                value={editPocketType}
                onChange={e => setEditPocketType(e.target.value as PortfolioAccountType)}
              >
                <option value="pea">PEA</option>
                <option value="cto">CTO</option>
                <option value="assurance_vie">Assurance Vie</option>
                <option value="per">PER</option>
                <option value="pee">PEE</option>
                <option value="compte_bancaire">Compte bancaire</option>
                <option value="autre">Autres</option>
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Devise</span>
              <select
                className={styles.select}
                value={editPocketCurrency}
                onChange={e => setEditPocketCurrency(e.target.value)}
              >
                <option value="EUR">EUR</option>
                <option value="USD">USD</option>
                <option value="CHF">CHF</option>
                <option value="GBP">GBP</option>
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Liquidités</span>
              <input
                type="text"
                inputMode="decimal"
                className={styles.input}
                value={editPocketCash}
                onChange={e => setEditPocketCash(e.target.value)}
              />
            </label>
            <label className={`${styles.field} ${styles.fieldWide}`}>
              <span className={styles.fieldLabel}>Notes (courtier, assureur…)</span>
              <input
                type="text"
                className={styles.input}
                placeholder="Optionnel"
                value={editPocketNotes}
                onChange={e => setEditPocketNotes(e.target.value)}
              />
            </label>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={submitting || !editPocketName.trim()}
              onClick={() => void handleSavePocket()}
            >
              <Save size={14} />
              Enregistrer
            </button>
            <button type="button" className={styles.btn} onClick={() => setEditingPocketId(null)}>
              Annuler
            </button>
          </div>
        </div>
      )}

      {editingHoldingId && (
        <div className={styles.inlineFormCard}>
          <div className={styles.chartHeader}>
            <h3 className={styles.sectionTitle}>Modifier la ligne ({editHoldingSymbol || editHoldingName})</h3>
            <button type="button" className={styles.iconBtn} onClick={() => setEditingHoldingId(null)} aria-label="Fermer">
              <X size={14} />
            </button>
          </div>
          <div className={styles.formRow}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Poche</span>
              <select
                className={styles.select}
                value={editHoldingPocketId}
                onChange={e => setEditHoldingPocketId(e.target.value)}
              >
                {portfolios.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Ticker / Symbole</span>
              <input
                type="text"
                className={styles.input}
                value={editHoldingSymbol}
                onChange={e => setEditHoldingSymbol(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>ISIN</span>
              <input
                type="text"
                className={styles.input}
                placeholder="Optionnel"
                value={editHoldingIsin}
                onChange={e => setEditHoldingIsin(e.target.value)}
              />
            </label>
            <label className={`${styles.field} ${styles.fieldWide}`}>
              <span className={styles.fieldLabel}>Nom</span>
              <input
                type="text"
                className={styles.input}
                value={editHoldingName}
                onChange={e => setEditHoldingName(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Type</span>
              <select
                className={styles.select}
                value={editHoldingType}
                onChange={e => setEditHoldingType(e.target.value as PortfolioAssetType)}
              >
                <option value="stock">Action</option>
                <option value="etf">ETF</option>
                <option value="fund">Fonds / OPCVM</option>
                <option value="other">Autre / Fonds €</option>
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Quantité / Parts</span>
              <input
                type="text"
                inputMode="decimal"
                className={styles.input}
                value={editHoldingQty}
                onChange={e => setEditHoldingQty(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>PRU</span>
              <input
                type="text"
                inputMode="decimal"
                className={styles.input}
                placeholder="Vide = aucun"
                value={editHoldingAvgCost}
                onChange={e => setEditHoldingAvgCost(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Devise PRU</span>
              <select
                className={styles.select}
                value={editHoldingCostCurrency}
                onChange={e => setEditHoldingCostCurrency(e.target.value)}
              >
                <option value="EUR">EUR</option>
                <option value="USD">USD</option>
                <option value="GBP">GBP</option>
                <option value="CHF">CHF</option>
              </select>
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Date d&apos;achat</span>
              <input
                type="date"
                className={styles.input}
                value={editHoldingPurchaseDate}
                onChange={e => setEditHoldingPurchaseDate(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Prix manuel</span>
              <input
                type="text"
                inputMode="decimal"
                className={styles.input}
                placeholder="Optionnel"
                value={editHoldingManualPrice}
                onChange={e => setEditHoldingManualPrice(e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Rdt manuel %</span>
              <input
                type="text"
                inputMode="decimal"
                className={styles.input}
                placeholder="Optionnel"
                value={editHoldingManualDiv}
                onChange={e => setEditHoldingManualDiv(e.target.value)}
              />
            </label>
            <label className={`${styles.field} ${styles.fieldWide}`}>
              <span className={styles.fieldLabel}>Note</span>
              <input
                type="text"
                className={styles.input}
                placeholder="Optionnel"
                value={editHoldingNote}
                onChange={e => setEditHoldingNote(e.target.value)}
              />
            </label>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={submitting}
              onClick={() => void handleSaveHolding()}
            >
              <Save size={14} />
              Enregistrer
            </button>
            <button type="button" className={styles.btn} onClick={() => setEditingHoldingId(null)}>
              Annuler
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className={styles.errorBanner} role="alert">
          <span>{error}</span>
          <button type="button" className={styles.btn} onClick={() => setError(null)}>
            Fermer
          </button>
        </div>
      )}

      {infoMsg && <div className={styles.infoBanner}>{infoMsg}</div>}

      <div className={styles.subTabsBar}>
        <div className={styles.subTabs} role="tablist" aria-label="Espaces Portefeuille">
          <button
            type="button"
            role="tab"
            aria-selected={subView === "my_portfolio"}
            className={`${styles.subTabBtn} ${subView === "my_portfolio" ? styles.subTabBtnActive : ""}`}
            onClick={() => setSubView("my_portfolio")}
          >
            <Briefcase size={14} />
            Mes Positions ({holdings.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === "generator"}
            className={`${styles.subTabBtn} ${subView === "generator" ? styles.subTabBtnActive : ""}`}
            onClick={() => setSubView("generator")}
          >
            <Compass size={14} />
            Créer un portefeuille
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === "architect"}
            className={`${styles.subTabBtn} ${subView === "architect" ? styles.subTabBtnActive : ""}`}
            onClick={() => setSubView("architect")}
          >
            <Sparkles size={14} />
            Stratège IA
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === "optimizer"}
            className={`${styles.subTabBtn} ${subView === "optimizer" ? styles.subTabBtnActive : ""}`}
            onClick={() => setSubView("optimizer")}
          >
            <Scale size={14} />
            Optimiseur Quant
          </button>
        </div>

        <div className={styles.rowActions}>
          {selectedPocketObj &&
            (confirmDeletePocketId === selectedPocketObj.id ? (
              <>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnDanger}`}
                  disabled={submitting}
                  onClick={() => void handleDeletePocket(selectedPocketObj.id)}
                >
                  Confirmer suppression « {selectedPocketObj.name} »
                </button>
                <button type="button" className={styles.btn} onClick={() => setConfirmDeletePocketId(null)}>
                  Conserver
                </button>
              </>
            ) : (
              <>
                <button type="button" className={styles.btn} onClick={() => startEditPocket(selectedPocketObj)}>
                  <Pencil size={13} />
                  Modifier la poche
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnDanger}`}
                  onClick={() => setConfirmDeletePocketId(selectedPocketObj.id)}
                >
                  <Trash2 size={13} />
                  Supprimer la poche
                </button>
              </>
            ))}
        </div>
      </div>

      {subView === "generator" ? (
        <FinancePortfolioGenerator
          onCreatedPocket={async createdId => {
            const nextId = createdId || selectedPocketId;
            if (createdId) setSelectedPocketId(createdId);
            await reloadSnapshot(nextId, rangeKey);
            setSubView("my_portfolio");
          }}
          onOpenStock={onOpenStock}
        />
      ) : subView === "optimizer" ? (
        <FinancePortfolioOptimizer portfolioId={selectedPocketId} holdings={holdings} />
      ) : subView === "architect" ? (
        <FinancePortfolioArchitect
          portfolioId={selectedPocketId}
          portfolios={portfolios}
          holdings={holdings}
          totalCashEur={summary?.cash_eur ?? 0}
          models={models}
          onRefreshModels={onRefreshModels}
          onApplied={async createdId => {
            const nextId = createdId || selectedPocketId;
            if (createdId) setSelectedPocketId(createdId);
            await reloadSnapshot(nextId, rangeKey);
            setSubView("my_portfolio");
          }}
          onOpenStock={onOpenStock}
        />
      ) : isSnapshotStale ? (
        <div className={styles.emptyState}>
          <LoaderCircle size={24} className={styles.spin} />
          <strong>Chargement de la poche…</strong>
        </div>
      ) : !loading && portfolios.length === 0 ? (
        <div className={styles.emptyState}>
          <Briefcase size={28} />
          <strong>Créez votre première poche ou lancez l&apos;Architecte IA (Gemini 4 Neon)</strong>
          <span>
            Suivez vos enveloppes (Assurance Vie, PEA, CTO, PER…) ou discutez avec le Grand Stratège IA pour construire votre portefeuille idéal par domaines, zones et dividendes sûrs.
          </span>
          <div style={{ display: "inline-flex", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              onClick={() => setShowNewPocket(true)}
            >
              <FolderPlus size={14} />
              Créer une poche vide
            </button>
            <button type="button" className={styles.btn} onClick={() => setSubView("architect")}>
              <Sparkles size={14} />
              Ouvrir l&apos;Architecte &amp; Stratège IA
            </button>
          </div>
        </div>
      ) : (
        <>
          {summary && (
            <div className={styles.kpiGrid}>
              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>Valorisation Totale</span>
                <span className={styles.kpiValue}>{fmtEur(summary.total_value_eur)}</span>
                <span className={styles.kpiSub}>
                  Investi {fmtEur(summary.invested_value_eur)} · Cash {fmtEur(summary.cash_eur)}
                </span>
              </div>

              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>Plus-Value Latente</span>
                <span
                  className={`${styles.kpiValue} ${
                    summary.total_gain_eur != null && summary.total_gain_eur >= 0
                      ? styles.posText
                      : summary.total_gain_eur != null
                        ? styles.negText
                        : ""
                  }`}
                >
                  {summary.total_gain_eur != null ? fmtEur(summary.total_gain_eur) : "—"}
                </span>
                <span className={styles.kpiSub}>
                  {summary.total_gain_pct != null ? fmtPct(summary.total_gain_pct, 2, true) : "Renseignez vos PRU"} · 1J{" "}
                  {fmtEur(summary.day_change_eur)}
                </span>
              </div>

              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>Dividendes Estimés</span>
                <span className={styles.kpiValue}>{fmtEur(summary.annual_dividend_eur)}/an</span>
                <span className={styles.kpiSub}>
                  {fmtEur(summary.monthly_dividend_eur)}/mois · Rdt {summary.dividend_yield_pct.toFixed(2)} %
                  {summary.yield_on_cost_pct != null ? ` · YoC ${summary.yield_on_cost_pct.toFixed(2)} %` : ""}
                </span>
              </div>

              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>PER Moyen Pondéré (Actions)</span>
                <span className={styles.kpiValue}>
                  {summary.weighted_pe != null ? `${summary.weighted_pe.toFixed(1)}×` : "—"}
                </span>
                <span className={styles.kpiSub}>Moyenne harmonique des actions détenues</span>
              </div>

              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>Risque Réalisé ({rangeKey})</span>
                <span className={styles.kpiValue}>
                  {summary.volatility_pct != null ? `${summary.volatility_pct.toFixed(1)} %` : "—"}
                </span>
                <span className={styles.kpiSub}>
                  Sharpe {summary.sharpe != null ? summary.sharpe.toFixed(2) : "—"} · Max DD{" "}
                  {summary.max_drawdown_pct != null ? `${summary.max_drawdown_pct.toFixed(1)} %` : "—"}
                </span>
              </div>
            </div>
          )}

          <div className={styles.visualSplitGrid}>
            {historyPath ? (
              <div className={styles.chartCard}>
                <div className={styles.chartHeader}>
                  <h3 className={styles.sectionTitle}>
                    Évolution reconstituée ({historyPath.first.date} → {historyPath.last.date}) :{" "}
                    <span className={historyPath.positive ? styles.posText : styles.negText}>
                      {fmtPct(historyPath.last.return_pct, 2, true)}
                    </span>
                  </h3>
                  <div className={styles.rowActions}>
                    {(["1m", "3m", "6m", "1y", "3y", "5y"] as const).map(rk => (
                      <button
                        key={rk}
                        type="button"
                        className={`${styles.btn} ${rangeKey === rk ? styles.btnPrimary : ""}`}
                        onClick={() => setRangeKey(rk)}
                      >
                        {rk.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
                <svg
                  viewBox={`0 0 ${historyPath.w} ${historyPath.h}`}
                  width="100%"
                  height="135"
                  role="img"
                  aria-label="Courbe d'évolution du portefeuille"
                >
                  <path
                    d={historyPath.path}
                    fill="none"
                    stroke={historyPath.positive ? "var(--success, #16a34a)" : "var(--danger, #dc2626)"}
                    strokeWidth="2.2"
                  />
                </svg>
              </div>
            ) : (
              <div className={styles.chartCard}>
                <h3 className={styles.sectionTitle}>Évolution du portefeuille</h3>
                <span className={styles.kpiSub}>
                  Ajoutez des positions et synchronisez les cours pour afficher la courbe historique.
                </span>
              </div>
            )}

            <div className={styles.calendarCard}>
              <div className={styles.chartHeader}>
                <h3 className={styles.sectionTitle}>Calendrier Dividendes (Jan → Déc)</h3>
                <span className={styles.kpiSub}>
                  <strong>{fmtEur(summary?.annual_dividend_eur)}/an</strong> ({fmtEur(summary?.monthly_dividend_eur)}/mois)
                </span>
              </div>
              <div className={styles.calendarBars}>
                {(snapshot?.dividend_calendar || []).map(c => {
                  const heightPct = Math.max(3, Math.round((c.amount_eur / maxCalMonth) * 100));
                  return (
                    <div key={c.month} className={styles.calCol}>
                      <span className={styles.calVal}>{c.amount_eur > 0 ? `${Math.round(c.amount_eur)}€` : ""}</span>
                      <div
                        className={styles.calBar}
                        style={{ height: `${heightPct}%` }}
                        title={`${MONTH_LABELS_FR[c.month - 1]} : ${fmtEur(c.amount_eur, 2)}`}
                      />
                      <span className={styles.calMonth}>{MONTH_LABELS_FR[c.month - 1]}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className={styles.tableWrap}>
            <div className={styles.lensToolbar}>
              <div className={styles.lensPills} role="tablist" aria-label="Lentilles du tableau des positions">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tableLens === "overview"}
                  className={`${styles.lensBtn} ${tableLens === "overview" ? styles.lensBtnActive : ""}`}
                  onClick={() => setTableLens("overview")}
                >
                  <Briefcase size={13} />
                  Synthèse ({holdings.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tableLens === "dividends"}
                  className={`${styles.lensBtn} ${tableLens === "dividends" ? styles.lensBtnActive : ""}`}
                  onClick={() => setTableLens("dividends")}
                >
                  <Coins size={13} />
                  Dividendes &amp; Sûreté V2
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tableLens === "valuation"}
                  className={`${styles.lensBtn} ${tableLens === "valuation" ? styles.lensBtnActive : ""}`}
                  onClick={() => setTableLens("valuation")}
                >
                  <BarChart3 size={13} />
                  Valorisation &amp; MOAT ({stockHoldings.length})
                </button>
              </div>
              <span className={styles.kpiSub}>
                Glissez ⠿ pour réordonner · Cliquez sur ? pour le détail méthodologique
              </span>
            </div>

            {holdings.length === 0 ? (
              <div className={styles.emptyState}>
                <span>
                  Aucune position dans cette poche. Cliquez sur « Importer capture » (Ctrl+V), « Ajouter une ligne » ou ouvrez l&apos;Architecte IA.
                </span>
              </div>
            ) : tableLens === "overview" ? (
              <FinanceInteractiveDataTable<PortfolioHoldingRow>
                tableId="portfolio-positions"
                rows={holdings}
                rowId={h => h.id}
                defaultSortCol="value_eur"
                defaultSortDir="desc"
                tableClassName={styles.table}
                columns={[
                  {
                    id: "asset",
                    label: "Actif",
                    termId: "col_asset",
                    sortValue: h => h.symbol,
                    renderCell: h => (
                      <div className={styles.assetCell}>
                        <div className={styles.assetTop}>
                          <span className={styles.assetSym}>{h.symbol}</span>
                              <span className={styles.badge}>{h.asset_type.toUpperCase()}</span>
                            </div>
                            <span className={styles.assetName} title={`${h.name}${h.isin ? ` (${h.isin})` : ""}`}>
                              {h.name}
                            </span>
                          </div>
                        ),
                      },
                      ...(selectedPocketId === "all"
                        ? ([
                            {
                              id: "pocket",
                              label: "Poche",
                              termId: "col_pocket",
                              sortValue: h => h.portfolio_name,
                              renderCell: h => h.portfolio_name,
                            },
                          ] satisfies Array<FinanceInteractiveCol<PortfolioHoldingRow>>)
                        : []),
                      {
                        id: "quantity",
                        label: "Qté",
                        termId: "col_qty",
                        align: "right",
                        thClassName: styles.numCol,
                        tdClassName: styles.numCol,
                        sortValue: h => h.quantity,
                        renderCell: h => h.quantity.toLocaleString("fr-FR", { maximumFractionDigits: 4 }),
                      },
                      {
                        id: "price",
                        label: "Cours",
                        termId: "col_price",
                        align: "right",
                        thClassName: styles.numCol,
                        tdClassName: styles.numCol,
                        sortValue: h => h.price,
                        renderCell: h => (h.price != null ? `${h.price.toFixed(2)} ${h.currency}` : "—"),
                      },
                      {
                        id: "value_eur",
                        label: "Valeur (€)",
                        termId: "col_value_eur",
                        align: "right",
                        thClassName: styles.numCol,
                        tdClassName: styles.numCol,
                        sortValue: h => h.value_eur,
                        renderCell: h => <strong>{fmtEur(h.value_eur, 0)}</strong>,
                      },
                      {
                        id: "weight_pct",
                        label: "Poids",
                        termId: "col_weight_pct",
                        align: "right",
                        thClassName: styles.numCol,
                        tdClassName: styles.numCol,
                        sortValue: h => h.weight_pct,
                        renderCell: h => `${h.weight_pct.toFixed(1)} %`,
                      },
                      {
                        id: "gain_eur",
                        label: "PV Latente",
                        termId: "col_latent_gain",
                        align: "right",
                        thClassName: styles.numCol,
                        tdClassName: h =>
                          `${styles.numCol} ${
                            h.gain_eur != null && h.gain_eur >= 0
                              ? styles.posText
                              : h.gain_eur != null
                                ? styles.negText
                                : ""
                          }`,
                        sortValue: h => h.gain_eur,
                        renderCell: h =>
                          h.gain_eur != null ? `${fmtEur(h.gain_eur)} (${fmtPct(h.gain_pct, 1, true)})` : "—",
                      },
                      {
                        id: "change_1d_pct",
                        label: "1J",
                        termId: "change_1d_pct",
                        align: "right",
                        thClassName: styles.numCol,
                        tdClassName: h =>
                          `${styles.numCol} ${(h.change_1d_pct ?? 0) >= 0 ? styles.posText : styles.negText}`,
                        sortValue: h => h.change_1d_pct,
                        renderCell: h => fmtPct(h.change_1d_pct, 2, true),
                      },
                      {
                        id: "change_1y_pct",
                        label: "1A",
                        termId: "change_1y_pct",
                        align: "right",
                        thClassName: styles.numCol,
                        tdClassName: h =>
                          `${styles.numCol} ${(h.change_1y_pct ?? 0) >= 0 ? styles.posText : styles.negText}`,
                        sortValue: h => h.change_1y_pct,
                        renderCell: h => fmtPct(h.change_1y_pct, 1, true),
                      },
                      {
                        id: "annual_dividend_eur",
                        label: "Div. /an",
                        termId: "annual_dividend_eur",
                        align: "right",
                        thClassName: styles.numCol,
                        tdClassName: styles.numCol,
                        sortValue: h => h.annual_dividend_eur,
                        renderCell: h =>
                          h.annual_dividend_eur > 0 ? (
                            <span title={`Rendement ${fmtPct(h.dividend_yield_pct)}`}>
                              <strong>{fmtEur(h.annual_dividend_eur)}</strong>
                            </span>
                          ) : (
                            "—"
                          ),
                      },
                      {
                        id: "next_earnings",
                        label: "Résultats",
                        termId: "next_earnings",
                        align: "right",
                        thClassName: styles.numCol,
                        tdClassName: styles.numCol,
                        sortValue: h => h.next_earnings?.report_date ?? null,
                        renderCell: h => {
                          const ne = h.next_earnings;
                          if (!ne) return "—";
                          const cd = formatEarningsCountdown(ne.days_until);
                          const tm = formatEarningsTimingShort(ne.timing_code);
                          return (
                            <span
                              title={`Publication : ${ne.report_date}${tm ? ` (${tm})` : ""}${ne.eps_estimate != null ? ` · BPA est. ${ne.eps_estimate.toFixed(2)} ${ne.currency}` : ""}`}
                            >
                              <strong>{formatEarningsDateShort(ne.report_date)}</strong>
                              {cd ? ` (${cd})` : ""}
                            </span>
                          );
                        },
                      },
                      {
                        id: "actions",
                        label: "Actions",
                        termId: "col_actions",
                        sortable: false,
                        renderCell: h => (
                          <div className={styles.rowActions}>
                            <button
                              type="button"
                              className={styles.iconBtn}
                              title="Modifier la ligne"
                              aria-label={`Modifier ${h.symbol}`}
                              onClick={() => startEditHolding(h)}
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              className={styles.iconBtn}
                              title="Fondamentaux & Ratios"
                              aria-label={`Fondamentaux de ${h.symbol}`}
                              onClick={() => void onOpenStock(h.eod_ticker || h.symbol, h.name, "fundamentals")}
                            >
                              <FileText size={13} />
                            </button>
                            <button
                              type="button"
                              className={styles.iconBtn}
                              title="Graphique"
                              aria-label={`Graphique de ${h.symbol}`}
                              onClick={() => void onOpenStock(h.eod_ticker || h.symbol, h.name, "chart_tech")}
                            >
                              <LineChart size={13} />
                            </button>
                            <FinanceConfirmDeleteButton
                              label={`Supprimer la position ${h.symbol}`}
                              confirmLabel="Supprimer ?"
                              onConfirm={() => handleDeleteHolding(h.id)}
                            />
                          </div>
                        ),
                      },
                    ]}
                  />
            ) : tableLens === "dividends" ? (
              <FinanceInteractiveDataTable<PortfolioHoldingRow>
                tableId="portfolio-dividends"
                rows={holdings}
                rowId={h => h.id}
                defaultSortCol="annual_dividend_eur"
                defaultSortDir="desc"
                tableClassName={styles.table}
                columns={[
                  {
                    id: "asset",
                    label: "Actif",
                    termId: "col_asset",
                    sortValue: h => h.symbol,
                    renderCell: h => (
                      <>
                        <strong>{h.symbol}</strong> <span className={styles.assetName}>{h.name}</span>
                      </>
                    ),
                  },
                  {
                    id: "value_eur",
                    label: "Valeur (€)",
                    termId: "col_value_eur",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.value_eur,
                    renderCell: h => fmtEur(h.value_eur),
                  },
                  {
                    id: "dividend_yield_pct",
                    label: "Rendement",
                    termId: "dividend_yield_pct",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.dividend_yield_pct,
                    renderCell: h => <strong>{fmtPct(h.dividend_yield_pct)}</strong>,
                  },
                  {
                    id: "yield_on_cost_pct",
                    label: "Yield on Cost",
                    termId: "yield_on_cost_pct",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.yield_on_cost_pct,
                    renderCell: h => fmtPct(h.yield_on_cost_pct),
                  },
                  {
                    id: "annual_dividend_eur",
                    label: "Dividende /an",
                    termId: "annual_dividend_eur",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.annual_dividend_eur,
                    renderCell: h => <strong>{fmtEur(h.annual_dividend_eur, 2)}</strong>,
                  },
                  {
                    id: "div_consecutive_growth_years",
                    label: "Série",
                    termId: "div_consecutive_growth_years",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.div_consecutive_growth_years,
                    renderCell: h =>
                      h.div_consecutive_growth_years != null ? `${Math.round(h.div_consecutive_growth_years)} ans` : "—",
                  },
                  {
                    id: "div_safety_score",
                    label: "Sûreté V2",
                    termId: "div_safety_score",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.div_safety_score,
                    renderCell: h =>
                      h.div_safety_score != null ? (
                        <span
                          className={`${styles.badge} ${
                            h.div_safety_score >= 70
                              ? styles.badgePos
                              : h.div_safety_score >= 50
                                ? styles.badgeWarn
                                : styles.badgeNeg
                          }`}
                        >
                          {h.div_safety_score.toFixed(0)}/100
                        </span>
                      ) : (
                        "—"
                      ),
                  },
                  {
                    id: "div_ex_date",
                    label: "Ex-Div.",
                    termId: "div_ex_date",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.div_ex_date,
                    renderCell: h => h.div_ex_date || "—",
                  },
                ]}
              />
            ) : stockHoldings.length === 0 ? (
              <div className={styles.emptyState}>
                <span>
                  Aucune action individuelle dans cette sélection (les ratios PER / EV/EBITDA / ROIC s&apos;affichent pour vos actions).
                </span>
              </div>
            ) : (
              <FinanceInteractiveDataTable<PortfolioHoldingRow>
                tableId="portfolio-valuation"
                rows={stockHoldings}
                rowId={h => h.id}
                defaultSortCol="weight_pct"
                defaultSortDir="desc"
                tableClassName={styles.table}
                columns={[
                  {
                    id: "asset",
                    label: "Action",
                    termId: "col_asset",
                    sortValue: h => h.symbol,
                    renderCell: h => (
                      <>
                        <strong>{h.symbol}</strong> <span className={styles.assetName}>{h.name}</span>
                      </>
                    ),
                  },
                  {
                    id: "weight_pct",
                    label: "Poids",
                    termId: "col_weight_pct",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.weight_pct,
                    renderCell: h => `${h.weight_pct.toFixed(1)} %`,
                  },
                  {
                    id: "pe_ttm",
                    label: "PER (TTM)",
                    termId: "pe_ttm",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.pe_ttm,
                    renderCell: h => <strong>{h.pe_ttm != null ? `${h.pe_ttm.toFixed(1)}×` : "—"}</strong>,
                  },
                  {
                    id: "pe_forward",
                    label: "PER Fwd",
                    termId: "pe_forward",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.pe_forward,
                    renderCell: h => (h.pe_forward != null ? `${h.pe_forward.toFixed(1)}×` : "—"),
                  },
                  {
                    id: "pb_ratio",
                    label: "P/B",
                    termId: "pb_ratio",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.pb_ratio,
                    renderCell: h => (h.pb_ratio != null ? `${h.pb_ratio.toFixed(2)}×` : "—"),
                  },
                  {
                    id: "ev_ebitda",
                    label: "EV/EBITDA",
                    termId: "ev_ebitda",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.ev_ebitda,
                    renderCell: h => (h.ev_ebitda != null ? `${h.ev_ebitda.toFixed(1)}×` : "—"),
                  },
                  {
                    id: "fcf_yield_pct",
                    label: "FCF Yield",
                    termId: "fcf_yield_pct",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.fcf_yield_pct,
                    renderCell: h => fmtPct(h.fcf_yield_pct, 1),
                  },
                  {
                    id: "roic_pct",
                    label: "ROIC",
                    termId: "roic_pct",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.roic_pct,
                    renderCell: h => fmtPct(h.roic_pct, 1),
                  },
                  {
                    id: "mos_intrinsic_pct",
                    label: "Marge Séc. VI",
                    termId: "mos_intrinsic_pct",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: h =>
                      `${styles.numCol} ${
                        h.mos_intrinsic_pct != null && h.mos_intrinsic_pct >= 15
                          ? styles.posText
                          : h.mos_intrinsic_pct != null && h.mos_intrinsic_pct < 0
                            ? styles.negText
                            : ""
                      }`,
                    sortValue: h => h.mos_intrinsic_pct,
                    renderCell: h => fmtPct(h.mos_intrinsic_pct, 1, true),
                  },
                  {
                    id: "uncle_stock_score",
                    label: "Score Global",
                    termId: "uncle_stock_score",
                    align: "right",
                    thClassName: styles.numCol,
                    tdClassName: styles.numCol,
                    sortValue: h => h.uncle_stock_score,
                    renderCell: h => (h.uncle_stock_score != null ? `${h.uncle_stock_score.toFixed(0)}/100` : "—"),
                  },
                ]}
              />
            )}
          </div>

          {snapshot && (
            <div className={styles.breakdownsGrid}>
              <div className={styles.breakdownCard}>
                <h4 className={styles.sectionTitle}>Par Classe d&apos;Actifs</h4>
                {snapshot.breakdowns.by_asset_type.map(b => (
                  <div key={b.id} className={styles.breakdownRow}>
                    <span>{b.label}</span>
                    <span>
                      <strong>{b.weight_pct.toFixed(1)} %</strong> ({fmtEur(b.value_eur)})
                    </span>
                  </div>
                ))}
              </div>
              <div className={styles.breakdownCard}>
                <h4 className={styles.sectionTitle}>Par Secteur</h4>
                {snapshot.breakdowns.by_sector.slice(0, 6).map(b => (
                  <div key={b.id} className={styles.breakdownRow}>
                    <span>{b.label}</span>
                    <span>
                      <strong>{b.weight_pct.toFixed(1)} %</strong>
                    </span>
                  </div>
                ))}
              </div>
              <div className={styles.breakdownCard}>
                <h4 className={styles.sectionTitle}>Par Devise</h4>
                {snapshot.breakdowns.by_currency.map(b => (
                  <div key={b.id} className={styles.breakdownRow}>
                    <span>{b.label}</span>
                    <span>
                      <strong>{b.weight_pct.toFixed(1)} %</strong> ({fmtEur(b.value_eur)})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {showScreenshotImport && (
        <FinancePortfolioScreenshotImportModal
          open={showScreenshotImport}
          portfolios={portfolios}
          defaultPortfolioId={selectedPocketId}
          onClose={() => setShowScreenshotImport(false)}
          onImported={async targetId => {
            setSelectedPocketId(targetId);
            await reloadSnapshot(targetId, rangeKey);
          }}
        />
      )}
    </div>
  );
}
