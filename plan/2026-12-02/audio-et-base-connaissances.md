# Plan — Audio Temps Réel / Enregistré & Base de Connaissances par Thèmes (`/studio/notes`)

- **Créé le** : 2026-12-02
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter au composant **Deuxième Cerveau** (`/studio/notes`) :
1. **Audio temps réel et audio enregistré** :
   - Enregistrement micro en direct avec transcription **temps réel** (Web Speech API) + enregistrement audio simultané (`MediaRecorder`) réécoutable et transcriptible haute fidélité via Mistral Voxtral / Gemini Audio (`transcribe_audio`).
   - Import et pièce jointe de fichiers audio enregistrés (`.mp3`, `.wav`, `.m4a`, `.ogg`, `.webm`, `.flac`) avec sauvegarde souveraine dans `<vault>/assets/`, transcription automatique et lecteur `<audio controls>` intégré dans `BrainDocStack` (y compris en mode Côte à côte).
2. **Extraction à la demande de connaissances & enseignements dans une base classée par thèmes consultable** :
   - Extraction IA à la demande (par note ou par dossier) via `google/gemini-4-hydrogen` (+ repli déterministe hors-ligne) avec nettoyage `sanitize_brain_text`.
   - Stockage SQLite isolé par `user_id` (`brain_knowledge_items`) + miroir souverain `<vault>/knowledge/base.json`.
   - Vue dédiée **Connaissances** consultable par thèmes, nature (`enseignement`, `concept`, `principe`, `methode`, `chiffre_cle`, `attention`), recherche, épinglage et navigation vers la note source.

## 2. Décisions Validées (One-Way Doors)
- Réutilisation du pipeline STT existant (`backend/app/voice.py:transcribe_audio`, Mistral Voxtral prioritaire + Gemini Audio fallback) et du LLM principal `google/gemini-4-hydrogen` (`reasoning_effort="low"`), zéro IA locale.
- Table `brain_knowledge_items` dans `brain_index.sqlite3` (auto-DDL `CREATE TABLE IF NOT EXISTS` isolée par `user_id`), miroir JSON souverain `<vault>/knowledge/base.json`.
- Architecture Sprout stricte (`brain_knowledge.py`, `brain-audio-recorder.tsx`, `brain-knowledge-view.tsx`) afin de maintenir `brain-studio.tsx` `< 1450` lignes.

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Backend Audio Enregistré & Base de Connaissances (`brain_io.py`, `brain_knowledge.py`, `routers/brain.py`, `brain_vault.py`)**
  `[Two-Way] · [Runtime] · [~420 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2 — Frontend Audio Temps Réel / Enregistré & Lecteur Audio (`brain-audio-recorder.tsx`, `brain-capture-modal.tsx`, `brain-doc-stack.tsx`, `brain-api.ts`)**
  `[Two-Way] · [Runtime] · [~340 lines / 4 files] · [Seams checked: Yes]`
- [x] **T3 — Frontend Base de Connaissances par Thèmes & Intégration (`brain-knowledge-view.tsx`, `brain-studio.tsx`, `brain-studio.module.css`)**
  `[Two-Way] · [Runtime] · [~380 lines / 3 files] · [Seams checked: Yes]`
- [x] **T4 — Tests (Backend `pytest` + Frontend `node --test`) & Vérification Complète (`typecheck`, `eslint`, `next build`)**
  `[Two-Way] · [Runtime] · [~160 lines / 2 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **T1–T4 vérifiés le 2026-12-02** :
  - `backend/app/brain_knowledge.py` (table `brain_knowledge_items`, miroir `<vault>/knowledge/base.json`, extraction IA `google/gemini-4-hydrogen` + repli hors-ligne, filtrage thèmes/nature/recherche, isolation stricte `user_id`).
  - `backend/app/brain_io.py` + `backend/app/brain_vault.py` + `backend/app/routers/brain.py` (audio `.mp3/.wav/.m4a/.ogg/.webm/.flac` transcrit via `transcribe_audio`, 4 routes `/api/brain/knowledge*`).
  - `frontend/components/brain-audio-recorder.tsx`, `brain-capture-modal.tsx`, `brain-doc-stack.tsx`, `brain-knowledge-view.tsx`, `brain-studio.tsx`, `brain-studio.module.css`, `frontend/lib/brain-api.ts`.
  - `npm --prefix frontend test` → **113 passed, 0 failed**.
  - `npm --prefix frontend run typecheck` → **0 error**.
  - `eslint --max-warnings 0` sur tous les fichiers touchés → **0 error, 0 warning**.
  - `npm --prefix frontend run build` → **PASS**.

## 5. Prochaine Tranche
Aucune — plan terminé.
