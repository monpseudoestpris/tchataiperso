# Plan & Deltas — Zone « Liens » (Écosystème Google complet)

> Date : `2026-12-30` · Périmètre : Frontend uniquement (zéro migration DB, zéro endpoint backend, 100 % compatible Mode Hors-Ligne).

## 1. Objectif
Ajouter une **zone « Liens »** dédiée à l'ensemble des meilleurs outils Google — **IA & Google Labs** (Flow, Flow Music, NotebookLM, AI Studio, Gemini, Whisk, Labs FX, Stitch, Opal, Jules, Google Labs), **Workspace & Productivité** (Gmail, Drive, Docs, Sheets, Slides, Agenda, Keep, Meet, Forms, Vids, Contacts) et **Médias, Services & Cloud** (YouTube, YouTube Music, Photos, Maps, Traduction, Finance, Actualités, Scholar, Earth, Cloud Console) — accessibles en 1 clic dans un nouvel onglet depuis la **Boîte à outils & Studios IA** (`ToolsModal`) et la **Palette de commandes globale (`Ctrl+K`)** (`SpatialCommandPalette`).

## 2. Catalogue canonique (`frontend/lib/external-links-catalog.ts`)
Module Sprout pur TypeScript (`ExternalLinkCategory`, `ExternalLinkItem`, `GOOGLE_LINK_CATEGORIES`, `GOOGLE_LINKS`, `isSafeExternalHttpUrl`, `filterExternalLinks`), sans dépendance React, partagé comme source de vérité unique :

### A. IA & Google Labs (`ai`, 11 liens)
- **Google Flow** (`https://flow.google`) · `Vidéo · Veo`
- **Flow Music** (`https://flowmusic.google`) · `Musique · Lyria`
- **NotebookLM** (`https://notebooklm.google.com`) · `Sources · Audio`
- **Google AI Studio** (`https://aistudio.google.com`) · `Gemini · Dev`
- **Gemini** (`https://gemini.google.com`) · `Assistant IA`
- **Whisk** (`https://labs.google/fx/tools/whisk`) · `Image · Remix`
- **Labs FX (ImageFX & MusicFX)** (`https://labs.google/fx`) · `Labs FX`
- **Google Stitch** (`https://stitch.withgoogle.com`) · `Design UI`
- **Google Opal** (`https://opal.withgoogle.com`) · `Mini-Apps`
- **Jules** (`https://jules.google`) · `Code · Agent`
- **Google Labs** (`https://labs.google`) · `Expériences`

### B. Google Workspace & Productivité (`workspace`, 11 liens)
- **Gmail** (`https://mail.google.com`) · `Messagerie`
- **Google Drive** (`https://drive.google.com`) · `Stockage`
- **Google Docs** (`https://docs.google.com/document`) · `Documents`
- **Google Sheets** (`https://docs.google.com/spreadsheets`) · `Tableur`
- **Google Slides** (`https://docs.google.com/presentation`) · `Présentation`
- **Google Agenda** (`https://calendar.google.com`) · `Calendrier`
- **Google Keep** (`https://keep.google.com`) · `Notes`
- **Google Meet** (`https://meet.google.com`) · `Visio`
- **Google Forms** (`https://docs.google.com/forms`) · `Formulaires`
- **Google Vids** (`https://docs.google.com/videos`) · `Vidéo pro`
- **Google Contacts** (`https://contacts.google.com`) · `Carnet`

### C. Médias, Services & Cloud (`services`, 10 liens)
- **YouTube** (`https://www.youtube.com`) · `Vidéos`
- **YouTube Music** (`https://music.youtube.com`) · `Musique`
- **Google Photos** (`https://photos.google.com`) · `Photos`
- **Google Maps** (`https://maps.google.com`) · `Cartes`
- **Google Traduction** (`https://translate.google.com`) · `Langues`
- **Google Finance** (`https://www.google.com/finance`) · `Bourse`
- **Google Actualités** (`https://news.google.com`) · `Presse`
- **Google Scholar** (`https://scholar.google.com`) · `Recherche`
- **Google Earth** (`https://earth.google.com/web`) · `Globe 3D`
- **Google Cloud Console** (`https://console.cloud.google.com`) · `Cloud · GCP`

## 3. Deltas de Spécification (`specs/08-creative-studios-media.md`)

### ADDED
- **Catalogue canonique de liens externes (`frontend/lib/external-links-catalog.ts`)** :
  - Exporte `ExternalLinkCategory`, `ExternalLinkItem`, `GOOGLE_LINK_CATEGORIES`, `GOOGLE_LINKS`, `isSafeExternalHttpUrl(url)` (autorise strictement `https://`, rejette `javascript:`, `data:`, `http:` et URL malformée) et `filterExternalLinks(links, category)`.
  - Source de vérité unique partagée par `ToolsModal` et `SpatialCommandPalette`.
- **Zone « Liens » dans `ToolsModal`** :
  - Ajout du thème `"links"` dans la barre d'onglets (`Tous les thèmes` · `Savoir & Apprentissage` · `Création & Médias` · `Analyse, Veille & Marchés` · `Développement & Agents` · **`Liens`**).
  - Section dédiée **`Liens`** affichant les 32 liens Google classés par sous-catégories filtrables (`Tous`, `IA & Google Labs`, `Workspace & Productivité`, `Médias, Services & Cloud`), rendus sous forme de véritables balises `<a href={...} target="_blank" rel="noopener noreferrer">` (support natif clic droit, clic milieu, `Ctrl/Cmd+Clic` et clavier) avec icône, badge, domaine et flèche externe `↗`.
  - Toujours visible même si des studios internes sont désactivés dans `disabledModules`.
- **Intégration Palette Globale (`SpatialCommandPalette`, `Ctrl+K`)** :
  - Ajout d'un groupe **`Liens Google`** alimenté depuis `GOOGLE_LINKS` (recherche instantanée par titre, domaine et mots-clés) ouvrant l'URL vérifiée par `isSafeExternalHttpUrl` dans un nouvel onglet (`noopener,noreferrer`).

### MODIFIED
- **En-tête `ToolsModal`** : sous-titre mis à jour pour refléter les studios et les liens externes Google.
- **Mode Hors-Ligne (`useOfflineMode`)** : zéro requête réseau sortante ; en mode hors-ligne, l'en-tête de la zone `Liens` affiche un badge discret *« Connexion requise »*.

### REMOVED
- Aucune règle retirée.

## 4. Cas Limites & Critères d'Acceptation Vérifiables
- [ ] Les 32 entrées de `GOOGLE_LINKS` ont toutes un `id` unique, un titre, une description, un badge, une catégorie valide (`ai | workspace | services`), des mots-clés et une URL `https://` validée par `isSafeExternalHttpUrl`.
- [ ] `isSafeExternalHttpUrl` rejette `javascript:alert(1)`, `data:text/html,...`, `http://example.com`, les espaces et chaînes vides.
- [ ] `filterExternalLinks` retourne tous les liens pour `"all"` et uniquement la sous-catégorie demandée pour `"ai" | "workspace" | "services"`.
- [ ] Dans `ToolsModal`, l'onglet `Liens` filtre uniquement la zone `Liens`, et les sous-filtres `IA & Labs / Workspace / Services` filtrent instantanément les cartes.
- [ ] Tous les liens rendus dans `ToolsModal` portent `target="_blank"` et `rel="noopener noreferrer"`.
- [ ] `npm run typecheck`, `npm run lint` (`--max-warnings 0`) et `node --test tests/external-links-catalog.test.mjs` passent à 100 %.
