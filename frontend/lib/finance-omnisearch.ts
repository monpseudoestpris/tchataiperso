import type {
  CatalogSearchItem,
  FinancialDashboardData,
  FinancialDossier,
  WatchlistItem,
} from "./api";
import type { FinanceHelpGuideId } from "@/components/finance-help-modal";
import type { RecentFinanceTicker } from "./finance-nav-prefs";

export type OmnisearchAction =
  | { kind: "ticker"; target: string; displayName: string }
  | { kind: "main_tab"; tab: string; subView?: string; elementId?: string }
  | { kind: "stock_target"; stockTab: string; elementId?: string; subView?: string }
  | { kind: "help_guide"; guide: FinanceHelpGuideId; glossaryQuery?: string };

export type OmnisearchGroup = "recent" | "tickers" | "stock_data" | "screens" | "glossary";

export type OmnisearchResult = {
  id: string;
  group: OmnisearchGroup;
  title: string;
  subtitle?: string;
  badge?: string;
  valuePreview?: string;
  valueTone?: "pos" | "neg" | "neutral";
  keywords?: string;
  action: OmnisearchAction;
};

export type GlossarySearchLikeItem = {
  id: string;
  title: string;
  category: string;
  summary: string;
  formula?: string;
};

export type ScreenIndexEntry = {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  keywords: string;
  action: OmnisearchAction;
};

export const FINANCE_SCREENS_INDEX: readonly ScreenIndexEntry[] = [
  {
    id: "scr-markets",
    title: "Marchés & Indices",
    subtitle: "Grands indices, matières premières, .INDX et fonds .EUFUND",
    badge: "Écran",
    keywords: "marches indices cac 40 sp500 nasdaq matieres premieres or petrole eufund catalogue",
    action: { kind: "main_tab", tab: "search_indices" },
  },
  {
    id: "scr-sectors",
    title: "Heatmap Secteurs",
    subtitle: "Performances et tendances moyennes par secteur (1J à 1A)",
    badge: "Écran",
    keywords: "secteurs heatmap rotation performance industrie sante energie tech luxe",
    action: { kind: "main_tab", tab: "sectors" },
  },
  {
    id: "scr-journal",
    title: "Journal Bourse",
    subtitle: "Actualités suivies, presse financière et macro",
    badge: "Écran",
    keywords: "journal presse macro taux bce fed articles actualites gerants conseils",
    action: { kind: "main_tab", tab: "journal" },
  },
  {
    id: "scr-screener",
    title: "Screener multi-critères",
    subtitle: "Filtrer ~30 000 symboles (scores, valorisation, technique, divergences)",
    badge: "Écran",
    keywords: "screener filtre recherche actions classement scores piotroski value quality divergences",
    action: { kind: "main_tab", tab: "screener" },
  },
  {
    id: "scr-cockpit",
    title: "Cockpit Pro",
    subtitle: "Tableau multi-vues + Overview 4 colonnes style Uncle Stock",
    badge: "Écran",
    keywords: "cockpit pro uncle stock classic tableau multi vues whiteboard overview",
    action: { kind: "main_tab", tab: "cockpit" },
  },
  {
    id: "scr-thematic",
    title: "Thématiques & 13F",
    subtitle: "REIT & Infrastructures, Holdings & PE, convictions des gérants",
    badge: "Écran",
    keywords: "thematiques 13f reit fonciere holdings private equity gerants convictions rapports",
    action: { kind: "main_tab", tab: "thematic_reports" },
  },
  {
    id: "scr-portfolio",
    title: "Portefeuille — Mes Positions",
    subtitle: "Suivi multi-poches (PEA, CTO, Assurance Vie) et dividendes",
    badge: "Écran",
    keywords: "portefeuille positions pea cto assurance vie patrimoine plus-value dividendes",
    action: { kind: "main_tab", tab: "portfolio", subView: "my_portfolio" },
  },
  {
    id: "scr-portfolio-gen",
    title: "Portefeuille — Générateur 14 critères",
    subtitle: "Construire un portefeuille cible à partir des scores et règles",
    badge: "Outil",
    keywords: "generateur portefeuille 14 criteres allocation construire",
    action: { kind: "main_tab", tab: "portfolio_generator" },
  },
  {
    id: "scr-portfolio-opt",
    title: "Portefeuille — Optimiseur Quant & Stratège IA",
    subtitle: "Markowitz, Black-Litterman, HRP, Kelly, GMV & ERC",
    badge: "Outil",
    keywords: "optimiseur quant markowitz black litterman hrp kelly gmv erc stratege ia",
    action: { kind: "main_tab", tab: "portfolio", subView: "optimizer" },
  },
  {
    id: "scr-earnings",
    title: "Calendrier des Résultats",
    subtitle: "Publications passées et à venir (±1 an, BMO/AMC, surprise BPA)",
    badge: "Agenda",
    keywords: "calendrier resultats earnings bmo amc surprise bpa publications",
    action: { kind: "main_tab", tab: "earnings" },
  },
  {
    id: "scr-insiders",
    title: "Transactions Insiders (SEC Form 4)",
    subtitle: "Achats/ventes de dirigeants et Cluster Buys",
    badge: "Flux",
    keywords: "insiders inities sec form 4 dirigeants achats ventes cluster buys",
    action: { kind: "main_tab", tab: "insiders" },
  },
  {
    id: "scr-backtest",
    title: "Backtest VectorBT PRO",
    subtitle: "Tester une stratégie Point-In-Time et Sweep 2D",
    badge: "Labo",
    keywords: "backtest vectorbt strategie pit simulation sweep 2d sharpe drawdown",
    action: { kind: "main_tab", tab: "backtest" },
  },
  {
    id: "scr-game",
    title: "Jeu Trading Replay",
    subtitle: "S'entraîner sur l'historique sans connaître le futur",
    badge: "Labo",
    keywords: "replay jeu trading simulation entrainement defis",
    action: { kind: "main_tab", tab: "trading_game" },
  },
  {
    id: "scr-sync",
    title: "Données & Sécurité — Synchro EODHD",
    subtitle: "Quotas API, planification 04h00 et « Tout charger ce qui manque »",
    badge: "Système",
    keywords: "donnees synchro eodhd quota credits mise a jour manque catalogue",
    action: { kind: "main_tab", tab: "data_sync" },
  },
  {
    id: "scr-backups",
    title: "Sauvegardes & Intégrité",
    subtitle: "Archive .zip portable, snapshots SQLite et vérifications SHA-256",
    badge: "Système",
    keywords: "sauvegarde backup zip restore restauration integrite sha256 quick check",
    action: { kind: "main_tab", tab: "data_sync" },
  },
];

export const FINANCE_GUIDES_INDEX: readonly ScreenIndexEntry[] = [
  {
    id: "guide-start",
    title: "Par où commencer ?",
    subtitle: "Parcours guidé en 4 étapes & 5 pièges à éviter",
    badge: "Aide",
    keywords: "debuter commencer aide guide pieges parcours",
    action: { kind: "help_guide", guide: "start" },
  },
  {
    id: "guide-glossary",
    title: "Glossaire Universel (460+ notions)",
    subtitle: "Ratios, scores, indicateurs techniques & quant",
    badge: "Glossaire",
    keywords: "glossaire definition lexique dictionnaire terme ratio formule",
    action: { kind: "help_guide", guide: "glossary" },
  },
  {
    id: "guide-buffett",
    title: "Cours · Préceptes de Warren Buffett & Munger",
    subtitle: "MOAT, Owner Earnings, 1-Dollar Test, Float & check-list",
    badge: "Cours",
    keywords: "cours warren buffett munger moat owner earnings berkshire",
    action: { kind: "help_guide", guide: "course_buffett" },
  },
  {
    id: "guide-investors",
    title: "Cours · Peter Lynch & Grands Investisseurs",
    subtitle: "6 catégories Lynch, PEG, Graham, Fisher, Greenblatt, Marks",
    badge: "Cours",
    keywords: "cours peter lynch graham fisher greenblatt piotroski marks minervini",
    action: { kind: "help_guide", guide: "course_investors" },
  },
  {
    id: "guide-fundamental",
    title: "Cours · Analyse Fondamentale (12 chap.)",
    subtitle: "États financiers, ROCE/ROIC, DCF & Value Traps",
    badge: "Cours",
    keywords: "cours analyse fondamentale bilan resultat cash flow dcf roce roic",
    action: { kind: "help_guide", guide: "course_fundamental" },
  },
  {
    id: "guide-technical",
    title: "Cours · Analyse Technique (12 chap.)",
    subtitle: "Chandeliers, Weinstein, VCP, Ichimoku, RSI, MACD & SMC",
    badge: "Cours",
    keywords: "cours analyse technique ichimoku rsi macd weinstein vcp chandeliers",
    action: { kind: "help_guide", guide: "course_technical" },
  },
  {
    id: "guide-trading",
    title: "Cours · Trading & Gestion du Risque (12 chap.)",
    subtitle: "Position sizing, Stop-Loss, espérance & psychologie",
    badge: "Cours",
    keywords: "cours trading risque stop loss position sizing psychologie",
    action: { kind: "help_guide", guide: "course_trading" },
  },
  {
    id: "guide-divergences",
    title: "Cours · Divergences sur Indicateurs (10 chap.)",
    subtitle: "Régulières & cachées avec schémas SVG, RSI/MACD/MFI",
    badge: "Cours",
    keywords: "cours divergences regulieres cachees rsi macd mfi schema svg",
    action: { kind: "help_guide", guide: "course_divergences" },
  },
  {
    id: "guide-library",
    title: "Bibliothèque Bourse & Lecteur PDF/Doc",
    subtitle: "Lire /Documents/Bourse/ ou tout document local",
    badge: "Biblio",
    keywords: "bibliotheque pdf doc livres bourse lecteur local",
    action: { kind: "help_guide", guide: "local_library" },
  },
  {
    id: "guide-intrinsic",
    title: "Référentiel · Valeurs intrinsèques & WACC",
    subtitle: "20 méthodes de valorisation et hypothèses",
    badge: "Référentiel",
    keywords: "referentiel valeurs intrinseques wacc dcf graham epv",
    action: { kind: "help_guide", guide: "intrinsic" },
  },
  {
    id: "guide-scores",
    title: "Référentiel · 31 Scores Fondamentaux",
    subtitle: "Piotroski, Altman, Beneish, Quality, Value & Trap",
    badge: "Référentiel",
    keywords: "referentiel 31 scores piotroski altman beneish quality value levermann",
    action: { kind: "help_guide", guide: "scores" },
  },
  {
    id: "guide-ratios",
    title: "Référentiel · 508 Ratios & Calculs",
    subtitle: "Formules fondamentales complètes",
    badge: "Référentiel",
    keywords: "referentiel 508 ratios formules calculs fondamentaux",
    action: { kind: "help_guide", guide: "ratios" },
  },
  {
    id: "guide-quant",
    title: "Référentiel · Algos Quantitatifs (14 chap.)",
    subtitle: "Moteurs de screening et métriques factorielles",
    badge: "Référentiel",
    keywords: "referentiel algos quantitatifs screening amihud zscore squeeze",
    action: { kind: "help_guide", guide: "quant_algos" },
  },
];

export function normalizeSearchText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function fmtCompactAmount(v: number | null | undefined, currency: string): string | undefined {
  if (v == null || !Number.isFinite(v)) return undefined;
  if (Math.abs(v) >= 1e12) return `${(v / 1e12).toFixed(2)} T ${currency}`.trim();
  if (Math.abs(v) >= 1e9) return `${(v / 1e9).toFixed(1)} Md ${currency}`.trim();
  if (Math.abs(v) >= 1e6) return `${Math.round(v / 1e6).toLocaleString("fr-FR")} M ${currency}`.trim();
  return `${v.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${currency}`.trim();
}

function fmtNumVal(v: number | null | undefined, digits = 1, suffix = ""): string | undefined {
  if (v == null || !Number.isFinite(v)) return undefined;
  return `${v.toFixed(digits)}${suffix}`;
}

function latestRowVal(rows: { key: string; values: (number | null)[] }[] | undefined, key: string): number | null {
  if (!rows) return null;
  const row = rows.find(r => r.key === key);
  if (!row) return null;
  for (let i = row.values.length - 1; i >= 0; i -= 1) {
    if (row.values[i] != null) return row.values[i];
  }
  return null;
}

/**
 * Indexe toutes les sections et métriques de l'action active avec leur valeur live
 * afin d'alimenter à la fois l'Omnisearch (Ctrl+K) et le filtre rapide local de Fiche Valeur.
 */
export function buildStockDataIndex(
  data: FinancialDashboardData | null,
  dossier: FinancialDossier | null,
): OmnisearchResult[] {
  if (!data && !dossier) return [];
  const sym = (data?.symbol || dossier?.symbol || "").toUpperCase();
  const curr = dossier?.currency || data?.currency || "";
  const ctxBadge = sym || "Action";
  const iv = dossier?.intrinsic_valuation;
  const ivAgg = iv?.summary?.corrected || iv?.summary?.unclestock;
  const us = dossier?.uncle_stock_scores;
  const cap = dossier?.capital_valuation;
  const hdr = dossier?.header;
  const profRows = dossier?.annual_tables?.profitability;
  const solvRows = dossier?.annual_tables?.solvency;
  const distRows = dossier?.annual_tables?.distribution;

  const roicVal = latestRowVal(profRows, "roic");
  const roeVal = cap?.roe_ttm ?? latestRowVal(profRows, "roe");
  const ndEbitdaVal = latestRowVal(solvRows, "nd_ebitda");
  const payoutFcfVal = latestRowVal(distRows, "payout_fcf");
  const mosVal = ivAgg?.margin_of_safety_pct;

  const items: OmnisearchResult[] = [
    {
      id: "stk-synth",
      group: "stock_data",
      title: "Synthèse & Résumé IA",
      subtitle: "Profil, KPIs clés et analyse IA",
      badge: ctxBadge,
      valuePreview: hdr?.market_cap != null ? fmtCompactAmount(hdr.market_cap, curr) : data?.financial_stats.valuation.market_cap || undefined,
      keywords: "synthese resume profil capitalisation effectif ia description",
      action: { kind: "stock_target", stockTab: "dossier", elementId: "dossier-capital" },
    },
    {
      id: "stk-graph",
      group: "stock_data",
      title: "Graphique & Indicateurs techniques",
      subtitle: "Chandeliers, Ichimoku, Divergences, RSI, MACD, MFI",
      badge: ctxBadge,
      valuePreview: data?.price != null ? `${data.price.toFixed(2)} ${curr}`.trim() : undefined,
      valueTone: data?.change_percent != null ? (data.change_percent >= 0 ? "pos" : "neg") : "neutral",
      keywords: "graphique courbe cours prix chandeliers ichimoku rsi macd mfi divergences technique",
      action: { kind: "main_tab", tab: "chart_tech" },
    },
    {
      id: "stk-iv",
      group: "stock_data",
      title: "Valeur intrinsèque globale (VI)",
      subtitle: "Moyenne pondérée (DCF, Buffett, Graham, EPV, Lynch…)",
      badge: "Valorisation",
      valuePreview: ivAgg?.intrinsic_value != null ? `${ivAgg.intrinsic_value.toFixed(2)} ${curr}`.trim() : undefined,
      valueTone: mosVal != null ? (mosVal >= 0 ? "pos" : "neg") : "neutral",
      keywords: "valeur intrinseque vi dcf buffett graham epv lynch juste prix valorisation",
      action: { kind: "stock_target", stockTab: "valuation_scores", elementId: "dossier-intrinsic" },
    },
    {
      id: "stk-mos",
      group: "stock_data",
      title: "Marge de sécurité / Décote",
      subtitle: "Écart entre le cours actuel et la valeur intrinsèque",
      badge: "Valorisation",
      valuePreview: mosVal != null ? `${mosVal >= 0 ? "+" : ""}${mosVal.toFixed(1)}%` : undefined,
      valueTone: mosVal != null ? (mosVal >= 0 ? "pos" : "neg") : "neutral",
      keywords: "marge securite decote surcote mos discount valorisation",
      action: { kind: "stock_target", stockTab: "valuation_scores", elementId: "dossier-intrinsic" },
    },
    {
      id: "stk-wacc",
      group: "stock_data",
      title: "WACC & Coût du capital",
      subtitle: "Taux d'actualisation, Ke (CAPM), Kd net",
      badge: "Valorisation",
      valuePreview: fmtNumVal(iv?.cost_of_capital?.wacc_pct, 2, "%"),
      keywords: "wacc cout capital capm ke kd actualisation taux",
      action: { kind: "stock_target", stockTab: "valuation_scores", elementId: "dossier-intrinsic" },
    },
    {
      id: "stk-us-score",
      group: "stock_data",
      title: "Scores Fondamentaux (31)",
      subtitle: "Uncle Stock, Quality, Value, Health, Greenblatt, Beneish",
      badge: "Scores",
      valuePreview:
        us?.summary?.uncle_stock_score_verified != null
          ? `${us.summary.uncle_stock_score_verified.toFixed(0)}%`
          : undefined,
      keywords: "scores 31 uncle stock quality value financial health greenblatt beneish trap levermann slater",
      action: { kind: "stock_target", stockTab: "valuation_scores", elementId: "dossier-unclestock-scores" },
    },
    {
      id: "stk-ih",
      group: "stock_data",
      title: "IH Score",
      subtitle: "Qualité ROCE, faible volatilité, dette et tendance",
      badge: "Score",
      valuePreview:
        hdr?.ih_score != null ? `${hdr.ih_score.toFixed(1)}/9` : undefined,
      keywords: "ih score qualite tendance roce semi volatilite",
      action: { kind: "stock_target", stockTab: "valuation_scores", elementId: "dossier-ihscore" },
    },
    {
      id: "stk-piotroski",
      group: "stock_data",
      title: "F-Score Piotroski",
      subtitle: "Solidité financière sur 9 critères",
      badge: "Score",
      valuePreview:
        dossier?.annual_tables?.piotroski?.latest_score != null
          ? `${dossier.annual_tables.piotroski.latest_score}/9`
          : undefined,
      keywords: "piotroski f-score fscore 9 criteres solidite",
      action: { kind: "stock_target", stockTab: "valuation_scores", elementId: "dossier-piotroski" },
    },
    {
      id: "stk-altman",
      group: "stock_data",
      title: "Z-Score Altman",
      subtitle: "Risque de faillite & détresse financière",
      badge: "Score",
      valuePreview: fmtNumVal(dossier?.annual_tables?.altman?.latest_score, 2),
      keywords: "altman z-score zscore faillite detresse solvabilite",
      action: { kind: "stock_target", stockTab: "valuation_scores", elementId: "dossier-altman" },
    },
    {
      id: "stk-pe",
      group: "stock_data",
      title: "PER / P/E, PEG, P/B & EV/EBITDA",
      subtitle: "Multiples de valorisation actuels et prospectifs",
      badge: "Ratios",
      valuePreview:
        cap?.pe_ttm != null ? `${cap.pe_ttm.toFixed(1)}×` : data?.financial_stats.valuation.pe_trailing || undefined,
      keywords: "per p/e pe forward peg pb ev ebitda multiples valorisation",
      action: { kind: "stock_target", stockTab: "dossier", elementId: "dossier-capital" },
    },
    {
      id: "stk-roic",
      group: "stock_data",
      title: "Rentabilité : ROIC, ROCE, ROE & Marges",
      subtitle: "Tableau annuel de profitabilité et marges",
      badge: "Ratios",
      valuePreview: roicVal != null ? `ROIC ${roicVal.toFixed(1)}%` : roeVal != null ? `ROE ${roeVal.toFixed(1)}%` : undefined,
      keywords: "roic roce roe roa croic marge brute nette ebitda profitabilite rentabilite",
      action: { kind: "stock_target", stockTab: "ratios", elementId: "dossier-profitabilite" },
    },
    {
      id: "stk-debt",
      group: "stock_data",
      title: "Solvabilité & Dette nette / EBITDA",
      subtitle: "Levier financier, couverture intérêts et trésorerie",
      badge: "Ratios",
      valuePreview: ndEbitdaVal != null ? `${ndEbitdaVal.toFixed(1)}×` : undefined,
      keywords: "dette nette ebitda solvabilite levier gearing interets tresorerie bilan",
      action: { kind: "stock_target", stockTab: "ratios", elementId: "dossier-solvabilite" },
    },
    {
      id: "stk-dist",
      group: "stock_data",
      title: "Distribution & Payout FCF",
      subtitle: "Rendement, soutenabilité du dividende et rachats d'actions",
      badge: "Ratios",
      valuePreview: payoutFcfVal != null ? `${payoutFcfVal.toFixed(0)}%` : undefined,
      keywords: "distribution payout fcf dividende rachat actions soutenabilite",
      action: { kind: "stock_target", stockTab: "ratios", elementId: "dossier-distribution" },
    },
    {
      id: "stk-eff",
      group: "stock_data",
      title: "Efficacité opérationnelle & CCC",
      subtitle: "Cycle de conversion trésorerie, rotation actifs, SG&A",
      badge: "Ratios",
      valuePreview: undefined,
      keywords: "efficacite ccc conversion tresorerie dso dio dpo sga rotation",
      action: { kind: "stock_target", stockTab: "ratios", elementId: "dossier-efficacite" },
    },
    {
      id: "stk-risk",
      group: "stock_data",
      title: "Risque, Volatilité & Performance",
      subtitle: "Bêta, drawdown, Sharpe, Sortino et base 100",
      badge: "Risque",
      valuePreview: hdr?.beta != null ? `β ${hdr.beta.toFixed(2)}` : undefined,
      keywords: "risque beta volatilite drawdown sharpe sortino performance base 100",
      action: { kind: "stock_target", stockTab: "valuation_scores", elementId: "dossier-risque" },
    },
    {
      id: "stk-statements",
      group: "stock_data",
      title: "États Financiers (Résultat, Bilan, Cash Flow)",
      subtitle: "Stock & Key Fundamentals + tableaux détaillés EN/FR",
      badge: "Comptes",
      valuePreview: data?.financial_stats.profitability.total_revenue || undefined,
      keywords: "etats financiers compte resultat bilan cash flow fcf chiffre affaires ebitda bpa",
      action: { kind: "stock_target", stockTab: "fundamentals" },
    },
    {
      id: "stk-metrics-hist",
      group: "stock_data",
      title: "Métriques (Historique pluriannuel)",
      subtitle: "Matrice multi-exercices avec sparklines par ligne",
      badge: "Comptes",
      keywords: "metriques historique sparkline multi exercices fy ttm matrice",
      action: { kind: "stock_target", stockTab: "metrics_us" },
    },
    {
      id: "stk-catalog-508",
      group: "stock_data",
      title: "Tous les 508 paramètres Uncle Stock",
      subtitle: "Référentiel complet calculé avec formules et sous-métriques",
      badge: "Comptes",
      valuePreview: dossier?.uncle_stock_catalog
        ? `${dossier.uncle_stock_catalog.computed_count}/${dossier.uncle_stock_catalog.total_count}`
        : undefined,
      keywords: "508 parametres referentiel complet catalogue formules sous-metriques",
      action: { kind: "stock_target", stockTab: "catalog_508", elementId: "dossier-unclestock-catalog" },
    },
    {
      id: "stk-debug",
      group: "stock_data",
      title: "Vérification des calculs (Audit)",
      subtitle: "Comparaison formules, sources et valeurs brutes",
      badge: "Audit",
      keywords: "debug verification calculs audit formule comparaison uncle stock",
      action: { kind: "stock_target", stockTab: "debug" },
    },
    {
      id: "stk-peers",
      group: "stock_data",
      title: "Concurrents & Secteur",
      subtitle: "Comparaison directe avec la même industrie",
      badge: "Parties",
      keywords: "concurrents peers secteur industrie comparaison pairs",
      action: { kind: "stock_target", stockTab: "peers" },
    },
    {
      id: "stk-analysts",
      group: "stock_data",
      title: "Consensus Analystes & Direction",
      subtitle: "Recommandations, objectifs de cours et dirigeants",
      badge: "Parties",
      valuePreview: data?.financial_stats.analysts.target_mean
        ? `Obj. ${data.financial_stats.analysts.target_mean} ${curr}`.trim()
        : undefined,
      keywords: "analystes consensus recommandation objectif cible direction dirigeants",
      action: { kind: "stock_target", stockTab: "stakeholders", elementId: "dossier-analystes" },
    },
    {
      id: "stk-insiders",
      group: "stock_data",
      title: "Opérations d'initiés & Fonds détenant le titre",
      subtitle: "Transactions dirigeants et top institutionnels",
      badge: "Parties",
      keywords: "inities insiders fonds institutionnels actionnaires detenteurs",
      action: { kind: "stock_target", stockTab: "stakeholders", elementId: "dossier-inities" },
    },
    {
      id: "stk-div",
      group: "stock_data",
      title: "Historique Dividendes",
      subtitle: "Versements mensuels/annuels et rendement",
      badge: "Parties",
      valuePreview: hdr?.dividend_yield_pct != null ? `${hdr.dividend_yield_pct.toFixed(2)}%` : undefined,
      keywords: "dividende historique rendement detachement versement rente",
      action: { kind: "stock_target", stockTab: "stakeholders", elementId: "dossier-dividendes" },
    },
    {
      id: "stk-calendar",
      group: "stock_data",
      title: "Calendrier Résultats & BPA de l'action",
      subtitle: "Prochaines publications et historique surprises",
      badge: "Agenda",
      valuePreview: data?.next_earnings?.report_date || undefined,
      keywords: "calendrier resultats bpa eps surprise publication earnings",
      action: { kind: "stock_target", stockTab: "stakeholders", elementId: "dossier-calendrier" },
    },
    {
      id: "stk-news",
      group: "stock_data",
      title: "Actualités & Avis de tendance",
      subtitle: "Dépêches conservées localement et sentiment moyen",
      badge: "Actus",
      valuePreview: dossier?.news?.items?.length != null ? `${dossier.news.items.length} art.` : undefined,
      keywords: "actualites news depeches sentiment avis tendance presse macro",
      action: { kind: "stock_target", stockTab: "news" },
    },
    {
      id: "stk-moat",
      group: "stock_data",
      title: "Analyse MOAT (Avantage concurrentiel)",
      subtitle: "Douves économiques évaluées par IA",
      badge: "Studio IA",
      keywords: "moat avantage concurrentiel douves ia buffett",
      action: { kind: "stock_target", stockTab: "moat" },
    },
    {
      id: "stk-experts",
      group: "stock_data",
      title: "Avis de l'expert (IA)",
      subtitle: "Buffett, Lynch, Munger, Graham, Damodaran…",
      badge: "Studio IA",
      keywords: "expert experts ia buffett lynch munger graham damodaran avis",
      action: { kind: "stock_target", stockTab: "experts" },
    },
    {
      id: "stk-reports",
      group: "stock_data",
      title: "Rapports trimestriels PDF",
      subtitle: "Importer, analyser et archiver les documents financiers",
      badge: "Studio IA",
      keywords: "rapports trimestriels pdf annuels ocr document",
      action: { kind: "stock_target", stockTab: "reports" },
    },
    {
      id: "stk-slides",
      group: "stock_data",
      title: "Fiche Slides (Visuelle)",
      subtitle: "Synthèse condensée 1 à 5 slides illustrées",
      badge: "Studio IA",
      keywords: "slides presentation fiche visuelle pdf nano banana",
      action: { kind: "stock_target", stockTab: "slides" },
    },
    {
      id: "stk-ai-history",
      group: "stock_data",
      title: "Archives IA de la valeur",
      subtitle: "Analyses datées conservées pour ce titre",
      badge: "Studio IA",
      keywords: "archives historique ia analyses sauvegardees",
      action: { kind: "stock_target", stockTab: "ai_history" },
    },
  ];

  // Ajoute dynamiquement les 31 scores Uncle Stock calculés pour des sauts directs avec valeur live
  if (us?.items?.length) {
    for (const sc of us.items) {
      if (!sc.available) continue;
      items.push({
        id: `stk-us-${sc.id}`,
        group: "stock_data",
        title: sc.name,
        subtitle: `Score ${sc.category}`,
        badge: "Score 31",
        valuePreview: sc.verified?.display_value || undefined,
        keywords: `score ${sc.id} ${sc.name} ${sc.category}`,
        action: { kind: "stock_target", stockTab: "valuation_scores", elementId: "dossier-unclestock-scores" },
      });
    }
  }

  return items;
}

export function searchStockDataLocally(
  query: string,
  data: FinancialDashboardData | null,
  dossier: FinancialDossier | null,
  limit = 10,
): OmnisearchResult[] {
  const index = buildStockDataIndex(data, dossier);
  const q = normalizeSearchText(query);
  if (!q) return index.slice(0, limit);
  const tokens = q.split(/\s+/).filter(Boolean);
  return index
    .filter(item => {
      const hay = normalizeSearchText(`${item.title} ${item.subtitle || ""} ${item.keywords || ""}`);
      return tokens.every(tok => hay.includes(tok));
    })
    .slice(0, limit);
}

export function searchFinanceOmnisearch(params: {
  query: string;
  watchlist: WatchlistItem[];
  recentTickers: RecentFinanceTicker[];
  catalogMatches: CatalogSearchItem[];
  currentKeys: Set<string>;
  data: FinancialDashboardData | null;
  dossier: FinancialDossier | null;
  glossaryItems?: readonly GlossarySearchLikeItem[];
}): OmnisearchResult[] {
  const {
    query,
    watchlist,
    recentTickers,
    catalogMatches,
    currentKeys,
    data,
    dossier,
    glossaryItems = [],
  } = params;
  const trimmed = query.trim();
  const q = normalizeSearchText(trimmed);
  const out: OmnisearchResult[] = [];
  const seenTargets = new Set<string>();

  if (!q) {
    // 1. Titres récents
    for (const r of recentTickers.slice(0, 4)) {
      const norm = r.target.toUpperCase();
      seenTargets.add(norm);
      seenTargets.add(r.symbol.toUpperCase());
      out.push({
        id: `rec-${norm}`,
        group: "recent",
        title: r.name,
        subtitle: currentKeys.has(norm) || currentKeys.has(r.symbol.toUpperCase()) ? "Titre actif" : "Consulté récemment",
        badge: r.symbol,
        valuePreview: r.price != null ? `${r.price.toFixed(2)} ${r.currency || ""}`.trim() : undefined,
        valueTone: r.changePct != null ? (r.changePct >= 0 ? "pos" : "neg") : "neutral",
        action: { kind: "ticker", target: r.target, displayName: r.name },
      });
    }
    // 2. Liste de suivi
    for (const w of watchlist) {
      if (out.filter(x => x.group === "tickers").length >= 5) break;
      const target = w.eod_ticker || w.yahoo_symbol || w.symbol;
      const norm = target.toUpperCase();
      if (seenTargets.has(norm) || seenTargets.has(w.symbol.toUpperCase())) continue;
      seenTargets.add(norm);
      seenTargets.add(w.symbol.toUpperCase());
      out.push({
        id: `wl-${w.id}`,
        group: "tickers",
        title: w.name || w.symbol,
        subtitle: w.exchange || "Liste de suivi",
        badge: w.symbol,
        valuePreview: w.price != null ? `${w.price.toFixed(2)} ${w.currency || ""}`.trim() : undefined,
        valueTone: w.change_1d_pct != null ? (w.change_1d_pct >= 0 ? "pos" : "neg") : "neutral",
        action: { kind: "ticker", target, displayName: w.name || w.symbol },
      });
    }
    // 3. Raccourcis action active
    if (data || dossier) {
      for (const s of buildStockDataIndex(data, dossier).slice(0, 4)) {
        out.push(s);
      }
    }
    // 4. Écrans fréquents
    for (const scr of FINANCE_SCREENS_INDEX.slice(0, 4)) {
      out.push({
        id: scr.id,
        group: "screens",
        title: scr.title,
        subtitle: scr.subtitle,
        badge: scr.badge,
        action: scr.action,
      });
    }
    return out;
  }

  const tokens = q.split(/\s+/).filter(Boolean);

  // Bloc 1 : Titres (watchlist + récents + catalogue)
  for (const w of watchlist) {
    const hay = normalizeSearchText(`${w.symbol} ${w.eod_ticker} ${w.yahoo_symbol} ${w.name}`);
    if (!tokens.every(t => hay.includes(t))) continue;
    const target = w.eod_ticker || w.yahoo_symbol || w.symbol;
    const norm = target.toUpperCase();
    if (seenTargets.has(norm)) continue;
    seenTargets.add(norm);
    seenTargets.add(w.symbol.toUpperCase());
    out.push({
      id: `wl-${w.id}`,
      group: "tickers",
      title: w.name || w.symbol,
      subtitle: w.exchange || "Liste de suivi",
      badge: w.symbol,
      valuePreview: w.price != null ? `${w.price.toFixed(2)} ${w.currency || ""}`.trim() : undefined,
      valueTone: w.change_1d_pct != null ? (w.change_1d_pct >= 0 ? "pos" : "neg") : "neutral",
      action: { kind: "ticker", target, displayName: w.name || w.symbol },
    });
    if (out.filter(x => x.group === "tickers").length >= 5) break;
  }

  for (const m of catalogMatches) {
    const target = m.eod_ticker || m.yahoo_symbol || m.symbol;
    const norm = target.toUpperCase();
    if (seenTargets.has(norm) || seenTargets.has((m.symbol || "").toUpperCase())) continue;
    seenTargets.add(norm);
    out.push({
      id: `cat-${norm}-${m.index_code ?? ""}`,
      group: "tickers",
      title: m.name || target,
      subtitle: m.sector || m.exchange || "Catalogue",
      badge: target,
      action: { kind: "ticker", target, displayName: m.name || target },
    });
    if (out.filter(x => x.group === "tickers").length >= 8) break;
  }

  // Bloc 2 : Données & métriques de l'action active
  if (data || dossier) {
    const stockHits = searchStockDataLocally(trimmed, data, dossier, 6);
    for (const hit of stockHits) out.push(hit);
  }

  // Bloc 3 : Écrans & Outils
  for (const scr of FINANCE_SCREENS_INDEX) {
    const hay = normalizeSearchText(`${scr.title} ${scr.subtitle} ${scr.keywords}`);
    if (!tokens.every(t => hay.includes(t))) continue;
    out.push({
      id: scr.id,
      group: "screens",
      title: scr.title,
      subtitle: scr.subtitle,
      badge: scr.badge,
      action: scr.action,
    });
    if (out.filter(x => x.group === "screens").length >= 5) break;
  }

  // Bloc 4 : Cours & Glossaire
  for (const g of FINANCE_GUIDES_INDEX) {
    const hay = normalizeSearchText(`${g.title} ${g.subtitle} ${g.keywords}`);
    if (!tokens.every(t => hay.includes(t))) continue;
    out.push({
      id: g.id,
      group: "glossary",
      title: g.title,
      subtitle: g.subtitle,
      badge: g.badge,
      action: g.action,
    });
    if (out.filter(x => x.group === "glossary").length >= 3) break;
  }

  if (q.length >= 2 && glossaryItems.length > 0) {
    let glossCount = 0;
    for (const item of glossaryItems) {
      const hay = normalizeSearchText(`${item.id} ${item.title} ${item.category} ${item.summary}`);
      if (!tokens.every(t => hay.includes(t))) continue;
      out.push({
        id: `gl-${item.id}`,
        group: "glossary",
        title: item.title,
        subtitle: item.summary.slice(0, 90),
        badge: "Glossaire",
        action: { kind: "help_guide", guide: "glossary", glossaryQuery: item.title },
      });
      glossCount += 1;
      if (glossCount >= 4) break;
    }
  }

  return out;
}
