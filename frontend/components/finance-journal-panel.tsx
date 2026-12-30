"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Building2,
  ExternalLink,
  Globe2,
  LoaderCircle,
  Newspaper,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  WifiOff,
} from "lucide-react";

import {
  fetchFinanceJournal,
  refreshFinanceJournal,
  type FinanceJournalResponse,
  type JournalArticle,
  type JournalCompanyDigest,
  type JournalCompanyTrend,
  type JournalSentimentLabel,
} from "@/lib/finance-journal-api";
import { useOfflineMode } from "@/lib/offline-mode";

import styles from "./finance-journal-panel.module.css";

type SectionTab = "all" | "by_stock" | "press" | "companies" | "indices" | "advisory";
type SentimentFilter = "all" | JournalSentimentLabel;

type Props = {
  onOpenStock: (target: string, displayName: string, openTab: "fundamentals" | "chart_tech") => void | Promise<void>;
};

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test((url || "").trim());
}

function formatEditionDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(dt);
}

function formatArticleDate(raw: string): string {
  if (!raw) return "";
  const parsed = new Date(raw.replace(" ", "T"));
  if (Number.isNaN(parsed.getTime())) return raw.slice(0, 16);
  return new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
}

export function FinanceJournalPanel({ onOpenStock }: Props) {
  const { isOffline: offline } = useOfflineMode();
  const [data, setData] = useState<FinanceJournalResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sectionTab, setSectionTab] = useState<SectionTab>("all");
  const [sentimentFilter, setSentimentFilter] = useState<SentimentFilter>("all");
  const [selectedEntity, setSelectedEntity] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetchFinanceJournal()
      .then(res => {
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      })
      .catch(err => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Impossible de charger le Journal de la Bourse.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRefresh = useCallback(async () => {
    if (offline || refreshing) return;
    setRefreshing(true);
    setError(null);
    try {
      const res = await refreshFinanceJournal();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Actualisation du Journal impossible.");
    } finally {
      setRefreshing(false);
    }
  }, [offline, refreshing]);

  const filterList = useCallback(
    (items: JournalArticle[]): JournalArticle[] => {
      const q = searchQuery.trim().toLowerCase();
      return items.filter(art => {
        if (sentimentFilter !== "all" && art.sentiment_label !== sentimentFilter) {
          return false;
        }
        if (selectedEntity !== "all") {
          const hasSym = (art.symbols || []).includes(selectedEntity);
          const hasIdx = (art.indices || []).includes(selectedEntity);
          if (!hasSym && !hasIdx) return false;
        }
        if (q) {
          const hay = [
            art.title,
            art.snippet,
            art.source,
            ...(art.symbols || []),
            ...(art.indices || []),
            ...Object.values(art.company_names || {}),
            ...Object.values(art.index_names || {}),
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    },
    [searchQuery, selectedEntity, sentimentFilter],
  );

  const filteredPress = useMemo(
    () => filterList(data?.sections.press_news || []),
    [data, filterList],
  );
  const filteredCompanies = useMemo(
    () => filterList(data?.sections.companies_news || []),
    [data, filterList],
  );
  const filteredIndices = useMemo(
    () => filterList(data?.sections.indices_news || []),
    [data, filterList],
  );
  const filteredAdvisory = useMemo(
    () => filterList(data?.sections.advisory_news || []),
    [data, filterList],
  );
  const filteredDigests = useMemo((): JournalCompanyDigest[] => {
    const raw = data?.company_digests || [];
    const q = searchQuery.trim().toLowerCase();
    return raw.filter(d => {
      if (selectedEntity !== "all" && d.symbol !== selectedEntity) return false;
      if (sentimentFilter === "positive" && d.trend_label !== "bullish") return false;
      if (sentimentFilter === "negative" && d.trend_label !== "bearish") return false;
      if (sentimentFilter === "neutral" && d.trend_label !== "neutral" && d.trend_label !== "mixed") return false;
      if (q) {
        const hay = [
          d.symbol,
          d.name,
          d.trend_summary,
          ...d.watchlists,
          ...d.articles.map(a => `${a.title} ${a.snippet}`),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, searchQuery, selectedEntity, sentimentFilter]);

  const trendBadgeMeta = (trend: JournalCompanyTrend): { label: string; cls: string } => {
    if (trend === "bullish") return { label: "Tendance positive", cls: styles.trendBullish };
    if (trend === "bearish") return { label: "Tendance prudente", cls: styles.trendBearish };
    if (trend === "mixed") return { label: "Tendance mitigée", cls: styles.trendMixed };
    return { label: "Tendance neutre", cls: styles.trendNeutral };
  };

  const renderCompanyDigestCard = (d: JournalCompanyDigest) => {
    const badge = trendBadgeMeta(d.trend_label);
    return (
      <article key={d.symbol} className={styles.digestCard}>
        <div className={styles.digestHeader}>
          <div className={styles.digestIdentity}>
            <div className={styles.digestNameRow}>
              <button
                type="button"
                className={styles.tickerPill}
                onClick={() => void onOpenStock(d.symbol, d.name, "fundamentals")}
                title={`Ouvrir le dossier complet ${d.name} (${d.symbol})`}
              >
                {d.symbol}
              </button>
              <span className={styles.digestName}>{d.name}</span>
            </div>
            <span className={styles.digestProvenance}>
              {d.in_portfolio ? "Portefeuille" : "Watchlist"}
              {d.watchlists.length > 0 ? ` · ${d.watchlists.join(", ")}` : ""}
              {` · ${d.article_count} news`}
            </span>
          </div>
          <span className={`${styles.trendBadge} ${badge.cls}`}>
            {d.trend_label === "bullish" && <TrendingUp size={12} />}
            {d.trend_label === "bearish" && <TrendingDown size={12} />}
            {badge.label}
          </span>
        </div>

        <div className={styles.trendBox}>
          <div className={styles.trendBoxMeta}>
            <span>Tendance générale des dernières news {d.ai_analyzed ? "· Synthèse IA" : ""}</span>
            <span>
              +{d.positive_count} / ={d.neutral_count} / -{d.negative_count}
            </span>
          </div>
          <div>{d.trend_summary}</div>
        </div>

        {d.articles.length > 0 && (
          <ul className={styles.digestNewsList}>
            {d.articles.map(art => {
              const safeUrl = isSafeHttpUrl(art.url) ? art.url : "";
              return (
                <li key={art.id} className={styles.digestNewsItem}>
                  {safeUrl ? (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.digestNewsLink}
                    >
                      <span>{art.title}</span>
                      <ExternalLink size={12} style={{ flexShrink: 0, marginTop: 3 }} />
                    </a>
                  ) : (
                    <span className={styles.digestNewsLink}>{art.title}</span>
                  )}
                  <div className={styles.digestNewsMeta}>
                    <span>{art.source}</span>
                    {art.published_at && <span>· {formatArticleDate(art.published_at)}</span>}
                    {art.translated && <span className={styles.translatedBadge}>FR</span>}
                    {art.sentiment && (
                      <span
                        className={`${styles.sentBadge} ${
                          art.sentiment_label === "positive"
                            ? styles.sentPos
                            : art.sentiment_label === "negative"
                              ? styles.sentNeg
                              : styles.sentNeu
                        }`}
                      >
                        {art.sentiment_label === "positive"
                          ? "Positif"
                          : art.sentiment_label === "negative"
                            ? "Négatif"
                            : "Neutre"}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </article>
    );
  };

  const renderArticleCard = (art: JournalArticle) => {
    const safeUrl = isSafeHttpUrl(art.url) ? art.url : "";
    const isPress = art.origin === "searxng" && art.category !== "advisory";
    const isAdvisory = art.category === "advisory";
    return (
      <article key={`${art.category}-${art.id}`} className={styles.articleCard}>
        <div>
          <div className={styles.cardMeta}>
            <span className={styles.cardSourceRow}>
              <span
                className={`${styles.originTag} ${
                  isAdvisory ? styles.originTagAdvisory : isPress ? styles.originTagPress : ""
                }`}
              >
                {isAdvisory
                  ? art.origin === "eodhd"
                    ? "EODHD · Macro"
                    : "Conseils & Macro"
                  : isPress
                    ? "Presse"
                    : art.origin === "yahoo_finance"
                      ? "Yahoo"
                      : "EODHD"}
              </span>
              <span>{art.source}</span>
              {art.translated && (
                <span
                  className={styles.translatedBadge}
                  title={art.original_title ? `Titre original : ${art.original_title}` : "Traduit en français"}
                >
                  Traduit FR
                </span>
              )}
            </span>
            {art.published_at && <span>{formatArticleDate(art.published_at)}</span>}
          </div>

          <div style={{ marginTop: 8, marginBottom: 6 }}>
            {safeUrl ? (
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.cardTitleLink}
              >
                <span>{art.title}</span>
                <ExternalLink size={13} style={{ flexShrink: 0, marginTop: 3 }} />
              </a>
            ) : (
              <span className={styles.cardTitleLink}>{art.title}</span>
            )}
          </div>

          {art.snippet && <p className={styles.cardSnippet}>{art.snippet}</p>}
        </div>

        <div className={styles.cardFooter}>
          <div className={styles.pillsRow}>
            {(art.symbols || []).map(sym => {
              const displayName = art.company_names?.[sym] || sym;
              return (
                <button
                  key={sym}
                  type="button"
                  className={styles.tickerPill}
                  onClick={() => void onOpenStock(sym, displayName, "fundamentals")}
                  title={`Ouvrir le dossier ${displayName} (${sym})`}
                >
                  {sym}
                </button>
              );
            })}
            {(art.indices || []).map(code => (
              <span key={code} className={styles.indexPill}>
                {art.index_names?.[code] || code}
              </span>
            ))}
            {isAdvisory &&
              (art.tags || []).map(tag => (
                <span key={tag} className={styles.themePill}>
                  {tag}
                </span>
              ))}
          </div>

          {art.sentiment && (
            <span
              className={`${styles.sentBadge} ${
                art.sentiment_label === "positive"
                  ? styles.sentPos
                  : art.sentiment_label === "negative"
                    ? styles.sentNeg
                    : styles.sentNeu
              }`}
              title={`Polarité EODHD : ${art.sentiment.polarity ?? "—"}`}
            >
              {art.sentiment_label === "positive" && <TrendingUp size={12} />}
              {art.sentiment_label === "negative" && <TrendingDown size={12} />}
              {art.sentiment_label === "positive"
                ? "Positif"
                : art.sentiment_label === "negative"
                  ? "Négatif"
                  : "Neutre"}
            </span>
          )}
        </div>
      </article>
    );
  };

  if (loading && !data) {
    return (
      <div className={styles.loadingBox}>
        <LoaderCircle size={28} className="spin" />
        <span>Préparation de votre édition du Journal de la Bourse (EODHD + Presse financière)…</span>
      </div>
    );
  }

  const totalVisible =
    (sectionTab === "all" || sectionTab === "by_stock" ? filteredDigests.length : 0) +
    (sectionTab === "all" || sectionTab === "press" ? filteredPress.length : 0) +
    (sectionTab === "all" || sectionTab === "companies" ? filteredCompanies.length : 0) +
    (sectionTab === "all" || sectionTab === "indices" ? filteredIndices.length : 0) +
    (sectionTab === "all" || sectionTab === "advisory" ? filteredAdvisory.length : 0);

  return (
    <div className={styles.root}>
      <header className={styles.masthead}>
        <div className={styles.mastheadTop}>
          <div className={styles.mastheadTitleBlock}>
            <span className={styles.editionKicker}>
              Édition Financière · {formatEditionDate(data?.generated_at)}
            </span>
            <h2 className={styles.mastheadTitle}>Le Journal de la Bourse</h2>
            <p className={styles.mastheadSub}>
              Actualités EODHD (marchés, macro, entreprises &amp; indices suivis), complétées par la presse financière vérifiée (SearXNG).
            </p>
          </div>

          <div className={styles.mastheadActions}>
            {(offline || data?.offline) && (
              <span className={`${styles.metaBadge} ${styles.metaBadgeOffline}`}>
                <WifiOff size={13} /> Mode Hors-Ligne (cache local)
              </span>
            )}
            {data?.from_cache && !offline && (
              <span className={styles.metaBadge}>Édition en cache</span>
            )}
            <button
              type="button"
              className={styles.refreshBtn}
              onClick={() => void handleRefresh()}
              disabled={offline || refreshing}
              title={
                offline
                  ? "Actualisation désactivée en Mode Hors-Ligne"
                  : "Rafraîchir les dépêches EODHD (marchés, macro & suivis) et la presse financière SearXNG"
              }
            >
              <RefreshCw size={14} className={refreshing ? "spin" : ""} />
              {refreshing ? "Actualisation…" : "Actualiser l'édition"}
            </button>
          </div>
        </div>

        {data && (
          <div className={styles.mastheadStats}>
            <span>
              <strong>{data.stats.tracked_companies}</strong> entreprise(s) suivie(s) (Portefeuille + Watchlists)
            </span>
            <span>
              <strong>{data.stats.tracked_indices}</strong> indice(s) suivi(s)
            </span>
            <span>
              <strong>{data.stats.total_articles}</strong> article(s) retenus (pages d&apos;accueil filtrées)
            </span>
          </div>
        )}
      </header>

      {error && (
        <div className={styles.errorBanner} role="alert">
          <AlertTriangle size={16} />
          <span>{error}</span>
        </div>
      )}

      {data && data.warnings.length > 0 && (
        <div className={styles.warningBanner}>
          <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>{data.warnings.join(" · ")}</div>
        </div>
      )}

      <div className={styles.controlsBar}>
        <div className={styles.controlsRow}>
          <div className={styles.tabGroup} role="tablist" aria-label="Rubriques du Journal">
            <button
              type="button"
              role="tab"
              aria-selected={sectionTab === "all"}
              className={`${styles.tabBtn} ${sectionTab === "all" ? styles.tabBtnActive : ""}`}
              onClick={() => {
                setSectionTab("all");
                setSelectedEntity("all");
              }}
            >
              <Newspaper size={14} /> Toute l&apos;édition
              <span className={styles.tabCount}>
                {(data?.stats.total_articles ?? 0)}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sectionTab === "by_stock"}
              className={`${styles.tabBtn} ${sectionTab === "by_stock" ? styles.tabBtnActive : ""}`}
              onClick={() => {
                setSectionTab("by_stock");
                setSelectedEntity("all");
              }}
            >
              <BarChart3 size={14} /> Mes Actions suivies
              <span className={styles.tabCount}>{data?.company_digests?.length ?? 0}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sectionTab === "companies"}
              className={`${styles.tabBtn} ${sectionTab === "companies" ? styles.tabBtnActive : ""}`}
              onClick={() => {
                setSectionTab("companies");
                setSelectedEntity("all");
              }}
            >
              <Building2 size={14} /> Mes Entreprises
              <span className={styles.tabCount}>{data?.stats.companies_count ?? 0}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sectionTab === "indices"}
              className={`${styles.tabBtn} ${sectionTab === "indices" ? styles.tabBtnActive : ""}`}
              onClick={() => {
                setSectionTab("indices");
                setSelectedEntity("all");
              }}
            >
              <Globe2 size={14} /> Mes Indices
              <span className={styles.tabCount}>{data?.stats.indices_count ?? 0}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sectionTab === "press"}
              className={`${styles.tabBtn} ${sectionTab === "press" ? styles.tabBtnActive : ""}`}
              onClick={() => {
                setSectionTab("press");
                setSelectedEntity("all");
              }}
            >
              <Newspaper size={14} /> Presse Financière
              <span className={styles.tabCount}>{data?.stats.press_count ?? 0}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sectionTab === "advisory"}
              className={`${styles.tabBtn} ${sectionTab === "advisory" ? styles.tabBtnActive : ""}`}
              onClick={() => {
                setSectionTab("advisory");
                setSelectedEntity("all");
              }}
            >
              <BookOpen size={14} /> Conseils, Gérants &amp; Macro
              <span className={styles.tabCount}>{data?.stats.advisory_count ?? 0}</span>
            </button>
          </div>

          <div className={styles.rightFilters}>
            <div className={styles.sentimentGroup} aria-label="Filtre sentiment EODHD">
              {(
                [
                  ["all", "Tous"],
                  ["positive", "Positif"],
                  ["neutral", "Neutre"],
                  ["negative", "Négatif"],
                ] as const
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  className={`${styles.sentBtn} ${sentimentFilter === val ? styles.sentBtnActive : ""}`}
                  onClick={() => setSentimentFilter(val)}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className={styles.searchWrap}>
              <Search size={14} className={styles.searchIcon} />
              <input
                type="search"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Filtrer par titre, ticker, source…"
                className={styles.searchInput}
                aria-label="Rechercher dans le Journal de la Bourse"
              />
            </div>
          </div>
        </div>

        {data && (sectionTab === "companies" || sectionTab === "by_stock" || sectionTab === "all") && data.followed_companies.length > 0 && (
          <div className={styles.entityStrip}>
            <span className={styles.stripLabel}>Suivies :</span>
            <button
              type="button"
              className={`${styles.entityChip} ${selectedEntity === "all" ? styles.entityChipActive : ""}`}
              onClick={() => setSelectedEntity("all")}
            >
              Toutes
            </button>
            {data.followed_companies.slice(0, 14).map(c => (
              <button
                key={c.symbol}
                type="button"
                className={`${styles.entityChip} ${selectedEntity === c.symbol ? styles.entityChipActive : ""}`}
                onClick={() => setSelectedEntity(prev => (prev === c.symbol ? "all" : c.symbol))}
                title={`${c.name}${c.in_portfolio ? " · Portefeuille" : ""}${c.watchlists.length ? ` · ${c.watchlists.join(", ")}` : ""}`}
              >
                {c.symbol}
              </button>
            ))}
          </div>
        )}

        {data && sectionTab === "indices" && data.followed_indices.length > 0 && (
          <div className={styles.entityStrip}>
            <span className={styles.stripLabel}>Indices :</span>
            <button
              type="button"
              className={`${styles.entityChip} ${selectedEntity === "all" ? styles.entityChipActive : ""}`}
              onClick={() => setSelectedEntity("all")}
            >
              Tous
            </button>
            {data.followed_indices.map(idx => (
              <button
                key={idx.code}
                type="button"
                className={`${styles.entityChip} ${selectedEntity === idx.code ? styles.entityChipActive : ""}`}
                onClick={() => setSelectedEntity(prev => (prev === idx.code ? "all" : idx.code))}
              >
                {idx.flag} {idx.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {totalVisible === 0 && (
        <div className={styles.emptyState}>
          Aucun article ne correspond aux filtres actuels.
          {!offline && " Cliquez sur « Actualiser l'édition » ou élargissez vos filtres."}
        </div>
      )}

      {(sectionTab === "all" || sectionTab === "by_stock") && filteredDigests.length > 0 && (
        <section className={styles.sectionBlock}>
          <div className={styles.sectionHeader}>
            <h3 className={styles.sectionTitle}>
              <BarChart3 size={17} /> Mes Actions suivies · Tendance générale des dernières news
            </h3>
            <span className={styles.sectionSub}>{filteredDigests.length} valeur(s) suivie(s)</span>
          </div>
          <div className={styles.digestsGrid}>{filteredDigests.map(renderCompanyDigestCard)}</div>
        </section>
      )}

      {(sectionTab === "all" || sectionTab === "companies") && filteredCompanies.length > 0 && (
        <section className={styles.sectionBlock}>
          <div className={styles.sectionHeader}>
            <h3 className={styles.sectionTitle}>
              <Building2 size={17} /> Mes Entreprises suivies (EODHD)
            </h3>
            <span className={styles.sectionSub}>{filteredCompanies.length} dépêche(s)</span>
          </div>
          <div className={styles.articlesGrid}>{filteredCompanies.map(renderArticleCard)}</div>
        </section>
      )}

      {(sectionTab === "all" || sectionTab === "indices") && filteredIndices.length > 0 && (
        <section className={styles.sectionBlock}>
          <div className={styles.sectionHeader}>
            <h3 className={styles.sectionTitle}>
              <Globe2 size={17} /> Mes Indices suivis
            </h3>
            <span className={styles.sectionSub}>{filteredIndices.length} dépêche(s)</span>
          </div>
          <div className={styles.articlesGrid}>{filteredIndices.map(renderArticleCard)}</div>
        </section>
      )}

      {(sectionTab === "all" || sectionTab === "press") && filteredPress.length > 0 && (
        <section className={styles.sectionBlock}>
          <div className={styles.sectionHeader}>
            <h3 className={styles.sectionTitle}>
              <Newspaper size={17} /> Presse Financière &amp; Marchés (EODHD · SearXNG)
            </h3>
            <span className={styles.sectionSub}>{filteredPress.length} article(s) vérifiés</span>
          </div>
          <div className={styles.articlesGrid}>{filteredPress.map(renderArticleCard)}</div>
        </section>
      )}

      {(sectionTab === "all" || sectionTab === "advisory") && filteredAdvisory.length > 0 && (
        <section className={styles.sectionBlock}>
          <div className={styles.sectionHeader}>
            <h3 className={styles.sectionTitle}>
              <BookOpen size={17} /> Conseils, Paroles de Gérants &amp; Macro (EODHD · Investir · Le Revenu · Les Échos)
            </h3>
            <span className={styles.sectionSub}>{filteredAdvisory.length} dossier(s) &amp; analyses</span>
          </div>
          <div className={styles.articlesGrid}>{filteredAdvisory.map(renderArticleCard)}</div>
        </section>
      )}
    </div>
  );
}
