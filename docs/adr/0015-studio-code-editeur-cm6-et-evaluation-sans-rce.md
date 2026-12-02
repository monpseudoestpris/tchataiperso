# ADR-0015 — Studio Code (`/studio/code`) : Éditeur CodeMirror 6, Tables Dédiées et Évaluation Sans RCE

- **Statut** : Accepté
- **Date** : 2026-11-29

## Contexte
cLAIr dispose déjà de studios autonomes (`ADR-0011`), d'un Studio Cours & Révision (`ADR-0013`) et d'un Studio Langues (`ADR-0014`) avec répétition espacée SM-2 neutre (`backend/app/srs.py`). Le besoin est d'offrir un studio dédié à l'apprentissage de langages informatiques et de technologies (Python, TypeScript, Rust, Go, SQL, Docker, React, FastAPI, etc.) articulé autour d'un atelier split-view : l'agent propose et corrige des exercices progressifs (`L1..L5`), tandis que l'utilisateur code dans un éditeur avec coloration syntaxique des mots-clés.

## Décisions
1. **Studio autonome `/studio/code` et tables dédiées** : cinq tables propres en module *Sprout* (`backend/app/code_models.py`, migration `0042_add_code_studio.py`) — `code_profiles`, `code_exercises`, `code_submissions`, `code_cards`, `code_lessons` — toutes isolées par `user_id`. Réutilisation directe de `backend/app/srs.py` pour les flashcards SM-2.
2. **Éditeur CodeMirror 6** : adoption de `@codemirror/view`, `@codemirror/state`, `@codemirror/language`, `@codemirror/commands` et des packs de langages légers. Ce choix offre une empreinte réseau modérée (~50–80 KB gzippé), un rendu natif React 19 / Next.js 16 sans WebWorkers lourds, une synchronisation directe avec les thèmes clair/sombre de cLAIr et des décorations inline pour afficher les annotations de revue ligne par ligne.
3. **Zéro exécution de code côté serveur (prévention RCE)** : le backend `clair-api` n'exécute jamais de code soumis par l'utilisateur. En V1, la validation repose sur une évaluation IA structurée (JSON strict validé Pydantic) compatible avec tous les langages et technologies (y compris compilés ou déclaratifs : Rust, Go, Docker, SQL, Kubernetes). L'exécution réelle en V2 se fera exclusivement côté navigateur dans un environnement isolé (Web Worker / `iframe sandbox` / WASM).

## Conséquences
- **Positives** : surface d'attaque serveur nulle sur le code utilisateur ; prise en charge immédiate d'une quinzaine de langages/technos plus toute techno libre ; composant `CodeEditor` réutilisable dans d'autres modules (ex. `code-canvas.tsx`).
- **Compromis** : la vérification V1 dépend de la qualité d'analyse du LLM (complétée par un repli déterministe hors-ligne pour les tests et environnements sans clé).
