/** Guide pédagogique complet (Ce que c'est, Formule, Interprétation, Regard des grands investisseurs, Vigilance). */

export type UncleStockTermGuide = {
  what: string;
  interpret: string;
  masters?: string;
  watch?: string;
  formula?: string;
};

export const UNCLE_STOCK_TERM_GUIDES: Record<string, UncleStockTermGuide> = {
  // ===========================================================================
  // INCOME STATEMENT (Compte de résultat)
  // ===========================================================================
  us_inc_revenue: {
    what: "Chiffre d'affaires total facturé par l'entreprise sur la période au titre de ses activités principales (ventes de biens ou services, hors taxes).",
    interpret: "Première ligne du compte de résultat (« top line »). Une croissance régulière et organique reflète une demande solide et un pouvoir de fixation des prix (pricing power).",
    masters: "Peter Lynch recherche une croissance du CA régulière et compréhensible (10–20 % pour les « Stalwarts » et « Fast Growers »). Philip Fisher et Terry Smith privilégient la croissance organique par les volumes et le pricing power plutôt que par les acquisitions.",
    watch: "Vérifier si la croissance est organique ou tirée par des acquisitions, des effets de change ou des hausses de prix ponctuelles.",
  },
  us_inc_cor: {
    what: "Coûts directement liés à la production des biens ou services vendus (matières premières, main-d'œuvre directe, énergie, coûts d'hébergement).",
    interpret: "Plus ce poste progresse lentement par rapport au chiffre d'affaires, plus l'entreprise bénéficie d'économies d'échelle ou de pouvoir de négociation fournisseurs.",
    masters: "Warren Buffett surveille la stabilité du coût des ventes sur 10 ans : une entreprise dotée d'un moat absorbe l'inflation des intrants sans écraser sa marge.",
  },
  us_inc_gp: {
    what: "Marge brute dégagée après déduction des coûts directs de production, avant frais généraux, R&D et impôts.",
    formula: "Revenue − Cost of Revenue",
    interpret: "Indicateur clé de l'avantage concurrentiel (moat). Une marge brute élevée (> 40 % dans l'industrie/logiciel) et stable offre un coussin confortable pour absorber les chocs.",
    masters: "Warren Buffett considère qu'une marge brute durablement > 40 % est l'un des meilleurs signes d'un avantage concurrentiel durable (sous 20 %, la concurrence est souvent féroce). Terry Smith exige des marges brutes élevées pour résister à l'inflation.",
    watch: "Une érosion progressive de la marge brute signale souvent une pression concurrentielle ou une inflation des intrants mal répercutée.",
  },
  us_inc_rnd: {
    what: "Dépenses de Recherche & Développement consacrées à la conception de nouveaux produits, brevets ou procédés.",
    interpret: "Investissement clé pour la compétitivité future dans la tech, la pharma ou la chimie de spécialité. Un budget R&D discipliné et productif soutient la croissance long terme.",
    masters: "Warren Buffett se méfie des entreprises obligées de dépenser massivement en R&D juste pour ne pas être dépassées (avantage technologique fragile). À l'inverse, Philip Fisher et Peter Lynch apprécient une R&D productive qui se traduit par des produits rentables.",
  },
  us_inc_sga: {
    what: "Frais commerciaux, marketing, généraux et administratifs (salaires siège, force de vente, publicité, loyers).",
    interpret: "Un ratio SG&A / CA qui diminue au fil du temps révèle un bon levier opérationnel et une discipline sur les coûts fixes.",
    masters: "Warren Buffett recherche des frais SG&A inférieurs à 30 % de la marge brute (signe d'un produit qui se vend presque tout seul sans guerre marketing permanente).",
  },
  us_inc_opex: {
    what: "Total des charges d'exploitation (R&D, SG&A et autres frais opérationnels) nécessaires pour faire tourner l'entreprise au quotidien.",
    interpret: "À comparer à la marge brute : si OpEx croît moins vite que Gross Profit, la marge opérationnelle s'améliore mécaniquement.",
    masters: "Charlie Munger valorise les entreprises capables de croître sans gonfler proportionnellement leurs coûts fixes (effet de levier opérationnel).",
  },
  us_inc_oi: {
    what: "Résultat d'exploitation (Operating Income) généré par le cœur de métier avant structure financière (intérêts) et fiscalité.",
    formula: "Gross Profit − OpEx",
    interpret: "Mesure la rentabilité intrinsèque du modèle économique, indépendamment de l'endettement. Une croissance régulière de l'OI est un marqueur de qualité.",
    masters: "Joel Greenblatt et Warren Buffett regardent le résultat d'exploitation (avant effets financiers/fiscaux) pour juger la vraie force du métier et calculer le rendement opérationnel (EBIT / EV).",
  },
  us_inc_adj_oi: {
    what: "Résultat d'exploitation retraité (neutralisant notamment les éléments non récurrents ou l'amortissement de R&D capitalisée).",
    interpret: "Permet de juger la capacité bénéficiaire récurrente sans le bruit comptable d'éléments exceptionnels.",
  },
  us_inc_other: {
    what: "Solde net des autres produits et charges hors exploitation courante (cessions d'actifs, effets de change financiers, dépréciations ponctuelles).",
    interpret: "Doit rester marginal. Des charges « exceptionnelles » qui reviennent chaque année sont en réalité récurrentes et doivent alerter.",
    masters: "Benjamin Graham et Warren Buffett écartent systématiquement les profits exceptionnels de la capacité bénéficiaire, mais gardent un œil critique sur les « charges non récurrentes » répétitives.",
  },
  us_inc_ebitda: {
    what: "Excédent brut d'exploitation avant intérêts, impôts, dépréciations et amortissements.",
    formula: "EBIT + Depreciation & Amortization",
    interpret: "Proxy de génération de cash opérationnel avant CAPEX, très utilisé pour comparer des sociétés d'un même secteur (EV/EBITDA, Dette nette/EBITDA).",
    masters: "Charlie Munger et Warren Buffett critiquent vivement l'EBITDA (célèbre formule : « la fée des dents paie-t-elle le CAPEX ? »). Ils préfèrent l'EBIT, le FCF ou les Owner Earnings.",
    watch: "Ne tient pas compte des investissements (CAPEX) indispensables au maintien de l'outil industriel : toujours croiser avec le FCF.",
  },
  us_inc_ebita: {
    what: "Résultat opérationnel avant intérêts, impôts et amortissement des actifs incorporels acquis (mais après dépréciation des actifs corporels).",
    interpret: "Plus réaliste que l'EBITDA dans l'industrie car il intègre l'usure réelle des équipements (dépréciation), tout en neutralisant les amortissements comptables d'acquisitions.",
    masters: "Warren Buffett utilise régulièrement l'EBITA pour évaluer les filiales acquises de Berkshire Hathaway (en excluant l'amortissement comptable pur des incorporels d'acquisition).",
  },
  us_inc_adj_ebit: {
    what: "EBIT ajusté des éléments exceptionnels et retraitements analytiques.",
    interpret: "Sert à évaluer la rentabilité opérationnelle normalisée sur plusieurs cycles.",
  },
  us_inc_ebit: {
    what: "Résultat avant intérêts et impôts (Earnings Before Interest and Taxes), très proche du résultat d'exploitation.",
    interpret: "Base de calcul du ROCE et de la couverture des intérêts (EBIT / Charges d'intérêts). Un ratio EBIT / Intérêts > 5× est confortable.",
    masters: "Joel Greenblatt place l'EBIT au cœur de sa Formule Magique (`EBIT / EV` et `EBIT / Capital engagé`) pour comparer équitablement toutes les entreprises quelle que soit leur dette.",
  },
  us_inc_int: {
    what: "Charges d'intérêts payées sur la dette financière (obligations, emprunts bancaires, loyers IFRS 16).",
    interpret: "À rapporter à l'EBIT : si les intérêts absorbent plus de 25–30 % de l'EBIT, le levier financier devient risqué en cas de remontée des taux ou de ralentissement.",
    masters: "Warren Buffett privilégie les sociétés dont les charges d'intérêts représentent moins de 15 % du résultat d'exploitation (couverture > 6–7×).",
  },
  us_inc_oiai: {
    what: "Résultat d'exploitation après déduction des charges d'intérêts financières (Operating Income After Interest).",
    interpret: "Montre ce qu'il reste de la performance opérationnelle une fois les créanciers rémunérés, avant impôt.",
  },
  us_inc_adj_oiai: {
    what: "Résultat d'exploitation ajusté après charges d'intérêts.",
    interpret: "Utile pour comparer la rentabilité normalisée après coût de la dette d'une année sur l'autre.",
  },
  us_inc_ebt: {
    what: "Résultat avant impôt (Earnings Before Tax), incluant le résultat d'exploitation, le résultat financier et les éléments hors exploitation.",
    interpret: "Base fiscale de l'entreprise. Sa progression doit idéalement suivre celle du résultat d'exploitation.",
    masters: "Warren Buffett aime comparer la valorisation directement au bénéfice avant impôt (Earnings Before Tax) pour raisonner comme un acquéreur d'entreprise entière.",
  },
  us_inc_tax: {
    what: "Charge d'impôt sur les sociétés comptabilisée sur la période (impôts exigibles + impôts différés).",
    interpret: "À mettre en regard du résultat avant impôt pour vérifier si le taux effectif est cohérent avec la géographie fiscale du groupe.",
  },
  us_inc_tax_rate: {
    what: "Taux d'imposition effectif payé par l'entreprise sur son bénéfice avant impôt.",
    formula: "Income Tax Expense ÷ EBT",
    interpret: "En général entre 20 % et 28 % pour les groupes européens/US. Un taux anormalement bas (< 15 %) peut être temporaire (crédits d'impôt, reports déficitaires).",
  },
  us_inc_nopat: {
    what: "Résultat d'exploitation net d'impôt (Net Operating Profit After Tax) : bénéfice théorique de l'entreprise si elle n'avait aucune dette.",
    formula: "Operating Income × (1 − Tax Rate)",
    interpret: "Numérateur du ROIC (`NOPAT / Invested Capital`). Permet de mesurer la création de valeur purement opérationnelle.",
    masters: "Michael Mauboussin et Terry Smith utilisent le NOPAT pour calculer le vrai ROIC et vérifier si la croissance crée ou détruit de la valeur par rapport au coût du capital (WACC).",
  },
  us_inc_eva: {
    what: "Valeur économique ajoutée (Economic Value Added) : surplus de bénéfice opérationnel net après rémunération du coût du capital (WACC).",
    formula: "NOPAT − (Capital Employed × WACC)",
    interpret: "EVA > 0 signifie que l'entreprise crée réellement de la richesse au-delà du rendement exigé par ses financeurs ; EVA < 0 signifie destruction de valeur.",
    masters: "Reflète le principe de Charlie Munger : croître avec un rendement inférieur au coût du capital détruit de la valeur actionnariale.",
  },
  us_inc_norm_oiat: {
    what: "Résultat d'exploitation normalisé après impôt.",
    interpret: "Lisse les à-coups fiscaux ou exceptionnels pour estimer la capacité bénéficiaire récurrente.",
  },
  us_inc_adj_iat: {
    what: "Résultat ajusté après impôt (Adjusted Income After Tax).",
    interpret: "Mesure la profitabilité nette retraitée avant intérêts minoritaires.",
  },
  us_inc_adj_earn: {
    what: "Bénéfices ajustés disponibles pour les actionnaires ordinaires.",
    interpret: "Utile pour comparer avec le bénéfice net comptable (GAAP/IFRS) : un écart chronique important mérite vigilance.",
  },
  us_inc_iat: {
    what: "Résultat net issu des activités poursuivies (Income After Tax), avant activités abandonnées et intérêts minoritaires.",
    interpret: "Point de départ du tableau des flux de trésorerie (Cash Flow) dans la méthode indirecte.",
  },
  us_inc_disc: {
    what: "Résultat net provenant d'activités cédées ou en cours d'abandon.",
    interpret: "Élément non récurrent : ne doit pas être extrapolé dans une valorisation long terme.",
  },
  us_inc_consol: {
    what: "Résultat net total du groupe consolidé, incluant la part revenant aux actionnaires minoritaires des filiales.",
    interpret: "Reflète le profit global généré par l'ensemble du périmètre consolidé.",
  },
  us_inc_nci: {
    what: "Quote-part du résultat net revenant aux actionnaires minoritaires des filiales non détenues à 100 %.",
    interpret: "Un montant négatif vient en déduction du résultat consolidé pour obtenir la part revenant réellement aux actionnaires de la maison-mère.",
  },
  us_inc_ni: {
    what: "Résultat net part du groupe (bottom line) : bénéfice final revenant aux actionnaires après toutes charges, intérêts, impôts et minoritaires.",
    interpret: "À comparer avec le Free Cash Flow : un bénéfice net durablement supérieur au FCF peut indiquer une qualité de résultats faible (accruals).",
    masters: "Warren Buffett recherche une marge nette > 15–20 % en tendance haussière sur 10 ans. Benjamin Graham exigeait 10 années consécutives sans perte pour les investisseurs défensifs.",
  },
  us_inc_eps: {
    what: "Bénéfice par action dilué (EPS) : résultat net divisé par le nombre moyen d'actions diluées (incluant stock-options/obligations convertibles).",
    formula: "Net Income ÷ WASO",
    interpret: "C'est la croissance du BPA — et non celle du bénéfice total — qui crée de la valeur par action. Les rachats d'actions accélèrent le BPA, la dilution le freine.",
    masters: "Peter Lynch trace le cours de Bourse face à la courbe des bénéfices par action : sur le long terme, le cours finit toujours par suivre le BPA. Benjamin Graham exigeait au moins +33 % de croissance du BPA sur 10 ans.",
  },
  us_inc_eps_growth: {
    what: "Variation annuelle (YoY) du bénéfice par action dilué en pourcentage.",
    interpret: "Une croissance régulière à deux chiffres soutient généralement des multiples de valorisation plus élevés.",
    masters: "Peter Lynch classe les sociétés selon ce chiffre : Slow Growers (< 5 %), Stalwarts (10–12 %), Fast Growers (15–25 %).",
  },
  us_inc_eps_surp: {
    what: "Écart en pourcentage entre le BPA publié par l'entreprise et le consensus des analystes.",
    interpret: "Des surprises positives répétées indiquent souvent une direction prudente dans sa guidance et une dynamique opérationnelle favorable.",
  },
  us_inc_waso: {
    what: "Nombre moyen pondéré d'actions diluées en circulation sur la période (Weighted Average Shares Outstanding).",
    interpret: "Un nombre d'actions en baisse (rachats d'actions) est relutif pour l'actionnaire ; une hausse régulière signale une dilution (augmentations de capital ou SBC élevées).",
    masters: "Warren Buffett et Peter Lynch adorent voir le nombre d'actions diminuer année après année (les « cannibales » qui rachètent leurs propres actions à bon prix).",
  },
  us_inc_ri: {
    what: "Résultat résiduel (Residual Income) : bénéfice net diminué du coût théorique des fonds propres.",
    interpret: "Positif lorsque la rentabilité des capitaux propres (ROE) dépasse le coût des fonds propres exigé par le marché.",
  },
  us_inc_net_div: {
    what: "Dividende net par action versé au titre de l'exercice.",
    interpret: "À analyser avec le taux de distribution (Payout) et la couverture par le FCF pour vérifier sa pérennité.",
  },
  us_inc_gross_div: {
    what: "Dividende brut par action (avant retenue à la source/fiscalité) distribué aux actionnaires.",
    interpret: "Une croissance régulière du dividende sans endettement excessif témoigne de la maturité et de la solidité des flux de trésorerie.",
    masters: "Benjamin Graham exigeait un historique de dividendes ininterrompu (10–20 ans) pour les profils défensifs. Peter Lynch ajoute le rendement du dividende à la croissance dans le ratio PEGY.",
  },
  us_inc_re_chg: {
    what: "Variation annuelle des résultats non distribués (bénéfices mis en réserve pour autofinancer la croissance).",
    interpret: "Un poste positif et croissant renforce les capitaux propres sans recourir à la dette.",
  },

  // ===========================================================================
  // BALANCE SHEET (Bilan)
  // ===========================================================================
  us_bal_cash: {
    what: "Liquidités immédiatement disponibles en banque et équivalents de trésorerie (placements monétaires très liquides à < 3 mois).",
    interpret: "Matelas de sécurité face aux imprévus et capacité d'investissement rapide.",
    masters: "Peter Lynch calcule toujours la trésorerie nette par action pour connaître le « prix réel » payé pour l'activité opérationnelle.",
  },
  us_bal_st_inv: {
    what: "Placements financiers à court terme facilement mobilisables (titres négociables, dépôts à terme < 1 an).",
    interpret: "S'additionne à la trésorerie pour évaluer la liquidité totale disponible.",
  },
  us_bal_exc_cash: {
    what: "Trésorerie excédentaire au-delà du cash nécessaire pour couvrir les passifs courants d'exploitation (NIBCL).",
    formula: "Cash & ST Inv. − max(0, NIBCL − Non-cash CA)",
    interpret: "Représente la trésorerie réellement « libre » mobilisable pour rembourser la dette, verser des dividendes ou faire des acquisitions.",
    masters: "Aswath Damodaran et Joel Greenblatt isolent le cash excédentaire pour ne pas biaiser le calcul du capital investi et de la valeur d'entreprise.",
  },
  us_bal_exc_cash_p: {
    what: "Variante de la trésorerie excédentaire (au-delà d'un plancher opérationnel de 2 % du CA).",
    interpret: "Utilisée dans certains calculs de valeur d'entreprise et de capital investi pour ne pas pénaliser le ROIC par un surplus de cash dormant.",
  },
  us_bal_exc_cash_pp: {
    what: "Variante prudente de la trésorerie excédentaire tenant compte des besoins de fonds de roulement.",
    interpret: "Permet d'affiner la part de trésorerie réellement excédentaire sur les bilans complexes.",
  },
  us_bal_rec: {
    what: "Créances clients nettes : factures émises aux clients mais pas encore encaissées à la date de clôture.",
    interpret: "Si les créances clients augmentent beaucoup plus vite que le chiffre d'affaires, cela peut signaler des difficultés d'encaissement ou une politique commerciale trop laxiste.",
    masters: "Messod Beneish (M-Score) surveille l'indice DSRI (créances / CA) : une envolée des créances est l'un des premiers signaux de ventes comptabilisées trop agressivement.",
  },
  us_bal_inv: {
    what: "Valeur des stocks (matières premières, en-cours de production, produits finis).",
    interpret: "Une hausse brutale des stocks par rapport au CA peut annoncer un ralentissement des ventes ou un risque de dépréciation.",
    masters: "Peter Lynch en fait un drapeau rouge immédiat : « quand les stocks progressent plus vite que les ventes, c'est un avertissement majeur » (surtout dans le retail et l'industrie).",
  },
  us_bal_ncca: {
    what: "Actifs courants hors trésorerie et placements CT (créances clients, stocks, autres actifs d'exploitation à court terme).",
    formula: "Current Assets − Cash & ST Investments",
    interpret: "Mesure le capital immobilisé dans le cycle d'exploitation court terme. À comparer aux NIBCL pour évaluer le BFR.",
  },
  us_bal_other_ca: {
    what: "Autres actifs courants (charges constatées d'avance, créances fiscales CT, divers).",
    interpret: "Doit rester proportionné au reste de l'actif courant.",
  },
  us_bal_ca_tot: {
    what: "Total des actifs courants susceptibles d'être convertis en cash en moins d'un an.",
    interpret: "Comparé aux passifs courants (Current Ratio = CA / CL) : > 1,2× est généralement confortable ; < 1,0× demande de vérifier la qualité du BFR.",
    masters: "Benjamin Graham recherchait des actifs courants au moins 2× supérieurs aux passifs courants pour les entreprises industrielles défensives.",
  },
  us_bal_ppe: {
    what: "Immobilisations corporelles nettes d'amortissements (usines, machines, terrains, équipements industriels).",
    interpret: "Cœur de l'outil productif dans les industries capitalistiques (gaz industriels, énergie, transport). Sa croissance reflète les investissements nets.",
    masters: "Warren Buffett distingue les business « capital-light » (faible PP&E, très haut ROCE) des business capitalistiques qui nécessitent de gros réinvestissements pour croître.",
  },
  us_bal_gw_int: {
    what: "Goodwill (survaleur payée lors d'acquisitions) et actifs incorporels (brevets, marques, logiciels).",
    interpret: "Un goodwill élevé par rapport aux capitaux propres crée un risque de dépréciation (impairment) si les acquisitions déçoivent.",
    masters: "Warren Buffett distingue le « goodwill économique » (une marque forte qui rapporte un haut ROCE) du goodwill comptable issu d'acquisitions surpayées, dont il se méfie.",
  },
  us_bal_lt_inv: {
    what: "Participations financières et placements à long terme (titres mis en équivalence, participations non consolidées).",
    interpret: "Actifs hors exploitation principale pouvant représenter une réserve de valeur cachée.",
  },
  us_bal_dta: {
    what: "Actifs d'impôts différés (crédits d'impôt futurs liés à des déficits reportables ou décalages temporaires).",
    interpret: "Réduiront les impôts futurs à condition que l'entreprise génère des bénéfices imposables.",
  },
  us_bal_other_nca: {
    what: "Autres actifs non courants divers (dépôts, créances à plus d'un an).",
    interpret: "Poste résiduel ; une hausse soudaine mérite de vérifier les annexes du rapport annuel.",
  },
  us_bal_nca_tot: {
    what: "Total des actifs immobilisés à plus d'un an (corporels, incorporels, financiers).",
    formula: "Total Assets − Current Assets",
    interpret: "Reflète l'intensité capitalistique structurelle de l'entreprise.",
  },
  us_bal_earn_a: {
    what: "Actifs productifs générant directement des revenus (surtout pertinent pour banques/financières).",
    interpret: "Plus leur part dans l'actif total est élevée, plus le bilan travaille efficacement.",
  },
  us_bal_inv_tot: {
    what: "Somme des placements financiers à court terme et à long terme.",
    interpret: "Donne une vue consolidée du portefeuille financier détenu au bilan.",
  },
  us_bal_assets: {
    what: "Total de l'actif du bilan : ensemble des ressources contrôlées par l'entreprise (Actifs courants + Actifs non courants).",
    interpret: "Doit croître moins vite que les bénéfices pour que la rentabilité des actifs (ROA) s'améliore.",
    masters: "Joseph Piotroski (F-Score) vérifie l'amélioration de la rotation des actifs (`CA / Total Assets`) comme preuve d'efficacité opérationnelle.",
  },
  us_bal_aq: {
    what: "Indice de qualité des actifs (Asset Quality) : part des actifs non tangibles/hors exploitation (goodwill, incorporels, autres LT) dans le total actif.",
    formula: "1 − (Current Assets + Net PP&E) ÷ Total Assets",
    interpret: "Une hausse rapide de ce ratio signale une accumulation d'actifs « mous » (soft assets) ou d'acquisitions coûteuses.",
    masters: "Messod Beneish utilise l'évolution de l'Asset Quality (AQI) pour détecter la capitalisation agressive de coûts qui gonfle artificiellement les bénéfices.",
  },
  us_bal_ap: {
    what: "Dettes fournisseurs : factures reçues des fournisseurs non encore réglées à la clôture.",
    interpret: "Financement gratuit du cycle d'exploitation : un délai fournisseur confortable réduit le besoin en fonds de roulement.",
  },
  us_bal_tax_pay: {
    what: "Impôts sur les bénéfices dus à court terme à l'administration fiscale.",
    interpret: "Passif courant normal qui varie selon le calendrier des acomptes fiscaux.",
  },
  us_bal_payables: {
    what: "Ensemble des dettes d'exploitation courantes (fournisseurs + impôts à payer).",
    interpret: "Composante principale des passifs courants sans intérêts.",
  },
  us_bal_dtl_cur: {
    what: "Passifs d'impôts différés exigibles à court terme.",
    interpret: "Impôts comptabilisés mais dont le décaissement est reporté à court terme.",
  },
  us_bal_def_rev_c: {
    what: "Produits constatés d'avance à court terme : sommes déjà encaissées auprès des clients pour des prestations à livrer dans les 12 mois.",
    interpret: "Très bon signe (notamment en SaaS/abonnements) : le client finance d'avance l'activité et sécurise le CA futur.",
    masters: "Warren Buffett apprécie ce type de « float » gratuit (comme en assurance) : le client paie avant que l'entreprise ne supporte le coût.",
  },
  us_bal_nibcl: {
    what: "Passifs courants ne portant pas d'intérêts (Non-Interest-Bearing Current Liabilities) : dettes fournisseurs, charges à payer, impôts, acomptes clients.",
    formula: "Current Liabilities − ST Debt & Lease",
    interpret: "Financement gratuit généré par l'exploitation. Plus NIBCL est élevé par rapport aux actifs courants hors cash, plus le BFR est faible (voire négatif, idéal !).",
    masters: "Joel Greenblatt et les analystes EVA retranchent les NIBCL de l'actif pour mesurer uniquement le capital qui exige une rémunération.",
  },
  us_bal_st_debt: {
    what: "Dette financière à court terme (échéances < 1 an, billets de trésorerie, part courante des emprunts).",
    interpret: "À comparer à la trésorerie disponible pour vérifier l'absence de risque de refinancement immédiat.",
    masters: "Peter Lynch vérifie toujours la structure de la dette : une lourde dette court terme (bank debt exigible rapidement) est beaucoup plus dangereuse qu'une dette obligataire longue à taux fixe.",
  },
  us_bal_st_lease: {
    what: "Part à moins d'un an des obligations de loyers capitalisées (IFRS 16 / ASC 842).",
    interpret: "Engagement contractuel fixe assimilé à de la dette court terme.",
  },
  us_bal_st_dl: {
    what: "Total de la dette financière et des obligations locatives exigibles à moins d'un an.",
    interpret: "Si ST Debt & Lease dépasse la trésorerie + CFO annuel, le risque de tension de liquidité augmente.",
  },
  us_bal_other_cl: {
    what: "Autres passifs courants (dettes sociales, charges à payer diverses, provisions CT).",
    interpret: "Passif opérationnel courant ; à surveiller uniquement en cas de pic brutal.",
  },
  us_bal_cl_tot: {
    what: "Total des passifs exigibles à moins d'un an (exploitation + dette court terme).",
    interpret: "Sert à calculer la liquidité générale (Current Ratio) et les capitaux employés (CE = Total Assets − CL).",
  },
  us_bal_lt_debt: {
    what: "Dette financière à long terme (obligations, emprunts bancaires à échéance > 1 an).",
    interpret: "Acceptable si les flux de trésorerie sont stables et que Dette nette / EBITDA reste maîtrisé (< 2,5–3×).",
    masters: "Warren Buffett aime les entreprises capables de rembourser 100 % de leur dette long terme avec moins de 3 à 4 années de résultat net (ou de FCF).",
  },
  us_bal_lt_lease: {
    what: "Obligations locatives à plus d'un an (IFRS 16).",
    interpret: "Intégrées dans la dette totale pour une comparaison équitable entre entreprises propriétaires et locataires.",
  },
  us_bal_dtl_nc: {
    what: "Passifs d'impôts différés à long terme (souvent liés aux amortissements accélérés ou écarts d'acquisition).",
    interpret: "S'apparente fréquemment à un prêt sans intérêt tant que l'entreprise continue d'investir.",
  },
  us_bal_def_rev_nc: {
    what: "Produits constatés d'avance à plus d'un an (contrats pluriannuels prépayés).",
    interpret: "Excellente visibilité sur les revenus futurs.",
  },
  us_bal_pensions: {
    what: "Engagements de retraite et avantages postérieurs à l'emploi non financés par des actifs dédiés.",
    interpret: "Engagement de long terme assimilable à une quasi-dette dans les grands groupes industriels matures.",
    masters: "Peter Lynch et Warren Buffett vérifient toujours les engagements de retraite sous-financés dans les groupes industriels anciens, véritable dette cachée.",
  },
  us_bal_other_ncl: {
    what: "Autres passifs non courants (provisions pour risques/litiges, démantèlement, divers LT).",
    interpret: "Vérifier en annexe si des provisions importantes (environnement, litiges) y sont logées.",
  },
  us_bal_ncl_tot: {
    what: "Total des passifs non courants (échéance > 1 an).",
    interpret: "Reflète le poids des engagements financiers et provisions de long terme.",
  },
  us_bal_tot_liab: {
    what: "Total des passifs du bilan (Passifs courants + Passifs non courants).",
    interpret: "Le ratio Passifs / Capitaux propres mesure le levier global du bilan.",
  },
  us_bal_tot_dl: {
    what: "Dette financière brute totale incluant les obligations de location (CT + LT).",
    interpret: "Base la plus rigoureuse pour mesurer l'endettement financier total.",
  },
  us_bal_net_debt: {
    what: "Dette nette = Dette financière & loyers totaux moins la trésorerie et placements CT.",
    formula: "Total Debt & Lease − Cash & ST Investments",
    interpret: "Un chiffre négatif signifie une trésorerie nette positive (aucune dette nette). Positif, on le compare à l'EBITDA (< 2× sain, > 3,5× élevé) ou au FCF.",
    masters: "Howard Marks rappelle que la dette amplifie les gains en période calme mais tue la survie en bas de cycle : une dette nette < 2× EBITDA préserve la liberté stratégique.",
  },
  us_bal_common: {
    what: "Capital social représenté par les actions ordinaires émises (valeur nominale).",
    interpret: "Poste comptable stable, ne varie que lors d'augmentations ou réductions de capital.",
  },
  us_bal_pref: {
    what: "Actions préférentielles émises (prioritaires sur le dividende et en cas de liquidation).",
    interpret: "Généralement à zéro chez les groupes européens classiques ; si présent, à traiter proche d'une dette.",
    masters: "Warren Buffett évite en général les sociétés qui recourent aux actions préférentielles pour se financer (signe de bilan tendu), même s'il aime en acheter lui-même en période de crise.",
  },
  us_bal_share_cap: {
    what: "Capital émis total (actions ordinaires + actions préférentielles).",
    interpret: "Représente les apports historiques des actionnaires.",
  },
  us_bal_re: {
    what: "Résultats non distribués (Retained Earnings) : cumul historique des bénéfices conservés dans l'entreprise après dividendes.",
    interpret: "Une croissance régulière des RE démontre une entreprise qui accumule de la richesse en interne.",
    masters: "Critère clé de Warren Buffett (« test du dollar retenu ») : chaque dollar de bénéfice non distribué doit créer au moins 1 $ de capitalisation boursière sur 5–10 ans.",
  },
  us_bal_treasury: {
    what: "Actions propres rachetées par l'entreprise et conservées en autocontrôle (en négatif dans les capitaux propres).",
    interpret: "Reflète une politique active de rachats d'actions qui réduit le flottant et soutient le BPA.",
    masters: "Warren Buffett note que des actions propres massives peuvent réduire artificiellement les capitaux propres comptables et gonfler le ROE — il faut donc les réintégrer mentalement pour juger le levier réel.",
  },
  us_bal_core_cap: {
    what: "Capital de base (Share Capital + Retained Earnings + Treasury Stock), hors ajustements de change/réévaluation (AOCI).",
    interpret: "Mesure la base pure de capitaux propres accumulés par l'exploitation et les actionnaires.",
  },
  us_bal_sh_eq: {
    what: "Capitaux propres part du groupe (Actif total − Passif total − Intérêts minoritaires) : valeur comptable revenant aux actionnaires.",
    interpret: "Sert de base au ROE et au ratio Price / Book (P/BV). Une hausse régulière sans dilution indique une création de valeur durable.",
    masters: "Warren Buffett recherche un ROE (`Net Income / Equity`) durablement > 15 % sans recourir à un endettement excessif.",
  },
  us_bal_cbv: {
    what: "Valeur comptable par action ordinaire (Common Book Value per share).",
    formula: "Shareholders' Equity ÷ Shares Outstanding",
    interpret: "Permet de comparer directement le cours de Bourse à l'actif net comptable par action (P/BV = Cours / C Book Value).",
    masters: "Benjamin Graham privilégiait un P/BV < 1,5 (ou PER × P/BV < 22,5, le célèbre « Nombre de Graham »).",
  },
  us_bal_nci: {
    what: "Intérêts minoritaires au bilan : part des capitaux propres des filiales consolidées appartenant à des tiers.",
    interpret: "S'ajoute aux capitaux propres part du groupe pour obtenir l'Equity total consolidé.",
  },
  us_bal_eq_tot: {
    what: "Capitaux propres consolidés totaux (part du groupe + intérêts minoritaires).",
    formula: "Shareholders' Equity + Non-Controlling Interest",
    interpret: "Représente l'ensemble des fonds propres finançant le périmètre consolidé.",
  },
  us_bal_ptbv: {
    what: "Valeur comptable tangible proportionnelle (Proportional Tangible Book Value).",
    interpret: "Mesure la part tangible des fonds propres après neutralisation des incorporels.",
  },
  us_bal_tbv: {
    what: "Actif net tangible (Tangible Book Value) : capitaux propres diminués du goodwill et des actifs incorporels.",
    interpret: "Valeur plancher « dure » du bilan. Peut être négative chez des sociétés très acquéreuses ou peu capitalistiques (logiciel, luxe).",
    masters: "Benjamin Graham et Walter Schloss s'appuyaient sur la valeur tangible nette pour fixer un plancher de sécurité contre la perte permanente en capital.",
  },
  us_bal_ctbv: {
    what: "Actif net tangible par action (Common Tangible Book Value per share).",
    interpret: "Utile pour les approches value profondes (banques, foncières, industries lourdes).",
  },
  us_bal_ic: {
    what: "Capital investi (Invested Capital) : capital réellement engagé dans l'exploitation par les actionnaires et les créanciers, net de la trésorerie excédentaire.",
    interpret: "Dénominateur du ROIC et du CROIC. Un ROIC durablement supérieur au WACC (ex. > 12–15 %) prouve un avantage concurrentiel fort.",
    masters: "Charlie Munger et Terry Smith insistent sur le rendement du capital investi (ROIC) : c'est le principal moteur de la composition des rendements sur 10–20 ans.",
  },
  us_bal_ce: {
    what: "Capitaux employés (Capital Employed) : ensemble des ressources stables mobilisées dans l'entreprise (Actif total − Passifs courants).",
    formula: "Total Assets − Current Liabilities",
    interpret: "Dénominateur du ROCE (`EBIT / CE`). Plus le ROCE est élevé (> 15–18 %), plus chaque euro durablement engagé rapporte.",
    masters: "Terry Smith (Fundsmith) place le ROCE au sommet de ses critères : il cible des sociétés générant un ROCE > 20 % afin qu'elles puissent réinvestir à haut rendement.",
  },
  us_bal_oic: {
    what: "Capital investi strictement opérationnel (excluant placements financiers et cash excédentaire).",
    interpret: "Isole la rentabilité pure de l'outil industriel/commercial.",
  },
  us_bal_noa: {
    what: "Actifs opérationnels nets (Net Operating Assets) : BFR hors cash + actifs opérationnels non courants nets.",
    interpret: "Utilisé pour mesurer les accruals bilan (NOA Accruals) : une explosion des NOA plus rapide que le CA est un signal d'alerte sur la qualité des bénéfices.",
    masters: "Richard Sloan et les chercheurs en qualité comptable montrent que les sociétés dont les NOA gonflent trop vite sous-performent fortement les années suivantes.",
  },
  us_bal_noa_p: {
    what: "Variante financement des Actifs opérationnels nets (Capitaux propres + Dette nette − Placements LT).",
    interpret: "Vérifie la cohérence des NOA par l'approche passif/financement.",
  },
  us_bal_gross_inv: {
    what: "Investissement brut cumulé dans l'outil productif (incluant les amortissements cumulés).",
    interpret: "Sert à estimer la rentabilité sur capital brut historique (CFROI / CROCI).",
  },
  us_bal_nnwc: {
    what: "Actif courant net-net de Benjamin Graham (Net-Net Working Capital) : Cash + 75 % Créances + 50 % Stocks − Total Passifs.",
    interpret: "Valeur de liquidation ultra-conservatrice. Si la capitalisation boursière est inférieure au NNWC, le titre cote en « net-net » (extrêmement rare hors micro-caps).",
    masters: "Benjamin Graham (et le jeune Warren Buffett) achetaient des « cigar butts » sous 67 % de leur NNWC/NCAV, obtenant gratuitement l'usine et l'activité.",
  },
  us_bal_ncav: {
    what: "Actif courant net de tous passifs (Net Current Asset Value = Actifs courants − Passif total).",
    formula: "Current Assets − Total Liabilities",
    interpret: "Positif signifie que les seuls actifs à court terme suffiraient à rembourser 100 % des dettes CT et LT.",
    masters: "Critère signature de Benjamin Graham dans « The Intelligent Investor » : acheter sous 2/3 du NCAV offre une marge de sécurité mathématique exceptionnelle.",
  },
  us_bal_net_cash: {
    what: "Trésorerie nette = Trésorerie & placements CT moins Dette financière & loyers totaux (opposé de la Dette nette).",
    formula: "Cash & ST Investments − Total Debt & Lease",
    interpret: "Positif = bilan forteresse sans dette nette ; négatif = entreprise en situation d'endettement net.",
    masters: "Peter Lynch adore les sociétés à forte trésorerie nette : « une entreprise sans dette ne peut pas faire faillite ».",
  },
  us_bal_nwc: {
    what: "Fonds de roulement net comptable (Net Working Capital = Actifs courants − Passifs courants).",
    formula: "Current Assets − Current Liabilities",
    interpret: "Positif indique une marge de sécurité à court terme ; négatif est normal dans la grande distribution ou le SaaS mais risqué dans l'industrie.",
  },
};

const EXTRA_UNCLE_STOCK_GUIDES: Record<string, UncleStockTermGuide> = {
  // ===========================================================================
  // CASH FLOW (Flux de trésorerie)
  // ===========================================================================
  us_cf_iat: {
    what: "Résultat net des activités poursuivies servant de point de départ au calcul du flux de trésorerie d'exploitation.",
    interpret: "La méthode indirecte part de ce bénéfice comptable puis réintègre les charges sans sortie de cash et la variation du BFR pour obtenir le cash réel.",
  },
  us_cf_da: {
    what: "Dotations aux amortissements et dépréciations : charge comptable qui réduit le bénéfice sans entraîner de sortie de trésorerie sur l'exercice.",
    interpret: "Réintégrée positivement dans le CFO. À comparer avec le CAPEX : si CAPEX ≈ D&A, l'entreprise maintient son outil ; si CAPEX >> D&A, elle investit fortement pour croître.",
    masters: "Warren Buffett rappelle que la dépréciation est un vrai coût économique (les machines finissent toujours par être remplacées), jamais un cadeau comptable.",
  },
  us_cf_noncash: {
    what: "Autres charges ou produits sans effet sur la trésorerie (dépréciations d'actifs, impôts différés, provisions).",
    interpret: "Des montants négatifs ou positifs très volatils signalent des retraitements comptables importants entre bénéfice net et cash.",
  },
  us_cf_sbc: {
    what: "Rémunération en actions attribuée aux salariés et dirigeants (Stock-Based Compensation).",
    interpret: "Comptablement sans sortie de cash (donc réintégrée au CFO), mais constitue une vraie charge économique par dilution des actionnaires.",
    masters: "Warren Buffett et Terry Smith considèrent la SBC comme une vraie dépense salariale : si ce n'est pas une charge, qu'est-ce que c'est ? Ils la déduisent du FCF pour juger la vraie création de cash.",
    watch: "Dans la tech, vérifier SBC / Revenue : au-delà de 5–10 %, la dilution ronge fortement la création de valeur réelle.",
  },
  us_cf_sbc_rev: {
    what: "Poids de la rémunération en actions (SBC) rapporté au chiffre d'affaires.",
    formula: "SBC ÷ Revenue",
    interpret: "< 2 % est très discipliné ; > 8–10 % indique une forte dilution à déduire mentalement du Free Cash Flow affiché.",
  },
  us_cf_other_nc: {
    what: "Autres ajustements non monétaires réconciliant le résultat net au flux d'exploitation.",
    interpret: "Poste technique qui doit rester modéré par rapport au CFO total.",
  },
  us_cf_dar: {
    what: "Variation des créances clients sur l'exercice (un chiffre négatif signifie que les créances ont augmenté, donc moins de cash encaissé).",
    interpret: "En période de forte croissance, une légère sortie de cash est normale ; une dérive persistante alerte sur les délais de paiement clients.",
  },
  us_cf_dinv: {
    what: "Variation des stocks (négatif = constitution de stocks qui consomme du cash ; positif = déstockage qui libère du cash).",
    interpret: "Un gonflement durable des stocks qui pèse sur le CFO peut précéder des promotions ou dépréciations.",
    masters: "Peter Lynch croise toujours la variation des stocks avec la croissance des ventes pour repérer un ralentissement avant le marché.",
  },
  us_cf_dprep: {
    what: "Variation des charges payées d'avance.",
    interpret: "Impact généralement mineur sur le BFR.",
  },
  us_cf_dap: {
    what: "Variation des dettes fournisseurs (positif = allongement ou hausse des dettes fournisseurs, ce qui génère du cash).",
    interpret: "Un flux positif modéré est sain ; une explosion ponctuelle peut masquer une tentative de gonfler artificiellement le CFO de fin d'année.",
  },
  us_cf_dacc: {
    what: "Variation des charges à payer (salaires, bonus, frais courus non encore décaissés).",
    interpret: "Fluctue naturellement avec le calendrier social et fiscal.",
  },
  us_cf_dtax: {
    what: "Variation des impôts à payer à court terme.",
    interpret: "Décalage temporaire entre impôt comptabilisé et impôt réellement versé au Trésor.",
  },
  us_cf_dother: {
    what: "Autres variations du besoin en fonds de roulement (produits constatés d'avance, divers).",
    interpret: "Positif dans les modèles par abonnement en croissance (encaissements d'avance).",
  },
  us_cf_dwc: {
    what: "Variation globale du besoin en fonds de roulement (BFR) hors trésorerie.",
    interpret: "Positif = le cycle d'exploitation génère du cash ; négatif = la croissance absorbe du cash en stocks/créances.",
  },
  us_cf_cfo: {
    what: "Flux de trésorerie généré par les activités d'exploitation (Cash Flow from Operations) : cash réel encaissé par le métier courant.",
    interpret: "Le nerf de la guerre. Un CFO supérieur au Résultat net (ratio CFO / NI > 1) prouve une excellente qualité des bénéfices.",
    masters: "Joseph Piotroski (F-Score) attribue 2 points clés dès que `CFO > 0` et `CFO > Net Income` : c'est le filtre anti-maquillage comptable le plus efficace.",
  },
  us_cf_mcapex_da: {
    what: "Estimation du CAPEX de maintenance basé sur les amortissements comptables (Maintenance CapEx = D&A).",
    interpret: "Estime l'investissement minimal annuel nécessaire pour maintenir l'outil productif à niveau sans croissance.",
    masters: "Warren Buffett utilise le CAPEX de maintenance pour passer du bénéfice comptable aux « Owner Earnings ».",
  },
  us_cf_mcapex_gw: {
    what: "Estimation du CAPEX de maintenance selon la méthode de Bruce Greenwald (ajustée de la croissance du CA et de l'intensité PP&E/CA).",
    interpret: "Souvent plus précis que la simple D&A pour distinguer l'entretien pur des investissements de croissance.",
    masters: "Méthode développée par Bruce Greenwald (Columbia Business School) pour calculer l'Earnings Power Value (EPV) sans pénaliser les sociétés en forte expansion.",
  },
  us_cf_gcapex: {
    what: "Part des investissements (CAPEX) dédiée à l'expansion future (nouvelles usines, capacités, croissance).",
    formula: "Gross CapEx − Maintenance CapEx",
    interpret: "Un Growth CapEx élevé est positif si le ROCE/ROIC marginal est supérieur au coût du capital.",
    masters: "Charlie Munger et Warren Buffett adorent les entreprises capables de déployer du Growth CapEx à > 15–20 % de rendement incrémental.",
  },
  us_cf_capex: {
    what: "Investissements bruts en immobilisations corporelles et incorporelles (Capital Expenditures).",
    interpret: "Exprimé en sortie de cash (négatif). À rapporter au CA et au CFO pour mesurer l'intensité capitalistique.",
    masters: "Warren Buffett privilégie les sociétés dont le CAPEX représente moins de 25–50 % du résultat net (faible gourmandise en capital).",
  },
  us_cf_lt_reinv: {
    what: "Réinvestissements long terme nets (CAPEX net + acquisitions / investissements stratégiques).",
    interpret: "Mesure l'effort total de réinvestissement déployé pour préparer la croissance future.",
  },
  us_cf_acq: {
    what: "Flux net consacré aux acquisitions d'entreprises (net des cessions de filiales).",
    interpret: "Permet de distinguer les groupes à croissance organique des « serial acquirers » qui déploient leur FCF en M&A.",
    masters: "Peter Lynch appelait les acquisitions hors métier de la « diworsification » (détérioration par diversification). Vérifier si le ROCE tient après acquisitions.",
  },
  us_cf_other_inv: {
    what: "Autres flux d'investissement (achats/ventes de titres financiers, prêts accordés).",
    interpret: "Fluctue selon la gestion de trésorerie et les cessions d'actifs non stratégiques.",
  },
  us_cf_cfi: {
    what: "Flux net des activités d'investissement (CAPEX + acquisitions + placements).",
    interpret: "Généralement négatif pour une entreprise saine qui investit pour croître. Un CFI durablement positif peut signifier un sous-investissement ou des cessions d'actifs.",
  },
  us_cf_stk_iss: {
    what: "Cash encaissé lors de l'émission de nouvelles actions ordinaires (augmentations de capital, exercices d'options).",
    interpret: "Des émissions fréquentes et importantes diluent les actionnaires existants.",
    masters: "Joseph Piotroski (F-Score) retire 1 point dès qu'une entreprise émet de nouvelles actions.",
  },
  us_cf_stk_rep: {
    what: "Cash consacré aux rachats d'actions propres (Buybacks).",
    interpret: "Créateur de valeur lorsque l'entreprise rachète ses propres actions sous leur valeur intrinsèque.",
    masters: "Warren Buffett et Peter Lynch applaudissent les rachats d'actions uniquement quand le titre cote sous sa valeur intrinsèque (sinon c'est une destruction de cash).",
  },
  us_cf_stk_net: {
    what: "Solde net des émissions et rachats d'actions sur la période.",
    interpret: "Négatif = l'entreprise réduit son nombre d'actions (relutif) ; positif = dilution nette.",
  },
  us_cf_debt_iss: {
    what: "Nouveaux emprunts obligataires ou bancaires contractés sur l'exercice.",
    interpret: "À comparer aux remboursements de dette pour savoir si l'entreprise se refinance ou augmente son levier.",
  },
  us_cf_debt_rep: {
    what: "Remboursements de principal sur la dette financière.",
    interpret: "Un désendettement régulier renforce la solidité du bilan et réduit les charges d'intérêts futures.",
  },
  us_cf_net_borr: {
    what: "Variation nette de l'endettement financier (émissions − remboursements).",
    interpret: "Positif = endettement supplémentaire ; négatif = désendettement net.",
  },
  us_cf_div: {
    what: "Montant total des dividendes effectivement versés en cash aux actionnaires sur la période.",
    interpret: "À comparer au Free Cash Flow : un dividende durablement supérieur au FCF est financé par la dette et donc fragile.",
  },
  us_cf_other_fin: {
    what: "Autres flux de financement (loyers IFRS 16, dividendes aux minoritaires, frais d'émission).",
    interpret: "Poste secondaire de financement.",
  },
  us_cf_payout: {
    what: "Part du flux de trésorerie d'exploitation (CFO) absorbée par le versement des dividendes.",
    formula: "Dividend Paid ÷ CFO",
    interpret: "Plus robuste que le payout sur résultat net. < 40–50 % laisse une large marge pour financer le CAPEX et faire croître le dividende.",
  },
  us_cf_cff: {
    what: "Flux net des activités de financement (dette, actions, dividendes).",
    interpret: "Souvent négatif chez les entreprises matures et rentables qui retournent du cash aux actionnaires (dividendes + rachats) et remboursent leur dette.",
  },
  us_cf_cash_nopat: {
    what: "NOPAT exprimé sur une base trésorerie (CFO ajusté des intérêts nets d'impôt).",
    interpret: "Mesure la capacité de génération de cash purement opérationnelle avant investissements et structure financière.",
  },
  us_cf_fcff: {
    what: "Free Cash Flow to the Firm (FCF disponible pour tous les apporteurs de capitaux, actionnaires + créanciers, avant intérêts).",
    formula: "FCF + Interest Expense × (1 − Tax Rate)",
    interpret: "Base de calcul des modèles DCF d'entreprise (EV / FCFF). Mesure le cash libre total créé par les actifs.",
    masters: "Aswath Damodaran utilise le FCFF actualisé au WACC comme standard de valorisation intrinsèque DCF.",
  },
  us_cf_fcfe: {
    what: "Free Cash Flow to Equity : cash libre revenant aux seuls actionnaires après CAPEX et flux nets de dette.",
    interpret: "Représente la capacité maximale théorique de distribution (dividendes + rachats d'actions) sans puiser dans la trésorerie.",
  },
  us_cf_fcf: {
    what: "Free Cash Flow (Flux de trésorerie disponible) : cash réellement libre après financement de l'exploitation et des investissements (CAPEX).",
    formula: "CFO − |CapEx|",
    interpret: "Indicateur roi de l'investisseur fondamental : c'est le cash qui peut payer des dividendes, racheter des actions, rembourser la dette ou financer des acquisitions.",
    masters: "Terry Smith exige un taux de conversion cash (FCF / Résultat net) > 80–90 % et valorise ses positions en rendement de FCF (FCF Yield > 4–5 %). Peter Lynch cherche un FCF positif et croissant sur les entreprises matures.",
  },
  us_cf_oe: {
    what: "Owner Earnings (Bénéfices du propriétaire) : cash disponible après CAPEX de maintenance uniquement.",
    interpret: "Corrige le FCF classique lorsque l'entreprise dépense massivement en CAPEX de croissance temporaire.",
    masters: "Défini par Warren Buffett dans sa lettre aux actionnaires de 1986 comme la seule vraie mesure économique des profits d'un propriétaire d'entreprise.",
  },

  // ===========================================================================
  // STOCK & KEY FUNDAMENTALS (Synthèse)
  // ===========================================================================
  st_last: { what: "Date de la dernière séance boursière enregistrée en base et dernier cours de clôture.", interpret: "Sert de référence pour tous les ratios de valorisation (PER, Price/IV, rendement)." },
  st_prev: { what: "Cours de clôture de la séance précédente.", interpret: "Point de comparaison pour la variation journalière." },
  st_day_range: { what: "Fourchette de prix (plus bas et plus haut) atteinte lors de la dernière séance.", interpret: "Mesure l'amplitude intraday et la volatilité immédiate." },
  st_day_chg: { what: "Variation du cours en valeur absolue et en pourcentage sur la dernière séance.", interpret: "À contextualiser avec le volume du jour." },
  st_day_vol: { what: "Nombre d'actions échangées lors de la dernière séance et écart % par rapport au volume moyen 20 jours.", interpret: "Un fort volume positif (> +30–50 %) accompagne souvent une publication ou un mouvement institutionnel." },
  st_boy: { what: "Cours de début d'année (Beginning of Year) et performance depuis le 1er janvier (YTD %).", interpret: "Situe la dynamique boursière annuelle du titre." },
  st_52w: { what: "Plus bas et plus haut cours atteints sur les 52 dernières semaines (1 an glissant).", interpret: "Permet de repérer immédiatement si le titre évolue proche de ses sommets ou de ses planchers annuels." },
  st_avg_vol: { what: "Volume quotidien moyen (20 jours) en titres et en capitaux échangés.", interpret: "Mesure la liquidité boursière du titre (facilité d'entrée/sortie sans impact de cours)." },
  st_beta: {
    what: "Sensibilité historique du titre aux variations du marché global.",
    interpret: "Bêta < 0,8 = valeur défensive ; ≈ 1 = suit le marché ; > 1,3 = valeur volatile / cyclique.",
    masters: "Warren Buffett et Howard Marks rejettent le bêta comme définition du risque : pour eux, le vrai risque est la perte permanente en capital, pas la volatilité du cours.",
  },
  st_short: { what: "Part du flottant vendue à découvert (Short %) et nombre de jours de volume nécessaires pour racheter ces positions (Days to Cover).", interpret: "Un short interest élevé (> 10 %) traduit un fort scepticisme du marché (ou un risque de short squeeze)." },
  st_insider: {
    what: "Pourcentage du capital détenu par les dirigeants et administrateurs (initiés).",
    interpret: "Une participation significative aligne les intérêts du management avec ceux des actionnaires minoritaires.",
    masters: "Peter Lynch observe particulièrement les achats d'initiés : « les dirigeants vendent pour mille raisons, mais ils n'achètent que pour une seule : ils pensent que le titre va monter ».",
  },
  st_shares: { what: "Nombre total d'actions émises et flottant librement négociable en Bourse (Float).", interpret: "Un flottant élevé assure une meilleure liquidité et limite les écarts de cours brutaux." },
  kf_mcap: { what: "Capitalisation boursière = Cours × Nombre d'actions.", interpret: "Prix total à payer pour acheter 100 % des actions de la société en Bourse." },
  kf_ev: {
    what: "Valeur d'entreprise (Enterprise Value) = Capitalisation + Dette totale − Trésorerie.",
    interpret: "Coût réel d'acquisition de l'entreprise en incluant sa dette nette. Plus pertinent que la seule capitalisation.",
    masters: "Joel Greenblatt et les investisseurs en Private Equity utilisent systématiquement l'EV plutôt que la capitalisation pour ne pas être trompés par le levier financier.",
  },
  kf_iv: {
    what: "Valeur intrinsèque moyenne estimée par l'ensemble des modèles fondamentaux (DCF, Graham, Lynch, Buffett, EPV…).",
    interpret: "À comparer au cours actuel : si Cours < IV, le titre présente une marge de sécurité.",
    masters: "Benjamin Graham et Warren Buffett exigent une marge de sécurité (souvent 25–30 % sous la valeur intrinsèque) pour se protéger contre les erreurs d'estimation.",
  },
  kf_piv_pb: {
    what: "Cours / Valeur Intrinsèque (Price/IV) et Cours / Actif net comptable (P/BV).",
    interpret: "Price/IV < 1 suggère une décote ; > 1,5 indique que le marché intègre déjà une forte croissance ou prime qualité.",
    masters: "Benjamin Graham recherchait un P/BV < 1,5 ; Warren Buffett accepte un P/BV élevé si le ROE/ROCE est exceptionnellement haut et durable.",
  },
  kf_cash_debt: { what: "Trésorerie & placements CT face à la dette financière totale.", interpret: "Permet de jauger en un coup d'œil la solidité du bilan." },
  kf_cfo_oe: {
    what: "Flux de trésorerie d'exploitation (CFO) et Owner Earnings (OE').",
    interpret: "Compare le cash opérationnel brut au cash libre estimé après maintenance de l'outil.",
    masters: "Warren Buffett privilégie les Owner Earnings pour évaluer la capacité réelle d'autofinancement à long terme.",
  },
  kf_fcf_score: { what: "Free Cash Flow annuel et Score global fondamental (sur 100).", interpret: "Un score global ≥ 60 signale un profil fondamental solide combinant qualité, santé financière et valorisation." },
  kf_target: { what: "Objectif de cours moyen des analystes (consensus) et potentiel implicite (%).", interpret: "Indique l'écart entre le cours actuel et l'anticipation moyenne du consensus." },
  kf_rev: { what: "Dernier chiffre d'affaires annuel/TTM et sa croissance annuelle (%).", interpret: "Mesure la taille et la dynamique commerciale." },
  kf_ps_evr: {
    what: "Multiples de chiffre d'affaires : Capitalisation / CA (P/S) et Valeur d'entreprise / CA (EV/Revenue).",
    interpret: "À comparer aux marges opérationnelles : une marge élevée justifie un multiple de CA plus élevé.",
    masters: "Kenneth Fisher a popularisé le ratio P/S (< 1 pour les valeurs décotées en retournement) lorsque les bénéfices sont temporairement comprimés.",
  },
  kf_ev_ebitda: {
    what: "Multiple Valeur d'entreprise / EBITDA et croissance annuelle de l'EBITDA.",
    interpret: "< 10–12× est généralement raisonnable ; > 16–18× exige une forte croissance ou une grande visibilité.",
    masters: "Très utilisé dans les rachats d'entreprises (LBO), mais toujours à croiser avec le CAPEX selon Warren Buffett.",
  },
  kf_ebit_y: {
    what: "Rendement opérationnel (EBIT / EV) et croissance de l'EBIT.",
    interpret: "Inverse du multiple EV/EBIT. > 8 % est attractif.",
    masters: "Premier pilier de la « Formule Magique » de Joel Greenblatt (avec le Return on Capital) : acheter des entreprises rentables à un rendement EBIT/EV élevé.",
  },
  kf_ni: { what: "Dernier résultat net annuel/TTM et sa variation annuelle (%).", interpret: "Synthétise la dynamique bénéficiaire finale." },
  kf_ey_pe: {
    what: "Earnings Yield (inverse du PER = BPA / Cours) et ratio Cours / Bénéfices (P/E).",
    interpret: "Permet de comparer le rendement bénéficiaire du titre au taux sans risque obligataire.",
    masters: "Peter Lynch compare le P/E au taux de croissance (règle simple : un P/E proche ou inférieur à la croissance du BPA est raisonnable). Benjamin Graham visait un P/E < 15.",
  },
  kf_pegy: {
    what: "Ratio PEG / PEGY rapportant le PER à la croissance attendue (plus rendement du dividende).",
    interpret: "Autour de 1 = valorisation cohérente avec la croissance ; > 2 = cher par rapport à la croissance.",
    masters: "Popularisé par Peter Lynch dans « One Up on Wall Street » : PEGY < 1 = croissance achetée à prix raisonnable (GARP) ; > 2 = prudence.",
  },
  kf_croic: {
    what: "Cash Return on Invested Capital (FCFF / Capital investi) et son TCAC 5 ans.",
    interpret: "Mesure combien de cash libre chaque euro investi génère. > 12–15 % traduit un business très rentable.",
    masters: "Indicateur favori des investisseurs « Quality Compounders » (Terry Smith, Chuck Akre) : privilégie le cash réel au bénéfice comptable.",
  },
  kf_roce: {
    what: "Return on Capital Employed (EBIT / Capitaux employés) et son TCAC 5 ans.",
    interpret: "Indicateur majeur de qualité : > 15–18 % durablement signale un avantage concurrentiel fort.",
    masters: "Charlie Munger : « Sur le long terme, il est difficile pour une action de rapporter beaucoup plus que le rendement du capital de l'entreprise sous-jacente. » Terry Smith vise > 20 %.",
  },
  kf_cr: {
    what: "Ratio de liquidité générale (Actifs courants / Passifs courants) et son évolution annuelle.",
    interpret: "> 1,2× est confortable ; < 1,0× demande de vérifier la récurrence du BFR et des lignes de crédit.",
    masters: "Benjamin Graham exigeait un Current Ratio ≥ 2,0 pour les industrielles afin d'assurer une marge de sécurité court terme.",
  },
  kf_liab_eq: { what: "Total des passifs rapporté aux capitaux propres (%).", interpret: "Mesure l'effet de levier total du bilan (financier + exploitation)." },
  kf_nd_ebitda: {
    what: "Dette nette divisée par l'EBITDA (nombre d'années d'EBITDA pour rembourser la dette nette).",
    interpret: "< 2× = endettement maîtrisé ; 2–3,5× = modéré ; > 3,5× = levier élevé à surveiller.",
    masters: "Peter Lynch et Warren Buffett évitent en général les bilans où la dette dépasse 3 années de cash-flow opérationnel.",
  },
  kf_reco: { what: "Note moyenne des analystes et révision des estimations de BPA.", interpret: "Complète l'objectif de cours lorsqu'il est couvert par le fournisseur." },
  kf_div: { what: "Dividende brut annuel par action et sa croissance annuelle (%).", interpret: "Mesure la progression du revenu distribué à l'actionnaire." },
  kf_div_payout: {
    what: "Rendement du dividende (%) et taux de distribution sur bénéfice (Payout ratio %).",
    interpret: "Un payout < 65–70 % sécurise le dividende ; > 80–90 % laisse peu de marge en cas de baisse des profits.",
    masters: "Peter Lynch se méfie des rendements dividendes trop élevés combinés à un payout > 90 % (risque de coupe du dividende).",
  },
};

export function resolveUncleStockGuide(
  rowId: string,
  labelEn: string,
  labelFr: string,
  fallbackFormula?: string | null,
  fallbackDescription?: string | null,
): UncleStockTermGuide {
  const found = UNCLE_STOCK_TERM_GUIDES[rowId] ?? EXTRA_UNCLE_STOCK_GUIDES[rowId];
  if (found) {
    return {
      ...found,
      formula: found.formula ?? fallbackFormula ?? undefined,
    };
  }
  return {
    what: fallbackDescription || `${labelFr} (${labelEn}).`,
    formula: fallbackFormula || undefined,
    interpret:
      "Comparer son évolution sur plusieurs exercices avec le chiffre d'affaires et les flux de trésorerie pour évaluer la qualité de la trajectoire.",
  };
}
