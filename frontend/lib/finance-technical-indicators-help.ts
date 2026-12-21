import type { FinanceTermDefinition } from "./finance-glossary";

/**
 * Référentiel pédagogique détaillé des indicateurs techniques (Module Sprout).
 *
 * Chaque entrée structure l'explication autour de 3 axes complémentaires :
 * - `why`            : Pourquoi utiliser cet indicateur ? (phénomène capturé & rôle)
 * - `how`            : Comment il fonctionne & est calculé ? (mécanique + paramètres)
 * - `formula`        : Formule mathématique synthétique
 * - `interpretation` : Comment l'interpréter concrètement sur le graphique / screener ?
 * - `pitfalls`       : Limites et pièges classiques à éviter
 */
export const TECHNICAL_INDICATORS_GLOSSARY: Record<string, FinanceTermDefinition> = {
  // =========================================================================
  // 1. SUPERPOSITIONS GRAPHIQUES : TENDANCE, PRIX, PHASES & PIVOTS
  // =========================================================================
  sma20: {
    title: "SMA 20 — Moyenne Mobile Simple (20 périodes)",
    summary:
      "Moyenne arithmétique des 20 dernières clôtures (~1 mois boursier en journalier), servant de guide de tendance court terme et de ligne centrale des Bandes de Bollinger.",
    why:
      "Filtrer le bruit quotidien pour visualiser immédiatement la dynamique court terme (~4 semaines de cotation) et identifier les replis tactiques ('pullbacks') dans un mouvement impulsif.",
    how:
      "Additionne les N dernières clôtures (20 par défaut) puis divise par N. Chaque séance a exactement le même poids : lorsqu'une nouvelle bougie entre dans la fenêtre, la bougie d'il y a 20 séances en sort.",
    formula: "SMA(20) = (1 / 20) × Σ Clôture(t − i) pour i = 0..19",
    interpretation:
      "Cours > SMA 20 ascendante : momentum court terme haussier (la SMA 20 agit souvent comme premier support dynamique). Cassure franche sous une SMA 20 qui s'aplatit : essoufflement de l'impulsion.",
    pitfalls:
      "En marché sans tendance (range latéral), le prix traverse sans cesse la SMA 20 et génère de nombreux faux signaux si elle est utilisée seule.",
  },

  sma50: {
    title: "SMA 50 — Moyenne Mobile Simple (50 périodes)",
    summary:
      "Moyenne des 50 dernières clôtures (~10 semaines / 1 trimestre boursier), repère institutionnel majeur de la tendance intermédiaire.",
    why:
      "C'est la ligne de défense privilégiée des fonds institutionnels en tendance haussière : ils renforcent fréquemment leurs positions lorsque le titre revient tester sa SMA 50 avec des volumes en baisse.",
    how:
      "Calcule la moyenne arithmétique équipondérée des 50 dernières clôtures ajustées (paramétrable via l'icône d'engrenage).",
    formula: "SMA(50) = (1 / 50) × Σ Clôture(t − i) pour i = 0..49",
    interpretation:
      "Cours > SMA 50 croissante : tendance intermédiaire saine. Rebond sur la SMA 50 (ou Pocket Pivot dessus) = zone d'entrée classique. Clôture sous la SMA 50 avec fort volume = alerte de correction intermédiaire.",
    pitfalls:
      "Indicateur à retardement (lag) : il confirme une tendance établie mais réagit tardivement aux retournements brutaux en V.",
  },

  sma150: {
    title: "SMA 150 — Moyenne Mobile Simple (150 périodes)",
    summary:
      "Moyenne des 150 dernières séances (~30 semaines boursières), pilier quotidien du Trend Template SEPA de Mark Minervini et équivalent journalier de la MM 30 semaines de Weinstein.",
    why:
      "Faire le pont entre le moyen terme (SMA 50) et le très long terme (SMA 200) afin de repérer la transition d'une phase de fondation (Phase 1) vers une avancée institutionnelle (Phase 2).",
    how:
      "Moyenne arithmétique glissante sur 150 séances de bourse (~7 mois calendaires).",
    formula: "SMA(150) = (1 / 150) × Σ Clôture(t − i) pour i = 0..149",
    interpretation:
      "Alignement idéal haussier : Cours > SMA 50 > SMA 150 > SMA 200. Tant que le cours et la SMA 50 évoluent au-dessus d'une SMA 150 montante, la structure de fond demeure constructive.",
    pitfalls:
      "Nécessite au moins 150 barres d'historique ; peu réactive sur les introductions en bourse récentes.",
  },

  sma200: {
    title: "SMA 200 — Moyenne Mobile Simple (200 périodes)",
    summary:
      "Moyenne des 200 dernières clôtures (~40 semaines / 10 mois de bourse), frontière universelle séparant un marché haussier de long terme d'un marché baissier.",
    why:
      "Définir le régime structurel d'un actif et éviter d'acheter contre un courant vendeur majeur (Paul Tudor Jones : « Rien de bon n'arrive sous la moyenne mobile 200 jours »).",
    how:
      "Moyenne arithmétique des 200 dernières clôtures. Sa pente sur 20 séances indique si le consensus annuel s'apprécie ou se dégrade.",
    formula: "SMA(200) = (1 / 200) × Σ Clôture(t − i) pour i = 0..199",
    interpretation:
      "Cours > SMA 200 en pente positive : régime structurel haussier. 'Golden Cross' (SMA 50 croise au-dessus de SMA 200) = signal haussier séculaire ; 'Death Cross' (SMA 50 passe sous SMA 200) = bascule défensive.",
    pitfalls:
      "Un écart excessif du cours au-dessus de la SMA 200 (> +40 % à +60 %) traduit une extension fragile sujette à un retour à la moyenne.",
  },

  ema20: {
    title: "EMA 20 — Moyenne Mobile Exponentielle (20 périodes)",
    summary:
      "Moyenne mobile accordant un poids exponentiellement décroissant aux cours anciens pour coller au plus près des accélérations récentes.",
    why:
      "Réduire le retard ('lag') inhérent à la SMA 20 sur les valeurs de croissance ou de momentum rapide afin de détecter plus tôt les démarrages et les ruptures de rythme.",
    how:
      "Applique à chaque nouvelle clôture un coefficient de lissage k = 2 / (N + 1) (soit ~9,5 % du poids sur la seule dernière séance pour N = 20), combiné récursivement à l'EMA de la veille.",
    formula: "EMA_t = α × Clôture_t + (1 − α) × EMA_{t−1}, avec α = 2 / (N + 1)",
    interpretation:
      "En tendance forte (post-catalyseur ou breakout), le prix surfe le long de l'EMA 20 sans la clôturer à la baisse. Un croisement EMA 20 > EMA 50 signale une reprise nerveuse du momentum.",
    pitfalls:
      "Sa plus grande réactivité la rend plus vulnérable aux mèches de volatilité et aux fausses cassures d'une seule séance ('whipsaws').",
  },

  ema50: {
    title: "EMA 50 — Moyenne Mobile Exponentielle (50 périodes)",
    summary:
      "Moyenne exponentielle intermédiaire (α ≈ 3,9 %), compromis entre la stabilité institutionnelle de la SMA 50 et la réactivité aux inflexions récentes.",
    why:
      "Suivre les tendances swing sur plusieurs semaines/mois en captant les changements d'inflexion plus tôt qu'une moyenne arithmétique simple.",
    how:
      "Lissage exponentiel récursif sur 50 périodes donnant davantage d'importance aux 15–20 dernières barres tout en conservant la mémoire du trimestre.",
    formula: "EMA_t = (2 / 51) × Clôture_t + (49 / 51) × EMA_{t−1}",
    interpretation:
      "Sert de support/résistance dynamique intermédiaire. Lorsque EMA 20 > EMA 50 et que les deux courbes s'écartent vers le haut, la tendance accélère sainement.",
    pitfalls:
      "Comme toute moyenne mobile, elle perd sa pertinence directionnelle lorsque le marché oscille à plat dans un couloir étroit.",
  },

  boll: {
    title: "Bandes de Bollinger (20, 2σ)",
    summary:
      "Enveloppe de volatilité auto-adaptative imaginée par John Bollinger, encadrant la SMA 20 à ±2 écarts-types pour visualiser compressions ('Squeeze') et excès statistiques.",
    why:
      "La volatilité est cyclique : aux phases de calme plat succèdent toujours des explosions directionnelles. Les bandes permettent à la fois de mesurer l'étirement du prix et d'anticiper les réveils de volatilité.",
    how:
      "Trace une bande centrale (SMA 20), une bande supérieure (SMA 20 + 2σ) et une bande inférieure (SMA 20 − 2σ), où σ est l'écart-type glissant des clôtures sur 20 périodes. Sous une loi normale, ~95 % des cours restent théoriquement dans l'enveloppe.",
    formula: "Centrale = SMA(20) · Haute = SMA(20) + 2×σ(20) · Basse = SMA(20) − 2×σ(20)",
    interpretation:
      "• Resserrement extrême des bandes ('Squeeze') : accumulation d'énergie avant un mouvement violent.\n• Sortie de bande haute après un Squeeze avec volume : signal de cassure haussière ('walking the bands').\n• En marché latéral : retour vers la SMA 20 après contact sur une bande extrême.",
    pitfalls:
      "Toucher la bande supérieure N'EST PAS un signal de vente automatique : dans une vraie tendance haussière, le cours longe la bande haute pendant des semaines.",
  },

  keltner: {
    title: "Canaux de Keltner (EMA/SMA + ATR de Wilder)",
    summary:
      "Enveloppe de volatilité directionnelle encadrant une moyenne mobile exponentielle (EMA 20) par un multiple de l'ATR de Wilder, très efficace pour repérer les breakouts et valider la force d'une tendance.",
    why:
      "Contrairement aux Bandes de Bollinger qui s'élargissent brutalement lors d'un pic isolé (écart-type), l'ATR lisse la volatilité réelle (gaps inclus) et offre un canal plus stable et directionnel.",
    how:
      "Calcule une ligne centrale (EMA 20 par défaut, ou SMA 20) puis ajoute et retranche `mult × ATR(atrPeriod)` (par défaut `2,0 × ATR(10)` en moyenne de Wilder). Combiné aux Bandes de Bollinger, il permet d'identifier visuellement les compressions (Bollinger à l'intérieur de Keltner = Squeeze).",
    formula: "Centrale = EMA(20) · Haute = EMA(20) + 2×ATR(10) · Basse = EMA(20) − 2×ATR(10)",
    interpretation:
      "• Clôture franche au-dessus de la borne supérieure : début de breakout ou accélération haussière confirmée.\n• Repli vers la ligne centrale (EMA 20) dans un canal ascendant : zone d'appui dynamique pour accompagner la tendance.\n• Bandes de Bollinger rentrant dans Keltner : phase de compression avant expansion de volatilité.",
    pitfalls:
      "En marché plat sans tendance, les sorties de canal peuvent générer de faux signaux ; ajustez le multiplicateur (1,5× à 2,5×) ou filtrez avec la pente de l'EMA.",
  },

  donchian: {
    title: "Canal de Donchian (Plus Haut / Plus Bas sur N périodes)",
    summary:
      "Enveloppe de suivi de tendance pure (base de la Turtle Trading Strategy) traçant le plus haut et le plus bas des N dernières séances ainsi que leur ligne médiane.",
    why:
      "Objectiver les cassures de range sans aucun lissage retardateur : si le cours franchit le plus haut des 20 ou 50 derniers jours, une cassure structurelle est actée.",
    how:
      "Sur chaque barre, la borne supérieure vaut le maximum des `High` sur les `N` dernières barres (20 par défaut, 50 pour un suivi plus lent), la borne inférieure vaut le minimum des `Low`, et la médiane vaut `(Haute + Basse) / 2`. Les marqueurs `DC↑` / `DC↓` signalent les franchissements nets en clôture par rapport aux bornes de la barre précédente (sans look-ahead).",
    formula: "Haute = Max_N(Haut) · Basse = Min_N(Bas) · Médiane = (Haute + Basse) / 2",
    interpretation:
      "• Cassure `DC↑` au-dessus de la borne haute : signal de reprise ou de poursuite haussière (méthode des Tortues).\n• Cassure `DC↓` sous la borne basse : rupture de support / passage en régime baissier.\n• Canal horizontal étroit : range de consolidation accumulant de l'énergie avant cassure.",
    pitfalls:
      "Indicateur réactif mais sensible aux faux breakouts dans les marchés latéraux ; couplez-le avec une gestion stricte du risque ou un filtre de tendance de fond (ex. SMA 200 / SuperTrend+).",
  },

  std_dev_channel: {
    title: "Standard Deviation Channel (Canal de Régression Linéaire)",
    summary:
      "Trace la droite de régression linéaire par moindres carrés (OLS) sur la fenêtre choisie, encadrée par des bornes parallèles à ±k écarts-types des résidus (et ±1σ en pointillés).",
    why:
      "Mesurer objectivement la pente réelle d'une tendance et quantifier l'éloignement statistique du cours par rapport à son axe d'équilibre (retour à la moyenne vs excès).",
    how:
      "Ajuste une droite `ŷ(x) = a + b·x` sur les `N` dernières barres (100 par défaut, ou toute la plage si l'option est cochée), calcule l'écart-type population `σ` des résidus `y − ŷ` ainsi que le coefficient de corrélation `R` de Pearson (affiché dans la légende), puis trace les bornes `ŷ ± k·σ` et les repères internes `ŷ ± 1·σ`.",
    formula: "ŷ(x) = a + b·x (OLS) · Bornes = ŷ(x) ± k·σ_résidus · R = Corr(x, y)",
    interpretation:
      "• `|R|` proche de 1 (ex. > 0,80) : canal très propre où les bornes ±2σ servent de zones d'excès fiables.\n• Contact borne basse (`−2σ`) dans un canal haussier : zone statistiquement favorable au retour vers la médiane.\n• Cassure durable hors `±2σ` : changement possible de régime ou d'accélération de tendance.",
    pitfalls:
      "Le canal se recalcule sur la fenêtre courante et suppose une croissance linéaire ; sur des actifs à forte croissance exponentielle sur plusieurs années, préférez le Canal de Régression Logarithmique.",
  },

  log_reg_channel: {
    title: "Log Regression Channel (Canal de Régression Logarithmique)",
    summary:
      "Version logarithmique du canal de régression : ajuste une tendance exponentielle lisse `exp(a + b·x)` et des bornes proportionnelles `±k·σ_ln`, idéale pour les actifs à forte croissance ou historiques longs.",
    why:
      "Sur une action de croissance (tech) ou une crypto sur plusieurs années, une hausse de 10 % à 10 $ et à 1 000 $ n'a pas la même hauteur en échelle linéaire. Travailler sur `ln(prix)` redonne le même poids aux variations relatives et révèle les bulles et planchers long terme.",
    how:
      "Transforme les clôtures strictement positives par `z = ln(close)`, calcule la régression linéaire OLS `ẑ(x) = a + b·x` et l'écart-type des résidus `σ_ln` (par défaut sur tout l'historique chargé, ou sur `length` barres), puis reprojette les courbes en prix via `exp(ẑ ± k·σ_ln)`.",
    formula: "Médiane = exp(a + b·x) · Bornes = exp(a + b·x ± k·σ_ln) sur z = ln(Clôture)",
    interpretation:
      "• Cours proche ou au-dessus de `+2σ` : zone de surchauffe / bulle historique relative à la croissance tendancielle.\n• Cours proche de la médiane : valorisation alignée sur la trajectoire exponentielle de long terme.\n• Cours proche de `−2σ` : zone de décote / plancher statistique de long terme (si les fondamentaux restent intacts).",
    pitfalls:
      "Une entreprise mature dont la croissance ralentit structurellement peut casser durablement sa trajectoire exponentielle passée ; validez toujours avec l'analyse fondamentale et le coefficient `R`.",
  },

  ichimoku: {
    title: "Ichimoku Kinko Hyo — Équilibre en un coup d'œil (9, 26, 52)",
    summary:
      "Système d'analyse complet créé par le journaliste japonais Goichi Hosoda : 5 lignes et un nuage (Kumo) projeté 26 séances dans le futur pour lire instantanément la tendance, le momentum, les supports/résistances dynamiques et la validation par le passé (Chikou).",
    why:
      "Plutôt que d'empiler 4 indicateurs décorrélés, Ichimoku réunit dans une même lecture visuelle l'équilibre court terme (Tenkan), l'équilibre moyen terme (Kijun), la zone de consensus futur (Kumo) et la mémoire du marché (Chikou Span). Chaque plat horizontal de Kijun ou de SSB matérialise un véritable aimant / niveau institutionnel.",
    how:
      "Chaque ligne repose sur le point médian (Plus Haut + Plus Bas) / 2 d'une fenêtre (et non une moyenne des clôtures) :\n• Tenkan-sen (bleu) : point médian sur 9 périodes (momentum court terme).\n• Kijun-sen (rouge) : point médian sur 26 périodes (ligne d'équilibre et stop suiveur).\n• Senkou Span A (vert) : moyenne (Tenkan + Kijun) / 2 projetée +26 périodes dans le futur.\n• Senkou Span B (rouge rosé) : point médian sur 52 périodes projeté +26 périodes dans le futur.\n• Kumo (Nuage) : zone entre SSA et SSB (vert si SSA ≥ SSB, rouge si SSA < SSB).\n• Chikou Span (violet pointillé) : cours de clôture décalé de −26 périodes dans le passé.",
    formula:
      "Tenkan = Mid(9) · Kijun = Mid(26) · SSA(+26) = (Tenkan+Kijun)/2 · SSB(+26) = Mid(52) · Chikou(−26) = Clôture",
    interpretation:
      "• Signal roi haussier (San-Yaku Koten) : Cours > Kumo + Tenkan > Kijun + Chikou libre au-dessus des prix et du nuage d'il y a 26 séances.\n• Cours dans le Kumo : zone neutre / turbulences — évitez les entrées agressives et attendez la sortie en clôture.\n• Croisement Tenkan > Kijun : Fort au-dessus du nuage, Neutre dans le nuage, Faible sous le nuage.\n• Plats de Kijun / SSB : supports et résistances horizontaux majeurs.\n• Ouvrez le bouton « Guide complet Ichimoku » dans le bandeau du graphique pour la lecture en direct du titre, le schéma annoté et la checklist complète.",
    pitfalls:
      "• Ne tradez pas à l'intérieur d'un nuage épais (faux signaux fréquents).\n• Vérifiez toujours que la Chikou Span n'est pas bloquée par une bougie ou le nuage d'il y a 26 périodes.\n• Un cours très éloigné de la Kijun (> 8–10 %) subit souvent un « effet élastique » (retour sur Kijun) avant de repartir.",
  },

  supertrend: {
    title: "Supertrend (ATR 10, Multiplicateur ×3)",
    summary:
      "Indicateur suiveur de tendance et stop suiveur automatique d'Olivier Seban, ajusté à la volatilité réelle (ATR) avec bascule nette vert (haussier) / rouge (baissier).",
    why:
      "Laisser courir les gains en tendance tout en disposant d'un seuil d'invalidation objectif qui ne recule jamais contre la position (effet cliquet).",
    how:
      "À partir du prix médian (Haut + Bas)/2, retranche (en hausse) ou ajoute (en baisse) k × ATR(N) (par défaut N = 10, k = 3). Grâce à un mécanisme de cliquet, le support vert ne peut que monter ou stagner tant que la clôture ne le casse pas.",
    formula: "Bande = (Haut + Bas)/2 ± Multiplicateur × ATR(Période) (avec cliquet directionnel)",
    interpretation:
      "• Courbe verte sous les bougies (+1) : biais haussier, la ligne sert de stop suiveur de protection.\n• Courbe rouge au-dessus des bougies (−1) : biais baissier / restez à l'écart.\n• Changement de couleur : signal de retournement par clôture au-delà du niveau clé.",
    pitfalls:
      "Très performant dans les grands mouvements directionnels, mais coûteux en marchés latéraux ('ranges') où il subit des allers-retours tardifs.",
  },

  weinstein: {
    title: "Phases de Stan Weinstein (MM 30 semaines · Phases 1 à 4)",
    summary:
      "Modèle cyclique institutionnel (« Secrets for Profiting in Bull and Bear Markets ») découpant la vie boursière d'un actif en 4 phases autour de sa moyenne mobile 30 semaines.",
    why:
      "Synchroniser l'investissement avec le cycle complet d'accumulation et de distribution des grands fonds : concentrer ses achats en Phase 2 (avancée) et s'interdire strictement de moyenner à la baisse en Phase 4 (déclin).",
    how:
      "Agrège automatiquement les séances en semaines ISO (ou s'adapte à l'unité du graphique), calcule la MM 30 semaines (interpolée sans escalier brutal en journalier) et évalue la position du cours ainsi que la pente sur 4 semaines (seuil ±0,35 % paramétrable). Affiche les marqueurs de transition P1, P2 ▲, P3 et P4 ▼.",
    formula: "MM30S = SMA_hebdo(Clôture, 30) · Pente_4S = (MM30S_t / MM30S_{t−4sem} − 1) × 100",
    interpretation:
      "• Phase 1 (Gris ardoise) : Fondation / Base latérale après une chute, la MM30S s'aplatit.\n• Phase 2 (Vert émeraude, P2 ▲) : Avancée haussière achetable (Cours > MM30S montante).\n• Phase 3 (Ambre) : Plafond / Distribution volatile, la MM30S perd sa pente.\n• Phase 4 (Rouge corail, P4 ▼) : Déclin baissier (Cours < MM30S baissière) — zone d'évitement absolu.",
    pitfalls:
      "Un passage en Phase 2 sans expansion des volumes ni force relative positive (voir Mansfield RS) échoue plus souvent et réintègre la base.",
  },

  minervini: {
    title: "Minervini SEPA Trend Template (SMA 150 colorée · Score /7)",
    summary:
      "Filtre structurel de super-performance de Mark Minervini (« Trade Like a Stock Market Wizard ») vérifiant barre par barre l'alignement institutionnel des moyennes mobiles et des extrêmes 52 semaines.",
    why:
      "Éliminer les titres en retournement incertain pour ne retenir que les leaders déjà engagés dans une tendance haussière institutionnelle confirmée avant de chercher un point d'entrée (VCP / Pivot).",
    how:
      "Trace la SMA 150 et évalue à chaque séance 7 règles objectives : (1) Cours > SMA 150 & 200, (2) SMA 150 > SMA 200, (3) SMA 200 en hausse sur 20 séances, (4) SMA 50 > SMA 150 & 200, (5) Cours > SMA 50, (6) Cours ≥ +30 % au-dessus du plus-bas 52S, (7) Cours à moins de 25 % du plus-haut 52S (le 8e critère de centile RS univers est disponible au Screener).",
    formula: "Score_SEPA = Σ_{k=1..7} 1(Règle_k validée) ∈ [0 ; 7]",
    interpretation:
      "• Vert émeraude (7/7) : Trend Template intégralement validé — configuration SEPA optimale.\n• Ambre (5/7 à 6/7) : Structure en construction ou respiration intermédiaire.\n• Rouge corail (≤ 4/7) : Structure dégradée ou baissière.",
    pitfalls:
      "C'est un filtre de QUALIFICATION de tendance, pas un signal d'achat immédiat : achetez sur contraction (VCP / repli) plutôt qu'après une envolée verticale.",
  },

  pivots: {
    title: "Pivots Institutionnels & Compressions (PP · EP · VCP · NR7)",
    summary:
      "Détecteur sur bougies combinant 4 signatures d'accumulation institutionnelle et de contraction de volatilité : Pocket Pivot (PP), Episodic Pivot (EP), VCP et NR7 + Inside Bar.",
    why:
      "Identifier le moment précis ('timing' asymétrique) où l'offre des vendeurs est épuisée (VCP, NR7) ou absorbée par des acheteurs institutionnels agressifs (Pocket Pivot, Episodic Pivot).",
    how:
      "Analyse l'historique OHLCV localement :\n• PP (Morales & Kacher) : séance haussière près de SMA 10/50 (> SMA 50/200) dont le volume dépasse tout volume baissier des 10 dernières séances.\n• EP (Stockbee / Qullamaggie) : gap ≥ +8 % ou hausse ≥ +10 % sur volume ≥ 2× moy. 20j clôturant en moitié haute.\n• VCP (Minervini) : 3 vagues de repli décroissantes près des sommets avec assèchement des volumes.\n• NR7 (Crabel) : plus faible amplitude de 7 séances doublée d'une Inside Bar (> SMA 50).",
    formula: "PP : Vol_t > max_{10j}(Vol | Clôture < Clôture_{−1}) · EP : Gap ≥ 8% & Vol ≥ 2×Vol20",
    interpretation:
      "• Flèche verte « PP » sous bougie : accumulation discrète dans une base avant cassure.\n• Flèche bleue « EP » : catalyseur majeur susceptible d'amorcer une dérive PEAD multi-semaines.\n• Carré ambre « VCP » / Cercle violet « NR7 » : ressort comprimé prêt à rompre.",
    pitfalls:
      "Un VCP ou un NR7 prépare le mouvement mais n'en garantit pas le sens : attendez toujours le franchissement haussier du pivot avec retour des volumes.",
  },

  vwap: {
    title: "VWAP — Prix Moyen Pondéré par les Volumes",
    summary:
      "Prix moyen réellement payé par l'ensemble des intervenants pondéré par les quantités échangées à chaque barre, référence d'exécution des tables institutionnelles.",
    why:
      "Contrairement à une moyenne mobile simple où une séance creuse pèse autant qu'une séance record, le VWAP montre le véritable centre de gravité monétaire où les gros porteurs ont traité.",
    how:
      "Cumule le produit Prix Typique × Volume depuis le début de la session (en intraday) ou de la fenêtre chargée, divisé par le cumul des volumes échangés.",
    formula: "VWAP = Σ (Prix_Typique_i × Volume_i) / Σ Volume_i, avec Prix_Typique = (H + B + C) / 3",
    interpretation:
      "• Cours > VWAP : les acheteurs récents sont globalement en gain latent (contrôle acheteur).\n• Cours < VWAP : les acheteurs sont sous l'eau et risquent de vendre sur rebond vers le VWAP.\n• Les algorithmes institutionnels achètent souvent les replis sur un VWAP ascendant.",
    pitfalls:
      "Sur des historiques pluriannuels sans remise à zéro, le VWAP cumulé s'aplatit fortement avec le temps : il est particulièrement pertinent en intraday ou sur quelques mois.",
  },

  sar: {
    title: "Parabolic SAR (Stop And Reverse de J. Welles Wilder)",
    summary:
      "Chapelet de points paraboliques suivant le prix en accélérant progressivement pour fixer un stop suiveur dynamique et signaler les retournements.",
    why:
      "Capturer les tendances directionnelles rapides en resserrant automatiquement le stop à mesure que le mouvement réalise de nouveaux plus-hauts (ou plus-bas), évitant de rendre ses gains.",
    how:
      "À chaque barre, le SAR rapproche le stop de l'extrême atteint (EP) selon un facteur d'accélération AF qui démarre à `step` (0,02) et augmente de +0,02 à chaque nouveau sommet jusqu'à `max` (0,20).",
    formula: "SAR_{t+1} = SAR_t + AF × (Extrême_EP − SAR_t), avec AF ∈ [0,02 ; 0,20]",
    interpretation:
      "• Points sous les bougies : tendance haussière active (chaque point matérialise le niveau de stop).\n• Points au-dessus des bougies : phase baissière.\n• Bascule des points d'un côté à l'autre : signal de prise de bénéfices ou d'inversion.",
    pitfalls:
      "À proscrire seul lorsque l'ADX est inférieur à 20 (marché plat) : l'accélération parabolique provoque alors des déclenchements incessants.",
  },

  volume: {
    title: "Volumes d'Échanges (Histogramme OHLCV)",
    summary:
      "Nombre de titres échangés durant chaque période, coloré selon le sens de la bougie : carburant indispensable pour valider la sincérité d'un mouvement de prix.",
    why:
      "Les prix peuvent bouger ponctuellement faute de contrepartie, mais seuls les volumes révèlent l'engagement réel des institutionnels (fonds, banques, gérants) qui ne peuvent pas cacher leurs ordres.",
    how:
      "Affiche en histogramme bas de graphique la quantité totale d'actions traitées par barre (vert si Clôture ≥ Ouverture, rouge sinon).",
    formula: "Volume Relatif = Volume_t / SMA(Volume, 20)",
    interpretation:
      "• Cassure haussière avec Volume ≥ 1,5× à 2× la moyenne 20j : validation institutionnelle forte.\n• Repli vers un support (SMA 20/50) avec volumes décroissants ('dry-up') : absence de pression vendeuse, très constructif.\n• Hausse des cours sur volumes anémiques : divergence suspecte.",
    pitfalls:
      "Attention aux séances particulières (3 sorcières, rééquilibrages d'indices MSCI/CAC, jours fériés US/EU) qui gonflent ou écrasent artificiellement le volume d'un jour.",
  },

  // =========================================================================
  // 2. OSCILLATEURS : MOMENTUM, PRESSION, VOLATILITÉ & MICROSTRUCTURE
  // =========================================================================
  rsi: {
    title: "RSI — Relative Strength Index (Wilder, 14 périodes)",
    summary:
      "Oscillateur de momentum borné entre 0 et 100 créé par J. Welles Wilder, comparant la puissance moyenne des séances haussières à celle des séances baissières.",
    why:
      "Jauger la vitesse interne d'un mouvement, identifier le régime dominant (haussier vs baissier) et repérer les excès d'euphorie ou de capitulation ainsi que les divergences cachées.",
    how:
      "Calcule le ratio RS entre la moyenne lissée de Wilder (RMA) des hausses et celle des baisses sur N périodes (14 par défaut), ramené sur une échelle fermée de 0 à 100.",
    formula: "RSI = 100 − [100 / (1 + Moyenne_Hausses / Moyenne_Baisses)]",
    interpretation:
      "• > 70 : zone de surachat (forte vigueur, risque de pause court terme) · < 30 : zone de survente (excès vendeur).\n• Lecture de régime (Constance Brown) : en tendance haussière, le RSI évolue entre 40 et 80 (la zone 40–50 sert de support !) ; en tendance baissière, entre 20 et 60.\n• Divergence baissière : nouveau sommet du prix non confirmé par le RSI = essoufflement.",
    pitfalls:
      "Ne vendez jamais mécaniquement parce que le RSI dépasse 70 : lors d'un démarrage puissant, le RSI peut rester > 70 pendant plusieurs semaines.",
  },

  macd: {
    title: "MACD — Convergence / Divergence de Moyennes Mobiles (12, 26, 9)",
    summary:
      "Indicateur hybride tendance + momentum de Gerald Appel combinant l'écart entre deux EMA (12 et 26), sa ligne de signal (EMA 9) et un histogramme d'accélération.",
    why:
      "Capter simultanément la direction de la tendance (au-dessus ou sous zéro) et l'inflexion du momentum (croisement et pente de l'histogramme) dans un seul panneau.",
    how:
      "La ligne MACD soustrait l'EMA lente (26) de l'EMA rapide (12). La ligne Signal est l'EMA(9) du MACD. L'Histogramme représente l'écart (MACD − Signal).",
    formula: "MACD = EMA(12) − EMA(26) · Signal = EMA(MACD, 9) · Hist = MACD − Signal",
    interpretation:
      "• Croisement MACD au-dessus du Signal (Hist passe > 0) : reprise haussière du momentum.\n• Franchissement de la ligne 0 vers le haut : l'EMA 12 repasse au-dessus de l'EMA 26 (bascule de tendance).\n• Tassement de l'histogramme après un pic : ralentissement précoce avant même le croisement.",
    pitfalls:
      "Le MACD n'étant pas borné (exprimé en devise du cours), on ne peut pas comparer sa valeur brute entre deux actions de prix différents ; fiez-vous aux croisements, à la ligne 0 et aux divergences.",
  },

  rex: {
    title: "REX — Rex Oscillator (True Value of a Bar, 14 / 14)",
    summary:
      "Oscillateur comportemental mesurant l'équilibre réel acheteurs/vendeurs à l'intérieur même de chaque bougie (clôture relativement au plus-haut, plus-bas et ouverture).",
    why:
      "Contrairement au RSI ou au MACD qui ne regardent que les clôtures d'un jour sur l'autre, le REX détecte la pression intrajournalière (mèches hautes de distribution ou mèches basses de ramassage).",
    how:
      "Calcule pour chaque barre la 'True Value of a Bar' TVB = (C − B) + (C − H) + (C − O), la lisse par une SMA(14) pour former la courbe REX, puis trace sa ligne de signal SMA(14).",
    formula: "TVB = 3×Clôture − (Ouverture + Haut + Bas) · REX = SMA(TVB, 14)",
    interpretation:
      "• REX > 0 et au-dessus de son Signal : les clôtures se font systématiquement dans le haut des bougies (accumulation active).\n• REX < 0 et sous son Signal : rejets répétés en séance (distribution / vendeurs dominants).\n• Croisement REX / Signal : changement précoce de psychologie intrabarre.",
    pitfalls:
      "Sur les titres peu liquides sujets aux gaps ou aux mèches erratiques à l'ouverture, allongez la période (ex. 20) pour lisser les anomalies.",
  },

  isopressure: {
    title: "IsoPressure (Pression Composite Multi-Oscillateurs Backtestée)",
    summary:
      "Oscillateur propriétaire multi-horizons fusionnant RSI, Stochastique, CCI, MFI (volumes) et écart à l'EMA 12, lissé sur 5 courbes (5, 20, 50, 100 et 200 périodes).",
    why:
      "Un oscillateur isolé peut donner un faux signal (ex. RSI haut sans volume). IsoPressure synthétise vitesse, position dans le canal et flux monétaire pour visualiser d'un coup d'œil l'alignement court, moyen et long terme.",
    how:
      "Calcule une pression brute pondérée selon le preset choisi (ex. `Best Overall 20 50`, `Safety 5 20`, ou pondérations manuelles `Test`) puis applique le filtre de lissage sélectionné (RMA, KMA adaptative de Kaufman, EMA, WMA, DEMA, ALMA ou HMA de Hull) aux horizons 5, 20, 50, 100 et 200.",
    formula: "Raw = w_rsi·RSI + w_stoch·StochD + 100·w_c·(Close/EMA12) + 0,1·CCI + w_mfi·MFI",
    interpretation:
      "• Alignement en éventail (Iso 5 > Iso 20 > Iso 50) : pression acheteuse synchronisée multi-horizons.\n• Croisement Iso 20 au-dessus d'Iso 50 (`Iso 20 − 50 > 0`) : signal swing majeur de retournement haussier.\n• Croisement rapide Iso 5 > Iso 20 pendant qu'Iso 50 monte : point de relance tactique.",
    pitfalls:
      "Si un titre ou indice ne publie aucun volume (volumes à 0), la composante MFI est automatiquement neutralisée : privilégiez alors un preset `wo MFI`.",
  },

  ttm_squeeze: {
    title: "TTM Squeeze de John Carter (Bollinger dans Keltner + Momentum)",
    summary:
      "Détecteur de compression explosive croisant Bandes de Bollinger (20; 2σ) et Canaux de Keltner (20; 1,5×ATR), couplé à un histogramme de momentum linéaire à 4 nuances.",
    why:
      "Repérer les phases silencieuses où le marché « bande son ressort » avant ses mouvements directionnels les plus rapides, et connaître à l'avance le sens probable de l'explosion.",
    how:
      "1) Points sur la ligne centrale 0 : ROUGE si les Bandes de Bollinger entrent entièrement à l'intérieur des Canaux de Keltner (`Squeeze actif`), VERT dès qu'elles en ressortent (`Relâchement / Fire`).\n2) Histogramme : régression linéaire sur 20 barres de l'écart du cours au point médian Donchian/SMA.",
    formula: "Squeeze ON ⇔ BB_Sup < KC_Sup et BB_Inf > KC_Inf · Hist = LinReg(Close − Mid, 20)",
    interpretation:
      "• Série de points ROUGES sur 0 puis 1er point VERT ('Fire') avec histogramme vert vif croissant : signal d'impulsion haussière haute probabilité.\n• 4 nuances de barres : Vert vif (haussier accélérant), Vert sombre (haussier ralentissant → prise de gain partielle), Rouge vif (baissier accélérant), Rouge sombre (baissier ralentissant).",
    pitfalls:
      "Un seul point rouge isolé a peu de valeur ; les meilleurs mouvements naissent après une grappe de 5 à 15 points rouges consécutifs dans le sens de la tendance de fond (SMA 200 / Weinstein P2).",
  },

  mansfield: {
    title: "Force Relative de Mansfield (52 semaines · Ligne Zéro)",
    summary:
      "Indicateur de Stan Weinstein normalisant sur 52 semaines la performance relative d'un titre face à la dérive de référence du marché autour d'un axe horizontal 0.",
    why:
      "Acheter uniquement les actions qui surperforment le marché : un titre qui bat l'indice pendant que le marché consolide attire prioritairement les capitaux institutionnels dès la reprise.",
    how:
      "Calcule le ratio de performance relative du titre face à une référence capitalisant au rythme annuel paramétré (8 %/an par défaut sur le graphique, ou médiane de l'univers au Screener), puis mesure en % son écart à sa propre moyenne mobile 52 semaines (~260 séances).",
    formula: "MRS = [(RS_t / SMA_52sem(RS)) − 1] × 100 (axe d'équilibre = 0)",
    interpretation:
      "• MRS > 0 et croissant : surperformance installée (leader de marché).\n• Passage de MRS de négatif à > 0 lors d'une cassure de Phase 2 Weinstein : validation reine de Weinstein.\n• MRS < 0 : sous-performance chronique (traînard à éviter à l'achat).",
    pitfalls:
      "Sur le graphique individuel, la référence est un drift annuel régulier (paramétrable) ; dans le Screener multi-titres, elle est comparée directement à la médiane réelle de l'univers filtré.",
  },

  atr_ratio: {
    title: "Ratio ATR Court / Long (Contraction Volatilité ATR 5 / 60)",
    summary:
      "Rapport sans dimension entre la volatilité récente (ATR 5) et la volatilité structurelle de fond (ATR 60), normalisant automatiquement les compressions sur tous les actifs.",
    why:
      "Contrairement à l'ATR brut (en €/$) ou en %, ce ratio compare chaque action à son propre ADN de volatilité : un ratio à 0,65 signifie la même contraction sur une biotech volatile que sur un groupe de services publics.",
    how:
      "Divise l'Average True Range court (5 barres par défaut) par l'Average True Range long (60 barres par défaut). Une ligne de seuil (0,75 par défaut) matérialise la zone de calme anormal.",
    formula: "ATR Ratio = ATR(Court = 5) / ATR(Long = 60)",
    interpretation:
      "• Ratio < 0,75 : compression marquée de volatilité (calme avant cassure, idéal pour placer un stop serré sur VCP/pivot).\n• Ratio ≈ 1,00 : régime normal.\n• Ratio > 1,50 à 2,00 : pic de stress ou climax d'euphorie/panique court terme.",
    pitfalls:
      "Cet indicateur est non directionnel : un ratio < 0,70 annonce un mouvement imminent mais ne dit pas s'il sera haussier ou baissier (croisez avec Weinstein / TTM Squeeze).",
  },

  frog_id: {
    title: "Frog-in-the-Pan (Information Discreteness ID · Da, Gurun & Warachka)",
    summary:
      "Métrique académique distinguant un momentum construit par une succession régulière de petites hausses ('grenouille dans l'eau tiède') d'une hausse due à 1 ou 2 sauts spéculatifs.",
    why:
      "La finance comportementale démontre que les investisseurs sous-réagissent aux flux continus de petites bonnes nouvelles : à performance égale, un gagnant à progression régulière (ID < 0) poursuit beaucoup plus durablement sa hausse.",
    how:
      "Sur une fenêtre glissante (126 séances ≈ 6 mois par défaut), multiplie le signe de la performance totale par la différence entre le % de séances négatives et le % de séances positives.",
    formula: "ID = signe(Perf_N) × (%Séances_Baissières − %Séances_Haussières) ∈ [−1 ; +1]",
    interpretation:
      "• Pour un titre gagnant (Perf > 0) : ID < 0 (idéalement < −0,10 vers −0,40) = forte majorité de séances vertes régulières, momentum institutionnel très sain.\n• ID > 0 malgré une hausse : progression 'en loterie' concentrée sur quelques chandelles géantes, plus fragile.",
    pitfalls:
      "Attention au signe lorsque la performance sur la fenêtre bascule négative : interprétez toujours Frog ID en conjonction avec une tendance de prix positive.",
  },

  amihud: {
    title: "Ratio d'Illiquidité d'Amihud (2002 · Impact Prix / M€)",
    summary:
      "Mesure académique de référence de la profondeur du carnet d'ordres : variation absolue quotidienne du cours (en %) engendrée par million d'euros/dollars échangé.",
    why:
      "Éviter le piège des petites valeurs illiquides où les backtests affichent des gains théoriques mirobolants que le 'slippage' (décalage de prix à l'exécution réelle) détruit à l'achat comme à la vente.",
    how:
      "Calcule chaque jour |Rendement_%| / (Cours × Volume en millions), écrête le 95e centile pour neutraliser une anomalie isolée, puis en prend la moyenne glissante sur 21 séances (~1 mois).",
    formula: "ILLIQ = Moyenne_21j( |R_t en %| / Volume_Monétaire_t_en_M )",
    interpretation:
      "• Proche de 0 (< 0,05) : liquidité institutionnelle profonde, exécution fluide.\n• Entre 0,10 et 0,50 : liquidité moyenne (utilisez impérativement des ordres à cours limité).\n• Hausse brutale de la courbe (> 1,0) : assèchement dangereux du carnet d'ordres.",
    pitfalls:
      "Sensible à la devise de cotation (ex. JPY vs EUR/USD) car le dénominateur est exprimé en millions d'unités de devise locale : comparez surtout l'évolution temporelle du titre ou au sein d'un même marché.",
  },

  stoch: {
    title: "Oscillateur Stochastique (%K / %D · 14, 3)",
    summary:
      "Oscillateur de George Lane situant de 0 à 100 la clôture actuelle à l'intérieur du canal Plus-Haut / Plus-Bas des 14 dernières périodes.",
    why:
      "En phase haussière les clôtures tendent à se concentrer près des sommets de la période, puis glissent vers le milieu avant un retournement : le Stochastique capte très tôt ces pertes de vitesse dans les canaux.",
    how:
      "`%K` mesure la position relative de la clôture dans l'amplitude [Plus-Bas_14 ; Plus-Haut_14]. `%D` est la moyenne mobile simple à 3 périodes de `%K` servant de ligne de signal.",
    formula: "%K = 100 × (Clôture − Bas_14) / (Haut_14 − Bas_14) · %D = SMA(%K, 3)",
    interpretation:
      "• > 80 : zone de surachat · < 20 : zone de survente.\n• Signal d'achat swing classique : en tendance haussière de fond (> SMA 200), repli du Stochastique sous 20 suivi d'un croisement `%K > %D` ressortant au-dessus de 20.",
    pitfalls:
      "En tendance puissante, le Stochastique reste 'collé' au-dessus de 80 ('stochastic pop') : vendre sur ce seul critère fait sortir prématurément des meilleurs leaders.",
  },

  willr: {
    title: "Williams %R (Larry Williams, 14 périodes)",
    summary:
      "Oscillateur nerveux borné entre 0 et −100 mesurant la distance de la clôture par rapport au plus-haut des 14 dernières séances.",
    why:
      "Repérer avec un temps d'avance les points d'épuisement court terme lors des replis dans une tendance établie ('buying the dip').",
    how:
      "Miroir inversé et non lissé du Stochastique rapide : compare l'écart (Plus-Haut_14 − Clôture) à l'amplitude totale sur 14 barres, multiplié par −100.",
    formula: "%R = −100 × (Haut_14 − Clôture) / (Haut_14 − Bas_14) ∈ [−100 ; 0]",
    interpretation:
      "• Entre 0 et −20 : zone de force / surachat.\n• Entre −80 et −100 : zone de survente.\n• Règle de Larry Williams : attendez que `%R` touche sous −80 puis remonte franchement au-dessus de −80 (ou −50) dans une tendance haussière avant d'agir.",
    pitfalls:
      "Attention à l'échelle négative (`−10` est HAUT, `−90` est BAS) et à son absence de lissage qui le rend très réactif au bruit quotidien.",
  },

  cci: {
    title: "CCI — Commodity Channel Index (Donald Lambert, 20 périodes)",
    summary:
      "Oscillateur statistique non borné mesurant l'écart du prix typique à sa moyenne mobile exprimé en unités d'écart absolu moyen.",
    why:
      "Détecter les démarrages hors normes statistiques (> +100) qui signalent la naissance d'une nouvelle vague impulsive, ou les retours à la moyenne après excès (> +200 / < −200).",
    how:
      "Calcule le Prix Typique TP = (H + B + C)/3, sa moyenne SMA(20) et la déviation absolue moyenne MAD(20). Le facteur 0,015 de Lambert calibre l'indicateur pour que ~70–80 % des valeurs tombent entre −100 et +100.",
    formula: "CCI = (Prix_Typique − SMA_20(TP)) / (0,015 × Déviation_Moyenne_20)",
    interpretation:
      "• Franchissement de +100 vers le haut : impulsion haussière statistiquement significative (démarrage).\n• Passage sous −100 : forte pression vendeuse.\n• Retour depuis > +200 sous +100 avec divergence : prise de souffle probable.",
    pitfalls:
      "Étant non borné, un seuil fixe d'extrême (+200 ou +300) dépend de la nervosité du titre ; regardez les pics historiques propres à l'action étudiée.",
  },

  roc: {
    title: "ROC — Rate of Change (Vitesse de variation, 12 périodes)",
    summary:
      "Mesure pure et directe du momentum exprimée en pourcentage de variation du cours par rapport à N barres en arrière.",
    why:
      "Quantifier sans artifice l'accélération ou la décélération du prix autour de l'axe zéro et comparer instantanément le rythme actuel aux cycles passés.",
    how:
      "Calcule la variation relative en % entre la clôture actuelle et celle d'il y a N périodes (12 par défaut : ~2 semaines et demie en journalier, 1 an en mensuel).",
    formula: "ROC(N) = [(Clôture_t / Clôture_{t−N}) − 1] × 100",
    interpretation:
      "• ROC > 0 et montant : tendance haussière en phase d'accélération.\n• ROC > 0 mais décroissant : le cours monte encore, mais de moins en moins vite (divergence d'essoufflement).\n• Franchissement de 0 du bas vers le haut : bascule positive du momentum.",
    pitfalls:
      "Effet d'écho ('drop-off effect') : si un krach ou un bond isolé a eu lieu exactement N barres plus tôt, le ROC saute mécaniquement le jour où cette barre sort de la fenêtre même si le cours actuel n'a pas bougé.",
  },

  atr: {
    title: "ATR — Average True Range (Volatilité Réelle de Wilder, 14)",
    summary:
      "Amplitude moyenne réelle de variation par barre en devise (incluant les gaps d'ouverture nocturnes), étalon-or du dimensionnement des stops et des tailles de position.",
    why:
      "Adapter son risque au caractère réel du titre : placer un stop à −2 % sur une action dont l'ATR quotidien vaut 3,5 % garantit d'être sorti sur simple bruit aléatoire.",
    how:
      "Pour chaque barre, le True Range retient le plus grand des 3 écarts : (Haut − Bas), |Haut − Clôture_{−1}| ou |Bas − Clôture_{−1}|. L'ATR en calcule la moyenne lissée de Wilder sur 14 périodes.",
    formula: "TR = max(H−B, |H−C_{−1}|, |B−C_{−1}|) · ATR(14) = RMA(TR, 14)",
    interpretation:
      "• L'ATR N'INDIQUE PAS la direction des prix (un ATR qui monte peut accompagner un krach violent comme un rallye vertical).\n• Règle de gestion du risque ('Chandelier Exit') : placer son stop entre 2× et 3× ATR sous le plus-haut ou le point d'entrée.\n• Baisse prolongée de l'ATR : contraction propice aux cassures.",
    pitfalls:
      "L'ATR étant exprimé en € ou $, utilisez `ATR %` (ATR / Cours) ou `ATR 5/60` au Screener pour comparer deux actions de prix unitaires différents.",
  },

  adx: {
    title: "ADX & DMI — Force et Direction de Tendance (Wilder, 14)",
    summary:
      "Système complet de J. Welles Wilder dissociant la direction de la tendance (`+DI` acheteurs en vert, `−DI` vendeurs en rouge) de son intensité pure (`ADX` en ambre).",
    why:
      "Savoir quel outil utiliser : quand l'ADX est fort (> 25), les indicateurs suiveurs de tendance (Moyennes mobiles, Supertrend, Weinstein) excellent ; quand l'ADX est faible (< 20), le marché est en range et les oscillateurs dominent.",
    how:
      "Compare l'extension haussière des plus-hauts (`+DM`) et baissière des plus-bas (`−DM`) rapportées à l'ATR(14) pour obtenir `+DI` et `−DI`, puis lisse leur écart relatif `DX` pour former la courbe `ADX` (0 à 100).",
    formula: "DX = 100 × |(+DI) − (−DI)| / ((+DI) + (−DI)) · ADX = RMA(DX, 14)",
    interpretation:
      "• ADX < 20 : marché sans tendance / congestion latérale.\n• ADX franchit 20–25 en montant avec `+DI > −DI` : naissance d'une tendance haussière puissante.\n• ADX > 25 avec `−DI > +DI` : tendance baissière forte (l'ADX monte parce que la baisse est puissante !).\n• ADX > 45–50 qui se retourne vers le bas : essoufflement de la tendance.",
    pitfalls:
      "Confusion fréquente : une courbe ADX montante NE veut PAS dire que le cours monte — elle signifie uniquement que la tendance en cours (haussière OU baissière selon +DI/−DI) se renforce.",
  },

  obv: {
    title: "OBV — On-Balance Volume (Flux Cumulé de Joe Granville)",
    summary:
      "Total cumulatif des volumes additionnés lors des séances de hausse et retranchés lors des séances de baisse, conçu pour détecter l'accumulation avant le mouvement des prix.",
    why:
      "Selon Granville, « le volume précède le prix » : lorsque des investisseurs informés accumulent discrètement un titre coincé dans un range, l'OBV inscrit souvent un nouveau plus-haut avant même la cassure du cours.",
    how:
      "À chaque séance : si Clôture > Clôture_{−1}, on ajoute le volume du jour à l'OBV ; si Clôture < Clôture_{−1}, on le soustrait ; si Clôture = Clôture_{−1}, l'OBV reste inchangé.",
    formula: "OBV_t = OBV_{t−1} + signe(Clôture_t − Clôture_{t−1}) × Volume_t",
    interpretation:
      "• Seule la PENTE et les sommets/creux de l'OBV comptent (sa valeur numérique absolue dépend du point de départ du graphique).\n• Cours en range horizontal + OBV qui monte régulièrement = accumulation haussière cachée.\n• Nouveau plus-haut du cours + OBV incapable de battre son précédent sommet = divergence baissière de distribution.",
    pitfalls:
      "Une séance d'expiration d'options ou de publication à volume hors norme avec +0,05 % de variation attribue 100 % du volume au camp acheteur : vérifiez toujours la bougie correspondante.",
  },

  mfi: {
    title: "MFI — Money Flow Index (RSI Pondéré par les Volumes, 14)",
    summary:
      "Oscillateur de flux borné entre 0 et 100 combinant le prix typique (H+B+C)/3 et les volumes échangés pour mesurer l'intensité réelle des capitaux entrants et sortants.",
    why:
      "Contrairement au RSI qui ne regarde que les clôtures, le MFI pondère chaque séance par ses volumes : une hausse sur faibles volumes fait peu monter le MFI, révélant immédiatement les hausses creuses.",
    how:
      "Calcule à chaque séance le Flux Monétaire Brut = Prix Typique × Volume, puis sépare les flux positifs (séances où le Prix Typique progresse) des flux négatifs sur 14 périodes avant d'appliquer la normalisation 0–100 de Wilder.",
    formula: "MFI(14) = 100 − [100 / (1 + Σ Flux Positifs 14j / Σ Flux Négatifs 14j)]",
    interpretation:
      "• > 80 : surachat de flux (euphorie acheteuse) · < 20 : survente de flux (capitulation vendeuse).\n• Divergence positive MFI : le cours inscrit un nouveau plus-bas mais le MFI forme un creux plus haut (> 20) → tarissement des ventes institutionnelles.\n• Divergence négative MFI : nouveau sommet du prix avec MFI décroissant → distribution.",
    pitfalls:
      "Inapplicable sur les indices ou devises spot dépourvus de volumes réels (renvoie `null` automatiquement pour éviter tout faux signal).",
  },

  divergences: {
    title: "Scanner de Divergences Multi-Oscillateurs (Positives, Négatives & Cachées)",
    summary:
      "Détecteur causal multi-oscillateurs repérant et traçant en confluence les désaccords entre les pivots du cours et ceux de jusqu'à 13 oscillateurs (RSI, MACD, Stoch, CCI, MFI, OBV, IsoPressure…).",
    why:
      "Le momentum et les flux s'essoufflent presque toujours avant le prix : lorsqu'un titre inscrit un nouveau plus-bas mais que plusieurs oscillateurs refusent de suivre (creux plus hauts), la pression vendeuse s'épuise.",
    how:
      "Identifie les pivots hauts et bas confirmés (`pivotLeft = 5`, `pivotRight = 2` barres sans aucun look-ahead), aligne l'extrémum local de chaque oscillateur (`±1` barre), rejette toute droite traversée par les cours ou l'oscillateur (*line-of-sight*), puis regroupe les signaux concordants sur un même pivot en score de confluence.",
    formula:
      "Div+ Rég. (+2) : Prix(p2) < Prix(p1) & Osc(p2) > Osc(p1) · Div− Rég. (−2) : Prix(p2) > Prix(p1) & Osc(p2) < Osc(p1)\nDiv+ Cachée (+1) : Prix(p2) > Prix(p1) & Osc(p2) < Osc(p1) · Div− Cachée (−1) : Prix(p2) < Prix(p1) & Osc(p2) > Osc(p1)",
    interpretation:
      "• Trait plein vert (`Div+`) : divergence positive régulière (signal d'épuisement vendeur / retournement haussier, d'autant plus fiable que la confluence ≥ 2 oscillateurs).\n• Trait plein rouge (`Div-`) : divergence négative régulière (essoufflement haussier / risque de correction).\n• Traits pointillés (`H+` / `H-`, option « + Cachées ») : divergences cachées de continuation dans le sens de la tendance de fond.",
    pitfalls:
      "En tendance parabolique très puissante (cassure sur résultats), une divergence baissière isolée peut être invalidée plusieurs fois : privilégiez une confluence ≥ 2 oscillateurs ou un support/résistance structurel.",
  },

  // =========================================================================
  // 3. MÉTRIQUES & SIGNAUX TECHNIQUES DU SCREENER ET DE LA WATCHLIST
  // =========================================================================
  rsi_div: {
    title: "Divergence RSI (14) — Signal Multi-Unités (+2 / +1 / −1 / −2)",
    summary:
      "Signal pré-calculé détectant une divergence confirmée sur les 5 dernières bougies entre le cours et le RSI 14 dans l'unité choisie (Jour, Semaine, Mois, 3 Mois).",
    why:
      "Filtrer instantanément sur 30 000 titres les actions en fin de correction (divergence positive RSI) ou en fin d'impulsion haussière (divergence négative RSI) sans ouvrir chaque graphique.",
    how:
      "Compare les deux derniers pivots confirmés (`left=5, right=2`) avec contrôle *line-of-sight* strict. Encode `+2` (positive régulière), `+1` (positive cachée), `0` (aucune), `-1` (négative cachée), `-2` (négative régulière).",
    formula: "+2 : Prix LL & RSI HL · +1 : Prix HL & RSI LL · −1 : Prix LH & RSI HH · −2 : Prix HH & RSI LH",
    interpretation:
      "• `+2` (`Div+ Rég.`) en Semaine ou Jour sur support : configuration classique de retournement haussier.\n• `+1` (`Div+ Cach.`) en tendance Phase 2 : respiration saine avant reprise haussière.\n• `−2` (`Div- Rég.`) : alerte d'essoufflement du momentum acheteur.",
    pitfalls:
      "Un pivot nécessite `pivotRight = 2` bougies de rebond pour être confirmé sans tricher sur le futur : combinez-le avec la qualité fondamentale (ROIC / Uncle Stock Score) pour éviter les Value Traps.",
  },

  macd_div: {
    title: "Divergence MACD (12, 26, 9) — Signal Multi-Unités",
    summary:
      "Divergence confirmée sur les 5 dernières barres entre les extrémums du cours et les vagues de l'histogramme MACD.",
    why:
      "Les divergences d'histogramme MACD (popularisées par Alexander Elder) comptent parmi les signaux de retournement swing les plus robustes, car elles mesurent directement la décélération de l'écart EMA 12 − EMA 26.",
    how:
      "Vérifie sur pivots confirmés (`5/2`) l'opposition de pente entre le prix et l'histogramme MACD sans franchissement intermédiaire de la droite de divergence.",
    formula: "+2 : Prix LL & MACD_Hist HL · −2 : Prix HH & MACD_Hist LH (±1 pour les variantes cachées)",
    interpretation:
      "• `+2` : le second creux de prix s'accompagne d'un histogramme MACD moins profond (« casser les reins des ours », Elder).\n• `−2` : nouveau sommet du cours sur un histogramme MACD rabougri → perte de puissance acheteuse.",
    pitfalls:
      "Après une longue dérive latérale, l'histogramme MACD oscille près de 0 avec peu d'amplitude ; préférez les divergences après un vrai mouvement directionnel.",
  },

  stoch_div: {
    title: "Divergence Stochastique %K (14, 3) — Signal Multi-Unités",
    summary:
      "Divergence confirmée récente entre les pivots du cours et la position de clôture dans le range 14 périodes (%K).",
    why:
      "Capter précocement l'incapacité des vendeurs à faire clôturer le titre tout en bas de son range malgré une mèche plus basse (divergence positive), ou l'inverse au sommet.",
    how:
      "Évalue sur pivots confirmés (`5/2`) la pente des creux/sommets du Stochastique %K (14) face au prix avec contrôle *line-of-sight*.",
    formula: "+2 : Prix LL & %K HL · +1 : Prix HL & %K LL · −1 : Prix LH & %K HH · −2 : Prix HH & %K LH",
    interpretation:
      "• Réactif sur les valeurs évoluant dans un canal ou lors de retests de supports horizontaux.\n• Idéal en confirmation d'une divergence RSI ou MFI (`div_bull_count ≥ 2`).",
    pitfalls:
      "Le Stochastique étant très sensible en tendance forte, évitez de vendre à découvert sur une simple divergence `%K` isolée sans validation par le MACD ou la cassure d'une moyenne mobile.",
  },

  cci_div: {
    title: "Divergence CCI (20) — Signal Multi-Unités",
    summary:
      "Divergence confirmée récente entre le cours et l'écart statistique à la moyenne (Commodity Channel Index 20).",
    why:
      "Comme le CCI n'est pas borné (il peut atteindre ±250 ou ±350 lors d'un climax), un second extrême de prix avec un CCI nettement moins étiré matérialise objectivement la normalisation statistique du mouvement.",
    how:
      "Compare les pivots confirmés (`5/2`) du cours et du CCI(20) sur les 5 dernières bougies de l'unité sélectionnée.",
    formula: "+2 : Prix LL & CCI(20) HL · −2 : Prix HH & CCI(20) LH (±1 pour les variantes cachées)",
    interpretation:
      "• `+2` après une plongée sous −150 / −200 puis un second creux vers −80 : épuisement typique d'une panique vendeuse.\n• `−2` après un pic > +200 suivi d'un second sommet à +110 : essoufflement de l'euphorie.",
    pitfalls:
      "Toujours attendre la confirmation des 2 bougies droites (intégrée nativement au signal) avant d'agir.",
  },

  mfi_div: {
    title: "Divergence Flux MFI (14) — Signal Multi-Unités",
    summary:
      "Divergence confirmée récente entre le prix et le flux monétaire pondéré par les volumes (Money Flow Index 14).",
    why:
      "Détecter les divergences prix/volumes : un nouveau plus-haut de cours non confirmé par les flux monétaires (MFI décroissant) trahit un désengagement des acheteurs institutionnels.",
    how:
      "Évalue sur pivots confirmés (`5/2`) le MFI(14) face au cours uniquement lorsque des volumes réels sont disponibles (`NULL` sur les indices sans volume).",
    formula: "+2 : Prix LL & MFI(14) HL · −2 : Prix HH & MFI(14) LH (±1 pour les variantes cachées)",
    interpretation:
      "• `+2` : capitulation terminée, le nouveau creux de prix se fait sans pression vendeuse monétaire.\n• `−2` : montée à vide sans engagement de capitaux frais.",
    pitfalls:
      "Sur les micro-capitalisations très illiquides, un seul bloc hors marché peut fausser le MFI sur 14 séances ; filtrez avec une liquidité 3M ≥ 150 k€.",
  },

  obv_div: {
    title: "Divergence Volumes OBV — Signal d'Accumulation / Distribution",
    summary:
      "Divergence confirmée récente entre les pivots du cours et la courbe cumulative On-Balance Volume.",
    why:
      "Identifier l'accumulation silencieuse (le cours marque un plus-bas mais l'OBV tient un plancher plus haut) ou la distribution (le cours marque un plus-haut mais l'OBV décline).",
    how:
      "Compare la pente reliant les deux derniers creux/sommets confirmés (`5/2`) du prix à celle de l'OBV cumulé.",
    formula: "+2 : Prix LL & OBV HL (Accumulation) · −2 : Prix HH & OBV LH (Distribution)",
    interpretation:
      "• Une divergence OBV `+2` couplée à une divergence RSI `+2` offre une double validation indépendante (Momentum des prix + Flux de volumes).",
    pitfalls:
      "Absent (`NULL`) sur les instruments sans volume réel (indices `.INDX`, devises spot).",
  },

  isopressure_div: {
    title: "Divergence IsoPressure 20 — Signal Propriétaire Multi-Unités",
    summary:
      "Divergence confirmée récente entre le cours et l'indicateur composite lissé IsoPressure 20.",
    why:
      "IsoPressure agrégeant déjà RSI, Stochastique, écart EMA 12, CCI et MFI lissés sur 20 périodes, une divergence sur IsoPressure 20 filtre naturellement le bruit haute fréquence des oscillateurs courts.",
    how:
      "Détecte sur pivots confirmés (`5/2`) un désaccord de pente entre les extrémums du cours et ceux de la courbe `IsoPressure 20`.",
    formula: "+2 : Prix LL & IsoP20 HL · +1 : Prix HL & IsoP20 LL · −1 : Prix LH & IsoP20 HH · −2 : Prix HH & IsoP20 LH",
    interpretation:
      "• Signal de swing lent et très propre, particulièrement pertinent en unités Jour et Semaine pour anticiper un futur croisement `IsoPressure 20 > 50`.",
    pitfalls:
      "Du fait du lissage 20 périodes, les signaux sont plus rares (mais plus sélectifs) que sur le RSI 14.",
  },

  div_bull_count: {
    title: "Confluence Divergences Positives (0 à 7 Oscillateurs)",
    summary:
      "Nombre d'oscillateurs distincts (parmi RSI, MACD, Stoch, CCI, MFI, OBV, IsoPressure 20) affichant simultanément une divergence positive régulière (`+2`) sur les 5 dernières bougies.",
    why:
      "Un seul oscillateur peut diverger par hasard ; lorsque 3 ou 4 familles mathématiques indépendantes (momentum + statistique + volumes) convergent sur le même creux, la probabilité d'épuisement vendeur augmente fortement.",
    how:
      "Compte le nombre de signaux égaux à `+2` (divergence positive régulière confirmée) parmi les 7 oscillateurs suivis dans l'unité active.",
    formula: "div_bull_count = Σ 1(osc_div == +2) pour osc ∈ {RSI, MACD, Stoch, CCI, MFI, OBV, IsoP20}",
    interpretation:
      "• `0` : aucune divergence haussière régulière récente.\n• `1` : alerte précoce isolée.\n• `≥ 2` à `3+` : forte confluence haussière multi-oscillateurs (idéal pour le screening de retournements sur valeurs de qualité).",
    pitfalls:
      "Ne compte volontairement que les divergences régulières (`+2`, retournement) et non les cachées (`+1`, continuation) afin de ne pas mélanger deux logiques de marché distinctes.",
  },

  div_bear_count: {
    title: "Confluence Divergences Négatives (0 à 7 Oscillateurs)",
    summary:
      "Nombre d'oscillateurs distincts (parmi RSI, MACD, Stoch, CCI, MFI, OBV, IsoPressure 20) affichant simultanément une divergence négative régulière (`−2`) sur les 5 dernières bougies.",
    why:
      "Repérer dans un portefeuille ou une watchlist les titres en surchauffe dont la hausse n'est plus soutenue ni par la vitesse (RSI/MACD) ni par les volumes (MFI/OBV).",
    how:
      "Compte le nombre de signaux égaux à `−2` (divergence négative régulière confirmée) parmi les 7 oscillateurs suivis dans l'unité active.",
    formula: "div_bear_count = Σ 1(osc_div == −2) pour osc ∈ {RSI, MACD, Stoch, CCI, MFI, OBV, IsoP20}",
    interpretation:
      "• `≥ 2` à `3+` près d'une résistance majeure ou en surcote intrinsèque : signal de prudence invitant à resserrer son stop suiveur ou alléger partiellement.",
    pitfalls:
      "Ne constitue pas à lui seul un signal de vente panique sur un compounder fondamental de long terme sans cassure de support des prix.",
  },
  dist_sma50_pct: {
    title: "Écart au-dessus / au-dessous de la SMA 50 (%)",
    summary:
      "Distance relative en pourcentage séparant le cours actuel de sa moyenne mobile simple 50 périodes.",
    why:
      "Mesurer en un chiffre si un titre est proche d'une zone de repli achetable (+0 % à +5 %) ou dangereusement sur-étendu à court terme (> +20 %).",
    how:
      "Compare la dernière clôture à la SMA 50 calculée sur l'unité de temps active du Screener ou de la Watchlist (Jour, Semaine, Mois ou 3 Mois).",
    formula: "Écart SMA 50 (%) = [(Cours / SMA_50) − 1] × 100",
    interpretation:
      "• Entre 0 % et +6 % (en Phase 2 / tendance haussière) : zone idéale de pullback près du support institutionnel.\n• > +20 % : titre étiré, risque de prise de bénéfices vers la moyenne.\n• < 0 % : cours passé sous sa tendance intermédiaire.",
    pitfalls:
      "Un écart fortement négatif (−25 %) ne constitue pas une 'aubaine' en soi si la SMA 200 baisse (couteau qui tombe).",
  },

  dist_sma200_pct: {
    title: "Écart au-dessus / au-dessous de la SMA 200 (%)",
    summary:
      "Distance relative en pourcentage entre le cours actuel et sa moyenne mobile de long terme à 200 périodes.",
    why:
      "Vérifier simultanément le régime de long terme (> 0 % = haussier) et le degré d'extension parabolique éventuel vis-à-vis du consensus annuel.",
    how:
      "Rapport en % entre le dernier cours et la SMA 200 sur l'unité de temps choisie.",
    formula: "Écart SMA 200 (%) = [(Cours / SMA_200) − 1] × 100",
    interpretation:
      "• +5 % à +35 % : tendance haussière de fond saine et établie.\n• > +60 % à +80 % : extension extrême (climax run possible).\n• < 0 % : titre évoluant en territoire baissier de long terme.",
    pitfalls:
      "Après un long marché baissier, les tout premiers retournements démarrent sous la SMA 200 avant de la franchir.",
  },

  sma200_slope_20d_pct: {
    title: "Pente de la SMA 200 sur 1 Mois (20 séances, %)",
    summary:
      "Taux de variation de la moyenne mobile 200 jours au cours des 20 dernières séances (règle n°3 du Trend Template de Mark Minervini).",
    why:
      "Un cours supérieur à une SMA 200 encore descendante rechute fréquemment : exiger une pente > 0 % garantit que le courant porteur annuel s'est réellement retourné à la hausse.",
    how:
      "Compare la valeur actuelle de la SMA 200 à sa valeur exactement 20 séances de bourse plus tôt.",
    formula: "Pente SMA 200 (%) = [(SMA200_t / SMA200_{t−20}) − 1] × 100",
    interpretation:
      "• > 0 % (et idéalement ≥ +0,5 %/mois) : règle n°3 de Minervini validée, tendance long terme ascendante.\n• < 0 % : inertie long terme encore baissière.",
    pitfalls:
      "Indicateur très lissé : il valide la solidité d'une tendance mais ne détecte pas le point bas exact d'une capitulation.",
  },

  sma_golden_cross: {
    title: "Signal Tendance SMA 50 / SMA 200 (Golden Cross & Death Cross)",
    summary:
      "État d'alignement et détection des croisements récents (≤ 5 barres) entre la moyenne mobile 50 et la moyenne mobile 200.",
    why:
      "Filtrer instantanément au Screener les titres venant de déclencher un croisement haussier majeur ('Golden Cross') ou déjà installés en structure haussière.",
    how:
      "Attribue un code d'état : `+2` Golden Cross récent (SMA 50 vient de franchir SMA 200 à la hausse il y a ≤ 5 barres), `+1` SMA 50 > SMA 200, `−1` SMA 50 < SMA 200, `−2` Death Cross récent.",
    formula: "+2 : Croisement haussier ≤ 5 barres · +1 : SMA50 > SMA200 · −1 / −2 : Baissier",
    interpretation:
      "• `Golden Cross (+2)` ou `Haussier (+1)` : structure moyen/long terme favorable.\n• `Death Cross (−2)` : signal défensif d'entrée en phase corrective durable.",
    pitfalls:
      "En sortie de grand range plat, un Golden Cross peut survenir après une première hausse déjà marquée : attendez souvent un léger repli vers la SMA 50.",
  },

  macd_hist: {
    title: "Histogramme MACD (MACD − Signal)",
    summary:
      "Écart signé entre la ligne MACD (12, 26) et sa ligne de signal EMA(9), mesurant l'accélération immédiate du momentum.",
    why:
      "Trier ou filtrer au Screener les valeurs dont le momentum est positif (`> 0`) et en phase d'expansion.",
    how:
      "Différence algébrique entre `EMA(12) − EMA(26)` et son lissage `EMA(9)` sur l'unité de temps active.",
    formula: "MACD_Hist = [EMA(12) − EMA(26)] − EMA(MACD, 9)",
    interpretation:
      "• `> 0` : la ligne MACD est au-dessus de son signal (biais haussier actif).\n• `< 0` : la ligne MACD évolue sous son signal (momentum baissier).",
    pitfalls:
      "Sa valeur absolue dépend du prix facial de l'action (une action à 500 € aura un histogramme 10× plus grand qu'une action à 50 €) : filtrez par rapport à `0` plutôt qu'à un seuil fixe.",
  },

  macd_cross: {
    title: "Signal Croisement MACD (≤ 3 barres)",
    summary:
      "Détecte si la ligne MACD vient de croiser sa ligne de signal à la hausse (`+1`) ou à la baisse (`−1`) au cours des 3 dernières barres.",
    why:
      "Capturer les retournements frais de momentum sans arriver 3 semaines après le déclenchement du signal.",
    how:
      "Balaye les 3 dernières barres clôturées de l'unité active (Jour, Semaine, Mois, 3M) à la recherche d'un changement de signe de `MACD − Signal`.",
    formula: "+1 : MACD passe > Signal (≤ 3 barres) · −1 : MACD passe < Signal",
    interpretation:
      "Un croisement haussier (`+1`) combiné à une tendance de fond positive (`Cours > SMA 200` ou `Weinstein Phase 2`) constitue un excellent déclencheur de reprise après consolidation.",
    pitfalls:
      "Un croisement haussier isolé au fond d'une Phase 4 baissière ne donne souvent qu'un rebond technique éphémère.",
  },

  boll_pct_b: {
    title: "Bollinger %B (Position dans les Bandes, %)",
    summary:
      "Normalise de 0 % à 100 % la position exacte du cours à l'intérieur de ses Bandes de Bollinger (20, 2σ).",
    why:
      "Rendre les Bandes de Bollinger filtrables et comparables entre des milliers d'actions dans le Screener.",
    how:
      "Mesure la fraction parcourue entre la bande basse (`0 %`), la SMA 20 (`50 %`) et la bande haute (`100 %`). Peut dépasser `100 %` ou descendre sous `0 %` lors d'une sortie d'enveloppe.",
    formula: "%B = [(Clôture − Bande_Basse) / (Bande_Haute − Bande_Basse)] × 100",
    interpretation:
      "• `> 100 %` : cassure au-dessus de la bande supérieure (impulsion forte si précédée d'un Squeeze).\n• `50 % à 85 %` : canal haussier maîtrisé.\n• `< 0 %` : excès baissier hors bande basse.",
    pitfalls:
      "Interprétez `%B` différemment en range (retour vers 50 %) et en sortie de Squeeze (poursuite directionnelle).",
  },

  boll_width_pct: {
    title: "Largeur des Bandes de Bollinger (BandWidth, %)",
    summary:
      "Écartement relatif entre la bande supérieure et la bande inférieure rapporté à la moyenne centrale SMA 20.",
    why:
      "Quantifier objectivement les phases de compression de volatilité ('Bollinger Squeeze') propices aux explosions de cours.",
    how:
      "Divise l'amplitude totale de l'enveloppe (`4 × σ_20`) par la SMA 20, exprimé en pourcentage.",
    formula: "BandWidth (%) = [(Bande_Haute − Bande_Basse) / SMA(20)] × 100",
    interpretation:
      "• Valeur très basse (< 6 % à 10 % sur grandes capitalisations, ou via le signal `Bollinger Squeeze 6M`) : volatilité comprimée au maximum, mouvement imminent.\n• Valeur très élevée : phase de forte dispersion post-mouvement.",
    pitfalls:
      "Chaque secteur a sa volatilité naturelle : préférez `Bollinger Squeeze 6M` ou `ATR 5/60` pour comparer des secteurs hétérogènes.",
  },

  boll_squeeze_6m: {
    title: "Signal Bollinger Squeeze 6 Mois (125 séances)",
    summary:
      "Signal binaire indiquant que la largeur des Bandes de Bollinger se situe dans le décile le plus étroit de ses 6 derniers mois.",
    why:
      "Détecter les compressions exceptionnelles propres à l'historique récent de chaque titre, quelle que soit sa volatilité habituelle.",
    how:
      "Vérifie si `BandWidth(20, 2σ)` courant est inférieur ou égal au 10e centile des 125 dernières séances.",
    formula: "Squeeze 6M = 1 si BandWidth_t ≤ Centile_10%(BandWidth_{125j})",
    interpretation:
      "• `Oui (1)` : ressort comprimé à son plus bas de 6 mois — surveillez le sens de sortie avec `TTM Squeeze` ou `Volume Relatif`.",
    pitfalls:
      "Attention aux titres faisant l'objet d'une OPA à prix fixe : leur cours figé déclenche logiquement un Squeeze permanent sans potentiel directionnel.",
  },

  ttm_squeeze_state: {
    title: "État TTM Squeeze au Screener (Compression & Sortie)",
    summary:
      "Codifie en 4 états le TTM Squeeze de John Carter pour filtrer soit les titres actuellement en compression (`1`), soit ceux venant tout juste d'exploser à la hausse (`2`).",
    why:
      "Permettre au Screener de traquer automatiquement les 'sorties de Squeeze fraîches' (≤ 3 séances) sur tout un marché.",
    how:
      "Compare Bollinger (20; 2σ) et Keltner (20; 1,5×ATR20) ainsi que la pente du momentum linéaire 20 séances.",
    formula: "2 = Sortie haussière ≤ 3j · 1 = Squeeze actif · 0 = Hors Squeeze · −1 = Sortie baissière",
    interpretation:
      "• `Relâchement haussier (2)` : signal d'action immédiat ('Squeeze Fired Long').\n• `En Squeeze actif (1)` : valeur à placer sous alerte dans votre Watchlist avant la cassure.",
    pitfalls:
      "Filtrez toujours avec un critère de liquidité ou de tendance (`Phase 2 Weinstein` / `Minervini ≥ 6`) pour écarter les faux départs.",
  },

  dmi_plus: {
    title: "Wilder +DI (14) — Pression Directionnelle Acheteuse",
    summary:
      "Composante directionnelle positive du système ADX/DMI de Wilder mesurant la part de l'amplitude réelle captée par des plus-hauts croissants.",
    why:
      "Vérifier que la force d'un ADX élevé provient bien des acheteurs (`+DI > −DI`) et non d'une chute libre.",
    how:
      "Rapport en % entre le mouvement directionnel positif lissé `RMA(+DM, 14)` et l'ATR(14).",
    formula: "+DI(14) = 100 × RMA(+DM, 14) / ATR(14)",
    interpretation:
      "`+DI > 25` et nettement supérieur à `−DI` caractérise une impulsion acheteuse franche.",
    pitfalls:
      "Toujours lire `+DI` relativement à `−DI` et à `ADX(14)`.",
  },

  dmi_minus: {
    title: "Wilder −DI (14) — Pression Directionnelle Vendeuse",
    summary:
      "Composante directionnelle négative du système ADX/DMI mesurant l'intensité de l'enfoncement des plus-bas successifs.",
    why:
      "Identifier la domination vendeuse ou confirmer son reflux (`−DI < 15–20`) lors d'une reprise haussière.",
    how:
      "Rapport en % entre le mouvement directionnel négatif lissé `RMA(−DM, 14)` et l'ATR(14).",
    formula: "−DI(14) = 100 × RMA(−DM, 14) / ATR(14)",
    interpretation:
      "Lorsque `−DI` passe au-dessus de `+DI` avec un `ADX > 25`, la tendance baissière prend le contrôle.",
    pitfalls:
      "En phase latérale (`ADX < 20`), les croisements incessants `+DI / −DI` ne sont pas exploitables.",
  },

  dmi_bullish: {
    title: "Filtre Tendance Wilder Complet (ADX ≥ 25 & +DI > −DI)",
    summary:
      "Signal combiné validant simultanément l'intensité de la tendance (`ADX ≥ 25`) et sa polarité acheteuse (`+DI > −DI`).",
    why:
      "Éviter l'erreur classique consistant à filtrer `ADX ≥ 25` seul au Screener (ce qui remonte aussi les actions en plein krach baissier !).",
    how:
      "Vaut `1 (Oui)` uniquement si `ADX(14) ≥ 25` ET `+DI(14) > −DI(14)` sur la dernière clôture.",
    formula: "DMI_Bullish = 1 ⇔ ADX(14) ≥ 25 et +DI(14) > −DI(14)",
    interpretation:
      "`Oui (1)` certifie une tendance haussière active et directionnellement installée selon les règles d'origine de Wilder.",
    pitfalls:
      "Étant un filtre de confirmation, il s'active une fois le mouvement lancé plutôt qu'au tout début d'une compression.",
  },

  atr_pct: {
    title: "Volatilité ATR Relative (% du cours)",
    summary:
      "Amplitude moyenne quotidienne de variation réelle (ATR 14) ramenée en pourcentage du cours actuel.",
    why:
      "Comparer équitablement la nervosité quotidienne d'actions cotant à des prix très différents et calibrer la taille des lignes du portefeuille.",
    how:
      "Divise l'ATR(14) par le dernier cours de clôture sur l'unité de temps active.",
    formula: "ATR (%) = [ATR(14) / Cours] × 100",
    interpretation:
      "• `1 % à 2 %` (en journalier) : valeur défensive / grande capitalisation calme.\n• `2,5 % à 4,5 %` : valeur dynamique de croissance.\n• `> 5 %` : haute volatilité spéculative — réduisez la taille de position pour conserver un risque constant.",
    pitfalls:
      "En hebdomadaire ou mensuel, l'ATR % est naturellement plus élevé (~2,2× et ~4,5× l'ATR journalier).",
  },

  rel_volume_20d: {
    title: "Volume Relatif (RVOL × Moyenne 20 périodes)",
    summary:
      "Multiple d'activité comparant le volume de la dernière barre à la moyenne des volumes des 20 barres précédentes.",
    why:
      "Repérer immédiatement les titres qui connaissent aujourd'hui une activité anormale liée à une annonce, un catalyseur ou un ramassage institutionnel.",
    how:
      "Divise le volume de la dernière période clôturée par la moyenne simple des 20 périodes précédentes.",
    formula: "RVOL = Volume_t / SMA(Volume, 20)",
    interpretation:
      "• `≥ 2,0×` : activité institutionnelle majeure (indispensable pour valider un Episodic Pivot ou une cassure de base).\n• `0,8× à 1,2×` : activité habituelle.\n• `< 0,5×` sur repli : assèchement sain des vendeurs ('volume dry-up').",
    pitfalls:
      "Un fort RVOL sur bougie rouge (`Variation 1J < −3 %`) signale au contraire un dégagement institutionnel massif.",
  },

  zero_vol_days_pct: {
    title: "Séances à Volume Nul sur 3 Mois (%)",
    summary:
      "Pourcentage de séances ouvrées sans aucun titre échangé au cours des ~63 derniers jours de bourse.",
    why:
      "Exclure du Screener les micro-capitalisations 'fantômes' ou cotées au fixing épisodique dont les indicateurs techniques sont faussés par l'absence de transactions.",
    how:
      "Compte la proportion de barres à `Volume = 0` sur les 63 dernières séances.",
    formula: "ZeroVol (%) = [Nb_Séances(Vol = 0 sur 63j) / 63] × 100",
    interpretation:
      "• `0 %` : cotation continue normale.\n• `> 5 %` : liquidité dégradée, prudence sur la taille d'ordre et la lecture des chandeliers.",
    pitfalls:
      "Certains indices ou OPCVM (`.EUFUND`) ne publient pas de volumes par construction : ne filtrez ce champ que sur les actions/ETFs cotés.",
  },

  isopressure_20_50_diff: {
    title: "Écart IsoPressure (20 − 50)",
    summary:
      "Différence signée entre la courbe IsoPressure moyen terme (20) et la courbe de fond (50).",
    why:
      "Mesurer en une seule colonne triable la force et le sens du régime swing IsoPressure multi-unités.",
    how:
      "Soustrait `IsoPressure 50` de `IsoPressure 20` sur l'unité active (Jour, Semaine, Mois, 3M).",
    formula: "Δ Iso 20/50 = IsoPressure(20) − IsoPressure(50)",
    interpretation:
      "• `> 0` : la pression 20 périodes domine la pression 50 périodes (régime haussier).\n• `< 0` : pression vendeuse dominante.",
    pitfalls:
      "Un écart extrêmement élevé signale une impulsion déjà bien avancée ; les meilleures entrées se font souvent juste après le passage au-dessus de `0`.",
  },

  isopressure_20_50_dir: {
    title: "Direction IsoPressure 20 vs 50",
    summary:
      "Signal directionnel indiquant si la courbe IsoPressure 20 évolue au-dessus (`+1`) ou au-dessous (`−1`) de la courbe IsoPressure 50.",
    why:
      "Filtrer d'un clic au Screener tous les titres alignés positivement sur la tendance swing IsoPressure.",
    how:
      "Compare `IsoPressure(20)` et `IsoPressure(50)` à la clôture de l'unité sélectionnée.",
    formula: "+1 si Iso(20) > Iso(50) · −1 sinon",
    interpretation:
      "`Haussier (+1)` confirme un flux acheteur dominant ; particulièrement puissant lorsqu'il est aligné à la fois en Semaine et en Jour.",
    pitfalls:
      "Sur les unités longues (Mois / 3 Mois), assurez-vous que l'historique du titre couvre au moins 50 barres.",
  },

  isopressure_20_50_cross: {
    title: "Croisement Récent IsoPressure 20 / 50 (≤ 3 barres)",
    summary:
      "Détecte le basculement récent (sur les 3 dernières barres) d'IsoPressure 20 au-dessus (`+1`) ou au-dessous (`−1`) d'IsoPressure 50.",
    why:
      "Identifier le point d'inflexion précis où un titre sort d'une phase corrective pour réengager un cycle haussier moyen terme.",
    how:
      "Recherche un changement de signe de `Iso(20) − Iso(50)` dans les 3 dernières périodes.",
    formula: "+1 : Croisement haussier Iso 20 > 50 (≤ 3 barres) · −1 : Croisement baissier",
    interpretation:
      "Signal swing majeur lorsqu'il survient au-dessus de la SMA 200 ou sur un titre à fort score fondamental.",
    pitfalls:
      "Validez toujours sur le graphique que la courbe Iso 50 commence elle-même à s'aplatir ou se redresser.",
  },

  isopressure_5_20_cross: {
    title: "Croisement Rapide IsoPressure 5 / 20 (≤ 3 barres)",
    summary:
      "Détecte le croisement nerveux de la courbe court terme IsoPressure 5 avec IsoPressure 20 sur les 3 dernières barres.",
    why:
      "Capter les fins de respirations courtes ('pullbacks' de 3 à 8 séances) au sein d'une tendance haussière déjà établie.",
    how:
      "Recherche le passage d'`Iso(5)` au-dessus (`+1`) ou au-dessous (`−1`) d'`Iso(20)` sur les 3 dernières barres.",
    formula: "+1 : Croisement haussier Iso 5 > 20 (≤ 3 barres) · −1 : Croisement baissier",
    interpretation:
      "Idéal en combinaison avec `IsoPressure 20 > 50` : on achète la reprise court terme (`5 > 20`) dans le sens du courant porteur (`20 > 50`).",
    pitfalls:
      "Utilisé seul à contre-tendance, `Iso 5/20` est trop rapide et génère de nombreux signaux prématurés.",
  },

  minervini_score: {
    title: "Score Minervini Trend Template Complet (/8)",
    summary:
      "Compte combien des 8 critères institutionnels de Mark Minervini (7 règles de structure de prix/SMA + force relative RS ≥ centile 70) sont simultanément validés.",
    why:
      "Isoler en une seconde au Screener l'élite des leaders boursiers combinant alignement parfait des moyennes mobiles, proximité des plus-hauts 52S et surperformance relative.",
    how:
      "Additionne les 7 critères structurels (`minervini_7_rules`) et ajoute +1 point si le rang centile de momentum dans l'univers filtré atteint au moins 70 %.",
    formula: "Score (/8) = Structure_Prix (/7) + 1(Centile_RS_Univers ≥ 70)",
    interpretation:
      "• `8/8` : Trend Template intégralement qualifié (leader SEPA pur).\n• `6/8 à 7/8` : pré-leader solide à surveiller.\n• `≤ 4/8` : hors critères SEPA.",
    pitfalls:
      "Ne confondez pas qualification de tendance (`8/8`) et point d'entrée : combinez avec `VCP`, `ATR 5/60 < 0,8` ou `Pocket Pivot` pour un risque maîtrisé.",
  },

  vcp_detected: {
    title: "VCP — Volatility Contraction Pattern (Mark Minervini)",
    summary:
      "Signature de consolidation constructive où les vagues successives de repli deviennent de plus en plus étroites de gauche à droite pendant que les volumes se tarissent.",
    why:
      "Révèle le transfert des actions des 'mains faibles' vers les portefeuilles institutionnels : lorsqu'il ne reste plus de vendeurs au sommet de la base, la moindre demande déclenche la cassure.",
    how:
      "Compare la profondeur relative de 3 fenêtres glissantes successives sur 60 séances (`Profondeur_10j < 0,75 × Profondeur_20j < Profondeur_30j`, dernière vague `< 12 %`), exige un cours à moins de 15 % du sommet 60j (`≥ 0,97 × SMA 50`) et un recul des volumes récents (`Vol_5j ≤ 0,9 × Vol_30j`).",
    formula: "Profondeur_Récente < 12% & Contractions décroissantes & Vol_5j ≤ 0,9×Vol_30j",
    interpretation:
      "`Oui (1)` identifie une base resserrée mûre pour une sortie haussière avec un stop très proche sous le dernier creux contracté.",
    pitfalls:
      "N'anticipez pas aveuglément dans la compression : le signal d'exécution réel reste le franchissement de la ligne de pivot avec expansion des volumes.",
  },

  nr7_inside_signal: {
    title: "Barre NR7 / Inside Bar (Compression de Toby Crabel)",
    summary:
      "Détecte une séance d'amplitude la plus étroite des 7 derniers jours (`NR7`) et/ou intégralement contenue dans la bougie de la veille (`Inside Bar`).",
    why:
      "Toby Crabel (« Day Trading with Short Term Price Patterns ») a montré qu'une contraction extrême d'amplitude sur 7 jours précède statistiquement une expansion directionnelle vive dès les séances suivantes.",
    how:
      "Vaut `2` en cas de double coiling simultané (`NR7 + Inside Bar` au-dessus de la SMA 50), `1` si l'un des deux est actif, `0` sinon.",
    formula: "NR7 : (Haut_t − Bas_t) = min_{7j}(Haut − Bas) · Inside : H_t < H_{t−1} et B_t > B_{t−1}",
    interpretation:
      "• `Double coiling (2)` en tendance haussière : configuration de breakout court terme à très fort ratio gain/risque (stop sous le bas de la barre NR7).",
    pitfalls:
      "Une cassure dans un sens suivie d'une réintégration rapide ('bull/bear trap') donne souvent un mouvement puissant dans le sens opposé.",
  },

  pocket_pivot_signal: {
    title: "Pocket Pivot (Gil Morales & Chris Kacher · ≤ 3 séances)",
    summary:
      "Signal d'achat institutionnel précoce à l'intérieur d'une base, caractérisé par un rebond sur support mobile accompagné d'une signature volumique supérieure à toute séance baissière récente.",
    why:
      "Permet d'entrer en position de manière calme AVANT la cassure évidente des plus-hauts (souvent sujette aux faux départs ou aux achats tardifs des particuliers).",
    how:
      "Vérifie sur les 3 dernières séances : clôture haussière au-dessus des SMA 50 et SMA 200, plus-bas proche de la SMA 10 ou de la SMA 50, et volume du jour strictement supérieur au plus gros volume de baisse observé sur les 10 séances précédentes.",
    formula: "Clôture_t > Clôture_{t−1} & Vol_t > max_{j∈[t−10..t−1], C_j<C_{j−1}}(Vol_j)",
    interpretation:
      "`Oui (1)` signale qu'un acheteur institutionnel soutient activement la moyenne mobile 10 ou 50 jours.",
    pitfalls:
      "Évitez les Pocket Pivots dits 'étendus' lorsque le cours décolle déjà loin au-dessus des SMA 10 et 50 (filtrés ici par la condition de proximité).",
  },

  episodic_pivot_signal: {
    title: "Episodic Pivot sur Catalyseur (Stockbee / Qullamaggie · ≤ 5 séances)",
    summary:
      "Rupture explosive sur surprise fondamentale majeure (résultats, contrat, relèvement de guidance) avec gap ou bond ≥ 8–10 % et volume massif ≥ 2× la normale.",
    why:
      "Exploiter l'anomalie académique du PEAD (Post-Earnings Announcement Drift) : les gérants institutionnels mettant plusieurs semaines à réallouer leurs portefeuilles après un choc majeur, la première journée d'explosion amorce souvent une tendance durable.",
    how:
      "Détecte sur les 5 dernières séances un gap d'ouverture ≥ +8 % ou gain journalier ≥ +10 %, un volume ≥ 2× la moyenne 20j, et une clôture tenace dans la moitié supérieure de la bougie.",
    formula: "(Gap ≥ +8% ou Gain_1J ≥ +10%) & Vol ≥ 2×SMA_20(Vol) & Clôture ≥ Milieu_Bougie",
    interpretation:
      "`Oui (1)` met en lumière les leaders à catalyseur frais : surveillez le maintien au-dessus du plus-bas du jour de l'EP (stop naturel) ou la première consolidation serrée sous l'EMA 10/20.",
    pitfalls:
      "Vérifiez toujours la nature du catalyseur : écartez les gaps d'OPA à prix plafonné (le cours ne montera pas plus haut que le prix d'offre !).",
  },

  gap_open_pct: {
    title: "Gap d'Ouverture 1J (%)",
    summary:
      "Écart en pourcentage entre le cours d'ouverture de la dernière séance et le cours de clôture de la veille.",
    why:
      "Identifier immédiatement les réactions nocturnes aux publications de résultats, communiqués ou mouvements macroéconomiques.",
    how:
      "Variation relative entre `Ouverture_t` et `Clôture_{t−1}`.",
    formula: "Gap (%) = [(Ouverture_t / Clôture_{t−1}) − 1] × 100",
    interpretation:
      "• Gap haussier > +3 % à +8 % tenu jusqu'à la clôture avec fort volume ('Breakaway Gap') : signal haussier fort.\n• Gap comblé dès la séance ('Fade') : rejet vendeur.",
    pitfalls:
      "En fin de longue hausse euphorique, un gap sans nouveau catalyseur peut être un 'Exhaustion Gap' (gap d'épuisement).",
  },

  mom_12_1_pct: {
    title: "Momentum Académique 12-1 Mois (Jegadeesh & Titman, %)",
    summary:
      "Performance cumulée de M−12 à M−1 en excluant délibérément le tout dernier mois de bourse.",
    why:
      "Les travaux fondateurs de Jegadeesh & Titman (1993) montrent que le momentum à 12 mois est puissant mais que le dernier mois (M−1 à M0) souffre d'un effet de microstructure de retour à la moyenne court terme : l'exclure améliore nettement le ratio de Sharpe.",
    how:
      "Mesure le rendement entre le cours d'il y a ~252 séances (12 mois) et celui d'il y a ~21 séances (1 mois).",
    formula: "Mom_12-1 (%) = [(Clôture_{t−21j} / Clôture_{t−252j}) − 1] × 100",
    interpretation:
      "Un `Mom 12-1` élevé (> +15 % à +25 %) associé à une qualité fondamentale solide et un `Frog ID < 0` sélectionne les gagnants structurels tout en évitant d'acheter le pic d'euphorie de la dernière semaine.",
    pitfalls:
      "Sensible aux 'momentum crashes' lors des violentes rotations sectorielles de fin de cycle baissier.",
  },

  mom_6_1_pct: {
    title: "Momentum Intermédiaire 6-1 Mois (%)",
    summary:
      "Performance cumulée entre M−6 et M−1 (hors dernier mois), captant les leaders plus récents du semestre.",
    why:
      "Compléter le momentum 12-1 (comme le fait l'indice MSCI World Momentum) pour réagir plus tôt aux nouveaux thèmes porteurs sans acheter le bruit des 4 dernières semaines.",
    how:
      "Rendement entre la séance `t − 126` (~6 mois) et la séance `t − 21` (~1 mois).",
    formula: "Mom_6-1 (%) = [(Clôture_{t−21j} / Clôture_{t−126j}) − 1] × 100",
    interpretation:
      "Lorsque `Mom 6-1` dépasse `Mom 12-1` en territoire positif, la tendance du titre est en pleine accélération semestrielle.",
    pitfalls:
      "À croiser avec la volatilité (`Momentum Ajusté Risque MSCI`) pour ne pas surpondérer les valeurs purement spéculatives.",
  },

  vol_36m_pct: {
    title: "Volatilité Annualisée 36 Mois (%)",
    summary:
      "Écart-type annualisé des rendements mensuels sur 3 ans, métrique centrale de l'anomalie Low-Volatility (Pim van Vliet) et du score MSCI Momentum.",
    why:
      "Contrairement à la théorie classique, les actions les moins volatiles sur 3 ans délivrent historiquement un meilleur couple rendement/risque composé que les titres 'loterie' à bêta extrême.",
    how:
      "Calcule l'écart-type des rendements mensuels sur 36 mois multiplié par √12 (avec repli automatique sur la volatilité journalière annualisée √252 si l'historique est plus court).",
    formula: "Vol_36M (%) = σ(Rendements_Mensuels_36M) × √12 × 100",
    interpretation:
      "• `< 20 %` : profil défensif / conservateur très régulier.\n• `20 % à 35 %` : volatilité actions standard.\n• `> 40 %` : risque élevé de drawdown profond.",
    pitfalls:
      "Une faible volatilité passée ne protège pas d'une dégradation fondamentale : combinez-la au `Net Payout Yield` et au `Momentum` (Conservative Formula).",
  },

  risk_adj_mom_score: {
    title: "Momentum Ajusté du Risque (Méthode MSCI, Winsorisé ±3)",
    summary:
      "Ratio rendement / volatilité combinant Momentum 12-1 et Momentum 6-1 divisés par la volatilité annualisée 36 mois.",
    why:
      "Une hausse de +30 % obtenue avec 15 % de volatilité (score +2,0) est infiniment plus robuste et institutionnelle qu'une hausse de +30 % obtenue avec 60 % de montagnes russes (score +0,5).",
    how:
      "Moyenne les ratios `Mom_12-1 / Vol_36M` et `Mom_6-1 / Vol_36M`, puis écrête ('winsorise') le résultat entre −3,0 et +3,0 selon le protocole MSCI.",
    formula: "Score = clamp( 0,5 × [(Mom_12-1 / Vol) + (Mom_6-1 / Vol)], −3, +3 )",
    interpretation:
      "• `≥ +1,0` : tendance haussière régulière à excellent ratio de Sharpe.\n• `≥ +1,5 à +3,0` : leader institutionnel de premier plan.\n• `< 0` : momentum ajusté négatif.",
    pitfalls:
      "Lors d'un rebond brutal de marché après un krach, les valeurs cycliques très volatiles sont volontairement freinées par ce filtre prudentiel.",
  },

  sue_score: {
    title: "SUE — Standardized Unexpected Earnings (Surprise BPA en σ)",
    summary:
      "Surprise bénéficiaire trimestrielle normalisée par son écart-type historique (en nombre de sigmas), moteur fondamental du PEAD.",
    why:
      "Une surprise de +5 % sur une entreprise ultra-prévisible vaut beaucoup plus qu'une surprise de +5 % sur une société cyclique erratique : le SUE mesure le véritable choc d'information pour le consensus.",
    how:
      "Divise l'écart `(BPA publié − BPA attendu)` du dernier trimestre par l'écart-type des surprises observées sur les 8 derniers trimestres publiés.",
    formula: "SUE = (BPA_Publié − Consensus) / σ(Surprises_8_Trimestres)",
    interpretation:
      "• `SUE ≥ +1,5 à +2,0` : forte surprise positive statistiquement rare → catalyseur haussier durable (surtout si confirmé par un Episodic Pivot).\n• `SUE ≤ −1,5` : avertissement / déception marquée (risque de dérive baissière prolongée).",
    pitfalls:
      "Vérifiez que le BPA battu ne provient pas d'un élément exceptionnel non récurrent (cession d'actif ou effet fiscal ponctuel).",
  },

  // =========================================================================
  // 5. INDICATEURS PRO PINE SCRIPT v5 (LAGUERRE RSI, SUPERTREND+, WAE, SQZMOM LB)
  // =========================================================================
  supertrend_plus: {
    title: "SuperTrend+ — SuperTrend ATR + Filtres EMA / Volume & SL/TP",
    summary:
      "Version enrichie du SuperTrend combinant un moteur ATR (RMA de Wilder) à effet cliquet, un filtre de tendance de fond (EMA 200), un filtre optionnel de volume et des niveaux dynamiques SL / TP1 / TP2.",
    why:
      "Éliminer les faux signaux contre-tendance du SuperTrend classique tout en projetant immédiatement des repères objectifs de gestion du risque (Stop-Loss et objectifs TP1 / TP2 en multiples d'ATR).",
    how:
      "Calcule les bandes supérieures/inférieures autour de `(Haut + Bas) / 2 ± Mult × ATR(RMA)` avec effet cliquet. Un retournement n'est validé que si le cours est du bon côté de l'EMA de tendance (et au-dessus de la moyenne mobile de volume si le filtre volume est activé). Au dernier signal valide, trace les lignes horizontales SL, TP1 et TP2.",
    formula: "Bande = (H+L)/2 ± Mult × RMA(TR, N) · TP1/TP2 = Clôture ± k × ATR · Filtre : Clôture >/< EMA(200)",
    interpretation:
      "• Ligne verte + marqueur `ST+` au-dessus de l'EMA : tendance haussière validée, SL initial sur la ligne SuperTrend+.\n• Ligne rouge + marqueur `ST-` sous l'EMA : retournement baissier validé.\n• Les lignes pointillées `SL`, `TP1` et `TP2` indiquent le plan de gestion du dernier signal.",
    pitfalls:
      "Sur un historique court (< 200 barres) ou en marché sans direction autour de l'EMA 200, certains retournements sont filtrés volontairement ; ajustez la période EMA ou désactivez le filtre selon l'unité de temps.",
  },

  smc_luxalgo: {
    title: "Smart Money Concepts [LuxAlgo] (BOS · CHoCH · Order Blocks · FVG · EQH/EQL)",
    summary:
      "Suite institutionnelle complète de lecture du Price Action (ICT / Smart Money) combinant structure de marché Interne & Swing (`BOS` / `CHoCH`), Order Blocks filtrés en volatilité, poches de liquidité (`EQH`/`EQL`), Fair Value Gaps (`FVG`), zones Premium/Discount et repères Multi-Timeframes.",
    why:
      "Identifier objectivement la direction du flux institutionnel (continuités `BOS` vs retournements précoces `CHoCH`), les zones d'ordres non exécutés où le cours revient se recharger (Order Blocks & FVG) et les bassins de stops (`EQH`/`EQL`, `Strong/Weak High & Low`).",
    how:
      "1) Détecte sans look-ahead les pivots Internes (5 barres, pointillés) et Swing (`swingsLength`, défaut 50, traits pleins). 2) Une clôture franchissant un pivot dans le sens du biais valide un `BOS` ; à contre-tendance, un `CHoCH` renverse le biais. 3) Extrait l'Order Block sur la bougie extrême précédant la cassure en filtrant les mèches anormales (`>= 2 × ATR(200)` ou `Cumulative Mean Range`), puis le retire dès sa mitigation (`High/Low` ou `Close`). 4) Signale les sommets/creux égaux (`|Δ| < seuil × ATR`), les `FVG` à 3 bougies et les zones `Premium` (haut 5 %), `Equilibrium` (50 %) et `Discount` (bas 5 %).",
    formula:
      "BOS / CHoCH : croisement Clôture vs Pivot · Filtre OB : (H − L) ≥ 2 × ATR(200) · EQH/EQL : |P₁ − P₂| < k × ATR(200)",
    interpretation:
      "• `CHoCH` vert (tireté interne puis plein swing) : premier signal de retournement haussier ; recherchez un repli dans un Order Block haussier (bleu) ou la zone `Discount`.\n• `BOS` successifs : tendance saine qui se prolonge.\n• `EQH` / `EQL` et `Weak High` / `Weak Low` : aimants à liquidité susceptibles d'être balayés avant inversion ; un `Strong Low` (en tendance haussière) ou `Strong High` (en tendance baissière) défend la structure majeure.",
    pitfalls:
      "Activer simultanément toutes les couches (Historique + FVG + Zones + MTF + OB internes & swing) surcharge la lecture : privilégiez le mode `Present` pour le trading actif ou n'activez `FVG` et `Premium/Discount` que lors du cadrage des points d'entrée.",
  },

  acp_trendoscope: {
    title: "Auto Chart Patterns [Trendoscope®] (Triangles · Biseaux · Canaux · ZigZag)",
    summary:
      "Scanner géométrique multi-échelles inspiré de Trendoscope® détectant et traçant automatiquement les 13 figures chartistes classiques (Canaux parallèles, Biseaux contractants/élargis et Triangles symétriques, ascendants ou descendants) à partir de jusqu'à 4 ZigZags hiérarchiques.",
    why:
      "Objectiver la reconnaissance des figures chartistes sans biais visuel grâce à des critères mathématiques stricts (ratio Fibonacci temporel 0,382, tolérance d'alignement des pivots, confinement des clôtures et non-chevauchement).",
    how:
      "1) Calcule les pivots alternés Haut/Bas sur 1 à 4 longueurs ZigZag (`8`, `13`, `21`, `34`) puis élève récursivement l'échelle (`nextLevel()`) pour capter aussi les figures de moyen/long terme. 2) Sur chaque séquence de 5 ou 6 pivots confirmés (zéro repaint par défaut), ajuste les droites haute et basse par régression/alignement dans la tolérance `errorThreshold %` et vérifie le ratio de durée entre jambes (`0,382 ↔ 2,618`). 3) Classe la dynamique (`Parallèle`, `Contractante`, `Élargie`) et les pentes (`flatThreshold %`) parmi les 13 figures.",
    formula:
      "|Pivot − Droite| ≤ errorRatio × Hauteur · Ratio jambes ∈ [0,382 ; 2,618] · Plat si |ΔDroite| ≤ flatRatio × Hauteur",
    interpretation:
      "• `Triangle Ascendant` / `Biseau Descendant` : compression à biais statistiquement haussier — surveillez la cassure en clôture de la borne supérieure.\n• `Triangle Descendant` / `Biseau Ascendant` : compression à biais baissier — surveillez la rupture du support.\n• `Canal Ascendant / Descendant / Horizontal` : trading de range entre bornes ou accélération sur sortie du canal.",
    pitfalls:
      "Une figure chartiste donne un cadre d'asymétrie mais n'anticipe pas seule la cassure : attendez une clôture franche hors des bornes (idéalement avec volume ou `BOS` SMC) et gardez `Temps réel (Repaint)` décoché pour éviter les pivots non confirmés.",
  },

  candlestick_patterns: {
    title: "Figures de Chandeliers Japonais (Hybride Pine repo32 + technicalindicators)",
    summary:
      "Détecteur complet de figures de retournement et de continuation en chandeliers japonais combinant les 15 formules Pine Script v6 de `repo32` et les détecteurs institutionnels de la librairie `technicalindicators` (25 figures couvertes).",
    why:
      "Repérer instantanément les réactions acheteuses ou vendeuses sur niveaux clés (Order Blocks, supports/résistances, bornes de canal) sans scruter manuellement chaque bougie.",
    how:
      "En mode `Hybrid` (par défaut), exécute simultanément : 1) les 15 règles exactes de `repo32` contextualisées par la tendance sur `trendBars` barres (`Doji`, `Avalement`, `Harami`, `Pénétrante`, `Ceinture`, `Kicker`, `Pendu`, `Étoile du Matin / du Soir`, `Étoile Filante`, `Marteau`, `Marteau Inversé`) ; 2) les figures multi-bougies complémentaires de `technicalindicators` (`3 Soldats Blancs`, `3 Corbeaux Noirs`, `Couverture en Nuage Noir`, `Bébé Abandonné`, `Sommet / Creux en Pince`, `Marubozu`, `Doji Libellule / Pierre Tombale`). Un filtre d'anti-chevauchement priorise automatiquement les figures majeures au dézoom.",
    formula:
      "Doji : |O − C| ≤ dojiSize × (H − L) · Tendance : comparaison Open_t vs Open_{t − trendBars} · Priorisation par force multi-bougies",
    interpretation:
      "• Flèche verte sous bougie (`Avalement Haussier`, `Étoile du Matin`, `3 Soldats Blancs`, `Pénétrante`, `Kicker`) : reprise acheteuse — pertinente sur support ou en zone `Discount`.\n• Flèche rouge sur bougie (`Avalement Baissier`, `Étoile du Soir`, `3 Corbeaux Noirs`, `Étoile Filante`, `Pendu`) : rejet vendeur — pertinent sous résistance ou en zone `Premium`.\n• `×` (`Doji`) et `◆` (`M` Marteau / `MI` Marteau Inversé) : indécision ou mèche d'absorption demandant confirmation sur la bougie suivante.",
    pitfalls:
      "Un chandelier isolé au milieu d'un range sans structure a peu de valeur prédictive : désactivez `Doji & Marteaux` dans l'engrenage si vous souhaitez ne conserver que les figures directionnelles fortes.",
  },

  buy_levels: {
    title: "Zones d'Achat, Retracements Fibonacci & Stop-Loss ATR",
    summary:
      "Calcule et trace automatiquement 3 zones d'achat hiérarchisées (Repli court terme, Support intermédiaire, Valeur profonde), un Stop-Loss calibré par l'ATR(14), les objectifs 2R / 3R, les retracements Fibonacci (38,2 % / 50 % / 61,8 %) et les supports/résistances pivots.",
    why:
      "Passer instantanément de l'analyse technique à un plan d'exécution chiffré (zones d'entrée, niveau d'invalidation et ratio Risque/Rendement) identique à celui utilisé par Hermes Agent.",
    how:
      "1) Détecte les pivots locaux sur 5 et 12 barres (260 dernières barres) puis regroupe les niveaux proches (<= 1,5 %). 2) Calcule les retracements Fibonacci sur la fenêtre configurable (défaut 120 barres), les MM clés (EMA20/50, SMA20/50/200), Bollinger et Supertrend. 3) Synthétise 3 bandes d'entrée calibrées sur l'ATR(14), place le Stop-Loss sous le support clé ou à -k×ATR, et projette les cibles TP 2R et TP 3R.",
    formula:
      "Zone = Confluence ± max(0,35×ATR14, 0,8%) · SL = min(Support − 0,5×ATR14, Entrée − k×ATR14) · TP 2R/3R = Entrée + 2×R / 3×R",
    interpretation:
      "• Bandes vertes/bleues (Zones 1, 2, 3) : paliers d'accumulation progressifs selon la profondeur du repli.\n• Ligne rouge (SL ATR) : seuil d'invalidation statistique ajusté à la volatilité du titre.\n• Lignes ambre (TP 2R / TP 3R) : objectifs asymétriques garantissant un ratio Risque/Rendement ≥ 2.",
    pitfalls:
      "Les zones sont purement techniques et ne remplacent pas la vérification de la tendance de fond (ex. tendance baissière sous SMA200) ni des fondamentaux / annonces de résultats.",
  },

  sr_channels: {
    title: "Support Resistance Channels (SRchannel — LonesomeTheBlue)",
    summary:
      "Détecte automatiquement les zones horizontales de supports et résistances les plus testées du marché en regroupant les pivots symétriques dans des canaux de largeur bornée, et signale les cassures franches.",
    why:
      "Remplacer le tracé subjectif des lignes horizontales par des zones objectives classées par force (nombre de pivots + nombre de touches High/Low) afin d'identifier les niveaux institutionnels où le prix réagit.",
    how:
      "1) Détecte les Pivot Highs / Pivot Lows sur fenêtre symétrique `prd` (confirmés sans look-ahead bias). 2) Conserve les pivots de la fenêtre `loopback`. 3) Regroupe les pivots proches dans la largeur maximale `channelW %` de l'amplitude sur 300 bougies. 4) Attribue +20 par pivot inclus et +1 par bougie touchant le canal, puis sélectionne gloutonnement les `maxNumSr` canaux non chevauchants les plus forts. 5) Signale une cassure (`R↑` / `S↓`) uniquement lorsque la clôture sort de tout canal actif.",
    formula: "Force = 20 × NbPivots + NbTouches(loopback) · Largeur max = (Max300 − Min300) × channelW %",
    interpretation:
      "• Zone rouge au-dessus du cours (`R1..Rn`) : résistance active ; plus la force est élevée, plus la zone est difficile à franchir.\n• Zone verte sous le cours (`S1..Sn`) : support actif servant de point d'appui ou de repère de Stop-Loss.\n• Zone neutre (`SR`) : le cours évolue à l'intérieur du canal.\n• Marqueurs `R↑` (cassure haussière) et `S↓` (cassure baissière) : sortie franche d'un niveau majeur.",
    pitfalls:
      "Une largeur maximale trop élevée fusionne des zones distinctes en larges bandes imprécises ; une période `prd` trop courte multiplie les pivots mineurs. Combinez les cassures `R↑` avec le volume ou un filtre de tendance (SuperTrend+).",
  },

  turtle_revelio: {
    title: "Turtle Breakout — Revelio (Canaux Donchian + Stop ATR & Day-Trading NY)",
    summary:
      "Système de suivi de tendance Long-only inspiré des Tortues : entrée sur cassure du plus haut des N journées complètes (défaut 20), Stop Loss fixe à `atrMult × ATR` et sortie suiveuse sur le plus bas des M journées complètes (défaut 10).",
    why:
      "Capturer les grandes tendances directionnelles avec une discipline mécanique d'entrée, de risque initial (ATR de Wilder) et de sortie suiveuse, tout en gérant automatiquement le rollover 17:00 New York et les coupures day-trading sur bougies intraday.",
    how:
      "1) Sur bougies intraday, agrège des journées complètes 17:00 → 17:00 heure de New York (avec DST automatique) et ignore la première journée incomplète ; sur bougies journalières/hebdo, chaque bougie constitue une session complète. 2) Trace le plus haut des N sessions (`Turtle H`, bleu pointillé) et le plus bas des M sessions (`Turtle L`, ambre pointillé). 3) À la cassure haussière (`TB+`), fixe le stop initial à `max(entrée, open) − atrMult × ATR` puis suit `max(stop, Turtle L)` (`Turtle Stop`, rouge). 4) En mode Day-Trading intraday, clôture à 16:30 NY, ré-entre dès 18:00 NY (`TB↻`) si le signal reste actif et reste flat le week-end.",
    formula: "Entrée : High > Max_N(High) · Stop actif = max(max(Entrée, Open) − k × ATR(Wilder), Min_M(Low))",
    interpretation:
      "• `TB+` (flèche verte) : cassure haussière confirmée, début de position longue avec zone ombrée jusqu'au stop actif.\n• Ligne rouge `Turtle Stop` : niveau de sortie actif (Stop Loss fixe au départ, puis relevé automatiquement par le plus bas M jours).\n• `TB✕` (flèche rouge) : sortie définitive du signal ; `16:30` / `TB↻` : coupure et ré-entrée programmées en mode Day-Trading NY.",
    pitfalls:
      "Système Long-only à faible taux de réussite sur marchés sans tendance (faux breakouts) : sa rentabilité repose sur la capture de quelques mouvements amples où la sortie suiveuse laisse courir les gains.",
  },

  laguerre_rsi: {
    title: "Laguerre RSI — Oscillateur réactif (John Ehlers / Kıvanç Özbilgiç)",
    summary:
      "Oscillateur borné entre 0 et 100 utilisant un filtre de Laguerre à 4 étages pour réduire fortement le retard (lag) par rapport au RSI classique tout en lissant le bruit.",
    why:
      "Identifier très tôt les sorties de survente (20) et de surachat (80) afin de synchroniser les entrées sur repli dans une tendance déjà établie.",
    how:
      "Applique 4 filtres récursifs de Laguerre (`L0` à `L3`) gouvernés par `γ = 1 − α` (`α = 0,2` par défaut). Somme les écarts positifs (`CU`) et négatifs (`CD`) entre étages consécutifs puis normalise `100 × CU / (CU + CD)`. Un signal d'achat (`A`) se déclenche au croisement haussier de 20, un signal de vente (`V`) au croisement baissier de 80.",
    formula: "LaRSI = 100 × CU / (CU + CD), avec L0..L3 filtres récursifs de paramètre γ = 1 − α",
    interpretation:
      "• Croisement à la hausse au-dessus de 20 (`A`) : sortie de survente / reprise haussière rapide.\n• Croisement à la baisse sous 80 (`V`) : sortie de surachat / essoufflement.\n• En tendance forte, la courbe peut rester collée près de 100 (ou 0) : attendez un croisement confirmé par la tendance de fond (ex. SuperTrend+).",
    pitfalls:
      "Un `α` trop élevé rend l'oscillateur nerveux et multiplie les allers-retours ; un `α` trop bas introduit davantage de latence.",
  },

  wae: {
    title: "Waddah Attar Explosion (WAE v2 avec DeadZone ATR)",
    summary:
      "Détecteur d'explosions de volatilité et de momentum comparant l'accélération du MACD à la largeur des Bandes de Bollinger et à une zone morte ATR.",
    why:
      "Filtrer les phases de marché plat où les indicateurs de tendance échouent et ne valider une impulsion que lorsqu'elle franchit simultanément la ligne d'explosion (Bollinger) et le bruit de fond (DeadZone ATR).",
    how:
      "Calcule la dérivée première du MACD amplifiée (`t1 = (MACD_t − MACD_{t−1}) × Sensibilité`), scindée en barres haussières (vertes) et baissières (rouges). Trace la ligne d'explosion `2 × Mult × σ_pop(Clôture, N)` (ambre) et la DeadZone `RMA(TR, 100) × 3,7` (bleu pointillé). Les barres deviennent vives lorsqu'elles dépassent les deux seuils en accélérant.",
    formula: "t1 = (MACD_t − MACD_{t−1}) × S · Explosion = 2 × Mult × σ_pop(N) · DeadZone = 3,7 × RMA(TR, 100)",
    interpretation:
      "• Barre verte vive au-dessus de l'Explosion ET de la DeadZone : poussée haussière explosive validée.\n• Barre rouge vive au-dessus des deux lignes : accélération baissière validée.\n• Barres sous la DeadZone : marché en sommeil / bruit statistique, éviter d'initier des breakouts.",
    pitfalls:
      "La DeadZone par défaut utilise un ATR sur 100 barres : assurez-vous d'afficher un horizon comportant plus de 100 bougies pour voir la ligne DeadZone apparaître.",
  },

  sqzmom_lb: {
    title: "Squeeze Momentum Indicator (LazyBear / SQZMOM_LB)",
    summary:
      "Version fidèle au script Pine Script de LazyBear combinant détection de compression Bollinger/Keltner (points sur la ligne zéro) et histogramme de momentum par régression linéaire à 4 couleurs.",
    why:
      "Repérer les phases de compression de volatilité ('Squeeze ON') puis la libération directionnelle ('Squeeze OFF') avec lecture immédiate de l'accélération ou décélération du momentum.",
    how:
      "Compare les Bandes de Bollinger (`σ` population `ddof=0`) aux Canaux de Keltner (True Range ou Haut−Bas). En mode LazyBear strict (par défaut), reproduit exactement la formule TradingView (`dev = multKC × stdev`). Calcule le momentum via `linreg(Clôture − moy(DonchianMid, SMA), N, 0)`.",
    formula: "Val = linreg(Clôture − ((HH + LL)/2 + SMA)/2, N, 0) · Squeeze ON si BB ⊂ KC",
    interpretation:
      "• Points noirs (blancs en thème sombre) sur zéro : compression active (`Squeeze ON`).\n• Points gris : libération (`Squeeze OFF`) — recherchez un histogramme vert clair (`lime`, hausse qui accélère) ou rouge vif (`red`, baisse qui accélère).\n• Vert foncé / bordeaux : le momentum ralentit (prise de profits / prudence).",
    pitfalls:
      "Ne confondez pas le mode LazyBear strict (`dev = multKC × stdev`) avec le TTM Squeeze classique (`2σ`) : vous pouvez basculer l'option dans l'engrenage pour comparer les deux.",
  },
};

/**
 * Alias de recherche reliant toutes les clés techniques du Screener, de la Watchlist,
 * des Dossiers et des libellés UI vers leur fiche pédagogique canonique.
 */
export const TECHNICAL_INDICATORS_ALIASES: Record<string, string> = {
  // Moyennes mobiles & Dossier
  mma20: "sma20",
  mma50: "sma50",
  mma150: "sma150",
  mma200: "sma200",
  "sma 20": "sma20",
  "sma 50": "sma50",
  "sma 150": "sma150",
  "sma 200": "sma200",
  "ema 20": "ema20",
  "ema 50": "ema50",
  "vs sma50": "dist_sma50_pct",
  "vs sma200": "dist_sma200_pct",
  "écart sma 50": "dist_sma50_pct",
  "écart sma 200": "dist_sma200_pct",
  "sma 50/200": "sma_golden_cross",
  "tendance sma 50/200": "sma_golden_cross",
  "pente sma 200 sur 1m": "sma200_slope_20d_pct",

  // Oscillateurs & signaux Screener / Watchlist
  rsi_14: "rsi",
  "rsi 14": "rsi",
  "rsi (14)": "rsi",
  macd_line: "macd",
  macd_signal: "macd",
  "macd hist": "macd_hist",
  "macd histogramme": "macd_hist",
  "macd cross": "macd_cross",
  "croisement macd": "macd_cross",
  stoch_k: "stoch",
  "stoch %k": "stoch",
  "stochastique %k": "stoch",
  roc_12: "roc",
  "roc 12": "roc",
  adx_14: "adx",
  "adx 14": "adx",
  "adx (14)": "adx",
  supertrend_dir: "supertrend",
  "supertrend (10, 3)": "supertrend",
  "boll %b": "boll_pct_b",
  "bollinger %b": "boll_pct_b",
  "boll larg.": "boll_width_pct",
  "largeur bollinger": "boll_width_pct",
  "atr %": "atr_pct",
  "volatilité atr": "atr_pct",
  "vol. rel.": "rel_volume_20d",
  "volume relatif": "rel_volume_20d",

  // IsoPressure (sous-courbes pointent vers la fiche complète ou leur signal dédié)
  isopressure_raw: "isopressure",
  isopressure_p5: "isopressure",
  isopressure_p20: "isopressure",
  isopressure_p50: "isopressure",
  isopressure_p100: "isopressure",
  isopressure_p200: "isopressure",
  "iso 5": "isopressure",
  "iso 20": "isopressure",
  "iso 50": "isopressure",
  "iso 20/50": "isopressure_20_50_diff",
  "isop 20/50": "isopressure_20_50_dir",
  "isop Δ20-50": "isopressure_20_50_diff",
  "isop x20/50": "isopressure_20_50_cross",
  "isop x5/20": "isopressure_5_20_cross",
  "isop brut": "isopressure",
  "isop 5": "isopressure",
  "isop 20": "isopressure",
  "isop 50": "isopressure",
  "isop 100": "isopressure",
  "isop 200": "isopressure",

  // Nouveaux indicateurs Quant / Weinstein / Minervini / Pivots / Microstructure
  weinstein_stage: "weinstein",
  "phase de weinstein": "weinstein",
  "weinstein (30s)": "weinstein",
  mansfield_rs: "mansfield",
  "mansfield relative strength": "mansfield",
  "mansfield rs": "mansfield",
  minervini_7_rules: "minervini",
  "minervini structure prix": "minervini",
  "minervini trend template": "minervini_score",
  atr_ratio_5_60: "atr_ratio",
  "ratio atr(5) / atr(60)": "atr_ratio",
  "atr 5/60": "atr_ratio",
  frog_in_pan_id: "frog_id",
  "frog-in-the-pan id": "frog_id",
  "frog id": "frog_id",
  amihud_illiq: "amihud",
  "illiquidité d'amihud": "amihud",
  earnings_surprise_pct: "eps_surprise",
  "surprise bpa trim.": "eps_surprise",

  // Indicateurs Pro Pine Script v5
  "supertrend+": "supertrend_plus",
  "supertrend plus": "supertrend_plus",
  larsi: "laguerre_rsi",
  "laguerre rsi": "laguerre_rsi",
  "waddah attar explosion": "wae",
  "wae v2": "wae",
  "squeeze momentum": "sqzmom_lb",
  "squeeze momentum lb": "sqzmom_lb",
  "sqzmom lb": "sqzmom_lb",
  srchannel: "sr_channels",
  "sr channels": "sr_channels",
  "s/r channels": "sr_channels",
  "support resistance channels": "sr_channels",
  "turtle breakout": "turtle_revelio",
  "turtle breakout revelio": "turtle_revelio",
  revelio: "turtle_revelio",
  smc: "smc_luxalgo",
  "smc luxalgo": "smc_luxalgo",
  "smart money": "smc_luxalgo",
  "smart money concepts": "smc_luxalgo",
  luxalgo: "smc_luxalgo",
  "order blocks": "smc_luxalgo",
  "order block": "smc_luxalgo",
  "fair value gap": "smc_luxalgo",
  "fair value gaps": "smc_luxalgo",
  fvg: "smc_luxalgo",
  choch: "smc_luxalgo",
  bos: "smc_luxalgo",
  "auto chart patterns": "acp_trendoscope",
  trendoscope: "acp_trendoscope",
  "chart patterns": "acp_trendoscope",
  "figures chartistes": "acp_trendoscope",
  triangles: "acp_trendoscope",
  wedges: "acp_trendoscope",
  biseaux: "acp_trendoscope",
  "zones d'achat": "buy_levels",
  "niveaux d'achat": "buy_levels",
  "buy levels": "buy_levels",
  "stop atr": "buy_levels",
  "candlestick patterns": "candlestick_patterns",
  candlesticks: "candlestick_patterns",
  chandeliers: "candlestick_patterns",
  "chandeliers japonais": "candlestick_patterns",
  doji: "candlestick_patterns",
  engulfing: "candlestick_patterns",
  avalement: "candlestick_patterns",

  // Canaux de volatilité & régression
  "keltner channels": "keltner",
  "canaux de keltner": "keltner",
  "canal de keltner": "keltner",
  "donchian channels": "donchian",
  "canal de donchian": "donchian",
  "canaux de donchian": "donchian",
  "standard deviation channel": "std_dev_channel",
  "stddev channel": "std_dev_channel",
  "linear regression channel": "std_dev_channel",
  "canal de régression linéaire": "std_dev_channel",
  "log regression channel": "log_reg_channel",
  "logarithmic regression channel": "log_reg_channel",
  "canal de régression logarithmique": "log_reg_channel",

  // Ichimoku Kinko Hyo
  ichimoku: "ichimoku",
  ishimoku: "ichimoku",
  "ichimoku kinko hyo": "ichimoku",
  "nuage ichimoku": "ichimoku",
  kumo: "ichimoku",
  tenkan: "ichimoku",
  kijun: "ichimoku",
  chikou: "ichimoku",
  "senkou span": "ichimoku",

  // MFI & Divergences Multi-Oscillateurs
  mfi_14: "mfi",
  "money flow": "mfi",
  "money flow index": "mfi",
  divergence: "divergences",
  "divergence positive": "divergences",
  "divergence negative": "divergences",
  "divergence haussiere": "divergences",
  "divergence baissiere": "divergences",
  "divergence cachee": "divergences",
  "hidden divergence": "divergences",
  "bullish divergence": "divergences",
  "bearish divergence": "divergences",
  "rsi divergence": "rsi_div",
  "macd divergence": "macd_div",
  "div+": "div_bull_count",
  "div-": "div_bear_count",
};

/**
 * Construit une fiche pédagogique structurée pour un indicateur personnalisé créé par l'utilisateur.
 */
export function buildCustomIndicatorHelpDefinition(ind: {
  name: string;
  pane: "overlay" | "oscillator";
  formula: string;
  guide_lines?: ReadonlyArray<{ value: number; label?: string }>;
}): FinanceTermDefinition {
  const isOverlay = ind.pane === "overlay";
  const guidesText =
    ind.guide_lines && ind.guide_lines.length > 0
      ? ` Repères configurés : ${ind.guide_lines
          .map(g => (g.label ? `${g.label} (${g.value})` : String(g.value)))
          .join(" · ")}.`
      : "";
  return {
    title: `${ind.name} — Indicateur personnalisé`,
    summary: isOverlay
      ? "Indicateur technique sur mesure superposé directement à l'échelle du cours."
      : "Oscillateur technique sur mesure calculé dans un sous-panneau dédié.",
    why: isOverlay
      ? "Tester et visualiser vos propres moyennes, enveloppes ou seuils dynamiques de prix directement sur les bougies sans dépendre d'un indicateur figé."
      : "Isoler un ratio, un écart de vitesse ou une combinaison mathématique d'indicateurs sur sa propre échelle verticale.",
    how:
      "Évalué barre par barre côté navigateur à partir des séries OHLCV (`open`, `high`, `low`, `close`, `volume`) et des fonctions techniques intégrées (`sma`, `ema`, `rsi`, `atr`, `roc`, etc.).",
    formula: ind.formula,
    interpretation: isOverlay
      ? `Comparez la position du cours vis-à-vis de la courbe « ${ind.name} » (support en hausse, résistance en baisse) et activez si besoin le remplissage de zone via l'engrenage.${guidesText}`
      : `Observez la pente, les passages de seuils clés et les divergences entre « ${ind.name} » et le cours.${guidesText}`,
    pitfalls:
      "Vérifiez que la formule n'utilise que des données passées ou courantes et dispose d'assez de barres pour sa période de chauffe.",
  };
}
