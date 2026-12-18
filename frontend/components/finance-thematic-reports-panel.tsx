"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Briefcase,
  Building2,
  CandlestickChart,
  Landmark,
  LoaderCircle,
  RefreshCw,
  Search,
  Sparkles,
  Users,
  X,
} from "lucide-react";

import { FinanceHelpBanner } from "@/components/finance-help-banner";
import {
  FinanceInteractiveDataTable,
  type FinanceInteractiveCol,
} from "@/components/finance-reorderable-th";
import {
  CreditGradeBadge,
  DividendFreqBadge,
  FivePillarsStrip,
  HoldingsEfficiencyMatrix,
  Range52wBar,
} from "@/components/finance-thematic-widgets";
import { formatPeerMarketCap } from "@/lib/finance-api";
import {
  fetchHoldingsReport,
  fetchManagersReport,
  fetchReitReport,
  syncManagers13f,
  type HoldingReportItem,
  type HoldingsReportResponse,
  type ManagersReportItem,
  type ManagersReportResponse,
  type ReitReportItem,
  type ReitReportResponse,
  type ThematicGeoFilter,
} from "@/lib/finance-thematic-api";

import styles from "./finance-thematic-reports-panel.module.css";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

type ThematicTab = "reits" | "holdings" | "managers";
type ReitViewMode = "dashboard" | "pillars";
type HoldingsViewMode = "valuation" | "risk";

type FinanceThematicReportsPanelProps = {
  isActive: boolean;
  onSelectSymbol: (symbol: string, openTab?: "fundamentals" | "chart_tech") => void;
};

function fmtNum(val: number | null | undefined, digits = 1, suffix = ""): string {
  if (val == null || !Number.isFinite(val)) return "—";
  return `${val.toFixed(digits).replace(".", ",")}${suffix}`;
}

function fmtSignedPct(val: number | null | undefined, digits = 1): string {
  if (val == null || !Number.isFinite(val)) return "—";
  const sign = val > 0 ? "+" : val < 0 ? "−" : "";
  return `${sign}${Math.abs(val).toFixed(digits).replace(".", ",")}%`;
}

export function FinanceThematicReportsPanel({
  isActive,
  onSelectSymbol,
}: FinanceThematicReportsPanelProps) {
  const [subTab, setSubTab] = useState<ThematicTab>("reits");
  const [geo, setGeo] = useState<ThematicGeoFilter>("all");
  const [search, setSearch] = useState("");

  // Filtres spécifiques REIT
  const [reitTypology, setReitTypology] = useState("");
  const [reitView, setReitView] = useState<ReitViewMode>("dashboard");

  // Filtres spécifiques Holdings
  const [holdingCategory, setHoldingCategory] = useState("");
  const [holdingView, setHoldingView] = useState<HoldingsViewMode>("valuation");
  const [showMatrix, setShowMatrix] = useState(true);

  // Filtres spécifiques Gérants
  const [managersTopN, setManagersTopN] = useState<number>(25);
  const [managersSector, setManagersSector] = useState("");
  const [syncing13f, setSyncing13f] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const { isOffline } = useOfflineMode();

  const [reloadNonce, setReloadNonce] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reitData, setReitData] = useState<ReitReportResponse | null>(null);
  const [holdingsData, setHoldingsData] = useState<HoldingsReportResponse | null>(null);
  const [managersData, setManagersData] = useState<ManagersReportResponse | null>(null);

  useEffect(() => {
    if (!isActive) return;
    const ctrl = new AbortController();
    let mounted = true;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        if (subTab === "reits") {
          const res = await fetchReitReport({
            typology: reitTypology,
            geo,
            search,
            signal: ctrl.signal,
          });
          if (mounted) setReitData(res);
        } else if (subTab === "holdings") {
          const res = await fetchHoldingsReport({
            category: holdingCategory,
            geo,
            search,
            signal: ctrl.signal,
          });
          if (mounted) setHoldingsData(res);
        } else {
          const res = await fetchManagersReport({
            top_n: managersTopN,
            sector: managersSector,
            search,
            signal: ctrl.signal,
          });
          if (mounted) setManagersData(res);
        }
      } catch (err) {
        if (!mounted || ctrl.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Impossible de charger le rapport thématique.");
      } finally {
        if (mounted) setLoading(false);
      }
    };

    void load();
    return () => {
      mounted = false;
      ctrl.abort();
    };
  }, [geo, holdingCategory, isActive, managersSector, managersTopN, reitTypology, reloadNonce, search, subTab]);

  const handleSync13f = async () => {
    setSyncing13f(true);
    setSyncMsg(null);
    setError(null);
    try {
      const res = await syncManagers13f(28);
      if (res.ok) {
        setSyncMsg(
          `Synchro SEC 13F terminée : ${res.managers_synced} gérants analysés (${res.positions_upserted} positions, 0 crédit EODHD).`,
        );
        setReloadNonce(n => n + 1);
      } else if (res.reason === "cooldown") {
        setSyncMsg("Synchronisation SEC 13F déjà effectuée il y a moins d'une minute.");
      } else {
        setSyncMsg("Aucune donnée 13F récupérée pour le moment (vérifiez la connexion réseau vers sec.gov).");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la synchronisation SEC 13F.");
    } finally {
      setSyncing13f(false);
    }
  };

  // ── Colonnes REIT & Infrastructures ───────────────────────────────────────
  const reitColumns = useMemo<FinanceInteractiveCol<ReitReportItem>[]>(() => {
    const companyCol: FinanceInteractiveCol<ReitReportItem> = {
      id: "name",
      label: "Société",
      align: "left",
      sortValue: r => r.name,
      renderCell: r => {
        const sym = r.eod_ticker || r.symbol;
        return (
          <div className={styles.companyCell}>
            <button
              type="button"
              className={styles.companyBtn}
              onClick={() => onSelectSymbol(sym, "fundamentals")}
            >
              <span className={styles.companyName}>{r.name}</span>
              <span className={styles.companyMeta}>
                <span className={styles.tickerCode}>{sym}</span>
                {r.country && <span>{r.country}</span>}
              </span>
            </button>
            <button
              type="button"
              className={styles.chartBtn}
              onClick={() => onSelectSymbol(sym, "chart_tech")}
              title={`Graphique ${sym}`}
              aria-label={`Graphique ${r.name}`}
            >
              <CandlestickChart size={14} />
            </button>
          </div>
        );
      },
    };

    const capCol: FinanceInteractiveCol<ReitReportItem> = {
      id: "market_cap",
      label: "Cap.",
      termId: "market_cap",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.market_cap,
      renderCell: r => formatPeerMarketCap(r.market_cap, r.currency),
    };

    const yieldCol: FinanceInteractiveCol<ReitReportItem> = {
      id: "dividend_yield_pct",
      label: "Rdt",
      termId: "dividend_yield_pct",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.dividend_yield_pct,
      renderCell: r => fmtNum(r.dividend_yield_pct, 2, "%"),
    };

    const freqCol: FinanceInteractiveCol<ReitReportItem> = {
      id: "div_frequency",
      label: "Div.",
      plainTitle: "Fréquence du dividende (M=Mensuel, T=Trimestriel, S=Semestriel, A=Annuel)",
      align: "center",
      sortValue: r => r.div_frequency,
      renderCell: r => <DividendFreqBadge code={r.div_frequency} />,
    };

    const betaCol: FinanceInteractiveCol<ReitReportItem> = {
      id: "beta",
      label: "Bêta",
      termId: "beta",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.beta,
      renderCell: r => fmtNum(r.beta, 2),
    };

    const creditCol: FinanceInteractiveCol<ReitReportItem> = {
      id: "credit_grade",
      label: "Crédit*",
      termId: "credit_grade_est",
      align: "center",
      sortValue: r => r.credit_grade,
      renderCell: r => <CreditGradeBadge grade={r.credit_grade} outlook={r.credit_outlook} />,
    };

    if (reitView === "pillars") {
      return [
        companyCol,
        capCol,
        yieldCol,
        freqCol,
        {
          id: "pillars",
          label: "5 Piliers (M·S·C·L·G)",
          plainTitle: "Modèle d'affaires, Secteur, Position compétitive, Levier financier, Gouvernance",
          align: "left",
          sortable: false,
          renderCell: r => <FivePillarsStrip pillars={r.pillars} />,
        },
        creditCol,
        {
          id: "summary",
          label: "Contexte fondamental",
          align: "left",
          sortable: false,
          renderCell: r => <div className={styles.pillarsSummary}>{r.pillars.summary}</div>,
        },
      ];
    }

    return [
      companyCol,
      capCol,
      yieldCol,
      freqCol,
      betaCol,
      {
        id: "ev_ebitda",
        label: "VE/EBITDA",
        termId: "ev_ebitda",
        align: "right",
        tdClassName: styles.numCell,
        sortValue: r => r.ev_ebitda,
        renderCell: r => fmtNum(r.ev_ebitda, 1, "x"),
      },
      {
        id: "target_price",
        label: "Cible",
        plainTitle: "Cours cible consensus analystes",
        align: "right",
        tdClassName: styles.numCell,
        sortValue: r => r.target_price,
        renderCell: r => fmtNum(r.target_price, 1),
      },
      {
        id: "price",
        label: "Cours",
        align: "right",
        tdClassName: styles.numCell,
        sortValue: r => r.price,
        renderCell: r => fmtNum(r.price, 1),
      },
      {
        id: "range_52w",
        label: "+Bas — +Haut",
        termId: "range_52w",
        align: "center",
        sortValue: r => r.range_52w_pos_pct,
        renderCell: r => (
          <Range52wBar
            posPct={r.range_52w_pos_pct}
            distLowPct={r.dist_52w_low_pct}
            distHighPct={r.dist_52w_high_pct}
          />
        ),
      },
      {
        id: "typology_label",
        label: "Typologie",
        align: "left",
        sortValue: r => r.typology_label,
        renderCell: r => r.typology_label,
      },
      creditCol,
      {
        id: "div_safety_score",
        label: "Sûreté V2",
        termId: "div_safety_score",
        align: "right",
        tdClassName: styles.numCell,
        sortValue: r => r.div_safety_score,
        renderCell: r => (r.div_safety_score != null ? `${Math.round(r.div_safety_score)}/100` : "—"),
      },
    ];
  }, [onSelectSymbol, reitView]);

  // ── Colonnes Holdings & Private Equity ────────────────────────────────────
  const holdingsColumns = useMemo<FinanceInteractiveCol<HoldingReportItem>[]>(() => {
    const companyCol: FinanceInteractiveCol<HoldingReportItem> = {
      id: "name",
      label: "Société",
      align: "left",
      sortValue: r => r.name,
      renderCell: r => {
        const sym = r.eod_ticker || r.symbol;
        return (
          <div className={styles.companyCell}>
            <button
              type="button"
              className={styles.companyBtn}
              onClick={() => onSelectSymbol(sym, "fundamentals")}
            >
              <span className={styles.companyName}>{r.name}</span>
              <span className={styles.companyMeta}>
                <span className={styles.tickerCode}>{sym}</span>
                {r.anchor_shareholder && <span>{r.anchor_shareholder}</span>}
              </span>
            </button>
            <button
              type="button"
              className={styles.chartBtn}
              onClick={() => onSelectSymbol(sym, "chart_tech")}
              title={`Graphique ${sym}`}
              aria-label={`Graphique ${r.name}`}
            >
              <CandlestickChart size={14} />
            </button>
          </div>
        );
      },
    };

    if (holdingView === "risk") {
      return [
        companyCol,
        {
          id: "perf_1y_pct",
          label: "1A",
          align: "right",
          tdClassName: styles.numCell,
          sortValue: r => r.perf_1y_pct,
          renderCell: r => (
            <span className={(r.perf_1y_pct ?? 0) >= 0 ? styles.posText : styles.negText}>
              {fmtSignedPct(r.perf_1y_pct)}
            </span>
          ),
        },
        {
          id: "perf_3y_pct",
          label: "3A",
          align: "right",
          tdClassName: styles.numCell,
          sortValue: r => r.perf_3y_pct,
          renderCell: r => (
            <span className={(r.perf_3y_pct ?? 0) >= 0 ? styles.posText : styles.negText}>
              {fmtSignedPct(r.perf_3y_pct)}
            </span>
          ),
        },
        {
          id: "perf_5y_pct",
          label: "5A",
          align: "right",
          tdClassName: styles.numCell,
          sortValue: r => r.perf_5y_pct,
          renderCell: r => (
            <span className={(r.perf_5y_pct ?? 0) >= 0 ? styles.posText : styles.negText}>
              {fmtSignedPct(r.perf_5y_pct)}
            </span>
          ),
        },
        {
          id: "semi_vol_pct",
          label: "Semi-Vol",
          termId: "semi_volatility",
          align: "right",
          tdClassName: styles.numCell,
          sortValue: r => r.semi_vol_pct,
          renderCell: r => fmtNum(r.semi_vol_pct, 1, "%"),
        },
        {
          id: "max_drawdown_pct",
          label: "Max DD",
          align: "right",
          tdClassName: styles.numCell,
          sortValue: r => r.max_drawdown_pct,
          renderCell: r => fmtNum(r.max_drawdown_pct, 1, "%"),
        },
        {
          id: "ulcer_index_pct",
          label: "Ulcer",
          termId: "ulcer_index",
          align: "right",
          tdClassName: styles.numCell,
          sortValue: r => r.ulcer_index_pct,
          renderCell: r => fmtNum(r.ulcer_index_pct, 1, "%"),
        },
        {
          id: "sortino_ratio",
          label: "Sortino",
          termId: "sortino_ratio",
          align: "right",
          tdClassName: styles.numCell,
          sortValue: r => r.sortino_ratio,
          renderCell: r => fmtNum(r.sortino_ratio, 2),
        },
        {
          id: "martin_ratio",
          label: "Martin",
          termId: "martin_ratio",
          align: "right",
          tdClassName: styles.numCell,
          sortValue: r => r.martin_ratio,
          renderCell: r => fmtNum(r.martin_ratio, 2),
        },
        {
          id: "efficiency_score",
          label: "Efficience",
          align: "right",
          tdClassName: styles.numCell,
          sortValue: r => r.efficiency_score,
          renderCell: r => (r.efficiency_score != null ? `${Math.round(r.efficiency_score)}/100` : "—"),
        },
      ];
    }

    return [
      companyCol,
      {
        id: "market_cap",
        label: "Cap.",
        termId: "market_cap",
        align: "right",
        tdClassName: styles.numCell,
        sortValue: r => r.market_cap,
        renderCell: r => formatPeerMarketCap(r.market_cap, r.currency),
      },
      {
        id: "insiders_pct",
        label: "Initiés",
        termId: "insiders_pct",
        align: "right",
        tdClassName: styles.numCell,
        sortValue: r => r.insiders_pct,
        renderCell: r => fmtNum(r.insiders_pct, 1, "%"),
      },
      {
        id: "dividend_yield_pct",
        label: "Rdt",
        termId: "dividend_yield_pct",
        align: "right",
        tdClassName: styles.numCell,
        sortValue: r => r.dividend_yield_pct,
        renderCell: r => fmtNum(r.dividend_yield_pct, 2, "%"),
      },
      {
        id: "div_frequency",
        label: "Div.",
        align: "center",
        sortValue: r => r.div_frequency,
        renderCell: r => <DividendFreqBadge code={r.div_frequency} />,
      },
      {
        id: "pb_ratio",
        label: "P/B",
        termId: "pb_ratio",
        align: "right",
        tdClassName: styles.numCell,
        sortValue: r => r.pb_ratio,
        renderCell: r => fmtNum(r.pb_ratio, 2, "x"),
      },
      {
        id: "pe_ttm",
        label: "PER",
        termId: "pe_ttm",
        align: "right",
        tdClassName: styles.numCell,
        sortValue: r => r.pe_ttm,
        renderCell: r => fmtNum(r.pe_ttm, 1, "x"),
      },
      {
        id: "credit_grade",
        label: "Crédit*",
        termId: "credit_grade_est",
        align: "center",
        sortValue: r => r.credit_grade,
        renderCell: r => <CreditGradeBadge grade={r.credit_grade} outlook={r.credit_outlook} />,
      },
      {
        id: "range_52w",
        label: "+Bas — +Haut",
        termId: "range_52w",
        align: "center",
        sortValue: r => r.range_52w_pos_pct,
        renderCell: r => (
          <Range52wBar
            posPct={r.range_52w_pos_pct}
            distLowPct={r.dist_52w_low_pct}
            distHighPct={r.dist_52w_high_pct}
          />
        ),
      },
      {
        id: "category_label",
        label: "Catégorie",
        align: "left",
        sortValue: r => r.category_label,
        renderCell: r => r.category_label,
      },
    ];
  }, [holdingView, onSelectSymbol]);

  // ── Colonnes Convictions des Gérants ──────────────────────────────────────
  const managersColumns = useMemo<FinanceInteractiveCol<ManagersReportItem>[]>(() => [
    {
      id: "name",
      label: "Société",
      align: "left",
      sortValue: r => r.name,
      renderCell: r => {
        const sym = r.eod_ticker || r.symbol;
        const clickable = !sym.startsWith("CUSIP:");
        return (
          <div className={styles.companyCell}>
            {clickable ? (
              <button
                type="button"
                className={styles.companyBtn}
                onClick={() => onSelectSymbol(sym, "fundamentals")}
              >
                <span className={styles.companyName}>{r.name}</span>
                <span className={styles.companyMeta}>
                  <span className={styles.tickerCode}>{sym}</span>
                  {r.industry && <span>{r.industry}</span>}
                </span>
              </button>
            ) : (
              <div className={styles.companyBtn}>
                <span className={styles.companyName}>{r.name}</span>
                <span className={styles.companyMeta}>
                  <span className={styles.tickerCode}>{sym}</span>
                </span>
              </div>
            )}
            {clickable && (
              <button
                type="button"
                className={styles.chartBtn}
                onClick={() => onSelectSymbol(sym, "chart_tech")}
                title={`Graphique ${sym}`}
                aria-label={`Graphique ${r.name}`}
              >
                <CandlestickChart size={14} />
              </button>
            )}
          </div>
        );
      },
    },
    {
      id: "funds_count",
      label: "Nbr Fonds",
      termId: "managers_13f_count",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.funds_count,
      renderCell: r => <strong>{r.funds_count}</strong>,
    },
    {
      id: "cumulative_weight_pct",
      label: "Pon. cumulée",
      termId: "managers_cum_weight",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.cumulative_weight_pct,
      renderCell: r => <strong className={styles.posText}>{fmtNum(r.cumulative_weight_pct, 1, "%")}</strong>,
    },
    {
      id: "market_cap",
      label: "Cap.",
      termId: "market_cap",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.market_cap,
      renderCell: r => formatPeerMarketCap(r.market_cap, r.currency),
    },
    {
      id: "ev_ebitda",
      label: "VE/EBITDA",
      termId: "ev_ebitda",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.ev_ebitda,
      renderCell: r => fmtNum(r.ev_ebitda, 1, "x"),
    },
    {
      id: "target_price",
      label: "Cible",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.target_price,
      renderCell: r => fmtNum(r.target_price, 1),
    },
    {
      id: "price",
      label: "Cours",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.price,
      renderCell: r => fmtNum(r.price, 1),
    },
    {
      id: "range_52w",
      label: "+Bas — +Haut",
      termId: "range_52w",
      align: "center",
      sortValue: r => r.range_52w_pos_pct,
      renderCell: r => <Range52wBar posPct={r.range_52w_pos_pct} />,
    },
    {
      id: "managers",
      label: "Principaux gérants détenteurs",
      align: "left",
      sortable: false,
      renderCell: r => (
        <div className={styles.managersList}>
          {r.managers.slice(0, 4).map(m => (
            <span
              key={`${r.symbol}-${m.manager_name}`}
              className={styles.managerChip}
              title={`${m.manager_name} (${m.manager_style}) — Rang #${m.position_rank} · Poids ${m.weight_pct}%`}
            >
              {m.manager_name.split("(")[0].trim()} ({m.weight_pct.toFixed(1)}%)
            </span>
          ))}
        </div>
      ),
    },
  ], [onSelectSymbol]);

  return (
    <div className={styles.container}>
      <div className={styles.headerCard}>
        <div className={styles.headerTop}>
          <div>
            <h2 className={styles.title}>
              <Sparkles size={18} />
              <span>Rapports Thématiques</span>
            </h2>
            <p className={styles.subtitle}>
              Tableaux de bord spécialisés 100 % locaux (0 crédit EODHD) — Foncières &amp; Infrastructures, Holdings &amp; Private Equity, Convictions des Gérants.
            </p>
          </div>
          <div className={styles.controlGroup}>
            {subTab === "managers" && (
              <button
                type="button"
                className={styles.actionBtn}
                onClick={handleSync13f}
                disabled={syncing13f || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : "Récupère gratuitement les derniers formulaires SEC EDGAR 13F-HR (0 crédit EODHD)"}
              >
                <RefreshCw size={13} className={syncing13f ? styles.spin : undefined} />
                <span>{syncing13f ? "Synchro SEC 13F…" : "Synchroniser SEC 13F (gratuit)"}</span>
              </button>
            )}
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() => setReloadNonce(n => n + 1)}
              disabled={loading}
            >
              <RefreshCw size={13} className={loading ? styles.spin : undefined} />
              <span>Actualiser</span>
            </button>
          </div>
        </div>

        <div className={styles.subTabs} role="tablist" aria-label="Rapports thématiques">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "reits"}
            className={`${styles.subTabBtn} ${subTab === "reits" ? styles.subTabBtnActive : ""}`}
            onClick={() => setSubTab("reits")}
          >
            <Building2 size={14} />
            <span>REIT &amp; Infrastructures</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "holdings"}
            className={`${styles.subTabBtn} ${subTab === "holdings" ? styles.subTabBtnActive : ""}`}
            onClick={() => setSubTab("holdings")}
          >
            <Briefcase size={14} />
            <span>Holdings &amp; Private Equity</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "managers"}
            className={`${styles.subTabBtn} ${subTab === "managers" ? styles.subTabBtnActive : ""}`}
            onClick={() => setSubTab("managers")}
          >
            <Users size={14} />
            <span>Convictions des Gérants</span>
          </button>
        </div>

        <div className={styles.controlsRow}>
          <div className={styles.controlGroup}>
            {subTab !== "managers" && (
              <div className={styles.segmented} role="group" aria-label="Zone géographique">
                {(
                  [
                    { id: "all", label: "Monde" },
                    { id: "us", label: "Amérique du Nord" },
                    { id: "europe", label: "Europe" },
                    { id: "asia", label: "Asie-Pac." },
                  ] as const
                ).map(g => (
                  <button
                    key={g.id}
                    type="button"
                    className={`${styles.segBtn} ${geo === g.id ? styles.segBtnActive : ""}`}
                    onClick={() => setGeo(g.id)}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            )}

            {subTab === "reits" && (
              <>
                <select
                  className={styles.selectInput}
                  value={reitTypology}
                  onChange={e => setReitTypology(e.target.value)}
                  aria-label="Typologie immobilière"
                >
                  <option value="">Toutes typologies</option>
                  {(reitData?.typologies || []).map(t => (
                    <option key={t.id} value={t.id}>
                      {t.label} ({t.count})
                    </option>
                  ))}
                </select>
                <div className={styles.segmented}>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${reitView === "dashboard" ? styles.segBtnActive : ""}`}
                    onClick={() => setReitView("dashboard")}
                  >
                    Tableau de bord
                  </button>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${reitView === "pillars" ? styles.segBtnActive : ""}`}
                    onClick={() => setReitView("pillars")}
                  >
                    Analyse 5 piliers
                  </button>
                </div>
              </>
            )}

            {subTab === "holdings" && (
              <>
                <select
                  className={styles.selectInput}
                  value={holdingCategory}
                  onChange={e => setHoldingCategory(e.target.value)}
                  aria-label="Catégorie de holding"
                >
                  <option value="">Toutes catégories</option>
                  {(holdingsData?.categories || []).map(c => (
                    <option key={c.id} value={c.id}>
                      {c.label} ({c.count})
                    </option>
                  ))}
                </select>
                <div className={styles.segmented}>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${holdingView === "valuation" ? styles.segBtnActive : ""}`}
                    onClick={() => setHoldingView("valuation")}
                  >
                    Valorisation &amp; Crédit
                  </button>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${holdingView === "risk" ? styles.segBtnActive : ""}`}
                    onClick={() => setHoldingView("risk")}
                  >
                    Risque &amp; Sortino / Martin
                  </button>
                </div>
                <button
                  type="button"
                  className={styles.subTabBtn}
                  onClick={() => setShowMatrix(v => !v)}
                >
                  <Landmark size={13} />
                  <span>{showMatrix ? "Masquer matrice" : "Matrice ETF World"}</span>
                </button>
              </>
            )}

            {subTab === "managers" && (
              <>
                <div className={styles.segmented} role="group" aria-label="Filtre Top N positions">
                  {[5, 10, 15, 20, 25, 0].map(n => (
                    <button
                      key={n}
                      type="button"
                      className={`${styles.segBtn} ${managersTopN === n ? styles.segBtnActive : ""}`}
                      onClick={() => setManagersTopN(n)}
                    >
                      {n === 0 ? "Toutes" : `Top ${n}`}
                    </button>
                  ))}
                </div>
                {managersData && managersData.available_sectors.length > 0 && (
                  <select
                    className={styles.selectInput}
                    value={managersSector}
                    onChange={e => setManagersSector(e.target.value)}
                    aria-label="Secteur"
                  >
                    <option value="">Tous secteurs</option>
                    {managersData.available_sectors.map(s => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                )}
              </>
            )}
          </div>

          <div className={styles.searchWrap}>
            <Search size={13} className={styles.searchIcon} />
            <input
              type="text"
              className={styles.searchInput}
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Rechercher un titre, pays, gérant…"
              aria-label="Rechercher dans le rapport"
            />
            {search && (
              <button type="button" className={styles.clearBtn} onClick={() => setSearch("")} aria-label="Effacer">
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      </div>

      {syncMsg && <div className={styles.noticeBanner}>{syncMsg}</div>}

      <FinanceHelpBanner
        storageId="thematic"
        title="Comprendre les Rapports Thématiques (REITs, Holdings & 13F)"
        summary="Ratios immobiliers (FFO, LTV, ICR) et délais réglementaires des déclarations SEC 13F"
        points={[
          {
            label: "REITs : FFO, LTV & ICR",
            text: "Le P/FFO remplace le PER pour les foncières ; visez LTV < 45 % et ICR > 3,0× pour sécuriser le dividende.",
            termKey: "reit_ffo",
          },
          {
            label: "Holdings & Décote ANR",
            text: "Un P/B faible signale souvent une décote de holding par rapport à la valeur liquidative (ANR) de ses participations.",
          },
          {
            label: "Convictions Gérants (SEC 13F)",
            text: "Positions US > 100 M$ publiées avec jusqu'à 45 jours de délai légal, sans les positions courtes ni actions hors-US.",
            termKey: "sec_13f_lag",
          },
        ]}
      />

      {error && (
        <div className={`${styles.stateBox} ${styles.errorBox}`} role="alert">
          <AlertTriangle size={20} />
          <span>{error}</span>
          <button type="button" className={styles.actionBtn} onClick={() => setReloadNonce(n => n + 1)}>
            Réessayer
          </button>
        </div>
      )}

      {loading && !error && (
        <div className={styles.stateBox} role="status">
          <LoaderCircle size={20} className={styles.spin} />
          <span>Calcul du rapport thématique sur l&apos;entrepôt local…</span>
        </div>
      )}

      {/* ── VUE 1 : REIT & INFRASTRUCTURES ────────────────────────────────── */}
      {!loading && !error && subTab === "reits" && reitData && (
        <>
          <div className={styles.kpiGrid}>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Foncières &amp; Infra affichées</span>
              <span className={styles.kpiValue}>{reitData.filtered_count}</span>
              <span className={styles.kpiHint}>sur {reitData.total_universe} en base locale</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Rendement médian</span>
              <span className={styles.kpiValue}>{fmtNum(reitData.summary.median_yield_pct, 2, "%")}</span>
              <span className={styles.kpiHint}>Dividende annuel</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>VE / EBITDA médian</span>
              <span className={styles.kpiValue}>{fmtNum(reitData.summary.median_ev_ebitda, 1, "x")}</span>
              <span className={styles.kpiHint}>Valorisation d&apos;entreprise</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Sûreté V2 REIT moyenne</span>
              <span className={styles.kpiValue}>
                {reitData.summary.avg_safety_score != null ? `${reitData.summary.avg_safety_score}/100` : "—"}
              </span>
              <span className={styles.kpiHint}>Régime LTV + ICR + CFO</span>
            </div>
          </div>

          {reitData.items.length === 0 ? (
            <div className={styles.stateBox}>
              <Building2 size={22} />
              <strong>Aucune foncière trouvée dans l&apos;entrepôt local pour ces filtres.</strong>
              <span>Synchronisez les indices/bourses dans l&apos;onglet Synchronisation ou élargissez la zone.</span>
            </div>
          ) : (
            <FinanceInteractiveDataTable
              tableId={`thematic-reits-${reitView}`}
              rows={reitData.items}
              rowId={r => r.eod_ticker || r.symbol}
              columns={reitColumns}
              defaultSortCol="market_cap"
              defaultSortDir="desc"
              wrapClassName={styles.tableWrap}
              tableClassName={styles.table}
            />
          )}
        </>
      )}

      {/* ── VUE 2 : HOLDINGS & PRIVATE EQUITY ─────────────────────────────── */}
      {!loading && !error && subTab === "holdings" && holdingsData && (
        <>
          <div className={styles.kpiGrid}>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Holdings &amp; PE suivis</span>
              <span className={styles.kpiValue}>{holdingsData.filtered_count}</span>
              <span className={styles.kpiHint}>sur {holdingsData.curated_total} du référentiel</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>P/B médian</span>
              <span className={styles.kpiValue}>{fmtNum(holdingsData.summary.median_pb, 2, "x")}</span>
              <span className={styles.kpiHint}>Prix / Actif net comptable</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Sortino moyen</span>
              <span className={styles.kpiValue}>{fmtNum(holdingsData.summary.avg_sortino, 2)}</span>
              <span className={styles.kpiHint}>Ulcer moy. {fmtNum(holdingsData.summary.avg_ulcer_pct, 1, "%")}</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Leaders vs {holdingsData.benchmark.label}</span>
              <span className={styles.kpiValue}>{holdingsData.summary.leaders_count}</span>
              <span className={styles.kpiHint}>Surperformance + risque maîtrisé</span>
            </div>
          </div>

          {showMatrix && holdingsData.items.length > 0 && (
            <HoldingsEfficiencyMatrix
              items={holdingsData.items}
              benchmark={holdingsData.benchmark}
              onSelectSymbol={sym => onSelectSymbol(sym, "fundamentals")}
            />
          )}

          {holdingsData.items.length === 0 ? (
            <div className={styles.stateBox}>
              <Briefcase size={22} />
              <strong>Aucune holding trouvée dans l&apos;entrepôt local pour ces filtres.</strong>
              <span>Synchronisez les indices principaux (S&amp;P 500, CAC 40, STOXX 600, FTSE) pour peupler l&apos;univers.</span>
            </div>
          ) : (
            <FinanceInteractiveDataTable
              tableId={`thematic-holdings-${holdingView}`}
              rows={holdingsData.items}
              rowId={r => r.eod_ticker || r.symbol}
              columns={holdingsColumns}
              defaultSortCol={holdingView === "risk" ? "efficiency_score" : "market_cap"}
              defaultSortDir="desc"
              wrapClassName={styles.tableWrap}
              tableClassName={styles.table}
            />
          )}
        </>
      )}

      {/* ── VUE 3 : CONVICTIONS DES GÉRANTS ───────────────────────────────── */}
      {!loading && !error && subTab === "managers" && managersData && (
        <>
          <div className={styles.kpiGrid}>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Source active</span>
              <span className={styles.kpiValue}>
                {managersData.source === "sec_13f" ? "SEC EDGAR 13F" : "Holders locaux"}
              </span>
              <span className={styles.kpiHint}>
                {managersData.source === "sec_13f"
                  ? "Dépôts trimestriels officiels (0 crédit)"
                  : "Cliquez sur Synchroniser SEC 13F pour les super-investisseurs"}
              </span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Fonds / Gérants analysés</span>
              <span className={styles.kpiValue}>{managersData.managers_analyzed}</span>
              <span className={styles.kpiHint}>Référentiel {managersData.curated_managers_count} gérants 13F</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Actions en conviction</span>
              <span className={styles.kpiValue}>{managersData.filtered_count}</span>
              <span className={styles.kpiHint}>
                {managersTopN === 0 ? "Toutes positions" : `Présentes dans le Top ${managersTopN}`}
              </span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Dernière synchro 13F</span>
              <span className={styles.kpiValue}>
                {managersData.last_synced_at
                  ? new Date(managersData.last_synced_at).toLocaleDateString("fr-FR")
                  : "Jamais"}
              </span>
              <span className={styles.kpiHint}>Mise à jour manuelle gratuite</span>
            </div>
          </div>

          {managersData.items.length === 0 ? (
            <div className={styles.stateBox}>
              <Users size={22} />
              <strong>Aucune position de gérant disponible localement.</strong>
              <span>Cliquez sur « Synchroniser SEC 13F (gratuit) » ci-dessus pour charger les portefeuilles des grands gérants.</span>
            </div>
          ) : (
            <FinanceInteractiveDataTable
              tableId="thematic-managers-13f"
              rows={managersData.items}
              rowId={r => r.eod_ticker || r.symbol}
              columns={managersColumns}
              defaultSortCol="funds_count"
              defaultSortDir="desc"
              wrapClassName={styles.tableWrap}
              tableClassName={styles.table}
            />
          )}
        </>
      )}
    </div>
  );
}
