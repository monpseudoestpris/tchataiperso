/**
 * Enrichissement didactique du glossaire Finance : Backtest PIT, Optimiseur Quant,
 * Portefeuille (GBX/GBP, PRU, enveloppes), Cockpit Pro, Thématiques (REITs/13F),
 * Insiders (Form 4), Résultats (BMO/AMC) et barème crédits EODHD.
 */

import type { FinanceTermDefinition } from "./finance-glossary";

export const FINANCE_GLOSSARY_ENRICHMENT: Record<string, FinanceTermDefinition> = {
  // === BACKTEST PIT & QUANT ===
  pit_filing_date: {
    title: "Point-in-Time (PIT) & date de publication (filing_date)",
    category: "Backtest & Quant",
    summary:
      "Garantit qu'un backtest n'utilise un chiffre comptable (bénéfice, FCF, dette) qu'après sa publication réelle par l'entreprise, jamais à la date de clôture fiscale.",
    why: "Sans PIT, une simulation « connaît le futur » (look-ahead bias) et affiche des performances artificiellement gonflées impossibles à reproduire en réel.",
    how: "clAIr ancre chaque donnée sur sa date de dépôt officielle (`filing_date`) ou ajoute un délai de sécurité (+90j annuel / +45j trimestriel).",
    interpretation: "Un résultat PIT légèrement inférieur à un backtest naïf est normal : il est honnête et réaliste.",
    pitfalls: "Comparer un backtest PIT strict à un backtest marketing sans délai de publication induit en erreur.",
  },
  next_open_execution: {
    title: "Exécution à l'ouverture suivante (next_open)",
    category: "Backtest & Quant",
    summary:
      "Un signal détecté à la clôture du jour t est exécuté au cours d'ouverture du jour de bourse t+1.",
    why: "Vous ne pouvez pas acheter au prix exact de clôture après avoir attendu cette clôture pour calculer l'indicateur.",
    interpretation: "Prend en compte les gaps nocturnes entre clôture et ouverture suivante.",
    pitfalls: "Désactiver next_open peut créer un biais optimiste sur les titres très volatils ou autour des résultats.",
  },
  keep_top_k: {
    title: "Sélection Top K & Rebalancement",
    category: "Backtest & Quant",
    summary:
      "Nombre maximal d'actions conservées simultanément en portefeuille à chaque date de rebalancement, classées selon votre critère de tri.",
    why: "Évite la dilution excessive (trop de lignes) tout en maîtrisant le risque spécifique d'une seule entreprise.",
    interpretation: "Top 10 à 20 = portefeuille concentré ; Top 30+ = diversification proche d'un indice.",
    pitfalls: "Un Top 3 ou Top 5 sur un backtest est très sensible à la chance sur 1 ou 2 titres gagnants.",
  },
  market_regime_filter: {
    title: "Filtre de régime de marché",
    category: "Backtest & Quant",
    summary:
      "Règle macro (ex. indice au-dessus de sa moyenne mobile 200 jours) qui met les nouveaux achats en pause ou passe en cash lors des marchés baissiers.",
    why: "Réduit fortement le drawdown maximal lors des krachs systémiques (2008, 2020, 2022).",
    pitfalls: "Peut générer des faux signaux (whipsaws) dans un marché sans tendance latéral.",
  },
  slippage_fees: {
    title: "Frais de courtage & Slippage (glissement)",
    category: "Backtest & Quant",
    summary:
      "Coût réel de chaque ordre : commission du courtier + écart bid/ask entre le prix théorique et le prix réellement exécuté.",
    interpretation: "En PEA/CTO Europe, compter 0,10 % à 0,25 % par aller (davantage sur small caps peu liquides).",
    pitfalls: "Une stratégie à forte rotation (trading quotidien) peut paraître gagnante à 0 % de frais mais perdante avec 0,15 %.",
  },
  sweep_2d_overfitting: {
    title: "Grille 2D (Sweep) & risque de surapprentissage (Overfitting)",
    category: "Backtest & Quant",
    summary:
      "Teste automatiquement des dizaines de couples de paramètres (ex. SMA courte × SMA longue) et affiche une carte de chaleur des performances.",
    why: "Permet de vérifier si une stratégie est robuste dans toute une zone de paramètres.",
    how: "Cherchez un large plateau vert stable autour de vos paramètres, JAMAIS une case isolée très brillante entourée de rouge.",
    pitfalls: "Choisir le « meilleur couple » isolé revient à mémoriser le bruit du passé : il échoue presque toujours dans le futur.",
  },
  sharpe_ratio: {
    title: "Ratio de Sharpe",
    category: "Backtest & Risque",
    summary: "Mesure le rendement excédentaire obtenu par unité de volatilité totale subie.",
    formula: "(Rendement annualisé − Taux sans risque) / Volatilité annualisée",
    interpretation: "< 0,5 faible · 0,5–1,0 correct · 1,0–1,5 bon · > 1,5 très solide (vérifier l'absence de biais si > 2,5).",
    pitfalls: "Pénalise aussi bien la volatilité à la hausse qu'à la baisse (d'où l'intérêt du Sortino en complément).",
  },
  sortino_ratio: {
    title: "Ratio de Sortino",
    category: "Backtest & Risque",
    summary: "Variante du Sharpe qui ne pénalise que la volatilité baissière (les jours négatifs).",
    interpretation: "Plus pertinent pour les stratégies asymétriques (tendance/croissance). > 1,5 est très bon.",
  },
  calmar_ratio: {
    title: "Ratio de Calmar",
    category: "Backtest & Risque",
    summary: "Rapport entre le rendement annuel composé (CAGR) et la pire perte historique (Max Drawdown).",
    formula: "CAGR / |Max Drawdown|",
    interpretation: "> 0,5 correct · > 1,0 très bon (le rendement annuel couvre plus que la pire chute historique).",
  },
  max_drawdown: {
    title: "Drawdown Maximal (MaxDD)",
    category: "Backtest & Risque",
    summary: "Plus forte baisse enregistrée entre un sommet du portefeuille et son creux suivant avant un nouveau record.",
    why: "Indique la douleur psychologique maximale qu'il aurait fallu supporter sans vendre au pire moment.",
    interpretation: "Une baisse de −50 % exige +100 % de hausse pour simplement revenir à l'équilibre.",
  },
  profit_factor: {
    title: "Profit Factor (Facteur de profit)",
    category: "Backtest & Risque",
    summary: "Somme de tous les gains divisée par la somme absolue de toutes les pertes.",
    formula: "Σ Gains / |Σ Pertes|",
    interpretation: "< 1,0 stratégie perdante · 1,3–1,8 sain · > 2,0 excellent (attention si peu de trades).",
  },

  // === OPTIMISEUR QUANT & PORTEFEUILLE ===
  markowitz_mvo: {
    title: "Markowitz (Max Sharpe / Frontière efficiente)",
    category: "Optimiseur Quant",
    summary: "Alloue les poids pour maximiser le ratio rendement/risque historique selon la théorie moderne du portefeuille.",
    why: "Utile comme repère théorique de diversification.",
    pitfalls: "Très sensible aux rendements passés : tend à concentrer sur les gagnants récents. Préférez HRP ou Risk Parity pour plus de stabilité.",
  },
  black_litterman: {
    title: "Black-Litterman (Équilibre + Vues personnelles)",
    category: "Optimiseur Quant",
    summary: "Part de l'équilibre du marché et intègre vos propres convictions chiffrées (ex. « LVMH surperformera Total de +3 % ») pondérées par votre niveau de confiance.",
    why: "Corrige l'instabilité extrême de Markowitz tout en permettant d'exprimer des vues fondamentales.",
  },
  hrp_clustering: {
    title: "HRP — Hierarchical Risk Parity (López de Prado)",
    category: "Optimiseur Quant",
    summary: "Regroupe les titres corrélés en arbre hiérarchique (clustering Single ou Ward) puis répartit le risque branche par branche sans inverser la matrice de covariance.",
    why: "Méthode institutionnelle parmi les plus robustes hors échantillon : ne sur-réagit pas au bruit des corrélations.",
    interpretation: "À privilégier pour un portefeuille diversifié de 8+ lignes.",
  },
  kelly_criterion: {
    title: "Critère de Kelly (Quarter / Half / Full)",
    category: "Optimiseur Quant",
    summary: "Dimensionne les positions pour maximiser le taux de croissance géométrique long terme du capital.",
    pitfalls: "Le Full Kelly engendre des drawdowns violents (> 50 %). En pratique, utilisez toujours Quarter Kelly (0,25×) ou Half Kelly (0,5×).",
  },
  gmv_min_var: {
    title: "GMV — Variance Minimale Globale",
    category: "Optimiseur Quant",
    summary: "Cherche la combinaison d'actions produisant la volatilité totale la plus basse possible, sans utiliser les rendements passés.",
    interpretation: "Profil défensif : privilégie les valeurs peu volatiles et peu corrélées entre elles.",
  },
  erc_risk_parity: {
    title: "Risk Parity (ERC — Contribution Égale au Risque)",
    category: "Optimiseur Quant",
    summary: "Pondère chaque ligne pour que toutes contribuent à parts égales au risque total du portefeuille.",
    why: "Évite qu'une seule action très volatile (ex. tech) ne représente 60 % du risque alors qu'elle ne pèse que 15 % du capital.",
  },
  ledoit_wolf_shrinkage: {
    title: "Shrinkage de Ledoit-Wolf",
    category: "Optimiseur Quant",
    summary: "Régularisation mathématique de la matrice de covariance qui réduit les erreurs d'estimation lorsque l'historique est court par rapport au nombre d'actions.",
    why: "Rend les allocations Markowitz/GMV/ERC beaucoup moins erratiques.",
  },
  gbx_gbp_pence: {
    title: "Vigilance devise GBX (pence) vs GBP (livres sterling)",
    category: "Portefeuille & Devises",
    summary:
      "La Bourse de Londres (.LSE) cote la plupart des actions en pence (GBX / GBp = 1/100ᵉ de livre sterling GBP). Ex. : 2 500 GBX = 25,00 £.",
    why: "Saisir un PRU en livres (25) sur une action cotée en pence (2500) fausse la plus-value d'un facteur 100 !",
    how: "Vérifiez toujours si le cours affiché est en GBX ou en GBP avant de valider un PRU ou un prix manuel.",
  },
  pru_avg_cost: {
    title: "PRU — Prix de Revient Unitaire",
    category: "Portefeuille",
    summary: "Coût moyen d'achat par action (frais de courtage inclus) servant de base au calcul de votre plus-value latente.",
    formula: "Total investi (frais inclus) / Nombre total d'actions détenues",
  },
  envelope_pea_cto_av: {
    title: "Enveloppes fiscales (PEA, CTO, Assurance-Vie, PER)",
    category: "Portefeuille",
    summary: "Cadre fiscal de détention : PEA (actions européennes, fiscalité allégée après 5 ans), CTO (tous marchés mondiaux), Assurance-Vie / PER (épargne longue).",
  },
  col_amount_eur: {
    title: "Montant alloué (€)",
    category: "Portefeuille",
    summary: "Somme en euros proposée ou investie sur cette ligne selon le poids cible et le capital disponible.",
  },
  col_price_verdict: {
    title: "Verdict Prix / Valorisation",
    category: "Valorisation & Score",
    summary: "Synthèse visuelle comparant le cours actuel à la valeur intrinsèque calculée (Décote, Juste prix ou Prime).",
  },

  // === SCREENER, COCKPIT & PIÈGES ===
  value_trap: {
    title: "Piège de valeur (Value Trap)",
    category: "Valorisation & Score",
    summary:
      "Action qui paraît très bon marché (PER faible, forte décote > 40 %) mais dont les bénéfices et cash-flows sont en déclin structurel.",
    why: "Une entreprise en déclin continue de baisser même à 5× les bénéfices passés.",
    how: "Vérifiez toujours : FCF positif sur 5 ans, Piotroski ≥ 6, Beneish ≤ −1,78, dette maîtrisée et tendance de chiffre d'affaires non décroissante.",
  },
  cockpit_whiteboard: {
    title: "Tableau libre (Whiteboard)",
    category: "Cockpit Pro",
    summary: "Liste de travail temporaire stockée dans votre navigateur (≤ 30 titres) pour comparer rapidement des idées sans modifier vos Watchlists.",
    how: "Incluse dans l'export `.zip` complet de l'onglet Données & Sécurité > Sauvegardes.",
  },
  us_advice: {
    title: "Verdict Uncle Stock",
    category: "Valorisation & Score",
    summary: "Synthèse combinant qualité fondamentale, santé financière et valorisation intrinsèque.",
  },
  us_categories: {
    title: "Catégories / Familles",
    category: "Screener",
    summary: "Classification sectorielle ou thématique associée au titre.",
  },
  analyst_upside_pct: {
    title: "Potentiel consensus analystes (%)",
    category: "Consensus",
    summary: "Écart en % entre l'objectif moyen des analystes sell-side et le cours actuel.",
    pitfalls: "Les analystes sell-side ont un biais historiquement optimiste et révisent souvent leurs objectifs avec retard.",
  },
  dist_52w_high_pct: {
    title: "Distance au plus haut 52 semaines (%)",
    category: "Technique",
    summary: "Écart en % entre le cours actuel et le plus haut des 12 derniers mois (0 % = sur son record annuel).",
  },
  dist_52w_low_pct: {
    title: "Distance au plus bas 52 semaines (%)",
    category: "Technique",
    summary: "Rebond en % au-dessus du plus bas des 12 derniers mois.",
  },

  // === THÉMATIQUES, RÉSULTATS, INSIDERS & SYNCHRO ===
  sec_13f_lag: {
    title: "Déclarations SEC 13F (délai de 45 jours)",
    category: "Thématiques",
    summary: "Positions actions US (> 100 M$) publiées chaque trimestre par les grands gérants (Buffett, Ackman, Klarman…).",
    pitfalls: "Les 13F ont jusqu'à 45 jours de retard après la fin du trimestre et n'incluent ni les positions courtes (shorts) ni les actions non-US.",
  },
  reit_ffo: {
    title: "FFO / P/FFO (Foncières REITs)",
    category: "Thématiques",
    summary: "Funds From Operations : bénéfice net réajusté des amortissements immobiliers. C'est le vrai équivalent du PER pour les foncières.",
    why: "Le PER classique est trompeur sur les REITs car les amortissements comptables réduisent artificiellement le bénéfice net.",
  },
  reit_ltv: {
    title: "LTV — Loan-to-Value (Dette / Patrimoine)",
    category: "Thématiques",
    summary: "Part de la valeur du patrimoine immobilier financée par la dette.",
    interpretation: "< 40 % prudent · 40–50 % modéré · > 55 % risqué en période de taux élevés.",
  },
  reit_icr: {
    title: "ICR — Couverture des intérêts",
    category: "Thématiques",
    summary: "Nombre de fois où le résultat opérationnel (EBITDA/NOI) couvre la charge annuelle d'intérêts.",
    interpretation: "> 3,0× confortable · < 2,0× tension financière potentielle.",
  },
  earnings_bmo_amc: {
    title: "BMO / AMC & Surprise BPA (%)",
    category: "Résultats",
    summary: "BMO = Avant ouverture (Before Market Open), AMC = Après clôture (After Market Close). La Surprise BPA compare le bénéfice publié au consensus.",
    pitfalls: "Une action peut baisser malgré un BPA supérieur aux attentes si les prévisions futures (guidance) déçoivent.",
  },
  insider_form4_codes: {
    title: "Codes SEC Form 4 & Hiérarchie des signaux Insiders",
    category: "Insiders",
    summary: "P = Achat sur le marché libre (signal le plus fort), S = Vente, M = Exercice d'options, A = Attribution d'actions.",
    how: "Un achat groupé (Cluster Buy) par le CEO/CFO avec leur propre argent est un signal nettement plus fiable qu'une vente (souvent liée à la fiscalité ou à un plan automatique 10b5-1).",
  },
  eodhd_credits_scale: {
    title: "Barème des crédits API EODHD",
    category: "Données & Synchro",
    summary: "Chaque requête réseau consomme un nombre fixe de crédits sur votre quota journalier EODHD.",
    how: "Cours EOD / Dividende / Calendrier = 1 crédit · News = 5 · Fondamentaux complets / Insiders = 10 · Bulk 1 bourse entière = 100 · /api/user (solde) = 0.",
    interpretation: "Les consultations locales, le Screener, le Cockpit Pro, le Backtest et le Mode Hors-Ligne consomment 0 crédit.",
  },
};
