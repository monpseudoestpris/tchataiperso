/**
 * Base exhaustive d'astuces connues de pro, techniques malignes et secrets
 * d'atelier pour la peinture de figurines et acrylique. 100 % local et hors-ligne.
 */

export type TipCategoryId =
  | "prep"
  | "brush"
  | "colors"
  | "shading"
  | "blending"
  | "faces"
  | "fx"
  | "basing"
  | "workflow";

export type TipLevel = "essentiel" | "malin" | "avance";

export type TipRelatedTabId =
  | "wheel"
  | "volumes"
  | "effects"
  | "gradients"
  | "shades"
  | "mixer"
  | "hueshift";

export interface TipCategoryMeta {
  id: TipCategoryId;
  label: string;
  shortLabel: string;
  description: string;
}

export interface ProPaintTip {
  id: string;
  category: TipCategoryId;
  level: TipLevel;
  title: string;
  /** Résumé actionnable immédiat (« Le truc »). */
  trick: string;
  /** Explication physique / visuelle (« Pourquoi ça marche »). */
  why: string;
  /** Mise en pratique ou piège à éviter à l'établi. */
  benchTip: string;
  tags: readonly string[];
  relatedTab?: TipRelatedTabId;
}

export const TIP_CATEGORIES: readonly TipCategoryMeta[] = [
  {
    id: "prep",
    label: "Préparation & Sous-couche",
    shortLabel: "Sous-couche",
    description: "Zénithal, Slapchop, bombes parfaites et préparation sans trace.",
  },
  {
    id: "brush",
    label: "Dilution, Palette & Pinceaux",
    shortLabel: "Pinceaux & Eau",
    description: "Consistance lait, palette humide maison et survie des pointes.",
  },
  {
    id: "colors",
    label: "Couleurs Difficiles & Pièges",
    shortLabel: "Couleurs dures",
    description: "Jaune sur rose, blanc sans blanc pur, noir crédible et rouge vibrant.",
  },
  {
    id: "shading",
    label: "Ombres, Lavis & Contrastes",
    shortLabel: "Ombres & Lavis",
    description: "Recess shading, lavis à l'huile, blacklining et test photo N&B.",
  },
  {
    id: "blending",
    label: "Éclaircissements & Dégradés",
    shortLabel: "Dégradés",
    description: "Arêtes sur la tranche, glacis sans auréole, stippling et brossage humide.",
  },
  {
    id: "faces",
    label: "Visages, Peaux & Yeux",
    shortLabel: "Visages & Yeux",
    description: "Yeux en premier, trait vertical, zones chromatiques du visage.",
  },
  {
    id: "fx",
    label: "Métaux, NMM & Effets Spéciaux",
    shortLabel: "Métaux & FX",
    description: "OSL cœur blanc, battle damage 2 traits, rouille, vert-de-gris et gemmes.",
  },
  {
    id: "basing",
    label: "Soclage, Vernis & Finitions",
    shortLabel: "Socles & Vernis",
    description: "Contraste inversé, vernis mat + retouche brillant et rebord noir.",
  },
  {
    id: "workflow",
    label: "Sauvetage & Productivité",
    shortLabel: "Sauvetage & Flow",
    description: "Corriger un raté en 10 s, décapage IPA, règle des 60 cm et lumière.",
  },
];

export const PRO_PAINT_TIPS: readonly ProPaintTip[] = [
  // =========================================================================
  // 1. PRÉPARATION & SOUS-COUCHE (5)
  // =========================================================================
  {
    id: "prep-zenithal",
    category: "prep",
    level: "essentiel",
    title: "Sous-couche Zénithale (Noir → Gris → Blanc)",
    trick: "Sous-couchez toute la figurine en noir, puis passez un voile de gris à 45° et une légère brume de blanc uniquement par le dessus.",
    why: "Vous créez instantanément une carte d'ombres et de lumières qui reste visible par transparence sous vos couches fines.",
    benchTip: "Ne surchargez pas le blanc : gardez les dessous bien noirs pour que les creux difficiles d'accès restent naturellement ombrés.",
    tags: ["zenithal", "sous-couche", "lumiere", "ombres", "volume"],
    relatedTab: "volumes",
  },
  {
    id: "prep-slapchop",
    category: "prep",
    level: "malin",
    title: "La technique « Slapchop » (Zénithal + Brossage à sec)",
    trick: "Sur une sous-couche noire, faites un gros brossage à sec gris moyen puis un brossage léger blanc/ivoire sur les arêtes avant d'appliquer des peintures Contrast/Speedpaint ou glacis.",
    why: "Les peintures transparentes teintent le blanc en teinte vive, le gris en demi-teinte et laissent le noir dans les creux : 3 niveaux de volume en 1 seul passage.",
    benchTip: "Utilisez de l'Ivoire Os au lieu du Blanc pur pour le dernier brossage afin d'obtenir des couleurs plus chaudes et moins crayeuses.",
    tags: ["slapchop", "contrast", "speedpaint", "rapide", "armee"],
    relatedTab: "volumes",
  },
  {
    id: "prep-warm-spray",
    category: "prep",
    level: "malin",
    title: "Réchauffer la bombe de sous-couche dans l'eau tiède",
    trick: "Plongez le bas de votre bombe dans un bol d'eau tiède (~35–40 °C) pendant 5 minutes puis secouez 2 minutes complètes avant de pulvériser.",
    why: "La chaleur fluidifie les pigments (surtout le blanc titane très lourd) et augmente la pression : zéro grain poudreux sur la figurine.",
    benchTip: "Évitez de bomber sous 12 °C ou par temps très humide (>75 %), et commencez/terminez toujours le jet à côté de la figurine à 20–25 cm.",
    tags: ["bombe", "spray", "granuleux", "blanc", "sous-couche"],
  },
  {
    id: "prep-mold-lines",
    category: "prep",
    level: "essentiel",
    title: "Traquer les lignes de moulage à la lumière rasante",
    trick: "Inclinez la figurine nue sous une lampe forte et grattez les lignes de moulage avec le DOS (côté non tranchant) d'une lame de scalpel.",
    why: "Un lavis ou un brossage à sec multiplie par 10 la visibilité de la moindre ligne de moulage oubliée.",
    benchTip: "Le dos de la lame râpe le plastique sans jamais mordre dedans ni créer d'encoche irréversible.",
    tags: ["ebarbage", "moulage", "preparation", "scalpel"],
  },
  {
    id: "prep-handle",
    category: "prep",
    level: "essentiel",
    title: "Poignée maison (bouchon de liège + Patafix)",
    trick: "Fixez toujours la figurine sur un bouchon de liège, un pot vide ou une poignée avec de la Patafix avant de peindre.",
    why: "Le sébum naturel des doigts empêche l'acrylique d'adhérer et arrache littéralement la peinture sur les arêtes saillantes.",
    benchTip: "Pour peindre une tête ou un bras séparément, percez un micro-trou caché dessous et collez un bout de trombone planté dans un bouchon.",
    tags: ["poignee", "patafix", "doigts", "adherence", "sous-assemblage"],
  },

  // =========================================================================
  // 2. DILUTION, PALETTE & PINCEAUX (7)
  // =========================================================================
  {
    id: "brush-two-thin-coats",
    category: "brush",
    level: "essentiel",
    title: "La règle des « deux couches fines » (consistance lait)",
    trick: "Diluez toujours votre acrylique avec un peu d'eau propre jusqu'à obtenir la texture du lait écrémé, et posez 2 couches fines au lieu d'une couche épaisse.",
    why: "Une couche épaisse bouche les micro-détails de la sculpture et laisse des traces de pinceau irrécupérables.",
    benchTip: "Attendez que la 1ʳᵉ couche soit 100 % sèche (30–60 s) avant de passer la 2ᵉ, sinon le pinceau arrache la peinture semi-sèche et crée des grumeaux.",
    tags: ["dilution", "couches fines", "lait", "traces", "lisse"],
    relatedTab: "mixer",
  },
  {
    id: "brush-hand-test",
    category: "brush",
    level: "malin",
    title: "Le test du dos de la main (ou de l'ongle)",
    trick: "Faites un trait rapide sur le dos de votre pouce avant de toucher la figurine.",
    why: "Si le trait recouvre la couleur de peau tout en laissant voir les micro-stries de votre peau, la dilution est parfaite. Si ça perle en gouttes : trop d'eau. Si ça masque les stries : trop épais.",
    benchTip: "Ce réflexe prend 1 seconde et vous évite 95 % des surcharges sur les visages et les arêtes.",
    tags: ["dilution", "test", "main", "ongle", "controle"],
  },
  {
    id: "brush-wet-palette",
    category: "brush",
    level: "essentiel",
    title: "La palette humide maison en 30 secondes",
    trick: "Boîte plastique plate + 2 feuilles d'essuie-tout (ou éponge fine) imbibées d'eau + 1 feuille de papier cuisson blanc non ciré par-dessus.",
    why: "L'humidité remonte par capillarité et garde vos mélanges frais pendant des heures : indispensable pour les dégradés et les retouches.",
    benchTip: "N'utilisez PAS la palette humide pour les peintures métalliques ou Contrast/Speedpaint (les pigments métalliques traversent le papier et les Contrast se sur-diluent).",
    tags: ["palette humide", "melange", "papier cuisson", "conservation"],
    relatedTab: "mixer",
  },
  {
    id: "brush-ferrule",
    category: "brush",
    level: "essentiel",
    title: "Ne jamais laisser la peinture atteindre la virole",
    trick: "Ne chargez jamais plus de la moitié inférieure des poils : la peinture ne doit jamais toucher la bague métallique (virole).",
    why: "Une fois sèche dans la virole, la peinture agit comme un coin qui écarte définitivement les poils en fourche.",
    benchTip: "Mouillez toujours votre pinceau à l'eau propre puis essuyez-le légèrement AVANT de prendre de la peinture : l'eau occupe la base des poils et bloque la montée du pigment.",
    tags: ["pinceau", "virole", "pointe", "entretien"],
  },
  {
    id: "brush-wick-off",
    category: "brush",
    level: "essentiel",
    title: "Décharger sur sopalin après chaque chargement",
    trick: "Après avoir chargé votre pinceau, effleurez toujours un papier absorbant 1 seconde pour retirer l'excès d'eau du ventre du pinceau.",
    why: "La capillarité d'un pinceau trop gorgé libère une grosse goutte incontrôlable dès que la pointe touche la figurine.",
    benchTip: "C'est le secret n°1 des glacis propres, des yeux précis et des arêtes sans bavure.",
    tags: ["sopalin", "charge", "glacis", "aureoles", "precision"],
    relatedTab: "effects",
  },
  {
    id: "brush-two-water-pots",
    category: "brush",
    level: "malin",
    title: "Toujours deux pots d'eau (Métalliques vs Mats)",
    trick: "Gardez un pot d'eau dédié aux peintures métalliques et un second pot propre pour toutes les autres couleurs.",
    why: "Les micro-paillettes de mica/aluminium flottent dans l'eau et viennent contaminer vos visages, capes et armures mates.",
    benchTip: "Utilisez aussi un vieux pinceau synthétique dédié aux métalliques et aux lavis pour préserver vos meilleurs pinceaux en martre.",
    tags: ["eau", "metallique", "paillettes", "pinceaux", "proprete"],
  },
  {
    id: "brush-soap",
    category: "brush",
    level: "malin",
    title: "Savon à pinceaux + reformer la pointe à chaque fin de séance",
    trick: "Lavez vos pinceaux au savon spécial (ou savon de Marseille doux), rincez, puis faites tourner la pointe dans un soupçon de savon humide pour la sécher en cône fin.",
    why: "Les poils naturels (Kolinsky) gardent leur souplesse et leur pointe rasoir 5× plus longtemps.",
    benchTip: "Ne laissez jamais un pinceau reposer pointe vers le bas dans le pot d'eau : le poids tord les poils en quelques minutes.",
    tags: ["savon", "kolinsky", "entretien", "pointe"],
  },

  // =========================================================================
  // 3. COULEURS DIFFICILES & PIÈGES (6)
  // =========================================================================
  {
    id: "colors-yellow-over-pink",
    category: "colors",
    level: "malin",
    title: "Le secret légendaire du Jaune : peindre sur du Rose !",
    trick: "Pour peindre un jaune éclatant sans passer 8 couches, posez d'abord une base Rose / Magenta, faites un brossage à sec Blanc/Ivoire sur le dessus, puis appliquez votre Jaune.",
    why: "Le jaune acrylique est semi-transparent : par-dessus le blanc il devient jaune vif pur, et par-dessus le rose il vire naturellement en orange chaud magnifique dans les ombres !",
    benchTip: "Fonctionne aussi à merveille avec une base Ocre Doré ou Chair Héroïque si vous voulez un jaune plus naturel/terreux.",
    tags: ["jaune", "rose", "magenta", "couvrance", "secret", "ombre"],
    relatedTab: "shades",
  },
  {
    id: "colors-paint-white",
    category: "colors",
    level: "essentiel",
    title: "Peindre du Blanc sans jamais utiliser de blanc pur en base",
    trick: "Posez une base Gris très clair bleuté (blanc froid/armure) ou Ivoire/Os (blanc chaud/tissu), et réservez le Blanc Titane pur uniquement aux arêtes finales.",
    why: "Si toute la zone est déjà blanc pur, vous n'avez plus aucune marge pour éclaircir et la figurine paraît plate et plâtreuse.",
    benchTip: "L'œil humain lit immédiatement un gris très clair avec des arêtes blanches pures comme un « blanc éclatant ».",
    tags: ["blanc", "ivoire", "gris", "crayeux", "armure"],
    relatedTab: "shades",
  },
  {
    id: "colors-paint-black",
    category: "colors",
    level: "essentiel",
    title: "Peindre du Noir crédible (la règle des 60 % sombres)",
    trick: "Utilisez un gris anthracite très sombre en base, ombrez au Noir pur dans les creux, et limitez vos éclaircissements (gris bleuté ou taupe) aux 30–40 % supérieurs.",
    why: "Si vous éclaircissez trop largement une armure noire, l'œil la lit comme une armure grise.",
    benchTip: "Un fin trait gris-bleu clair sur les arêtes tranchantes donne instantanément cet effet « armure noire de vitrine ».",
    tags: ["noir", "anthracite", "armure", "contraste", "bleu-gris"],
    relatedTab: "shades",
  },
  {
    id: "colors-red-no-pink",
    category: "colors",
    level: "essentiel",
    title: "Éclaircir le Rouge sans tomber dans le rose bonbon",
    trick: "Éclaircissez votre rouge avec de l'Orange Flamme ou de la Chair Héroïque (jamais du blanc pur seul), et ombrez-le avec du Violet Royal ou une pointe de Vert foncé.",
    why: "Le blanc pur désature le rouge en rose pastel crayeux ; l'orange conserve la chaleur et la saturation d'un vrai rouge.",
    benchTip: "Un léger glacis de rouge pur à la toute fin unifie les transitions orange et rend la teinte ultra vibrante.",
    tags: ["rouge", "rose", "orange", "violet", "clair"],
    relatedTab: "shades",
  },
  {
    id: "colors-white-ink",
    category: "colors",
    level: "malin",
    title: "Encre blanche acrylique (ou médium) pour fluidifier le Blanc",
    trick: "Au lieu de noyer votre Blanc Titane avec beaucoup d'eau, mélangez-le avec 1 goutte d'encre blanche acrylique ou de médium mat.",
    why: "Le pigment blanc (dioxyde de titane) est gros et forme vite des grumeaux avec trop d'eau ; l'encre blanche garde le pigment ultra fin et fluide.",
    benchTip: "Redoutable pour les arêtes blanches fines, les yeux et le cœur lumineux des effets plasma/OSL.",
    tags: ["blanc", "encre", "grumeaux", "medium", "fluide"],
    relatedTab: "mixer",
  },
  {
    id: "colors-mother-color",
    category: "colors",
    level: "avance",
    title: "La « Mère Couleur » (Mother Color) pour unifier toute une figurine",
    trick: "Ajoutez ~10 % d'une même couleur d'ambiance (ex. Ivoire Os pour un soleil chaud, ou Bleu/Violet pour la nuit) dans TOUS vos mélanges de la figurine.",
    why: "Même avec 5 couleurs différentes (armure, cape, cuir, peau, bannière), tout semble baigner dans la même atmosphère lumineuse.",
    benchTip: "Vous pouvez aussi utiliser une seule couleur d'ombre commune (ex. Violet Royal) dans toutes vos ombres.",
    tags: ["harmonie", "ambiance", "unification", "hue shifting", "palette"],
    relatedTab: "hueshift",
  },

  // =========================================================================
  // 4. OMBRES, LAVIS & CONTRASTES (5)
  // =========================================================================
  {
    id: "shading-recess",
    category: "shading",
    level: "essentiel",
    title: "« Recess Shading » : cibler les creux au lieu de tout noyer",
    trick: "Plutôt que de badigeonner toute la figurine de lavis (qui salit les surfaces planes), guidez le lavis uniquement dans les creux et autour des rivets avec un pinceau fin.",
    why: "Vous gardez des aplats propres et lumineux sans avoir à repeindre toute la base derrière.",
    benchTip: "Humidifiez légèrement le creux à l'eau claire avant de déposer la goutte de lavis : la capillarité fait filer l'ombre toute seule.",
    tags: ["lavis", "wash", "creux", "recess", "propre"],
    relatedTab: "effects",
  },
  {
    id: "shading-puddle-vacuum",
    category: "shading",
    level: "malin",
    title: "Le pinceau propre humide « aspirateur à flaques »",
    trick: "Dès qu'un lavis ou une Contrast fait une flaque trop épaisse sur une zone plane, rincez vite votre pinceau, essuyez-le sur sopalin et touchez la flaque avec la pointe.",
    why: "Les poils secs/humides aspirent instantanément l'excédent par capillarité avant qu'il ne sèche en auréole disgracieuse.",
    benchTip: "Faites-le dans les 15–20 premières secondes, jamais quand le lavis commence déjà à gélifier.",
    tags: ["flaque", "aureole", "lavis", "sauvetage", "contrast"],
  },
  {
    id: "shading-oil-wash",
    category: "shading",
    level: "avance",
    title: "Le Lavis à l'Huile (Oil Wash) + White Spirit",
    trick: "Vernissez en satiné/brillant, appliquez une peinture à l'huile diluée au White Spirit sans odeur dans les creux, attendez 20 min, puis essuyez les reliefs avec un coton-tige légèrement humidifié.",
    why: "La tension de surface de l'huile est minuscule : elle file dans chaque micro-creux comme par magie et s'efface proprement sur les zones hautes sans auréole.",
    benchTip: "Travaillez dans une pièce aérée et utilisez du White Spirit sans odeur (artiste) qui n'attaque pas l'acrylique sèche dessous.",
    tags: ["huile", "oil wash", "white spirit", "grimdark", "creux"],
  },
  {
    id: "shading-blacklining",
    category: "shading",
    level: "malin",
    title: "Le « Blacklining » (ou Darklining) entre matériaux",
    trick: "Tracez une micro-ligne très sombre (marron très foncé, bleu nuit ou noir dilué) à la frontière exacte entre deux éléments différents (ceinture/tunique, peau/armure, métal/bois).",
    why: "Cette fine séparation d'ombre artificielle empêche les couleurs de baver visuellement l'une sur l'autre et double la lisibilité à distance de jeu.",
    benchTip: "Un marron très foncé ou un bleu nuit rend le trait plus naturel et moins « BD » que le noir pur.",
    tags: ["blacklining", "lisibilite", "separation", "contraste", "details"],
  },
  {
    id: "shading-bw-photo",
    category: "shading",
    level: "malin",
    title: "Le test photo Noir & Blanc au smartphone",
    trick: "Prenez votre figurine en photo avec votre téléphone et passez l'image en filtre Noir & Blanc.",
    why: "Sans la distraction des couleurs, vous voyez immédiatement si vos contrastes clair/sombre sont assez forts ou si tout se fond dans un gris moyen plat.",
    benchTip: "Visez toujours des creux presque noirs et des points focaux (tête, épaules, arme) très clairs.",
    tags: ["valeurs", "noir et blanc", "contraste", "photo", "lecture"],
    relatedTab: "volumes",
  },

  // =========================================================================
  // 5. ÉCLAIRCISSEMENTS & DÉGRADÉS (5)
  // =========================================================================
  {
    id: "blending-edge-side",
    category: "blending",
    level: "essentiel",
    title: "Éclaircissement d'arêtes sur la TRANCHE du pinceau",
    trick: "Au lieu d'essayer de tracer une ligne droite avec la pointe, inclinez votre pinceau à 45° et faites glisser le côté des poils le long de l'arête saillante.",
    why: "Le relief de la figurine guide le pinceau tout seul : trait ultra régulier, fin et sans tremblement.",
    benchTip: "Diluez un peu moins que pour une base, essuyez l'excès sur sopalin, et appuyez vos deux poignets l'un contre l'autre (et coudes sur la table) pour stabiliser vos mains.",
    tags: ["aretes", "edge highlight", "tranche", "stabilite", "precision"],
    relatedTab: "effects",
  },
  {
    id: "blending-brush-direction",
    category: "blending",
    level: "essentiel",
    title: "Tirez toujours le pinceau VERS là où vous voulez le plus de pigment",
    trick: "En glacis ou en dégradé, posez le pinceau côté transition et soulevez-le là où la couleur doit être la plus intense.",
    why: "Physiquement, le pinceau dépose le gros de sa goutte de pigment à l'endroit exact où il quitte la surface.",
    benchTip: "Donc : pour éclaircir, tirez VERS le sommet lumineux ; pour ombrer, tirez VERS le fond du creux !",
    tags: ["glacis", "direction", "degrade", "pigment", "fondu"],
    relatedTab: "gradients",
  },
  {
    id: "blending-glaze-patience",
    category: "blending",
    level: "avance",
    title: "Glacis sans auréole : 3 passages quasi secs valent mieux qu'1 flaque",
    trick: "Diluez votre peinture à 1:5–1:7, essuyez 80 % du liquide sur sopalin, puis passez des voiles ultra fins en laissant sécher 15 s entre chaque passage.",
    why: "Chaque passage reste invisible isolément, mais au 3ᵉ passage la démarcation entre deux bandes disparaît comme par magie.",
    benchTip: "Pour gagner du temps, passez votre glacis sur 3 zones différentes à la suite : le temps de finir la 3ᵉ, la 1ʳᵉ est déjà sèche !",
    tags: ["glacis", "glazing", "fondu", "transition", "voile"],
    relatedTab: "effects",
  },
  {
    id: "blending-stippling",
    category: "blending",
    level: "malin",
    title: "Stippling (Tapotage) & micro-hachures pour cuirs et tissus",
    trick: "Au lieu de lisser un dégradé pendant 30 minutes sur un cuir ou une cape, tapotez des dizaines de micro-points (stippling) ou de fines rayures croisées.",
    why: "À distance normale, l'œil fusionne les points en un dégradé naturel TOUT en ajoutant instantanément la texture grainée du cuir ou du tissu usé.",
    benchTip: "Ajoutez quelques micro-rayures Ivoire Os sur les bords des sacoches et bottes pour simuler le cuir griffé.",
    tags: ["stippling", "texture", "cuir", "tissu", "rayures"],
  },
  {
    id: "blending-damp-drybrush",
    category: "blending",
    level: "malin",
    title: "Le brossage à sec « humide » au pinceau de maquillage",
    trick: "Utilisez un petit pinceau rond touffu de maquillage légèrement humidifié (jamais trempé), essuyez la peinture sur une surface texturée (pas du sopalin !) avant de brosser.",
    why: "Le sopalin absorbe toute l'humidité de l'acrylique et ne laisse que des pigments secs qui font un aspect crayeux/poussiéreux. Une planche texturée garde l'acrylique souple et soyeuse.",
    benchTip: "Résultat bluffant sur les armures, les fourrures, la pierre et les socles, sans aucune poussière.",
    tags: ["brossage", "drybrush", "maquillage", "crayeux", "texture"],
  },

  // =========================================================================
  // 6. VISAGES, PEAUX & YEUX (5)
  // =========================================================================
  {
    id: "faces-eyes-first",
    category: "faces",
    level: "malin",
    title: "Peindre les yeux en PREMIER (avant le reste du visage)",
    trick: "Une fois la couche de base chair posée, peignez tout de suite le blanc cassé et la pupille de l'œil, puis venez recadrer proprement les paupières avec votre couleur peau.",
    why: "Il est 10× plus facile de réduire un œil un peu trop grand en peignant autour que de viser un trou de 0,5 mm sans déborder sur un visage déjà éclairci.",
    benchTip: "Utilisez un blanc cassé / ivoire (jamais du blanc titane pur) pour le blanc de l'œil afin d'éviter un regard artificiel.",
    tags: ["yeux", "visage", "paupieres", "precision", "peau"],
  },
  {
    id: "faces-vertical-pupil",
    category: "faces",
    level: "malin",
    title: "Trait vertical (et non point) pour la pupille",
    trick: "Au lieu d'essayer de poser un point rond au milieu de l'œil, tracez un fin trait vertical allant de la paupière supérieure jusqu'en bas (légèrement décalé vers le nez ou le côté).",
    why: "Sur un vrai visage humain, l'iris touche presque toujours la paupière supérieure : un point isolé entouré de blanc donne instantanément un air fou ou terrifié !",
    benchTip: "Un feutre technique à pointe 0,05 mm (Micron) ou un marron très foncé fonctionne aussi très bien pour la pupille.",
    tags: ["pupille", "yeux", "regard", "visage", "trait"],
  },
  {
    id: "faces-three-zones",
    category: "faces",
    level: "avance",
    title: "Les 3 zones de couleur d'un visage vivant",
    trick: "Passez un glacis ultra discret d'Ocre/Jaune sur le front, de Rouge/Rose sur les joues/nez/oreilles, et de Bleu-Gris sur la mâchoire (barbe naissante).",
    why: "Dans la réalité, la peau est plus fine sur l'os du front, plus irriguée de sang au milieu du visage, et ombrée par les follicules pileux en bas.",
    benchTip: "Les glacis doivent être à peine perceptibles (1:8) : on ne doit pas voir du maquillage, juste sentir que le visage est vivant.",
    tags: ["visage", "peau", "glacis", "barbe", "realisme"],
    relatedTab: "shades",
  },
  {
    id: "faces-brow-shadow",
    category: "faces",
    level: "essentiel",
    title: "À 28 mm, une belle ombre sous l'arcade vaut mieux qu'un œil raté",
    trick: "Pour les troupes de base en 28–32 mm, posez simplement un ombrage brun-violet profond dans les orbites et éclaircissez l'arête du nez, les pommettes et l'arcade sourcilière.",
    why: "À distance de jeu (60 cm), l'œil humain lit naturellement l'ombre de l'arcade comme un regard expressif, alors qu'un œil blanc trop gros casse toute la figurine.",
    benchTip: "Gardez les yeux détaillés pour vos héros, capitaines et bustes.",
    tags: ["visage", "28mm", "troupes", "yeux", "ombre"],
  },
  {
    id: "faces-purple-glaze",
    category: "faces",
    level: "malin",
    title: "Une touche de pourpre/rouge dans les ombres de la peau",
    trick: "Mélangez une micro-pointe de Cramoisi ou de Violet dans votre ombre de peau (Terre de Sienne) au lieu d'utiliser du noir ou du gris.",
    why: "Le sang sous la peau réchauffe les ombres ; le noir/gris donne immédiatement un teint cadavérique ou sale.",
    benchTip: "Ajoutez aussi un très fin glacis rosé sur la lèvre inférieure, les phalanges et les coudes.",
    tags: ["peau", "ombres", "sang", "violet", "chair"],
    relatedTab: "shades",
  },

  // =========================================================================
  // 7. MÉTAUX, NMM & EFFETS SPÉCIAUX (6)
  // =========================================================================
  {
    id: "fx-gloss-under-metal",
    category: "fx",
    level: "malin",
    title: "Base noire brillante sous les peintures métalliques (TMM)",
    trick: "Posez une couche de noir brillant (ou vernis brillant sur base noire) avant d'appliquer un acier clair ou du chrome.",
    why: "Une surface parfaitement lisse aligne les micro-paillettes métalliques dans le même plan : le métal brille 2× plus comme un vrai miroir.",
    benchTip: "Pour l'or classique (TMM), préférez une base Marron chaud / Terre de Sienne pour une couvrance parfaite en 2 couches.",
    tags: ["metallique", "tmm", "brillant", "acier", "or"],
    relatedTab: "effects",
  },
  {
    id: "fx-silver-in-gold",
    category: "fx",
    level: "malin",
    title: "Une pointe d'Argent pur dans l'Or pour les arêtes finales",
    trick: "Pour éclaircir un or métallique (TMM), ne rajoutez pas du jaune : mélangez 1:1 votre Or avec de l'Argent clair, puis posez de minuscules points d'Argent pur sur les sommets.",
    why: "Un reflet spéculaire sur de l'or poli reflète la lumière blanche du ciel, ce qui paraît presque argenté sur les micro-arêtes.",
    benchTip: "Ombrez votre or au lavis Marron/Sépia ou Violet très dilué pour un contraste royal.",
    tags: ["or", "argent", "tmm", "aretes", "reflet"],
    relatedTab: "effects",
  },
  {
    id: "fx-osl-white-core",
    category: "fx",
    level: "essentiel",
    title: "OSL (Plasma, Torche, Yeux lumineux) : la règle du cœur blanc",
    trick: "Peignez toujours le centre exact de la source lumineuse en Blanc pur (ou quasi blanc), la zone autour en couleur très saturée, et le halo projeté en glacis plus sombre.",
    why: "Sans cœur quasi blanc, l'œil ne croit pas que l'objet émet de la lumière : il voit juste une tache de peinture colorée.",
    benchTip: "Ne faites jamais un halo lumineux plus clair que la source elle-même, et restez très subtil sur le rayon du halo.",
    tags: ["osl", "plasma", "lumiere", "torche", "glow"],
    relatedTab: "hueshift",
  },
  {
    id: "fx-battle-damage",
    category: "fx",
    level: "malin",
    title: "Éraflures & Battle Damage 3D en 2 coups (Éponge + Arête claire)",
    trick: "Tapotez un petit morceau de mousse (blister) chargé en marron très foncé/noir sur les bords d'armure, puis soulignez le BORD INFÉRIEUR de chaque éclat d'un micro-trait très clair.",
    why: "Le trait sombre imite le trou sans peinture et le micro-trait clair juste dessous capte la lumière zénithale : illusion 3D de profondeur immédiate !",
    benchTip: "Essuyez presque toute la peinture de la mousse sur un papier avant de tapoter, et concentrez les impacts sur les zones exposées (genoux, épaulières, bouclier).",
    tags: ["battle damage", "usure", "eponge", "eraflures", "realisme"],
  },
  {
    id: "fx-rust-verdigris",
    category: "fx",
    level: "malin",
    title: "Rouille & Vert-de-gris crédibles (uniquement dans les creux)",
    trick: "Pour le bronze oxydé, déposez un lavis Turquoise très dilué uniquement dans les creux et autour des rivets. Pour la rouille, utilisez un lavis Terre de Sienne puis une micro-pointe d'Orange dans les recoins.",
    why: "Dans la réalité, l'eau stagne dans les creux et les vis, tandis que les arêtes frottent et restent brillantes (reposez un soupçon de métal clair sur les arêtes !).",
    benchTip: "Le contraste entre un métal froid/gris et une pointe de rouille orange (couleurs complémentaires) attire irrésistiblement le regard.",
    tags: ["rouille", "vert-de-gris", "oxydation", "bronze", "rivets"],
    relatedTab: "wheel",
  },
  {
    id: "fx-gems",
    category: "fx",
    level: "malin",
    title: "Peindre une gemme ou lentille en 3 étapes chrono",
    trick: "1) Base très sombre sur toute la gemme ; 2) Croissant de couleur vive puis très claire sur le bas opposé à la lumière ; 3) Minuscule point de Blanc pur dans le coin sombre en haut.",
    why: "La lumière traverse la gemme transparente et se concentre en bas (réfraction), tandis que le point blanc en haut simule le reflet direct du soleil sur la surface vitreuse.",
    benchTip: "Terminez par une goutte de vernis brillant uniquement sur la gemme une fois la figurine vernie en mat.",
    tags: ["gemme", "lentille", "bijou", "reflet", "vernis"],
  },

  // =========================================================================
  // 8. SOCLAGE, VERNIS & FINITIONS (4)
  // =========================================================================
  {
    id: "basing-inverse-contrast",
    category: "basing",
    level: "essentiel",
    title: "Le socle en contraste inversé pour détacher la figurine",
    trick: "Figurine sombre/froide → socle plus clair/chaud (désert, pierre claire, terre ocre). Figurine claire/chaude → socle sombre/froid (ardoise, terre humide, ruines sombres).",
    why: "Si une figurine verte se tient sur un socle vert de même luminosité, elle disparaît visuellement sur la table.",
    benchTip: "Gardez toujours le socle légèrement moins saturé que la figurine pour qu'il la mette en valeur sans lui voler la vedette.",
    tags: ["socle", "contraste", "composition", "lisibilite"],
    relatedTab: "wheel",
  },
  {
    id: "basing-matte-then-gloss",
    category: "basing",
    level: "essentiel",
    title: "Vernis mat global + retouche vernis brillant au pinceau",
    trick: "Passez un vernis mat (ou ultra-mat) sur toute la figurine pour unifier les différences de brillance entre lavis et acryliques, puis repassez au pinceau du vernis brillant uniquement sur les yeux, gemmes, sang, bave et métaux polis.",
    why: "Le vernis mat donne un aspect velouté pro et efface les traces de lavis brillants, mais il éteint l'éclat des métaux et des surfaces humides.",
    benchTip: "Contraster les textures (tissu ultra-mat vs gemme/métal brillant) rend la figurine incroyablement réaliste.",
    tags: ["vernis", "mat", "brillant", "texture", "protection"],
  },
  {
    id: "basing-black-rim",
    category: "basing",
    level: "essentiel",
    title: "Toujours finir le rebord du socle en Noir mat impeccable",
    trick: "En toute dernière étape, passez 2 couches fines de Noir mat propre tout autour de la tranche du socle.",
    why: "Comme le cadre noir d'un tableau, un rebord net et uni donne immédiatement un aspect soigné et terminé à toute votre armée.",
    benchTip: "Évitez de laisser des taches de texture ou de brossage à sec déborder sur la tranche.",
    tags: ["socle", "rebord", "noir", "finition"],
  },
  {
    id: "basing-tie-boots",
    category: "basing",
    level: "malin",
    title: "Lier la figurine à son socle par un léger voile sur les bottes",
    trick: "Passez un très léger brossage à sec (ou pigment sec / glacis très dilué) de la couleur du sol sur le bas des bottes et l'ourlet de la cape.",
    why: "Ce détail de 30 secondes donne l'impression que la figurine marche vraiment dans son décor plutôt que d'être collée dessus.",
    benchTip: "Restez très léger : mieux vaut trop discret que des bottes englouties dans la boue.",
    tags: ["socle", "bottes", "pigments", "poussiere", "integration"],
  },

  // =========================================================================
  // 9. SAUVETAGE & PRODUCTIVITÉ (5)
  // =========================================================================
  {
    id: "workflow-10s-rescue",
    category: "workflow",
    level: "essentiel",
    title: "Débordement frais ? Sauvetage en 10 secondes à l'eau claire",
    trick: "Si vous débordez sur une zone déjà finie et sèche, ne paniquez pas : rincez immédiatement votre pinceau, déposez une goutte d'eau propre sur le débordement, frottez très doucement puis absorbez avec un pinceau essuyé ou un coin de sopalin.",
    why: "Tant que l'acrylique est fraîche (< 10–15 s), elle se redissout totalement dans l'eau sans abîmer la peinture sèche dessous.",
    benchTip: "N'attendez pas qu'elle sèche pour « repeindre par-dessus » : laver tout de suite laisse 0 surépaisseur.",
    tags: ["rate", "debordement", "sauvetage", "eau", "correction"],
  },
  {
    id: "workflow-strip-ipa",
    category: "workflow",
    level: "malin",
    title: "Décaper une figurine plastique sans la faire fondre (IPA 99 %)",
    trick: "Faites tremper la figurine ratée 20–30 min dans de l'alcool isopropylique (IPA 99 %) ou du nettoyant sols type Glanzer, puis frottez doucement à la vieille brosse à dents.",
    why: "L'IPA décolle la peinture acrylique en douceur sans jamais attaquer le plastique polystyrène ni le métal.",
    benchTip: "N'utilisez JAMAIS d'acétone (ou dissolvant ongles avec acétone) sur du plastique ou de la résine : elle les fait fondre instantanément ! Et portez des gants.",
    tags: ["decapage", "ipa", "alcool", "acetone", "plastique"],
  },
  {
    id: "workflow-arm-length",
    category: "workflow",
    level: "essentiel",
    title: "La règle du « bout de bras » (60 cm)",
    trick: "Posez régulièrement votre figurine sur la table et regardez-la à bout de bras (~60 cm) au lieu de rester collé à 15 cm sous la loupe.",
    why: "Les micro-défauts qui vous obsèdent de près sont totalement invisibles en vrai, alors que les manques de contraste sautent aux yeux à 60 cm.",
    benchTip: "Excellent remède anti-perfectionnisme pour vraiment terminer vos figurines et vos armées.",
    tags: ["recul", "60cm", "tabletop", "perfectionnisme", "contraste"],
  },
  {
    id: "workflow-batch-5",
    category: "workflow",
    level: "malin",
    title: "Peindre en lots (« Batch Painting ») de 5 figurines maximum",
    trick: "Pour une escouade de 10 ou 20 figurines, peignez-les par petits lots de 3 à 5 figurines à la fois plutôt que toutes ensemble.",
    why: "À 5 figurines, le temps de peindre la 5ᵉ, la 1ʳᵉ est sèche (zéro temps mort) et vous rentabilisez vos mélanges sans subir la lassitude psychologique de peindre 20 paires de bottes d'affilée.",
    benchTip: "Peignez toujours 1 figurine test complète en premier pour valider votre schéma avant de lancer le lot.",
    tags: ["batch", "armee", "productivite", "rapidite", "escouade"],
  },
  {
    id: "workflow-daylight-lamp",
    category: "workflow",
    level: "essentiel",
    title: "Lampe de bureau Lumière du Jour (5000K–6500K, IRC ≥ 90)",
    trick: "Peignez sous une lampe LED blanc neutre / lumière du jour (5000K à 6500K) avec un bon indice de rendu des couleurs (IRC / CRI ≥ 90).",
    why: "Une ampoule chaude de salon (2700K–3000K) teinte tout en jaune : vous ne distinguez plus vos nuances de jaune, d'ocre, de peau ni de vert froid.",
    benchTip: "Une double lampe (ou barre LED large au-dessus) supprime aussi les ombres portées de votre propre main sur la figurine.",
    tags: ["lampe", "lumiere", "5000k", "irc", "couleurs"],
  },
];

function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export interface ProPaintTipFilter {
  category?: TipCategoryId | "all";
  level?: TipLevel | "all";
  query?: string;
  onlyFavorites?: boolean;
  favoriteIds?: ReadonlySet<string> | readonly string[];
}

export function filterProPaintTips(
  tips: readonly ProPaintTip[],
  filter: ProPaintTipFilter,
): ProPaintTip[] {
  const favSet =
    filter.favoriteIds instanceof Set
      ? filter.favoriteIds
      : new Set(filter.favoriteIds ?? []);
  const q = normalizeSearch(filter.query ?? "");

  return tips.filter((tip) => {
    if (filter.category && filter.category !== "all" && tip.category !== filter.category) {
      return false;
    }
    if (filter.level && filter.level !== "all" && tip.level !== filter.level) {
      return false;
    }
    if (filter.onlyFavorites && !favSet.has(tip.id)) {
      return false;
    }
    if (q.length > 0) {
      const haystack = normalizeSearch(
        `${tip.title} ${tip.trick} ${tip.why} ${tip.benchTip} ${tip.tags.join(" ")}`,
      );
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}
