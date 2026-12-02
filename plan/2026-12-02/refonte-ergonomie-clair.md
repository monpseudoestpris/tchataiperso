# Plan — Refonte Ergonomique cLAIr & Deuxième Cerveau (`/studio/notes`)

- **Créé le** : 2026-12-02
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Exécuter les 3 lots de l'audit ergonomique (`audit_ergonomie_clair.md`) :
1. **Lot 1 (Critique)** : zéro perte de saisie sur clic backdrop (`BrainCaptureModal`, `BrainNoteAudioModal`), remplacement des `window.prompt` / `window.confirm` natifs du Deuxième Cerveau par un composant `BrainInlineDialog` thémé, et responsive mobile/tablette (`<= 900px`) pour `.calmSidebar` et `.connectionsDrawer`.
2. **Lot 2 (Allègement Deuxième Cerveau)** : bascule `Dossiers | Thèmes` dans `BrainSidebar` (fini les notes dupliquées 4 fois), plancher de contraste WCAG `>= 0.78` sur l'entropie visuelle, bouton direct `+ Connaissances` dans la barre de note, cibles motrices agrandies (`>= 30–32px`), et toasts flottants sans saut de mise en page (zéro CLS).
3. **Lot 3 (Application globale)** : regroupement des 15+ studios en 4 catégories `<optgroup>` dans `StudioStandaloneShell` et barre d'en-tête affinée.

## 2. Décisions Validées
- Conservation stricte de `brain-studio.tsx < 1450` lignes via le composant Sprout `brain-inline-dialog.tsx`.
- Zéro régression sur les contrats existants (`ADR-0006`, `modern-ui`, `prefers-reduced-motion`, zéro `transition: all`).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Lot 1 : Sécurité saisie, `BrainInlineDialog` & Mobile (`brain-inline-dialog.tsx`, `brain-capture-modal.tsx`, `brain-note-audio-modal.tsx`, `brain-studio.tsx`, `brain-editor.tsx`, `brain-canvas-view.tsx`, `brain-studio.module.css`)**
  `[Two-Way] · [Runtime] · [~280 lines / 7 files] · [Seams checked: Yes]`
- [x] **T2 — Lot 2 : Sidebar `Dossiers | Thèmes`, `+ Connaissances`, Cibles motrices & Toasts flottants (`brain-sidebar.tsx`, `brain-zoom-reader.tsx`, `brain-note-overlays.tsx`, `brain-studio.tsx`, `brain-studio.module.css`)**
  `[Two-Way] · [Runtime] · [~190 lines / 5 files] · [Seams checked: Yes]`
- [x] **T3 — Lot 3 : Sélecteur global 4 catégories (`studio-standalone-shell.tsx`)**
  `[Two-Way] · [Runtime] · [~25 lines / 1 file] · [Seams checked: Yes]`
- [x] **T4 — Tests & Vérification complète (`brain-studio.test.mjs`, `typecheck`, `eslint`, `next build`)**
  `[Two-Way] · [Runtime] · [~20 lines / 1 file] · [Seams checked: Yes]`

## 4. Journal de Preuves
- Vérifié le 2026-12-02 :
  - `npm --prefix frontend test` → **114 passed, 0 failed** (incluant `Ergonomic invariants: zero native prompt/confirm, mobile drawers, Dossiers|Thèmes switch and studio optgroups` + `brain-studio.tsx < 1450` lignes).
  - `npm --prefix frontend run typecheck` → **0 error**.
  - `eslint --max-warnings 0` sur les 10 fichiers modifiés/créés → **0 error, 0 warning**.
  - `npm --prefix frontend run build` → **PASS**.

## 5. Prochaine Tranche
Aucune — plan terminé.
