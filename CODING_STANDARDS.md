# CODING_STANDARDS.md — Conventions observées dans le dépôt

> Règles tirées du code existant (pas d'idéal théorique). Une règle vérifiable par un outil (ruff, tsc, eslint, test) doit l'être plutôt qu'écrite ici. Les termes métier suivent `GLOSSARY.md`.

## Backend (Python 3.12, FastAPI, SQLAlchemy)
- **Lint** : `backend/ruff.toml` (`E, F, W, B, I`, ligne 120). `E501` et `B008` (`Depends(...)` en valeur par défaut) sont tolérés.
- **Imports** : relatifs à l'intérieur de `app/` (`from ..deps import current_user`), absolus dans `tests/` (`from app.main import create_app`).
- **Découpage Sprout** : une nouvelle fonctionnalité vit dans un module métier `app/<domaine>_<fonction>.py` et son router dans `app/routers/<domaine>_<fonction>.py`. On n'ajoute pas de logique dans les monolithes existants (`providers.py`, `finance_warehouse.py`, `routers/finance.py`, `routers/messages.py`…).
- **Routers** : `router = APIRouter(...)`, préfixe `/api/<domaine>` déclaré sur l'`APIRouter` ou lors de `app.include_router(...)` dans `create_app` (`main.py`).
- **Entrées** : modèles Pydantic à champs bornés (`Field(..., min_length=, max_length=)`), constantes de limites nommées en majuscules (`MAX_BRIEF_CHARS`).
- **Auth & isolation** : `Depends(current_user)` (ou `require_admin` pour les mutations d'administration), filtrage systématique par `user_id`, ressource d'un autre utilisateur → `404`.
- **Dépendances d'infrastructure** via `deps.py` : `get_settings`, `get_sessions`/`get_db`, `get_upload_dir`.
- **SSE** : événements produits avec `serializers.sse(name, payload)` et renvoyés par `StreamingResponse`.
- **Logs** : `logging.getLogger("uvicorn.error")`.
- **Docstrings et commentaires en français**, identifiants en anglais. Commenter le **pourquoi** (invariants métier, unités `EUR`/`GBX`, règles `user_id`/verrous/SSE/hors-ligne, compromis), jamais le « quoi » déjà lisible dans la syntaxe.
- **Arité & lisibilité** : au-delà de **6 paramètres** sur une nouvelle fonction métier, regrouper les options dans un `@dataclass(frozen=True)` (ou un modèle Pydantic) ; garder une façade rétro-compatible si la signature existante est patchée en tests.
- **Exceptions** : ne jamais masquer `(TypeError, KeyError, AttributeError)` dans un `except Exception:` silencieux ; journaliser les replis opérationnels avec contexte (`uvicorn.error`).

## Migrations
- Alembic, `backend/migrations/versions/NNNN_<verbe>_<objet>.py` (ex. `0052_add_finance_stock_slide_decks.py`), numérotation séquentielle.
- Chaque migration définit `upgrade()` **et** `downgrade()` (réversible).

## Tests backend (pytest)
- Fichiers `tests/test_<module>.py` pour la logique, `tests/test_<module>_api.py` pour le router.
- Application construite explicitement : `Settings(_env_file=None, app_data_dir=tmp_path, database_url=f"sqlite:///{tmp_path / '<x>.db'}", demo_mode=True)` puis `create_app(settings)` + `Base.metadata.create_all(app.state.engine)`, client `starlette.testclient.TestClient`.
- Les tests d'API récents (ex. `test_finance_slides_api.py`) créent deux utilisateurs pour vérifier l'isolation `user_id` (accès croisé → `404`) ; reprendre ce schéma pour toute ressource privée.
- Aucun appel réseau ou payant réel : les fournisseurs sont simulés (`monkeypatch`) ; `conftest.py` retire les variables d'environnement de `Settings`.

## Frontend (Next.js 16, React 19, TypeScript)
- **TypeScript `strict`**, alias `@/*` ; `npm run lint` doit passer avec **0 warning** (`--max-warnings 0`).
- **Fichiers** en kebab-case (`finance-slides-panel.tsx`), composants en PascalCase et **exports nommés** (`export function FinanceSlidesPanel`), `"use client"` en tête des composants.
  - *Exception historique documentée (décision 3A)* : les sous-arborescences `components/flashback/`, `lib/flashback/` et `components/diagrams/` conservent leurs noms existants `PascalCase`/`camelCase` pour préserver les imports et les tests statiques `fs.readFileSync` ; ne pas les renommer en masse, et appliquer `kebab-case` pour tout nouveau fichier hors de ces trois dossiers.
- **Clients API** : un module typé par fonctionnalité `lib/<fonction>-api.ts`, construit sur `lib/api.ts` ; types exportés avec `type` et unions de littéraux pour les identifiants fermés.
- **Styles** : CSS Modules (`<composant>.module.css`) à côté du composant pour les nouveaux composants ; jetons globaux dans `app/design-tokens.css`.
- **Icônes** : `lucide-react`.
- Avant toute API Next.js : consulter `frontend/node_modules/next/dist/docs/` (voir `frontend/AGENTS.md`).

## Tests frontend
- `node:test` + `node:assert/strict`, fichiers `tests/<fonction>.test.mjs` (quelques `.cjs`).
- Style dominant : lecture du source (`fs.readFileSync`) et assertions `assert.match` sur le câblage attendu, plus tests unitaires des helpers purs de `lib/`.
