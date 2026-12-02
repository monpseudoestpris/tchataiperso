# Plan — Refonte Visuelle « Éditorial Prismatique » (`cLAIr` & Deuxième Cerveau)

- **Créé le** : 2026-12-02
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Rendre l'application **cLAIr** et son **Deuxième Cerveau** ultra classes, modernes et colorés tout en respectant `modern-ui` (tokens clair/sombre, WCAG AA, zéro `transition: all`, `prefers-reduced-motion`).

## 2. Décisions Validées
- Direction artistique **Éditorial Prismatique** (règle 70 / 25 / 5) : 6 accents chromatiques harmonisés clair/sombre, signature colorée par famille de studio et par mode cognitif du Deuxième Cerveau, feuille dédiée `editorial-prism.css` importée dans `layout.tsx` (zéro accrétion dans `globals.css`).

## 3. Découpage & Suivi des Tranches
- [x] **V1 — Tokens Prismatiques & Ruban Global (`design-tokens.css`, `studio-standalone-shell.tsx`, `studio-standalone-shell.module.css`)**
  `[Two-Way] · [Static] · [~90 lines / 3 files] · [Seams checked: Yes]`
- [x] **V2 — Deuxième Cerveau « Atelier Coloré Haut de Gamme » (`brain-studio.module.css`, `brain-sidebar.tsx`, `brain-knowledge-view.tsx`)**
  `[Two-Way] · [Static] · [~140 lines / 3 files] · [Seams checked: Yes]`
- [x] **V3 — Écran Tchat Principal (`editorial-prism.css`, `app/layout.tsx`)**
  `[Two-Way] · [Static] · [~120 lines / 2 files] · [Seams checked: Yes]`
- [x] **V4 — Vérification complète (`npm test`, `typecheck`, `eslint`, `next build`)**
  `[Two-Way] · [Static] · [0 lines / 0 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- Vérifié le 2026-12-02 : `npm --prefix frontend test` (`114 passed, 0 failed`), `typecheck` (`0 error`), `eslint --max-warnings 0` (`0 error, 0 warning`), `next build` (`PASS`).

## 5. Prochaine Tranche
Aucune — plan terminé.
