/** Catalogue canonique des colonnes/indicateurs personnalisables pour la Liste de suivi (Watchlist). */

import type { WatchlistItem } from "./api";

export type WatchlistColumnCategory =
  | "performance"
  | "valuation"
  | "quality"
  | "scores"
  | "technical"
  | "info";

export type WatchlistColumnFormat =
  | "price"
  | "signed_pct"
  | "pct"
  | "ratio"
  | "mcap"
  | "score9"
  | "index"
  | "signal_dir"
  | "signal_cross"
  | "signal_sma"
  | "signal_div"
  | "div_count"
  | "sparkline"
  | "text";

export type WatchlistColumnDef = {
  key: string;
  label: string;
  shortLabel: string;
  category: WatchlistColumnCategory;
  format: WatchlistColumnFormat;
  description: string;
  supportsTimeframe?: boolean;
  termKey?: string;
  sortable?: boolean;
  align?: "left" | "right" | "center";
};

export type WatchlistColumnPreset = {
  id: string;
  label: string;
  description: string;
  columns: string[];
};

export const WATCHLIST_COLUMNS_STORAGE_KEY = "clair_finance_watchlist_columns_v1";

export const WATCHLIST_CATEGORY_LABELS: Record<WatchlistColumnCategory, string> = {
  performance: "Cours & Performances",
  valuation: "Valorisation",
  quality: "Qualité, Rentabilité & Bilan",
  scores: "Scores & Intrinsèque",
  technical: "Technique & IsoPressure",
  info: "Informations",
};

export const WATCHLIST_CATEGORY_ORDER: readonly WatchlistColumnCategory[] = [
  "performance",
  "valuation",
  "quality",
  "scores",
  "technical",
  "info",
];

export const WATCHLIST_COLUMN_CATALOG: readonly WatchlistColumnDef[] = [
  // Cours & Performances
  {
    key: "price",
    label: "Cours",
    shortLabel: "Cours",
    category: "performance",
    format: "price",
    description: "Dernier cours connu (temps réel ou clôture EOD)",
    sortable: true,
    align: "right",
  },
  {
    key: "change_1d_pct",
    label: "Variation 1 Jour (%)",
    shortLabel: "Jour",
    category: "performance",
    format: "signed_pct",
    description: "Variation journalière (%)",
    termKey: "var_day",
    sortable: true,
    align: "right",
  },
  {
    key: "change_1w_pct",
    label: "Variation 1 Semaine (%)",
    shortLabel: "Semaine",
    category: "performance",
    format: "signed_pct",
    description: "Variation sur 1 semaine (%)",
    termKey: "perf_horizon",
    sortable: true,
    align: "right",
  },
  {
    key: "change_1m_pct",
    label: "Variation 1 Mois (%)",
    shortLabel: "Mois",
    category: "performance",
    format: "signed_pct",
    description: "Variation sur 1 mois (%)",
    termKey: "perf_horizon",
    sortable: true,
    align: "right",
  },
  {
    key: "change_3m_pct",
    label: "Variation 3 Mois (%)",
    shortLabel: "3 Mois",
    category: "performance",
    format: "signed_pct",
    description: "Variation sur 3 mois (%)",
    termKey: "perf_horizon",
    sortable: true,
    align: "right",
  },
  {
    key: "change_ytd_pct",
    label: "Variation YTD (%)",
    shortLabel: "YTD",
    category: "performance",
    format: "signed_pct",
    description: "Variation depuis le 1er janvier (%)",
    termKey: "perf_horizon",
    sortable: true,
    align: "right",
  },
  {
    key: "next_earnings",
    label: "Prochains résultats",
    shortLabel: "Résultats",
    category: "performance",
    format: "text",
    description: "Date de la prochaine publication de résultats (EODHD)",
    termKey: "next_earnings",
    sortable: true,
    align: "right",
  },
  {
    key: "change_1y_pct",
    label: "Variation 1 An (%)",
    shortLabel: "Année",
    category: "performance",
    format: "signed_pct",
    description: "Variation sur 1 an (%)",
    termKey: "perf_horizon",
    sortable: true,
    align: "right",
  },
  {
    key: "dist_52w_high_pct",
    label: "Écart Plus-Haut 52S (%)",
    shortLabel: "vs +Haut 52S",
    category: "performance",
    format: "signed_pct",
    description: "Distance en % par rapport au plus haut 52 semaines",
    sortable: true,
    align: "right",
  },
  {
    key: "dist_52w_low_pct",
    label: "Écart Plus-Bas 52S (%)",
    shortLabel: "vs +Bas 52S",
    category: "performance",
    format: "signed_pct",
    description: "Distance en % par rapport au plus bas 52 semaines",
    sortable: true,
    align: "right",
  },
  {
    key: "sparkline",
    label: "Tendance (Sparkline)",
    shortLabel: "Tendance",
    category: "performance",
    format: "sparkline",
    description: "Mini-courbe d'évolution récente du cours",
    sortable: false,
    align: "center",
  },

  // Valorisation
  {
    key: "market_cap",
    label: "Capitalisation boursière",
    shortLabel: "Cap.",
    category: "valuation",
    format: "mcap",
    description: "Capitalisation boursière totale",
    sortable: true,
    align: "right",
  },
  {
    key: "pe_ttm",
    label: "PER (TTM)",
    shortLabel: "PER",
    category: "valuation",
    format: "ratio",
    description: "Ratio Cours / Bénéfice glissant 12 mois",
    sortable: true,
    align: "right",
  },
  {
    key: "pe_forward",
    label: "PER Forward",
    shortLabel: "PER Fwd",
    category: "valuation",
    format: "ratio",
    description: "PER estimé sur les bénéfices futurs",
    sortable: true,
    align: "right",
  },
  {
    key: "peg_ratio",
    label: "Ratio PEG",
    shortLabel: "PEG",
    category: "valuation",
    format: "ratio",
    description: "PER rapporté à la croissance attendue",
    sortable: true,
    align: "right",
  },
  {
    key: "ev_ebitda",
    label: "VE / EBITDA",
    shortLabel: "VE/EBITDA",
    category: "valuation",
    format: "ratio",
    description: "Valeur d'entreprise sur EBITDA",
    sortable: true,
    align: "right",
  },
  {
    key: "pb_ratio",
    label: "Price / Book (P/B)",
    shortLabel: "P/B",
    category: "valuation",
    format: "ratio",
    description: "Cours rapporté aux capitaux propres",
    sortable: true,
    align: "right",
  },
  {
    key: "fcf_yield_pct",
    label: "FCF Yield (%)",
    shortLabel: "FCF Yield",
    category: "valuation",
    format: "pct",
    description: "Free Cash-Flow / Capitalisation boursière (%)",
    sortable: true,
    align: "right",
  },
  {
    key: "dividend_yield_pct",
    label: "Rendement dividende (%)",
    shortLabel: "Div. %",
    category: "valuation",
    format: "pct",
    description: "Rendement annuel du dividende (%)",
    sortable: true,
    align: "right",
  },
  {
    key: "analyst_upside_pct",
    label: "Potentiel analystes (%)",
    shortLabel: "Obj. Anal.",
    category: "valuation",
    format: "signed_pct",
    description: "Écart entre l'objectif moyen analystes et le cours",
    sortable: true,
    align: "right",
  },

  // Qualité, Rentabilité & Bilan
  {
    key: "roic_pct",
    label: "ROIC (%)",
    shortLabel: "ROIC",
    category: "quality",
    format: "pct",
    description: "Rentabilité du capital investi (%)",
    sortable: true,
    align: "right",
  },
  {
    key: "roe_pct",
    label: "ROE (%)",
    shortLabel: "ROE",
    category: "quality",
    format: "pct",
    description: "Rentabilité des capitaux propres (%)",
    sortable: true,
    align: "right",
  },
  {
    key: "op_margin_pct",
    label: "Marge opérationnelle (%)",
    shortLabel: "Marge Op.",
    category: "quality",
    format: "pct",
    description: "Résultat opérationnel / Chiffre d'affaires (%)",
    sortable: true,
    align: "right",
  },
  {
    key: "net_margin_pct",
    label: "Marge nette (%)",
    shortLabel: "Marge Nette",
    category: "quality",
    format: "pct",
    description: "Résultat net / Chiffre d'affaires (%)",
    sortable: true,
    align: "right",
  },
  {
    key: "net_debt_ebitda",
    label: "Dette nette / EBITDA",
    shortLabel: "Dette/EBITDA",
    category: "quality",
    format: "ratio",
    description: "Levier financier (plus bas = bilan plus sain)",
    sortable: true,
    align: "right",
  },
  {
    key: "debt_to_equity_pct",
    label: "Dette / Fonds propres (%)",
    shortLabel: "Dette/FP",
    category: "quality",
    format: "pct",
    description: "Ratio d'endettement sur capitaux propres (%)",
    sortable: true,
    align: "right",
  },
  {
    key: "current_ratio",
    label: "Liquidité générale",
    shortLabel: "Liquidité",
    category: "quality",
    format: "ratio",
    description: "Actif courant / Passif courant",
    sortable: true,
    align: "right",
  },
  {
    key: "rev_cagr_3y_pct",
    label: "Croissance CA 3A (%/an)",
    shortLabel: "CA 3A",
    category: "quality",
    format: "signed_pct",
    description: "CAGR annuel du chiffre d'affaires sur 3 exercices",
    sortable: true,
    align: "right",
  },
  {
    key: "eps_cagr_3y_pct",
    label: "Croissance BPA 3A (%/an)",
    shortLabel: "BPA 3A",
    category: "quality",
    format: "signed_pct",
    description: "CAGR annuel du bénéfice par action sur 3 exercices",
    sortable: true,
    align: "right",
  },
  {
    key: "beta",
    label: "Bêta",
    shortLabel: "Bêta",
    category: "quality",
    format: "ratio",
    description: "Sensibilité historique au marché",
    sortable: true,
    align: "right",
  },

  // Scores & Intrinsèque
  {
    key: "ih_score",
    label: "IH Score (/9)",
    shortLabel: "IH /9",
    category: "scores",
    format: "score9",
    description: "Score qualité fondamental IH sur 9",
    sortable: true,
    align: "right",
  },
  {
    key: "piotroski_f",
    label: "Piotroski F-Score (/9)",
    shortLabel: "Piotroski",
    category: "scores",
    format: "score9",
    description: "Score de solidité financière Piotroski sur 9",
    sortable: true,
    align: "right",
  },
  {
    key: "altman_z",
    label: "Altman Z-Score",
    shortLabel: "Altman Z",
    category: "scores",
    format: "ratio",
    description: "Indicateur de solvabilité (> 3 = zone sûre)",
    sortable: true,
    align: "right",
  },
  {
    key: "mos_intrinsic_pct",
    label: "Marge de Sécurité (%)",
    shortLabel: "Marge Séc.",
    category: "scores",
    format: "signed_pct",
    description: "Décote / surcote vs valeur intrinsèque pondérée (%)",
    sortable: true,
    align: "right",
  },

  // Technique & IsoPressure (multi-unités)
  {
    key: "rsi_14",
    label: "RSI (14)",
    shortLabel: "RSI 14",
    category: "technical",
    format: "index",
    description: "Relative Strength Index (< 30 survente, > 70 surachat)",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "dist_sma50_pct",
    label: "Écart SMA 50 (%)",
    shortLabel: "vs SMA50",
    category: "technical",
    format: "signed_pct",
    description: "Position du cours par rapport à la SMA 50 (%)",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "dist_sma200_pct",
    label: "Écart SMA 200 (%)",
    shortLabel: "vs SMA200",
    category: "technical",
    format: "signed_pct",
    description: "Position du cours par rapport à la SMA 200 (%)",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "sma20",
    label: "SMA 20",
    shortLabel: "SMA 20",
    category: "technical",
    format: "price",
    description: "Moyenne mobile simple 20 périodes",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "sma50",
    label: "SMA 50",
    shortLabel: "SMA 50",
    category: "technical",
    format: "price",
    description: "Moyenne mobile simple 50 périodes",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "sma200",
    label: "SMA 200",
    shortLabel: "SMA 200",
    category: "technical",
    format: "price",
    description: "Moyenne mobile simple 200 périodes",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "ema20",
    label: "EMA 20",
    shortLabel: "EMA 20",
    category: "technical",
    format: "price",
    description: "Moyenne mobile exponentielle 20 périodes",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "ema50",
    label: "EMA 50",
    shortLabel: "EMA 50",
    category: "technical",
    format: "price",
    description: "Moyenne mobile exponentielle 50 périodes",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "macd_hist",
    label: "MACD Histogramme",
    shortLabel: "MACD Hist",
    category: "technical",
    format: "ratio",
    description: "Écart MACD − Signal (> 0 momentum haussier)",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "macd_cross",
    label: "Croisement MACD",
    shortLabel: "MACD Cross",
    category: "technical",
    format: "signal_cross",
    description: "Signal de croisement MACD/Signal sur les 3 dernières barres",
    supportsTimeframe: true,
    sortable: true,
    align: "center",
  },
  {
    key: "sma_golden_cross",
    label: "Tendance SMA 50/200",
    shortLabel: "SMA 50/200",
    category: "technical",
    format: "signal_sma",
    description: "Position et croisement récent SMA 50 vs SMA 200",
    supportsTimeframe: true,
    sortable: true,
    align: "center",
  },
  {
    key: "supertrend_dir",
    label: "Supertrend (10, 3)",
    shortLabel: "Supertrend",
    category: "technical",
    format: "signal_dir",
    description: "Direction courante du Supertrend",
    supportsTimeframe: true,
    sortable: true,
    align: "center",
  },
  {
    key: "adx_14",
    label: "ADX (14)",
    shortLabel: "ADX 14",
    category: "technical",
    format: "index",
    description: "Force de la tendance (> 25 tendance marquée)",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "stoch_k",
    label: "Stochastique %K",
    shortLabel: "Stoch %K",
    category: "technical",
    format: "index",
    description: "Oscillateur stochastique 14 périodes (0–100)",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "boll_pct_b",
    label: "Bollinger %B (%)",
    shortLabel: "Boll %B",
    category: "technical",
    format: "pct",
    description: "Position dans les bandes (0% = bande basse, 100% = haute)",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "boll_width_pct",
    label: "Largeur Bollinger (%)",
    shortLabel: "Boll Larg.",
    category: "technical",
    format: "pct",
    description: "Écart relatif des bandes (squeeze si faible)",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "atr_pct",
    label: "Volatilité ATR (%)",
    shortLabel: "ATR %",
    category: "technical",
    format: "pct",
    description: "ATR(14) rapporté au cours (%)",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "roc_12",
    label: "ROC 12 (%)",
    shortLabel: "ROC 12",
    category: "technical",
    format: "signed_pct",
    description: "Momentum Rate of Change sur 12 périodes",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "rel_volume_20d",
    label: "Volume relatif (×20)",
    shortLabel: "Vol. Rel.",
    category: "technical",
    format: "ratio",
    description: "Dernier volume / moyenne des 20 dernières barres",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "isopressure_20_50_dir",
    label: "IsoPressure 20 vs 50",
    shortLabel: "IsoP 20/50",
    category: "technical",
    format: "signal_dir",
    description: "Position relative d'IsoPressure 20 par rapport à IsoPressure 50",
    supportsTimeframe: true,
    sortable: true,
    align: "center",
  },
  {
    key: "isopressure_20_50_diff",
    label: "IsoPressure (20 − 50)",
    shortLabel: "IsoP Δ20-50",
    category: "technical",
    format: "index",
    description: "Écart IsoPressure 20 moins IsoPressure 50 (> 0 haussier)",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "isopressure_20_50_cross",
    label: "Croisement IsoPressure 20/50",
    shortLabel: "IsoP X20/50",
    category: "technical",
    format: "signal_cross",
    description: "Croisement récent entre IsoPressure 20 et IsoPressure 50",
    supportsTimeframe: true,
    sortable: true,
    align: "center",
  },
  {
    key: "isopressure_5_20_cross",
    label: "Croisement IsoPressure 5/20",
    shortLabel: "IsoP X5/20",
    category: "technical",
    format: "signal_cross",
    description: "Croisement récent entre IsoPressure 5 et IsoPressure 20",
    supportsTimeframe: true,
    sortable: true,
    align: "center",
  },
  {
    key: "isopressure_raw",
    label: "IsoPressure Brute",
    shortLabel: "IsoP Brut",
    category: "technical",
    format: "index",
    description: "Pression IsoPressure brute avant lissage",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "isopressure_p5",
    label: "IsoPressure 5",
    shortLabel: "IsoP 5",
    category: "technical",
    format: "index",
    description: "Courbe IsoPressure lissée 5 périodes",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "isopressure_p20",
    label: "IsoPressure 20",
    shortLabel: "IsoP 20",
    category: "technical",
    format: "index",
    description: "Courbe IsoPressure lissée 20 périodes",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "isopressure_p50",
    label: "IsoPressure 50",
    shortLabel: "IsoP 50",
    category: "technical",
    format: "index",
    description: "Courbe IsoPressure lissée 50 périodes",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "isopressure_p100",
    label: "IsoPressure 100",
    shortLabel: "IsoP 100",
    category: "technical",
    format: "index",
    description: "Courbe IsoPressure lissée 100 périodes",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "isopressure_p200",
    label: "IsoPressure 200",
    shortLabel: "IsoP 200",
    category: "technical",
    format: "index",
    description: "Courbe IsoPressure lissée 200 périodes",
    supportsTimeframe: true,
    sortable: true,
    align: "right",
  },
  {
    key: "mfi_14",
    label: "Money Flow Index (14)",
    shortLabel: "MFI 14",
    category: "technical",
    format: "index",
    description: "RSI pondéré par les volumes (< 20 survente flux, > 80 surachat flux)",
    supportsTimeframe: true,
    termKey: "mfi",
    sortable: true,
    align: "right",
  },
  {
    key: "div_bull_count",
    label: "Confluence Divergences Positives",
    shortLabel: "Confl. Div+",
    category: "technical",
    format: "div_count",
    description: "Nombre d'oscillateurs (0..7) en divergence positive régulière simultanée",
    supportsTimeframe: true,
    termKey: "div_bull_count",
    sortable: true,
    align: "center",
  },
  {
    key: "div_bear_count",
    label: "Confluence Divergences Négatives",
    shortLabel: "Confl. Div−",
    category: "technical",
    format: "div_count",
    description: "Nombre d'oscillateurs (0..7) en divergence négative régulière simultanée",
    supportsTimeframe: true,
    termKey: "div_bear_count",
    sortable: true,
    align: "center",
  },
  {
    key: "rsi_div",
    label: "Divergence RSI (14)",
    shortLabel: "Div. RSI",
    category: "technical",
    format: "signal_div",
    description: "Divergence confirmée récente entre le cours et le RSI 14",
    supportsTimeframe: true,
    termKey: "rsi_div",
    sortable: true,
    align: "center",
  },
  {
    key: "macd_div",
    label: "Divergence MACD",
    shortLabel: "Div. MACD",
    category: "technical",
    format: "signal_div",
    description: "Divergence confirmée récente entre le cours et l'histogramme MACD",
    supportsTimeframe: true,
    termKey: "macd_div",
    sortable: true,
    align: "center",
  },
  {
    key: "stoch_div",
    label: "Divergence Stochastique %K",
    shortLabel: "Div. Stoch",
    category: "technical",
    format: "signal_div",
    description: "Divergence confirmée récente entre le cours et le Stochastique %K",
    supportsTimeframe: true,
    termKey: "stoch_div",
    sortable: true,
    align: "center",
  },
  {
    key: "cci_div",
    label: "Divergence CCI (20)",
    shortLabel: "Div. CCI",
    category: "technical",
    format: "signal_div",
    description: "Divergence confirmée récente entre le cours et le CCI 20",
    supportsTimeframe: true,
    termKey: "cci_div",
    sortable: true,
    align: "center",
  },
  {
    key: "mfi_div",
    label: "Divergence Flux MFI (14)",
    shortLabel: "Div. MFI",
    category: "technical",
    format: "signal_div",
    description: "Divergence confirmée récente entre le cours et le Money Flow Index 14",
    supportsTimeframe: true,
    termKey: "mfi_div",
    sortable: true,
    align: "center",
  },
  {
    key: "obv_div",
    label: "Divergence Volumes OBV",
    shortLabel: "Div. OBV",
    category: "technical",
    format: "signal_div",
    description: "Divergence confirmée récente entre le cours et l'On-Balance Volume",
    supportsTimeframe: true,
    termKey: "obv_div",
    sortable: true,
    align: "center",
  },
  {
    key: "isopressure_div",
    label: "Divergence IsoPressure 20",
    shortLabel: "Div. IsoP20",
    category: "technical",
    format: "signal_div",
    description: "Divergence confirmée récente entre le cours et IsoPressure 20",
    supportsTimeframe: true,
    termKey: "isopressure_div",
    sortable: true,
    align: "center",
  },

  // Informations
  {
    key: "sector",
    label: "Secteur",
    shortLabel: "Secteur",
    category: "info",
    format: "text",
    description: "Secteur d'activité de l'entreprise",
    sortable: true,
    align: "left",
  },
];

export const WATCHLIST_COLUMN_BY_KEY: ReadonlyMap<string, WatchlistColumnDef> = new Map(
  WATCHLIST_COLUMN_CATALOG.map(col => [
    col.key,
    col.category === "technical" && !col.termKey ? { ...col, termKey: col.key } : col,
  ]),
);

export const DEFAULT_WATCHLIST_COLUMNS: readonly string[] = [
  "price",
  "change_1d_pct",
  "change_1w_pct",
  "change_1m_pct",
  "change_3m_pct",
  "change_1y_pct",
];

export const WATCHLIST_COLUMN_PRESETS: readonly WatchlistColumnPreset[] = [
  {
    id: "classic",
    label: "Classique",
    description: "Cours & performances 1J → 1A",
    columns: [...DEFAULT_WATCHLIST_COLUMNS],
  },
  {
    id: "valuation",
    label: "Valorisation",
    description: "Cap., PER, VE/EBITDA, FCF, Dividende & Marge de sécurité",
    columns: [
      "price",
      "change_1d_pct",
      "market_cap",
      "pe_ttm",
      "pe_forward",
      "ev_ebitda",
      "fcf_yield_pct",
      "dividend_yield_pct",
      "analyst_upside_pct",
      "mos_intrinsic_pct",
    ],
  },
  {
    id: "quality",
    label: "Qualité & Bilan",
    description: "Secteur, ROIC, ROE, Marges, Dette, Croissance & Scores",
    columns: [
      "price",
      "sector",
      "roic_pct",
      "roe_pct",
      "op_margin_pct",
      "net_margin_pct",
      "net_debt_ebitda",
      "rev_cagr_3y_pct",
      "ih_score",
      "piotroski_f",
    ],
  },
  {
    id: "technical",
    label: "Technique & IsoP",
    description: "Sparkline, RSI, SMA 50/200, MACD, Supertrend & IsoPressure",
    columns: [
      "price",
      "change_1d_pct",
      "sparkline",
      "rsi_14",
      "dist_sma50_pct",
      "dist_sma200_pct",
      "macd_hist",
      "supertrend_dir",
      "isopressure_20_50_dir",
      "isopressure_20_50_diff",
      "adx_14",
    ],
  },
  {
    id: "complete",
    label: "Complet",
    description: "Synthèse performances, valorisation, qualité & technique",
    columns: [
      "price",
      "change_1d_pct",
      "change_1m_pct",
      "change_1y_pct",
      "sparkline",
      "market_cap",
      "pe_ttm",
      "roic_pct",
      "dividend_yield_pct",
      "ih_score",
      "mos_intrinsic_pct",
      "rsi_14",
      "dist_sma200_pct",
      "isopressure_20_50_dir",
    ],
  },
];

export function sanitizeWatchlistColumns(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_WATCHLIST_COLUMNS];
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const key = entry.trim();
    if (!seen.has(key) && WATCHLIST_COLUMN_BY_KEY.has(key)) {
      seen.add(key);
      valid.push(key);
    }
  }
  return valid.length > 0 ? valid : [...DEFAULT_WATCHLIST_COLUMNS];
}

export function loadSavedWatchlistColumns(): string[] {
  if (typeof window === "undefined") return [...DEFAULT_WATCHLIST_COLUMNS];
  try {
    const raw = window.localStorage.getItem(WATCHLIST_COLUMNS_STORAGE_KEY);
    if (!raw) return [...DEFAULT_WATCHLIST_COLUMNS];
    return sanitizeWatchlistColumns(JSON.parse(raw));
  } catch {
    return [...DEFAULT_WATCHLIST_COLUMNS];
  }
}

export function saveWatchlistColumns(columns: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      WATCHLIST_COLUMNS_STORAGE_KEY,
      JSON.stringify(sanitizeWatchlistColumns(columns)),
    );
  } catch {
    /* ignore storage errors (CSP/private mode) */
  }
}

export function hasTechnicalColumns(columnKeys: readonly string[]): boolean {
  return columnKeys.some(key => Boolean(WATCHLIST_COLUMN_BY_KEY.get(key)?.supportsTimeframe));
}

export function getWatchlistCellRawValue(
  item: WatchlistItem,
  key: string,
): number | string | null {
  if (key === "sector") {
    return item.sector && item.sector.trim() ? item.sector.trim() : null;
  }
  if (key === "next_earnings") {
    return item.next_earnings?.report_date || null;
  }
  if (key === "price") {
    return item.price ?? item.indicators?.price ?? null;
  }
  if (key === "change_1d_pct") return item.change_1d_pct ?? item.indicators?.change_1d_pct ?? null;
  if (key === "change_1w_pct") return item.change_1w_pct ?? item.indicators?.change_1w_pct ?? null;
  if (key === "change_1m_pct") return item.change_1m_pct ?? item.indicators?.change_1m_pct ?? null;
  if (key === "change_3m_pct") return item.change_3m_pct ?? item.indicators?.change_3m_pct ?? null;
  if (key === "change_ytd_pct") return item.change_ytd_pct ?? item.indicators?.change_ytd_pct ?? null;
  if (key === "change_1y_pct") return item.change_1y_pct ?? item.indicators?.change_1y_pct ?? null;
  const val = item.indicators?.[key];
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

export type FormattedWatchlistCell = {
  text: string;
  tone: "up" | "down" | "flat" | "warn" | "neutral";
  pill?: boolean;
};

export function formatWatchlistCellValue(
  col: WatchlistColumnDef,
  raw: number | string | null,
): FormattedWatchlistCell {
  if (raw == null || raw === "") {
    return { text: "—", tone: "neutral" };
  }
  const { key: colId, format: colFormat } = col;
  if (colFormat === "text") {
    if (colId === "next_earnings") {
      const iso = String(raw).slice(0, 10);
      const parts = iso.split("-");
      const label = parts.length === 3 ? `${parts[2]}/${parts[1]}` : iso;
      const targetMs = Date.parse(`${iso}T00:00:00Z`);
      const now = new Date();
      const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
      const daysUntil = Number.isFinite(targetMs) ? Math.round((targetMs - todayMs) / 86400000) : null;
      const tone = daysUntil != null && daysUntil >= 0 && daysUntil <= 7 ? "warn" : "neutral";
      return {
        text: daysUntil === 0 ? `${label} (Auj.)` : daysUntil != null && daysUntil > 0 && daysUntil <= 14 ? `${label} (J-${daysUntil})` : label,
        tone,
        pill: tone === "warn",
      };
    }
    return { text: String(raw), tone: "neutral" };
  }
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) {
    return { text: "—", tone: "neutral" };
  }
  if (colId === "mfi_14") {
    return {
      text: num.toFixed(1),
      tone: num <= 20 ? "up" : num >= 80 ? "down" : "neutral",
    };
  }

  switch (col.format) {
    case "price":
      return { text: num.toFixed(2), tone: "neutral" };
    case "signed_pct": {
      const tone = num > 0 ? "up" : num < 0 ? "down" : "flat";
      return {
        text: `${num > 0 ? "+" : ""}${num.toFixed(2)}%`,
        tone,
        pill: true,
      };
    }
    case "pct": {
      const tone =
        col.key === "roic_pct" || col.key === "roe_pct" || col.key === "fcf_yield_pct"
          ? num >= 12
            ? "up"
            : num < 0
              ? "down"
              : "neutral"
          : "neutral";
      return { text: `${num.toFixed(1)}%`, tone };
    }
    case "mcap": {
      if (num >= 1e12) return { text: `${(num / 1e12).toFixed(2)} T`, tone: "neutral" };
      if (num >= 1e9) return { text: `${(num / 1e9).toFixed(1)} Md`, tone: "neutral" };
      if (num >= 1e6) return { text: `${(num / 1e6).toFixed(0)} M`, tone: "neutral" };
      return { text: num.toFixed(0), tone: "neutral" };
    }
    case "score9": {
      const tone = num >= 7 ? "up" : num <= 3 ? "down" : "warn";
      return { text: `${num.toFixed(0)}/9`, tone, pill: true };
    }
    case "index": {
      let tone: FormattedWatchlistCell["tone"] = "neutral";
      if (col.key === "rsi_14" || col.key === "stoch_k") {
        tone = num <= 30 ? "up" : num >= 70 ? "down" : "neutral";
      } else if (col.key === "isopressure_20_50_diff") {
        tone = num > 0 ? "up" : num < 0 ? "down" : "flat";
      }
      return { text: num.toFixed(1), tone };
    }
    case "ratio": {
      let tone: FormattedWatchlistCell["tone"] = "neutral";
      if (col.key === "macd_hist") {
        tone = num > 0 ? "up" : num < 0 ? "down" : "flat";
      } else if (col.key === "altman_z") {
        tone = num >= 3 ? "up" : num < 1.8 ? "down" : "warn";
      } else if (col.key === "net_debt_ebitda") {
        tone = num <= 1 ? "up" : num >= 3.5 ? "down" : "neutral";
      }
      return { text: num.toFixed(2), tone };
    }
    case "signal_dir": {
      if (num > 0) return { text: "Haussier", tone: "up", pill: true };
      if (num < 0) return { text: "Baissier", tone: "down", pill: true };
      return { text: "Neutre", tone: "flat", pill: true };
    }
    case "signal_cross": {
      if (num > 0) return { text: "Crois. +", tone: "up", pill: true };
      if (num < 0) return { text: "Crois. −", tone: "down", pill: true };
      return { text: "—", tone: "neutral" };
    }
    case "signal_sma": {
      if (num >= 2) return { text: "Golden X", tone: "up", pill: true };
      if (num === 1) return { text: "50 > 200", tone: "up", pill: true };
      if (num <= -2) return { text: "Death X", tone: "down", pill: true };
      if (num === -1) return { text: "50 < 200", tone: "down", pill: true };
      return { text: "—", tone: "neutral" };
    }
    case "signal_div": {
      const sig = Math.round(num);
      if (sig >= 2) return { text: "Div+ Rég.", tone: "up", pill: true };
      if (sig === 1) return { text: "Div+ Cach.", tone: "up", pill: false };
      if (sig === -1) return { text: "Div− Cach.", tone: "down", pill: false };
      if (sig <= -2) return { text: "Div− Rég.", tone: "down", pill: true };
      return { text: "—", tone: "neutral" };
    }
    case "div_count": {
      const cnt = Math.round(num);
      if (cnt <= 0) return { text: "—", tone: "neutral" };
      const isBull = colId === "div_bull_count";
      return {
        text: `${cnt} osc. ${isBull ? "↑" : "↓"}`,
        tone: isBull ? "up" : "down",
        pill: cnt >= 2,
      };
    }
    default:
      return { text: num.toFixed(2), tone: "neutral" };
  }
}

export function compareWatchlistItemsByColumn(
  a: WatchlistItem,
  b: WatchlistItem,
  key: string,
  dir: "asc" | "desc",
): number {
  if (key === "name") {
    const cmp = a.name.localeCompare(b.name, "fr");
    return dir === "asc" ? cmp : -cmp;
  }
  const va = getWatchlistCellRawValue(a, key);
  const vb = getWatchlistCellRawValue(b, key);
  if (va == null && vb == null) return 0;
  if (va == null) return 1;
  if (vb == null) return -1;
  if (typeof va === "string" || typeof vb === "string") {
    const cmp = String(va).localeCompare(String(vb), "fr");
    return dir === "asc" ? cmp : -cmp;
  }
  return dir === "asc" ? va - vb : vb - va;
}
