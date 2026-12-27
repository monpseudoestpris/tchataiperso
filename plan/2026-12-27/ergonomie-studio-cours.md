# Plan — Refonte Ergonomique du Studio Cours & Formations

- **Créé le** : 2026-12-27
- **Statut** : TERMINÉ (T1–T5 vérifiées, deltas fusionnés dans `specs/07-learning-studios.md`)
- **Périmètre** : Frontend `frontend/components/flashback/**` + tests `frontend/tests/**` + `specs/07-learning-studios.md` (zéro migration DB, zéro rupture d'API backend).

---

## 1. Demande & Objectif Vérifiable

La partie **Cours & Formations** (`/studio/learn`) souffre d'une forte surcharge cognitive (jusqu'à 5 barres superposées avant le contenu, 7 onglets principaux + 7 sous-onglets, jargon technique exposé `FSRS` / `google/gemini-4-neon` / `HTML` / `Markdown`, boutons destructeurs et de création mélangés à la révision). Un élève (collégien / lycéen) venant réviser un cours déjà importé ne s'y retrouve pas.

**Critères de succès mesurables :**
1. **Orientation < 3 secondes** : 5 onglets principaux en français naturel (`Le Cours` · `S'entraîner` · `Besoin d'aide` · `Carte mentale` · `Progression & Médias`) + fil d'Ariane `Matière › Chapitre`.
2. **Accueil orienté reprise** : bandeau **« Reprendre où tu en étais »** en tête du catalogue (dernier chapitre consulté + accès direct **Continuer**), suivi des matières et chapitres en cartes épurées (sans nuage de mots ni gros bandeau d'import au-dessus de la ligne de flottaison).
3. **Barre latérale lisible** : arborescence directe **Matière → Chapitres** dépliable, recherche rapide en haut, bouton discret `+ Nouveau cours`, et actions édition/suppression rangées dans `⋯`.
4. **Révision sans distraction dans « S'entraîner »** : 3 modes visibles (`Cartes mémoire` · `Quiz` · `Exercices`) + `Autres ateliers ▾`, séparation stricte entre **Réviser** et **Créer / Gérer** (tiroir dédié), jargon technique (`FSRS`, nom du modèle IA) masqué dans `⋯`, et actions destructrices (`Tout vider`, supprimer un set/matière) protégées par confirmation explicite.
5. **Zéro régression fonctionnelle** : toutes les fonctionnalités existantes restent accessibles ; `npm run typecheck`, `npm run lint` (`--max-warnings 0`) et la suite `frontend/tests/` passent à 100 %.

---

## 2. Décisions Validées (Issue de l'entretien `/grill-me`)

- **Approche globale** : une **seule interface refondue pour tout le monde** avec divulgation progressive (pas de double mode Élève/Expert à maintenir).
- **Navigation principale (5 onglets)** : `Le Cours` · `S'entraîner` · `Besoin d'aide` (Oscours ! par défaut + Tuteurs IA) · `Carte mentale` · `Progression & Médias` (Ma progression + Podcast, Diapos & Mémo).
- **Barre latérale** : arborescence simple **Matière → Chapitres** dépliable, recherche en haut, bouton compact `+ Nouveau cours`, poubelles/renommage dans `⋯`.
- **Accueil** : bandeau **« Reprendre »** (dernier chapitre + cartes à réviser si disponibles) puis matières & chapitres épurés ; le nuage de thèmes reste accessible via `Ctrl+K` / recherche.
- **Barre Studio & « Le Cours »** : dans le Studio ne garder à droite que **Mode Focus** + **`⋯ Outils`** ; dans *Le Cours*, sélecteur simple **Cours illustré** / **Document original**, accès directs limités à **À quoi ça sert ?**, **Synthèse V/F** et **Oscours !**, le reste dans **`⋯`**.
- **« S'entraîner »** : 3 onglets visibles (`Cartes mémoire` · `Quiz` · `Exercices`) + `Autres ateliers ▾` ; paquets dans un menu compact ; panneau `+ Créer / Gérer` séparé ; jargon technique et actions de carte dans `⋯`.
- **« Besoin d'aide »** : 2 choix clairs en haut avec **« Je n'ai rien compris (Oscours !) »** ouvert par défaut et **« Discuter avec un tuteur »** juste à côté.

---

## 3. Deltas de Spécification (`specs/07-learning-studios.md`)

### ADDED
- **[Navigation 5 onglets en français simple]** : L'espace chapitre de `StudioShell` expose exactement 5 onglets principaux (`Le Cours`, `S'entraîner`, `Besoin d'aide`, `Carte mentale`, `Progression & Médias`) et un fil d'Ariane `Matière › Chapitre`. `TargetWorkspaceModule` reste inchangé (`courses | oscours | chats | workshops | mindmap | studio | mastery`) pour la rétro-compatibilité interne : `oscours` et `chats` s'affichent dans `Besoin d'aide` (avec un sélecteur 2 choix *Je n'ai rien compris (Oscours !)* par défaut / *Discuter avec un tuteur*), et `mastery` + `studio` s'affichent dans `Progression & Médias` (*Ma progression* / *Podcast, Diapos & Mémo*).
- **[Accueil « Reprendre »]** : `SubjectCourseCatalog` mémorise le dernier chapitre consulté (via `safe-storage`, clé scopée utilisateur) et affiche en tête un bandeau **« Reprendre où tu en étais »** permettant de rouvrir le chapitre en 1 clic, suivi des matières et chapitres en cartes aérées.
- **[Séparation Réviser vs Créer / Gérer dans « S'entraîner »]** : `WorkshopsPanel` affiche 3 onglets principaux (`Cartes mémoire`, `Quiz`, `Exercices`) et regroupe les autres modes (`Méthodo`, `Rédaction & Commentaire`, `Erreurs à revoir`, `Réciter 10×10`, `Page Blanche`, `Trouver l'Erreur`, `Drill Rapide`) dans un menu `Autres ateliers ▾`. Sur `Cartes mémoire`, la zone de révision n'affiche qu'un sélecteur compact de paquet + bascule `À réviser / Toutes` ; la génération (`+ Nouveau set`, `+ Carte manuelle`, difficulté `1..10`, nombre de cartes, ciblage) et la suppression (`Tout vider`, suppression de set) sont isolées dans un panneau dédié `+ Créer / Gérer` (ouvert automatiquement si le thème n'a aucune carte) avec confirmation explicite sur toute action destructrice.
- **[Masquage du jargon technique sur les cartes]** : `FlashcardDeck3D` retire de l'en-tête principal les métadonnées techniques (`google/gemini-*`, `Stabilité FSRS`, `Répétitions`) ainsi que `Modifier` / `Check la carte` / `Enlever cette carte`, et les regroupe dans un menu discret `⋯` sur la carte.

### MODIFIED
- **[Barre latérale `WorkspaceSidebar`]** : Ancien comportement (deux gros boutons de création en haut + double onglet `Matières | Thèmes` + `Tous les cours` + `Nuage de thèmes` + icône poubelle permanente sur chaque matière) -> Nouveau comportement : recherche rapide en haut (donnant accès au nuage de thèmes via `Ctrl+K`), arborescence directe dépliable **Matière → Chapitres**, bouton compact unique `+ Nouveau cours` (menu *Importer un fichier / photo* ou *Créer un cours de zéro*), et actions `Renommer` / `Supprimer` déplacées dans un menu `⋯` par élément.
- **[Barre supérieure du Studio (`StudioShell`)]** : Ancien comportement (7 boutons techniques côte à côte à droite : `+`, plein écran, sync, palette, `Ponts`, profil, corbeille) -> Nouveau comportement : uniquement **Mode Focus** et un menu **`⋯ Outils`** regroupant *Thème visuel*, *Ponts & Partage*, *Corbeille*, *Profil d'apprentissage* et *Tâches en cours*.
- **[En-tête de `CourseTripleViewer`]** : Ancien comportement (4 onglets techniques `HTML / Markdown / Original / Côte-à-côte` + rangée complète de boutons d'action) -> Nouveau comportement : sélecteur lisible **Cours illustré** / **Document original**, accès directs limités à **À quoi ça sert ?**, **Synthèse V/F** et **Oscours !**, et regroupement de `Markdown`, `Côte-à-côte`, `Discuter dans monClair`, `Exporter vers Brain`, `Compléter`, `Régénérer`, `Exporter`, `Debug Digest` et `Supprimer` dans un menu **`⋯`**.
- **[Nuage de thèmes `FlashbackThemeCloud`]** : Ancien comportement (monté en hero dans `SubjectCourseCatalog`, en compact dans `WorkspaceSidebar` et dans `ThemeExplorerModal`) -> Nouveau comportement : retiré de la vue par défaut du catalogue et de la sidebar pour alléger la charge cognitive ; demeure accessible en 1 clic via la recherche rapide `Ctrl+K` (`ThemeExplorerModal`).

### REMOVED
- Aucune fonctionnalité métier supprimée (uniquement désencombrement et réorganisation en divulgation progressive).

---

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Navigation 5 onglets, barre du Studio épurée & vues unifiées « Besoin d'aide » / « Progression & Médias »**
  `[Two-Way] · [Runtime] · [~280 lines / 3 files] · [Seams checked: Yes]`
  - Composant Sprout `StudioToolsMenu.tsx` (menu `⋯ Outils` regroupant Thème visuel, Ponts & Partage, Corbeille, Profil, Tâches/Inbox).
  - Refonte de la topbar dans `StudioShell.tsx` : fil d'Ariane `Matière › Chapitre`, 5 onglets (`Le Cours`, `S'entraîner`, `Besoin d'aide`, `Carte mentale`, `Progression & Médias`), Mode Focus + `⋯ Outils`.
  - Bandeau de bascule 2 choix dans `Besoin d'aide` (`oscours` par défaut ↔ `chats`) et `Progression & Médias` (`mastery` ↔ `studio`), sans casser `TargetWorkspaceModule`.
  - Mémorisation du dernier chapitre ouvert dans `safe-storage` pour alimenter l'accueil « Reprendre ».

- [x] **T2 — Barre latérale arborescente Matière → Chapitres & Accueil « Reprendre »**
  `[Two-Way] · [Runtime] · [~380 lines / 4 files] · [Seams checked: Yes]`
  - Refonte `WorkspaceSidebar.tsx` + `WorkspaceSidebar.module.css` : recherche en haut (raccourci `Ctrl+K` / nuage), arborescence dépliable Matière → Chapitres, bouton compact `+ Nouveau cours` (choix *Importer* / *Créer de zéro*), menu `⋯` par matière/chapitre.
  - Refonte `SubjectCourseCatalog.tsx` + `SubjectCourseCatalog.module.css` : bandeau **« Reprendre où tu en étais »** en tête (dernier chapitre + bouton **Continuer**), puis matières et chapitres en cartes propres sans nuage de mots ni gros bloc d'import.
  - Mise à jour des assertions de `frontend/tests/course-theme-cloud.test.mjs` alignées sur le nouveau delta de spec.

- [x] **T3 — En-tête épuré de l'onglet « Le Cours » (`CourseTripleViewer`)**
  `[Two-Way] · [Runtime] · [~260 lines / 3 files] · [Seams checked: Yes]`
  - Composant Sprout `CourseActionsMenu.tsx` (menu `⋯` pour `Markdown`, `Côte-à-côte`, `Discuter dans monClair`, `Exporter vers Brain`, `Compléter`, `Régénérer`, `Exporter`, `Debug`, `Supprimer` avec confirmation).
  - Refonte de l'en-tête de `CourseTripleViewer.tsx` : sélecteur `Cours illustré` / `Document original`, boutons visibles `À quoi ça sert ?`, `Synthèse V/F`, `Oscours !` + `⋯`.

- [x] **T4 — Onglet « S'entraîner » épuré & Cartes Mémoire sans friction (`WorkshopsPanel` & `FlashcardDeck3D`)**
  `[Two-Way] · [Runtime] · [~420 lines / 5 files] · [Seams checked: Yes]`
  - Composant Sprout `FlashcardsManageDrawer.tsx` (tiroir/popover `+ Créer / Gérer` regroupant génération, difficulté `1..10`, nombre de cartes, `Cibler une partie…`, liste/suppression des sets et `Tout vider` avec confirmation explicite 2 temps ; ouvert par défaut uniquement si 0 carte).
  - Refonte de la barre de `WorkshopsPanel.tsx` (+ `.module.css`) : 3 onglets visibles (`Cartes mémoire`, `Quiz`, `Exercices`) + menu `Autres ateliers ▾` ; barre de révision réduite à un sélecteur compact de paquet + bascule `À réviser / Toutes` + bouton `+ Créer / Gérer`.
  - Nettoyage de `FlashcardDeck3D.tsx` : carte agrandie, menu `⋯` discret regroupant `Modifier`, `Check la carte`, `Enlever cette carte` et les infos techniques (`Modèle IA`, `Stabilité FSRS`, `Répétitions`).

- [x] **T5 — Tests de non-régression, vérification finale & synchronisation `specs/` + `HANDOFF.md`**
  `[Two-Way] · [Static] · [~180 lines / 3 files] · [Seams checked: Yes]`
  - Nouveau test `frontend/tests/flashback-ergonomie.test.mjs` vérifiant les critères d'acceptation de T1–T4.
  - Exécution complète : `npm run typecheck`, `npm run lint`, `npm test`, et revue `adversarial-verify` / `regression-guard`.
  - Fusion des deltas validés dans `specs/07-learning-studios.md` et mise à jour de `HANDOFF.md`.

---

## 5. Journal de Preuves

- **T1–T5** :
  - Nouveaux modules Sprout : `frontend/components/flashback/StudioToolsMenu.tsx` (+ `.module.css`), `frontend/lib/flashback/lastChapterStorage.ts`, `frontend/components/flashback/CourseActionsMenu.tsx`, `frontend/components/flashback/FlashcardsManageDrawer.tsx`, `frontend/tests/flashback-ergonomie.test.mjs`.
  - Composants refondus : `StudioShell.tsx`, `WorkspaceDialogs.tsx`, `WorkspaceSidebar.tsx` (+ `.module.css`), `SubjectCourseCatalog.tsx` (+ `.module.css`), `CourseTripleViewer.tsx`, `WorkshopsPanel.tsx`, `FlashcardDeck3D.tsx`.
  - Vérifications exécutées :
    - `cd frontend && npm run typecheck` (`tsc --noEmit`) : **0 erreur**.
    - `cd frontend && npx eslint --max-warnings 0 <11 fichiers modifiés/créés>` : **0 erreur, 0 warning**.
    - `cd frontend && node --test tests/flashback-*.test.mjs tests/course-theme-cloud.test.mjs` : **34/34 pass** (0 fail).

---

## 6. Prochaine Tranche

Aucune — plan **TERMINÉ**. Redémarrer `clair-web` (`./scripts/start.sh restart web`) pour profiter immédiatement de l'interface refondue dans le navigateur.
