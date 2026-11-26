# Plan — Suivi de Chaînes YouTube (« Mes Vidéos »), Action « Résumer & Analyser » et Correctif En-tête Finance (`Cours & Indicateurs`)

Créé le : 2026-11-26 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
1. **Suivi de chaînes YouTube dans « Mes Vidéos »** : s'abonner par nom libre (ex. *Julien Flot*), `@handle`, URL de chaîne ou URL vidéo ; bouton manuel **« Actualiser »** (sur une ou toutes les chaînes) détectant les nouveautés via le flux Atom public `feeds/videos.xml?channel_id=...`, récupérant le transcript complet et générant automatiquement l'analyse configurée par chaîne (plafond de 3 résumés IA auto par actualisation, exclusion des Shorts par défaut, gestion des Lives en cours et sous-titres en attente sur 48 h).
2. **Lecteur intégré & Repères temporels interactifs** : pastille *Nouveau / Non lu* effacée à l'ouverture, lecteur `youtube-nocookie` avec repères `[MM:SS]` / `[HH:MM:SS]` cliquables sautant au bon moment.
3. **Action « Résumer & Analyser » (`summarize_and_analyze`)** : disponible partout dans le sélecteur d'import URL, la carte d'analyse du tchat, l'import unitaire et la barre d'actions de « Mes Vidéos », ainsi qu'en action par défaut de chaîne suivie.
4. **Pilotage tchat `studio_videos`** : supporter `subscribe_channel`, `refresh_channels` et `list_channels` depuis le tchat.
5. **Correctif en-tête Finance (`3 · Cours & Indicateurs`)** : empêcher l'écrasement vertical de `.finance-hero-banner` dans `.finance-modal-body` et remplacer le badge *NON DISPONIBLE* par *Marché Spot / Indice · Hors couverture analystes actions* pour les actifs `.FOREX` / `.INDX` / `.CC` sans consensus analyste.

## 2. Décisions Validées (One-Way Doors)
- **Interface** : barre **« Chaînes suivies »** en haut de la colonne gauche de `VideoLibraryModal` (puces cliquables avec compteur non-lu, `+ Suivre`, `Actualiser`, réglage par chaîne).
- **Rattrapage initial** : sélecteur `1` (défaut) / `3` / `0` dernière(s) vidéo(s) à l'abonnement ; les plus anciennes du flux sont marquées vues dans `seen_video_ids`.
- **Actualisation** : 100 % manuelle (bouton *Actualiser* ou demande tchat explicite), plafond de 3 résumés IA automatiques par chaîne lors d'un rattrapage (le surplus est importé avec son transcript prêt).
- **Shorts & Lives** : Shorts ignorés par défaut par chaîne ; Lives en cours/à venir ignorés ; Lives tout juste terminés sans sous-titres conservés 48 h dans `pending_videos`.
- **Base de données** : migration `0036_add_youtube_channels` (table `youtube_channels` avec `UNIQUE (user_id, channel_id)` + colonnes `channel_id`, `published_at`, `is_unread` sur `saved_videos`).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Correctif En-tête Finance, Schéma DB `0036` & Action `summarize_and_analyze`** `[One-Way] · [Runtime] · [~240 lines / 6 files] · [Seams checked: Yes]`
- [x] **T2 — Module Sprout `youtube_channels.py`, Routes `/api/videos/channels*` & Tchat `studio_videos`** `[One-Way] · [Runtime] · [~420 lines / 5 files] · [Seams checked: Yes]`
- [x] **T3 — Frontend : Action `summarize_and_analyze`, `video-channels-bar.tsx`, Lecteur & Timestamps `[MM:SS]`** `[Two-Way] · [Runtime] · [~460 lines / 6 files] · [Seams checked: Yes]`
- [x] **T4 — Tests hors-ligne, Vérification Adversariale & Mise à jour Documentaire** `[Two-Way] · [Static] · [~280 lines / 5 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **T1–T4 (Backend & Frontend)** :
  - Fichiers créés : `backend/migrations/versions/0036_add_youtube_channels.py`, `backend/app/youtube_channels.py`, `frontend/components/video-channels-bar.tsx`.
  - Fichiers modifiés : `backend/app/models.py`, `backend/app/cli.py`, `backend/app/db_bootstrap.py`, `backend/app/saved_videos.py`, `backend/app/youtube.py`, `backend/app/routers/videos.py`, `backend/app/chat_studio_tools.py`, `backend/app/chat_studio_agent.py`, `backend/tests/test_videos.py`, `backend/tests/test_chat_studio_tools.py`, `frontend/lib/youtube-actions.ts`, `frontend/lib/api.ts`, `frontend/components/chat-url-attach-modal.tsx`, `frontend/components/chat-attachment-analysis.tsx`, `frontend/components/video-library-modal.tsx`, `frontend/components/video-library-modal.module.css`, `frontend/components/finance-modal.tsx`, `frontend/components/chat-app.tsx`, `frontend/app/editorial-finance.css`, `frontend/app/globals.css`, `frontend/tests/youtube-actions.test.mjs`, `GLOSSARY.md`.
  - `cd backend && HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 .venv/bin/python -m pytest -q` → **PASS** (`717 passed, 0 failed`).
  - `cd frontend && npm run typecheck` → **PASS** (`0 error`).
  - `cd frontend && npx eslint lib/youtube-actions.ts lib/api.ts components/video-channels-bar.tsx components/video-library-modal.tsx components/chat-url-attach-modal.tsx components/chat-attachment-analysis.tsx --max-warnings 0` → **PASS** (`0 error, 0 warning`).
  - `cd frontend && npx eslint components/finance-modal.tsx` (`19 problems`, inchangé vs baseline) et `npx eslint components/chat-app.tsx` (`25 problems`, inchangé vs baseline).
  - `cd frontend && npm test` → **PASS** (`48 passed, 0 failed`).
  - `cd frontend && npm run build` → **PASS** (`next build` Turbopack OK).

## 5. Prochaine Tranche
Aucune (plan terminé).
