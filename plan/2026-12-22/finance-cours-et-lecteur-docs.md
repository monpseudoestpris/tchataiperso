# Plan — 3 Cours Finance Avancés, Bibliothèque Locale `/Documents/Bourse` & Studio « Lecteur de Documents »

- **Créé le** : 2026-12-22
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
1. Ajouter **3 cours HTML détaillés** dans l'Académie Finance (`frontend/public/guides/`), 100 % hors-ligne, thème clair/sombre synchronisé, avec schémas SVG :
   - Préceptes de **Warren Buffett & Charlie Munger** (`cours-warren-buffett.html`)
   - Préceptes de **Peter Lynch & autres grands investisseurs** (`cours-grands-investisseurs.html`)
   - **Divergences sur indicateurs (normales & cachées)** avec schémas SVG (`cours-divergences-indicateurs.html`)
2. Donner accès en lecture sécurisée aux documents de `/home/chabert/Documents/Bourse/` (14 PDFs + `.itf` et futurs docs `.pdf`, `.doc`, `.docx`, `.rtf`, `.txt`, `.md`, `.csv`, `.json`, `.html`) depuis l'interface Finance (Centre d'Aide & Rapports).
3. Créer un composant réutilisable `DocumentReaderPanel` et un **studio autonome à part entière** `doc-reader` (20ᵉ module `USER_MODULE_IDS`, `/studio/doc-reader`, carte *Outils → Savoir & Notes*, `Ctrl+K`, `/lecteur`) permettant d'ouvrir aussi bien la bibliothèque locale que n'importe quel fichier local du PC (`.pdf`, `.doc`, `.docx`, `.rtf`, `.txt`, `.md`, `.csv`, `.json`, `.html`, `.itf`).

## 2. Décisions Validées (One-Way Doors)
- **Montage Docker `:ro`** : `${LOCAL_BOURSE_DOCS_HOST_DIR:-/home/chabert/Documents/Bourse}:/app/local_docs/bourse:ro` dans `compose.yaml` (`LOCAL_BOURSE_DOCS_DIR=/app/local_docs/bourse` en Docker, `/home/chabert/Documents/Bourse` par défaut en mode local). Aucune écriture ni suppression exposée.
- **20ᵉ module natif `doc-reader`** : ajouté dans `USER_MODULE_IDS` (backend + frontend), `STANDALONE_STUDIO_SPECS`, `ToolsModal`, `StudioStandaloneShell`, `SpatialCommandPalette` et `chat-studio-dispatcher`.
- **Extensions autorisées** : documents écrits/PDF uniquement (`.pdf`, `.doc`, `.docx`, `.rtf`, `.txt`, `.md`, `.csv`, `.json`, `.html`, `.htm`, `.itf`, `.log`) ; les `.mp4`, fichiers cachés et fichiers de secrets/clés sont exclus.

## 3. Deltas de Spécification (`specs/04-finance-data-screener-dossier.md` & `specs/00-architecture.md`)

### ADDED
- **Académie Finance — 3 Cours Spécialisés (`frontend/public/guides/`)** : `cours-warren-buffett.html`, `cours-grands-investisseurs.html`, `cours-divergences-indicateurs.html`, 100 % autonomes hors-ligne (zéro CDN), intégrés dans `FinanceHelpModal`, `FinanceHelpStartPanel` et le menu *Guides* de `FinanceModal`.
- **API & Service Lecteur de Documents (`backend/app/doc_reader.py`, `backend/app/routers/doc_reader.py`)** :
  - Racines blanches nommées (`bourse` -> `settings.local_bourse_docs_dir`, extensible via `local_docs_extra_roots`), strictement lecture seule.
  - Endpoints authentifiés (`require_user`) et 100 % actifs en Mode Hors-Ligne : `GET /api/doc-reader/roots`, `GET /api/doc-reader/tree`, `GET /api/doc-reader/file`, `GET /api/doc-reader/content`, `POST /api/doc-reader/parse-upload` (stateless, max 50 Mo).
  - Sécurité : résolution `Path.resolve()` + vérification `is_relative_to(root)`, rejet des chemins `..`, symlinks hors racine, fichiers cachés et extensions hors liste blanche ; en-têtes `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Content-Disposition: inline`, et `Content-Security-Policy: sandbox` pour `.html`.
- **Composant `DocumentReaderPanel` & Studio `/studio/doc-reader`** : 20ᵉ module `doc-reader` activable/désactivable par utilisateur, visionneuse PDF native (`<iframe>` + bascule texte extrait recherchable), lecteur `.doc`/`.docx`/`.rtf`/`.md`/`.txt`/`.csv`/`.json`/`.itf`/`.html`, ouverture de fichiers locaux PC par glisser-déposer ou sélecteur, embarqué dans *Finance → Centre d'Aide → Bibliothèque Bourse* et *Finance → Rapports*.

### MODIFIED
- **`USER_MODULE_IDS` (`backend/app/user_modules.py` & `frontend/lib/user-modules.ts`)** : passe de 19 à 20 modules avec l'ajout de `"doc-reader"` dans la catégorie *Savoir & Notes*.
- **`compose.yaml` (`clair-api`)** : ajout du montage lecture seule `:ro` pour `LOCAL_BOURSE_DOCS_HOST_DIR` -> `/app/local_docs/bourse`.

## 4. Découpage & Suivi des Tranches
- `[x]` **T1** — 3 nouveaux cours HTML détaillés (`cours-warren-buffett.html`, `cours-grands-investisseurs.html`, `cours-divergences-indicateurs.html`) + câblage Académie Finance
  `[Two-Way] · [Static] · [~3 fichiers HTML + 3 composants] · [Seams checked: Yes]`
- `[x]` **T2** — Backend sécurisé `doc_reader.py` + `routers/doc_reader.py` + config/compose + `test_doc_reader.py`
  `[One-Way] · [Runtime] · [~4 fichiers prod + 1 test] · [Seams checked: Yes]`
- `[x]` **T3** — Composant réutilisable `DocumentReaderPanel` + Studio autonome `/studio/doc-reader` (20ᵉ module)
  `[Two-Way] · [Runtime] · [~6 fichiers] · [Seams checked: Yes]`
- `[x]` **T4** — Ponts Finance (Bibliothèque Bourse dans `FinanceHelpModal`, Lecteur dans `FinanceReportsPanel`), tests & fusion `specs/` + `HANDOFF.md`
  `[Two-Way] · [Runtime] · [~5 fichiers] · [Seams checked: Yes]`

## 5. Journal de Preuves
- **T1–T4** : `backend/.venv/bin/python -m pytest tests/test_doc_reader.py -v` (`2 passed`), smoke test réel sur `/home/chabert/Documents/Bourse` (`144` documents lisibles détectés), `npm run typecheck` (`0` erreur), `eslint --max-warnings 0` (`0` erreur / `0` warning sur les 13 fichiers TS/TSX), `npm test` (`321/321 pass`).

## 6. Prochaine Tranche
Terminé — toutes les tranches sont livrées et fusionnées dans `specs/`.
