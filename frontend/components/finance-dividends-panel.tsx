"use client";

import {
  AlertTriangle,
  Award,
  Calculator,
  Coins,
  Crown,
  Download,
  FileText,
  Globe,
  LineChart,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FinanceInteractiveDataTable, type FinanceInteractiveCol } from "@/components/finance-reorderable-th";

import {
  exportScreenerToWatchlist,
  fetchDividendUniverses,
  hydrateDividendUniverse,
  queryFinanceScreener,
  type DividendUniverseSummary,
  type ScreenerQueryRequest,
  type ScreenerRow,
  type ScreenerRule,
} from "@/lib/api";
import { estimateAnnualDividendIncome } from "@/lib/finance-screener-columns";

import styles from "./finance-dividends-panel.module.css";

type DividendProfileId =
  | "dividend_kings"
  | "dividend_aristocrats"
  | "dividend_achievers_growth"
  | "high_yield_safe"
  | "total_shareholder_yield"
  | "europe_pea_yield";

type DividendProfileDef = {
  id: DividendProfileId;
  presetId: string | null;
  title: string;
  tag: string;
  description: string;
  defaultZone: string;
  defaultMinYield: string;
  defaultMinStreak: string;
  defaultMinSafety: string;
  defaultIncludeFinReits: boolean;
  defaultSort: string;
  icon: "crown" | "award" | "trending" | "coins" | "refresh" | "globe";
};

const DIVIDEND_PROFILES: readonly DividendProfileDef[] = [
  {
    id: "dividend_kings",
    presetId: "dividend_kings",
    title: "Dividend Kings",
    tag: "≥ 50 ans",
    description: "Élite historique : au moins 50 années consécutives d'augmentation du dividende sans coupe.",
    defaultZone: "",
    defaultMinYield: "",
    defaultMinStreak: "50",
    defaultMinSafety: "",
    defaultIncludeFinReits: true,
    defaultSort: "div_consecutive_growth_years",
    icon: "crown",
  },
  {
    id: "dividend_aristocrats",
    presetId: "dividend_aristocrats",
    title: "Dividend Aristocrats",
    tag: "≥ 25 ans",
    description: "Champions US & Europe (Air Liquide, L'Oréal, Sanofi, KO, JNJ, Realty Income…) ≥ 25 ans.",
    defaultZone: "",
    defaultMinYield: "",
    defaultMinStreak: "25",
    defaultMinSafety: "55",
    defaultIncludeFinReits: true,
    defaultSort: "div_safety_score",
    icon: "award",
  },
  {
    id: "dividend_achievers_growth",
    presetId: "dividend_achievers_growth",
    title: "Dividendes Croissants",
    tag: "≥ 10 ans · TCAM",
    description: "Croissance régulière du coupon ≥ 5 %/an, Score de Chowder élevé et couverture FCF saine.",
    defaultZone: "",
    defaultMinYield: "2",
    defaultMinStreak: "10",
    defaultMinSafety: "60",
    defaultIncludeFinReits: true,
    defaultSort: "chowder_score",
    icon: "trending",
  },
  {
    id: "high_yield_safe",
    presetId: "high_yield_safe",
    title: "Forts Dividendes Sûrs",
    tag: "4,5 % – 10 %",
    description: "Revenu immédiat élevé filtré anti-yield trap (inclut Banques, Assurances, Utilities & REITs).",
    defaultZone: "",
    defaultMinYield: "4.5",
    defaultMinStreak: "",
    defaultMinSafety: "60",
    defaultIncludeFinReits: true,
    defaultSort: "dividend_yield_pct",
    icon: "coins",
  },
  {
    id: "total_shareholder_yield",
    presetId: "total_shareholder_yield",
    title: "Rendement Global",
    tag: "Div. + Rachats",
    description: "Shareholder Yield ≥ 6 % (dividendes + rachats nets d'actions) financé par le Free Cash-Flow.",
    defaultZone: "",
    defaultMinYield: "2",
    defaultMinStreak: "",
    defaultMinSafety: "55",
    defaultIncludeFinReits: true,
    defaultSort: "shareholder_yield_pct",
    icon: "refresh",
  },
  {
    id: "europe_pea_yield",
    presetId: null,
    title: "Rendement Europe / PEA",
    tag: "Europe · ≥ 3,5 %",
    description: "Actions européennes et zone euro à rendement solide et profil fondamental vérifié.",
    defaultZone: "europe",
    defaultMinYield: "3.5",
    defaultMinStreak: "",
    defaultMinSafety: "55",
    defaultIncludeFinReits: true,
    defaultSort: "dividend_yield_pct",
    icon: "globe",
  },
];

type FinanceDividendsPanelProps = {
  onOpenStock: (target: string, displayName: string, openTab: "fundamentals" | "chart_tech") => void | Promise<void>;
  onOpenScreener?: () => void;
  onWatchlistExported?: (listId: string) => void | Promise<void>;
};

function ProfileIcon({ kind }: { kind: DividendProfileDef["icon"] }) {
  switch (kind) {
    case "crown":
      return <Crown size={15} />;
    case "award":
      return <Award size={15} />;
    case "trending":
      return <TrendingUp size={15} />;
    case "coins":
      return <Coins size={15} />;
    case "refresh":
      return <RefreshCw size={15} />;
    case "globe":
      return <Globe size={15} />;
  }
}

function fmtPct(v: number | null | undefined, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toFixed(digits)}%`;
}

function fmtFreq(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v >= 10) return "Mensuel";
  if (v >= 3) return "Trim.";
  if (v === 2) return "Sem.";
  return "Annuel";
}

function formatTierLabel(tier: number | null | undefined, streak: number | null | undefined): {
  text: string;
  tone: "pos" | "warn" | "neutral";
} | null {
  const s = streak != null && Number.isFinite(streak) ? Math.round(streak) : 0;
  if ((tier != null && tier >= 4) || s >= 50) {
    return { text: s > 0 ? `King ${s}a` : "King", tone: "pos" };
  }
  if ((tier != null && tier >= 3) || s >= 25) {
    return { text: s > 0 ? `Aristocrat ${s}a` : "Aristocrat", tone: "pos" };
  }
  if ((tier != null && tier >= 2) || s >= 10) {
    return { text: s > 0 ? `Achiever ${s}a` : "Achiever", tone: "warn" };
  }
  if ((tier != null && tier >= 1) || s >= 5) {
    return { text: s > 0 ? `${s} ans` : "Contender", tone: "neutral" };
  }
  return null;
}

export function FinanceDividendsPanel({
  onOpenStock,
  onOpenScreener,
  onWatchlistExported,
}: FinanceDividendsPanelProps) {
  const [activeProfile, setActiveProfile] = useState<DividendProfileId>("dividend_kings");
  const [marketZone, setMarketZone] = useState<string>("");
  const [minYield, setMinYield] = useState<string>("");
  const [minStreak, setMinStreak] = useState<string>("50");
  const [minSafety, setMinSafety] = useState<string>("");
  const [frequency, setFrequency] = useState<string>("");
  const [includeFinReits, setIncludeFinReits] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortBy, setSortBy] = useState<string>("div_consecutive_growth_years");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const [simCapital, setSimCapital] = useState<string>("10000");

  const [items, setItems] = useState<ScreenerRow[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [universes, setUniverses] = useState<DividendUniverseSummary[]>([]);
  const [hydrating, setHydrating] = useState<boolean>(false);
  const [hydrateMsg, setHydrateMsg] = useState<string | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);

  const reqIdRef = useRef(0);

  const loadUniverses = useCallback(async () => {
    try {
      const res = await fetchDividendUniverses();
      setUniverses(res.universes || []);
    } catch {
      /* non bloquant */
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchDividendUniverses()
      .then(res => {
        if (!cancelled) setUniverses(res.universes || []);
      })
      .catch(() => {
        /* non bloquant */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const buildPayload = useCallback((): ScreenerQueryRequest => {
    const rules: ScreenerRule[] = [];
    const yMin = parseFloat(minYield);
    if (Number.isFinite(yMin) && yMin > 0) {
      if (activeProfile === "high_yield_safe") {
        rules.push({ kind: "metric", field: "dividend_yield_pct", op: "between", value: yMin, value_max: 11 });
      } else {
        rules.push({ kind: "metric", field: "dividend_yield_pct", op: "gte", value: yMin });
      }
    } else if (activeProfile === "total_shareholder_yield") {
      rules.push({ kind: "metric", field: "shareholder_yield_pct", op: "gte", value: 5 });
    } else if (!minStreak) {
      rules.push({ kind: "metric", field: "dividend_yield_pct", op: "gt", value: 0 });
    }

    const sMin = parseInt(minStreak, 10);
    if (Number.isFinite(sMin) && sMin > 0) {
      rules.push({ kind: "metric", field: "div_consecutive_growth_years", op: "gte", value: sMin });
    }

    const safMin = parseFloat(minSafety);
    if (Number.isFinite(safMin) && safMin > 0) {
      rules.push({ kind: "metric", field: "div_safety_score", op: "gte", value: safMin });
    }

    const freqVal = parseInt(frequency, 10);
    if (Number.isFinite(freqVal) && freqVal > 0) {
      if (freqVal === 12) {
        rules.push({ kind: "metric", field: "div_payments_per_year", op: "gte", value: 10 });
      } else {
        rules.push({ kind: "metric", field: "div_payments_per_year", op: "eq", value: freqVal });
      }
    }

    if (activeProfile === "total_shareholder_yield") {
      rules.push({ kind: "metric", field: "shareholder_yield_pct", op: "gte", value: 5.5 });
    }

    return {
      asset_type: "stock",
      market_zone: marketZone || undefined,
      search: searchQuery.trim() || undefined,
      exclude_financials_reits: !includeFinReits,
      rules,
      sort_by: sortBy,
      sort_dir: sortDir,
      limit: 100,
      offset: 0,
    };
  }, [activeProfile, frequency, includeFinReits, marketZone, minSafety, minStreak, minYield, searchQuery, sortBy, sortDir]);

  const runQuery = useCallback(async () => {
    const rid = ++reqIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await queryFinanceScreener(buildPayload());
      if (rid !== reqIdRef.current) return;
      setItems(res.items || []);
      setTotal(res.total ?? (res.items?.length || 0));
    } catch (err) {
      if (rid !== reqIdRef.current) return;
      setError(err instanceof Error ? err.message : "Impossible de charger les actions à dividendes.");
    } finally {
      if (rid === reqIdRef.current) {
        setLoading(false);
      }
    }
  }, [buildPayload]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runQuery();
    }, 140);
    return () => window.clearTimeout(timer);
  }, [runQuery]);

  function handleSelectProfile(profile: DividendProfileDef) {
    setActiveProfile(profile.id);
    setMarketZone(profile.defaultZone);
    setMinYield(profile.defaultMinYield);
    setMinStreak(profile.defaultMinStreak);
    setMinSafety(profile.defaultMinSafety);
    setFrequency("");
    setIncludeFinReits(profile.defaultIncludeFinReits);
    setSortBy(profile.defaultSort);
    setSortDir("desc");
  }

  function handleSort(field: string) {
    const mapped = field === "annual_dividend_eur" ? "dividend_yield_pct" : field;
    if (sortBy === mapped) {
      setSortDir(prev => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(mapped);
      setSortDir(mapped === "symbol" ? "asc" : "desc");
    }
  }

  async function handleHydrateMissing(target: "kings" | "aristocrats_us" | "aristocrats_eu" | "all") {
    setHydrating(true);
    setHydrateMsg(null);
    try {
      const res = await hydrateDividendUniverse(target);
      setHydrateMsg(
        res.queued_count > 0
          ? `${res.queued_count} titre(s) priorisés dans la file Données & Synchro (${res.seeded_count} nouveaux).`
          : "Tous les titres de cet univers disposent déjà de leurs fondamentaux.",
      );
      await loadUniverses();
      await runQuery();
    } catch (err) {
      setHydrateMsg(err instanceof Error ? err.message : "Erreur lors de l'hydratation.");
    } finally {
      setHydrating(false);
    }
  }

  async function handleExportWatchlist() {
    if (items.length === 0) return;
    setExporting(true);
    try {
      const prof = DIVIDEND_PROFILES.find(p => p.id === activeProfile);
      const listName = `Dividendes · ${prof?.title || "Sélection"}`;
      const exportItems = items.slice(0, 40).map(r => ({
        symbol: r.symbol,
        eod_ticker: r.eod_ticker || r.symbol,
        yahoo_symbol: r.yahoo_symbol || r.symbol,
        name: r.name,
        exchange: r.exchange,
        currency: r.currency,
      }));
      const res = await exportScreenerToWatchlist({
        list_name: listName,
        items: exportItems,
      });
      if (res.list?.id && onWatchlistExported) {
        await onWatchlistExported(res.list.id);
      }
      setHydrateMsg(`${res.added_count || exportItems.length} titres exportés dans la liste « ${listName} ».`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export impossible.");
    } finally {
      setExporting(false);
    }
  }

  const capitalNum = useMemo(() => {
    const parsed = parseFloat(simCapital.replace(/\s+/g, "").replace(",", "."));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [simCapital]);

  const avgTopYield = useMemo(() => {
    const valid = items
      .slice(0, 10)
      .map(r => r.dividend_yield_pct)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
    if (valid.length === 0) return null;
    return valid.reduce((a, b) => a + b, 0) / valid.length;
  }, [items]);

  const totalMissingAcrossUniverses = useMemo(
    () => universes.reduce((acc, u) => acc + (u.missing || 0), 0),
    [universes],
  );

  const avgSimIncome = useMemo(
    () => (capitalNum > 0 && avgTopYield != null ? estimateAnnualDividendIncome(capitalNum, avgTopYield) : null),
    [capitalNum, avgTopYield],
  );

  return (
    <div className={styles.root}>
      {/* En-tête */}
      <div className={styles.headerBar}>
        <div className={styles.headerTitleWrap}>
          <h2 className={styles.headerTitle}>
            <Crown size={18} />
            Dividendes &amp; Actions de Rendement
          </h2>
          <p className={styles.headerSubtitle}>
            Trouvez en 1 clic les Dividend Kings (≥ 50 ans), Aristocrats (≥ 25 ans), dividendes croissants et forts rendements filtrés par Score de Sûreté.
          </p>
        </div>
        <div className={styles.headerActions}>
          {onOpenScreener && (
            <button type="button" className={styles.actionBtn} onClick={onOpenScreener}>
              <SlidersHorizontal size={14} />
              Screener avancé
            </button>
          )}
          <button
            type="button"
            className={styles.actionBtn}
            disabled={items.length === 0 || exporting}
            onClick={() => void handleExportWatchlist()}
          >
            <Download size={14} />
            {exporting ? "Export…" : "Exporter en liste"}
          </button>
        </div>
      </div>

      {/* 6 Cartes-Profils */}
      <div className={styles.profilesGrid} role="tablist" aria-label="Profils Dividendes et Rendement">
        {DIVIDEND_PROFILES.map(prof => {
          const active = activeProfile === prof.id;
          return (
            <button
              key={prof.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`${styles.profileCard} ${active ? styles.profileCardActive : ""}`}
              onClick={() => handleSelectProfile(prof)}
            >
              <div className={styles.profileCardHead}>
                <span className={styles.profileCardTitle}>
                  <ProfileIcon kind={prof.icon} />
                  {prof.title}
                </span>
                <span className={styles.profileCardTag}>{prof.tag}</span>
              </div>
              <p className={styles.profileCardDesc}>{prof.description}</p>
            </button>
          );
        })}
      </div>

      {/* Couverture Univers Kings / Aristocrats + Hydratation 1-clic */}
      {universes.length > 0 && (
        <div className={styles.coverageStrip}>
          <div className={styles.coverageItems}>
            {universes.map(u => (
              <span key={u.id} className={styles.coveragePill} title={u.description}>
                <span>{u.id === "kings" ? "Kings US" : u.id === "aristocrats_us" ? "Aristocrats US" : "Europe / PEA"} :</span>
                <span className={styles.coverageStrong}>
                  {u.with_fundamentals}/{u.total}
                </span>
                <span>complets</span>
              </span>
            ))}
            {hydrateMsg && <span className={styles.coverageFeedback}>{hydrateMsg}</span>}
          </div>
          {totalMissingAcrossUniverses > 0 && (
            <button
              type="button"
              className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
              disabled={hydrating}
              onClick={() => void handleHydrateMissing("all")}
            >
              {hydrating ? <LoaderCircle size={14} className={styles.spin} /> : <RefreshCw size={14} />}
              Hydrater les {totalMissingAcrossUniverses} manquants
            </button>
          )}
        </div>
      )}

      {/* Filtres rapides inline */}
      <div className={styles.filtersBar}>
        <label className={styles.filterField}>
          <span className={styles.filterLabel}>Zone</span>
          <select
            className={styles.filterSelect}
            value={marketZone}
            onChange={e => setMarketZone(e.target.value)}
          >
            <option value="">Monde entier</option>
            <option value="north_america">Amérique du Nord (US/CA)</option>
            <option value="europe">Europe</option>
            <option value="eurozone">Zone Euro (PEA)</option>
            <option value="asia_pacific">Asie-Pacifique</option>
          </select>
        </label>

        <label className={styles.filterField}>
          <span className={styles.filterLabel}>Rendement min.</span>
          <select className={styles.filterSelect} value={minYield} onChange={e => setMinYield(e.target.value)}>
            <option value="">Tous</option>
            <option value="2">≥ 2 %</option>
            <option value="3">≥ 3 %</option>
            <option value="3.5">≥ 3,5 %</option>
            <option value="4.5">≥ 4,5 %</option>
            <option value="5">≥ 5 %</option>
            <option value="6">≥ 6 %</option>
          </select>
        </label>

        <label className={styles.filterField}>
          <span className={styles.filterLabel}>Série de hausses</span>
          <select className={styles.filterSelect} value={minStreak} onChange={e => setMinStreak(e.target.value)}>
            <option value="">Toutes</option>
            <option value="5">≥ 5 ans (Contenders)</option>
            <option value="10">≥ 10 ans (Achievers)</option>
            <option value="25">≥ 25 ans (Aristocrats)</option>
            <option value="50">≥ 50 ans (Kings)</option>
          </select>
        </label>

        <label className={styles.filterField}>
          <span className={styles.filterLabel}>Sûreté min.</span>
          <select className={styles.filterSelect} value={minSafety} onChange={e => setMinSafety(e.target.value)}>
            <option value="">Toutes</option>
            <option value="50">≥ 50 / 100</option>
            <option value="55">≥ 55 / 100</option>
            <option value="60">≥ 60 / 100</option>
            <option value="70">≥ 70 / 100 (Sûr)</option>
            <option value="80">≥ 80 / 100 (Très sûr)</option>
          </select>
        </label>

        <label className={styles.filterField}>
          <span className={styles.filterLabel}>Fréquence</span>
          <select className={styles.filterSelect} value={frequency} onChange={e => setFrequency(e.target.value)}>
            <option value="">Toutes</option>
            <option value="12">Mensuel (12×/an)</option>
            <option value="4">Trimestriel (4×/an)</option>
            <option value="2">Semestriel (2×/an)</option>
            <option value="1">Annuel (1×/an)</option>
          </select>
        </label>

        <label className={styles.filterField}>
          <span className={styles.filterLabel}>Recherche</span>
          <input
            type="text"
            className={styles.filterInput}
            placeholder="Ticker ou nom…"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </label>

        <label className={styles.toggleLabel}>
          <input
            type="checkbox"
            checked={includeFinReits}
            onChange={e => setIncludeFinReits(e.target.checked)}
          />
          <span>Inclure Banques &amp; REITs</span>
        </label>
      </div>

      {/* Simulateur de Revenu Passif */}
      <div className={styles.simBar}>
        <div className={styles.simLeft}>
          <Calculator size={15} />
          <span>Simulateur revenu passif — Capital investi :</span>
          <input
            type="text"
            inputMode="decimal"
            aria-label="Capital investi en euros"
            className={styles.simInput}
            value={simCapital}
            onChange={e => setSimCapital(e.target.value)}
          />
          <span>€</span>
        </div>
        <div className={styles.simStats}>
          <span>
            Résultats : <strong className={styles.coverageStrong}>{total}</strong>
          </span>
          {avgTopYield != null && (
            <span>
              Rdt moy. Top 10 : <strong className={styles.coverageStrong}>{avgTopYield.toFixed(2)} %</strong>
            </span>
          )}
          {avgSimIncome && (
            <span>
              Revenu estimé (Top 10) :{" "}
              <strong className={styles.coverageStrong}>
                {avgSimIncome.annual.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} €/an
              </strong>{" "}
              ({avgSimIncome.monthly.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} €/mois)
            </span>
          )}
        </div>
      </div>

      {/* Erreur */}
      {error && (
        <div className={styles.errorBox} role="alert">
          <span>{error}</span>
          <button type="button" className={styles.actionBtn} onClick={() => void runQuery()}>
            Réessayer
          </button>
        </div>
      )}

      {/* Tableau Dividendes */}
      <div className={styles.tableWrap}>
        {loading && items.length === 0 ? (
          <div className={styles.stateBox}>
            <LoaderCircle size={20} className={styles.spin} />
            <span>Recherche des actions à dividendes en cours…</span>
          </div>
        ) : items.length === 0 ? (
          <div className={styles.stateBox}>
            <ShieldCheck size={22} />
            <span>
              Aucune action ne correspond à ces filtres dans l&apos;entrepôt local. Essayez d&apos;assouplir un seuil ou d&apos;hydrater les univers Kings &amp; Aristocrats.
            </span>
            {totalMissingAcrossUniverses > 0 && (
              <button
                type="button"
                className={`${styles.actionBtn} ${styles.actionBtnPrimary}`}
                disabled={hydrating}
                onClick={() => void handleHydrateMissing("all")}
              >
                Hydrater les Kings &amp; Aristocrats manquants
              </button>
            )}
          </div>
        ) : (
          <FinanceInteractiveDataTable<ScreenerRow>
            tableId="dividends-hub"
            rows={items}
            rowId={r => r.symbol}
            externalSortCol={sortBy}
            externalSortDir={sortDir}
            onExternalSort={handleSort}
            tableClassName={styles.table}
            columns={[
              {
                id: "symbol",
                label: "Action",
                termId: "col_asset",
                renderCell: row => {
                  const yld = row.dividend_yield_pct;
                  const isYieldTrapRisk =
                    (yld != null && yld > 9.5) || (row.fcf_payout_pct != null && row.fcf_payout_pct > 95);
                  return (
                    <div className={styles.tickerCell}>
                      <div className={styles.tickerTop}>
                        <span className={styles.tickerSym}>{row.symbol}</span>
                        {isYieldTrapRisk && (
                          <span
                            className={styles.badgeWarn}
                            title="Vigilance Yield Trap : rendement très élevé ou Payout FCF > 95 %"
                          >
                            <AlertTriangle size={11} />
                          </span>
                        )}
                      </div>
                      <span className={styles.tickerName} title={row.name}>
                        {row.name}
                      </span>
                    </div>
                  );
                },
              },
              {
                id: "div_tier",
                label: "Statut",
                termId: "div_tier",
                renderCell: row => {
                  const badge = formatTierLabel(row.div_tier, row.div_consecutive_growth_years);
                  return badge ? (
                    <span
                      className={
                        badge.tone === "pos"
                          ? styles.badgePos
                          : badge.tone === "warn"
                            ? styles.badgeWarn
                            : styles.badgeNeutral
                      }
                    >
                      {badge.text}
                    </span>
                  ) : (
                    <span className={styles.badgeNeutral}>Payeur</span>
                  );
                },
              },
              {
                id: "dividend_yield_pct",
                label: "Rendement",
                termId: "dividend_yield_pct",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                renderCell: row => <strong>{fmtPct(row.dividend_yield_pct)}</strong>,
              },
              {
                id: "div_safety_score",
                label: "Sûreté /100",
                termId: "div_safety_score",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                renderCell: row => {
                  const safety = row.div_safety_score;
                  return safety != null ? (
                    <span
                      className={safety >= 70 ? styles.badgePos : safety >= 50 ? styles.badgeWarn : styles.badgeNeg}
                    >
                      {safety.toFixed(0)}/100
                    </span>
                  ) : (
                    "—"
                  );
                },
              },
              {
                id: "div_consecutive_growth_years",
                label: "Série",
                termId: "div_consecutive_growth_years",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                renderCell: row =>
                  row.div_consecutive_growth_years != null ? `${Math.round(row.div_consecutive_growth_years)} ans` : "—",
              },
              {
                id: "div_cagr_5y_pct",
                label: "TCAM 5A",
                termId: "div_cagr_5y_pct",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                renderCell: row => (
                  <span title={`3A: ${fmtPct(row.div_cagr_3y_pct)} · 10A: ${fmtPct(row.div_cagr_10y_pct)}`}>
                    {fmtPct(row.div_cagr_5y_pct, 1)}
                  </span>
                ),
              },
              {
                id: "chowder_score",
                label: "Chowder",
                termId: "chowder_score",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                renderCell: row => (row.chowder_score != null ? row.chowder_score.toFixed(1) : "—"),
              },
              {
                id: "fcf_payout_pct",
                label: "Payout FCF",
                termId: "fcf_payout_pct",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                renderCell: row => fmtPct(row.fcf_payout_pct, 0),
              },
              {
                id: "shareholder_yield_pct",
                label: "Sh. Yield",
                termId: "shareholder_yield_pct",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                renderCell: row => fmtPct(row.shareholder_yield_pct, 1),
              },
              {
                id: "div_payments_per_year",
                label: "Fréq.",
                termId: "div_payments_per_year",
                align: "right",
                thClassName: styles.numCol,
                tdClassName: styles.numCol,
                renderCell: row => (
                  <span title={row.div_ex_date ? `Ex-div: ${row.div_ex_date}` : undefined}>
                    {fmtFreq(row.div_payments_per_year)}
                  </span>
                ),
              },
              ...(capitalNum > 0
                ? ([
                    {
                      id: "annual_dividend_eur",
                      label: "Revenu /an",
                      termId: "annual_dividend_eur",
                      align: "right",
                      thClassName: styles.numCol,
                      tdClassName: styles.numCol,
                      renderCell: row => {
                        const simRow = estimateAnnualDividendIncome(capitalNum, row.dividend_yield_pct);
                        return simRow ? `${simRow.annual.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} €` : "—";
                      },
                    },
                  ] satisfies Array<FinanceInteractiveCol<ScreenerRow>>)
                : []),
              {
                id: "actions",
                label: "Actions",
                termId: "col_actions",
                sortable: false,
                renderCell: row => (
                  <div className={styles.rowActions}>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      aria-label={`Ouvrir les fondamentaux de ${row.symbol}`}
                      title="Fondamentaux & Ratios"
                      onClick={() => void onOpenStock(row.eod_ticker || row.symbol, row.name, "fundamentals")}
                    >
                      <FileText size={13} />
                    </button>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      aria-label={`Ouvrir le graphique de ${row.symbol}`}
                      title="Graphique & Dividendes"
                      onClick={() => void onOpenStock(row.eod_ticker || row.symbol, row.name, "chart_tech")}
                    >
                      <LineChart size={13} />
                    </button>
                  </div>
                ),
              },
            ]}
          />
        )}
      </div>
    </div>
  );
}
