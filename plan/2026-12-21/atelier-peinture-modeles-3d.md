# Plan — Modèles 3D Multi-Parties (Quaternius GLB/glTF + Chevaliers, Soldats, Monstres) & Coloration par Thèmes

- **Créé le** : 2026-12-21
- **Statut** : TERMINÉ

## 1. Demande & Objectif Vérifiable
Étendre l'onglet **Volumes 3D** de l'Atelier Peinture Figurines pour :
1. Charger et afficher les vrais modèles 3D **Quaternius** déposés dans `backend/app/assets/3dmodels/` (`.glb` et `.gltf` : `Imp`, `Puglin`, `Male_Ranger`, `Female_Ranger`, `Male_Peasant`, `Female_Peasant`, + découverte automatique de tout futur pack).
2. Proposer également des figurines multi-parties intégrées (**Chevalier**, **Soldat**, **Monstre**) en plus des formes d'étude (*Sphère*, *Bouclier*, *Drapé*).
3. Permettre de **colorer les modèles selon des thèmes en 1 clic** (incluant le schéma **60/30/10** actif de la roue) **et partie par partie** (Armure/Corps, Cape/Capuche, Cuir/Ceintures, Métal/Armes, Accents), tout en conservant le **Hue Shifting** et les modes **3/5 bandes** et **Zénithal N&B**.

## 2. Deltas de Spécification (`specs/08-creative-studios-media.md`)
### ADDED
- **[Catalogue & Maillages 3D Quaternius (`GET /api/miniature-paint/models`, `GET /api/miniature-paint/models/{model_id}/mesh`)]** :
  - Endpoints authentifiés (`Depends(current_user)`), 100 % locaux et actifs en `offline_mode=True`.
  - Auto-découverte des `.glb` / `.gltf` sous `backend/app/assets/3dmodels/` (en ignorant `Modular Parts/` et `Legacy/`), avec protection stricte contre le path traversal (`MODEL_ID_RE` + confinement `Path.resolve()`).
  - Extraction géométrique pure Python (positions, normales, indices par sous-maillage nommé, normalisation centrée sur socle, classification par rôle de peinture `primary | secondary | leather | metal | accent`) livrée en flux binaire compact (`application/octet-stream`, `X-Content-Type-Options: nosniff`).
- **[Rendu 3D Multi-Parties & Coloration par Thèmes]** :
  - `Miniature3DRenderer` rend chaque partie avec sa propre rampe 5 paliers (couleur de zone + Hue Shifting actif + mode `smooth | bands_3 | bands_5 | zenithal_bw`).
  - 8 thèmes de coloration prédéfinis + édition couleur par zone du modèle.

## 3. Découpage & Suivi des Tranches
- [x] **T4a — Backend parseur glTF/GLB + endpoints `/api/miniature-paint/models*` + pytest** `[Two-Way] · [Runtime] · [~320 lines / 4 files] · [Seams checked: Yes]`
- [x] **T4b — Moteur 3D multi-parties, décodeur binaire, Chevalier/Soldat/Monstre & 8 thèmes** `[Two-Way] · [Runtime] · [~360 lines / 3 files] · [Seams checked: Yes]`
- [x] **T4c — UI sélecteur par catégories, coloration thèmes/zones, tests complets & fusion specs** `[Two-Way] · [Runtime] · [~280 lines / 4 files] · [Seams checked: Yes]`
