# Plan — Score de Sûreté V2, Portefeuille Unifié (2 Sous-Onglets) & Stratège IA « Google Neon »

- **Créé le** : 2026-12-03
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
1. **Corriger les 5 failles du Score de Sûreté (`Sûreté V2`, `METRICS_SCHEMA_VERSION = 6`)** : gardes strictes sur dénominateurs négatifs (`FCF ≤ 0`, `EBITDA ≤ 0`, `RN ≤ 0`), seuil `Σ w_i ≥ 60` + présence obligatoire d'un pilier Payout et d'un pilier Solvabilité, 4 régimes sectoriels (*Standard*, *Utilities & Télécoms*, *REITs/Foncières LTV + CFO/FFO + ICR*, *Banques/Assurances Capitaux propres/Actifs + ROE 5A* sans Piotroski), interpolation linéaire continue + Payout FCF lissé 3 ans, et malus progressif dès `7 %` + plafond dur `< 70` au-delà de `9,5 %`.
2. **Supprimer les redondances `Dividendes` / `Portefeuille`** : retirer l'onglet principal `Dividendes` et condenser `Portefeuille` en **2 sous-onglets ergonomiques** :
   - **`1. Mon Portefeuille`** (suivi unifié + tableau unique à 3 lentilles 1-clic : *Synthèse* · *Dividendes & Sûreté* · *Valorisation & MOAT*),
   - **`2. Architecte & Croissance IA`** (Wizard & Tchat interactif **Google Gemini 4 Neon** connecté aux outils Screener/VI/Buy Levels/Portefeuille/HRP + Atelier *Agrandir mon portefeuille* / *Créer de zéro* intégrant 100 % des filtres Dividendes, MOAT, Value, `% Domaines`, `% Zones` et le tiroir *Optimisation 6 méthodes*).

## 2. Décisions Validées (One-Way Doors)
- Plan approuvé par l'utilisateur (`audit_et_refonte_portefeuille_plan.md`) : retrait de l'onglet principal `Dividendes` au profit des 2 sous-onglets de `Portefeuille` et modèle par défaut `google/gemini-4-neon` pour le Wizard Stratège.

## 3. Découpage & Suivi des Tranches

- [x] **T0 — Refonte Mathématique & Sectorielle `Sûreté V2` (`METRICS_SCHEMA_VERSION = 6`)**
  `[Two-Way] · [Runtime] · [~260 lines / 4 files] · [Seams checked: Yes]`
- [x] **T1 — Moteur Backend Unifié d'Agrandissement Patrimonial & Critères Dividendes Complets**
  `[Two-Way] · [Runtime] · [~320 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — Backend « Grand Stratège Neon » (`google/gemini-4-neon` + Boucle ReAct Screener, VI, Buy Levels & Portefeuille)**
  `[Two-Way] · [Runtime] · [~380 lines / 3 files] · [Seams checked: Yes]`
- [x] **T3 — Sous-Onglet 1 `Mon Portefeuille` (3 Lentilles Unifiées) & Retrait de l'Onglet Principal `Dividendes`**
  `[One-Way UI] · [Runtime] · [~340 lines / 5 files] · [Seams checked: Yes]`
- [x] **T4 — Sous-Onglet 2 `Architecte & Croissance IA` (Wizard Tchat Neon + Atelier Unifié + 6 Méthodes) & Déploiement Docker**
  `[Two-Way] · [Runtime] · [~450 lines / 5 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- `pytest` Finance complet : **`228 passed, 0 failed`** (`test_finance_dividend_intel.py`, `test_finance_portfolio_builder.py`, `test_finance_portfolio_strategist.py`).
- `tsc --noEmit` : **PASS (`0 error`)**.
- `eslint --max-warnings 0` sur l'ensemble des fichiers modifiés : **PASS (`0 error, 0 warning`)**.

## 5. Prochaine Tranche
Plan terminé.
