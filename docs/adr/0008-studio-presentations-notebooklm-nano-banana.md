# ADR 0008 — Studio Présentations façon NotebookLM : Persistance, Double Rendu 16:9 et Priorité Nano Banana Pro

- **Statut** : Accepté
- **Date** : 2026-11-25

## Contexte
L'export rapide existant (`presentation_html.py`) produit uniquement un diaporama HTML textuel éphémère depuis un fil de discussion ou un rapport, sans ingestion multi-sources (texte libre, PDF, `.docx`/`.doc`, bibliothèques internes), sans génération visuelle par IA, ni reprise/retouche slide par slide. L'utilisateur souhaite un composant Studio autonome façon **NotebookLM** exploitant par défaut **Nano Banana Pro** (`google/gemini-3-pro-image`) sans introduire de nouvelles dépendances de production.

## Décision
1. **Persistance dédiée par utilisateur (`0034_add_presentations_studio`)** : introduction des tables `presentations` et `presentation_slides` (reliées à `generated_images` avec `ON DELETE SET NULL`), stockant la `visual_bible`, les métadonnées de sources, les notes d'orateur et l'état individuel de chaque visuel afin de permettre l'édition préalable du plan et la régénération unitaire d'une diapositive.
2. **Double mode de rendu 16:9 & Cohérence par `visual_bible`** : support de `visual_deck` (planches graphiques `16:9` intégrales composées par le modèle d'image avec texte et schémas intégrés, comme NotebookLM) et `hybrid` (mise en page HTML/CSS nette accompagnée d'illustrations IA `16:9`), orchestrés par un couple **(Modèle Texte Architecte, Modèle Image)** où `google/gemini-3-pro-image` est sélectionné par défaut et routé strictement via Google Cloud (`ADR-0003`).
3. **Zéro dépendance externe ajoutée** : extraction sécurisée des fichiers `.doc` historiques (OLE2 Word 97–2003, RTF, Word XML, OOXML renommé) en Python pur (`doc_legacy.py`), assemblage PDF `16:9` binaire via `Pillow` et export HTML hors-ligne conforme au sandbox `ADR-0006`.

## Conséquences
- **Positives** : Expérience complète de création, validation de plan, génération SSE incrémentale, retouche à l'unité et export PDF/HTML autonome sans alourdir l'image Docker ni exposer de fuite budgétaire vers OpenRouter sur les modèles Gemini.
- **Contraintes** : Toute lecture de sources (`Attachment`, `VisualDocument`, `SavedVideo`) et toute mutation sur `presentations` doit filtrer strictement par `user_id` ; la génération d'images sur Google Cloud (`google/*`) s'exécute séquentiellement (`Semaphore(1)`) avec retry exponentiel sur `HTTP 429` / erreurs transitoires afin de respecter le quota RPM de Vertex AI sans perdre les dernières slides.
