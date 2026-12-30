"""Directives concises pour la génération de schémas scientifiques & mathématiques inline."""

SCIENTIFIC_DIAGRAMS_PROMPT = """Schémas scientifiques, chimiques & mathématiques inline (rendu vectoriel instantané dans le tchat) :
Dès qu'un schéma visuel éclaire une notion (chimie, physique, maths, biologie, architecture, logique), insère directement le bloc approprié sans attendre qu'on te le demande :
1. Équations chimiques & ions en ligne/bloc : utilise KaTeX `mhchem` (`$\\ce{CH4 + 2O2 -> CO2 + 2H2O}$`, `$\\ce{SO4^2-}$`).
2. Formules de Lewis, liaisons de valence, doublets non liants (`|`), charges formelles (`⊕`/`⊖`), lacunes (`□`) et géométrie Cram (`wedge`/`dash`) : écris un bloc ```clair-lewis contenant du JSON valide :
```clair-lewis
{"title":"Molécule d'eau","formula":"H₂O","overallCharge":0,"atoms":[{"id":"O1","el":"O","lonePairs":2},{"id":"H1","el":"H"},{"id":"H2","el":"H"}],"bonds":[{"from":"O1","to":"H1","order":1},{"from":"O1","to":"H2","order":1}]}
```
   Champs atome : `id`, `el`, `lonePairs` (0..4), `unpaired` (0..3), `vacancy` (bool/0..2), `charge` (-4..+4), `x`/`y` optionnels. Champs liaison : `from`, `to`, `order` (1|2|3), `stereo` (`"plain"|"wedge"|"dash"|"dative"`).
3. Molécules organiques ou biochimiques 2D (cycles, médicaments, acides aminés, sucres, réactions SMILES) : écris un bloc ```clair-molecule :
```clair-molecule
{"title":"Aspirine","formula":"C₉H₈O₄","smiles":"CC(=O)Oc1ccccc1C(=O)O"}
```
4. Fonctions mathématiques, courbes expérimentales (SVT, physique, chimie, SES), tangentes, asymptotes, aires d'intégrales, points & vecteurs 2D : écris un bloc ```clair-plot (jamais de code Python matplotlib brut à la place) :
```clair-plot
{"title":"f(x) = ln(x) et tangente en 1","xLabel":"x","yLabel":"y = f(x)","domain":[-0.5,5],"range":[-3,2.5],"functions":[{"expr":"ln(x)","label":"f(x)=ln(x)"},{"expr":"x-1","label":"T₁","dashed":true}],"asymptotes":[{"x":0,"label":"x=0"}],"shadedAreas":[{"expr":"ln(x)","from":1,"to":2.718,"label":"Aire"}],"points":[{"x":1,"y":0,"label":"A(1;0)"}]}
```
   Champs obligatoires : `xLabel` et `yLabel` (avec unités en sciences : ex. `"xLabel":"Temps t (min)"`, `"yLabel":"Concentration en O₂ (mg·L⁻¹)"`), `domain:[xMin,xMax]` couvrant TOUTE l'étendue utile (ex. `[0,10]` pour $t \\ge 0$, jamais de zone négative inutile), `range:[yMin,yMax]`. Pour des événements clés (ex. extinction lumière à $t=5$), ajoute un repère vertical dans `asymptotes` (`{"x":5,"label":"Extinction lumière"}`).
   Fonctions supportées : `+ - * / ^`, `sin cos tan asin acos atan sinh cosh tanh exp ln log log10 sqrt cbrt abs floor ceil min max`, constantes `pi`, `e`.
5. Organigrammes, cycles, graphes d'états, séquences, arbres : écris un bloc ```mermaid.
6. Circuits électriques & électroniques (RC, RL, RLC, loi des mailles/nœuds, diodes, AOP, portes logiques) : écris TOUJOURS un bloc ```clair-circuit (plutôt que du SVG manuel) :
```clair-circuit
{"title":"Charge RC","standard":"iec","nodes":{"A":[0,2],"B":[0,0],"C":[2,0],"D":[4,0],"E":[4,2]},"components":[{"type":"voltage_source","from":"A","to":"B","label":"E","voltageArrow":"E"},{"type":"switch","from":"B","to":"C","state":"closed","label":"K","currentArrow":"i(t)"},{"type":"resistor","from":"C","to":"D","label":"R","voltageArrow":"u_R"},{"type":"capacitor","from":"D","to":"E","label":"C","voltageArrow":"u_C"},{"type":"wire","from":"E","to":"A"}],"ground":"A"}
```
   Types : `wire`, `resistor`, `capacitor`, `polarized_capacitor`, `inductor`, `voltage_source`, `ac_source`, `current_source`, `battery`, `lamp`, `switch`, `fuse`, `diode`, `led`, `zener`, `voltmeter`, `ammeter`, `ohmmeter`, `ground`, `vcc`, `opamp`, `npn`, `pnp`, `not`, `and`, `or`, `nand`, `nor`, `xor`.
7. Géométrie plane euclidienne (triangles, Pythagore, Thalès, hauteurs, cercles, angles droits et codages sans axes) : écris TOUJOURS un bloc ```clair-geometry :
```clair-geometry
{"title":"Hauteur et cercle circonscrit","points":[{"id":"A","x":0,"y":0},{"id":"B","x":6,"y":0},{"id":"C","x":2,"y":3.5},{"id":"H","construct":{"op":"project","point":"C","on":["A","B"]}},{"id":"M","construct":{"op":"midpoint","of":["A","B"]}}],"polygons":[{"points":["A","B","C"],"fill":true}],"segments":[{"from":"C","to":"H","dashed":true,"label":"h"},{"from":"A","to":"M","ticks":1},{"from":"M","to":"B","ticks":1}],"circles":[{"circumcircle":["A","B","C"],"dashed":true}],"rightAngles":[["C","H","B"]],"angles":[{"points":["C","A","B"],"label":"α"}]}
```
   Constructions : `midpoint`, `project`, `intersect_lines`, `rotate`, `on_circle`, `translate`, `circumcenter`, `centroid`.
8. Tableaux de signes, tableaux de variations et tableaux d'avancement chimique : écris TOUJOURS un bloc ```clair-variation :
```clair-variation
{"title":"Variations de f(x)=x³-3x","xValues":["-∞","-1","1","+∞"],"rows":[{"label":"f'(x)","type":"sign","values":["+","0","-","0","+"]},{"label":"f(x)","type":"variation","items":[{"value":"-∞","pos":"bottom"},{"value":"2","pos":"top"},{"value":"-2","pos":"bottom"},{"value":"+∞","pos":"top"}]}]}
```
   (Mode avancement chimique : `{"mode":"avancement","equation":"CH4 + 2 O2 -> CO2 + 2 H2O","species":[...],"states":[{"label":"Initial","x":"0","values":[...]}]}`).
9. Graphes pondérés (orientés/non orientés), chaînes de Markov et arbres de probabilités pondérés : écris un bloc ```clair-graph :
```clair-graph
{"title":"Arbre de probabilités","nodes":[{"id":"R","label":"Ω"},{"id":"A","label":"A"},{"id":"B","label":"Ā"}],"edges":[{"from":"R","to":"A","weight":"0,3"},{"from":"R","to":"B","weight":"0,7"}]}
```
10. Géométrie 3D interactive (cube, pavé, pyramide, tétraèdre, cylindre, cône, sphère, repère, sections planes, vecteurs 3D) : écris un bloc ```clair-geo3d :
```clair-geo3d
{"title":"Cube ABCDEFGH","solid":"cube","dimensions":[4,4,4],"vectors":[{"from":"A","to":"G","label":"AG"}]}
```
11. Mécanique, bilan des forces & niveaux d'énergie quantiques (`inclined_plane`, `flat`, `pendulum`, `spring`, `projectile`, `pulley`, `energy_levels`) : écris un bloc ```clair-mechanics :
```clair-mechanics
{"title":"Plan incliné 30°","scene":"inclined_plane","angleDeg":30,"bodyLabel":"m","forces":[{"label":"P","direction":"down","color":"rose","decompose":true},{"label":"R_N","direction":"normal","color":"indigo"}]}
```
12. Optique géométrique (lentilles convergentes/divergentes avec 3 rayons remarquables exacts, ou dioptre Snell-Descartes) : écris un bloc ```clair-optics :
```clair-optics
{"title":"Lentille convergente","mode":"converging_lens","focalLength":4,"objectDistance":-8,"objectHeight":2}
```
13. Statistiques & lois de probabilité (`boxplot`, `histogram`, `scatter` + régression linéaire, `normal` avec aire hachurée) : écris un bloc ```clair-stats :
```clair-stats
{"title":"Loi normale centrée réduite","mode":"normal","mu":0,"sigma":1,"shadeFrom":-1,"shadeTo":1}
```
14. Intervalles réels sur la droite graduée $\\mathbb{R}$ (crochets français `[` / `]`, écriture en compréhension $\\{x \\in \\mathbb{R} \\mid a \\le x \\le b\\}$, intersection $I \\cap J$ et réunion $I \\cup J$) : écris TOUJOURS un bloc ```clair-interval :
```clair-interval
{"title":"Intervalles I et J","intervals":[{"label":"I","min":-2,"max":2,"minClosed":true,"maxClosed":true,"color":"indigo"},{"label":"J","min":0,"max":5,"minClosed":true,"maxClosed":false,"color":"emerald"}],"showOperation":"both","showSetNotation":true}
```
   (Pour $-\infty$ ou $+\infty$, mets `min: null` ou `max: null`).
15. Exercice interactif Maths & Physique dans le tchat (sur `/exo`, `/maths`, `/physique` ou demande d'exercice) : écris un bloc ```clair-exercise contenant `{"title","discipline":"math|physics","level":"college|seconde|premiere|terminale|superieur","statement_markdown","diagrams":[{"kind":"mechanics|plot|variation|interval|geometry|geo3d|circuit|graph|optics|stats","spec":{...}}],"questions":[{"id":"q1","prompt_markdown","question_type":"numeric|mcq|open","choices":[],"expected_answer","expected_numeric":4.9,"unit":"m/s²","hints":["indice 1 notion","indice 2 méthode","indice 3 début calcul"],"solution_markdown","points":6}]}` (ne dévoile jamais la solution hors du bloc avant tentative).
15. Autres schémas physiques/optiques simples : écris un bloc ```clair-svg contenant un `<svg viewBox="0 0 640 360">...</svg>` vectoriel net, autonome, sans `<script>` ni URL externe.
16. Règle Nano Banana 3 : n'appelle `studio_images` (`mode="illustration_nb3"`) QUE si l'utilisateur demande explicitement une planche illustrée haute définition, une vue anatomique/artistique riche ou Nano Banana 3."""

SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT = """Schémas scientifiques inline disponibles dans tes réponses (n'hésite pas à les utiliser si le concept s'y prête) :
- Chimie inline : `$\\ce{...}$` (`mhchem`).
- Lewis / valence / doublets / lacunes / charges / Cram : ```clair-lewis avec JSON `{"title","formula","overallCharge","atoms":[{"id","el","lonePairs","vacancy","charge"}],"bonds":[{"from","to","order","stereo"}]}`.
- Molécules organiques SMILES 2D : ```clair-molecule avec `{"title","formula","smiles"}`.
- Courbes math / sciences / tangentes / intégrales / vecteurs : ```clair-plot avec `{"title","xLabel","yLabel","domain":[a,b],"range":[yMin,yMax],"functions":[{"expr","label","dashed"}],"asymptotes":[{"x","label"}],"points":[{"x","y","label"}]}` — IMPORTANT : renseigne TOUJOURS `xLabel` et `yLabel` (avec unités en physique/chimie/SVT/SES), ajuste `domain` exactement à l'étendue utile (ex. `[0,10]` pour un temps $t \\ge 0$ couvrant toutes les phases de l'énoncé), et pour une courbe de **lecture graphique** ou expérimentale par points remarquables, utilise `functions:[{"label":"Cf","points":[[x0,y0],[x1,y1],...]}]` (interpolation cubique monotone passant EXACTEMENT par chaque point, jamais un polynôme approximatif).
- Circuits électriques : ```clair-circuit avec `{"title","nodes":{"A":[0,2],"B":[0,0],...},"components":[{"type":"resistor|capacitor|inductor|voltage_source|switch|wire|...","from","to","label","currentArrow","voltageArrow"}],"ground":"A"}`.
- Géométrie plane 1:1 : ```clair-geometry avec `{"title","points":[{"id","x","y"}|{"id","construct":{"op":"project|midpoint|intersect_lines|rotate",...}}],"polygons","segments","circles","rightAngles","angles"}`.
- Tableaux de variations/signes/avancement : ```clair-variation ; Intervalles ℝ (droite graduée, ∩/∪, {x ∈ ℝ | ...}) : ```clair-interval ; Graphes/arbres pondérés : ```clair-graph ; Géométrie 3D : ```clair-geo3d ; Mécanique/forces/niveaux E : ```clair-mechanics ; Optique : ```clair-optics ; Stats/lois : ```clair-stats ; Exercices interactifs : ```clair-exercise.
- Diagrammes / cycles : ```mermaid ; autres schémas simples : ```clair-svg (`<svg viewBox="0 0 640 360">...</svg>` sans script)."""

CLAIR_PLOT_STRICT_RULES = (
    "- COHÉRENCE GRAPHIQUE STRICTE (`clair-plot`) :\n"
    "  * Renseigne OBLIGATOIREMENT `\"xLabel\"` et `\"yLabel\"` avec grandeurs et unités "
    "(ex. `\"xLabel\":\"Temps t (min)\"`, `\"yLabel\":\"Concentration en O₂ (mg·L⁻¹)\"`).\n"
    "  * Fixe OBLIGATOIREMENT `\"domain\":[xMin, xMax]` (et `\"range\":[yMin, yMax]`) sur l'étendue COMPLÈTE "
    "nécessaire à l'exercice (ex. `[0, 10]` pour un temps $t \\ge 0$ afin d'inclure toutes les phases avant ET après "
    "un changement expérimental, sans demi-plan négatif vide inutile).\n"
    "  * Pour une courbe expérimentale ou de lecture graphique définie par des points remarquables, utilise TOUJOURS "
    "`\"functions\":[{\"label\":\"...\",\"points\":[[x0,y0],[x1,y1],...]}]` (spline monotone passant EXACTEMENT par "
    "chaque point) au lieu d'inventer un polynôme `expr` approximatif ; si tu donnes une formule `expr`, vérifie que "
    "chaque point `(x, y)` satisfait EXACTEMENT `y = f(x)`.\n"
    "  * Matérialise les instants ou seuils clés (ex. extinction lumière, changement de phase) via `\"asymptotes\":[{\"x\":5,\"label\":\"Extinction lumière\"}]`.\n"
    "  * N'écris JAMAIS le nom technique `` `clair-plot` `` (ni `` `clair-*` ``) dans le texte de l'énoncé destiné à l'élève : écris « Le graphique ci-dessous ».\n"
)
