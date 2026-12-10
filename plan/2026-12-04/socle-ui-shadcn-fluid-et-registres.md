# Plan — Installation du Socle UI (`shadcn/ui`, `@fluid`, `motion` & Registres Multi-Librairies)

- **Créé le** : 2026-12-04
- **Statut** : TERMINÉ

---

## 1. Demande & Objectif Vérifiable

Installer et câbler proprement dans `frontend/` (`Next.js 16.4.6` · `React 19.3.1` · `Tailwind CSS 4.3.3` · `TypeScript 5.9.3`) le socle de composants et moteurs d'animation demandé :
1. **Socle `shadcn/ui`** : `frontend/components.json`, utilitaire `frontend/lib/utils.ts` (`cn` via `clsx` + `tailwind-merge`), `class-variance-authority`, et pont CSS vers les tokens canoniques `cLAIr` sans casser l'existant.
2. **Registres à la carte dans `frontend/components.json`** :
   - `@fluid` (`https://www.fluidfunctionalism.com/r/{name}.json`) — socle sobre par défaut (boutons, menus, modales, formulaires, micro-interactions fluides)
   - `@magicui` (`https://magicui.design/r/{name}.json`) — effets / sections (hero, bento, cartes)
   - `@aceternity` (`https://ui.aceternity.com/registry/{name}.json`) — sections / effets avancés
   - `@react-bits` (`https://reactbits.dev/r/{name}.json`) — composants originaux React
   - *(Note : `Rare UI` via `npx shadcn@latest add swamimalode07/rare-ui`, `Uiverse` en copier-coller CSS/Tailwind et `21st.dev` via `npx @21st-dev/cli` ne nécessitent aucune entrée dans `components.json` ni dépendance de production.)*
3. **Moteurs d'animation** : `motion` (requis par `@fluid` et les composants animés, importé via `motion/react`) + `<MotionConfig reducedMotion="user">` à la racine ; `gsap` en option selon validation utilisateur.

### Critères de succès mesurables
- `frontend/components.json` valide avec les 4 registres (`@fluid`, `@magicui`, `@aceternity`, `@react-bits`), alias `@/*`, `css: "app/shadcn-theme.css"`.
- `frontend/lib/utils.ts` exporte `cn(...)` typé sans erreur.
- **Zéro régression visuelle sur l'existant** : les variables legacy `--primary`, `--muted`, `--accent` dans `frontend/app/globals.css` (utilisées 268+ fois dans les studios et le tchat) restent strictement intactes.
- Les composants `shadcn/ui` et `@fluid` héritent automatiquement des **12 palettes et du mode sombre** (`:root[data-theme="dark"]`) via `frontend/app/shadcn-theme.css`.
- `<MotionConfig reducedMotion="user">` enveloppe l'application dans `frontend/app/layout.tsx` via un provider client léger.
- Test de fumée réel : installation vérifiée d'un premier composant `@fluid` (ou vérification de résolution registre) + `npm --prefix frontend run typecheck`, `npm --prefix frontend test`, `eslint --max-warnings 0` sur les nouveaux fichiers et `npm --prefix frontend run build` **PASS** (et `package-lock.json` synchronisé pour `frontend/Dockerfile` `npm ci`).

---

## 2. Diagnostic Technique Préalable (Audit de `frontend/`)

| Élément | État actuel dans `frontend/` | Impact sur l'installation |
|---|---|---|
| **Emplacement app** | Monorepo : Next.js est dans `frontend/`, pas à la racine | Toutes les commandes `npm`/`npx shadcn` doivent s'exécuter dans `frontend/` (`--prefix` ou `cd frontend`). |
| **Stack** | Next.js `16.4.6`, React `19.3.1`, Tailwind `4.3.3`, `lucide-react 1.59.0` | **100 % compatible** avec `shadcn/ui` v4 et Fluid Functionalism (qui exige React 19 + Tailwind v4). |
| **Collision CSS critique** | `globals.css` (26 309 L) définit `:root { --muted: #64748b; --primary: #6366f1; --accent: #8b5cf6; }` utilisés **268+ fois** (`--muted` est une couleur de texte, alors que dans shadcn `--muted` est un fond !). | **Ne PAS laisser `shadcn init` injecter ses variables dans `globals.css`.** Isoler le pont Tailwind v4 (`@theme inline`) dans un fichier dédié `frontend/app/shadcn-theme.css` mappé vers `design-tokens.css` (`--bg-*`, `--ink-*`, `--border-*`, `--action-*`). |
| **Mode sombre** | `cLAIr` utilise `:root[data-theme="dark"]` (pas `.dark`) | Déclarer `@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *, .dark, .dark *));` dans `shadcn-theme.css` pour que toutes les classes `dark:*` des registres fonctionnent nativement. |
| **Reset unlayered** | `globals.css` L36 contient `button { border: 0; }` hors `@layer base` | En CSS Cascade Layers (Tailwind v4), une règle non-layered écrase `@layer utilities` (`border`). À vérifier lors du smoke-test `T3` (et encapsuler proprement si nécessaire). |
| **Docker** | `frontend/Dockerfile` exécute `npm ci` sur `package.json` + `package-lock.json` | L'installation via `npm install` mettra à jour `package-lock.json` automatiquement (jamais d'édition manuelle). |

---

## 3. Décisions Validées (One-Way Doors — Validées le 2026-12-04)

1. **Flavor de primitives UI** : **Radix** (`@fluid/<composant>`, noms nus) — compatibilité native avec `shadcn/ui`, `@magicui`, `@aceternity` et `@react-bits`.
2. **Dépendances de production** : `motion`, `clsx`, `tailwind-merge`, `class-variance-authority` installés maintenant ; `gsap` différé au besoin réel ; `@21st-dev/cli` utilisé à la demande via `npx`.
3. **Test de fumée (`T3`)** : installation de `@fluid/springs` + `@fluid/button` dans `frontend/components/ui/` et `frontend/lib/` pour valider bout-en-bout CLI, thème, ESLint, TypeScript et build.

---

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Dépendances de base & utilitaire `cn` (`frontend/package.json`, `frontend/lib/utils.ts`)**
  `[One-Way (dépendances prod)] · [Static] · [~30 lines / 2 files] · [Seams checked: N/A]`
  - Installé dans `frontend/` : `motion@^14.14.0`, `clsx@^2.1.1`, `tailwind-merge@^3.7.3`, `class-variance-authority@^0.7.1` (+ `@radix-ui/react-slot@^1.5.0` et `cn@^0.4.0` tirés par `@fluid/button`). `gsap` différé au besoin réel.
  - `frontend/lib/utils.ts` initialisé puis synchronisé par `@fluid`.

- [x] **T2 — Configuration `components.json` & pont thématique `shadcn-theme.css`**
  `[One-Way (architecture CSS/registres)] · [Static] · [~176 lines / 3 files] · [Seams checked: N/A]`
  - `frontend/components.json` créé (Next.js App Router, Tailwind v4, `lucide`, `css: "app/shadcn-theme.css"`, 4 registres `@fluid`, `@magicui`, `@aceternity`, `@react-bits`).
  - `frontend/app/shadcn-theme.css` créé et audité après injection CLI : `@custom-variant dark` branché sur `:root[data-theme="dark"]` & `.dark`, `@theme inline` mappé vers `design-tokens.css` sans toucher aux variables legacy de `globals.css`, et échelle `--z-sticky (10) / --z-overlay (80) / --z-modal (90) / --z-popover (95) / --z-tooltip (100)` harmonisée avec `design-tokens.css` pour éviter tout masquage des modales existantes.
  - Importé dans `frontend/app/layout.tsx` après `./design-tokens.css`.

- [x] **T3 — Provider `MotionConfig` (`reducedMotion="user"`) & test de fumée du registre**
  `[Two-Way] · [Runtime] · [~40 lines / 3 files] · [Seams checked: N/A]`
  - `frontend/components/motion-provider.tsx` créé (`"use client"`, `<MotionConfig reducedMotion="user">`) et branché dans `frontend/app/layout.tsx`.
  - Test de fumée réel `npx --yes shadcn@latest add @fluid/springs @fluid/button --yes` réussi dans `frontend/` : création de `frontend/components/ui/button.tsx` + `lib/{springs,omit,font-weight,type-scale}.ts` + `lib/{shape-context,icon-context,size-context,key-cap}.tsx`.

- [x] **T4 — Vérification globale & mise à jour `HANDOFF.md`**
  `[Two-Way] · [Static] · [~10 lines / 1 file] · [Seams checked: Yes]`
  - `typecheck`, `test` (`160/160`), `eslint --max-warnings 0` (12 fichiers) et `next build` PASS.

---

## 5. Journal de Preuves

- **Fichiers créés/modifiés** : `frontend/package.json`, `frontend/package-lock.json`, `frontend/components.json`, `frontend/app/shadcn-theme.css`, `frontend/app/layout.tsx`, `frontend/components/motion-provider.tsx`, `frontend/components/ui/button.tsx`, `frontend/lib/utils.ts`, `frontend/lib/springs.ts`, `frontend/lib/omit.ts`, `frontend/lib/font-weight.ts`, `frontend/lib/shape-context.tsx`, `frontend/lib/icon-context.tsx`, `frontend/lib/size-context.tsx`, `frontend/lib/type-scale.ts`, `frontend/lib/key-cap.tsx`.
- **Commandes exécutées** :
  - `npm --prefix frontend install motion clsx tailwind-merge class-variance-authority` → **PASS** (`added 7 packages`).
  - `cd frontend && npx --yes shadcn@latest add @fluid/springs @fluid/button --yes` → **PASS** (`Created 9 files`, `Updated app/shadcn-theme.css`).
  - `npm --prefix frontend run typecheck` → **PASS** (`0 error`).
  - `npm --prefix frontend test` → **PASS** (`160 passed, 0 failed`).
  - `frontend/node_modules/.bin/eslint -c frontend/eslint.config.mjs frontend/app/layout.tsx frontend/components/motion-provider.tsx frontend/components/ui/button.tsx frontend/lib/{utils,springs,omit,font-weight,type-scale}.ts frontend/lib/{shape-context,icon-context,size-context,key-cap}.tsx --max-warnings 0` → **PASS** (`0 error, 0 warning`).
  - `npm --prefix frontend run build` → **PASS** (`✓ Compiled successfully in 18.8s`, `✓ Finished TypeScript in 42s`, `3/3` routes).

---

## 6. Prochaine Tranche

Aucune (`TERMINÉ`). Le socle est prêt pour ajouter des composants à la carte depuis `frontend/` (`npx shadcn@latest add @fluid/<nom>`, `@magicui/<nom>`, `@aceternity/<nom>`, `@react-bits/<Nom>-TS-TW`).
