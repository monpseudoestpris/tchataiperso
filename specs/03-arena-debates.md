# 03 — Arène de Réflexion (Débats Multi-Modèles)

> Périmètre : `routers/arena.py`, `arena_engine.py`, `arena_jobs.py`, `arena_models.py`, proxy SSE `frontend/app/api/arena/debates/[id]/events/route.ts`.

## 1. Modèles de Données (PostgreSQL, `arena_models.py`)

Toutes les tables sont cloisonnées par `user_id` (`ON DELETE CASCADE`) :
- `arena_panels` (`ArenaPanel`) : panels de modèles sauvegardés par l'utilisateur.
- `arena_debates` (`ArenaDebate`) : sujet, pièces jointes/images pré-analysées, configuration des sièges (`seats`), nombre de tours, statut, colonnes scalaires héritées `verdict_*` (maintenues en dual-write rétrocompatible).
- `arena_turns` (`ArenaTurn`) : contributions par `(debate_id, round_number, seat_id)` incluant `content` (public), `thinking` (privé) et badge de position (`initial`, `maintains`, `adjusts`, `concedes`).
- `arena_verdicts` (`ArenaVerdict`) : historique multi-verdicts par débat (`judge_model`, effort, `content`, `thinking`, `created_at`), consultables par onglets et supprimables individuellement.

## 2. Contrats d'Endpoints (tous `current_user` + `user_id`)

| Catégorie | Méthode & Chemin | Rôle |
| --- | --- | --- |
| Entrées & Presets | `POST /api/arena/extract-file` | Extrait documents/code (≤ 20 Mo) ou images PNG/JPEG/WebP (≤ 8 Mo) avec pré-analyse OCR + Vision. |
| Entrées & Presets | `GET /api/arena/presets`, `GET/POST/DELETE /api/arena/panels[/{id}]` | Liste les presets intégrés et gère les panels personnalisés. |
| Débats & Sièges | `GET/POST /api/arena/debates`, `GET/DELETE /api/arena/debates/{id}` | CRUD des débats. |
| Débats & Sièges | `PUT /api/arena/debates/{id}/seats` | Modifie dynamiquement les 2 à 6 intervenants en cours de débat ou après verdict. |
| Multi-verdicts | `DELETE /api/arena/debates/{id}/verdicts/{verdict_id}` | Supprime un verdict précis et resynchronise le dernier verdict actif. |
| Exécution async | `POST /api/arena/debates/{id}/jobs/rounds` (`202`), `.../jobs/verdict` (`202`), `.../jobs/stop`, `GET .../events` (SSE) | Lance un ou plusieurs tours ou un verdict en tâche de fond ; flux SSE ré-attachable avec snapshot initial. |
| Exécution directe | `POST /api/arena/debates/{id}/round`, `.../verdict` | Exécution SSE synchrone directe (conservée en parallèle des jobs). |
| Passerelles | `POST /api/arena/debates/{id}/export-brain`, `.../continue-chat` (`201`) | Exporte la synthèse vers le Deuxième Cerveau ou ouvre une conversation de suivi. |

## 3. Règles Métier & Cas Limites

- **Dimensionnement** : de **2 à 6 sièges** par débat ; jusqu'à **8 tours (rounds)** maximum.
- **Protocole anti-complaisance (`arena_engine.py`)** :
  - **Round 1 à l'aveugle** : chaque modèle répond indépendamment sans voir les autres.
  - **Rounds 2..N** : critiques croisées exposant uniquement les réponses publiques (`content`), **jamais** les traces `thinking` des autres modèles. Chaque tour produit un badge de posture (`initial | maintains | adjusts | concedes`).
- **Support multimodal & pré-analyse systématique** :
  - Images PNG/JPEG/WebP ≤ 8 Mo validées via PIL (protection anti-decompression-bomb), normalisées JPEG 2048 px sans EXIF ; seuls les data URI `data:image/(jpeg|png|webp);base64,...` sont acceptés (zéro SVG, zéro URL externe).
  - À l'upload (`/extract-file`), toute image passe en parallèle par **Mistral OCR** (si `MISTRAL_API_KEY` active) et le **modèle Vision** (`VISION_MODEL` ou `default_model`) pour générer un relevé texte combiné (`### Transcription OCR` + `### Description visuelle (Vision)`) transmis à tous les intervenants et Juges, en complément de `image_url` pour les modèles compatibles vision.
- **Multi-verdicts** : le Juge (modèle et effort au choix) peut être invoqué plusieurs fois sur un même débat ; chaque verdict est stocké dans `arena_verdicts` avec dual-write vers `ArenaDebate.verdict_*`.
- **Jobs persistants en mémoire** : `arena_jobs.py` conserve l'état d'exécution en RAM (mono-processus), permet de se ré-attacher au stream via `GET .../events`, et met proprement les débats actifs en statut `paused` lors d'une annulation ou d'un `POST /api/system/prepare-shutdown`.

## 4. Critères d'Acceptation Vérifiables

- [ ] Créer un débat ou mettre à jour `/seats` avec `< 2` ou `> 6` intervenants est rejeté (`400`/`422`).
- [ ] En Round 1, aucun prompt d'intervenant ne contient la réponse d'un autre siège ; en Round ≥ 2, aucun prompt ne contient le champ `thinking` d'un autre siège.
- [ ] L'upload d'un SVG ou d'une image > 8 Mo sur `POST /api/arena/extract-file` est rejeté (`400`/`413`).
- [ ] Lancer deux verdicts avec deux Juges différents crée 2 entrées distinctes dans `arena_verdicts`, supprimables indépendamment via `DELETE .../verdicts/{verdict_id}`.
- [ ] `POST .../jobs/rounds` retourne `202` et `GET .../events` émet immédiatement un snapshot d'état puis les événements temps réel.
