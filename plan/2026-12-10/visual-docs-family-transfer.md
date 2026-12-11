# Plan — Documents Illustrés : Partage & Transfert au sein de la Famille

- **Créé le** : 2026-12-10
- **Statut** : TERMINÉ

---

## 1. Demande & Objectif Vérifiable

**Demande utilisateur** :
> « un doc donné faut pouvoir le transférer à un autre utilisateur de la famille (une regle de jeu c'est pour la famille) »

**Objectifs vérifiables** :
1. Depuis la **bibliothèque** (`VisualDocGallery`) ou la **vue détail** (`VisualDocModal`) d'un Document Illustré, un utilisateur membre d'un groupe familial (`family_groups`) peut **envoyer une copie** (par défaut, à un membre ou à **toute la famille**) ou **transférer la propriété** (déplacement vers un membre) d'un document compilé existant — **sans relancer Mistral OCR ni Vision** (0 coût API, assets WebP, couverture et fichiers complémentaires préservés).
2. Le cloisonnement multi-utilisateurs reste **strictement hermétique** :
   - Impossible d'envoyer ou de transférer un document vers un utilisateur hors du même `family_group_id` ou inactif (`404` / `400`).
   - En mode **copie** (`copy`), chaque destinataire reçoit un `VisualDocument` indépendant (nouveau `id`, nouveau `slug`, copie disque dédiée, URLs réécrites) qu'il peut renommer, lire dans sa propre `work_language` ou supprimer sans impacter l'émetteur.
   - En mode **transfert** (`move`), la propriété (`user_id`) bascule vers le destinataire et toutes les liaisons `ConversationVisualDoc` de l'émetteur sont détachées dans la même transaction afin d'éliminer tout accès résiduel.

---

## 2. Deltas de Spécification (`specs/08-creative-studios-media.md`)

> Relire ce fichier depuis le disque après validation/édition utilisateur avant d'écrire les tests et le code, puis fusionner dans [specs/08-creative-studios-media.md](file:///home/chabert/Projets/tchataiperso/specs/08-creative-studios-media.md) une fois toutes les tranches vérifiées.

### `ADDED` — Endpoint `POST /api/visual-docs/{doc_id}/share-family`
- **Authentification & Autorisation** :
  - Requiert `current_user` et que le document appartienne à `user.id` (sinon `404`).
  - Requiert `user.family_group_id is not None` (sinon `400` : *« Vous n'appartenez à aucun groupe familial. »*).
  - Chaque `target_user_id` doit être un utilisateur actif (`User.active == True`), distinct de `user.id` et appartenant au **même** `family_group_id` (sinon `404` : *« Membre de la famille introuvable »*, sans révéler l'existence de comptes externes).
- **Corps de requête (`ShareVisualDocFamilyRequest`)** :
  - `target_user_ids: list[str]` (1 à 12 identifiants dédupliqués ; non vide).
  - `mode: Literal["copy", "move"] = "copy"`.
  - Si `mode == "move"` et `len(target_user_ids) != 1` → rejet `422`.
- **Comportement en mode `copy` (par défaut — envoi de copie à 1 ou plusieurs membres / toute la famille)** :
  - Pour chaque destinataire valide :
    - Génère un `new_doc_id` (UUID) et un `new_slug` (`make_visual_doc_slug(source.title)`).
    - Copie l'arborescence disque `app_data_dir/visual_docs/<source.id>` vers `app_data_dir/visual_docs/<new_doc_id>` (si existante, sans suivre de liens symboliques ; nettoyage automatique en cas d'erreur avant commit).
    - Clone profondément `compiled_markdown`, `pages_meta` et `external_links` en réécrivant :
      - `/api/docs/<old_slug>/` → `/api/docs/<new_slug>/`
      - `/api/visual-docs/<old_doc_id>/supplementary-files/` → `/api/visual-docs/<new_doc_id>/supplementary-files/`
    - Crée un nouveau `VisualDocument` appartenant à `target.id` (conservant `title`, `filename`, `source_type`, `doc_category`, `work_language`, `ocr_model`, `vision_enriched`, `page_count`, `figure_count`, `warnings`).
  - L'émetteur conserve son document original et ses conversations intactes.
- **Comportement en mode `move` (transfert de propriété vers 1 membre)** :
  - Sous verrou `with_for_update()` dans la même transaction :
    - Supprime toutes les liaisons `ConversationVisualDoc` associées à `doc_id` (empêche tout accès croisé résiduel dans les anciens tchats de l'émetteur).
    - Réassigne `item.user_id = target.id` et met à jour `item.updated_at = now()`.
  - Le répertoire disque est conservé tel quel (0 duplication disque).
- **Réponse JSON (`200`)** :
  - `{ "mode": "copy" | "move", "source_doc_id": "<id>", "recipients": [{ "user_id": "...", "username": "...", "doc_id": "...", "slug": "..." }] }`.

### `ADDED` — Interface Utilisateur Famille (`VisualDocModal` & `VisualDocGallery`)
- À l'ouverture de `VisualDocModal`, charge silencieusement `GET /api/family` pour connaître les autres membres actifs du foyer (`otherFamilyMembers`).
- Lorsqu'au moins un autre membre de la famille existe :
  - Un bouton **Famille** (`Send` / `Users`) apparaît dans la barre d'actions de la vue détail (`VisualDocModal`) ainsi qu'en action rapide sur chaque carte de la galerie (`VisualDocGallery`).
  - L'ouverture du panneau dédié permet :
    - de choisir le mode : **Envoyer une copie** (par défaut, coche multi-membres + raccourci **« Toute la famille »**) ou **Transférer la propriété** (sélection unique, avec avertissement clair que le document quittera la bibliothèque de l'émetteur) ;
    - de valider en un clic avec confirmation visuelle (nom des destinataires) ; en mode `move`, le document est retiré immédiatement de la bibliothèque locale et détaché du tchat actif si besoin.

### Critères d'Acceptation Vérifiables
- [ ] `POST /api/visual-docs/{id}/share-family` en mode `copy` vers 1 ou plusieurs membres du même foyer crée des copies indépendantes avec assets WebP, couverture et fichiers complémentaires accessibles par chaque destinataire (`200`) et inaccessibles par les autres (`404`).
- [ ] En mode `copy`, les URLs `/api/docs/<slug>/...` et `/api/visual-docs/<id>/supplementary-files/...` dans `compiled_markdown`, `pages_meta` et `external_links` sont réécrites vers le nouveau `slug` et le nouveau `doc_id`.
- [ ] En mode `move`, le document bascule chez le destinataire, disparaît de la bibliothèque de l'émetteur (`404`), et ses anciennes liaisons `ConversationVisualDoc` sont supprimées.
- [ ] Toute tentative vers un utilisateur hors du foyer, vers soi-même, ou sans groupe familial est rejetée (`400`/`404`/`422`).
- [ ] En mode `move` avec plusieurs destinataires → `422`.
- [ ] L'interface `VisualDocModal` / `VisualDocGallery` affiche le bouton Famille quand d'autres membres existent et exécute copie ou transfert avec retour visuel clair.

---

## 3. Décisions à Valider (One-Way Door / Contrôle d'Accès)

- **Aucun changement de schéma SQL** : réutilisation complète de `visual_documents` et `family_groups`.
- **Contrôle d'accès / transfert inter-utilisateurs** : restreint strictement aux membres actifs du même `family_group_id` ; mode par défaut **`copy`** (l'émetteur garde sa règle de jeu et la famille en reçoit une copie indépendante) + option **`move`** (transfert définitif avec purge des `ConversationVisualDoc` de l'émetteur).

---

## 4. Découpage & Suivi des Tranches

- [x] **T1 — Backend : helper Sprout de clonage disque/URLs + route `POST /api/visual-docs/{doc_id}/share-family` + tests de sécurité**
  `[Two-Way] · [Runtime] · [~220 lines / 4 files] · [Seams checked: Yes]`
- [x] **T2 — Frontend : API client + panneau de partage/transfert famille dans `VisualDocModal` et `VisualDocGallery`**
  `[Two-Way] · [Runtime] · [~220 lines / 5 files] · [Seams checked: Yes]`
- [x] **T3 — Traduction intégrale du texte compilé dans `work_language` (ingestion auto + endpoint `POST /api/visual-docs/{id}/translate` + bouton UI « Traduire le livre »)**
  `[Two-Way] · [Runtime] · [~280 lines / 5 files] · [Seams checked: Yes]`

---

## 5. Journal de Preuves

- **Backend (`T1` + `T3`)** :
  - Modules Sprout : `backend/app/visual_doc_family.py`, `backend/app/visual_doc_translate.py`.
  - Fichiers modifiés : `backend/app/schemas.py`, `backend/app/visual_documents.py`, `backend/app/routers/visual_docs.py`, `backend/tests/test_visual_documents.py`.
  - Commande : `cd backend && PYTHONPATH=. .venv/bin/pytest -q tests/test_visual_documents.py tests/test_family.py` → **`21 passed`**.
- **Frontend (`T2` + `T3`)** :
  - Fichiers modifiés : `frontend/lib/api.ts`, `frontend/components/visual-doc-modal.tsx`, `frontend/components/visual-doc-modal.module.css`, `frontend/components/visual-doc-gallery.tsx`.
  - Vérifications : `npx tsc --noEmit`, `npx eslint`, `node --test tests/visual-doc-markdown.test.mjs`.

---

## 6. Prochaine Tranche

Aucune — plan **TERMINÉ** et deltas fusionnés dans [specs/08-creative-studios-media.md](file:///home/chabert/Projets/tchataiperso/specs/08-creative-studios-media.md).
