# Import Portefeuille Multi-Sources (Correction Multi-Captures + Texte Collé, `.doc`/`.docx` & `.pdf`)

- **Créé le** : `2026-12-17`
- **Statut** : `TERMINÉ`

---

## 1. Demande & Diagnostic

1. **Bug signalé (captures multiples)** :
   - Lors de l'import/augmentation d'un portefeuille par captures d'écran dans [finance-portfolio-screenshot-import-modal.tsx](file:///home/chabert/Projets/tchataiperso/frontend/components/finance-portfolio-screenshot-import-modal.tsx), plusieurs frictions font perdre les captures précédentes :
     - Lors d'un workflow séquentiel (Capture 1 → *Analyser* → Capture 2 → *Ré-analyser*), `setRows(res.items.map(...))` **écrase** systématiquement les lignes déjà extraites au lieu de les cumuler/fusionner avec les nouvelles.
     - Le gestionnaire `paste` lit uniquement `clipboardData.items` sans repli sur `clipboardData.files` (certains outils de capture Linux/Windows renseignent `files` ou un nom générique `image.png`), et l'absence de miniatures numérotées + de suivi par source rend invisible l'empilement réel des captures.
     - Le bouton *Analyser* relance l'ensemble sans distinguer ce qui est déjà analysé ni permettre d'ajouter une nouvelle capture à l'aperçu courant.
2. **Évolution demandée (nouveaux formats)** :
   - Permettre d'importer ou compléter un portefeuille depuis :
     - **Copier-coller texte** (tableau copié depuis le courtier, Excel, CSV, relevé texte brut) ;
     - **Documents Word `.doc` et `.docx`** (via le parseur sécurisé existant [doc_legacy.py](file:///home/chabert/Projets/tchataiperso/backend/app/doc_legacy.py) qui extrait paragraphes et tableaux) ;
     - **Documents `.pdf`** (via [documents.py](file:///home/chabert/Projets/tchataiperso/backend/app/documents.py) `normalize_unlocked_pdf` + repli [vertex_ocr.py](file:///home/chabert/Projets/tchataiperso/backend/app/vertex_ocr.py) si PDF scanné sans couche texte) ;
     - **Fichiers `.txt` / `.csv`** en complément naturel ;
     - En conservant la compatibilité totale avec les **captures d'écran** (`PNG`/`JPEG`/`WebP`), y compris en **combinaison mixte** (ex. 2 captures + 1 texte collé).

---

## 2. Deltas de Spécification (`specs/05-finance-portfolio-backtest-game.md`)

### ADDED
- **[Extraction Multi-Sources de Portefeuille (`finance_portfolio_import_sources.py`)]** :
  - L'endpoint `POST /api/finance/portfolios/import-screenshot/analyze` (conservé pour rétro-compatibilité) accepte en multipart :
    - `files` : `0` à `10` fichiers parmi **Images** (`PNG`/`JPEG`/`WebP` ≤ 10 Mo, magic bytes stricts), **PDF** (`.pdf`, magic `%PDF-`, ≤ 15 Mo, ≤ 30 pages), **Word** (`.docx`/`.doc`, ≤ 15 Mo, décompression bornée 40 Mo via `extract_legacy_doc_text`), et **Texte/CSV** (`.txt`/`.csv`, ≤ 2 Mo, décodage UTF-8/CP1252).
    - `raw_text` : texte brut collé optionnel (≤ 120 000 caractères).
    - Au moins **1 fichier ou un texte non vide** est requis (sinon `400`).
  - **Pipeline par type de source** :
    - *Image* → extraction Vision LLM existante (`_extract_single_screenshot_via_vision`).
    - *PDF* → `normalize_unlocked_pdf` (`max_pages=30`) ; si texte natif ≥ 40 caractères, extraction LLM structurée sur texte (découpé si long) ; sinon repli OCR `vertex_ocr.py` puis extraction JSON structurée.
    - *`.doc` / `.docx`* → `extract_legacy_doc_text` (paragraphes + tableaux `|`) puis extraction LLM structurée sur texte.
    - *Texte collé / `.txt` / `.csv`* → extraction LLM structurée sur texte (avec encadrement anti-prompt-injection explicite).
  - La réponse JSON inclut un champ additif `sources_summary: list[{ label, kind, holdings_count, warning? }]` listant chaque source analysée afin de prouver visuellement que toutes les captures/documents ont bien été pris en compte.

### MODIFIED
- **[Fiabilisation Multi-Captures & Cumul Incrémental dans `FinancePortfolioScreenshotImportModal`]** :
  - Ancien comportement : `files` limité à 6 images sans miniature, `paste` limité à `clipboardData.items`, et toute nouvelle analyse remplaçait intégralement `rows` (`setRows(res.items...)`).
  - Nouveau comportement :
    1. **Zone unifiée multi-sources** : onglet/section **Fichiers & Captures** (clic, glisser-déposer ou `Ctrl+V` d'images avec miniatures numérotées `#1`, `#2`, …, jusqu'à 10 fichiers incluant `.pdf`, `.doc`, `.docx`, `.txt`, `.csv`) **+** zone **Copier-coller texte** (coller du texte directement dans le `<textarea>` — ou n'importe où dans la modale hors champ texte — remplit la zone texte sans écraser les captures déjà empilées).
    2. **Capture presse-papiers fiable** : `onPaste` inspecte `clipboardData.items` **et** `clipboardData.files`, accumule systématiquement chaque nouvelle capture dans `files` (sans jamais écraser les précédentes) et affiche sa miniature immédiate (`URL.createObjectURL` révoqué proprement au retrait/démontage).
    3. **Cumul des lignes extraites** : lorsque des lignes sont déjà présentes dans le tableau d'aperçu, une nouvelle analyse **fusionne/cumule par défaut** les nouvelles lignes avec les lignes existantes (déduplication par ISIN/ticker+quantité, préservation des éditions manuelles déjà faites), avec une case/action explicite permettant de repartir de zéro (*« Vider l'aperçu »*).
    4. Le bouton d'ouverture dans `FinancePortfolioPanel` est libellé **« Importer »** (infobulle : *Captures, PDF, Word ou texte collé*), et reste désactivé en Mode Hors-Ligne (`503 OFFLINE_MODE`).

### Critères d'Acceptation Vérifiables
- [x] Envoyer 3 captures d'écran distinctes à `POST /api/finance/portfolios/import-screenshot/analyze` retourne les positions fusionnées des **3 captures** (jamais uniquement la dernière) et `sources_summary` de longueur 3.
- [x] Envoyer un `raw_text` (tableau copié de courtier FR/EN), un `.docx`, un `.doc` (RTF/OLE2/OOXML) ou un `.pdf` texte à `POST /api/finance/portfolios/import-screenshot/analyze` extrait et résout les positions contre `finance_exchange_symbols` et passe dans `POST /{portfolio_id}/holdings/bulk`.
- [x] Un fichier non autorisé (ex. `.exe`, faux `.pdf`, `.docx` > 40 Mo décompressé) est rejeté (`415` / `400` / `413`) avant tout appel LLM ; aucun fichier + texte vide retourne `400`.
- [x] Côté UI, coller 2 captures successives via `Ctrl+V` empile les 2 miniatures dans la liste, et analyser une 2e source après une 1re analyse **cumule** les lignes dans le tableau d'aperçu sans écraser les lignes déjà extraites.

---

## 3. Découpage en Tranches

- [x] **`T1` — Backend Multi-Sources (`finance_portfolio_import_sources.py` + extension `finance_portfolio_screenshot_import.py` & `routers/finance_portfolio.py`)**
  `[Two-Way] · [Runtime] · [~260 lines / 3 prod files + 1 test file] · [Seams checked: Yes]`
  - Créer le module Sprout `backend/app/finance_portfolio_import_sources.py` (validation/détection images, PDF, `.doc`/`.docx`, `.txt`/`.csv`, extraction texte réutilisant `doc_legacy.extract_legacy_doc_text` et `documents.normalize_unlocked_pdf` + `vertex_ocr`, appel LLM texte structuré).
  - Étendre `analyze_portfolio_screenshots` (`raw_text`, 1..10 fichiers mixtes, `sources_summary`) et `POST /api/finance/portfolios/import-screenshot/analyze`.
  - Étendre `backend/tests/test_finance_portfolio_screenshot_import.py` (3 captures simultanées, `raw_text`, `.docx`, `.doc`, `.pdf`, rejets `400`/`415`).

- [x] **`T2` — Frontend Multi-Sources, Miniatures & Cumul Incrémental (`finance-portfolio-api.ts`, `finance-portfolio-screenshot-import-modal.tsx`, `.module.css`, `finance-portfolio-panel.tsx`)**
  `[Two-Way] · [Runtime] · [~260 lines / 4 prod files + 1 test file] · [Seams checked: Yes]`
  - Étendre `analyzePortfolioScreenshots` pour accepter `{ files, rawText, portfolioId, signal }`.
  - Corriger le multi-captures (miniatures numérotées + `clipboardData.items` & `files` + cumul par défaut des lignes analysées sans écrasement) et ajouter la zone **Copier-coller texte** + acceptation `.pdf, .doc, .docx, .txt, .csv` dans la zone de dépôt.
  - Ajouter `frontend/tests/finance-portfolio-import.test.mjs`.

- [x] **`T3` — Vérification Globale, Fusion `specs/05` & Mise à jour `HANDOFF.md`**
  `[Two-Way] · [Static] · [~40 lines / 2 docs] · [Seams checked: Yes]`
  - Exécuter `pytest`, `npm run typecheck`, `npm run lint`, `npm test`, fusionner les deltas dans `specs/05-finance-portfolio-backtest-game.md` et mettre à jour `HANDOFF.md`.
