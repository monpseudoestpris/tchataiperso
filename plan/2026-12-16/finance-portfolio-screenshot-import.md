# Plan — Import de Portefeuille par Captures d'Écran (Analyse Auto Vision IA)

Date : 2026-12-16  
Domaine : `specs/05-finance-portfolio-backtest-game.md`

## Contexte & Objectif
Permettre de recréer ou compléter rapidement un portefeuille (PEA, CTO, Assurance-vie, PER, Crypto) en collant (`Ctrl+V`) ou déposant **1 à 6 captures d'écran** de son courtier (Boursorama, Trade Republic, Fortuneo, Degiro, IBKR, Bourse Direct, etc.).  
Le backend extrait automatiquement chaque ligne (nom, ISIN, ticker, quantité, PRU/prix moyen, devise, type d'actif) + les liquidités éventuelles via Vision LLM, résout chaque titre contre l'entrepôt `finance_exchange_symbols`, puis affiche un **tableau de prévisualisation éditable** avant l'import définitif dans la poche cible (qui déclenche ensuite la sauvegarde auto `./data/finance_backups/`).

---

## Deltas de Spécification (`specs/05-finance-portfolio-backtest-game.md`)

### ADDED
- **Endpoint d'analyse de captures d'écran (`POST /api/finance/portfolios/import-screenshot/analyze`)** :
  - Authentifié (`current_user`), multipart/form-data acceptant `files: list[UploadFile]` (1 à 6 images `PNG`/`JPEG`/`WebP`, taille max `10 Mo` par image, vérification magic bytes, zéro stockage disque permanent).
  - Optionnel : `portfolio_id` (pour signaler les lignes déjà présentes dans la poche cible).
  - Pipeline d'extraction (`backend/app/finance_portfolio_screenshot_import.py`, module Sprout) :
    1. Appel Vision multimodal via Vertex AI (`resolve_vertex_ocr_model(settings)` / `post_chat_completion`, repli OpenRouter si configuré, mode démo déterministe en `demo_mode=True` pour les tests) avec prompt strict anti-injection (`image = donnée non fiable`, sortie JSON stricte uniquement).
    2. Fusion multi-captures avec déduplication intelligente (si la même ligne apparaît en chevauchement entre 2 captures de scroll).
    3. Résolution automatique de chaque ligne contre `finance_exchange_symbols` (priorité ISIN exact → ticker EOD exact → nom normalisé / FTS5) afin de proposer `symbol`, `eod_ticker`, `isin`, `name`, `currency`, `asset_type` (`stock | etf | fund | crypto`) et un indicateur `resolution_status` (`matched | ambiguous | unresolved`) + `confidence` (`high | medium | low`).
    4. Extraction optionnelle du solde espèces détecté (`detected_cash_balance`, `detected_cash_currency`, `detected_account_type`).
  - Réponse JSON : `{ items: [...], detected_cash_balance, detected_cash_currency, detected_account_type, warnings: [...] }`.
- **Endpoint d'import groupé (`POST /api/finance/portfolios/{portfolio_id}/holdings/bulk`)** :
  - Authentifié + isolé `user_id = ?` (`404` si la poche n'appartient pas à l'utilisateur).
  - Reçoit la liste validée/corrigée par l'utilisateur (`items`, `mode: "merge" | "replace"`, `update_cash_balance: float | None`).
  - Insère/met à jour les lignes en une opération cohérente via `add_portfolio_holding` / `update_portfolio_holding`, et déclenche immédiatement la sauvegarde automatique dans `FINANCE_BACKUP_DIR`.
- **Interface utilisateur (`FinancePortfolioScreenshotImportModal`)** :
  - Bouton **« Importer depuis capture »** dans la barre d'actions de `FinancePortfolioPanel` (à côté de *Nouvelle poche* / *Ajouter une ligne*).
  - Zone de dépôt multi-fichiers + **coller direct depuis le presse-papiers (`Ctrl+V`)** pour enchaîner les captures de scroll sans enregistrer de fichier.
  - Étape 2 : tableau de vérification entièrement éditable (cases à cocher par ligne, badge vert/orange/rouge de résolution, édition inline ticker/quantité/PRU/devise, option « Mettre à jour les liquidités détectées », choix poche existante ou création d'une nouvelle poche).

### MODIFIED
- `frontend/components/finance-portfolio-panel.tsx` : ajout du bouton d'ouverture de la modale d'import par capture et rafraîchissement du snapshot après import.

### REMOVED
- Aucune suppression.

---

## Sécurité & Cas Limites
- **Validation stricte des uploads** : max 6 images, max 10 Mo/image, contrôle magic bytes (`PNG`, `JPEG`, `WebP`), rejet `413`/`415` hors bornes.
- **Prompt injection** : le texte visible sur une capture est traité comme donnée non fiable ; la sortie LLM est parsée par extracteur JSON strict et validée par Pydantic (quantités `> 0`, prix `>= 0`, longueurs bornées).
- **Chiffres européens** : normalisation automatique des virgules décimales (`1 234,56 €` → `1234.56`) et suppression des symboles monétaires avant validation.
- **Aucune écriture silencieuse** : l'analyse ne modifie jamais la base ; seules les lignes cochées et validées par l'utilisateur à l'étape 2 sont importées.

---

## Découpage d'Implémentation (Slices)
1. **Slice 1 — Backend Extraction & Résolution (`backend/app/finance_portfolio_screenshot_import.py`, `backend/app/routers/finance_portfolio.py`)**
   - Module Sprout d'extraction Vision + normalisation nombres FR/EN + déduplication multi-captures + résolution `finance_exchange_symbols`.
   - Routes `POST /api/finance/portfolios/import-screenshot/analyze` et `POST /api/finance/portfolios/{portfolio_id}/holdings/bulk`.
   - Tests pytest offline (`backend/tests/test_finance_portfolio_screenshot_import.py`) : validation magic bytes/taille, parsing JSON FR/EN, déduplication, résolution ISIN/ticker, isolation `user_id` (`404`), import bulk + déclenchement backup auto.
2. **Slice 2 — Frontend Modale Import Capture (`frontend/lib/finance-portfolio-api.ts`, `frontend/components/finance-portfolio-screenshot-import-modal.tsx`, `frontend/components/finance-portfolio-panel.tsx`)**
   - Clients API typés `analyzePortfolioScreenshots` et `bulkImportPortfolioHoldings`.
   - Modale dédiée avec drag-and-drop, `Ctrl+V` presse-papiers, tableau éditable et import en 1 clic.
   - Vérification `npm run typecheck`, `npm run lint`, `npm test`.

## Critères d'Acceptation Vérifiables
- [ ] Un fichier non-image (ex. `.txt` renommé `.png`) ou `> 10 Mo` ou `> 6` fichiers est rejeté (`415`/`413`/`400`) avant tout appel LLM.
- [ ] L'analyse extrait les positions (même avec formats européens `1 250,40 €`), déduplique les doublons entre 2 captures et résout les ISIN/tickers connus contre `finance_exchange_symbols`.
- [ ] L'import bulk rejette en `404` toute poche d'un autre utilisateur et déclenche la sauvegarde automatique dans `FINANCE_BACKUP_DIR`.
- [ ] L'utilisateur peut coller (`Ctrl+V`) ou déposer plusieurs captures, corriger une ligne dans l'aperçu, et importer l'ensemble dans sa poche en 1 clic.
