# Plan — Option « Récupérer les X dernières vidéos » sur les Chaînes YouTube Suivies

Créé le : 2026-11-27 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Permettre à l'utilisateur, sur n'importe quelle **chaîne YouTube déjà suivie** (ainsi qu'à l'abonnement initial et depuis le tchat), de **récupérer à la demande les `X` dernières vidéos** (`X` de `1` à `20`, ou `0` à `20` lors de l'abonnement), même si ces vidéos figuraient déjà dans `seen_video_ids`, en complétant au-delà des 15 entrées RSS via l'onglet `/videos` si besoin, et sans dupliquer ni régénérer les résumés des vidéos déjà présentes dans `SavedVideo`.

## 2. Décisions Validées
- Plafond `MAX_BACKFILL_VIDEOS = 20` par opération pour maîtriser latence et budget tokens.
- Économie de tokens : toute vidéo figurant déjà dans `SavedVideo` avec un résumé non vide conserve son résumé et son statut de lecture existant.
- Route dédiée : `POST /api/videos/channels/{channel_db_id}/backfill` + extension tchat `studio_videos(operation="backfill_channel")`.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Backend : `backfill_youtube_channel_videos`, complément `/videos`, `/backfill` & tchat** `[Two-Way] · [Runtime] · [~140 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2 — Frontend : UI `VideoChannelsBar`, `api.ts`, tests & vérification** `[Two-Way] · [Runtime] · [~130 lines / 4 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- Fichiers modifiés : `backend/app/youtube_channels.py`, `backend/app/routers/videos.py`, `backend/app/chat_studio_tools.py`, `backend/app/chat_studio_agent.py`, `backend/tests/test_videos.py`, `backend/tests/test_chat_studio_tools.py`, `frontend/lib/api.ts`, `frontend/components/video-channels-bar.tsx`, `frontend/components/video-library-modal.module.css`, `frontend/components/chat-app.tsx`, `GLOSSARY.md`.
- `cd backend && HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest -q tests/test_videos.py tests/test_chat_studio_tools.py tests/test_youtube.py` → **PASS** (`24 passed, 0 failed`).
- `cd frontend && npm run typecheck` → **PASS** (`0 error`).
- `cd frontend && npx eslint lib/api.ts components/video-channels-bar.tsx components/video-library-modal.tsx --max-warnings 0` → **PASS** (`0 error, 0 warning`).
- `cd frontend && npm test` → **PASS** (`48 passed, 0 failed`).
- `cd frontend && npm run build` → **PASS** (`next build` Turbopack OK).

## 5. Prochaine Tranche
Aucune (plan terminé).
