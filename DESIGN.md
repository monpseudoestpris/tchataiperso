# DESIGN.md — cLAIr : « Verre Spatial & Optique Prismatique » (23e Siècle)

## 1. Identité & Mode
- **Surface** : Application IA multi-studios quotidienne (**mode Operate**, moments signatures sur l'Accueil, le Compositeur Cockpit et la Réflexion IA).
- **Monde visuel** : **Verre Spatial & Optique Prismatique (*Spatial Glass & Liquid Light*)** — surfaces translucides multi-couches à reflet spéculaire supérieur `1px`, micro-trame optique discrète, physique à ressorts `@fluid` et bordures lumineuses fines `@magicui`.
- **Compatibilité thématique** : 100 % dérivé des tokens de `frontend/app/design-tokens.css` et `frontend/app/shadcn-theme.css` afin de fonctionner sur l'ensemble des **12 palettes clair & sombre** sans aucun hex codé en dur dans les composants.

## 2. Hiérarchie des Couches CSS
1. `globals.css` — Socle legacy préservé (`--primary`, `--muted`, `--accent` intacts).
2. `design-tokens.css` — Tokens canoniques et 12 palettes clair/sombre.
3. `shadcn-theme.css` — Pont Tailwind v4 (`@custom-variant dark` sur `:root[data-theme="dark"]`, `@theme inline`).
4. `interface-themes.css` / `editorial-*.css` — Couches studios, modales et mode sombre.
5. `spatial-23c.css` — Couche optique 23e siècle (`--spatial-glass-*`, `--spatial-specular`, `--optical-beam-*`, surfaces navigateur).

## 3. Typographie & Surfaces Navigateur
- **Titres & UI géométrique** : `Space Grotesk` (`--font-spatial`), suivi de `Plus Jakarta Sans` (`--font-sans`) pour la lecture longue (65–75ch) et `JetBrains Mono` (`--font-mono`) uniquement pour le code, les raccourcis (`⌘K`) et les données chiffrées (`font-variant-numeric: tabular-nums`).
- **Surfaces navigateur** : `caret-color`, `::selection`, scrollbars fines et `:focus-visible` harmonisés sur la palette active.

## 4. Grammaire de Mouvement & Effets
- **Physique par défaut (`@fluid`)** : 3 vitesses de ressorts (`spring.fast`, `spring.moderate`, `spring.slow` dans `frontend/lib/springs.ts`), survol glissant unique par liste (`useFluidHover`), bulle glissante (`TooltipGroup`), enveloppe globale `<MotionConfig reducedMotion="user">`.
- **Accents lumineux (`@magicui`)** :
  - `MagicCard` sur les cartes d'intention de l'écran d'accueil.
  - `BorderBeam` sur le Compositeur Cockpit (calme au focus, flux actif en streaming IA).
  - `BlurFade` sur l'apparition initiale de l'accueil.
- **Garde-fous absolus** :
  - Zéro `transition: all` (uniquement propriétés compositor et transitions ciblées).
  - Zéro gradient de texte décoratif ni bordure colorée unilatérale sur cartes arrondies.
  - Zéro surcharge visuelle pendant la lecture des réponses IA.
  - Contraste WCAG AA (`≥ 4.5:1` texte courant) vérifié en clair et en sombre.
