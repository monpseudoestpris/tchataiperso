# Plan — Atelier Peinture : Onglet « Astuces de Pro » (Exhaustif)

- **Créé le** : 2026-12-27
- **Statut** : TERMINÉ
- **Domaine** : `specs/08-creative-studios-media.md` (Atelier Peinture Figurines `miniature-paint`)

## 1. Demande & Objectif Vérifiable

Ajouter dans l'**Atelier Peinture Figurines** un **8ᵉ onglet dédié « Astuces de Pro »** (`tips`) regroupant de manière exhaustive les astuces incontournables, techniques malignes et secrets d'atelier des peintres de figurines (préparation, dilution/pinceaux, couleurs difficiles comme le jaune sur rose / blanc / noir, ombres/lavis/blacklining, dégradés/glacis/tranche du pinceau, visages & yeux, métaux/OSL/battle damage/gemmes, soclage/vernis, sauvetage & productivité), avec recherche instantanée, filtres par catégorie et par niveau, système de favoris persistés localement, et son guide HTML associé.

Critères de succès mesurables :
- 100 % hors-ligne, zéro appel réseau, zéro migration DB (`safe-storage.ts` pour les astuces épinglées/favorites).
- Base exhaustive structurée (`frontend/lib/miniature-paint-tips.ts`) : **9 catégories** couvrant **45+ astuces concrètes**, chacune avec : titre accrocheur, niveau (`essentiel | malin | avance`), résumé actionnable (« Le truc »), explication (« Pourquoi ça marche »), et mise en pratique / piège à éviter (« À l'établi »).
- Interface filtrable et ultra lisible (`frontend/components/miniature-paint-tips-tab.tsx`) : barre de recherche plein texte, onglets de catégories, filtre par niveau + filtre « Mes favoris », bouton épingler en favori sur chaque carte, et lien vers les onglets pratiques associés (ex. ouvrir `Teintes & Mélanges`, `NMM · Métaux` ou `Volumes 3D` quand pertinent).
- Guide HTML autonome 100 % hors-ligne associé (`frontend/public/guides/peinture-astuces-pro.html`, conforme WCAG AA / `impeccable detect` 0 problème) inscrit dans `MINIATURE_PAINT_GUIDES`.

## 2. Décisions Validées (One-Way Doors)

Aucune décision irréversible (Two-Way Door pur frontend + guide HTML statique).

## 3. Deltas de Spécification (`specs/08-creative-studios-media.md`)

### ADDED
- **8ᵉ onglet « Astuces de Pro » (`MiniaturePaintTabId = "tips"`)** :
  - Accessible dans la barre d'onglets de `MiniaturePaintModal` et via `/studio/miniature-paint?tab=tips` (`studio-standalone-shell.tsx`).
  - Base pure hors-ligne `frontend/lib/miniature-paint-tips.ts` exportant :
    - `TIP_CATEGORIES` (9 catégories : `prep`, `brush`, `colors`, `shading`, `blending`, `faces`, `fx`, `basing`, `workflow`),
    - `PRO_PAINT_TIPS` (≥ 45 astuces structurées avec `id` unique, `category`, `level`, `title`, `trick`, `why`, `benchTip`, `tags`, `relatedTab?`),
    - `filterProPaintTips(tips, { category, level, query, onlyFavorites, favoriteIds })` (recherche insensible à la casse et aux accents).
  - Composant `frontend/components/miniature-paint-tips-tab.tsx` avec recherche instantanée, filtres catégorie/niveau/favoris, épinglage persistant (`safe-storage.ts`, clé `clair_miniature_favorite_tips_v1`), et passerelle 1-clic vers l'onglet lié (`relatedTab`) quand l'astuce renvoie vers un outil de l'atelier.
- **8ᵉ guide HTML autonome** : `frontend/public/guides/peinture-astuces-pro.html` (100 % hors-ligne, zéro URL externe, SVG inline, thème Clair/Sombre, WCAG AA) référencé dans `MINIATURE_PAINT_GUIDES.tips`.

### MODIFIED
- **Atelier Peinture Figurines (`specs/08-creative-studios-media.md`)** : passe de 7 à **8 onglets** natifs et de 7 à **8 guides HTML** d'aide contextuelle.

### REMOVED
- Aucune fonctionnalité retirée.

### Critères d'Acceptation Vérifiables
- [x] `PRO_PAINT_TIPS` contient au moins 45 astuces uniques couvrant les 9 catégories (aucun `id` dupliqué, tous les champs non vides, incluant les astuces clés : jaune sur rose, zénithal, 2 couches fines, yeux en premier, battle damage 2 traits, vernis mat + brillant ciblé, alcool IPA vs acétone).
- [x] `filterProPaintTips` filtre correctement par catégorie, par niveau, par favoris et par recherche plein texte insensible aux accents (ex. `"zenithal"` trouve `"Zénithal"`).
- [x] `MiniaturePaintModal` monte les 8 onglets dont `MiniaturePaintTipsTab`, `studio-standalone-shell.tsx` accepte `initialTab === "tips"`, et `MINIATURE_PAINT_GUIDES` couvre les 8 guides HTML tous présents et 100 % hors-ligne.
- [x] `impeccable detect frontend/public/guides/peinture-astuces-pro.html` retourne 0 problème, `npm run typecheck`, `eslint --max-warnings 0` et `node --test tests/miniature-paint-*.test.mjs` passent à 0 erreur / 0 warning.

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Base exhaustive `miniature-paint-tips.ts` + Tests unitaires**
  `[Two-Way] · [Static] · [~450 lines / 2 files] · [Seams checked: Yes]`
  - Créer `frontend/lib/miniature-paint-tips.ts` (9 catégories, 48 astuces de pro, `filterProPaintTips`).
  - Créer `frontend/tests/miniature-paint-tips.test.mjs`.
- [x] **T2 — Onglet UI `MiniaturePaintTipsTab`, guide HTML `peinture-astuces-pro.html`, câblage 8ᵉ onglet & vérifications**
  `[Two-Way] · [Runtime] · [~380 lines / 6 files] · [Seams checked: Yes]`
  - Créer `frontend/components/miniature-paint-tips-tab.tsx` et `frontend/public/guides/peinture-astuces-pro.html`.
  - Câbler `"tips"` dans `miniature-paint-modal.tsx`, `miniature-paint-guides.ts`, `studio-standalone-shell.tsx`, `miniature-paint-modal.module.css` et `miniature-paint-studio.test.mjs`.
  - Exécuter `impeccable detect`, `typecheck`, `eslint --max-warnings 0`, `node --test tests/miniature-paint-*.test.mjs` et fusionner dans `specs/08-creative-studios-media.md` + `HANDOFF.md`.

## 5. Journal de Preuves

- **T1 & T2** :
  - Fichiers créés : `frontend/lib/miniature-paint-tips.ts`, `frontend/components/miniature-paint-tips-tab.tsx`, `frontend/public/guides/peinture-astuces-pro.html`, `frontend/tests/miniature-paint-tips.test.mjs`.
  - Fichiers modifiés : `frontend/components/miniature-paint-modal.tsx`, `frontend/lib/miniature-paint-guides.ts`, `frontend/components/studio-standalone-shell.tsx`, `frontend/components/miniature-paint-modal.module.css`, `frontend/tests/miniature-paint-studio.test.mjs`, `specs/08-creative-studios-media.md`.
  - Commandes vérifiées :
    - `impeccable detect frontend/public/guides/peinture-astuces-pro.html` → `0 problème`
    - `cd frontend && npm run typecheck` → `0 erreur`
    - `cd frontend && npx eslint --max-warnings 0 lib/miniature-paint-tips.ts lib/miniature-paint-guides.ts components/miniature-paint-tips-tab.tsx components/miniature-paint-modal.tsx components/studio-standalone-shell.tsx` → `0 erreur, 0 warning`
    - `cd frontend && node --test tests/miniature-paint-*.test.mjs` → `19/19 pass`

## 6. Prochaine Tranche

Aucune — plan terminé et fusionné dans `specs/08-creative-studios-media.md`.
