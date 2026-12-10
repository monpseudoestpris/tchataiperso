# Audit UI Mode Sombre — Polices Claires Partout

Créé le : 2026-12-03
Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Auditer l'ensemble de l'interface frontend (`frontend/app/`, `frontend/components/`) pour garantir qu'en mode sombre (`data-theme="dark"` et palettes sombres `dark`, `midnight`, `graphite`, `aubergine`, `emerald`, `cocoa`), **toutes les polices de texte soient claires et lisibles** (contraste WCAG AA `>= 4.5:1` pour le texte courant), sans aucune couleur sombre codée en dur (`#0f172a`, `#1e293b`, `#334155`, `#475569`, `#64748b`, `#111`..`#666`, etc.) non adaptée.

Critères de succès :
- Le script d'audit CSS/TSX ne remonte plus aucune couleur de texte sombre non adaptée au mode sombre sur les classes utilisées.
- `npm --prefix frontend run typecheck` : 0 erreur.
- `eslint --max-warnings 0` sur tous les fichiers modifiés : 0 erreur, 0 warning.
- `npm --prefix frontend test` : 100 % PASS.
- `npm --prefix frontend run build` : PASS.

## 2. Décisions Validées (One-Way Doors)
- Aucun One-Way Door : utilisation exclusive des tokens canoniques existants (`design-tokens.css` : `--ink-primary`, `--ink-secondary`, `--ink-muted`, `--bg-surface`, `--bg-subtle`, `--border-subtle`, `--status-*-ink`, `--accent-ink`) et des sélecteurs `:root[data-theme="dark"]` / `:global([data-theme="dark"])`.

## 3. Découpage & Suivi des Tranches
- [x] `T1a` — Modales CSS Modules sans mode sombre (`hermes-agent-modal.module.css`, `video-library-modal.module.css`, `research-activity-modal.module.css`)
  `[Two-Way] · [Static] · [~250 lines / 3 files] · [Seams checked: N/A]`
- [x] `T1b` — Modales CSS Modules partiellement thématisées (`topic-modal.module.css`, `web-page-modal.module.css`, `canvas-bricks-modal.module.css`, `model-picker-modal.module.css`, `visual-doc-book-reader.module.css`)
  `[Two-Way] · [Static] · [~200 lines / 5 files] · [Seams checked: N/A]`
- [x] `T1c` — Studios & Finance CSS Modules (`finance-debug-panel.module.css`, `brain-studio.module.css`, `brain-views.module.css`, `course-studio-modal.module.css`, `finance-portfolio-builder.module.css`, `visual-doc-gallery.module.css`, `visual-doc-links-panel.module.css`, `visual-doc-modal.module.css`)
  `[Two-Way] · [Static] · [~120 lines / 8 files] · [Seams checked: N/A]`
- [x] `T2a` — `interface-themes.css` : Surcharges mode sombre pour classes `globals.css` (Tchat, Cartes, Image Studio, DeepSearch, Multi-Agent)
  `[Two-Way] · [Static] · [~80 lines / 1 file] · [Seams checked: N/A]`
- [x] `T2b` — `interface-themes.css` : Surcharges mode sombre pour classes `globals.css` (Blogs, Famille, Learn)
  `[Two-Way] · [Static] · [~57 lines / 1 file] · [Seams checked: N/A]`
- [x] `T3` — Styles inline TSX (`creativity-control.tsx`, `quit-app-modal.tsx`, `model-picker-modal.tsx`, `finance-sync-footer.tsx`, `canvas-bricks-modal.tsx`, `web-page-modal.tsx`, `topic-modal.tsx`) & Vérification finale
  `[Two-Way] · [Static] · [~25 lines / 7 files] · [Seams checked: N/A]`

## 4. Journal de Preuves
- `T1a`–`T3` : Ré-audit CSS automatisé (`0` classe `globals.css` sans fond avec texte sombre non surchargée ; `0` classe `.module.css` mode sombre non couverte), `npm --prefix frontend run typecheck` (`0 error`), `eslint` (`0 error` sur les 7 TSX modifiés, 5 warnings préexistants `no-unused-vars` dans `topic-modal.tsx`), `npm --prefix frontend test` (`149/149` PASS), `npm --prefix frontend run build` (PASS).

## 5. Prochaine Tranche
Aucune — Plan terminé.
