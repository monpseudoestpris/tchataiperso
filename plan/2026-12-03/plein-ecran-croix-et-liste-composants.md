# Plan : Plein écran universel, croix de fermeture et normalisation de la liste des composants

- **Créé le** : 2026-12-03
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
- **Demande** : D'une manière générale, tous les composants/studios doivent pouvoir être mis en plein écran (et réduits en fenêtre), la liste des composants dans la Boîte à outils (onglets par onglets) doit être normalisée avec la flèche au niveau du bouton, et tous les composants doivent avoir une croix (`X`) fonctionnelle pour quitter.
- **Critères de succès vérifiables** :
  1. Un mécanisme canonique (`studio-modal-controls.tsx` + `[data-studio-*-fullscreen="true"]` dans `globals.css`) fournit la bascule Plein écran / Fenêtre et l'enveloppe modale (`StudioOverlayModal`) sans duplication CSS.
  2. `ToolsModal` (onglets thématiques + Composants épinglés) affiche des cartes strictement normalisées : pied de carte uniforme avec bouton d'action + flèche `ArrowRight` alignée au niveau du bouton et bouton `Onglet` côte à côte sans chevauchement (`position: absolute` supprimé), + bascule Plein écran sur `ToolsModal`.
  3. Tous les studios — y compris `Deuxième Cerveau`, `Studio Code`, `Studio Langues`, `Finance`, `Cours`, `Docs Illustrés`, `Présentations`, `Image`, `Sons`, `Blogs`, `DeepSearch`, `Vidéos`, `Hermes`, `Conseil IA`, `Mes Composants`, `cLAIr Pages`, `Canvas Code` — disposent d'une bascule Plein écran ET d'une croix `X` fonctionnelle pour quitter (en modale dans le Tchat comme en onglet autonome `/studio/[tool]`).
  4. `npm --prefix frontend run typecheck`, `eslint --max-warnings 0`, `npm --prefix frontend test` (avec test dédié de non-régression) et `npm --prefix frontend run build` passent à 100 %.

## 2. Décisions Validées (One-Way Doors)
- Aucun One-Way Door (modifications UI/CSS purement réversibles, zéro changement de schéma DB ou d'API publique).
- Utilisation d'attributs `data-studio-backdrop-fullscreen="true"` / `data-studio-modal-fullscreen="true"` afin de préserver intégralement les sélecteurs `className` vérifiés par les tests existants.

## 3. Découpage & Suivi des Tranches
- [x] **T1** — Primitives canoniques (`studio-modal-controls.tsx`, `.module.css`, `editorial-modals.css`) + `StudioStandaloneShell` (`studio-standalone-shell.tsx`, `.module.css` : plein écran du ruban + vraie croix `X` Quitter câblée sur tous les studios via `useRouter().push("/")`).
  `[Two-Way] · [Runtime] · [~220 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2** — Normalisation de la liste des composants onglets par onglets (`tools-modal.tsx`, `tools-modal.module.css`) + ouverture en modale de `BrainStudio`, `CodeStudio`, `LanguageStudio` dans `chat-app.tsx` avec plein écran + croix `X`.
  `[Two-Way] · [Runtime] · [~280 lines / 3 files] · [Seams checked: Yes]`
- [x] **T3a** — Plein écran + croix `X` sur les Studios lot 1 (`finance-modal.tsx`, `course-studio-modal.tsx`, `visual-doc-modal.tsx`, `presentation-studio-modal.tsx`, `video-library-modal.tsx`, `hermes-agent-modal.tsx`).
  `[Two-Way] · [Runtime] · [~140 lines / 6 files] · [Seams checked: Yes]`
- [x] **T3b** — Plein écran + croix `X` sur les Studios lot 2 (`image-studio-modal.tsx`, `sound-studio-modal.tsx`, `blog-modal.tsx`, `deep-search-modal.tsx`, `multi-agent-modal.tsx`) + test dédié `studio-controls-and-tools-list.test.mjs` + vérification globale.
  `[Two-Way] · [Runtime] · [~180 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- `npm --prefix frontend run typecheck` : **PASS** (`0 error`).
- `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs ... --max-warnings 0` : **PASS** (`0 error, 0 warning`).
- `npm --prefix frontend test` : **PASS** (`142 passed, 0 failed`, dont `4/4` dans `studio-controls-and-tools-list.test.mjs`).
- `npm --prefix frontend run build` : **PASS** (compilation Turbopack OK).

## 5. Prochaine Tranche
Terminé.
