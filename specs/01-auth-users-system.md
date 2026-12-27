# 01 — Authentification, Utilisateurs, Famille, Paramètres & Système

> Périmètre : `routers/auth.py`, `admin.py`, `family.py`, `settings.py`, `system.py`, `auth.py`, `deps.py`, `api_key_vault.py`.

## 1. Modèles de Données (PostgreSQL)

- `users` (`User`) : `id`, `username` (unique), `password_hash` (`scrypt`), `is_admin`, `active`, `family_group_id` (FK `family_groups`), `family_role`, préférences (`system_prompt`, `prompt_cache_enabled`, `auto_memory_enabled`, `default_voice`, `disabled_modules` JSON opt-out `[]`).
- `auth_sessions` (`AuthSession`) : `id`, `user_id`, `token_hash` (SHA-256), `expires_at`, `revoked_at`.
- `invitations` (`Invitation`) : jeton à usage unique, `expires_at`, `used_at`, `created_by`.
- `family_groups` (`FamilyGroup`) : foyer regroupant jusqu'à 12 comptes (`MAX_FAMILY_MEMBERS = 12`).
- `api_key_overrides` (`ApiKeyOverride`) : surcharges chiffrées AES-256-GCM des 8 clés API autorisées (`llm_api_key`, `google_api_key`, `vertex_api_key`, `mistral_api_key`, `ideogram_api_key`, `eleven_labs_key`, `eod_historical_data_key`, `brave_api_key`).
- `ai_usage_events` (`AiUsageEvent`, migration `0063`) : journal non-bloquant des appels IA externes (`day` Europe/Paris, `user_id`, `component`, `operation`, `provider`, `call_kind`, `model`, `ai_tier`, `input_tokens`, `output_tokens`, `thinking_tokens`, `cached_tokens`, `unit_count`, `estimated_cost_usd`, `pricing_source`, `status`, `http_status`, `latency_ms`). Désactivé en `DEMO_MODE=true`.

## 2. Contrats d'Endpoints

| Domaine | Méthode & Chemin | Accès | Rôle |
| --- | --- | --- | --- |
| Auth | `POST /api/auth/login` | Public | Vérifie `scrypt`, crée `AuthSession`, pose cookie `HttpOnly` (`SameSite=Lax`). |
| Auth | `GET /api/auth/session` | Auth | Retourne l'utilisateur courant (`user_json`). |
| Auth | `POST /api/auth/logout` | Auth | Révoque la session courante et supprime le cookie. |
| Auth | `POST /api/auth/register` | Public | Consomme une `Invitation` valide (`FOR UPDATE`), crée un compte non-admin. |
| Admin | `GET /api/admin/users` | Admin | Liste tous les comptes. |
| Admin | `POST /api/admin/invitations` | Admin | Génère un lien d'invitation à usage unique. |
| Admin | `PATCH /api/admin/users/{user_id}` | Admin | Active/désactive un compte ou modifie son statut admin. |
| Admin Usage | `GET /api/admin/usage/summary` | Admin | Agrégations KPI, par jour (Europe/Paris), composant, modèle, fournisseur, utilisateur en EUR/USD + résumé local EODHD du jour. |
| Admin Usage | `GET /api/admin/usage/events` | Admin | Journal paginé (`limit <= 200`), filtrable et triable par liste blanche des appels IA. |
| Admin Usage | `GET /api/admin/usage/export.csv` | Admin | Export CSV UTF-8 sécurisé (anti-injection formule `=+-@`) des événements filtrés. |
| Admin Usage | `GET/PUT /api/admin/usage/models-config`, `POST .../reset` | Admin | Lit, édite à chaud ou réinitialise l'affectation tâches/paliers → modèles et le taux `usd_to_eur` dans `ai_models.yaml`. |
| Famille | `GET/POST/PATCH /api/family` | Auth / Manager | Consulte, crée ou renomme le foyer. |
| Famille | `POST /api/family/members` | Admin | Crée un nouveau membre dans le foyer (plafond 12). |
| Famille | `POST /api/family/link` | Manager | Rattache un compte existant après vérification de son mot de passe. |
| Famille | `DELETE /api/family/members/{member_id}` | Manager | Détache un membre du foyer. |
| Famille | `POST /api/family/switch/{target_user_id}` | Auth (même foyer) | Bascule de session vers un autre membre du foyer. |
| Settings | `GET/PATCH /api/settings` | Auth | Lit/modifie les préférences personnelles (`system_prompt`, cache, mémoire auto, voix, `disabled_modules`). |
| Vault | `GET/PATCH /api/settings/api-keys` | Admin (+ Sudo sur PATCH) | Statut configuré/source des 8 clés ; mise à jour write-only chiffrée. |
| Vault | `POST /api/settings/api-keys/test` | Admin | Sonde réseau légère (timeout 5 s) d'une clé configurée. |
| Système | `GET /api/health` | Public | Sonde DB (`SELECT 1`). |
| Système | `GET /api/config`, `GET /api/models*` | Public (`refresh` exige auth) | Configuration publique (incluant `offline_mode`), catalogue de modèles et paramètres. |
| Système | `GET /api/system/offline-mode`, `POST /api/system/offline-mode` | Auth | Consulte ou bascule le Mode Hors-Ligne global de l'instance (`{ "offline": bool }`) avec pause/reprise coopérative des workers réseau. |
| Système | `POST /api/models/enrich-profile` | Auth | Enrichit le profil d'un modèle. |
| Système | `GET /api/system/lan-ca.crt` | Public | Sert le certificat CA LAN (refus si une clé privée y est détectée). |
| Système | `GET /api/system/shutdown-status`, `POST .../prepare-shutdown`, `POST .../resume` | Admin | Orchestre le gel des écritures (`503`) et l'arrêt propre des bases. |

## 3. Règles Métier & Cas Limites

- **Inscription fermée** : impossible de créer un compte sans `Invitation` valide non expirée et non consommée.
- **Protection anti-lockout admin** : `PATCH /api/admin/users/{id}` refuse (`409`) l'auto-désactivation et la désactivation du dernier administrateur actif.
- **Anti-brute-force en mémoire** :
  - `POST /api/auth/login` : 10 échecs/min par `(ip, username)` et 80 échecs/min par `ip` → `429`.
  - `PATCH /api/settings/api-keys` (Sudo) et `POST /api/family/link` : 8 échecs/min → `429`.
- **Sessions & Cookies HTTPS** :
  - L'attribut `Secure` du cookie de session est activé dès que `SESSION_COOKIE_SECURE=true`, `request.url.scheme == "https"`, ou `X-Forwarded-Proto == "https"` (appliqué uniformément sur `POST /api/auth/login`, `POST /api/auth/logout` et `POST /api/family/switch/{target_user_id}`).
- **Règles Famille** :
  - Plafond strict `MAX_FAMILY_MEMBERS = 12` appliqué à la fois lors de la création (`POST /api/family/members`) et du rattachement d'un compte existant (`POST /api/family/link`).
  - Un manager non-admin ne peut pas rattacher un compte administrateur via `/api/family/link`.
  - `POST /api/family/switch/{target_user_id}` exige le mot de passe cible uniquement lors d'une bascule non-admin → admin ; la bascule révoque systématiquement l'`AuthSession` du cookie précédent avant d'émettre le nouveau jeton.
- **Coffre-fort clés API (`api_key_vault.py`, `ADR-0007`)** :
  - Liste blanche stricte de 8 clés ; toute autre clé est rejetée.
  - Clé maîtresse 32 o chargée via variable `CLAIR_VAULT_KEY` ou fichier maître en mode `0600` (priorité : `CLAIR_VAULT_KEY_FILE` > répertoire secrets utilisateur > dossier `app_data_dir`). Cache mémoire TTL 5 s.
  - Les valeurs ne sont **jamais** renvoyées par l'API (seuls le statut et la source `vault`/`env`/`none` sont exposés).
- **Modules activables par utilisateur (`user_modules.py`, migration `0051`)** : liste blanche stricte de 16 modules (`notes`, `learn`, `visual-docs`, `images`, `presentations`, `pages`, `sounds`, `blogs`, `finance`, `deepsearch`, `videos`, `code`, `language`, `components`, `hermes`, `arena`) gérés individuellement par chaque compte via `GET/PATCH /api/settings` (rejet `400` sur slug inconnu, zéro suppression de données) et exposés dans `user_json`. Un module désactivé est masqué dans `ToolsModal`, `ChatApp`, `SpatialWelcomeStage`, `SpatialCommandPalette` et `/studio/[tool]` (avec écran garde-fou et réactivation en 1 clic), et ses alertes auto (`EarningsTodayAlertModal` si `finance` désactivé) ne sont pas déclenchées.
- **Mode Hors-Ligne Utilisateur Global (`offline_mode.py`, `routers/system.py`)** : activé ou désactivé exclusivement par action explicite de l'utilisateur via `POST /api/system/offline-mode` (persisté dans `APP_DATA_DIR/offline_mode.json` et propagé sur tous les onglets `/` et `/studio/[tool]`). En mode hors-ligne (`offline = true`), `GET /api/config` n'effectue aucun rafraîchissement réseau OpenRouter même après expiration du TTL 15 min, `GET /api/models?refresh=true` retourne `503` (`OFFLINE_MODE`), et les exports de conversation (`GET /api/conversations/{id}/html` sans snapshot `ChatSite` existant, `GET .../slides`) basculent directement sur les générateurs locaux déterministes (`generate_chat_export_html`, `fallback_ai_slides`).
- **Thèmes d'interface** : 12 thèmes gérés côté navigateur (`localStorage`, synchronisés entre onglets, repli mémoire si stockage bloqué).

## 4. Critères d'Acceptation Vérifiables

- [ ] Toute route protégée sans cookie de session valide, avec session révoquée/expirée ou utilisateur inactif retourne `401`.
- [ ] Un utilisateur non-admin reçoit `403` sur `/api/admin/*`, `/api/settings/api-keys*` et `/api/system/*shutdown*`.
- [ ] Le 11e échec de connexion en 1 minute pour un couple `(ip, username)` retourne `429`.
- [ ] Désactiver le dernier administrateur actif retourne `409`.
- [ ] `GET /api/settings/api-keys` et `PATCH /api/settings/api-keys` ne contiennent jamais de valeur de clé API en clair dans la réponse JSON.
- [ ] Après `POST /api/system/prepare-shutdown`, toute mutation HTTP (hors `prepare-shutdown`, `resume`, `logout`) retourne `503` jusqu'à `POST /api/system/resume`.
- [ ] Derrière `X-Forwarded-Proto: https`, `login`, `logout` et `family/switch` positionnent tous le flag `Secure` sur `Set-Cookie`.
- [ ] Après `POST /api/family/switch/{target_user_id}`, l'ancien jeton de session est révoqué en base (`401` s'il est rejoué), et `POST /api/family/link` refuse un 13e membre (`400`).
- [x] Après `POST /api/system/offline-mode` (`{"offline": true}`), `GET /api/config` expose `"offline_mode": true` sans interroger OpenRouter, tout appel vers un fournisseur IA/Web/OCR/Audio externe échoue en `0 ms` avec `HTTP 503` (`code = "OFFLINE_MODE"`), et `{"offline": false}` restaure le fonctionnement en ligne et relance les jobs Cours mis en pause.
- [x] `/api/admin/usage/*` retourne `401` sans session, `403` pour un non-admin, et `200` pour un admin avec filtres, tris multi-colonnes, conversion EUR (`ai_models.yaml`) et échappement CSV anti-formule.
