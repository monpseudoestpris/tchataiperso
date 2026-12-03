# Plan — Colonnes Réordonnables, Tri & Bouton d'Aide `?` sur tous les Tableaux Finance

- **Créé le** : 2026-12-03
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
1. Expliquer clairement à l'utilisateur la formule exacte du **Score de Sûreté (`/100`)** des dividendes (`compute_dividend_safety_score` dans `finance_dividend_intel.py`).
2. Vérifier et uniformiser les tableaux interactifs du **mode Finance** afin que :
   - L'utilisateur puisse **réordonner les colonnes** (glisser-déposer horizontal des en-têtes `<th>` + raccourci clavier `Alt+←`/`Alt+→` + bouton de réinitialisation) **et trier les lignes** au clic sur chaque colonne (notamment sur **Portefeuille → Dividendes** où rien n'était triable ni réordonnable),
   - **Chaque colonne affiche un bouton `?`** (`FinanceIndicatorHelpButton`) expliquant clairement ce qu'elle représente, sa formule éventuelle et comment l'interpréter.

## 2. Décisions Validées (One-Way Doors)
- **Aucune One-Way Door** : évolution 100 % frontend (composant Sprout réutilisable + enrichissement du glossaire `finance-glossary.ts`), persistance locale tolérante (`try/catch` sur `localStorage` compatible CSP `sandbox`), zéro changement de schéma BDD.

## 3. Découpage & Suivi des Tranches

- [x] **T1 — Glossaire Complet (`finance-glossary.ts`), En-tête Réutilisable (`finance-reorderable-th.tsx`) & Tableaux `Portefeuille` + `Dividendes`**
  `[Two-Way] · [Runtime] · [~440 lines / 5 files] · [Seams checked: Yes]`
- [x] **T2 — Extension aux Tableaux `Conseiller`, `Générateur`, `Optimisation`, `Screener`, `Indices` & `Watchlist` + Tests & Déploiement Docker**
  `[Two-Way] · [Runtime] · [~420 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs ... --max-warnings 0` (10 fichiers) → **`0 error, 0 warning`**.
- `npm --prefix frontend run typecheck` → **`0 error`**.
- `npm --prefix frontend test` → **`137 passed, 0 failed`**.

## 5. Prochaine Tranche
Aucune — plan terminé.
