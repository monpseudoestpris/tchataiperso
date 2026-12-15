# CLAUDE.md — clAIr (`tchataiperso`)

> Également exposé sous `AGENTS.md` (lien symbolique) pour les autres agents. Les règles globales (`~/.claude/CLAUDE.md`) s'appliquent en plus de ce fichier.

## Projet
Application full-stack personnelle **clAIr** : tchat IA multi-fournisseurs, Arène, Finance, Deuxième Cerveau, Studios (Cours/Flashback, Langues, Code, Images, Présentations, Pages). Référence détaillée : `specs/00-architecture.md` (puis `specs/01`…`09` par domaine), `docs/adr/0001`…`0018`, `GLOSSARY.md` (termes canoniques UI/front/back/DB).

## Architecture réelle (Docker Compose, `compose.yaml`)
| Service | Techno | Port |
| --- | --- | --- |
| `clair-web` | Next.js 16 + React 19 + TypeScript strict, Tailwind 4 ; proxy `/api/*` et `/p/*` vers le backend | `3001` |
| `clair-api` | FastAPI + SQLAlchemy, Python 3.12, **un seul worker Uvicorn** | `8001` |
| `clair-db` | PostgreSQL 17 (SQLite en mode local sans Docker) | interne |
| `clair-searxng` / `clair-hermes` | Recherche web privée / passerelle agent + MCP | `8080` / `8642` |

Invariants à ne pas casser :
- **Deux bases** : PostgreSQL (données utilisateurs, migrations Alembic) et entrepôt SQLite WAL `finance_warehouse.db` (Finance). Le Deuxième Cerveau est un vault Markdown + Git avec index SQLite reconstructible.
- **Mono-processus** : verrous, jobs et états de sync vivent en RAM (`app.state`). Ne jamais supposer plusieurs workers.
- **Isolation** : toute donnée privée est filtrée par `user_id` ; accès croisé → `404`.
- **SSE** : les flux longs passent par les Route Handlers de `frontend/app/api/` (anti-buffering), pas par le proxy générique.
- **Next.js 16 diffère de la mémoire d'entraînement** : lire `frontend/AGENTS.md` et `frontend/node_modules/next/dist/docs/` avant toute modification Next.

## Carte du dépôt
- `backend/app/` : modules métier à plat (`finance_*.py`, `brain_*.py`, `visual_doc_*.py`…), `routers/` (un router par domaine), `flashback/` (Studio Cours), `models.py`, `deps.py`, `config.py`, `main.py` (`create_app`, `lifespan`).
- `backend/migrations/versions/NNNN_*.py` (Alembic, dernière : `0052`) · `backend/tests/` (pytest, `conftest.py` isole l'environnement).
- `frontend/app/` (App Router, `studio/[tool]`, `api/` handlers SSE), `components/`, `lib/` (clients API typés), `tests/` (`node:test`).
- `specs/` (vérité déclarative) · `plan/YYYY-MM-DD/<slug>.md` (plans et deltas) · `docs/adr/` · `scripts/` (installation, démarrage).
- Commandes réutilisables : `.claude/commands/` (lien vers `.agents/workflows/`, ex. `/parallel-tasks`).

## Commandes
Backend (depuis `backend/`) :
```bash
.venv/bin/python -m pytest                         # suite complète
.venv/bin/python -m pytest tests/test_<module>.py  # ciblé (préférer)
.venv/bin/alembic upgrade head                     # migrations
.venv/bin/python -m app.cli migrate-schema | create-admin --username <id>
```
Frontend (depuis `frontend/`) :
```bash
npm run typecheck                 # tsc --noEmit
npm run lint                      # eslint --max-warnings 0
node --test tests/<x>.test.mjs    # ciblé ; npm test = toute la suite
npm run build
```
Démarrage : `./scripts/start.sh [dev|local|stop|logs <svc>|status] [--lan]`, local sans Docker : `./scripts/dev.sh`. Vérification bout en bout : `python3 scripts/smoke.py`.
Ruff est configuré (`backend/ruff.toml`) mais n'est pas installé dans `backend/.venv`.

## Protocole `HANDOFF.md`
**Début de session** : lire `HANDOFF.md`, le confronter à `git status --short` et au code, puis lire `specs/00-architecture.md`, la spec du domaine concerné et le plan actif (section 3) s'il existe.
**Fin de session** : mettre à jour les 6 sections en français (`1. Aperçu du Projet` · `2. Santé de Référence` · `3. Plan Actif` · `4. Travaux Ponctuels Récents` · `5. Risques & Blocages Connus` · `6. Prochaine Action Immédiate`) :
- Santé : uniquement des résultats de tests **réellement exécutés** (commande + compteur).
- Travaux récents : une entrée courte par livraison, la plus récente en tête ; élaguer les anciennes plutôt que de dépasser ~50 lignes.
- Fusionner les deltas validés de `plan/` dans `specs/` avant de clore.

## Sécurité locale
- `.env` (dossier appartenant à root) et tout fichier de secrets : ne jamais lire, lister le contenu ni modifier. Seul `.env.example` est éditable.
- Les tests tournent en `demo_mode=True` avec `Settings(_env_file=None, …)` : aucun appel payant réel.
- Conventions de code : voir `CODING_STANDARDS.md`.
