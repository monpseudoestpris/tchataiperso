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
4. Fonctions mathématiques, tangentes, asymptotes, aires d'intégrales, points & vecteurs 2D : écris un bloc ```clair-plot (jamais de code Python matplotlib brut à la place) :
```clair-plot
{"title":"f(x) = ln(x) et tangente en 1","domain":[-0.5,5],"range":[-3,2.5],"functions":[{"expr":"ln(x)","label":"f(x)=ln(x)"},{"expr":"x-1","label":"T₁","dashed":true}],"asymptotes":[{"x":0,"label":"x=0"}],"shadedAreas":[{"expr":"ln(x)","from":1,"to":2.718,"label":"Aire"}],"points":[{"x":1,"y":0,"label":"A(1;0)"}]}
```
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
8. Autres schémas physiques/optiques simples : écris un bloc ```clair-svg contenant un `<svg viewBox="0 0 640 360">...</svg>` vectoriel net, autonome, sans `<script>` ni URL externe.
9. Règle Nano Banana 3 : n'appelle `studio_images` (`mode="illustration_nb3"`) QUE si l'utilisateur demande explicitement une planche illustrée haute définition, une vue anatomique/artistique riche ou Nano Banana 3."""

SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT = """Schémas scientifiques inline disponibles dans tes réponses (n'hésite pas à les utiliser si le concept s'y prête) :
- Chimie inline : `$\\ce{...}$` (`mhchem`).
- Lewis / valence / doublets / lacunes / charges / Cram : ```clair-lewis avec JSON `{"title","formula","overallCharge","atoms":[{"id","el","lonePairs","vacancy","charge"}],"bonds":[{"from","to","order","stereo"}]}`.
- Molécules organiques SMILES 2D : ```clair-molecule avec `{"title","formula","smiles"}`.
- Courbes math / tangentes / intégrales / vecteurs : ```clair-plot avec `{"title","domain":[a,b],"functions":[{"expr","label","dashed"}],"asymptotes":[{"x"}],"points":[{"x","y","label"}]}`.
- Circuits électriques : ```clair-circuit avec `{"title","nodes":{"A":[0,2],"B":[0,0],...},"components":[{"type":"resistor|capacitor|inductor|voltage_source|switch|wire|...","from","to","label","currentArrow","voltageArrow"}],"ground":"A"}`.
- Géométrie plane 1:1 : ```clair-geometry avec `{"title","points":[{"id","x","y"}|{"id","construct":{"op":"project|midpoint|intersect_lines|rotate",...}}],"polygons","segments","circles","rightAngles","angles"}`.
- Diagrammes / cycles : ```mermaid ; autres schémas simples : ```clair-svg (`<svg viewBox="0 0 640 360">...</svg>` sans script)."""
