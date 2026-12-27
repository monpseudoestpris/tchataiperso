# Plan — Atelier Peinture : Aides & Théorie HTML sur chaque sous-onglet

- **Créé le** : 2026-12-27
- **Statut** : TERMINÉ
- **Domaine** : `specs/08-creative-studios-media.md` (Atelier Peinture Figurines `miniature-paint`)

## 1. Demande & Objectif Vérifiable

Ajouter une **aide pédagogique complète sous forme de guides HTML autonomes** accessible sur **chacun des 7 sous-onglets** de l'**Atelier Peinture Figurines** afin d'expliquer clairement :
1. **À quoi sert le sous-onglet** (usage concret à l'établi et mode d'emploi rapide).
2. **La théorie chromatique / picturale** derrière l'outil (schémas SVG inline, exemples concrets, règles d'or et pièges à éviter).

Critères de succès mesurables :
- **7 fichiers HTML autonomes 100 % hors-ligne** dans `frontend/public/guides/peinture-*.html` (zéro dépendance CDN / Google Fonts, thème Clair/Sombre synchronisé via `data-theme`, schémas SVG pédagogiques inline).
- **Accès 1-clic depuis chaque sous-onglet** via un bouton contextuel dédié (`Aide & Théorie (HTML)`) qui ouvre directement le guide HTML correspondant à l'onglet actif dans une modale `<iframe>` intégrée (avec bascule libre entre les 7 guides et bouton *« Ouvrir dans un onglet »*).
- Fermeture par `Échap` isolée (ferme la modale d'aide sans fermer l'Atelier Peinture en arrière-plan).

## 2. Décisions Validées (One-Way Doors)

Aucune décision irréversible (Two-Way Door pur frontend + fichiers statiques `public/guides/`).
Modèle aligné sur le mécanisme canonique existant (`frontend/public/guides/*.html` + `iframe` comme dans `FinanceHelpModal`).

## 3. Deltas de Spécification (`specs/08-creative-studios-media.md`)

### ADDED
- **7 guides HTML pédagogiques autonomes (`frontend/public/guides/peinture-*.html`)** — 100 % hors-ligne, sans CDN externe, avec thème `data-theme="light" | "dark"`, sommaire latéral, sections *À quoi ça sert*, *La théorie*, *Mode d'emploi pas à pas*, *Pièges à éviter* et schémas SVG inline :
  1. `peinture-roue-harmonies.html` (`wheel`) : roue artistique RYB vs RVB, 6 harmonies, règle 60/30/10.
  2. `peinture-volumes-3d.html` (`volumes`) : éclairage zénithal, lecture des valeurs N&B, bandes de luminosité, géométries de base.
  3. `peinture-nmm-metaux.html` (`effects`) : théorie spéculaire du NMM (ciel/horizon/sol), dilutions Lavis vs Glacis vs Arêtes.
  4. `peinture-degrades.html` (`gradients`) : zones boueuses sur complémentaires, couleur pivot chaude/froide, transitions & glacis.
  5. `peinture-teintes-melanges.html` (`shades`) : Teinte/Valeur/Saturation, pièges du Blanc/Noir pur, synthèse des 12 familles.
  6. `peinture-melanges-couvrance.html` (`mixer`) : mélange soustractif Kubelka-Munk (K/S) vs RVB, force colorante, opacité et sous-couches N/G/B.
  7. `peinture-decalage-teinte.html` (`hueshift`) : théorie du Hue Shifting (lumière chaude / ombre froide et inverse), comparaison vs Noir/Blanc pur.
- **Registre & Modale d'aide contextuelle** :
  - `frontend/lib/miniature-paint-guides.ts` expose `MINIATURE_PAINT_GUIDES` mappant chaque `MiniaturePaintTabId` (les 7 onglets) à son titre, résumé court et URL `/guides/peinture-*.html`.
  - `frontend/components/miniature-paint-help-modal.tsx` affiche le guide HTML dans un `<iframe>` avec synchronisation `data-theme` (Clair/Sombre), navigation entre les 7 guides, lien *« Ouvrir dans un onglet »* (`target="_blank" rel="noopener noreferrer"`), et capture `Escape` sans fermer `MiniaturePaintModal`.
  - `MiniaturePaintModal` affiche un bandeau/bouton contextuel **`Aide & Théorie`** pour le sous-onglet actif permettant d'ouvrir directement son guide HTML.

### MODIFIED
- **Atelier Peinture Figurines (`specs/08-creative-studios-media.md`)** : chaque sous-onglet embarque son aide théorique et pratique dédiée au format HTML hors-ligne.

### REMOVED
- Aucune fonctionnalité retirée.

### Critères d'Acceptation Vérifiables
- [x] Les 7 fichiers `frontend/public/guides/peinture-*.html` existent, sont du HTML5 valide (`<!doctype html>`, `lang="fr"`, `data-theme`), contiennent chacun les sections *À quoi ça sert* + *Théorie* + au moins un `<svg>`, et ne contiennent aucune URL externe (`http://` / `https://` / Google Fonts).
- [x] `MINIATURE_PAINT_GUIDES` couvre exhaustivement les 7 `MiniaturePaintTabId` (`wheel`, `volumes`, `effects`, `gradients`, `shades`, `mixer`, `hueshift`) et chaque `src` pointe vers un fichier HTML existant dans `frontend/public/guides/`.
- [x] `MiniaturePaintModal` propose un bouton d'aide contextuel par sous-onglet ouvrant `MiniaturePaintHelpModal` sur le guide de l'onglet actif, et désactive `useModalEscape` du parent pendant que l'aide est ouverte.
- [x] `npm run typecheck`, `eslint --max-warnings 0` et `node --test tests/miniature-paint-*.test.mjs` passent à 0 erreur / 0 warning.

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Rédaction des 4 premiers guides HTML (`wheel`, `volumes`, `effects`, `gradients`)**
  `[Two-Way] · [Static] · [~4 files] · [Seams checked: Yes]`
  - Créer `peinture-roue-harmonies.html`, `peinture-volumes-3d.html`, `peinture-nmm-metaux.html`, `peinture-degrades.html`.
- [x] **T2 — Rédaction des 3 derniers guides HTML (`shades`, `mixer`, `hueshift`)**
  `[Two-Way] · [Static] · [~3 files] · [Seams checked: Yes]`
  - Créer `peinture-teintes-melanges.html`, `peinture-melanges-couvrance.html`, `peinture-decalage-teinte.html`.
- [x] **T3 — Registre, Modale `MiniaturePaintHelpModal`, câblage par sous-onglet, tests & fusion specs**
  `[Two-Way] · [Runtime] · [~280 lines / 5 files] · [Seams checked: Yes]`
  - Créer `frontend/lib/miniature-paint-guides.ts` et `frontend/components/miniature-paint-help-modal.tsx`.
  - Câbler le bouton contextuel *« Aide & Théorie »* dans `frontend/components/miniature-paint-modal.tsx` + styles dans `miniature-paint-modal.module.css`.
  - Ajouter les tests dans `frontend/tests/miniature-paint-studio.test.mjs` (existence des 7 HTML, zéro CDN externe, présence SVG + sections, câblage modal).
  - Exécuter `npm run typecheck`, `eslint --max-warnings 0`, `node --test tests/miniature-paint-*.test.mjs` et fusionner dans `specs/08-creative-studios-media.md` + `HANDOFF.md`.

## 5. Journal de Preuves

- **T1–T3** :
  - Guides HTML créés : `frontend/public/guides/peinture-roue-harmonies.html`, `peinture-volumes-3d.html`, `peinture-nmm-metaux.html`, `peinture-degrades.html`, `peinture-teintes-melanges.html`, `peinture-melanges-couvrance.html`, `peinture-decalage-teinte.html`.
  - Code créé/modifié : `frontend/lib/miniature-paint-guides.ts`, `frontend/components/miniature-paint-help-modal.tsx`, `frontend/components/miniature-paint-modal.tsx`, `frontend/components/miniature-paint-modal.module.css`, `frontend/tests/miniature-paint-studio.test.mjs`, `specs/08-creative-studios-media.md`.
  - Commandes vérifiées :
    - `cd frontend && npm run typecheck` → `0 erreur`
    - `cd frontend && npx eslint --max-warnings 0 lib/miniature-paint-guides.ts components/miniature-paint-help-modal.tsx components/miniature-paint-modal.tsx` → `0 erreur, 0 warning`
    - `cd frontend && node --test tests/miniature-paint-*.test.mjs` → `17/17 pass`

## 6. Prochaine Tranche

Aucune — plan terminé et fusionné dans `specs/08-creative-studios-media.md`.
