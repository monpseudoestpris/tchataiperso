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
| Pièces jointes | `POST /api/attachments`, `POST /api/attachments/url`, `GET .../extraction`, `GET .../file`, `DELETE /api/attachments/{id}` | Limite `max_upload_mb` (images ≤ 8 Mo) ; OCR hybride Option A (`vertex_ocr.py` `google/gemini-3.8-flash` prioritaire quand Google Cloud est actif, sinon Mistral OCR) ; `nosniff` + CSP sandbox sur `image/svg+xml` ; refus `409` si rattachée à un message. |
| Thèmes / Topics | CRUD `/api/topics*`, `.../conversations/{cid}`, `.../memories*`, `.../events`, `.../resources*` | Regroupe conversations, ressources et mémoire de projet par espace thématique. |
| Équipes d'agents | `POST /api/agent-teams/generate-persona`, CRUD `/api/agent-teams*`, `/api/agent-teams/personas*` | Définit personas et équipes (presets Vertex AI `google/gemini-4-*`) invoquées dans le tchat. |
| Rapports Recherche | `POST /api/[conversations/{id}/]{deep-search,learn}/plan`, CRUD/HTML/Slides `/api/{deep-search,learn}/reports*`, `GET /api/messages/{id}/{html,slides}` | Moteur par défaut `DEEP_SEARCH_ENGINE=pipeline` (`gemini-4-argon` plan, `gemini-3.8-flash` synthèse, `gemini-4-neon` audit ; `sonar` et `google/deep-research-*` sur sélection) ; exports inline sous `INLINE_HTML_SANDBOX_CSP`. |
| Voix & Focus | `POST /api/voice/tts` (texte ≤ 25 000 car.), `POST /api/voice/transcribe` (audio ≤ 15 Mo) | Google TTS & STT `auto` (`mistral` direct → `google` Vertex AI → repli `voxtral_openrouter`) ; résumé auto via `summary_model = "google/gemini-3.5-flash-lite"`. |
| Jarvis (`ADR-0010`) | `GET /api/jarvis/state`, `POST /api/jarvis/{tasks,reminders}/{id}/{ack,dismiss}`, `DELETE /api/jarvis/notes/{id}`, `POST/DELETE /api/jarvis/webhooks*`, `POST /api/conversations/{id}/jarvis` | Boucle vocale/texte SSE sous verrou `claim()`, audio ≤ 15 Mo côté backend, gestion notes/rappels/webhooks. |

## 3. Règles Métier & Cas Limites

- **Concurrence par conversation** : un seul stream `messages` ou `jarvis` actif à la fois par `(user_id, conversation_id)` ; toute requête concurrente échoue immédiatement en `409`.
- **Sortie Site HTML (`chat_sites`)** : synthétise le tour ou la discussion sans inclure de transcription cachée ; réutilise l'instantané existant à contenu/périmètre identiques ; en cas de réponse tronquée, tente une seule régénération compacte (jamais de fermeture artificielle de balises) ; en cas d'échec, rien n'est persisté.
- **Coupures fournisseur** : si le modèle termine sur `RECITATION`, `content_filter` ou `length`, un avis explicite est ajouté en fin de flux (`_truncation_notice`).
- **Contexte & mémoire automatique** : si `auto_memory_enabled` est actif, `process_memory_turn` et `process_topic_turn` extraient des faits en fin de tour sans bloquer la réponse principale.
- **Filtrage des outils IA par modules actifs** : `detect_studio_tool_domains`, `parse_explicit_slash_command` et `messages.py` excluent les domaines d'outils, commandes `/outil` et recherches financières automatiques (`use_finance_tools`, `process_message_finance_inquiries`) correspondant aux `user.disabled_modules` de l'utilisateur courant, tout en conservant actifs les outils cœur (mémoire, compétences, espaces, vocal/Jarvis).
- **Épinglage** : les conversations épinglées apparaissent dans une section dédiée en tête de barre latérale (et en tête dans les vues Thèmes/Espaces) sans altérer leur horodatage `updated_at`.
- **Schémas scientifiques & exercices interactifs inline (`ChatDiagramBlock` & `ChatExerciseBlock`)** : prise en charge dans le flux Markdown (Tchat principal, Mode Discussion Plein Écran, Jarvis, Arène, DeepSearch/Learn, `MathMarkdown`, Studio Cours) des **14 moteurs vectoriels** : ```` ```clair-lewis ````, ```` ```clair-molecule ````, ```` ```clair-plot ```` (AST pur TS sans `eval`/`new Function`), ```` ```clair-circuit ```` (IEC/ANSI), ```` ```clair-geometry ```` (1:1 exact), ```` ```clair-variation ```` (tableaux de signes, variations & avancement chimique), ```` ```clair-interval ```` (intervalles réels sur droite graduée $\mathbb{R}$, crochets `[`/`]`, compréhension $\{x \in \mathbb{R} \mid \dots\}$, $I \cap J$ & $I \cup J$), ```` ```clair-graph ```` (graphes pondérés, arbres de probabilités, Markov), ```` ```clair-geo3d ```` (géométrie 3D interactive SVG avec rotation souris/tactile), ```` ```clair-mechanics ```` (bilan des forces, plan incliné, pendule, ressort, projectile, poulie, niveaux d'énergie), ```` ```clair-optics ```` (lentilles convergentes/divergentes 3 rayons exacts & dioptre Snell-Descartes), ```` ```clair-stats ```` (boxplots, histogrammes, nuages + régression linéaire, loi normale avec aire $P$), ```` ```mermaid ```` (`securityLevel: "strict"`) et ```` ```clair-svg ```` (anti-XSS), plus le bloc exercice interactif ```` ```clair-exercise ```` (`ChatExerciseBlock` via `ChatInteractiveBlock` : indices 1→2→3, vérification `/api/flashback/stem/grade-inline`, sauvegarde 1-clic `/api/flashback/stem/save-from-chat`) et `katex/contrib/mhchem` (`\ce{...}`, `\pu{...}`). Tous exclus de `extractCanvasFiles` hors `path="..."`. Les commandes `/illustration`, `/nb3` et `/planche` génèrent une planche Nano Banana 3 HD inline (`auto_open=False`).

## 4. Critères d'Acceptation Vérifiables

- [ ] Accéder à une conversation, pièce jointe, mémoire, skill ou rapport d'un autre utilisateur retourne `404`.
- [ ] Envoyer deux requêtes simultanées sur `POST /api/conversations/{id}/messages` retourne `409` sur la seconde.
- [ ] `PATCH /api/conversations/{id}` avec uniquement `{"is_pinned": true}` conserve `updated_at` inchangé et place la conversation en tête de `GET /api/conversations`.
- [ ] `DELETE /api/attachments/{id}` sur une pièce jointe liée à un message retourne `409`.
- [ ] `POST /api/voice/tts` avec > 25 000 caractères ou `POST /api/voice/transcribe` / `jarvis` avec audio > 15 Mo est rejeté (`400`/`413`).
- [ ] Les endpoints HTML inline (`conversations/{id}/html`, `messages/{id}/html`, `reports/{id}/html`) renvoient `Content-Security-Policy` avec `sandbox`.
- [x] Un bloc `clair-lewis`, `clair-molecule`, `clair-plot`, `mermaid` ou `clair-svg` incomplet pendant le streaming affiche un état d'attente stable puis s'hydrate en SVG à la fermeture sans déclencher Code Canvas (hors `path="..."`).
- [x] Un bloc `clair-svg` contenant `<script>`, `onload=...`, `<foreignObject>` ou `href="javascript:..."` est purgé de tout vecteur XSS avant insertion ; `clair-plot` n'utilise ni `eval` ni `new Function`.
- [x] Une demande courante de schéma de Lewis ou de courbe mathématique ne déclenche aucun appel image payant `_IMAGES_RE`.
- [x] Un bloc `clair-circuit` soude les bornes sur la grille, place automatiquement un point de jonction `•` sur tout nœud de degré $\ge 3$, et sépare les flèches $i$/$u$ du libellé du dipôle.
- [x] Un bloc `clair-geometry` conserve un ratio orthonormé 1:1 strict, calcule exactement `project`, `midpoint`, `intersect_lines`, `rotate` et `circumcircle`, et oriente les carrés d'angle droit et arcs d'angles.
