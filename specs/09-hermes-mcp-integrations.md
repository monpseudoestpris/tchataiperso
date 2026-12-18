# 09 — Agent Hermes & Serveur MCP Interne

> Périmètre : `routers/hermes.py`, `routers/hermes_mcp.py`, `hermes_agent.py`, `hermes_leases.py`, service Docker `clair-hermes` (`compose.yaml`).

## 1. Architecture & Flux de Sécurité

L'agent autonome Hermes peut s'exécuter selon 3 modes (`hermes_agent.py`) :
1. **`gateway`** : délègue l'exécution au conteneur `clair-hermes` (`http://clair-hermes:8642`), qui rappelle les outils de `clair-api` via JSON-RPC 2.0 MCP sur `CLAIR_MCP_URL` (`/api/hermes/mcp`).
2. **`local_autonomous`** : boucle autonome exécutée directement dans `clair-api` (modèle par défaut `HERMES_DEFAULT_MODEL=google/gemini-4-hydrogen`, activant en bypass automatique le routage Google Cloud Vertex AI ou l'utilisation d'une `llm_api_key` du coffre-fort sans correspondance dans l'environnement du conteneur).
3. **`demo`** : simulation locale sans appel réseau externe lorsque `DEMO_MODE=true`.

## 2. Contrats d'Endpoints

| Méthode & Chemin | Authentification | Rôle |
| --- | --- | --- |
| `GET /api/hermes/status` | `current_user` (cookie) | Sonde l'état de la passerelle `clair-hermes`, expose le catalogue d'outils, les presets et les statistiques utilisateur. |
| `POST /api/hermes/run` | `current_user` (cookie) | Lance une mission agent en streaming SSE (`gateway`, `local_autonomous` ou `demo`), avec plafond de coût (`HERMES_MAX_COST_USD`, défaut `0.25`). |
| `POST /api/hermes/mcp` & `/api/hermes/mcp/{session_id}` | `Bearer HERMES_API_KEY` (`hmac.compare_digest`) | Serveur MCP JSON-RPC 2.0 : `initialize`, `notifications/initialized`, `tools/list`, `tools/call`. Exempté du contrôle `Origin` dans `main.py`. |

## 3. Règles Métier, Baux & Isolation (`hermes_leases.py`)

- **Configuration requise** : si `HERMES_API_KEY` n'est pas configurée côté backend, les routes `/api/hermes/mcp*` retournent `503`.
- **Isolation de session** : tout identifiant de session transmis au Gateway est dérivé de l'utilisateur courant : `clair-u-sha256(f"{user_id}:{raw_session}")[:24]`.
- **Baux de mission (`GatewayMissionLease`)** :
  - Avant chaque appel au Gateway, `clair-api` enregistre un bail éphémère en RAM (TTL **300 s**, capacité maximale **512 baux** actifs) contenant un `mission_token` aléatoire de 32 octets transmis via l'en-tête `X-Clair-Mission-Token`.
  - Sur `/api/hermes/mcp*`, `tools/list` sans `session_id` autorise uniquement la découverte des schémas (aucun droit d'exécution).
  - `tools/call` exige impérativement un bail actif correspondant au `session_id` **et** un `mission_token` valide (`require_token=True`), sans aucun repli inter-utilisateur.
- **Cloisonnement des outils** : chaque outil exécuté par `tools/call` s'exécute strictement dans le contexte `user_id` porté par le bail validé.
- **Catalogue unifié & filtrage par modules actifs** : `CLAIR_TOOL_REGISTRY` (`tool_registry.py` + `hermes_studio_bridge.py`) expose automatiquement en mode `local_autonomous` et sur `/api/hermes/mcp` les 17 packs d'outils (`web_search`, `memory`, `skills`, `code_execution`, `create_page`, `finance` [18 outils dont Portefeuilles, Journal Bourse, Slides], `notes`, `courses`, `language`, `code`, `arena`, `presentations`, `videos`, `media`, `visual_docs`, `components`, `workspace`). `GET /api/hermes/status` et `POST /api/hermes/run` filtrent systématiquement les packs, presets et `enabled_tools` selon `user.disabled_modules`.

## 4. Critères d'Acceptation Vérifiables

- [ ] Un appel à `POST /api/hermes/mcp` sans en-tête `Authorization: Bearer <HERMES_API_KEY>` valide retourne `401`/`403` (ou `503` si la clé n'est pas configurée).
- [ ] Un appel `tools/call` avec un `session_id` sans bail actif, expiré (> 300 s), ou avec un `X-Clair-Mission-Token` invalide est rejeté sans exécuter l'outil.
- [ ] Deux utilisateurs partageant le même `raw_session` obtiennent des `session_id` dérivés distincts et ne peuvent pas accéder aux baux ou données l'un de l'autre.
- [ ] Lorsque le modèle choisi route vers Google Cloud, `POST /api/hermes/run` bascule automatiquement en mode `local_autonomous` sans appeler `clair-hermes`.
