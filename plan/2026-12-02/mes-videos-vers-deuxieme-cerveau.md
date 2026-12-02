# Pont Bidirectionnel « Mes Vidéos » (`SavedVideo`) ↔ « Deuxième Cerveau » (`/studio/notes`)

- **Créé le** : 2026-12-02
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Permettre d'ajouter les vidéos enregistrées dans **« Mes Vidéos »** (`SavedVideo`) vers le **Deuxième Cerveau** (`/studio/notes`) sans re-télécharger ni re-scraper YouTube (réutilisation instantanée `< 100 ms` du titre, lien, chaîne, durée, vignette, résumé/analyses IA et transcript intégral déjà persistés en base) :
1. **Depuis « Mes Vidéos » (`VideoLibraryModal` / `/studio/videos`)** : bouton **« 2ᵉ Cerveau »** sur toute vidéo permettant soit de **créer une nouvelle note** (dans `Vidéos` ou tout dossier du coffre), soit de **l'ajouter à une note existante** (recherche rapide parmi les notes du coffre), avec lien direct **« Ouvrir dans le 2ᵉ Cerveau ↗ »** (`/studio/notes?id=<note_id>`).
2. **Depuis le « Deuxième Cerveau » (`/studio/notes`)** : entrée **« Depuis Mes Vidéos »** dans le menu **`+ Ajouter`** / **`+ Insérer`** (ainsi que dans `Capture Express` et sur la `Feuille blanche`) ouvrant une modale de sélection multi-vidéos (`BrainSavedVideosModal`) permettant de cocher 1 à N vidéos de « Mes Vidéos » pour les intégrer d'un coup dans la note active (immédiatement navigables en swipe gauche/droite dans `BrainDocStack`).

## 2. Décisions Validées (One-Way Doors)
- Aucune *One-Way Door* : zéro migration SQL, isolation stricte par `user_id` (`SavedVideo.user_id == user.id` et coffre utilisateur), architecture *Sprout Pattern* (`backend/app/brain_saved_videos.py`, `frontend/components/video-send-to-brain-bar.tsx`, `frontend/components/brain-saved-videos-modal.tsx`).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Module Sprout backend `brain_saved_videos.py` & route `POST /api/brain/from-saved-videos`**
  `[Two-Way] · [Runtime] · [~220 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — UI bidirectionnelle : `VideoSendToBrainBar` dans « Mes Vidéos » & `BrainSavedVideosModal` dans le Deuxième Cerveau**
  `[Two-Way] · [Runtime] · [~340 lines / 8 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers impactés** :
  - `backend/app/brain_saved_videos.py`, `backend/app/routers/brain.py`, `backend/tests/test_brain_saved_videos.py`
  - `frontend/lib/brain-api.ts`, `frontend/components/video-send-to-brain-bar.tsx`, `frontend/components/video-library-modal.tsx`, `frontend/components/video-library-modal.module.css`, `frontend/components/brain-saved-videos-modal.tsx`, `frontend/components/brain-note-overlays.tsx`, `frontend/components/brain-insert-menu.tsx`, `frontend/components/brain-capture-modal.tsx`, `frontend/components/brain-studio.tsx`, `frontend/components/brain-studio.module.css`, `frontend/tests/brain-studio.test.mjs`
- **Commandes exécutées** :
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend -k brain backend/tests -q -p no:logging` → **`28 passed, 0 failed`**
  - `npm --prefix frontend run typecheck` → **`0 error`**
  - `frontend/node_modules/.bin/eslint ... --max-warnings 0` → **`0 error, 0 warning`**
  - `npm --prefix frontend test` → **`126 passed, 0 failed`**
  - `npm --prefix frontend run build` → **PASS**

## 5. Prochaine Tranche
Aucune — plan terminé.
