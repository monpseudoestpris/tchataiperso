# Pattern Artifact Unifié dans cLAIr (Tchat, Canvas, Mes Composants & cLAIr Pages)

Créé le : 2026-12-02 · Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Implémenter le **Pattern Artifact natif** (zéro dépendance externe abandonnée, 100 % conforme `ADR-0006`) sur les 4 surfaces de cLAIr : Tchat principal (spontané `<clair-artifact>` + explicite `En Artifact` + ponts 1-clic), Panneau Artifact (`CodeCanvas` avec versions `v1..vN`, viewports & Click-to-Edit), Mes Composants (streaming SSE `/artifact-ui/stream` + Click-to-Edit) et cLAIr Pages (`WebPageModal` avec Click-to-Edit & viewports).

## 2. Décisions Validées (One-Way Doors)
- Déclenchement spontané + explicite dans le Tchat et extension à cLAIr Pages validés par l'utilisateur.
- Stricte conformité `ADR-0006` (zéro `allow-same-origin`, `postMessage` vérifié par `event.source === iframeWin`).

## 3. Découpage & Suivi des Tranches
- [x] **T1 — Protocole `<clair-artifact>`, parseur streaming, versioning & runtime Click-to-Edit (`frontend/lib/artifacts.ts` + `backend/app/context.py`)**
  `[Two-Way] · [Runtime] · [~290 lines / 3 files] · [Seams checked: Yes]`
- [x] **T2 — Carte Artifact inline, barre d'outils Artifact (`v1..vN`, viewports, Click-to-Edit, pont cLAIr Pages) & câblage Tchat/CodeCanvas**
  `[Two-Way] · [Runtime] · [~520 lines / 5 files] · [Seams checked: Yes]`
- [x] **T3 — Atelier Artifact UI en streaming SSE dans « Mes Composants » (`dynamic_component_artifact_stream.py`, `routers/components.py`, `dynamic-component-artifact-frame.tsx`)**
  `[Two-Way] · [Runtime] · [~480 lines / 6 files] · [Seams checked: Yes]`
- [x] **T4 — Mode Click-to-Edit & Viewports dans « cLAIr Pages » (`web-page-modal.tsx`) + Tests complets BE/FE, Build & Walkthrough**
  `[Two-Way] · [Runtime] · [~190 lines / 4 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_dynamic_component_manifest.py backend/tests/test_dynamic_component_engine.py backend/tests/test_components_api.py -q -p no:logging` → **PASS (`14 passed`)**
- `npm --prefix frontend run typecheck` → **PASS (`0 error`)**
- `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs ... --max-warnings 0` → **PASS (`0 error, 0 warning`)**
- `npm --prefix frontend test` → **PASS (`128 passed, 0 failed`)**
- `npm --prefix frontend run build` → **PASS**

## 5. Prochaine Tranche
Terminé — aucune tranche restante.
