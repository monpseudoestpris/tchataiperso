# Épinglage des Conversations (Tchat)

- **Créé le** : 2026-12-09
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Permettre d'épingler / désépingler n'importe quelle conversation pour la retrouver immédiatement en tête de la barre latérale (section **Épinglés** en vue Date, tri prioritaire en vues Thèmes/Espaces) avec persistance en base de données (`conversations.is_pinned`).

## 2. Décisions Validées (One-Way Doors)
- Ajout additif et réversible de la colonne `conversations.is_pinned` (`BOOLEAN NOT NULL DEFAULT FALSE`) via la migration Alembic `0046_add_conversation_pinned.py` (`upgrade` + `downgrade`).

## 3. Découpage & Suivi des Tranches

- [x] **T1 — Backend : Migration `0046`, modèle, schéma, sérialiseur, router & tests**
  `[Two-Way] · [Runtime] · [~110 lines / 6 files] · [Seams checked: Yes]`
- [x] **T2 — Frontend : Type `Conversation`, section `Épinglés`, boutons Pin (sidebar + en-tête) & CSS**
  `[Two-Way] · [Runtime] · [~100 lines / 3 files] · [Seams checked: Yes]`

## 4. Journal de Preuves
- `pytest tests/test_conversation_pin.py tests/test_migrations.py -q` : **5 passed** (persistance `is_pinned`, tri prioritaire, préservation de `updated_at`, migration `0046` `upgrade -> downgrade -> upgrade`).
- `npx tsc --noEmit` : **0 erreur**.
- `node --test tests/focus-discussion-ui.test.mjs tests/spatial-23c-ui.test.mjs` : **8/8 pass**.
- Stack Docker locale (`clair-api` + `clair-web`) reconstruite et redémarrée.

## 5. Prochaine Tranche
Aucune — toutes les tranches sont terminées.
