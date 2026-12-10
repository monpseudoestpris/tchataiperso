# Refonte Design « Haute Couture » & Personnalisation Avancée des Blogs Personnels

- **Créé le** : 2026-12-03
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
- **Demande utilisateur** : « les blogs persos sont moches: revois le design que ça soit ultra classe et personnalisable encore plus ».
- **Objectif vérifiable** :
  1. Remplacer l'esthétique datée (couleurs hex codées en dur, cartes arc-en-ciel, surcharge d'emojis, chrome orange rigide) par une direction artistique **presse / magazine haut de gamme** (coque alignée sur les tokens cLAIr clair/sombre + lecteur éditorial indépendant).
  2. Offrir une **personnalisation poussée, instantanée (Live Preview) et persistée en base de données par blog** (`blogs.design_config`) : 8 presets Haute Couture 1-clic, 6 surfaces papier/sombre, 12 accents raffinés + couleur personnalisée `#hex`, 5 duos typographiques (`Fraunces`, `Instrument Serif`, `Lora`, `Space Grotesk`, `JetBrains Mono`), 5 mises en page (`magazine`, `editorial`, `bento`, `newsletter`, `gallery`), 4 styles de Masthead (`journal`, `hero`, `minimal`, `split`), style de cartes (`hairline`, `elevated`, `glass`, `borderless`), arrondis, densité, taille de texte, largeur de lecture, image de couverture (URL ou recherche SearXNG), sous-titre, signature auteur, badge d'édition et interrupteurs de blocs.
  3. Rétrocompatibilité totale avec les blogs existants (`theme`, `categories`, `topic_category`) et isolation stricte `user_id`.
  4. Vérification verte : `pytest backend/tests/test_blogs.py`, `npm --prefix frontend run typecheck`, `eslint --max-warnings 0` sur les fichiers touchés, `npm --prefix frontend test` (avec tests dédiés `blog-design.test.mjs`), `npm --prefix frontend run build`.

## 2. Décisions Validées (One-Way Doors)
- **Persistance BDD `blogs.design_config`** (validée par l'utilisateur le 2026-12-03) : ajout d'une colonne additive `design_config JSON NOT NULL DEFAULT '{}'` sur `blogs` via la migration Alembic `0043_add_blog_design_config.py` + `db_bootstrap.py`, exposée dans `Blog` / `CreateBlog` / `UpdateBlog` / `blog_json`, 100 % rétrocompatible avec `theme`.

## 3. Découpage & Suivi des Tranches

- [x] **T1 — Backend `design_config` additif, validation sécurisée & migration `0043`**
  `[One-Way (validé)] · [Runtime] · [~140 lines / 6 files] · [Seams checked: Yes]`
  - Migration `0043_add_blog_design_config.py` + `db_bootstrap.py` + `models.py` + `schemas.py` (validation stricte `#hex`, URL `http(s)://`, enums & longueurs) + `serializers.py` + `routers/blogs.py` + tests `test_blogs.py`.

- [x] **T2 — Moteur de Design Éditorial & contrat API Frontend**
  `[Two-Way] · [Static] · [~320 lines / 2 files] · [Seams checked: Yes]`
  - `frontend/lib/api.ts` (types & payloads `design_config`) et module Sprout `frontend/lib/blog-design.ts` (8 presets, 12 accents, 6 surfaces, 5 typographies, 5 layouts, 4 mastheads, résolveur de variables CSS avec contraste AA, migration des 21 anciens thèmes, estimation du temps de lecture).

- [x] **T3 — Lecteur Éditorial Haute Couture, Atelier Design Live & CSS Modules**
  `[Two-Way] · [Runtime] · [~480 lines / 3 files] · [Seams checked: Yes]`
  - `frontend/components/blog-editorial.module.css` (CSS scopé 100 % tokens, 5 layouts, 4 mastheads, responsive 375px–1440px, `prefers-reduced-motion`, zéro `transition: all`).
  - `frontend/components/blog-design-studio.tsx` (tiroir Atelier Design 3 onglets *Style · Mise en page · Identité & Blocs*, Live Preview, recherche couverture SearXNG, reset & sauvegarde).
  - `frontend/components/blog-editorial-reader.tsx` (Masthead, éditions, filtres, tendances, 5 mises en page, cartes raffinées, vue texte continu, sources).

- [x] **T4 — Intégration `BlogModal`, refonte coque/création & vérification complète**
  `[Two-Way] · [Runtime] · [~280 lines / 3 files] · [Seams checked: Yes]`
  - Câblage de `BlogEditorialReader` et `BlogDesignStudio` dans `frontend/components/blog-modal.tsx` (-785 lignes legacy), refonte moderne de la coque (header, sidebar, formulaire de création avec choix du preset & pastilles live), suppression de `window.confirm`, tests `frontend/tests/blog-design.test.mjs`, vérifications complètes et mise à jour `HANDOFF.md`.

## 4. Journal de Preuves
- **T1 Backend** : `backend/.venv/bin/python -m pytest -o pythonpath=backend backend/tests/test_blogs.py -q -p no:logging` → **19 passed, 0 failed** (`test_blog_design_config_crud_and_validation` inclus : persistance CRUD + blocage XSS `javascript:` et couleur hex invalide).
- **T2–T4 Frontend** :
  - `npm --prefix frontend run typecheck` → **PASS** (`0 error`).
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/lib/blog-design.ts frontend/components/blog-design-studio.tsx frontend/components/blog-editorial-reader.tsx frontend/components/blog-modal.tsx --max-warnings 0` → **PASS** (`0 error, 0 warning`).
  - `npm --prefix frontend test` → **PASS** (`146 passed, 0 failed`, dont 3 nouveaux tests `frontend/tests/blog-design.test.mjs`).

## 5. Prochaine Tranche
Aucune — plan `TERMINÉ`.
