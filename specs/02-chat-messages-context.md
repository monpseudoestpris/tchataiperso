# 02 — Tchat, Contexte, Recherche, Voix & Jarvis

> Périmètre : `routers/conversations.py`, `messages.py`, `memories.py`, `skills.py`, `attachments.py`, `topics.py`, `agent_teams.py`, `research_reports.py`, `voice.py`, `jarvis.py` et services associés (`context.py`, `chat_site.py`, `deep_search.py`, `voice.py`, `jarvis.py`).

## 1. Modèles de Données (PostgreSQL)

- **Tchat & sorties** : `conversations` (`user_id`, `title`, `model`, `is_pinned`, `topic_id`, `summary`, `updated_at`), `messages` (`conversation_id`, `role`, `content`, `thinking`, `metadata`), `chat_sites` (instantanés HTML éditoriaux privés liés à la conversation, supprimés en cascade).
- **Contexte & pièces jointes** : `memories` (souvenirs personnels), `skills` & `conversation_skills` (compétences réutilisables), `attachments` (fichiers/URLs extraits), `conversation_visual_docs` (lien vers documents visuels).
- **Espaces & recherche** : `topic_spaces`, `topic_resources`, `topic_memories`, `topic_events` ; `deep_search_reports`, `learn_reports` ; `agent_teams`, `agent_personas`.
- **Jarvis** : `jarvis_notes`, `jarvis_reminders`, `jarvis_webhooks`.

## 2. Contrats d'Endpoints (tous `current_user` + isolation `user_id`)

| Sous-domaine | Endpoints principaux | Comportement clé |
| --- | --- | --- |
| Conversations | `GET/POST /api/conversations`, `GET/PATCH/DELETE /api/conversations/{id}` | Tri `is_pinned DESC, updated_at DESC`. Un `PATCH` d'épinglage seul ne modifie pas `updated_at`. |
| Classification & Export | `POST /api/conversations/{id}/classify`, `.../classify-all`, `GET .../html`, `.../slides`, `.../sites[/{site_id}]`, `POST .../study` | Rendu HTML/Slides inline protégé par `INLINE_HTML_SANDBOX_CSP` + `inject_sandbox_storage_shim` (hors `download=True`). |
| Messages (SSE) | `POST /api/conversations/{id}/messages` | Flux SSE sous verrou `claim()` (`409` si stream actif). Orchestre tchat standard, slash commands, Deep Search, Mode Apprendre, Multi-Agents, outils Studio/Finance, recherche web, compression contexte. |
| Mémoires & Skills | `GET/POST/DELETE /api/memories*`, CRUD `/api/skills*`, `POST /api/skills/improve`, `GET/PATCH /api/conversations/{id}/skills` | Plafond 100 souvenirs/utilisateur ; plafonds `MAX_SKILL_COUNT` et `MAX_SKILL_CONTEXT_CHARS`. |
| Pièces jointes | `POST /api/attachments`, `POST /api/attachments/url`, `GET .../extraction`, `GET .../file`, `DELETE /api/attachments/{id}` | Limite `max_upload_mb` (images ≤ 8 Mo) ; `nosniff` + CSP sandbox sur `image/svg+xml` ; refus `409` si rattachée à un message. |
| Thèmes / Topics | CRUD `/api/topics*`, `.../conversations/{cid}`, `.../memories*`, `.../events`, `.../resources*` | Regroupe conversations, ressources et mémoire de projet par espace thématique. |
| Équipes d'agents | `POST /api/agent-teams/generate-persona`, CRUD `/api/agent-teams*`, `/api/agent-teams/personas*` | Définit personas et équipes (débat, contradictoire, synthèse) invoquées dans le tchat. |
| Rapports Recherche | `POST /api/[conversations/{id}/]{deep-search,learn}/plan`, CRUD/HTML/Slides `/api/{deep-search,learn}/reports*`, `GET /api/messages/{id}/{html,slides}` | Plans validés puis exécution multi-étapes ; exports inline sous `INLINE_HTML_SANDBOX_CSP`. |
| Voix & Focus | `POST /api/voice/tts` (texte ≤ 25 000 car.), `POST /api/voice/transcribe` (audio ≤ 15 Mo) | Google TTS & Voxtral/Google STT ; utilisé par le mode discussion plein écran (`ChatFocusDiscussionModal`). |
| Jarvis (`ADR-0010`) | `GET /api/jarvis/state`, `POST /api/jarvis/{tasks,reminders}/{id}/{ack,dismiss}`, `DELETE /api/jarvis/notes/{id}`, `POST/DELETE /api/jarvis/webhooks*`, `POST /api/conversations/{id}/jarvis` | Boucle vocale/texte SSE sous verrou `claim()`, audio ≤ 15 Mo côté backend, gestion notes/rappels/webhooks. |

## 3. Règles Métier & Cas Limites

- **Concurrence par conversation** : un seul stream `messages` ou `jarvis` actif à la fois par `(user_id, conversation_id)` ; toute requête concurrente échoue immédiatement en `409`.
- **Sortie Site HTML (`chat_sites`)** : synthétise le tour ou la discussion sans inclure de transcription cachée ; réutilise l'instantané existant à contenu/périmètre identiques ; en cas de réponse tronquée, tente une seule régénération compacte (jamais de fermeture artificielle de balises) ; en cas d'échec, rien n'est persisté.
- **Coupures fournisseur** : si le modèle termine sur `RECITATION`, `content_filter` ou `length`, un avis explicite est ajouté en fin de flux (`_truncation_notice`).
- **Contexte & mémoire automatique** : si `auto_memory_enabled` est actif, `process_memory_turn` et `process_topic_turn` extraient des faits en fin de tour sans bloquer la réponse principale.
- **Épinglage** : les conversations épinglées apparaissent dans une section dédiée en tête de barre latérale (et en tête dans les vues Thèmes/Espaces) sans altérer leur horodatage `updated_at`.

## 4. Critères d'Acceptation Vérifiables

- [ ] Accéder à une conversation, pièce jointe, mémoire, skill ou rapport d'un autre utilisateur retourne `404`.
- [ ] Envoyer deux requêtes simultanées sur `POST /api/conversations/{id}/messages` retourne `409` sur la seconde.
- [ ] `PATCH /api/conversations/{id}` avec uniquement `{"is_pinned": true}` conserve `updated_at` inchangé et place la conversation en tête de `GET /api/conversations`.
- [ ] `DELETE /api/attachments/{id}` sur une pièce jointe liée à un message retourne `409`.
- [ ] `POST /api/voice/tts` avec > 25 000 caractères ou `POST /api/voice/transcribe` / `jarvis` avec audio > 15 Mo est rejeté (`400`/`413`).
- [ ] Les endpoints HTML inline (`conversations/{id}/html`, `messages/{id}/html`, `reports/{id}/html`) renvoient `Content-Security-Policy` avec `sandbox`.
