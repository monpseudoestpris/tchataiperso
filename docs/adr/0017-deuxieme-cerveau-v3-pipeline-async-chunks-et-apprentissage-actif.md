# ADR 0017 — Deuxième Cerveau V3 : Pipeline Asynchrone Reconstructible, Passages Ancrés & SRS Versionné

- **Statut** : Accepté (complète `ADR-0016`)
- **Date** : 2026-12-01

## Contexte
L'ingestion synchrone de vidéos YouTube, pages web, mémos vocaux et cours PDF avec synthèse détaillée bloque l'interface pendant 30 à 75 secondes, tandis que la recherche au niveau document entier manque de précision sur les longs contenus multimédias et que l'apprentissage actif (flashcards SM-2) n'est pas encore intégré au coffre Markdown.

## Décisions
1. **Pipeline d'ingestion asynchrone reconstructible (`brain_jobs` + `processing: pending`)** : toute capture multimédia crée en `< 1 s` une note `.md` dans l'Inbox avec `processing: pending` dans le frontmatter et empile une tâche dans `brain_jobs` (`brain_index.db`), dépilée par un worker `asyncio` borné (timeouts explicites, 3 essais max, reprise automatique au démarrage par scan des notes `processing: pending`).
2. **Découpage en passages ancrés (`brain_chunks`) sans dépendance locale lourde** : chaque note est découpée en passages de 300–500 tokens conservant une ancre source exacte (`#page=N`, `#t=SS`, `#heading`), indexés en FTS5 + TF-IDF local et embeddings API Gemini optionnels mis en cache dans `brain_embeddings` (**aucun modèle LLM/embedding local type Ollama/sentence-transformers**).
3. **Apprentissage actif souverain (`srs/state.json`) & Jardinier Patch-Only** : les flashcards sont définies dans le Markdown (`==concept==` ou `Question :: Réponse`) et leur état de révision SM-2 (`srs.py`) est persisté dans `<vault>/srs/state.json` sous Git. Les contradictions, fusions d'orphelines et mises au compost passent exclusivement par des propositions `brain_patches` validables en 1 clic.
4. **Télémétrie de lecture hors Git (`brain_views`)** : les ouvertures de notes sont comptabilisées dans `brain_index.db` (tolérant à la perte) pour piloter l'estompage visuel d'entropie sans polluer l'historique Git de commits de simple lecture.

## Conséquences
- **Positives** : capture instantanée non bloquante, citations cross-médias cliquables à la page ou à la seconde près, révision SM-2 portable dans l'export ZIP/Git, et respect strict de la politique zéro écriture silencieuse d'`ADR-0016`.
- **Contraintes** : le worker asynchrone doit relire le `sha256` avant d'écrire le résultat d'extraction pour ne jamais écraser une édition manuelle faite par l'utilisateur pendant le traitement.
