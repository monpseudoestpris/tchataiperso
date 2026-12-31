# ADR 0019 — Mémoire d'activité (journal PostgreSQL + distillation dans le vault) et taxonomie de Thèmes hiérarchiques portée par les tags

- **Statut** : Proposé (en attente de relecture, plan `plan/2026-12-31/memoire-activite-et-themes-cerveau.md`)
- **Date** : 2026-12-31
- **Complète** : `ADR-0016` (vault Markdown/Git, index SQLite, politique Patch-Only), `ADR-0017`

## Contexte
L'utilisateur veut que le Deuxième Cerveau retienne ce qu'il fait, ce qui l'intéresse et ce qu'il a déjà trouvé, à partir de plusieurs studios, et que tout ce qui y est sauvé automatiquement soit classé par thèmes reliés entre eux (ex. *Elden Ring* → `Jeux vidéo` + `Souls-like`, `Souls-like` ⊂ `Jeux vidéo`).

Il existe déjà :
- trois mémoires disjointes : `memories` (100 faits), `topic_memories`, le vault ;
- une vue « Thèmes » qui regroupe les notes par `tags`, à plat ;
- des exports ponctuels vers le vault (Arène, Lecteur de docs, Flashback, Écriture, Vidéos).

L'index SQLite du Cerveau doit rester reconstructible depuis les `.md`. Le backend est mono-processus.

## Décisions
1. **Journal d'activité brut dans PostgreSQL (`activity_events`)**, alimenté par un point d'entrée backend unique `record_activity` qui ne bloque jamais le studio appelant. Les consultations sont regroupées par objet et par jour. Ce journal n'est pas reconstructible depuis le vault, donc il ne peut pas vivre dans `brain_index.db`.
2. **Distillation quotidienne vers le vault** (`Mémoire/Journal/AAAA-MM-JJ.md`) par un modèle léger, dans une section réservée protégée par sha256. Une modification manuelle entraîne un **Patch** plutôt qu'une écriture (politique Patch-Only d'`ADR-0016`).
3. **Thèmes = tags.** Aucun nouveau champ de classement : une note pivot facultative `Thèmes/<Libellé>.md` (`type: theme`, `theme_slug`, `parent`, `aliases`, `theme_status`) ajoute la hiérarchie (2 niveaux, un seul parent), le libellé et les alias. Tables dérivées `brain_themes` et `brain_theme_aliases`, reconstructibles.
4. **Application automatique encadrée** : à chaque sauvegarde faite par l'IA, les thèmes existants validés sont appliqués. Un thème nouveau est créé en `proposed`, appliqué, et peut être validé ou rejeté en un clic. Un thème rejeté n'est jamais reproposé. Les notes existantes ne reçoivent que des Patchs.
5. **Usage par le tchat** : bloc « Déjà vu ou trouvé » injecté au-dessus d'un seuil de pertinence, avec un budget de tokens, à partir d'une recherche **100 % locale**, plus un outil `memory_recall`. `memories` reste séparé (identité et préférences) et n'est jamais alimenté par la distillation.
6. **Ordonnanceur asyncio dans `lifespan`** (distillation à 03:00, résumé hebdomadaire le lundi à 03:30, résumés de conversations inactives toutes les 10 min), avec des passes bornées et un rattrapage de 7 jours au plus.
7. **Vie privée** : interrupteur global et choix par source, conversation privée, suppression d'une trace ou d'une journée, purge à 12 mois, `Mémoire/` exclu par défaut des partages.

## Options écartées
- **Une note Markdown par activité** : pollue le vault et l'historique Git.
- **Journal dans `brain_index.db`** : casse la reconstructibilité de l'index.
- **Nouveau champ `themes`** distinct des `tags` : créerait deux mécanismes de classement concurrents, alors que la vue « Thèmes » s'appuie déjà sur les tags.
- **Hiérarchie illimitée ou multi-parents** : complexité de validation et risque de cycles, pour un gain faible face à la multi-appartenance d'une note.
- **Télémétrie côté frontend** : moins fiable et contournable.

## Conséquences
- **Positives** : une seule mémoire consultable (« ai-je déjà… ? »), un classement transversal cohérent et rétrocompatible (un tag sans pivot = thème racine), aucune nouvelle dépendance, et un coût IA borné (deux usages du modèle léger seulement).
- **Contraintes** :
  - une migration Alembic (`activity_events`, `users.activity_memory_*`, `conversations.is_private`) ;
  - chaque studio branché doit appeler `record_activity` après son commit métier ;
  - les renommages et fusions de thèmes réécrivent des fichiers (un commit, garde sha256) ;
  - l'historique Git conserve les journaux distillés même après la suppression d'une journée.
