# Plan & Deltas — Favoris, Réorganisation des Outils & Accès Universel aux Liens Google

> Date : `2026-12-30` · Périmètre : Frontend uniquement (persistance locale `safe-storage`, zéro migration DB, zéro endpoint backend, 100 % compatible Mode Hors-Ligne).

## 1. Objectif
1. **Favoris (`★`)** sur tous les **Studios IA** et tous les **Liens Google** dans `ToolsModal` (section **« ★ Mes Favoris »** en tête + onglet **`Favoris`**).
2. **Réorganisation libre** (mode **`Réorganiser`**) : glisser-déposer HTML5 + flèches clavier/tactiles (`←`/`→`) sur les cartes (*Mes Favoris*, groupes de studios, *Liens Google*) + flèches (`↑`/`↓`) sur les groupes thématiques + bouton **`Réinitialiser l'ordre`** (préserve les favoris).
3. **Accès aux Liens Google depuis partout** (ex. ouvrir *NotebookLM* depuis le *Studio Cours*, *Finance*, *Deuxième Cerveau*, *Tchat*, etc.) :
   - Composant Sprout **`QuickGoogleLinksButton`** + modale/tiroir rapide **`GlobalQuickLinksDialog`** (recherche instantanée, section `★ Favoris` synchronisée, filtres `Tout / IA & Labs / Workspace / Services`, étoile `★` inline, ouverture `<a target="_blank" rel="noopener noreferrer">`).
   - Bouton **`Liens`** placé dans :
     - la barre supérieure de **`StudioStandaloneShell`** (couvre les 21 studios `/studio/[tool]`, y compris en plein écran quand le bandeau est masqué),
     - la topbar de **`ChatApp`** (tchat principal),
     - la topbar de **`FlashbackStudioShell`** (Studio Cours lorsqu'ouvert en modale depuis le tchat).
   - Raccourci clavier global **`Alt+G`** monté dans **`RootLayout`** (`GlobalQuickLinksHost`) pour ouvrir le tiroir depuis n'importe quel écran ou modale.

## 2. Deltas de Spécification (`specs/08-creative-studios-media.md`)

### ADDED
- **Store de préférences outils (`frontend/lib/tools-preferences.ts`)** :
  - Persiste `{ favorites, groupOrder, cardOrderByGroup }` dans `safe-storage` (`clair_tools_prefs_v1`), synchronisé entre onglets (`storage` + `clair-tools-prefs-changed`), exposé via le hook `useToolsPreferences()`.
  - Fonctions pures : `normalizeToolsPreferences`, `toggleToolFavorite`, `reorderIdList`, `moveIdByDelta`, `applyCustomOrder`, `resetToolsOrder`.
- **Favoris & Réorganisation dans `ToolsModal` et `ToolsLinksSection`** :
  - Bouton étoile `★` (`aria-pressed`, `stopPropagation`) sur chaque studio et chaque lien Google.
  - Section **`Mes Favoris`** en tête de `ToolsModal` et onglet **`Favoris`** dans la barre de thèmes.
  - Mode **`Réorganiser`** / **`Terminé`** : glisser-déposer + flèches `←`/`→` sur les cartes, `↑`/`↓` sur les groupes (incluant `links`), bouton `Réinitialiser l'ordre`.
- **Accès universel aux Liens Google (`frontend/components/quick-google-links.tsx`)** :
  - Bouton **`Liens`** présent dans `ChatApp`, `StudioStandaloneShell` (bandeau normal & pilule plein écran) et `FlashbackStudioShell` (Studio Cours en modale).
  - Raccourci global **`Alt+G`** via `GlobalQuickLinksHost` dans `app/layout.tsx` (ignoré dans les champs éditables).
  - Recherche instantanée, section `★ Favoris` synchronisée en direct avec `useToolsPreferences()`, filtres de catégories, bascule favori inline et indication hors-ligne *Connexion requise*.

### MODIFIED
- **`ToolsModal` & `ToolsLinksSection`** : ordonnancement dynamique via `applyCustomOrder` sur les groupes et les cartes ; partage du store `useToolsPreferences()`.

### REMOVED
- Aucune règle retirée.

## 3. Critères d'Acceptation Vérifiables
- [ ] `toggleToolFavorite`, `reorderIdList`, `moveIdByDelta`, `applyCustomOrder`, `resetToolsOrder` et `normalizeToolsPreferences` couverts par tests unitaires dédiés (`tools-preferences.test.mjs`).
- [ ] L'étoile `★` d'une carte studio ou d'un lien Google bascule le favori sans ouvrir la carte ; la section *Mes Favoris* et le tiroir global *Liens* se mettent à jour instantanément.
- [ ] En mode *Réorganiser*, les cartes (favoris, studios, liens) et les groupes thématiques se réordonnent par glisser-déposer ou flèches et persistent après rechargement.
- [ ] Le bouton `Liens` est accessible depuis `ChatApp`, `StudioStandaloneShell` (tous les `/studio/[tool]` dont Cours) et `FlashbackStudioShell` (modale Cours), et `Alt+G` ouvre le tiroir depuis n'importe où.
- [ ] `npm run typecheck`, `eslint --max-warnings 0` et `node --test` passent à 100 %.
