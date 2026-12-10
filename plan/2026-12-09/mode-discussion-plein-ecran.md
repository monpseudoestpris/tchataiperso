# Mode Discussion Plein Écran (Focus + Micro SVG animé)

- **Créé le** : 2026-12-09
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Ajouter dans la partie tchat un **mode discussion plein écran** inspiré du mode Jarvis :
- Affichage plein écran épuré mettant en valeur uniquement le fil de conversation écrit en **gros caractères** (avec réglage de taille `A-` / `A+` et rendu Markdown/KaTeX complet).
- **Bouton micro SVG animé** inspiré de Jarvis (anneaux orbitaux SVG, balayage radar, ondes sonar, égaliseur réactif au niveau audio réel du micro via `AnalyserNode`) permettant de parler pour répondre directement dans la conversation (via `transcribeAudio` existant).
- Saisie clavier discrète en complément, lecture vocale optionnelle des réponses, raccourcis clavier (`Espace` pour parler, `Échap` pour fermer), compatibilité 12 thèmes clair/sombre et `prefers-reduced-motion`.

## 2. Décisions Validées (One-Way Doors)
- Aucune One-Way Door (aucun changement de schéma DB, d'API backend ou de contrat existant). Tout repose sur les routes existantes (`transcribeAudio`, `send`, `stopCurrentStream`, TTS).

## 3. Découpage & Suivi des Tranches

- [x] **T1 — Cœur SVG animé (`FocusMicReactor`) + styles CSS Modules**
  `[Two-Way] · [Static] · [~280 lines / 2 files] · [Seams checked: N/A]`
  - `frontend/components/focus-mic-reactor.tsx` + `frontend/components/chat-focus-discussion-modal.module.css`.

- [x] **T2 — Modale `ChatFocusDiscussionModal` + intégration `chat-app.tsx` + tests**
  `[Two-Way] · [Runtime] · [~360 lines / 3 files] · [Seams checked: Yes]`
  - `frontend/components/chat-focus-discussion-modal.tsx`, intégration dans `frontend/components/chat-app.tsx`, test `frontend/tests/focus-discussion-ui.test.mjs`.

## 4. Journal de Preuves
- `npx tsc --noEmit` : **0 erreur**.
- `npx eslint components/focus-mic-reactor.tsx components/chat-focus-discussion-modal.tsx` : **0 erreur, 0 warning**.
- `node --test tests/focus-discussion-ui.test.mjs tests/spatial-23c-ui.test.mjs` : **8/8 pass**.
- Build Docker `clair-web` + redémarrage stack locale (`./scripts/compose.sh --lan up -d --build`).

## 5. Prochaine Tranche
Aucune — toutes les tranches sont terminées.
