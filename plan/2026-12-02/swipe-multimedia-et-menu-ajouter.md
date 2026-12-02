# Swipe Gauche/Droite Universel Multi-Médias & Menu « + Ajouter » Explicite (`/studio/notes`)

- **Créé le** : 2026-12-02
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Dans le **Deuxième Cerveau** (`/studio/notes`), lorsqu'une note contient plusieurs ressources attachées :
1. **Navigation gauche/droite universelle par swipe** : passer d'un document à l'autre en swipant à gauche ou à droite (tactile avec retour visuel `translate3d`, glisser souris sur ordinateur, balayage horizontal à deux doigts sur pavé tactile `wheel deltaX`, flèches latérales `<` / `>` sur la scène et touches `←` / `→`), **quel que soit le type de média** : vidéo YouTube (aperçu natif glissable avant lecture pour éviter le piégeage des événements par l'`<iframe>` cross-origin + bascule lecteur 1-clic et retour `Aperçu glissable`), fichier vidéo local (`.mp4`, `.webm`, `.mov`, `.m4v`, `.ogv`), son/audio (`.mp3`, `.wav`, `.m4a`, `.ogg`, `.flac`, micro), PDF, image, croquis manuscrit ou lien web.
2. **Menu explicite sur « + Ajouter »** : remplacer l'ouverture brute de l'explorateur de fichiers sur le bouton `+ Ajouter` (dans `BrainDocStack` et dans `BrainDocInlineStrip`) par un menu déroulant clair rendu en portail (`createPortal`) recalé dans le viewport proposant explicitement quoi ajouter :
   - **Vidéo YouTube** · **Fichier vidéo** · **Son — Micro en direct** · **Son — Fichier audio** · **Document (PDF, Word, Texte)** · **Image ou Photo** · **Lien Web / Article** · **Croquis / Note manuscrite**.

## 2. Décisions Validées (One-Way Doors)
- Aucune *One-Way Door* : zéro migration SQL, conservation intégrale des routes `/api/brain/*` et du format Markdown + YAML frontmatter (`attachments`), respect strict d'`ADR-0006` (zéro `allow-same-origin` sur iframe sandboxée) et du plafond `< 1450` lignes sur `brain-studio.tsx` (`1437` lignes).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Support backend des fichiers vidéo locaux & MIME vidéo/audio**
  `[Two-Way] · [Runtime] · [~75 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — Menu « + Ajouter » multi-médias & Carrousel Swipe gauche/droite universel**
  `[Two-Way] · [Runtime] · [~280 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- **Fichiers impactés** :
  - `backend/app/brain_io.py`, `backend/app/routers/brain.py`, `backend/tests/test_brain_knowledge_audio.py`
  - `frontend/components/brain-insert-menu.tsx`, `frontend/components/brain-doc-stack.tsx`, `frontend/components/brain-studio.tsx`, `frontend/components/brain-capture-modal.tsx`, `frontend/components/brain-studio.module.css`, `frontend/tests/brain-studio.test.mjs`
- **Commandes exécutées** :
  - `backend/.venv/bin/python -m pytest -o pythonpath=backend -k brain backend/tests -q -p no:logging` → **`27 passed, 0 failed`**
  - `npm --prefix frontend run typecheck` → **`0 error`**
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/components/brain-doc-stack.tsx frontend/components/brain-insert-menu.tsx frontend/components/brain-studio.tsx frontend/components/brain-capture-modal.tsx --max-warnings 0` → **`0 error, 0 warning`**
  - `node --test frontend/tests/brain-studio.test.mjs` → **`7/7 passed`**
  - `npm --prefix frontend test` → **`126/126 passed, 0 failed`**

## 5. Prochaine Tranche
Aucune — plan terminé.
