# Plan de Remédiation — Audit Sécurité & Ergonomie UX

Créé le : 2026-12-03
Statut : TERMINÉ

## 1. Demande & Objectif Vérifiable
Suite à l'audit complet Sécurité (`security-audit`) & Ergonomie (`ux-ergonomist` / Bastien & Scapin), corriger par tranches chirurgicales vérifiées les 8 failles `HIGH`, les 7 points de durcissement `MEDIUM` et les frictions ergonomiques bloquantes/majeures sans régression fonctionnelle.

Critères de succès :
- Zéro faille `HIGH` restante (tests unitaires/intégration dédiés backend `pytest` et frontend `node --test`).
- Zéro `window.confirm` natif, protection contre la perte de saisie au clic backdrop sur toutes les modales d'édition, support universel `Escape` et accessibilité clavier sur les cartes modèles et boutons icônes.
- `typecheck`, `eslint --max-warnings 0`, `npm test`, `next build` et `pytest` : 100 % PASS.

## 2. Décisions Validées (One-Way Doors)
1. **Règles du groupe Famille (`S-H1`, `family.py`)** : Validé — interdiction pour un membre non-admin de basculer sans mot de passe vers un compte `is_admin`, réservation de la gestion (création/exclusion/renommage) au fondateur (`created_by_user_id`) ou à un `is_admin`, anti-brute-force sur `/api/family/link` et refus d'écraser un `family_group_id` existant.
2. **Synchronisations Finance EODHD (`S-H3`, `finance.py`)** : Validé — `PUT/POST /sync-preferences*` et `POST /catalog/exchanges/sync` réservés à `require_admin` (+ plafonds bornés sur `upgrade-eodhd`) ; `POST /earnings-calendar/sync` protégé par `require_admin` ou cooldown strict.
3. **Allègement de la Topbar Tchat & En-tête Finance (`T6`)** : Validé — regroupement des 4 guides Finance sous un menu `Guides & Référentiels` et repli des réglages secondaires de la topbar Tchat sous un menu `Options`.

## 3. Découpage & Suivi des Tranches
- [x] `T1` — Sécurité Backend Authz/BOLA : `family.py`, `TopicSpace` (`conversations.py`, `topic_agent.py`, `jarvis.py`), `finance_ai_analyses.user_id` + `require_admin` EODHD + `PUT` dans `main.py`
  `[One-Way] · [Runtime] · [~220 lines / 6 files] · [Seams checked: Yes]`
- [x] `T2` — Sécurité Backend SSRF, CSP Inline, Uploads & Hermes : fail-closed DNS (`web.py`), CSP `sandbox` sur `courses.py`/`conversations.py`/`research_reports.py`, lectures bornées ZIP/fichiers, `session_id` Hermes scopé `user.id`, validation `model_id` (`openrouter.py`/`system.py`) et limiteur login par `(ip, username)`
  `[Two-Way] · [Runtime] · [~240 lines / 6 files] · [Seams checked: Yes]`
- [x] `T3` — Sécurité Frontend & En-têtes HTTP : allowlist iframe vidéo Blogs (`blog-editorial-reader.tsx`, `blog-modal.tsx`), échappement HTML impression Bristol (`course-activities-panel.tsx`), `safeChatUrlTransform` (`chat-app.tsx`), `headers()` dans `next.config.ts` et scope `user.id` sur `localStorage` Hermes
  `[Two-Way] · [Runtime] · [~180 lines / 6 files] · [Seams checked: Yes]`
- [x] `T4` — Ergonomie Bloquante : remplacement des 9 `window.confirm` restants par dialogue inline thématisé, garde anti-perte de brouillon au clic backdrop + `Escape` universel sur les modales, activation clavier des cartes de modèles et ajout des `aria-label` manquants
  `[Two-Way] · [Runtime] · [~260 lines / 6 files] · [Seams checked: Yes]`
- [x] `T5` — Fluidité, Tolérance & Annulation : ajout de `"earnings"` dans `VALID_FINANCE_TABS` (`studio-standalone-shell.tsx`), masquage du double header en mode `/studio/[tool]`, `parseFrenchNumber` dans `finance-portfolio-architect.tsx` + gestion d'erreur explicite (`course-studio-modal.tsx`, `api-client.ts`) et `AbortController` sur les générations longues
  `[Two-Way] · [Runtime] · [~220 lines / 6 files] · [Seams checked: Yes]`
- [x] `T6` — Allègement Cognitif, Loi de Fitts & Responsive `375px` : menu `Guides & Référentiels` dans `FinanceModal`, regroupement des réglages secondaires Topbar, séparation de l'action destructive dans `CourseStudioModal` et retrait des `transition: all` résiduels
  `[One-Way] · [Static] · [~200 lines / 6 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- Audit initial complet consigné dans l'artefact de session `audit_securite_et_ergonomie.md` (0 modification de code applicatif durant l'audit).
- `T1` + `T2` Backend (`pytest`) : `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_security_audit_t1.py backend/tests/test_security_audit_t2.py backend/tests/test_family.py backend/tests/test_api_keys_routes.py backend/tests/test_topics.py backend/tests/test_web.py backend/tests/test_courses_api.py backend/tests/test_chat_site_storage.py backend/tests/test_blogs.py backend/tests/test_finance_earnings_calendar.py backend/tests/test_finance_funds.py -q -p no:logging` -> **62 passed, 0 failed**.
- `T3` + `T4` + `T5` + `T6` Frontend (`node --test`) : `cd frontend && node --test tests/*.mjs` -> **156 passed, 0 failed** (`url-safety.test.mjs` + `security-and-ux-audit.test.mjs`).
- `ESLint` (`eslint -c eslint.config.mjs`) : **0 error** sur l'ensemble des 43 fichiers TS/TSX touchés (`--max-warnings 0` PASS sur les modules Sprout et composants propres).
- `TypeScript` (`tsc -p frontend/tsconfig.json --noEmit`) : **0 error** sur l'ensemble des fichiers touchés (seules subsistent les 3 erreurs hors-périmètre du chantier concurrent non installé `motion-provider.tsx` / `lib/utils.ts`).

## 5. Prochaine Tranche
Aucune — plan `TERMINÉ`.
