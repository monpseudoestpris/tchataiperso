# Plan — Atelier Peinture Figurines (Studio Natif 100 % Hors-Ligne)

- **Créé le** : 2026-12-21
- **Statut** : TERMINÉ

---

## 1. Demande & Objectif Vérifiable

Ajouter à **clAIr** un composant interactif dédié à la **peinture sur figurines** couvrant 6 fonctionnalités complémentaires :
1. **Roues de couleurs & harmonies** : roue chromatique artistique (RYB + comparaison RVB), harmonies chromatiques (complémentaire, analogue, triadique, complémentaire divisée, tétradique, monochrome) et répartition **60 / 30 / 10** prévisualisée sur figurine.
2. **Volumes & ombres sur objets 3D** : visualisation 3D interactive (rotation 360°, source lumineuse orientable) sur 4 formes (sphère, bouclier, cylindre/drapé, figurine simple) avec modes pédagogiques (rendu lisse, bandes de peinture 3/5 niveaux, sous-couche zénithale N&B, anatomie des ombres).
3. **Effets simples expliqués sur exemples interactifs** : **NMM** (*Non-Metallic Metal* : acier, or, bronze), **Glacis** (*Glaze* avec simulateur 0→5 couches) et **Lavis** (*Wash / Shade* avec simulation de creux & pièges d'auréoles), complétés par un mémo **Brossage à sec / Arêtes**.
4. **Dégradés Couleur A → Couleur B** : calcul des teintes intermédiaires en modèle soustractif, détection automatique des **zones boueuses** (couleurs quasi-complémentaires) avec proposition de **couleur pivot** saturée, et recette pas-à-pas en ratios simples.
5. **Prédiction des mélanges & couvrance** : modèle physique soustractif **Kubelka-Munk (K/S)** (bleu + jaune = vert naturel, pas gris RGB), solveur inverse proposant des ratios d'atelier simples (`1:1`, `2:1`, `3:1`, `4:1`, `3:2`, `2:1:1`…) à partir de la palette de peintures disponibles (distance perceptuelle CIELAB ΔE), bac à sable à gouttes et simulation de **couvrance** sur sous-couche Noire, Grise ou Blanche (1 à 3 couches fines).
6. **Décalage de teinte (*Hue Shifting*)** : génération de rampes d'ombres et lumières (5 paliers) selon une ambiance lumineuse (zénithale chaude, nocturne/clair de lune, sous-bois/magie, feu/forge OSL, neutre ou personnalisée), comparateur *Noir/Blanc pur vs Hue Shifting*, recettes de mélange à partir de la base et projection 1-clic sur l'objet 3D.

### Critères de succès mesurables
- 100 % fonctionnel **hors-ligne** (zéro appel réseau, zéro nouvelle dépendance `npm`, zéro migration SQL).
- Tous les calculs chromatiques (Kubelka-Munk, CIELAB ΔE, solveur de ratios, dégradés + détection zone boueuse, Hue Shifting) et géométriques 3D sont couverts par des tests unitaires `node:test` déterministes.
- `npm run typecheck`, `npm run lint` (`--max-warnings 0`), `npm test` et les tests backend `user_modules` passent à 100 %.

---

## 2. Décisions Validées (One-Way Doors à confirmer)

> **À valider avant implémentation** (valeurs recommandées pré-sélectionnées) :

1. **Intégration dans clAIr** :
   - **Option A (Recommandée)** : Nouveau **Studio natif** `miniature-paint` (« Atelier Peinture Figurines »), accessible depuis `ToolsModal` (catégorie *Création & Médias*), en onglet autonome `/studio/miniature-paint`, via commandes `/peinture` et `/figurine`, et activable/désactivable dans `user-modules` (`USER_MODULE_IDS`).
   - Option B : Widget isolé uniquement dans « Mes Composants » (sandbox iframe HTML).
2. **Rendu 3D (Module 2)** :
   - **Option A (Recommandée)** : Moteur **WebGL2 / Canvas 2D natif** en pur TypeScript (zéro dépendance `npm` supplémentaire, shaders custom avec bandes de peinture 3/5 paliers, zénithal N&B et Hue Shifting temps réel).
   - Option B : Ajout de la dépendance production `three` (`npm install three @types/three`).
3. **Persistance de la palette personnelle (« Mes peintures ») et recettes sauvegardées** :
   - **Option A (Recommandée)** : Stockage local immédiat via `safe-storage.ts` (`localStorage` résilient CSP, zéro migration DB, 100 % hors-ligne).
   - Option B : Nouvelle table PostgreSQL + migration Alembic `0058` + routes `/api/miniature-paint/*`.

---

## 3. Deltas de Spécification (`specs/08-creative-studios-media.md`)

### ADDED
- **[Studio natif `miniature-paint` — Atelier Peinture Figurines]** : Nouveau studio autonome 100 % local et hors-ligne accessible via la modale depuis `ToolsModal` (catégorie *Création & Médias*), la route `/studio/miniature-paint` (alias `peinture`, `figurine`, `figurines`, `paint`), et les commandes slash `/peinture` et `/figurine`. Inscrit dans `USER_MODULE_IDS` (`backend/app/user_modules.py` et `frontend/lib/user-modules.ts`) afin d'être activable/désactivable par utilisateur.
- **[Moteur chromatique soustractif Kubelka-Munk & CIELAB (`frontend/lib/miniature-paint-color.ts`, `miniature-paint-mixer.ts`)]** :
  - Conversion RYB ↔ RGB/HSL/CIELAB et calcul d'harmonies artistiques (complémentaire, analogue, triadique, complémentaire divisée, tétradique, monochrome) + répartition 60/30/10.
  - Mélange physique soustractif par modèle **Kubelka-Munk multi-bandes** : pour deux pigments primaires Bleu outremer + Jaune solaire en proportions égales, le résultat doit avoir une teinte verte vérifiable (`hue ∈ [85°, 165°]`, saturation nettement supérieure au mélange RGB linéaire).
  - Solveur inverse de mélanges : pour toute couleur cible et un sous-ensemble actif de peintures (minimum 2 peintures cochées ; message explicite si < 2), retourne jusqu'à 3 recettes ordonnées par distance perceptuelle CIELAB `ΔE` croissante, en ratios simples entiers (`1:1` à `5:1` en 2 pigments, ou `2:1:1` / `3:1:1` / `2:2:1` en 3 pigments), accompagnées de la couvrance estimée (`opaque`, `semi-opaque`, `semi-transparent`, `transparent`) et du rendu simulé sur sous-couche Noire, Grise et Blanche après 1, 2 et 3 couches fines.
- **[Dégradés A → B & Détection de Zone Boueuse]** :
  - Calcule une rampe de `3`, `5` ou `7` paliers entre une couleur A et une couleur B en mélange soustractif avec ratios explicites.
  - Détecte automatiquement les transitions désaturées (*zone boueuse*, lorsque la chroma minimale intermédiaire chute sous un seuil défini par rapport aux extrémités ou lorsque l'écart angulaire RYB est proche de `180° ± 35°`) et propose une **couleur pivot** saturée (chemin chaud ou chemin froid) pour maintenir la vibrance du dégradé.
- **[Décalage de Teinte (*Hue Shifting*)]** :
  - Génère une rampe 5 niveaux (*Ombre profonde*, *Ombre*, *Base*, *Éclaircissement*, *Lumière max*) selon 5 ambiances prédéfinies (*Zénithale chaude*, *Nocturne / Clair de lune*, *Sous-bois / Magie verte*, *Feu / Forge OSL*, *Studio neutre*) ou angles/intensité personnalisés.
  - Affiche en parallèle la rampe naïve (ajout de noir/blanc pur) et la rampe décalée, ainsi que la recette de mélange Kubelka-Munk pour chaque palier et un bouton d'envoi direct vers la vue 3D.
- **[Visualiseur 3D Pédagogique (`frontend/lib/miniature-paint-3d.ts`)]** :
  - Rendu 3D interactif (WebGL2 avec repli Canvas 2D logiciel si le contexte WebGL est indisponible) de 4 objets procéduraux : `sphere` (Sphère), `shield` (Bouclier), `drape` (Cylindre / Drapé), `miniature` (Figurine simple sur socle).
  - Contrôles : rotation orbitale souris/tactile, orientation de la lumière (azimut, élévation + 5 presets : Zénithal, 3/4 Classique, Latéral, Contre-jour, OSL bas), modes de rendu (`smooth`, `bands_3`, `bands_5`, `zenithal_bw`), activation du Hue Shifting et légende des 5 zones lumineuses.
- **[Fiches Effets & Techniques Interactives]** :
  - Explications illustrées et dynamiques (réactives à la couleur active) pour **Lavis**, **Glacis** (simulateur `0 → 5` couches), **NMM** (Acier / Or / Bronze avec contrôle d'angle de reflet) et **Brossage à sec / Arêtes**, avec dilution, chargement pinceau, étapes et erreurs à éviter.

### MODIFIED
- **[Shell Studios Autonomes & Registre Modules]** : `STANDALONE_STUDIO_SPECS` et `USER_MODULE_IDS` passent de `16` à `17` modules avec l'ajout de `miniature-paint` dans la catégorie *Création & Médias* (`specs/08-creative-studios-media.md` section 3).

### REMOVED
- Aucun comportement existant supprimé.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1a — Moteur chromatique RYB, Kubelka-Munk, couvrance, solveur, dégradés & Hue Shifting**
  `[Two-Way] · [Static] · [~450 lines / 4 files] · [Seams checked: Yes]`
  - `frontend/lib/miniature-paint-catalog.ts` (catalogue de 20 peintures acryliques types avec hex, opacité, force colorante, famille ; presets d'ambiances Hue Shifting ; presets de teintes figurines)
  - `frontend/lib/miniature-paint-color.ts` (conversions RGB/HSL/RYB/CIELAB, ΔE, harmonies chromatiques, 60/30/10, Hue Shifting 5 paliers)
  - `frontend/lib/miniature-paint-mixer.ts` (modèle spectral Kubelka-Munk K/S, mélange N pigments, simulation couvrance sur sous-couches N/G/B, solveur inverse ratios simples, dégradés A→B + détection zone boueuse + couleur pivot)
  - `frontend/tests/miniature-paint-color.test.mjs` (vérification bleu+jaune=vert, solveur ΔE, détection zone boueuse, Hue Shifting chaud/froid, couvrance).

- [x] **T1b — Moteur 3D procédural léger (WebGL2 + repli Canvas 2D)**
  `[Two-Way] · [Runtime] · [~420 lines / 2 files] · [Seams checked: Yes]`
  - `frontend/lib/miniature-paint-3d.ts` (générateurs de maillages `sphere`, `shield`, `drape`, `miniature` ; mathématiques vecteurs/matrices ; renderer WebGL2 avec shader Blinn-Phong + bandes 3/5 paliers + zénithal N&B + Hue Shifting + lumière réfléchie du socle ; repli logiciel Canvas 2D)
  - `frontend/tests/miniature-paint-3d.test.mjs` (validation des 4 géométries, normales unitaires, éclairage zénithal/contre-jour, quantification bandes 3/5).

- [x] **T2a — Coquille Atelier + Onglets 1 (Roue & Harmonies) et 2 (Volumes & Ombres 3D)**
  `[Two-Way] · [Runtime] · [~480 lines / 4 files] · [Seams checked: Yes]`
  - `frontend/components/miniature-paint-modal.tsx` + `miniature-paint-modal.module.css` (coquille modale/standalone 6 onglets, état partagé couleur active / ambiance Hue Shifting / palette cochée persistée via `safe-storage.ts`, bouton plein écran + hors-ligne)
  - `frontend/components/miniature-paint-wheel-tab.tsx` (roue chromatique interactive RYB/RVB SVG, harmonies cliquables, aperçu 60/30/10 sur figurine SVG, envoi vers 3D / Hue Shift / Mixeur)
  - `frontend/components/miniature-paint-volumes-tab.tsx` (canvas 3D interactif souris/tactile, sélecteur d'objet, presets & curseurs lumière, modes lisse/bandes/zénithal N&B, légende des 5 zones).

- [x] **T2b — Onglets 3 (Effets & Techniques) et 4 (Dégradés A → B)**
  `[Two-Way] · [Runtime] · [~450 lines / 2 files] · [Seams checked: Yes]`
  - `frontend/components/miniature-paint-effects-tab.tsx` (démos visuelles interactives Lavis, Glacis 0→5 couches, NMM Acier/Or/Bronze avec angle de lumière, Brossage/Arêtes)
  - `frontend/components/miniature-paint-gradients-tab.tsx` (sélecteurs Couleur A & B, 3/5/7 paliers, alerte zone boueuse, bascule directe vs couleur pivot, recettes de mélange étape par étape).

- [x] **T2c — Onglets 5 (Mélanges & Couvrance) et 6 (Décalage de Teinte / Hue Shifting)**
  `[Two-Way] · [Runtime] · [~480 lines / 2 files] · [Seams checked: Yes]`
  - `frontend/components/miniature-paint-mixer-tab.tsx` (solveur de ratios simples sur « Mes peintures » + comparateur Kubelka-Munk vs RGB naïf + bac à sable à gouttes + aperçu couvrance 1/2/3 couches sur sous-couche Noire/Grise/Blanche)
  - `frontend/components/miniature-paint-hueshift-tab.tsx` (sélecteur d'ambiance lumineuse + sliders température/intensité, rampe 5 paliers vs Noir/Blanc pur, recettes Kubelka-Munk par palier, bouton « Voir en 3D »).

- [x] **T3 — Intégration clAIr, Registres, Slash Commands, Vérification & Merge Specs**
  `[One-Way] · [Runtime] · [~220 lines / 8 files (+ tests)] · [Seams checked: Yes]`
  - Registres : `backend/app/user_modules.py`, `frontend/lib/user-modules.ts`, `frontend/lib/studio-standalone-registry.ts`, `frontend/lib/chat-studio-dispatcher.ts` (`/peinture`, `/figurine`).
  - Montage UI : `frontend/components/tools-modal.tsx`, `frontend/components/studio-standalone-shell.tsx`, `frontend/components/chat-app.tsx`.
  - Tests & qualité : mise à jour `frontend/tests/user-modules.test.mjs`, `frontend/tests/cross-tab-bridge.test.mjs`, nouveau `frontend/tests/miniature-paint-studio.test.mjs`, exécution complète `npm run typecheck`, `npm run lint`, `npm test`, `pytest tests/test_user_modules*` (ou équivalent).
  - Documentation : fusion des deltas dans `specs/08-creative-studios-media.md`, `GLOSSARY.md` et `HANDOFF.md`.

---

## 5. Journal de Preuves

- **T1a** : `frontend/lib/miniature-paint-catalog.ts`, `miniature-paint-color.ts`, `miniature-paint-mixer.ts`, `frontend/tests/miniature-paint-color.test.mjs` — `node --test tests/miniature-paint-color.test.mjs` (`6/6 pass`), `tsc --noEmit` & `eslint --max-warnings 0` verts.
- **T1b** : `frontend/lib/miniature-paint-3d.ts`, `frontend/tests/miniature-paint-3d.test.mjs` — `node --test tests/miniature-paint-3d.test.mjs` (`2/2 pass`), `eslint --max-warnings 0` vert.
- **T2a–T2c** : `frontend/components/miniature-paint-modal.tsx`, `miniature-paint-modal.module.css`, `miniature-paint-wheel-tab.tsx`, `miniature-paint-volumes-tab.tsx`, `miniature-paint-effects-tab.tsx`, `miniature-paint-gradients-tab.tsx`, `miniature-paint-mixer-tab.tsx`, `miniature-paint-hueshift-tab.tsx` — `tsc --noEmit` & `eslint --max-warnings 0` verts.
- **T3** : câblage `backend/app/user_modules.py`, `frontend/lib/user-modules.ts`, `studio-standalone-registry.ts`, `chat-studio-dispatcher.ts`, `tools-modal.tsx`, `studio-standalone-shell.tsx`, `spatial-command-palette.tsx`, `chat-app.tsx` + `miniature-paint-studio.test.mjs` — `npm run typecheck` (`0 erreur`), `npm test` (`306/306 pass`), `pytest tests/ -k "user_module or disabled_module"` (`6 passed`).

---

## 6. Prochaine Tranche

Aucune — livraison complète et fusionnée dans `specs/08-creative-studios-media.md` et `HANDOFF.md`.
