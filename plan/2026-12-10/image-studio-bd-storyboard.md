# Plan — Studio Image : Mode BD & Storyboard + Google Nano Banana 3 (Vertex AI)

- **Créé le** : 2026-12-10
- **Statut** : TERMINÉ

---

## 1. Demande & Objectif Vérifiable

**Demandes utilisateur combinées** :
0. **Correctif Documents Illustrés · « Poser des questions » & « Vocal Plein Écran » depuis le Studio autonome (`/studio/visual-docs`)** :
   - **Cause racine identifiée** : (a) dans `StudioStandaloneShell`, `onStartChatWithDoc` / `onStartVoiceWithDoc` appellent `dispatchToChatTab(...)` (qui livre le document à un autre onglet caché ou ouvre un second onglet), puis `VisualDocModal` appelle immédiatement `onClose()` → `router.push("/")` dans l'onglet courant, qui arrive alors sur un tchat vierge sans le document ; (b) `activeDetail` (`VisualDocDetail` avec tout le `compiled_markdown`) est transmis tel quel, risquant un `QuotaExceededError` silencieux dans `localStorage`.
   - **Correctif** : normaliser le document en `VisualDocSummary` léger (sans `compiled_markdown`/`figures`), utiliser un handoff direct dans l'onglet courant (`stashPendingChatHandoff` + `router.push("/?handoff=1")` sans double navigation `onClose()`), et réinitialiser `conversationIdRef.current = null` dans `ChatApp` lors de la réception `start_chat_with_visual_doc`.
1. **Mode BD & Éditeur de Storyboard dans le Studio Image** :
   - Direction artistique par défaut : *« Illustration de bande dessinée moderne au trait noir précis et expressif, avec des couleurs lumineuses et des ombrages doux. »*
   - **Do** : contours noirs nets à épaisseur modulée ; mise en couleur numérique lumineuse avec dégradés légers et ombres portées douces ; expressions faciales exagérées et expressives dans un registre humoristique ; cadres bien délimités lorsque le format BD s'y prête.
   - **Don't** : ne pas reprendre les personnages, le décor hospitalier ni les textes de l'image de référence ; éviter le rendu photoréaliste, les textures picturales brutes ou les palettes sombres et désaturées.
   - **Storyboard pleinement éditable** (titre, personnages récurrents, cases, cadrages, scènes, bulles, cartouches, onomatopées, réordonnancement).
2. **Intégration complète de Google Nano Banana 3 (`google/gemini-nano-banana-3`, Vertex AI `locations/global`)** dans le Studio Image :
   - **Décomposition en calques** (*Layer Decomposition*) : extraction multi-calques RGBA (fond reconstitué par inpainting + objets/textes isolés) et inspecteur de calques interactif (visibilité, profondeur Z devant/derrière, export individuel).
   - **Édition interactive & ciblée** : retouche/remix, masques binaires PNG stricts (`imageMetadata.reference_type: BASE_IMAGE / MASK`), et mode annotation directe (*Ink/Doodle*).
   - **Transparence native (PNG RGBA)** (`imageConfig.background = "TRANSPARENT"`) et **Export SVG en calques** (`imageConfig.task = "SVG_LAYERING"`, `<g>` + `<text>` éditables, sanitisé).
   - **Contrôle typographique & colorimétrique** : assistants dédiés codes Hex (`#RRGGBB`), police nommée et correction/traduction de texte intégré.
   - **Modes techniques & résolutions** : `1K` / `2K` / `4K` / `8K` (génération + upscaling direct `imageConfig.task = "UPSCALE"`), niveaux de réflexion `thinkingConfig.thinkingLevel` (`MINIMAL` / `MEDIUM` / `HIGH`), et ancrage Google Web & Image Search (`tools: [{"google_search": {}}]`).

> **Note de périmètre (v1)** : Les entrées vidéo multimodales (`video/mp4`) sont volontairement laissées hors v1 (tranche ultérieure optionnelle si souhaitée) pour éviter d'impacter les quotas d'upload et le proxy 45 Mo.

---

## 2. Deltas de Spécification (`specs/08-creative-studios-media.md`)

> Relire ce fichier depuis le disque après validation/édition utilisateur avant d'écrire les tests et le code, puis fusionner dans [specs/08-creative-studios-media.md](file:///home/chabert/Projets/tchataiperso/specs/08-creative-studios-media.md) une fois toutes les tranches vérifiées.

### `ADDED` — Modèle & Adaptateur Google Nano Banana 3 (`backend/app/nano_banana_3.py`, `google_cloud.py`, `config.py`)
- **Catalogue** : ajout de `google/gemini-nano-banana-3` (« Google: Nano Banana 3 (Gemini Nano Banana 3) ») dans `DEFAULT_IMAGE_MODELS`, `openrouter.py` et `model_profiles.py`, avec `supports_image_editing: True` et `supported_resolutions: ["1K", "2K", "4K", "8K"]`.
- **Routage Vertex AI** : routé exclusivement via Google Cloud (zéro repli OpenRouter), avec priorité explicite sur l'endpoint `locations/global` (`_google_image_fallback_targets`).
- **Paramètres `:generateContent` supportés pour `gemini-nano-banana-3`** :
  - `generationConfig.responseModalities`: `["IMAGE"]` (ou `["TEXT", "IMAGE"]` pour `SVG_LAYERING` et `decompose_layers`).
  - `generationConfig.thinkingConfig`: `{"thinkingLevel": "MINIMAL" | "MEDIUM" | "HIGH"}`.
  - `generationConfig.imageConfig`:
    - `aspectRatio` (optionnel)
    - `imageSize`: `"1K" | "2K" | "4K" | "8K"` (plafond binaire relevé à `30 MiB` pour les sorties `4K`/`8K`).
    - `background`: `"AUTO" | "OPAQUE" | "TRANSPARENT"` (PNG canal alpha natif).
    - `task`: `"SVG_LAYERING"` (retourne un SVG structuré passé par `sanitize_svg_bytes`) ou `"UPSCALE"` (upscale direct `2K`/`4K`/`8K`).
  - `tools`: `[{"google_search": {}}]` lorsque `grounding_search=True`.
  - Masques binaires stricts : `parts` inclut `imageMetadata: {"reference_type": "BASE_IMAGE"}` sur l'image de base et `{"reference_type": "MASK"}` sur le masque PNG noir/blanc.
  - **Décomposition en calques (`decompose_layers`)** : extrait l'ensemble des parts `inlineData` RGBA retournés (jusqu'à 8 calques max), les valide par magic bytes et les retourne pour sauvegarde individuelle en galerie + réponse structurée `layers: GeneratedImage[]`.

### `MODIFIED` — Endpoints existants `/api/images`, `/api/images/upscale`, `/api/images/svg`
- **`POST /api/images`** (`CreateImage`) :
  - Nouveaux champs optionnels (réservés aux modèles Nano Banana 3 / ignorés ailleurs avec validation claire) : `image_size` (`1K | 2K | 4K | 8K`), `thinking_level` (`MINIMAL | MEDIUM | HIGH`), `background_mode` (`AUTO | OPAQUE | TRANSPARENT`), `grounding_search` (`bool`), `hex_colors` (`list[str]` validés `^#[0-9A-Fa-f]{6}$`, max 6), `typography_font` (`str | None`, max 80 car.).
  - `edit_action` étendu avec `"decompose_layers"`.
  - Débloque `reference_image`, `mask_image`, `edit_action` et `transparent_background` pour `google/gemini-nano-banana-3` (en plus d'Ideogram).
  - En mode `decompose_layers`, vérifie le quota `MAX_GENERATED_IMAGES` pour le lot, sauvegarde chaque calque RGBA dans `GeneratedImage` et retourne le calque principal + `layers: list[GeneratedImageJson]`.
- **`GET /api/images/upscale-models` & `POST /api/images/upscale`** :
  - Ajoute le modèle `"nano-banana-3"` (« Nano Banana 3 Upscale — Vertex AI », paliers `2K`, `4K`, `8K`).
  - Lorsque `model == "nano-banana-3"`, la route vérifie `settings.google_cloud_enabled` (et n'exige plus `IDEOGRAM_API_KEY`) puis appelle Vertex AI avec `imageConfig.task = "UPSCALE"` et `imageSize = resolution_tier`.
- **`POST /api/images/svg`** :
  - Ajoute `engine: Literal["ideogram", "nano-banana-3"] = "ideogram"`.
  - Lorsque `engine == "nano-banana-3"`, la route vérifie `settings.google_cloud_enabled` (sans exiger `IDEOGRAM_API_KEY`), appelle Vertex AI avec `imageConfig.task = "SVG_LAYERING"`, sanitise le SVG via `sanitize_svg_bytes`, et le sert avec `_SVG_SAFE_CSP` + `nosniff`.

### `ADDED` — Module Métier & Endpoints BD / Storyboard (`backend/app/comic_studio.py`, `routers/images.py`)
- **Direction artistique par défaut (`DEFAULT_COMIC_STYLE`)** : reprend exactement le résumé, les 4 directives `Do` et les 2 exclusions `Don't` fournis par l'utilisateur.
- **Formats (`COMIC_LAYOUTS`)** : `strip-3` (`16:9`, 3 cases), `grid-4` (`1:1`, 4 cases), `page-6` (`3:4`, 6 cases), `single` (`4:3`, 1 case).
- **Tons (`COMIC_TONES`)** : `humor` (défaut), `adventure`, `slice_of_life`, `satire`, `educational`.
- **Langues des bulles (`COMIC_LANGUAGES`)** : `fr` (défaut), `en`, `es`, `de`, `none` (Muet / sans texte).
- **`POST /api/images/comic/storyboard`** (`current_user`) :
  - Génère via LLM (`image_prompt_model` / `default_model`) un storyboard JSON structuré (`title`, `characters`, `panels`, `compiled_prompt`, `negative_prompt`). Rejette en `503` en `demo_mode`.
- **`POST /api/images/comic/render`** (`status_code=201`, `current_user`) :
  - Compile le storyboard édité + directives `Do`/`Don't` via `compile_comic_prompt` (ou `custom_prompt`), accepte les options Nano Banana 3 (`image_size`, `thinking_level`, `grounding_search`) quand NB3 est sélectionné, génère et persiste la planche dans `GeneratedImage` (préfixe `comic-`).

### `ADDED` — Interface Utilisateur (`ImageStudioModal`, `ImageStudioComicPanel`, `ImageStudioNb3Controls`)
- **4e onglet « BD & Storyboard »** dans `ImageStudioModal` (`StudioTab = "create" | "upscale" | "svg" | "comic"`) + preset *« Bande dessinée moderne humoristique »* dans *Créer & Retoucher*.
- **Panneau `ImageStudioComicPanel`** : synopsis & format, génération storyboard IA ou vierge, éditeur complet (titre, fiches personnages, 1..8 cases éditables avec cadrage/scène/bulle/cartouche/SFX + monter/descendre/dupliquer/supprimer), accordéon *Direction artistique BD (Do/Don't)* éditable et réinitialisable, sélecteur de modèle/ratio (+ options NB3 si NB3 actif), aperçu/surcharge du prompt compilé, CTA *Générer la planche BD*.
- **Contrôles Nano Banana 3 (`ImageStudioNb3Controls`)** :
  - Dans *Créer & Retoucher* (quand `google/gemini-nano-banana-3` est actif) : sélecteurs Résolution (`1K/2K/4K/8K`), Réflexion (`Minimal/Medium/High`), Fond (`Auto/Opaque/Transparent`), switch *Google Search Grounding*, assistants Couleur Hex (`#RRGGBB`) & Police typographique, déblocage de la retouche / masque strict / annotations *Ink* / action *Décomposer en calques*.
  - **Inspecteur de calques** sur la scène lorsqu'une décomposition en calques a été produite : prévisualisation superposée des calques RGBA, bouton œil (afficher/masquer), flèches Z-order (devant/derrière), et téléchargement / sélection individuelle.
  - Dans *Upscale HD* : ajout du modèle `Nano Banana 3 (Vertex AI)` avec paliers `2K / 4K / 8K` utilisable sans clé Ideogram.
  - Dans *Vecteur SVG* : sélecteur de moteur `Ideogram Vector 1.0` vs `Nano Banana 3 (SVG en calques · Vertex AI)` utilisable sans clé Ideogram.

### Critères d'Acceptation Vérifiables
- [ ] `google/gemini-nano-banana-3` est présent dans `/api/images/models` avec `supports_image_editing=True` et routé sur Vertex AI `locations/global`.
- [ ] Les requêtes Vertex AI pour `gemini-nano-banana-3` sérialisent exactement `imageConfig` (`aspectRatio`, `imageSize`, `background`, `task`), `thinkingConfig.thinkingLevel`, `tools: [{"google_search": {}}]`, et `imageMetadata.reference_type` (`BASE_IMAGE` / `MASK`).
- [ ] `POST /api/images` en mode `decompose_layers` sur `google/gemini-nano-banana-3` persiste chaque calque RGBA extrait et retourne `layers[]` ; les accès croisés entre utilisateurs restent bloqués en `404`.
- [ ] `POST /api/images/upscale` avec `model="nano-banana-3"` (`2K`/`4K`/`8K`) et `POST /api/images/svg` avec `engine="nano-banana-3"` fonctionnent via Google Cloud sans `IDEOGRAM_API_KEY` et sanitisent le SVG (`_SVG_SAFE_CSP`).
- [ ] `POST /api/images/comic/storyboard` et `POST /api/images/comic/render` valident le payload, compilent fidèlement les directives `Do` / `Don't` et les cases éditées, et enregistrent la planche dans `GeneratedImage`.
- [ ] Frontend : onglet **BD & Storyboard** éditable, contrôles **Nano Banana 3** (Créer/Retoucher, Inspecteur de calques, Upscale 8K, SVG Vertex) respectant 100 % des design tokens (`DESIGN.md`, zéro `transition: all`).
- [ ] Suites `pytest`, `npx tsc --noEmit`, `npx eslint` et `node --test` vertes à 0 erreur.

---

## 3. Décisions Validées (One-Way Doors)

Aucune porte à sens unique irréversible :
- Zéro migration SQL (toutes les planches BD, SVG et calques RGBA sont stockés dans la table existante `generated_images`).
- Toutes les routes et champs ajoutés sont strictement additifs et rétrocompatibles avec Ideogram, Gemini 2/3 et OpenRouter.

---

## 4. Découpage & Suivi des Tranches

- [x] **T0 — Correctif Documents Illustrés : handoff « Poser des questions » & « Vocal Plein Écran » vers le Tchat**
  `[Two-Way] · [Runtime] · [~70 lines / 3 files] · [Seams checked: Yes]`
  - `frontend/components/visual-doc-modal.tsx` : projection en `VisualDocSummary` léger (`toCompactVisualDocSummary`) avant `onStartChatWithDoc` / `onStartVoiceWithDoc`.
  - `frontend/components/studio-standalone-shell.tsx` : bascule directe dans l'onglet courant via `stashPendingChatHandoff` + `router.push("/?handoff=1")` (`navigateToChatWithPayload` + `suppressNextExitRef`).
  - `frontend/components/chat-app.tsx` : réinitialisation de `conversationIdRef.current = null` dans `start_chat_with_visual_doc` et `onStartChatWithDoc` / `onStartVoiceWithDoc`.
  - Test de non-régression dans `frontend/tests/cross-tab-bridge.test.mjs`.

- [x] **T1 — Backend Nano Banana 3 : adaptateur Vertex AI `nano_banana_3.py`, catalogue & tests**
  `[Two-Way] · [Runtime] · [~380 lines / 6 files] · [Seams checked: Yes]`
  - Création `backend/app/nano_banana_3.py` (détection NB3, construction payload `imageConfig`/`thinkingConfig`/`tools`/`imageMetadata`, extraction multi-calques RGBA & SVG sanitisé).
  - Ajout `google/gemini-nano-banana-3` dans `config.py`, `openrouter.py`, `model_profiles.py`.
  - Intégration dans `google_cloud.py` (`locations/global` prioritaire, plafond `30 MiB` 4K/8K, paramètres NB3), `providers_images.py` et `providers.py`.
  - Tests unitaires `backend/tests/test_nano_banana_3.py`.

- [x] **T2 — Backend BD/Storyboard (`comic_studio.py`) + Routes Studio Image (Edit/Calques/Upscale 8K/SVG Vertex)**
  `[Two-Way] · [Runtime] · [~420 lines / 4 files] · [Seams checked: Yes]`
  - Création `backend/app/comic_studio.py` (style BD par défaut, formats, génération storyboard JSON, `compile_comic_prompt`).
  - Extension `schemas.py` (`CreateImage`, `UpscaleImageRequest`, `CreateSvgRequest`, schémas BD).
  - Extension `routers/images.py` (déblocage NB3 sur `/api/images`, `/upscale`, `/svg`, multi-calques `decompose_layers`, + `/api/images/comic/storyboard` et `/api/images/comic/render`).
  - Tests `backend/tests/test_comic_studio.py` + régression `test_ideogram_upscale_svg.py` + `test_google_cloud.py` + `test_api.py -k image`.

- [x] **T3 — Frontend Studio Image : Onglet « BD & Storyboard » éditable**
  `[Two-Way] · [Runtime] · [~450 lines / 4 files] · [Seams checked: Yes]`
  - Création `frontend/components/image-studio-comic-panel.tsx` + styles dans `image-studio-ext.module.css`.
  - Intégration onglet `comic` + preset BD moderne dans `image-studio-modal.tsx` et types dans `frontend/lib/api.ts`.
  - Tests `frontend/tests/image-studio-comic.test.mjs`.

- [x] **T4 — Frontend Studio Image : Contrôles Nano Banana 3, Inspecteur de Calques, Upscale 8K & SVG Vertex**
  `[Two-Way] · [Runtime] · [~450 lines / 5 files] · [Seams checked: Yes]`
  - Création `frontend/components/image-studio-nb3-controls.tsx` (réglages NB3 + Inspecteur de calques Z-order/visibilité/export).
  - Intégration dans `image-studio-modal.tsx` (retouche/masque/calques NB3), `image-studio-upscale-panel.tsx` (`nano-banana-3` 2K/4K/8K) et `image-studio-svg-panel.tsx` (moteur NB3 SVG en calques).
  - Fusion des deltas dans `specs/08-creative-studios-media.md` et mise à jour `HANDOFF.md`.

---

## 5. Journal de Preuves

- **Backend** : `cd backend && .venv/bin/python -m pytest tests/test_comic_studio.py tests/test_nano_banana_3.py tests/test_ideogram_upscale_svg.py tests/test_google_cloud.py -q` → **27 passed, 0 failed**.
- **Frontend tests** : `cd frontend && node --test tests/cross-tab-bridge.test.mjs tests/image-studio-gemini-upscale-svg.test.mjs tests/image-studio-comic.test.mjs` → **11/11 pass**.

---

## 6. Prochaine Tranche

Plan **TERMINÉ**.
