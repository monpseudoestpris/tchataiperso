# Plan — Nuage de Mots des Thèmes & Fiabilisation Slides NotebookLM (Nano Banana 3 HD)

- **Créé le** : `2026-12-12`
- **Statut** : `TERMINÉ`

---

## 1. Contexte & Objectifs

### A. Recherche des cours par Nuage de Mots (Thèmes & Matières)
Restaurer et enrichir dans le Studio Cours (`FlashbackStudioShell`) la **recherche visuelle des cours par nuage de mots interactif** :
1. **En tête du Catalogue des cours (`SubjectCourseCatalog`, mode `hero`)** : nuage de mots pondéré sur 4 paliers typographiques (`tier 1..4` selon le nombre de cours et le volume du thème) et 6 tonalités disciplinaires (`stem`, `science`, `humanities`, `economics`, `arts`, `neutral`), avec recherche instantanée insensible aux accents (`NFD`), filtres de portée (*Tout*, *Thèmes*, *Matières*) et bascule de tri (*Fréquence* / *A → Z*).
2. **Dans la barre latérale (`WorkspaceSidebar`, onglet *Thèmes*, mode `compact`)** : bascule *Nuage / Liste* permettant de filtrer ou d'ouvrir un thème d'un clic même lorsqu'un cours est ouvert.
3. **Dans l'Explorateur rapide `Ctrl+K` (`ThemeExplorerModal`)** : harmonisation du bloc « Nuage de Thèmes » sur les mêmes paliers pondérés `1..4`, badges de comptage `tabular-nums` et couleurs disciplinaires.

### B. Diagnostic & Correctif Slides NotebookLM (Nano Banana 3 `2K` + Thinking, Anti-`429` & Régénération par Slide)
**Constat forensique sur le deck réel de 15 slides (`83d637f0`)** :
- `studio_engine.py` lançait `ThreadPoolExecutor(max_workers=4)` sans régulation ni backoff sur `HTTP 429`.
- Résultat : seules `slide_1.jpg` et `slide_3.jpg` ont été générées par **Nano Banana 3** (`google/gemini-nano-banana-3`, en `1K` sans `thinking_level`) ; dès `slide_2`, `slide_4`, `slide_5` et **`slide_6.png`** (celle de la capture d'écran), `nano-banana-3` a reçu un `HTTP 429` (quota burst Vertex AI) et `clair_adapter.py` s'est replié en silence sur l'ancien **`google/gemini-2.5-flash-image`** (qui fait de nombreuses fautes d'orthographe en français : `RÉPARTITTION`, `donvent`, `remplissge`, `maxtam`). À partir de la `slide_7` jusqu'à `slide_15`, tous les modèles étaient en `429`, l'exception `AiProviderError` était avalée en silence et `image_url` restait `None` (affiché en slide texte).
- De plus, le badge UI affichait en dur `"Mode NotebookLM · Nano Banana 2"`.

**Solution cible** :
1. **Qualité typographique maximale Nano Banana 3 (`clair_adapter.py` + `slide_prompts.py`)** :
   - Appeler `generate_google_cloud_image` sur **`google/gemini-nano-banana-3`** avec **`image_size="2K"`** et **`thinking_level="HIGH"`** (planification interne de la mise en page et vérification orthographique avant rendu pixel).
   - Remplacer la chaîne de repli par **`["google/gemini-nano-banana-3", "google/gemini-3-pro-image"]`** (**Nano Banana Pro**, spécialisé dans le rendu de texte long haute fidélité) et **retirer `gemini-2.5-flash-image`** pour ne jamais dégrader l'orthographe française en silence.
   - Alléger et verrouiller les blocs textuels envoyés au modèle image (`key_labels` : 3 à 5 étiquettes courtes ≤ 12 mots, exposants Unicode propres `1s² 2s² 2p⁵` sans LaTeX brut, marges de sécurité de 8 % sur les 4 bords pour éviter toute coupure en bas d'image).
2. **Zéro slide manquante sur les decks longs (`10–20` slides)** :
   - **Un seul thread séquentiel au compte-gouttes** (temporisation douce `~2,5 s` entre deux slides) avec **retry exponentiel patient sur quota `429` / `503` / timeout (`5 s → 12 s → 25 s → 45 s`, jusqu'à 4 tentatives par slide)** sur `gemini-nano-banana-3` *avant* tout repli vers `gemini-3-pro-image`, afin que **100 % des slides (1 à 15+)** reçoivent leur infographie HD même si la génération prend plusieurs minutes.
3. **Régénération unitaire & complétion d'un deck existant en 1 clic** :
   - Nouvel endpoint `POST /api/flashback/studio/slides/{deck_id}/slides/{slide_number}/regenerate-image` (et bouton UI **« Régénérer ce visuel (Nano Banana 3 HD) »** sur chaque slide + bouton **« Générer les visuels manquants (N) »** si un deck existant comporte des slides sans image) + mise à jour automatique des exports `.pptx` / `.pdf`.
   - Mise à jour du badge UI dynamique : **`Mode NotebookLM · Nano Banana 3 HD`**.

---

## 2. Deltas de Spécification (`specs/07-learning-studios.md`)

> Conformément au protocole `spec-driven-dev`, ce fichier sera relu depuis le disque après validation (ou édition directe) par l'utilisateur avant toute modification dans `frontend/`.

### `MODIFIED` — Section `1. Studio Cours & Révision — Frontend (clair-web)` dans `specs/07-learning-studios.md`
- **Recherche visuelle par Nuage de Mots (`FlashbackThemeCloud` + `themeWordCloud.ts`)** :
  - Réutilise la normalisation NFD sans accents et la table de tonalités disciplinaires canonique (`course-theme-cloud.ts` : `stem`, `science`, `humanities`, `economics`, `arts`, `neutral`, enrichie d'un repli sur `FbSubject.color_token`) sans dupliquer la logique métier.
  - Calcule dynamiquement pour chaque thème (y compris les rattachements multi-thèmes `getCourseThemeIds`) et chaque matière son poids (`courseCount`, `totalTokens`) et son palier visuel `tier ∈ {1, 2, 3, 4}`.
  - **Interactions Catalogue (`variant="hero"`)** :
    - Cliquer sur un mot-clé **Thème** active/désactive immédiatement le filtre `selectedThemeFilterId` sur la liste/grille des cours et affiche le bandeau d'accès direct aux ateliers du thème (*Chats Personas*, *Ateliers & FSRS*, *Mindmap*, *Podcast & Slides*, *Pilotage*).
    - Cliquer sur un mot-clé **Matière** (en vue *Tous mes cours*) filtre le catalogue sur cette matière (ou revient à *Tous mes cours* au second clic).
    - La barre de filtre interne du nuage filtre les bulles sans accents en temps réel ; si aucune bulle ne correspond au texte saisi, un bouton d'action primaire lance directement la recherche plein-texte transversale sur les cours du catalogue.
    - Le nuage peut être replié/déplié sans perte du filtre actif.
  - **Interactions Barre latérale (`variant="compact"`) & Explorateur `Ctrl+K`** :
    - L'onglet *Thèmes* de `WorkspaceSidebar` propose une vue **Nuage** compacte à côté de la vue **Liste**.
    - `ThemeExplorerModal` (`Ctrl+K`) affiche le nuage pondéré coloré par discipline avec compteur de cours `tabular-nums`.
  - **Invariants UI & Accessibilité** : styles CSS Modules strictement compatibles avec `.flashbackStudioRoot` (`Auto (clAIr)` + 10 ambiances via `color-mix`), `font-variant-numeric: tabular-nums` sur tous les compteurs, respect de `@media (prefers-reduced-motion: reduce)`, aucune `transition: all`, navigation clavier complète (`aria-pressed`, `role="tablist"`).

### `MODIFIED` — Section `1. Studio Cours & Révision — Restitution Slides NotebookLM` dans `specs/07-learning-studios.md`
- **Génération d'infographies Slides NotebookLM (`clair_adapter.py`, `studio_engine.py`, `slide_prompts.py`, `studio_router.py`)** :
  - Utilise **`google/gemini-nano-banana-3`** en **`image_size="2K"`** avec **`thinking_level="HIGH"`** par défaut (planification de mise en page + vérification orthographique avant rendu pixel), avec repli exclusif sur **`google/gemini-3-pro-image`** (**Nano Banana Pro**, spécialisé texte long) — retrait de `gemini-2.5-flash-image` pour empêcher toute dégradation orthographique silencieuse.
  - Concurrence bornée à **`max_workers=2`** et **retry exponentiel (`3 s → 7 s → 14 s`) sur `HTTP 429` / `503` / timeout** par slide avant repli modèle, garantissant que les decks de `10` à `20` slides génèrent 100 % de leurs visuels sans basculer en texte à mi-parcours.
  - Normalisation typographique des `key_labels` envoyés au modèle image (3 à 5 étiquettes concises ≤ 12 mots, exposants/indices chimiques & physiques en Unicode propre `1s² 2s² 2p⁵`, marges de sécurité de 8 % contre toute troncature en bord de cadre).
  - Route **`POST /api/flashback/studio/slides/{deck_id}/slides/{slide_number}/regenerate-image`** (cloisonnée `user_id`) permettant de régénérer en 1 clic le visuel HD d'une slide existante ou de compléter les slides restées sans image sur un deck existant.

### `ADDED` — Critères d'Acceptation dans `specs/07-learning-studios.md` (Section `4`)
- [ ] Dans le Studio Cours (`SubjectCourseCatalog`, `WorkspaceSidebar` et `ThemeExplorerModal`), le nuage de mots des thèmes/matières pondère visuellement les entrées sur 4 paliers selon le nombre de cours rattachés, filtre de manière insensible aux accents (`NFD`), met à jour instantanément la liste des cours au clic et bascule vers la recherche transversale lorsqu'aucun thème ne correspond à la saisie.
- [ ] En mode Slides `notebooklm_visual`, `ClairAiAdapter.generate_slide_image` invoque `google/gemini-nano-banana-3` (`image_size="2K"`, `thinking_level="HIGH"`), applique un retry/backoff sur `HTTP 429` avant repli sur `google/gemini-3-pro-image` (sans `gemini-2.5-flash-image`), et `POST /api/flashback/studio/slides/{deck_id}/slides/{slide_number}/regenerate-image` régénère ou complète individuellement le visuel d'une slide.

---

## 3. Découpage en Tranches Chirurgicales

- **Tranche 1 — Slides NotebookLM Nano Banana 3 `2K` + Thinking, Anti-`429` & Régénération par slide (`clair_adapter.py`, `slide_prompts.py`, `studio_engine.py`, `studio_router.py`, `StudioAndMasteryPanel.tsx`)** :
  - Activation `image_size="2K"` + `thinking_level="HIGH"` sur `gemini-nano-banana-3`, chaîne `["google/gemini-nano-banana-3", "google/gemini-3-pro-image"]`, retry exponentiel anti-`429` + `max_workers=2`, nettoyage Unicode/concision des prompts de slides, route + boutons UI « Régénérer ce visuel » & « Compléter les visuels manquants », badge `Mode NotebookLM · Nano Banana 3 HD`.
- **Tranche 2 — Logique pure & Composant Sprout `FlashbackThemeCloud` (`themeWordCloud.ts`, `FlashbackThemeCloud.tsx` + `.module.css`)** :
  - Variantes `hero` et `compact`, 4 paliers pondérés, 6 tonalités disciplinaires, recherche NFD sans accents + bascule recherche transversale.
- **Tranche 3 — Branchement Nuage de Mots (`SubjectCourseCatalog.tsx`, `StudioShell.tsx`, `WorkspaceSidebar.tsx`, `ThemeExplorerModal.tsx`), Tests & Redéploiement `clair-api` + `clair-web`** :
  - Vérifications `pytest`, `tsc --noEmit`, `eslint --max-warnings 0`, `node --test`, reconstruction `clair-api` + `clair-web` et synchronisation `specs/07-learning-studios.md` + `HANDOFF.md`.
