"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CandlestickChart,
  Filter,
  GitCompareArrows,
  LoaderCircle,
  RefreshCw,
  Search,
  X,
} from "lucide-react";

import {
  FinanceInteractiveDataTable,
  sortRowsNullLast,
  type FinanceInteractiveCol,
} from "@/components/finance-reorderable-th";
import {
  fetchStockPeers,
  filterPeersLocally,
  formatPeerDelta,
  formatPeerMarketCap,
  type FinancePeerGeo,
  type FinancePeerItem,
  type FinancePeerScope,
  type FinancePeersResponse,
} from "@/lib/finance-api";

import styles from "./finance-peers-panel.module.css";

type ColumnLens = "summary" | "valuation" | "profitability" | "dividends";

type PeerTableRow =
  | { kind: "target"; item: FinancePeerItem }
  | { kind: "median"; item: FinancePeerItem }
  | { kind: "peer"; item: FinancePeerItem };

type FinancePeersPanelProps = {
  symbol: string;
  isActive: boolean;
  onSelectSymbol: (symbol: string, openTab?: "fundamentals" | "chart_tech") => void;
  onOpenScreenerSector?: (sector: string) => void;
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

function buildMedianRowItem(data: FinancePeersResponse): FinancePeerItem {
  const m = data.medians;
  return {
    symbol: "__MEDIAN__",
    eod_ticker: "__MEDIAN__",
    name: `Médiane des pairs (${data.peers.length})`,
    exchange: "",
    country: "",
    market_zone: "",
    currency: data.target.currency || "",
    sector: data.target.sector,
    canonical_sector: data.target.canonical_sector,
    sector_label: data.target.sector_label,
    industry: data.target.industry,
    cap_category: "",
    market_cap: m.market_cap,
    price: null,
    change_1d_pct: null,
    change_1m_pct: null,
    change_ytd_pct: null,
    change_1y_pct: m.change_1y_pct,
    pe_ttm: m.pe_ttm,
    pe_forward: m.pe_forward,
    peg_ratio: null,
    ev_ebitda: m.ev_ebitda,
    pb_ratio: m.pb_ratio,
    fcf_yield_pct: m.fcf_yield_pct,
    dividend_yield_pct: m.dividend_yield_pct,
    roic_pct: m.roic_pct,
    roe_pct: m.roe_pct,
    gross_margin_pct: null,
    op_margin_pct: m.op_margin_pct,
    net_margin_pct: m.net_margin_pct,
    net_debt_ebitda: m.net_debt_ebitda,
    debt_to_equity_pct: null,
    rev_cagr_3y_pct: m.rev_cagr_3y_pct,
    eps_cagr_3y_pct: m.eps_cagr_3y_pct,
    beta: null,
    analyst_upside_pct: null,
    ih_score: m.ih_score,
    piotroski_f: null,
    mos_intrinsic_pct: m.mos_intrinsic_pct,
    div_safety_score: m.div_safety_score,
    has_fundamentals: true,
  };
}

export function FinancePeersPanel({
  symbol,
  isActive,
  onSelectSymbol,
  onOpenScreenerSector,
}: FinancePeersPanelProps) {
  const [scope, setScope] = useState<FinancePeerScope>("auto");
  const [geo, setGeo] = useState<FinancePeerGeo>("all");
  const [lens, setLens] = useState<ColumnLens>("summary");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortCol, setSortCol] = useState<string | null>("similarity_score");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [reloadNonce, setReloadNonce] = useState(0);

  const [data, setData] = useState<FinancePeersResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cleanSymbol = symbol.trim();

  useEffect(() => {
    if (!isActive || !cleanSymbol) return;
    const ctrl = new AbortController();
    let active = true;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchStockPeers(cleanSymbol, {
          scope,
          geo,
          limit: 30,
          signal: ctrl.signal,
        });
        if (!active) return;
        setData(res);
      } catch (err) {
        if (!active || ctrl.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Impossible de charger les concurrents.");
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();
    return () => {
      active = false;
      ctrl.abort();
    };
  }, [cleanSymbol, geo, isActive, reloadNonce, scope]);

  const handleSort = (colId: string) => {
    if (sortCol === colId) {
      setSortDir(prev => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortCol(colId);
      setSortDir(colId === "company" ? "asc" : "desc");
    }
  };

  const columns = useMemo<FinanceInteractiveCol<PeerTableRow>[]>(() => {
    const companyCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "company",
      label: "Société",
      plainTitle: "Nom, ticker et lien d'appartenance (industrie ou secteur)",
      align: "left",
      sortValue: r => r.item.name,
      renderCell: r => {
        if (r.kind === "median") {
          return (
            <div className={styles.companyCell}>
              <span className={styles.companyName}>{r.item.name}</span>
            </div>
          );
        }
        const p = r.item;
        const targetSym = p.eod_ticker || p.symbol;
        return (
          <div className={styles.companyCell}>
            {r.kind === "peer" ? (
              <button
                type="button"
                className={styles.companyBtn}
                onClick={() => onSelectSymbol(targetSym, "fundamentals")}
                title={`Ouvrir la fiche de ${p.name} (${targetSym})`}
              >
                <span className={styles.companyName}>{p.name}</span>
                <span className={styles.companyMeta}>
                  <span className={styles.tickerCode}>{targetSym}</span>
                  {p.country && <span>{p.country}</span>}
                  <span className={p.match_level === "industry" ? styles.tagIndustry : styles.tagSector}>
                    {p.match_level === "industry" ? "Industrie" : "Secteur"}
                  </span>
                </span>
              </button>
            ) : (
              <div className={styles.companyBtn}>
                <span className={styles.companyName}>{p.name}</span>
                <span className={styles.companyMeta}>
                  <span className={styles.tickerCode}>{targetSym}</span>
                  {p.country && <span>{p.country}</span>}
                  <span className={styles.tagTarget}>Cible</span>
                </span>
              </div>
            )}
            {r.kind === "peer" && (
              <button
                type="button"
                className={styles.chartActionBtn}
                onClick={() => onSelectSymbol(targetSym, "chart_tech")}
                title={`Ouvrir le graphique technique de ${targetSym}`}
                aria-label={`Graphique technique de ${p.name}`}
              >
                <CandlestickChart size={14} />
              </button>
            )}
          </div>
        );
      },
    };

    const mcapCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "market_cap",
      label: "Cap.",
      termId: "market_cap",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.market_cap,
      renderCell: r => formatPeerMarketCap(r.item.market_cap, r.item.currency),
    };

    const peCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "pe_ttm",
      label: "PER",
      termId: "pe_ttm",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.pe_ttm,
      renderCell: r => fmtNum(r.item.pe_ttm, 1, "x"),
    };

    const peFwdCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "pe_forward",
      label: "PER Fwd",
      termId: "pe_forward",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.pe_forward,
      renderCell: r => fmtNum(r.item.pe_forward, 1, "x"),
    };

    const evEbitdaCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "ev_ebitda",
      label: "EV/EBITDA",
      termId: "ev_ebitda",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.ev_ebitda,
      renderCell: r => fmtNum(r.item.ev_ebitda, 1, "x"),
    };

    const pbCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "pb_ratio",
      label: "P/B",
      termId: "pb_ratio",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.pb_ratio,
      renderCell: r => fmtNum(r.item.pb_ratio, 2, "x"),
    };

    const fcfYieldCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "fcf_yield_pct",
      label: "FCF Yield",
      termId: "fcf_yield_pct",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.fcf_yield_pct,
      renderCell: r => fmtNum(r.item.fcf_yield_pct, 1, "%"),
    };

    const opMarginCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "op_margin_pct",
      label: "Marge Op.",
      termId: "op_margin_pct",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.op_margin_pct,
      renderCell: r => fmtNum(r.item.op_margin_pct, 1, "%"),
    };

    const netMarginCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "net_margin_pct",
      label: "Marge Nette",
      termId: "net_margin_pct",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.net_margin_pct,
      renderCell: r => fmtNum(r.item.net_margin_pct, 1, "%"),
    };

    const roeCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "roe_pct",
      label: "ROE",
      termId: "roe_pct",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.roe_pct,
      renderCell: r => fmtNum(r.item.roe_pct, 1, "%"),
    };

    const roicCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "roic_pct",
      label: "ROIC",
      termId: "roic_pct",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.roic_pct,
      renderCell: r => fmtNum(r.item.roic_pct, 1, "%"),
    };

    const revCagrCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "rev_cagr_3y_pct",
      label: "CA 3A",
      termId: "rev_cagr_3y_pct",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.rev_cagr_3y_pct,
      renderCell: r => {
        const v = r.item.rev_cagr_3y_pct;
        if (v == null) return "—";
        return <span className={v >= 0 ? styles.posText : styles.negText}>{fmtSignedPct(v, 1)}</span>;
      },
    };

    const epsCagrCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "eps_cagr_3y_pct",
      label: "BPA 3A",
      termId: "eps_cagr_3y_pct",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.eps_cagr_3y_pct,
      renderCell: r => {
        const v = r.item.eps_cagr_3y_pct;
        if (v == null) return "—";
        return <span className={v >= 0 ? styles.posText : styles.negText}>{fmtSignedPct(v, 1)}</span>;
      },
    };

    const debtCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "net_debt_ebitda",
      label: "Dette/EBITDA",
      termId: "net_debt_ebitda",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.net_debt_ebitda,
      renderCell: r => fmtNum(r.item.net_debt_ebitda, 1, "x"),
    };

    const divYieldCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "dividend_yield_pct",
      label: "Dividende",
      termId: "dividend_yield_pct",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.dividend_yield_pct,
      renderCell: r => fmtNum(r.item.dividend_yield_pct, 2, "%"),
    };

    const safetyCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "div_safety_score",
      label: "Sûreté Div.",
      termId: "div_safety_score",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.div_safety_score,
      renderCell: r => (r.item.div_safety_score != null ? `${Math.round(r.item.div_safety_score)}/100` : "—"),
    };

    const ihCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "ih_score",
      label: "Score IH",
      termId: "ih_score",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.ih_score,
      renderCell: r => (r.item.ih_score != null ? `${r.item.ih_score.toFixed(1).replace(".", ",")}/20` : "—"),
    };

    const mosCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "mos_intrinsic_pct",
      label: "Marge Séc.",
      termId: "mos_intrinsic_pct",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.mos_intrinsic_pct,
      renderCell: r => {
        const v = r.item.mos_intrinsic_pct;
        if (v == null) return "—";
        return <span className={v >= 0 ? styles.posText : styles.negText}>{fmtSignedPct(v, 0)}</span>;
      },
    };

    const perf1yCol: FinanceInteractiveCol<PeerTableRow> = {
      id: "change_1y_pct",
      label: "Perf 1A",
      termId: "change_1y_pct",
      align: "right",
      tdClassName: styles.numCell,
      sortValue: r => r.item.change_1y_pct,
      renderCell: r => {
        const v = r.item.change_1y_pct;
        if (v == null) return "—";
        return <span className={v >= 0 ? styles.posText : styles.negText}>{fmtSignedPct(v, 1)}</span>;
      },
    };

    if (lens === "valuation") {
      return [companyCol, mcapCol, peCol, peFwdCol, evEbitdaCol, pbCol, fcfYieldCol, mosCol, perf1yCol];
    }
    if (lens === "profitability") {
      return [companyCol, mcapCol, opMarginCol, netMarginCol, roeCol, roicCol, revCagrCol, epsCagrCol, debtCol];
    }
    if (lens === "dividends") {
      return [companyCol, mcapCol, divYieldCol, safetyCol, ihCol, mosCol, debtCol, perf1yCol];
    }
    return [companyCol, mcapCol, peCol, evEbitdaCol, opMarginCol, roeCol, revCagrCol, divYieldCol, ihCol, perf1yCol];
  }, [lens, onSelectSymbol]);

  const tableRows = useMemo<PeerTableRow[]>(() => {
    if (!data) return [];
    const filtered = filterPeersLocally(data.peers, searchQuery);
    const peerRows: PeerTableRow[] = filtered.map(item => ({ kind: "peer", item }));

    let sortedPeers = peerRows;
    if (sortCol && sortCol !== "similarity_score") {
      const getters: Record<string, ((r: PeerTableRow) => number | string | null | undefined) | undefined> = {};
      for (const c of columns) {
        if (c.sortValue) getters[c.id] = c.sortValue;
      }
      sortedPeers = sortRowsNullLast(peerRows, sortCol, sortDir, getters);
    } else if (sortCol === "similarity_score" && sortDir === "asc") {
      sortedPeers = [...peerRows].reverse();
    }

    const pinned: PeerTableRow[] = [{ kind: "target", item: data.target }];
    if (data.peers.length > 0) {
      pinned.push({ kind: "median", item: buildMedianRowItem(data) });
    }
    return [...pinned, ...sortedPeers];
  }, [columns, data, searchQuery, sortCol, sortDir]);

  const valVerdict = data?.positioning.valuation.verdict ?? "na";
  const valVerdictLabel =
    valVerdict === "discount"
      ? "Décote"
      : valVerdict === "premium"
        ? "Prime"
        : valVerdict === "inline"
          ? "En ligne"
          : "N/D";
  const valVerdictCls =
    valVerdict === "discount"
      ? styles.verdictGood
      : valVerdict === "premium"
        ? styles.verdictWarn
        : styles.verdictNeutral;

  return (
    <div className={styles.container}>
      <div className={styles.headerCard}>
        <div className={styles.headerTop}>
          <div className={styles.titleGroup}>
            <h3 className={styles.title}>
              <GitCompareArrows size={17} />
              <span>Concurrents &amp; Pairs sectoriels</span>
            </h3>
            <div className={styles.sectorBadges}>
              {data?.target.canonical_sector && (
                <span className={styles.sectorPill}>
                  <Building2 size={12} />
                  {data.target.sector_label || data.target.canonical_sector}
                </span>
              )}
              {data?.target.industry && (
                <span className={styles.industryPill}>{data.target.industry}</span>
              )}
              {data && (
                <span className={styles.countMeta}>
                  {data.counts.industry_total} dans l&apos;industrie · {data.counts.sector_total} dans le secteur (base locale, 0 crédit)
                </span>
              )}
            </div>
          </div>

          <div className={styles.headerActions}>
            {onOpenScreenerSector && data?.target.canonical_sector && (
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => onOpenScreenerSector(data.target.canonical_sector)}
              >
                <Filter size={13} />
                <span>Ouvrir le secteur dans le Screener</span>
              </button>
            )}
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => setReloadNonce(n => n + 1)}
              disabled={loading}
              aria-label="Actualiser les concurrents"
            >
              <RefreshCw size={13} className={loading ? styles.spin : undefined} />
              <span>Actualiser</span>
            </button>
          </div>
        </div>

        <div className={styles.controlsRow}>
          <div className={styles.controlGroup}>
            <div className={styles.segmented} role="group" aria-label="Portée sectorielle">
              {(
                [
                  { id: "auto", label: "Auto" },
                  { id: "industry", label: "Même industrie" },
                  { id: "sector", label: "Même secteur" },
                ] as const
              ).map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  className={`${styles.segBtn} ${scope === opt.id ? styles.segBtnActive : ""}`}
                  onClick={() => setScope(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className={styles.segmented} role="group" aria-label="Filtre géographique">
              {(
                [
                  { id: "all", label: "Monde" },
                  { id: "zone", label: "Même zone" },
                  { id: "country", label: "Même pays" },
                ] as const
              ).map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  className={`${styles.segBtn} ${geo === opt.id ? styles.segBtnActive : ""}`}
                  onClick={() => setGeo(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.searchWrap}>
            <Search size={13} className={styles.searchIcon} />
            <input
              type="text"
              className={styles.searchInput}
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Filtrer un concurrent..."
              aria-label="Filtrer les concurrents affichés"
            />
            {searchQuery && (
              <button
                type="button"
                className={styles.clearBtn}
                onClick={() => setSearchQuery("")}
                aria-label="Effacer le filtre"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      </div>

      {loading && !data && (
        <div className={styles.stateBox} role="status">
          <LoaderCircle size={20} className={styles.spin} />
          <span>Analyse des concurrents et calcul des médianes sectorielles…</span>
        </div>
      )}

      {error && (
        <div className={`${styles.stateBox} ${styles.errorBox}`} role="alert">
          <AlertTriangle size={20} />
          <span>{error}</span>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => setReloadNonce(n => n + 1)}
          >
            Réessayer
          </button>
        </div>
      )}

      {data && !error && (
        <>
          {data.peers.length > 0 && (
            <div className={styles.kpiGrid}>
              <div className={styles.kpiCard}>
                <div className={styles.kpiHead}>
                  <span>Valorisation vs pairs</span>
                  <span className={`${styles.verdictBadge} ${valVerdictCls}`}>{valVerdictLabel}</span>
                </div>
                <div className={styles.kpiValue}>
                  PER {fmtNum(data.target.pe_ttm, 1, "x")}
                </div>
                <div className={styles.kpiSub}>
                  Médiane {fmtNum(data.medians.pe_ttm, 1, "x")}
                  {data.positioning.valuation.pe_delta_pct != null && (
                    <> ({formatPeerDelta(data.positioning.valuation.pe_delta_pct, "%")})</>
                  )}
                  {data.positioning.valuation.pe_rank && (
                    <> · {data.positioning.valuation.pe_rank.rank}ᵉ/{data.positioning.valuation.pe_rank.total}</>
                  )}
                </div>
              </div>

              <div className={styles.kpiCard}>
                <div className={styles.kpiHead}>
                  <span>Rentabilité opérationnelle</span>
                  {data.positioning.profitability.op_margin_rank && (
                    <span className={`${styles.verdictBadge} ${styles.verdictNeutral}`}>
                      {data.positioning.profitability.op_margin_rank.rank}ᵉ/{data.positioning.profitability.op_margin_rank.total}
                    </span>
                  )}
                </div>
                <div className={styles.kpiValue}>
                  {fmtNum(data.target.op_margin_pct, 1, "%")}
                </div>
                <div className={styles.kpiSub}>
                  Médiane {fmtNum(data.medians.op_margin_pct, 1, "%")}
                  {data.positioning.profitability.op_margin_delta_pts != null && (
                    <> ({formatPeerDelta(data.positioning.profitability.op_margin_delta_pts, "pts")})</>
                  )}
                </div>
              </div>

              <div className={styles.kpiCard}>
                <div className={styles.kpiHead}>
                  <span>Croissance CA (3 ans)</span>
                  {data.positioning.growth.rev_cagr_3y_rank && (
                    <span className={`${styles.verdictBadge} ${styles.verdictNeutral}`}>
                      {data.positioning.growth.rev_cagr_3y_rank.rank}ᵉ/{data.positioning.growth.rev_cagr_3y_rank.total}
                    </span>
                  )}
                </div>
                <div className={styles.kpiValue}>
                  {fmtSignedPct(data.target.rev_cagr_3y_pct, 1)}
                </div>
                <div className={styles.kpiSub}>
                  Médiane {fmtSignedPct(data.medians.rev_cagr_3y_pct, 1)}
                  {data.positioning.growth.rev_cagr_3y_delta_pts != null && (
                    <> ({formatPeerDelta(data.positioning.growth.rev_cagr_3y_delta_pts, "pts")})</>
                  )}
                </div>
              </div>

              <div className={styles.kpiCard}>
                <div className={styles.kpiHead}>
                  <span>Qualité (Score IH)</span>
                  {data.positioning.quality.ih_score_rank && (
                    <span className={`${styles.verdictBadge} ${styles.verdictNeutral}`}>
                      {data.positioning.quality.ih_score_rank.rank}ᵉ/{data.positioning.quality.ih_score_rank.total}
                    </span>
                  )}
                </div>
                <div className={styles.kpiValue}>
                  {data.target.ih_score != null ? `${data.target.ih_score.toFixed(1).replace(".", ",")}/20` : "—"}
                </div>
                <div className={styles.kpiSub}>
                  Médiane {data.medians.ih_score != null ? `${data.medians.ih_score.toFixed(1).replace(".", ",")}/20` : "—"}
                  {data.positioning.quality.ih_score_delta_pts != null && (
                    <> ({formatPeerDelta(data.positioning.quality.ih_score_delta_pts, "pts")})</>
                  )}
                </div>
              </div>
            </div>
          )}

          {data.peers.length === 0 ? (
            <div className={styles.stateBox}>
              <Building2 size={22} />
              <strong>Aucun concurrent trouvé pour ces critères dans l&apos;entrepôt local.</strong>
              <span>
                {!data.target.canonical_sector && !data.target.industry
                  ? "Le secteur et l'industrie de ce titre ne sont pas encore renseignés. Rafraîchissez sa Fiche Complète pour récupérer ses fondamentaux."
                  : "Essayez d'élargir la portée (« Même secteur » ou « Monde »), ou synchronisez davantage d'indices dans l'onglet Synchronisation."}
              </span>
              {(scope === "industry" || geo !== "all") && (
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => {
                    setScope("sector");
                    setGeo("all");
                  }}
                >
                  Élargir à tout le secteur (Monde)
                </button>
              )}
            </div>
          ) : (
            <>
              <div className={styles.lensBar}>
                <div className={styles.segmented} role="tablist" aria-label="Vue des colonnes">
                  {(
                    [
                      { id: "summary", label: "Synthèse" },
                      { id: "valuation", label: "Valorisation" },
                      { id: "profitability", label: "Rentabilité & Croissance" },
                      { id: "dividends", label: "Dividendes & Scores" },
                    ] as const
                  ).map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={lens === tab.id}
                      className={`${styles.segBtn} ${lens === tab.id ? styles.segBtnActive : ""}`}
                      onClick={() => setLens(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <span className={styles.countMeta}>
                  {tableRows.length - 2} affiché(s) · Cliquez sur un titre pour ouvrir sa fiche
                </span>
              </div>

              <FinanceInteractiveDataTable
                tableId={`finance-peers-${lens}`}
                rows={tableRows}
                rowId={r => `${r.kind}:${r.item.eod_ticker || r.item.symbol}`}
                columns={columns}
                externalSortCol={sortCol}
                externalSortDir={sortDir}
                onExternalSort={handleSort}
                wrapClassName={styles.tableWrap}
                tableClassName={styles.table}
                rowClassName={r =>
                  r.kind === "target"
                    ? styles.targetRow
                    : r.kind === "median"
                      ? styles.medianRow
                      : undefined
                }
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
