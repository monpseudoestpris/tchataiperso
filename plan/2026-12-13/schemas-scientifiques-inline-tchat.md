# Plan — Schémas Scientifiques, Moléculaires & Mathématiques Inline (« Partout ») + Planches Nano Banana 3

Créé le : 2026-12-13 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable

Permettre aux agents IA de générer et afficher **directement en ligne** (instantanément, en SVG vectoriel interactif, compatible thèmes clair/sombre et mobile `375px`) des schémas scientifiques, moléculaires et mathématiques :

1. **Équations chimiques & ions LaTeX (`mhchem`)** : activation globale de `katex/dist/contrib/mhchem` (`\ce{...}`, `\pu{...}` — déjà présent dans `katex@0.16.47`, 0 dépendance ajoutée).
2. **Formules de Lewis & liaisons de valence scolaires (`clair-lewis`)** : liaisons simples/doubles/triples/Cram (`wedge`/`dash`), doublets non liants en barres/points positionnés géométriquement sur les angles libres sans chevauchement, électrons célibataires, lacunes électroniques `□`, charges formelles `⊕`/`⊖`, géométrie VSEPR 2D auto ou coordonnées.
3. **Molécules organiques & biochimiques 2D (`clair-molecule`)** : rendu SVG client depuis la notation **SMILES** via `smiles-drawer` en lazy-load (`import()`).
4. **Courbes de fonctions mathématiques & géométrie 2D (`clair-plot`)** : évaluateur mathématique AST pur TypeScript **sans `eval` ni `new Function`**, multi-courbes $y=f(x)$ et paramétriques, gestion des discontinuités ($1/x$, $\tan x$), tangentes, asymptotes, aires d'intégrales hachurées, points/vecteurs, graduations $\pi$, réticule interactif $(x, f(x))$ en `tabular-nums`.
5. **Diagrammes structurés (`mermaid`) & schémas vectoriels libres (`clair-svg`)** : `mermaid` chargé dynamiquement (`securityLevel: "strict"`) et `clair-svg` inline passant par un sanitizer SVG par liste blanche XML/DOM stricte (aucun script, aucun `foreignObject`, aucune URL externe).
6. **Planches illustratives riches via Google Nano Banana 3 HD (`illustration_nb3`)** : `google/gemini-nano-banana-3` (`2K`, `thinking_level="HIGH"`, repli `google/gemini-3-pro-image`) déclenché **uniquement sur demande explicite** (commande `/illustration` / `/nb3` / `/planche`, demande explicite de planche illustrée complexe à l'agent via `studio_images` `mode="illustration_nb3"`, ou clic sur le bouton *« Illustrer via Nano Banana 3 »* sous un schéma).

**Portée universelle (« partout »)** :
- Tchat principal (`frontend/components/chat-app.tsx`)
- Mode Discussion Plein Écran (`frontend/components/chat-focus-discussion-modal.tsx`)
- Jarvis HUD (`frontend/components/jarvis-hud-drawer.tsx`)
- Studio Cours Flashback (`RichMarkdownMath.tsx` + `latexMathPreview.ts` : 4 Tuteurs SSE, cours Triple Vue, Fiches Mémo, Mode Réciter, Commentaire, Labos)
- Composant partagé `MathMarkdown` (`frontend/components/math-markdown.tsx`)
- Arène de Réflexion (`arena-round-view.tsx`, `arena-verdict-section.tsx`) & Rapports DeepSearch/Learn (`deep-search-modal.tsx`)
- Blocs dynamiques du Deuxième Cerveau (`brain-live-blocks.tsx` + `brain-text-sanitizer.ts`)

**Critères de succès vérifiables** :
- Pendant le streaming SSE, un bloc `clair-lewis`, `clair-molecule`, `clair-plot`, `mermaid` ou `clair-svg` incomplet affiche un état d'attente stable sans erreur console ni décalage de mise en page, puis rend le SVG final dès fermeture du fence.
- Zéro régression bundle initial : `smiles-drawer` et `mermaid` ne sont chargés qu'à la demande via `import()`.
- Zéro `eval`/`new Function` dans `clair-plot`, et purge complète des vecteurs XSS (`<script>`, `onload=`, `<foreignObject>`, `href="javascript:..."`, URLs externes) dans `clair-svg` et `mermaid`.
- Une question scientifique courante (« schéma de Lewis de H2O », « trace f(x) = ln(x) ») ne déclenche pas `_IMAGES_RE` (0 crédit image consommé).

## 2. Décisions Validées (One-Way Doors)

- **Dépendances NPM approuvées** : ajout de `smiles-drawer` et `mermaid` dans `frontend/package.json`, chargés **exclusivement en import dynamique (`import()`)**.
- **Zéro dépendance externe** pour `mhchem` (inclus dans `katex@0.16.47`), `clair-lewis` (moteur géométrique TS/SVG maison) et `clair-plot` (parser math AST + SVG interactif maison, zéro `eval`).
- **Doctrine Nano Banana 3** : réservé aux demandes explicites de planches illustrées riches, `/illustration` ou au bouton *« Illustrer via Nano Banana 3 »* ; jamais déclenché automatiquement pour de la chimie de base, des courbes ou des organigrammes.
- **Portée** : déployé sur **toutes** les surfaces Markdown/tchat/tuteurs/notes de clAIr.

## 3. Deltas de Spécifications (`ADDED / MODIFIED`) — Éditables avant codage

### `specs/02-chat-messages-context.md`
- **`ADDED` (Règles Métier — Schémas scientifiques & diagrammes inline)** :
  - Le pipeline Markdown (`ReactMarkdown` + `ChatDiagramBlock`) intercepte les blocs ```` ```clair-lewis ````, ```` ```clair-molecule ````, ```` ```clair-plot ````, ```` ```mermaid ```` et ```` ```clair-svg ```` (sans attribut `path="..."`, exclus de la détection Code Canvas) sur le Tchat principal, le Mode Discussion Plein Écran, Jarvis, l'Arène et les rapports DeepSearch/Learn, et active `katex/dist/contrib/mhchem` (`\ce{...}`, `\pu{...}`).
  - Pendant le streaming SSE, tout bloc diagramme encore ouvert affiche un squelette/placeholder stable de hauteur bornée, puis s'hydrate en SVG interactif à la fermeture.
  - Les commandes slash `/illustration`, `/nb3` et `/planche` appellent `studio_images` en mode `illustration_nb3` avec `auto_open=False` pour afficher la planche directement dans le fil sans ouvrir la modale Studio Image par-dessus la conversation.
- **`ADDED` (Sécurité client)** :
  - `clair-plot` évalue les formules mathématiques via un analyseur lexical/AST borné (zéro `eval`, zéro `new Function`, plafond de points et d'opérations).
  - `clair-svg` et les SVG issus de `mermaid` (`securityLevel: "strict"`) sont filtrés par un sanitizer SVG par liste blanche supprimant `<script>`, `<foreignObject>`, attributs `on*`, protocoles `javascript:`/`data:` et URLs externes.
- **`ADDED` (Critères d'Acceptation)** :
  - `[ ]` Un bloc `clair-lewis`, `clair-molecule`, `clair-plot`, `mermaid` ou `clair-svg` incomplet pendant le streaming affiche un état d'attente stable sans erreur console, puis rend le SVG final à la fermeture du fence.
  - `[ ]` Un bloc `clair-svg` contenant `<script>`, `onload=...`, `<foreignObject>` ou `href="javascript:..."` est purgé de tout vecteur XSS avant insertion.
  - `[ ]` Une demande courante (« fais le schéma de Lewis de H2O », « trace f(x) = ln(x) ») ne déclenche aucun appel image payant `_IMAGES_RE` et répond en bloc vectoriel inline.

### `specs/07-learning-studios.md`
- **`MODIFIED` (Section 1 — Studio Cours Flashback Frontend & Tuteurs)** :
  - `RichMarkdownMath` et `latexMathPreview` activent `katex/dist/contrib/mhchem` (`\ce{...}`) et rendent les 5 blocs de schémas inline (`clair-lewis`, `clair-molecule`, `clair-plot`, `mermaid`, `clair-svg`) dans les 4 Tuteurs SSE, les cours Triple Vue, les fiches mémo, le Mode Réciter, le Commentaire et les Labos.
  - Les prompts système des tuteurs (`backend/app/flashback/personas_chat.py`) incluent la directive concise d'utilisation des schémas scientifiques.
- **`ADDED` (Critère d'Acceptation)** :
  - `[ ]` Dans `RichMarkdownMath`, un bloc ```` ```clair-plot ```` ou ```` ```clair-lewis ```` émis par un tuteur IA est rendu en schéma vectoriel interactif/zoomable.

### `specs/08-creative-studios-media.md`
- **`MODIFIED` (Section 2 — Images / Outil Tchat)** :
  - `StudioImagesInput.mode` accepte `"illustration_nb3"`, routant directement vers `google/gemini-nano-banana-3` (`2K`, `thinking_level="HIGH"`, prompt didactique structuré, repli `google/gemini-3-pro-image`) sous contrôle de quota `MAX_GENERATED_IMAGES` et isolation `user_id`, avec `auto_open=False` pour affichage inline dans le tchat.

### `specs/06-brain-second-brain.md`
- **`MODIFIED` (Blocs dynamiques & rendu Brain)** :
  - `BrainLiveBlocks` et `brain-text-sanitizer` prennent en charge `mhchem` et l'aperçu live des blocs `clair-lewis`, `clair-molecule`, `clair-plot`, `mermaid` et `clair-svg` dans les notes Markdown.

## 4. Découpage & Suivi des Tranches

- [x] **`T1` — Frontend Fondations · Dépendances lazy (`smiles-drawer`, `mermaid`), activation globale `mhchem` & 3 moteurs purs TS sans DOM (`math-plot-engine`, `lewis-engine`, `svg-diagram-sanitizer`) + tests Node**
  `[Two-Way] · [Runtime] · [~460 lines / 6 files] · [Seams checked: Yes]`
  - Installer `smiles-drawer` et `mermaid` dans `frontend/package.json` + déclarations TS minimales si besoin.
  - Activer `katex/contrib/mhchem` dans `latexMathPreview.ts`, `brain-text-sanitizer.ts`, `chat-attachment-analysis.tsx`, `math-markdown.tsx`.
  - Créer `frontend/lib/diagrams/math-plot-engine.ts` (tokenizer/parser AST math sûr sans `eval`, échantillonnage avec détection de discontinuités, tangentes, aires d'intégrales, graduations $\pi$), `frontend/lib/diagrams/lewis-engine.ts` (validation/normalisation JSON `clair-lewis`, placement géométrique liaisons simples/doubles/triples/Cram, doublets non liants orientés sur angles libres, lacunes `□`, charges `⊕`/`⊖`), `frontend/lib/diagrams/svg-diagram-sanitizer.ts` (liste blanche balises/attributs SVG sans DOM requis pour Node tests + wrapper navigateur).
  - Tests unitaires Node : `frontend/tests/scientific-diagrams-engines.test.mjs` + non-régression `math-markdown.test.mjs`, `brain-studio.test.mjs`.

- [x] **`T2` — Frontend UI Sprout (`frontend/components/diagrams/`) · Composants React des 5 schémas, réticule interactif `tabular-nums`, Lightbox, export SVG/PNG & bouton Nano Banana 3**
  `[Two-Way] · [Runtime] · [~480 lines / 6 files] · [Seams checked: Yes]`
  - Créer `ChatDiagramBlock.tsx` (dispatch unifié + détection de langage `diagramKindFromClass`, états streaming/erreur/prêt, barre d'actions : Lightbox, Télécharger `.svg`/`.png`, Retoucher, bouton *« Illustrer via Nano Banana 3 »*).
  - Créer `LewisDiagramView.tsx`, `MathPlotView.tsx` (réticule interactif $(x, f(x))$ `tabular-nums`, zoom/pan ou plage nette, légende), `MoleculeSmilesView.tsx` (lazy `import("smiles-drawer")`), `MermaidDiagramView.tsx` (lazy `import("mermaid")`, `securityLevel: "strict"` + sanitizer) et `InlineSvgDiagramView.tsx` + `ChatDiagramBlock.module.css` (jetons de thème clair/sombre, responsive `375px`).

- [x] **`T3` — Frontend Intégration Universelle (« Partout ») · Tchat, Focus Plein Écran, Jarvis, Studio Cours `RichMarkdownMath`, `MathMarkdown`, Arène, DeepSearch & Deuxième Cerveau**
  `[Two-Way] · [Runtime] · [~220 lines / 8 files] · [Seams checked: Yes]`
  - Exclure `clair-lewis`, `clair-molecule`, `clair-plot`, `mermaid`, `clair-svg` (sans `path="..."`) du parseur Code Canvas (`frontend/lib/canvas.ts` ou équivalent).
  - Brancher `ChatDiagramBlock` dans `chat-app.tsx`, `chat-focus-discussion-modal.tsx`, `jarvis-hud-drawer.tsx`, `math-markdown.tsx`, `arena-round-view.tsx`, `arena-verdict-section.tsx`, `deep-search-modal.tsx`.
  - Brancher dans `RichMarkdownMath.tsx` (en conservant la capture du langage du fence ```` ```lang ```` dans `parseEditorialMarkdown`) et dans `brain-live-blocks.tsx` (aperçu des blocs diagrammes dans Brain).
  - Ajouter la commande `/illustration` dans `chat-studio-dispatcher.ts` + câblage du bouton *« Illustrer via Nano Banana 3 »* vers le tchat.

- [x] **`T4` — Backend · Module Sprout `scientific_diagrams_prompt.py`, mode `illustration_nb3` Nano Banana 3 HD + `/illustration`, tests pytest & fusion `specs/` + `HANDOFF.md`**
  `[Two-Way] · [Runtime] · [~260 lines / 6 files] · [Seams checked: Yes]`
  - Créer `backend/app/scientific_diagrams_prompt.py` (directives concises pour `clair-lewis`, `clair-molecule`, `clair-plot`, `mermaid`, `clair-svg`, `\ce{...}` et règle d'arbitrage vs `illustration_nb3`).
  - L'injecter dans `backend/app/context.py` (`SYSTEM_PROMPT`) et `backend/app/flashback/personas_chat.py` (Tuteurs Studio Cours).
  - Ajouter `mode="illustration_nb3"` dans `StudioImagesInput` / `_exec_images` (`backend/app/chat_studio_tools.py`) routant vers `google/gemini-nano-banana-3` (`2K`, `thinking_level="HIGH"`, repli `google/gemini-3-pro-image`) avec `auto_open=False`, et enregistrer `/illustration`, `/nb3`, `/planche` dans `backend/app/chat_studio_agent.py` sans faire déborder `_IMAGES_RE` sur les schémas vectoriels courants.
  - Tests `pytest` dans `backend/tests/test_chat_studio_tools.py` et `backend/tests/test_flashback_t3c_chat_studio.py`, puis fusion des deltas dans `specs/` et mise à jour finale de `HANDOFF.md`.

## 5. Journal de Preuves

- **`T1`–`T3` (Frontend)** : `frontend/package.json`, `frontend/package-lock.json`, `frontend/types/scientific-diagrams.d.ts`, `frontend/lib/katex-mhchem.ts`, `frontend/lib/diagrams/{diagram-registry,math-plot-engine,lewis-engine,svg-diagram-sanitizer}.ts`, `frontend/components/diagrams/{ChatDiagramBlock.tsx,ChatDiagramBlock.module.css,LewisDiagramView.tsx,MathPlotView.tsx,MoleculeSmilesView.tsx,MermaidDiagramView.tsx,InlineSvgDiagramView.tsx}`, `frontend/lib/{code-canvas,chat-studio-dispatcher,brain-text-sanitizer}.ts`, `frontend/lib/flashback/latexMathPreview.ts`, `frontend/components/{chat-app,chat-focus-discussion-modal,jarvis-hud-drawer,math-markdown,chat-attachment-analysis,arena-round-view,arena-verdict-section,deep-search-modal,brain-live-blocks}.tsx`, `frontend/components/flashback/RichMarkdownMath.tsx`, `frontend/tests/scientific-diagrams-engines.test.mjs`.
  - `cd frontend && npx tsc --noEmit` → `0 erreur`.
  - `cd frontend && npx eslint --max-warnings 0 components/diagrams/*.tsx lib/diagrams/*.ts lib/katex-mhchem.ts lib/code-canvas.ts lib/chat-studio-dispatcher.ts components/chat-focus-discussion-modal.tsx components/jarvis-hud-drawer.tsx components/math-markdown.tsx components/flashback/RichMarkdownMath.tsx components/brain-live-blocks.tsx components/arena-round-view.tsx components/arena-verdict-section.tsx lib/brain-text-sanitizer.ts lib/flashback/latexMathPreview.ts components/chat-attachment-analysis.tsx` → `0 erreur, 0 warning`.
  - `cd frontend && npx eslint components/chat-app.tsx components/deep-search-modal.tsx` → `0 erreur` (`23` warnings préexistants hors lignes touchées).
  - `cd frontend && node --test tests/scientific-diagrams-engines.test.mjs tests/chat-studio-dispatcher.test.mjs tests/math-markdown.test.mjs tests/brain-studio.test.mjs tests/flashback-studio.test.mjs tests/artifacts.test.mjs` → `24/24 pass`.
- **`T4` (Backend & Specs)** : `backend/app/scientific_diagrams_prompt.py`, `backend/app/context.py`, `backend/app/flashback/personas_chat.py`, `backend/app/jarvis_personas.py`, `backend/app/chat_studio_tools.py`, `backend/app/chat_studio_agent.py`, `backend/tests/test_chat_studio_tools.py`, `backend/tests/test_flashback_t3c_chat_studio.py`, `specs/{02-chat-messages-context,06-brain-second-brain,07-learning-studios,08-creative-studios-media}.md`, `GLOSSARY.md`.
  - `PYTHONPATH=backend backend/.venv/bin/pytest backend/tests/test_chat_studio_tools.py backend/tests/test_flashback_t3c_chat_studio.py -q` → `11 passed`.

## 6. Prochaine Tranche

Aucune — chantier terminé et fusionné dans `specs/02-chat-messages-context.md`, `specs/06-brain-second-brain.md`, `specs/07-learning-studios.md` et `specs/08-creative-studios-media.md`.
