# Plan & Spécification — Studio Aménagement d'Intérieur (`/studio/interior`)

- **Créé le** : 2026-12-29
- **Statut** : TERMINÉ (toutes les tranches T1a→T4 vérifiées et fusionnées dans `specs/08-creative-studios-media.md`)

---

## 1. Demande & Objectif Vérifiable

Ajouter à **clAIr** un nouveau Studio natif **Aménagement d'Intérieur** (`/studio/interior`, raccourcis `/deco`, `/interieur`, `21ᵉ` module dans `USER_MODULE_IDS`) permettant à un utilisateur de :
1. Créer des **Projets** regroupant une ou plusieurs **Pièces** (ex. *Appartement* → *Salon*, *Cuisine*, *Salle de bain*).
2. Importer pour chaque pièce **plusieurs photos d'angles**, un **plan 2D / croquis optionnel** et des notes courtes.
3. Constituer une **Matériauthèque personnelle réutilisable** entre projets et pièces (meubles, carrelages, parquets, peintures/couleurs, tissus, luminaires, inspirations) attachable en 1 clic à une pièce ou un rendu, et composer un **thème de couleurs** via une **roue chromatique interactive** (couleurs + neutres noirs/blancs/gris/beiges, règle 60/30/10).
4. Dialoguer avec un **Architecte IA multimodal** qui analyse les photos, le plan, le thème de couleurs et la matériauthèque, propose des aménagements, changements de couleurs/matières et itérations libres, et émet des **cartes cliquables « Générer ce rendu »** (zéro appel image payant sans clic explicite).
5. Générer des **rendus photoréalistes Avant/Après** via **Nano Banana 3** en multi-références (photo de base + éléments de matériauthèque sélectionnés + plan éventuel), en **itération en arbre** (partir d'une photo originale ou d'un rendu précédent `V1 → V2`), avec choix de fidélité (*Retouche ciblée / Conservation stricte* vs *Réaménagement complet*) et résolution (`1K` par défaut, `2K` / `4K` au choix).
6. Comparer chaque rendu avec la photo d'origine (ou son parent) via un **comparateur Avant/Après à rideau glissant**, gérer l'historique des variantes avec **favoris (⭐)**, et consulter/organiser l'ensemble **100 % hors-ligne**.

---

## 2. Décisions Validées (One-Way Doors — issues de `/grill-me`)

1. **Forme & persistance** : Studio dédié autonome `/studio/interior` (modale + onglet autonome via `StudioStandaloneShell`), tables PostgreSQL dédiées (migration Alembic `0064_add_interior_studio`) + binaires disque sous `APP_DATA_DIR/interior/<safe_user_id>/`.
2. **Interaction IA** : Hybride — fiche Pièce + Tchat Architecte intégré à côté du comparateur/galerie. L'Architecte propose des **cartes « Générer ce rendu » cliquables** ; aucune génération d'image n'est lancée automatiquement sans clic.
3. **Organisation des visuels** : Double niveau — photos propres à la pièce (angles + plan 2D optionnel) + **Matériauthèque personnelle** transversale réutilisable entre pièces/projets.
4. **Rendus & itération** : Itération libre en arbre (`base_asset_id` ou `parent_render_id`), mode *Retouche ciblée / Conservation stricte* (`targeted`) vs *Réaménagement complet* (`full`), sans pinceau/masque en V1.
5. **Visualisation & Couleurs** : Comparateur Avant/Après à rideau glissant + galerie d'historique des variantes avec favoris (`is_favorite`) et téléchargement + **Roue chromatique d'intérieur** (teintes + neutres noirs/blancs/gris/beiges + harmonies 60/30/10) persistée par pièce et injectée dans l'Architecte et Nano Banana 3 (`hex_colors`).
6. **Modèles IA & coûts** :
   - Architecte IA : nouvelle tâche `interior_architect` dans `ai_models.yaml`, par défaut `google/gemini-helium` (`reasoning_effort: "medium"`), promouvable vers `google/gemini-4-neon` (ou modèle choisi) via `<AiPremiumToggle scope="interior" />`.
   - Rendus photoréalistes : `google/gemini-nano-banana-3` sur Vertex AI `locations/global` (repli `google/gemini-3-pro-image`), résolution `1K` par défaut (`2K`/`4K` sélectionnables).

---

## 3. Deltas de Spécification (`specs/08-creative-studios-media.md` & `specs/00-architecture.md`)

### ADDED (`specs/08-creative-studios-media.md`)

- **Modèles de Données PostgreSQL (`backend/app/interior_models.py`, migration `0064_add_interior_studio`)** — toutes les tables sont strictement cloisonnées par `user_id` (`FK users.id ON DELETE CASCADE`, indexées sur `user_id`) :
  - `interior_projects` (`InteriorProject`) : `id` (`VARCHAR(36)`), `user_id`, `title` (`VARCHAR(160)`), `description` (`TEXT`), `created_at`, `updated_at`.
  - `interior_rooms` (`InteriorRoom`) : `id`, `user_id`, `project_id` (`FK interior_projects.id ON DELETE CASCADE`), `name` (`VARCHAR(160)`), `room_type` (`VARCHAR(40)` : `living_room | kitchen | bathroom | bedroom | office | dining_room | hallway | outdoor | other`), `notes` (`TEXT`), `primary_asset_id` (`VARCHAR(36)`, nullable, référence logique vers la photo principale de la pièce), `color_palette_json` (`TEXT`, thème de couleurs choisi via la roue chromatique : liste JSON d'entrées `{role: "dominant"|"secondary"|"accent"|"neutral", hex: "#RRGGBB", label?: str}`, défaut `"[]"`), `created_at`, `updated_at`.
  - `interior_room_assets` (`InteriorRoomAsset`) : `id`, `user_id`, `room_id` (`FK interior_rooms.id ON DELETE CASCADE`), `kind` (`VARCHAR(24)` : `photo | floorplan`), `label` (`VARCHAR(160)`), `mime_type` (`VARCHAR(64)`), `file_path` (`VARCHAR(512)`, chemin relatif sous `APP_DATA_DIR/interior/<safe_user_id>/`), `width` (`INT`), `height` (`INT`), `size_bytes` (`INT`), `created_at`.
  - `interior_materials` (`InteriorMaterial`) : Matériauthèque personnelle transversale — `id`, `user_id`, `name` (`VARCHAR(160)`), `category` (`VARCHAR(32)` : `furniture | tile | flooring | paint | fabric | lighting | decor | inspiration`), `color_hex` (`VARCHAR(16)`, optionnel), `dimensions` (`VARCHAR(120)`, optionnel), `notes` (`TEXT`), `mime_type` (`VARCHAR(64)`, nullable si échantillon couleur pur), `file_path` (`VARCHAR(512)`, nullable), `width` (`INT`), `height` (`INT`), `size_bytes` (`INT`), `created_at`, `updated_at`.
  - `interior_room_materials` (`InteriorRoomMaterial`) : table d'association `UNIQUE (room_id, material_id)` — `id`, `user_id`, `room_id` (`FK interior_rooms.id ON DELETE CASCADE`), `material_id` (`FK interior_materials.id ON DELETE CASCADE`), `created_at`.
  - `interior_chat_messages` (`InteriorChatMessage`) : fil de discussion Architecte par pièce — `id`, `user_id`, `room_id` (`FK interior_rooms.id ON DELETE CASCADE`), `role` (`VARCHAR(16)` : `user | assistant`), `content` (`TEXT`), `proposals_json` (`TEXT`, liste JSON de cartes « Générer ce rendu » structurées `{id, title, summary, prompt, edit_mode, palette_hex, material_ids, recommended_resolution}`), `model_used` (`VARCHAR(128)`), `created_at`.
  - `interior_renders` (`InteriorRender`) : historique en arbre des rendus photoréalistes — `id`, `user_id`, `room_id` (`FK interior_rooms.id ON DELETE CASCADE`), `base_asset_id` (`VARCHAR(36)`, `FK interior_room_assets.id ON DELETE SET NULL`, nullable), `parent_render_id` (`VARCHAR(36)`, `FK interior_renders.id ON DELETE SET NULL`, nullable), `title` (`VARCHAR(160)`), `prompt` (`TEXT`), `edit_mode` (`VARCHAR(24)` : `targeted | full`), `resolution` (`VARCHAR(8)` : `1K | 2K | 4K`), `aspect_ratio` (`VARCHAR(16)`), `material_ids_json` (`TEXT`), `include_floorplan` (`BOOLEAN`), `model_used` (`VARCHAR(128)`), `mime_type` (`VARCHAR(64)`), `file_path` (`VARCHAR(512)`), `width` (`INT`), `height` (`INT`), `size_bytes` (`INT`), `is_favorite` (`BOOLEAN`, défaut `False`), `created_at`.

- **Stockage disque & Sécurité fichiers (`backend/app/interior_storage.py`)** :
  - Répertoire isolé par utilisateur : `APP_DATA_DIR/interior/<safe_user_id>/` (sous-dossiers `rooms/`, `materials/`, `renders/`).
  - Validation stricte à l'upload : uniquement `image/png`, `image/jpeg`, `image/webp` vérifiés par **magic bytes réels** (`detect_image_mime` / `image_signature_matches`, rejet `422` en cas de mismatch ou type non supporté), plafond `MAX_INTERIOR_UPLOAD_BYTES = 15 MiB` (rejet `413`), bornes par utilisateur (`MAX_INTERIOR_MATERIALS = 200`, `MAX_INTERIOR_ROOM_ASSETS = 30` par pièce, `MAX_INTERIOR_RENDERS_PER_ROOM = 100`).
  - Lecture binaire via routes dédiées authentifiées avec vérification stricte `user_id` (`404` BOLA), `X-Content-Type-Options: nosniff`, `Cache-Control: private, max-age=3600`, protection path traversal (`resolve().is_relative_to(...)`).
  - Suppression : transaction DB puis `unlink` disque post-commit (jamais d'orphelin DB en cas d'erreur disque, nettoyage silencieux si fichier déjà absent).

- **Contrats d'API REST (`/api/interior/*`, `backend/app/routers/interior.py`)** — toutes protégées par `get_current_user` (et CSRF `Origin` existant) :
  - **Projets & Pièces (100 % hors-ligne)** :
    - `GET /api/interior/projects` · `POST /api/interior/projects` · `PATCH /api/interior/projects/{project_id}` · `DELETE /api/interior/projects/{project_id}`
    - `POST /api/interior/projects/{project_id}/rooms` · `GET /api/interior/rooms/{room_id}` (retourne la pièce + ses `assets`, `materials` attachés, `messages` et `renders`) · `PATCH /api/interior/rooms/{room_id}` · `DELETE /api/interior/rooms/{room_id}`
  - **Photos & Plans de pièce (100 % hors-ligne)** :
    - `POST /api/interior/rooms/{room_id}/assets` (multipart : `file`, `kind="photo"|"floorplan"`, `label`)
    - `GET /api/interior/assets/{asset_id}/file`
    - `PATCH /api/interior/rooms/{room_id}/assets/{asset_id}` (renommer / définir comme `primary_asset_id`)
    - `DELETE /api/interior/rooms/{room_id}/assets/{asset_id}`
  - **Matériauthèque personnelle (100 % hors-ligne)** :
    - `GET /api/interior/materials` (filtre optionnel `?category=...`)
    - `POST /api/interior/materials` (multipart : `name`, `category`, `color_hex?`, `dimensions?`, `notes?`, `file?` — photo requise sauf pour `category="paint"` avec `color_hex` valide `#RRGGBB`)
    - `GET /api/interior/materials/{material_id}/file`
    - `PATCH /api/interior/materials/{material_id}`
    - `DELETE /api/interior/materials/{material_id}`
    - `POST /api/interior/rooms/{room_id}/materials/{material_id}` (attacher) · `DELETE /api/interior/rooms/{room_id}/materials/{material_id}` (détacher)
  - **Tchat Architecte IA (en ligne requis, `503 OFFLINE_MODE` hors-ligne)** :
    - `POST /api/interior/rooms/{room_id}/chat` : reçoit `{ message, selected_material_ids?, include_floorplan?, base_asset_id?, color_palette? }`. Envoie au LLM multimodal (`interior_architect` dans `ai_models.yaml`, promouvable via `IA+`) l'historique récent de la pièce (≤ 12 derniers messages), le thème de couleurs actif de la pièce (60/30/10 + neutres noirs/blancs), la photo principale + jusqu'à 3 autres angles, le plan 2D si présent, et jusqu'à 6 éléments de la matériauthèque sélectionnés/attachés. Retourne le message persisté avec `proposals` (0 à 3 cartes structurées « Générer ce rendu » extraites d'un bloc JSON balisé, tolérant les réponses sans bloc). En `DEMO_MODE=true`, renvoie une analyse déterministe et 2 cartes de rendu réalistes sans appel réseau.
    - `DELETE /api/interior/rooms/{room_id}/chat` (effacer l'historique de discussion de la pièce).
  - **Rendus Photoréalistes (génération en ligne requise `503 OFFLINE_MODE`, lecture/favoris/suppression hors-ligne)** :
    - `POST /api/interior/rooms/{room_id}/renders` : reçoit `{ title?, prompt, base_asset_id?, parent_render_id?, edit_mode="targeted"|"full", resolution="1K"|"2K"|"4K", material_ids?, include_floorplan?, aspect_ratio?, palette_hex? }`. Exige soit `parent_render_id` (itération V1→V2 sur un rendu de la même pièce), soit `base_asset_id` (ou `room.primary_asset_id` par défaut ; sinon `422` si aucune photo de pièce n'existe). Compile le prompt de fidélité architecturale (incluant la répartition 60/30/10 si une palette est fournie ou définie sur la pièce) et appelle `generate_google_cloud_image` (`google/gemini-nano-banana-3`, repli `google/gemini-3-pro-image`) avec l'image source en `reference_image`, `hex_colors` renseigné, et jusqu'à 6 images supplémentaires (`extra_reference_images` : matériaux sélectionnés + plan 2D si demandé). Persiste l'image sur disque et en DB. En `DEMO_MODE=true`, génère un PNG local valide (image source annotée ou teintée légèrement) sans appel réseau.
    - `GET /api/interior/renders/{render_id}/file`
    - `PATCH /api/interior/renders/{render_id}` (`is_favorite`, `title`)
    - `DELETE /api/interior/renders/{render_id}`

- **Interface Frontend (`frontend/components/interior-*.tsx` & `frontend/lib/interior-api.ts`)** :
  - Route autonome `/studio/interior` + ouverture depuis `ToolsModal` (catégorie `creation`), `SpatialCommandPalette` (`Ctrl+K`), et commandes tchat `/deco`, `/interieur`, `/amenagement`.
  - Mise en page 3 colonnes (responsive) :
    1. **Rail gauche** : sélecteur Projets / Pièces, galerie des photos/angles + plan 2D de la pièce (avec choix photo principale), **Roue Chromatique & Thème Couleurs** (roue HSL interactive + curseur luminosité/saturation + bande dédiée **Noirs / Blancs / Gris / Neutres chauds** + harmonies 60/30/10 : *Monochrome*, *Analogue*, *Complémentaire*, *Triade*, *Neutres + 1 Accent*, *Noir & Blanc*, *Libre* + bouton « Enregistrer en peinture » dans la Matériauthèque), et section **Matériauthèque** (filtre par catégorie, ajout rapide, attachement 1 clic à la pièce et coche « inclure dans le rendu »).
    2. **Scène centrale** : **Comparateur Avant / Après** à rideau glissant interactif (souris + tactile + clavier `←`/`→`), sélecteur de comparaison (*vs Photo d'origine* ou *vs Rendu parent*), boutons d'action (*⭐ Favori*, *Itérer depuis ce rendu V1→V2*, *Télécharger*, *Supprimer*), barre de rendu manuel rapide (mode *Retouche ciblée* / *Réaménagement complet*, résolution `1K`/`2K`/`4K`), et **bandeau Galerie d'historique** en bas (filtre *Tous* / *⭐ Favoris*, filiation visible).
    3. **Panneau droit — Architecte IA** : en-tête avec `<AiPremiumToggle scope="interior" compact />`, fil de conversation avec rendu Markdown propre et **cartes cliquables « Générer ce rendu »** (affichant titre, résumé, pastilles couleurs HEX, mode, sélecteur `1K`/`2K`/`4K` et bouton explicite de lancement).
  - Mode Hors-Ligne : badge clair, désactivation des boutons *Envoyer* (Architecte) et *Générer ce rendu*, tout le reste (navigation, upload/organisation locale, comparateur Avant/Après, galerie, favoris, téléchargement) reste 100 % fonctionnel.

### MODIFIED (`specs/08-creative-studios-media.md` & `specs/00-architecture.md`)

- **Multi-références Nano Banana 3 (`backend/app/nano_banana_3.py` & `backend/app/google_cloud.py`)** :
  - Ancien comportement : `build_nb3_generate_content_body` et `generate_google_cloud_image` n'acceptaient qu'une seule `reference_image: tuple[bytes, str] | None`.
  - Nouveau comportement : ajout d'un paramètre keyword-only optionnel `extra_reference_images: list[tuple[bytes, str, str | None]] | None = None` (plafonné à 6 références supplémentaires, chacune injectée comme `{"text": "[Référence: <label>]"}` optionnel + `{"inlineData": ...}` dans `parts` sur Vertex AI `:generateContent`), strictement rétrocompatible pour tous les appelants existants (`None` par défaut).
- **Catalogue des Modules & Tâches IA** :
  - `USER_MODULE_IDS` (`backend/app/user_modules.py` & `frontend/lib/user-modules.ts`) passe de `20` à **`21` modules** avec l'ajout de `"interior"`.
  - `ai_models.yaml`, `ai_models_config.py` et `ai_usage.py` ajoutent la tâche `interior_architect` (`google/gemini-helium`, `reasoning_effort: "medium"`) et le mappage de route `/api/interior` → composant `interior` pour le suivi quotidien des coûts en Admin.

### Critères d'Acceptation Vérifiables

- [x] **A1 (Schéma & Migration)** : La migration `0064_add_interior_studio` s'exécute proprement (`upgrade` → `downgrade` → `upgrade`) sur une base de test isolée, crée les 7 tables `interior_*` avec `ON DELETE CASCADE` / `SET NULL` et la contrainte `UNIQUE (room_id, material_id)`.
- [x] **A2 (Isolation BOLA & Sécurité Fichiers)** : Tout accès (`GET`/`PATCH`/`DELETE`/`POST`) par un utilisateur B à un projet, une pièce, un asset, un matériau ou un rendu de l'utilisateur A retourne `404`. Un fichier au contenu non-image (ex. HTML/SVG déguisé en `.png`) est rejeté en `422` ; un upload > `15 MiB` est rejeté en `413` ; les fichiers servis portent `X-Content-Type-Options: nosniff`.
- [x] **A3 (Matériauthèque transversale)** : Un matériau créé une fois dans `interior_materials` peut être attaché à deux pièces de deux projets différents, et détaché d'une pièce sans supprimer l'élément de la matériauthèque.
- [x] **A4 (Multi-références Nano Banana 3)** : `build_nb3_generate_content_body(..., reference_image=base, extra_reference_images=[(tile_bytes, "image/png", "Carrelage terrazzo")])` produit un payload valide contenant l'image de base puis l'étiquette et `inlineData` du matériau, sans casser aucun test existant de `test_nano_banana_3.py`.
- [x] **A5 (Architecte IA & Zéro génération non sollicitée)** : `POST /api/interior/rooms/{id}/chat` retourne un message assistant + des `proposals` structurées sans jamais appeler la génération d'image ; en mode `offline_mode=True`, retourne immédiatement `503 OFFLINE_MODE`.
- [x] **A6 (Rendus en arbre & Hors-ligne)** : `POST /api/interior/rooms/{id}/renders` supporte `base_asset_id` (V1 depuis photo originale) et `parent_render_id` (V2 depuis V1 en conservant la filiation), refuse en `422` si la pièce n'a aucune photo et si `parent_render_id` appartient à une autre pièce, respecte `1K`/`2K`/`4K` et `targeted`/`full`, et retourne `503 OFFLINE_MODE` hors-ligne. `PATCH` (favori/titre), `GET` et `DELETE` fonctionnent hors-ligne.
- [x] **A7 (Frontend, Roue Chromatique & Navigation)** : `/studio/interior` est enregistré dans `USER_MODULE_IDS`, `STANDALONE_STUDIO_SPECS`, `ToolsModal`, `SpatialCommandPalette` et `/deco` ; la roue chromatique génère les harmonies 60/30/10 et les thèmes Noirs/Blancs/Neutres, persiste `color_palette` sur la pièce et alimente `hex_colors` des rendus ; le comparateur Avant/Après (clavier + drag), le filtre favoris et les cartes « Générer ce rendu » passent `tsc --noEmit`, `eslint --max-warnings 0` et `node --test tests/interior-studio.test.mjs`.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1a — Schéma DB, Migration `0064` & Stockage Disque Sécurisé**
  `[One-Way] · [Runtime] · [~320 lines / 4 files] · [Seams checked: Yes]`
  - `backend/app/interior_models.py` (7 modèles SQLAlchemy)
  - `backend/migrations/versions/0064_add_interior_studio.py` (`upgrade` + `downgrade` complet)
  - `backend/app/db_bootstrap.py` (import `interior_models`)
  - `backend/app/interior_storage.py` (validation magic bytes, bornes taille/dimensions, save/read/delete atomiques sous `APP_DATA_DIR/interior/<safe_user_id>/`)

- [x] **T1b — API REST CRUD Projets, Pièces, Assets & Matériauthèque + Tests**
  `[Two-Way] · [Runtime] · [~450 lines / 3 files] · [Seams checked: Yes]`
  - `backend/app/routers/interior.py` (routes CRUD hors-ligne + service fichiers `nosniff`)
  - `backend/app/main.py` (montage du router `interior`)
  - `backend/tests/test_interior_storage_api.py` (tests migration, CRUD, matériauthèque partagée, BOLA `404`, magic bytes `422`, taille `413`, suppression cascade + disque)

- [x] **T2a — Multi-Références Nano Banana 3 & Enregistrement Config/Coûts IA**
  `[Two-Way] · [Runtime] · [~120 lines / 6 files] · [Seams checked: Yes]`
  - `backend/app/nano_banana_3.py` (`extra_reference_images` optionnel, max 6)
  - `backend/app/google_cloud.py` (passage de `extra_reference_images`)
  - `ai_models.yaml`, `backend/app/ai_models_config.py`, `backend/app/ai_usage.py` (tâche `interior_architect`, suivi coûts `/api/interior`)
  - `backend/tests/test_nano_banana_3.py` (tests multi-références + rétrocompatibilité)

- [x] **T2b — Moteurs IA Architecte & Rendu Photoréaliste + Routes IA & Tests**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
  - `backend/app/interior_architect.py` (contexte multimodal, parsing robuste des cartes `proposals`, mode Démo déterministe)
  - `backend/app/interior_renderer.py` (compilation prompt `targeted`/`full`, résolution `1K`/`2K`/`4K`, filiation en arbre, Nano Banana 3 + repli, mode Démo)
  - `backend/app/routers/interior.py` (ajout endpoints `/chat` et `/renders*`)
  - `backend/tests/test_interior_ai_api.py` (tests Architecte, parsing propositions, rendus V1→V2, BOLA, `OFFLINE_MODE` `503`)

- [x] **T3a — Client API Frontend & Composants Visuels (Slider Avant/Après, Galerie, Roue Chromatique, Matériauthèque)**
  `[Two-Way] · [Runtime] · [~520 lines / 5 files] · [Seams checked: N/A]`
  - `frontend/lib/interior-api.ts` (client typé complet + helpers purs harmonies 60/30/10 & neutres noirs/blancs)
  - `frontend/components/interior-before-after-slider.tsx` (comparateur Avant/Après rideau glissant souris/tactile/clavier)
  - `frontend/components/interior-renders-gallery.tsx` (galerie variantes, filtre favoris, filiation)
  - `frontend/components/interior-color-wheel.tsx` (roue chromatique interactive SVG/HSL + bande Noirs/Blancs/Gris/Neutres + harmonies 60/30/10 + envoi vers Matériauthèque)
  - `frontend/components/interior-materials-drawer.tsx` (Matériauthèque filtrable, ajout photo ou pastille peinture, attachement 1 clic)

- [x] **T3b — Tchat Architecte, Studio Principal, Enregistrement Navigation & Tests Node**
  `[Two-Way] · [Runtime] · [~500 lines / 6 files + câblage mécanique] · [Seams checked: Yes]`
  - `frontend/components/interior-architect-chat.tsx` (fil Architecte + cartes « Générer ce rendu » cliquables + `<AiPremiumToggle scope="interior" />`)
  - `frontend/components/interior-studio-modal.tsx` + `interior-studio-modal.module.css` (assemblage 3 colonnes responsive + gestion hors-ligne)
  - Câblage module : `backend/app/user_modules.py`, `frontend/lib/user-modules.ts`, `frontend/lib/studio-standalone-registry.ts`, `frontend/components/studio-standalone-shell.tsx`, `frontend/components/tools-modal.tsx`, `frontend/components/spatial-command-palette.tsx`, `frontend/lib/chat-studio-dispatcher.ts`
  - `frontend/tests/interior-studio.test.mjs`

- [x] **T4 — Vérification Adversariale, Non-Régression & Merge Specs / Handoff**
  `[Two-Way] · [Static] · [~120 lines / 4 files] · [Seams checked: Yes]`
  - Exécution complète `pytest` ciblé + `tsc --noEmit` + `eslint --max-warnings 0` + `node --test`
  - Fusion des deltas dans `specs/08-creative-studios-media.md`, `specs/00-architecture.md`, `GLOSSARY.md`
  - Mise à jour `HANDOFF.md` et passage du plan en `TERMINÉ`

---

## 5. Journal de Preuves

- **Backend (`pytest`)** : `24 passed` sur `tests/test_interior_storage_api.py tests/test_interior_ai_api.py tests/test_nano_banana_3.py tests/test_ai_usage.py tests/test_ai_tier.py` (migration `0064` upgrade/downgrade/upgrade, CRUD, matériauthèque partagée, BOLA `404`, magic bytes `422`, multi-références NB3, Architecte IA, rendus V1→V2 en arbre, `503 OFFLINE_MODE`).
- **Frontend (`tsc` / `eslint` / `node:test`)** : `npm run typecheck` (`tsc --noEmit`) 0 erreur, `eslint --max-warnings 0` 0 erreur/0 warning sur les 14 fichiers créés/modifiés, `node --test tests/interior-studio.test.mjs tests/ai-tier-store.test.mjs tests/user-modules.test.mjs tests/cross-tab-bridge.test.mjs` tous verts.

---

## 6. Prochaine Tranche

Aucune — plan **TERMINÉ**.
