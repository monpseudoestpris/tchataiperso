"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  ExternalLink,
  Flame,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  UserCheck,
  X,
} from "lucide-react";
import {
  fetchInsiderTransactions,
  formatInsiderMoneyUsd,
  isSafeSecUrl,
  syncInsiderTransactions,
  type InsiderSymbolSummary,
  type InsiderTransactionAction,
  type InsiderTransactionItem,
  type InsiderTransactionScope,
  type InsiderTransactionsResponse,
} from "@/lib/finance-api";
import { FinanceHelpBanner } from "@/components/finance-help-banner";
import {
  FinanceInteractiveDataTable,
  type FinanceInteractiveCol,
} from "@/components/finance-reorderable-th";
import styles from "./finance-insiders-panel.module.css";
import { OFFLINE_DISABLED_REASON, useOfflineMode } from "@/lib/offline-mode";

type PeriodKey = "30d" | "90d" | "180d" | "365d";
type ViewMode = "feed" | "by_symbol";

type FinanceInsidersPanelProps = {
  isActive: boolean;
  initialSymbolFilter?: string;
  onClearInitialSymbol?: () => void;
  onSelectSymbol: (symbol: string, openTab?: "fundamentals" | "chart_tech") => void;
};

function addDaysIso(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDateFr(iso: string | null | undefined): string {
  if (!iso || iso.length < 10) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function formatSyncTimestamp(iso: string | null | undefined): string {
  if (!iso) return "Jamais synchronisé";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return `Synchro : ${new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(dt)}`;
}

export function FinanceInsidersPanel({
  isActive,
  initialSymbolFilter = "",
  onClearInitialSymbol,
  onSelectSymbol,
}: FinanceInsidersPanelProps) {
  const [scope, setScope] = useState<InsiderTransactionScope>(initialSymbolFilter ? "symbol" : "all");
  const [symbolFilter, setSymbolFilter] = useState(initialSymbolFilter);
  const [action, setAction] = useState<InsiderTransactionAction>("all");
  const [onlyOpenMarket, setOnlyOpenMarket] = useState(true);
  const [period, setPeriod] = useState<PeriodKey>("90d");
  const [minAmount, setMinAmount] = useState<number>(0);
  const [indexCode, setIndexCode] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("feed");
  const [tickerToSync, setTickerToSync] = useState("");

  const [data, setData] = useState<InsiderTransactionsResponse | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { isOffline } = useOfflineMode();

  // Applique le filtre ticker si ouvert depuis la fiche Dossier d'un titre
  const [lastPropSymbol, setLastPropSymbol] = useState(initialSymbolFilter);
  if (initialSymbolFilter !== lastPropSymbol) {
    setLastPropSymbol(initialSymbolFilter);
    if (initialSymbolFilter) {
      setSymbolFilter(initialSymbolFilter);
      setScope("symbol");
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const dateRange = useMemo(() => {
    const days = period === "30d" ? 30 : period === "180d" ? 180 : period === "365d" ? 365 : 90;
    return { from_date: addDaysIso(-days), to_date: addDaysIso(0) };
  }, [period]);

  const activeQueryKey = `${scope}|${symbolFilter}|${action}|${onlyOpenMarket}|${dateRange.from_date}|${dateRange.to_date}|${minAmount}|${searchQuery}|${scope === "indices" ? indexCode : ""}|${reloadNonce}`;
  const loading = isActive && loadedKey !== activeQueryKey;

  useEffect(() => {
    if (!isActive) return;
    const ctrl = new AbortController();
    fetchInsiderTransactions({
      scope,
      action,
      only_open_market: onlyOpenMarket,
      from_date: dateRange.from_date,
      to_date: dateRange.to_date,
      min_amount: minAmount > 0 ? minAmount : null,
      search: searchQuery,
      symbol: scope === "symbol" ? symbolFilter : "",
      index_code: scope === "indices" ? indexCode : "",
      limit: 300,
      signal: ctrl.signal,
    })
      .then(res => {
        if (ctrl.signal.aborted) return;
        setData(res);
        setError(null);
        setLoadedKey(activeQueryKey);
      })
      .catch(err => {
        if (ctrl.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Impossible de charger les transactions d'initiés.");
        setLoadedKey(activeQueryKey);
      });
    return () => ctrl.abort();
  }, [
    isActive,
    scope,
    symbolFilter,
    action,
    onlyOpenMarket,
    dateRange.from_date,
    dateRange.to_date,
    minAmount,
    searchQuery,
    indexCode,
    activeQueryKey,
  ]);

  async function handleSync(targetCode?: string) {
    if (syncing) return;
    const cleanCode = (targetCode || "").trim().toUpperCase();
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const daysBack = period === "365d" ? 365 : period === "180d" ? 180 : 90;
      const res = await syncInsiderTransactions({
        code: cleanCode || undefined,
        days_back: daysBack,
        limit: cleanCode ? 200 : 1000,
      });
      if (!res.ok) {
        if (res.reason === "eodhd_unavailable") {
          setError("Clé API EODHD non configurée ou mode démo actif.");
        } else if (res.reason === "cooldown") {
          setNotice("Synchronisation déjà effectuée très récemment — patientez quelques secondes avant de relancer.");
        } else {
          setError("Échec de la synchronisation EODHD (vérifiez le quota API ou le ticker US).");
        }
      } else {
        setNotice(
          cleanCode
            ? `${res.rows_upserted} opération(s) synchronisée(s) pour ${res.code} (${res.credits_used} crédits EODHD).`
            : `${res.rows_upserted} opération(s) SEC Form 4 synchronisée(s) sur le marché US (${res.credits_used} crédits EODHD).`,
        );
        if (cleanCode) {
          setTickerToSync("");
        }
        setReloadNonce(n => n + 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de la synchronisation EODHD.");
    } finally {
      setSyncing(false);
    }
  }

  const feedColumns = useMemo<FinanceInteractiveCol<InsiderTransactionItem>[]>(
    () => [
      {
        id: "transaction_date",
        label: "Date",
        sortable: true,
        sortValue: r => r.transaction_date,
        renderCell: r => (
          <div>
            <strong>{formatDateFr(r.transaction_date)}</strong>
            {r.report_date && r.report_date !== r.transaction_date && (
              <div className={styles.companySub}>Décl. {formatDateFr(r.report_date)}</div>
            )}
          </div>
        ),
      },
      {
        id: "symbol",
        label: "Titre",
        sortable: true,
        sortValue: r => r.symbol,
        renderCell: r => (
          <div className={styles.symbolCell}>
            <button
              type="button"
              className={styles.symbolBtn}
              onClick={() => onSelectSymbol(r.canonical_symbol || r.symbol, "fundamentals")}
              title={`Ouvrir la fiche Fondamentaux de ${r.symbol}`}
            >
              {r.symbol}
            </button>
            <span className={styles.companySub} title={r.company_name}>
              {r.company_name}
            </span>
            {(r.in_portfolio || r.in_watchlist) && (
              <span className={styles.badgeRow}>
                {r.in_portfolio && <span className={styles.miniBadge}>Portefeuille</span>}
                {r.in_watchlist && <span className={styles.miniBadge}>Watchlist</span>}
              </span>
            )}
          </div>
        ),
      },
      {
        id: "owner_name",
        label: "Initié & Fonction",
        sortable: true,
        sortValue: r => r.owner_name,
        renderCell: r => (
          <div>
            <strong>{r.owner_name}</strong>
            {r.owner_title && <div className={styles.companySub} title={r.owner_title}>{r.owner_title}</div>}
          </div>
        ),
      },
      {
        id: "transaction_code",
        label: "Opération",
        termId: "insider_form4",
        sortable: true,
        sortValue: r => `${r.action}-${r.transaction_code}`,
        renderCell: r => {
          const cls =
            r.action === "buy"
              ? styles.codeBadgeBuy
              : r.action === "sell"
                ? styles.codeBadgeSell
                : styles.codeBadgeOther;
          return (
            <span className={cls} title={r.transaction_code_label}>
              {r.transaction_code ? `[${r.transaction_code}] ` : ""}
              {r.action_label}
            </span>
          );
        },
      },
      {
        id: "shares",
        label: "Quantité",
        align: "right",
        sortable: true,
        sortValue: r => r.shares,
        renderCell: r => (r.shares != null ? Math.round(r.shares).toLocaleString("fr-FR") : "—"),
      },
      {
        id: "price",
        label: "Cours ($)",
        align: "right",
        sortable: true,
        sortValue: r => r.price,
        renderCell: r => (r.price != null ? `${r.price.toFixed(2)} $` : "—"),
      },
      {
        id: "amount",
        label: "Montant",
        termId: "insider_net_amount",
        align: "right",
        sortable: true,
        sortValue: r => r.signed_amount ?? r.amount,
        renderCell: r => (
          <strong className={r.action === "buy" ? styles.positive : r.action === "sell" ? styles.negative : undefined}>
            {formatInsiderMoneyUsd(r.signed_amount ?? r.amount, r.signed_amount != null)}
          </strong>
        ),
      },
      {
        id: "post_shares",
        label: "Détenu après",
        termId: "insider_post_shares",
        align: "right",
        sortable: true,
        sortValue: r => r.post_shares,
        renderCell: r => (r.post_shares != null ? Math.round(r.post_shares).toLocaleString("fr-FR") : "—"),
      },
      {
        id: "sec_link",
        label: "SEC",
        align: "center",
        sortable: false,
        renderCell: r =>
          isSafeSecUrl(r.sec_link) ? (
            <a
              href={r.sec_link}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.secLink}
              title="Ouvrir le dépôt officiel SEC Form 4"
            >
              Form 4 <ExternalLink size={11} />
            </a>
          ) : (
            "—"
          ),
      },
    ],
    [onSelectSymbol],
  );

  const symbolColumns = useMemo<FinanceInteractiveCol<InsiderSymbolSummary>[]>(
    () => [
      {
        id: "symbol",
        label: "Société",
        sortable: true,
        sortValue: r => r.symbol,
        renderCell: r => (
          <div className={styles.symbolCell}>
            <button
              type="button"
              className={styles.symbolBtn}
              onClick={() => onSelectSymbol(r.canonical_symbol || r.symbol, "fundamentals")}
            >
              {r.symbol}
            </button>
            <span className={styles.companySub}>{r.company_name}</span>
          </div>
        ),
      },
      {
        id: "cluster",
        label: "Signal",
        termId: "insider_cluster_buy",
        sortable: true,
        sortValue: r => (r.is_cluster_buy ? 2 : r.net_volume > 0 ? 1 : 0),
        renderCell: r =>
          r.is_cluster_buy ? (
            <span className={styles.codeBadgeBuy}>
              <Flame size={11} /> Cluster Buy ({r.distinct_buyers})
            </span>
          ) : r.net_volume > 0 ? (
            <span className={styles.codeBadgeBuy}>Acheteur net</span>
          ) : r.net_volume < 0 ? (
            <span className={styles.codeBadgeSell}>Vendeur net</span>
          ) : (
            <span className={styles.codeBadgeOther}>Neutre</span>
          ),
      },
      {
        id: "distinct_buyers",
        label: "Acheteurs",
        align: "right",
        sortable: true,
        sortValue: r => r.distinct_buyers,
        renderCell: r => `${r.distinct_buyers} (${r.buy_count} op.)`,
      },
      {
        id: "buy_volume",
        label: "Volume Achats",
        align: "right",
        sortable: true,
        sortValue: r => r.buy_volume,
        renderCell: r => <span className={styles.positive}>{formatInsiderMoneyUsd(r.buy_volume)}</span>,
      },
      {
        id: "distinct_sellers",
        label: "Vendeurs",
        align: "right",
        sortable: true,
        sortValue: r => r.distinct_sellers,
        renderCell: r => `${r.distinct_sellers} (${r.sell_count} op.)`,
      },
      {
        id: "sell_volume",
        label: "Volume Ventes",
        align: "right",
        sortable: true,
        sortValue: r => r.sell_volume,
        renderCell: r => <span className={styles.negative}>{formatInsiderMoneyUsd(r.sell_volume)}</span>,
      },
      {
        id: "net_volume",
        label: "Solde Net",
        termId: "insider_net_amount",
        align: "right",
        sortable: true,
        sortValue: r => r.net_volume,
        renderCell: r => (
          <strong className={r.net_volume >= 0 ? styles.positive : styles.negative}>
            {formatInsiderMoneyUsd(r.net_volume, true)}
          </strong>
        ),
      },
      {
        id: "last_date",
        label: "Dernière op.",
        align: "right",
        sortable: true,
        sortValue: r => r.last_date,
        renderCell: r => formatDateFr(r.last_date),
      },
    ],
    [onSelectSymbol],
  );

  const summary = data?.summary;
  const scopeCounts = data?.scope_counts;

  return (
    <div className={styles.container}>
      <section className={styles.headerCard}>
        <div className={styles.headerTop}>
          <div className={styles.titleGroup}>
            <h3 className={styles.title}>
              <UserCheck size={17} />
              Transactions d&apos;Initiés (SEC Form 4 · EODHD)
            </h3>
            <p className={styles.subtitle}>
              Achats et ventes déclarés par les dirigeants, administrateurs et actionnaires &gt;10 % (sociétés cotées aux États-Unis &amp; ADR US · consultation locale 0 crédit).
            </p>
          </div>
          <div className={styles.syncGroup}>
            <span className={styles.syncMeta}>
              {formatSyncTimestamp(data?.last_synced_at)}
              {data ? ` · ${data.total_stored.toLocaleString("fr-FR")} op. en base` : ""}
            </span>
            <form
              className={styles.tickerSyncForm}
              onSubmit={e => {
                e.preventDefault();
                if (tickerToSync.trim()) void handleSync(tickerToSync);
              }}
            >
              <input
                type="text"
                className={styles.tickerInput}
                value={tickerToSync}
                onChange={e => setTickerToSync(e.target.value)}
                placeholder="ex. AAPL.US"
                disabled={isOffline}
                aria-label="Synchroniser un ticker US spécifique"
              />
              <button
                type="submit"
                className={styles.syncBtnSecondary}
                disabled={syncing || !tickerToSync.trim() || isOffline}
                title={isOffline ? OFFLINE_DISABLED_REASON : "Synchroniser les opérations d'initiés de ce titre (10 crédits EODHD)"}
              >
                Synchro titre
              </button>
            </form>
            <button
              type="button"
              className={styles.syncBtn}
              disabled={syncing || isOffline}
              onClick={() => void handleSync()}
              title={isOffline ? OFFLINE_DISABLED_REASON : "Synchroniser jusqu'à 1 000 transactions Form 4 récentes sur tout le marché US (10 crédits EODHD)"}
            >
              <RefreshCw size={13} className={syncing ? styles.spin : undefined} />
              {syncing ? "Synchronisation…" : "Synchro marché (10 crédits)"}
            </button>
          </div>
        </div>

        {/* Barre de portées & bascule de vue */}
        <div className={styles.controlsRow}>
          <div className={styles.pillGroup} role="tablist" aria-label="Portée des transactions d'initiés">
            {(
              [
                { id: "all", label: "Tout le marché", count: scopeCounts?.all },
                { id: "portfolio", label: "Mon Portefeuille", count: scopeCounts?.portfolio },
                { id: "watchlist", label: "Mes Watchlists", count: scopeCounts?.watchlist },
                { id: "indices", label: "Indices", count: scopeCounts?.indices },
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={scope === tab.id}
                className={`${styles.pill} ${scope === tab.id ? styles.pillActive : ""}`}
                onClick={() => {
                  setScope(tab.id);
                  if (symbolFilter) {
                    setSymbolFilter("");
                    onClearInitialSymbol?.();
                  }
                }}
              >
                <span>{tab.label}</span>
                {tab.count != null && <span className={styles.pillCount}>{tab.count}</span>}
              </button>
            ))}
            {scope === "symbol" && symbolFilter && (
              <span className={`${styles.pill} ${styles.pillActive}`}>
                <span>Titre : {symbolFilter}</span>
                <button
                  type="button"
                  aria-label="Retirer le filtre titre"
                  onClick={() => {
                    setSymbolFilter("");
                    setScope("all");
                    onClearInitialSymbol?.();
                  }}
                  style={{ border: "none", background: "transparent", color: "inherit", cursor: "pointer", padding: 0, display: "inline-flex" }}
                >
                  <X size={12} />
                </button>
              </span>
            )}
          </div>

          <div className={styles.pillGroup}>
            <button
              type="button"
              className={`${styles.pill} ${viewMode === "feed" ? styles.pillActive : ""}`}
              onClick={() => setViewMode("feed")}
            >
              Flux chronologique
            </button>
            <button
              type="button"
              className={`${styles.pill} ${viewMode === "by_symbol" ? styles.pillActive : ""}`}
              onClick={() => setViewMode("by_symbol")}
            >
              <Building2 size={12} />
              Synthèse par société ({data?.by_symbol.length ?? 0})
            </button>
          </div>
        </div>

        {/* Barre de filtres fins */}
        <div className={styles.filterRow}>
          <div className={styles.searchWrap}>
            <Search size={13} className={styles.searchIcon} />
            <input
              type="text"
              className={styles.searchInput}
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Filtrer ticker, société, CEO, CFO…"
              aria-label="Rechercher dans les transactions d'initiés"
            />
          </div>

          <div className={styles.pillGroup}>
            {(
              [
                { id: "all", label: "Tous" },
                { id: "buy", label: "Achats" },
                { id: "sell", label: "Ventes" },
              ] as const
            ).map(opt => (
              <button
                key={opt.id}
                type="button"
                className={`${styles.pill} ${action === opt.id ? styles.pillActive : ""}`}
                onClick={() => setAction(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <select
            className={styles.selectControl}
            value={period}
            onChange={e => setPeriod(e.target.value as PeriodKey)}
            aria-label="Période d'observation"
          >
            <option value="30d">30 jours</option>
            <option value="90d">90 jours</option>
            <option value="180d">6 mois</option>
            <option value="365d">1 an</option>
          </select>

          <select
            className={styles.selectControl}
            value={String(minAmount)}
            onChange={e => setMinAmount(Number(e.target.value) || 0)}
            aria-label="Montant minimal"
          >
            <option value="0">Tous montants</option>
            <option value="50000">≥ 50 k$</option>
            <option value="100000">≥ 100 k$</option>
            <option value="500000">≥ 500 k$</option>
            <option value="1000000">≥ 1 M$</option>
          </select>

          {scope === "indices" && (data?.available_indices.length ?? 0) > 0 && (
            <select
              className={styles.selectControl}
              value={indexCode}
              onChange={e => setIndexCode(e.target.value)}
              aria-label="Indice boursier"
            >
              <option value="">Tous les indices</option>
              {data?.available_indices.map(idx => (
                <option key={idx.code} value={idx.code}>
                  {idx.flag ? `${idx.flag} ` : ""}{idx.name}
                </option>
              ))}
            </select>
          )}

          <label className={styles.toggleLabel} title="Exclut les exercices d'options (M), attributions RSU (A), retenues fiscales (F) et dons (G)">
            <input
              type="checkbox"
              checked={onlyOpenMarket}
              onChange={e => setOnlyOpenMarket(e.target.checked)}
            />
            Marché ouvert uniquement (P / S)
          </label>
        </div>
      </section>

      {notice && <div className={styles.noticeBanner}>{notice}</div>}
      {error && <div className={styles.errorBanner}>{error}</div>}

      <FinanceHelpBanner
        storageId="insiders"
        title="Lire les mouvements d'initiés (SEC Form 4)"
        summary="Pourquoi un achat groupé (Cluster Buy) vaut bien plus qu'une vente de dirigeant"
        points={[
          {
            label: "Hiérarchie des signaux",
            text: "Achat groupé (Cluster Buy) > Achat marché libre (P) du CEO/CFO > Vente (S, souvent bruitée par fiscalité ou plan automatique 10b5-1).",
            termKey: "insider_form4_codes",
          },
          {
            label: "Filtre Marché ouvert (P / S)",
            text: "Gardez cette option cochée pour exclure les exercices d'options (M) et attributions gratuites (A) qui ne reflètent pas un achat volontaire.",
          },
        ]}
      />

      {/* Cartes KPI */}
      {summary && (
        <section className={styles.kpiGrid}>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>
              <TrendingUp size={13} className={styles.positive} /> Volume Achats
            </span>
            <span className={`${styles.kpiValue} ${styles.positive}`}>
              {formatInsiderMoneyUsd(summary.buy_volume)}
            </span>
            <span className={styles.kpiSub}>{summary.buy_count} opération(s)</span>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>
              <TrendingDown size={13} className={styles.negative} /> Volume Ventes
            </span>
            <span className={`${styles.kpiValue} ${styles.negative}`}>
              {formatInsiderMoneyUsd(summary.sell_volume)}
            </span>
            <span className={styles.kpiSub}>{summary.sell_count} opération(s)</span>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Solde Net</span>
            <span className={`${styles.kpiValue} ${summary.net_volume >= 0 ? styles.positive : styles.negative}`}>
              {formatInsiderMoneyUsd(summary.net_volume, true)}
            </span>
            <span className={styles.kpiSub}>{summary.unique_symbols} société(s)</span>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Ratio Achats / Ventes</span>
            <span className={styles.kpiValue}>
              {summary.buy_sell_ratio != null ? `${summary.buy_sell_ratio.toFixed(2)}×` : "—"}
            </span>
            <span className={styles.kpiSub}>{summary.total_count} op. filtrées</span>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>
              <Flame size={13} className={styles.positive} /> Cluster Buys
            </span>
            <span className={`${styles.kpiValue} ${summary.cluster_buy_count > 0 ? styles.positive : ""}`}>
              {summary.cluster_buy_count}
            </span>
            <span className={styles.kpiSub}>≥ 2 initiés acheteurs</span>
          </div>
        </section>
      )}

      {/* Bandeau Signaux Cluster Buys */}
      {data && data.cluster_buys.length > 0 && (
        <section className={styles.clusterBanner}>
          <div className={styles.clusterHead}>
            <span className={styles.clusterTitle}>
              <Flame size={14} className={styles.positive} />
              Signaux « Cluster Buys » — Achats groupés d&apos;initiés sur le marché ouvert
            </span>
          </div>
          <div className={styles.clusterList}>
            {data.cluster_buys.map(cb => (
              <button
                key={cb.symbol}
                type="button"
                className={styles.clusterChip}
                onClick={() => onSelectSymbol(cb.canonical_symbol || cb.symbol, "fundamentals")}
                title={`${cb.company_name} — ${cb.distinct_buyers} initiés acheteurs (${formatInsiderMoneyUsd(cb.buy_volume)})`}
              >
                <strong>{cb.symbol}</strong>
                <span>{cb.distinct_buyers} acheteurs</span>
                <span className={styles.positive}>{formatInsiderMoneyUsd(cb.buy_volume)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Tableau principal */}
      <section className={styles.tableSection}>
        {loading && !data ? (
          <div className={styles.emptyState}>Chargement des transactions d&apos;initiés…</div>
        ) : viewMode === "feed" ? (
          data && data.items.length > 0 ? (
            <FinanceInteractiveDataTable
              tableId="finance-insiders-feed"
              rows={data.items}
              rowId={r => r.tx_uid}
              columns={feedColumns}
              defaultSortCol="transaction_date"
              defaultSortDir="desc"
              tableClassName="finance-data-table"
            />
          ) : (
            <div className={styles.emptyState}>
              <p>
                {data && data.total_stored === 0
                  ? "Aucune transaction d'initiés en base locale pour le moment. Cliquez sur « Synchro marché (10 crédits) » pour importer les dernières déclarations SEC Form 4 depuis EODHD."
                  : "Aucune opération ne correspond aux filtres sélectionnés."}
              </p>
              {data && data.total_stored === 0 && (
                <button
                  type="button"
                  className={styles.syncBtn}
                  disabled={syncing || isOffline}
                  title={isOffline ? OFFLINE_DISABLED_REASON : undefined}
                  onClick={() => void handleSync()}
                >
                  <RefreshCw size={13} className={syncing ? styles.spin : undefined} />
                  Synchroniser maintenant (10 crédits EODHD)
                </button>
              )}
            </div>
          )
        ) : data && data.by_symbol.length > 0 ? (
          <FinanceInteractiveDataTable
            tableId="finance-insiders-by-symbol"
            rows={data.by_symbol}
            rowId={r => r.symbol}
            columns={symbolColumns}
            defaultSortCol="net_volume"
            defaultSortDir="desc"
            tableClassName="finance-data-table"
          />
        ) : (
          <div className={styles.emptyState}>
            Aucune synthèse disponible pour les filtres actuels.
          </div>
        )}
      </section>
    </div>
  );
}
