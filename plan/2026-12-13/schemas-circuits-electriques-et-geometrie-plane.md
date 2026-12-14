# Plan — Moteurs Vectoriels Inline de Circuits Électriques (`clair-circuit`) & Géométrie Plane (`clair-geometry`)

Créé le : 2026-12-13 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable

Compléter le moteur de schémas inline `ChatDiagramBlock` (déjà déployé sur les **9 surfaces Markdown** de clAIr : Tchat principal, Mode Discussion Plein Écran, Jarvis HUD, Studio Cours Flashback `RichMarkdownMath` & 4 Tuteurs SSE, `MathMarkdown`, Arène, DeepSearch/Learn et Deuxième Cerveau `BrainLiveBlocks`) avec **2 nouveaux moteurs vectoriels 0 dépendance** :

1. **Circuits électriques normalisés (`clair-circuit`, alias `circuit`)** :
   - Placement déterministe sur grille `(x, y)` (soudure exacte des bornes au pixel près, points de jonction `•` automatiques sur tout nœud de degré $\ge 3$, routage orthogonal `"hv"`/`"vh"` si deux bornes ne sont pas alignées).
   - Dipôles norme européenne **IEC** par défaut (ou **ANSI** zigzag en option `standard: "ansi"`) : `wire`, `resistor`, `capacitor`, `polarized_capacitor`, `inductor` (spires nettes), `voltage_source`, `ac_source`, `current_source`, `battery`, `lamp`, `switch` (`open`/`closed`), `fuse`, `diode`, `led`, `zener`, `voltmeter`, `ammeter`, `ohmmeter`.
   - Références et composants actifs/logiques : `ground`, `vcc`, `opamp` (AOP `−`/`+`/sortie), `npn`, `pnp`, portes logiques (`not`, `and`, `or`, `nand`, `nor`, `xor`).
   - **Flèches automatiques de courant $i$** sur le fil et **flèches de tension $u$ parallèles au dipôle** (convention récepteur/générateur) sans chevaucher les symboles ni les valeurs.

2. **Géométrie plane euclidienne (`clair-geometry`, alias `geometry`, `clair-geo`)** :
   - Repère **strictement orthonormé 1:1** (`preserveAspectRatio="xMidYMid meet"` sans aucune déformation des angles ni des cercles).
   - Points déclarés par coordonnées `[x, y]` **ou par constructions géométriques exactes** : `midpoint`, `project` (projeté orthogonal / pied de la hauteur), `intersect_lines`, `rotate`, `on_circle`, `translate`.
   - Éléments géométriques : `polygons`, `segments` (codages d'égalité `ticks: 1 | 2 | 3`, vecteur fléché optionnel, mesure/label), `lines` infinies clippées, `rays` demi-droites, `circles` (`center`+`radius`, `center`+`through`, `diameter`, ou **cercle circonscrit exact** `circumcircle: [A, B, C]`).
   - Codages scolaires automatiques : **carrés d'angle droit orientés** (`rightAngles`), **arcs d'angles saillants** (`angles`, 1 ou 2 arcs + étiquette sur la bissectrice), et placement anti-collision des noms de sommets à l'extérieur des segments incidents.

**Critères de succès vérifiables** :
- **0 nouvelle dépendance NPM ou Python** : rendu 100 % JSX `<svg>` depuis TypeScript pur (zéro `dangerouslySetInnerHTML`, zéro `eval`).
- **Parité complète** : thèmes clair/sombre via design tokens CSS, état d'attente pendant le streaming SSE, Lightbox, export `.svg` / `.png` 2x, bouton *« Nano Banana 3 »* et exclusion de `extractCanvasFiles` (hors `path="..."`).
- `clair-circuit` calcule automatiquement les points de jonction `•` sur les nœuds de degré $\ge 3$ et positionne $u$/$i$ sans collision ; `clair-geometry` calcule exactement `project`, `midpoint`, `intersect_lines`, `rotate` et `circumcircle` en conservant l'orthogonalité 1:1.

## 2. Décisions Validées (One-Way Doors)

- **Zéro dépendance externe** : les deux moteurs sont purement TypeScript → JSX SVG, testables en Node sans navigateur ni WASM.
- **Point d'entrée unique `ChatDiagramBlock`** : grâce à l'architecture existante, l'ajout dans `diagram-registry.ts` + `ChatDiagramBlock.tsx` déploie instantanément les 2 moteurs sur toutes les surfaces Markdown de clAIr.

## 3. Deltas de Spécifications (`ADDED / MODIFIED`) — Éditables avant codage

### `specs/02-chat-messages-context.md`
- **`MODIFIED` (Règles Métier — Schémas scientifiques & diagrammes inline)** :
  - Étendre la liste des blocs pris en charge par `ChatDiagramBlock` (et exclus de `extractCanvasFiles` sans `path="..."`) à **7 moteurs** en ajoutant ```` ```clair-circuit ```` (`circuit`) et ```` ```clair-geometry ```` (`geometry`, `clair-geo`).
- **`ADDED` (Critères d'Acceptation)** :
  - `[ ]` Un bloc `clair-circuit` soude les bornes sur la grille, place automatiquement un point de jonction `•` sur tout nœud de degré $\ge 3$, et oriente les flèches de courant $i$ et de tension $u$ sans chevaucher le symbole du dipôle.
  - `[ ]` Un bloc `clair-geometry` conserve un ratio orthonormé 1:1 strict, calcule exactement les constructions (`midpoint`, `project`, `intersect_lines`, `rotate`, `circumcircle`) et oriente correctement les carrés d'angle droit (`rightAngles`) et arcs d'angles (`angles`) quelle que soit l'inclinaison des segments.

### `specs/06-brain-second-brain.md` & `specs/07-learning-studios.md`
- **`MODIFIED`** : passer de 5 à **7 blocs de schémas scientifiques inline** (`+ clair-circuit`, `+ clair-geometry`) dans `BrainLiveBlocks`, `RichMarkdownMath` et les directives des tuteurs IA (`personas_chat.py`).

## 4. Découpage & Suivi des Tranches

- [x] **`T1` — Frontend Moteurs Purs TS (`circuit-engine.ts`, `geometry-engine.ts`, `diagram-registry.ts`) & Tests Unitaires Node**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
- [x] **`T2` — Frontend Vues React SVG (`CircuitDiagramView.tsx`, `GeometryDiagramView.tsx`) & Intégration `ChatDiagramBlock.tsx` (7 schémas partout)**
  `[Two-Way] · [Runtime] · [~360 lines / 3 files] · [Seams checked: Yes]`
- [x] **`T3` — Backend Directives IA (`scientific_diagrams_prompt.py`), Tests Pytest & Clôture `specs/` + `GLOSSARY.md` + `HANDOFF.md`**
  `[Two-Way] · [Runtime] · [~140 lines / 7 files] · [Seams checked: Yes]`

## 5. Journal de Preuves

- **`T1`–`T2` (Frontend)** : `frontend/lib/diagrams/{diagram-registry,circuit-engine,geometry-engine}.ts`, `frontend/components/diagrams/{CircuitDiagramView,GeometryDiagramView,ChatDiagramBlock}.tsx`, `frontend/tests/scientific-diagrams-engines.test.mjs`.
  - `cd frontend && npx tsc --noEmit` → `0 erreur`.
  - `cd frontend && npx eslint --max-warnings 0 components/diagrams/*.tsx lib/diagrams/*.ts` → `0 erreur, 0 warning`.
  - `cd frontend && node --test tests/scientific-diagrams-engines.test.mjs tests/chat-studio-dispatcher.test.mjs tests/math-markdown.test.mjs tests/brain-studio.test.mjs tests/flashback-studio.test.mjs tests/artifacts.test.mjs` → `26/26 pass`.
- **`T3` (Backend & Specs)** : `backend/app/scientific_diagrams_prompt.py`, `backend/tests/test_flashback_t3c_chat_studio.py`, `specs/{02-chat-messages-context,06-brain-second-brain,07-learning-studios}.md`, `GLOSSARY.md`.
  - `PYTHONPATH=backend backend/.venv/bin/pytest backend/tests/test_chat_studio_tools.py backend/tests/test_flashback_t3c_chat_studio.py -q` → `11 passed`.

## 6. Prochaine Tranche

Aucune — chantier terminé et fusionné dans `specs/02-chat-messages-context.md`, `specs/06-brain-second-brain.md` et `specs/07-learning-studios.md`.
