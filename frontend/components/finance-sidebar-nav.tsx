"use client";

import {
  Briefcase,
  CalendarDays,
  ClipboardList,
  Database,
  FlaskConical,
  Globe2,
  LayoutDashboard,
  LineChart,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  SlidersHorizontal,
  Sparkles,
  Trophy,
} from "lucide-react";

import type { FinanceSyncProgress } from "@/lib/api";
import type { RecentFinanceTicker } from "@/lib/finance-nav-prefs";

import styles from "./finance-sidebar-nav.module.css";

type ActiveStockSummary = {
  symbol: string;
  name: string;
  price?: number | null;
  currency?: string;
  changePct?: number | null;
};

type FinanceSidebarNavProps = {
  mainTab: string;
  navCollapsed: boolean;
  onToggleCollapse: () => void;
  onSelectTab: (tab: string) => void;
  onOpenMarkets: () => void;
  onOpenThematicReports: () => void;
  onOpenEarnings: () => void;
  activeStock: ActiveStockSummary | null;
  recentTickers: RecentFinanceTicker[];
  onSelectRecentTicker: (target: string, name: string) => void;
  syncProgress: FinanceSyncProgress | null;
};

/**
 * Barre latérale Finance allégée (~10 entrées) :
 * - Bloc « Action active » épinglé en haut (Fiche Valeur + Graphique + récents)
 * - Groupes logiques « Marché & Découverte », « Mon Suivi », « Labo »
 * - « Données & Sécurité » discret en bas de rail
 */
export function FinanceSidebarNav({
  mainTab,
  navCollapsed,
  onToggleCollapse,
  onSelectTab,
  onOpenMarkets,
  onOpenThematicReports,
  onOpenEarnings,
  activeStock,
  recentTickers,
  onSelectRecentTicker,
  syncProgress,
}: FinanceSidebarNavProps) {
  const isMarketsGroupActive = mainTab === "search_indices" || mainTab === "sectors";
  const isEventsGroupActive = mainTab === "earnings" || mainTab === "insiders";

  const activeSymUpper = (activeStock?.symbol || "").trim().toUpperCase();
  const otherRecentTickers = recentTickers
    .filter(item => {
      const s = item.symbol.trim().toUpperCase();
      const t = item.target.trim().toUpperCase();
      return s !== activeSymUpper && t !== activeSymUpper;
    })
    .slice(0, 4);

  return (
    <div className={styles.root}>
      <div className={`finance-nav-top-row ${styles.topRow}`}>
        {!navCollapsed && <span className={styles.brandLabel}>Navigation</span>}
        <button
          type="button"
          className="finance-nav-collapse-btn"
          onClick={onToggleCollapse}
          aria-label={navCollapsed ? "Déployer le menu Finances" : "Réduire le menu Finances"}
          title={navCollapsed ? "Déployer le menu" : "Réduire le menu"}
        >
          {navCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>
      </div>

      {/* Bloc épinglé Action active */}
      {navCollapsed ? (
        <div className={styles.collapsedActiveGroup}>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "fundamentals"}
            className={`finance-main-tab-btn ${mainTab === "fundamentals" ? "active" : ""}`}
            onClick={() => onSelectTab("fundamentals")}
            title={activeStock ? `Fiche Valeur — ${activeStock.symbol}` : "Fiche Valeur"}
          >
            <ClipboardList size={15} />
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "chart_tech"}
            className={`finance-main-tab-btn ${mainTab === "chart_tech" ? "active" : ""}`}
            onClick={() => onSelectTab("chart_tech")}
            title={activeStock ? `Graphique — ${activeStock.symbol}` : "Graphique"}
          >
            <LineChart size={15} />
          </button>
        </div>
      ) : (
        <div className={styles.activeCard} aria-label="Action active">
          {activeStock ? (
            <>
              <div className={styles.activeCardHead}>
                <span className={styles.activeSymbol}>{activeStock.symbol}</span>
                {activeStock.price != null && (
                  <span className={styles.activePriceRow}>
                    <span className={styles.activePrice}>
                      {activeStock.price.toFixed(2)} {activeStock.currency || ""}
                    </span>
                    {activeStock.changePct != null && (
                      <span className={activeStock.changePct >= 0 ? styles.changePos : styles.changeNeg}>
                        {activeStock.changePct >= 0 ? "+" : ""}
                        {activeStock.changePct.toFixed(2)}%
                      </span>
                    )}
                  </span>
                )}
              </div>
              <div className={styles.activeName} title={activeStock.name}>
                {activeStock.name}
              </div>
            </>
          ) : (
            <div className={styles.activeEmpty}>
              Aucune valeur chargée. Utilisez <strong>Ctrl+K</strong> pour ouvrir un titre.
            </div>
          )}

          <div className={styles.activeQuickBtns}>
            <button
              type="button"
              role="tab"
              aria-selected={mainTab === "fundamentals"}
              className={`${styles.activeQuickBtn} ${mainTab === "fundamentals" ? styles.isActive : ""}`}
              onClick={() => onSelectTab("fundamentals")}
              title="Ouvrir la Fiche Valeur"
            >
              <ClipboardList size={13} />
              <span>Fiche</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mainTab === "chart_tech"}
              className={`${styles.activeQuickBtn} ${mainTab === "chart_tech" ? styles.isActive : ""}`}
              onClick={() => onSelectTab("chart_tech")}
              title="Ouvrir le Graphique technique"
            >
              <LineChart size={13} />
              <span>Graphique</span>
            </button>
          </div>

          {otherRecentTickers.length > 0 && (
            <div className={styles.recentWrap}>
              <span className={styles.recentLabel}>Récents</span>
              <div className={styles.recentList}>
                {otherRecentTickers.map(item => (
                  <button
                    key={item.target.toUpperCase()}
                    type="button"
                    className={styles.recentChip}
                    title={`Basculer vers ${item.name} (${item.symbol})`}
                    onClick={() => onSelectRecentTicker(item.target, item.name)}
                  >
                    {item.symbol}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <div className={styles.scrollGroups}>
        <div className="finance-nav-group">
          {!navCollapsed && <span className="finance-nav-group-label">Marché &amp; Découverte</span>}
          <button
            type="button"
            role="tab"
            aria-selected={isMarketsGroupActive}
            className={`finance-main-tab-btn ${isMarketsGroupActive ? "active" : ""}`}
            onClick={onOpenMarkets}
            title="Marchés, Grands Indices, Matières premières & Heatmap des secteurs"
          >
            <Globe2 size={15} />
            <span className="finance-main-tab-label">Marchés &amp; Secteurs</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "journal"}
            className={`finance-main-tab-btn ${mainTab === "journal" ? "active" : ""}`}
            onClick={() => onSelectTab("journal")}
            title="Le Journal de la Bourse : Actualités EODHD de vos entreprises & indices suivis + Presse financière"
          >
            <Newspaper size={15} />
            <span className="finance-main-tab-label">Journal Bourse</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "screener"}
            className={`finance-main-tab-btn ${mainTab === "screener" ? "active" : ""}`}
            onClick={() => onSelectTab("screener")}
            title="Screener Fondamental & Technique (~30 000 symboles)"
          >
            <SlidersHorizontal size={15} />
            <span className="finance-main-tab-label">Screener</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "cockpit"}
            className={`finance-main-tab-btn ${mainTab === "cockpit" ? "active" : ""}`}
            onClick={() => onSelectTab("cockpit")}
            title="Cockpit Pro (Vue Uncle Stock Classic) : Tableau multi-vues + 4 colonnes"
          >
            <LayoutDashboard size={15} />
            <span className="finance-main-tab-label">Cockpit Pro</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "thematic_reports"}
            className={`finance-main-tab-btn ${mainTab === "thematic_reports" ? "active" : ""}`}
            onClick={onOpenThematicReports}
            title="Thématiques & 13F : REIT & Infrastructures, Holdings & PE, Convictions des Gérants"
          >
            <Sparkles size={15} />
            <span className="finance-main-tab-label">Thématiques &amp; 13F</span>
          </button>
        </div>

        <div className="finance-nav-group">
          {!navCollapsed && <span className="finance-nav-group-label">Mon Suivi</span>}
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "portfolio"}
            className={`finance-main-tab-btn ${mainTab === "portfolio" ? "active" : ""}`}
            onClick={() => onSelectTab("portfolio")}
            title="Portefeuille unifié : Mes Positions, Générateur 14 critères, Stratège IA & Optimiseur Quant"
          >
            <Briefcase size={15} />
            <span className="finance-main-tab-label">Portefeuille</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isEventsGroupActive}
            className={`finance-main-tab-btn ${isEventsGroupActive ? "active" : ""}`}
            onClick={onOpenEarnings}
            title="Calendrier des publications de résultats & Transactions d'initiés SEC Form 4"
          >
            <CalendarDays size={15} />
            <span className="finance-main-tab-label">Résultats &amp; Insiders</span>
          </button>
        </div>

        <div className="finance-nav-group">
          {!navCollapsed && <span className="finance-nav-group-label">Labo</span>}
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "backtest"}
            className={`finance-main-tab-btn ${mainTab === "backtest" ? "active" : ""}`}
            onClick={() => onSelectTab("backtest")}
            title="Backtest VectorBT PRO"
          >
            <FlaskConical size={15} />
            <span className="finance-main-tab-label">Backtest</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "trading_game"}
            className={`finance-main-tab-btn ${mainTab === "trading_game" ? "active" : ""}`}
            onClick={() => onSelectTab("trading_game")}
            title="Défi Replay Trading"
          >
            <Trophy size={15} />
            <span className="finance-main-tab-label">Replay</span>
          </button>
        </div>
      </div>

      {/* Pied discret pour l'administration et les sauvegardes */}
      <div className={`finance-nav-group ${styles.footerPin}`}>
        <button
          type="button"
          role="tab"
          aria-selected={mainTab === "data_sync"}
          className={`finance-main-tab-btn ${mainTab === "data_sync" ? "active" : ""}`}
          onClick={() => onSelectTab("data_sync")}
          title="Données EODHD, Synchronisations, Sauvegardes & Intégrité"
        >
          <Database size={15} />
          <span className="finance-main-tab-label">Données &amp; Sécurité</span>
          {!navCollapsed && syncProgress?.is_running && (
            <span className="finance-main-tab-meta">{syncProgress.percent}%</span>
          )}
        </button>
      </div>
    </div>
  );
}
