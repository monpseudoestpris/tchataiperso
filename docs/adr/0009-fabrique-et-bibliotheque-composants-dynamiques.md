# ADR 0009 — Fabrique & Bibliothèque de Composants Dynamiques (« Mes Composants »)

- **Statut** : Accepté
- **Date** : 2026-11-26

## Contexte
Les mini-applications interactives (`WebPage.kind == "app"`) cohabitaient jusqu'ici dans *cLAIr Pages* avec les pages éditoriales et imposaient la génération complète de code HTML/JS, tandis que l'assemblage de briques était confiné à *Code Canvas*. L'utilisateur souhaite un Studio de premier plan permettant de concevoir des outils/composants dynamiques réutilisables (par assemblage modulaire de briques ou via un Wizard QCM bidirectionnel), connectés à tout l'écosystème cLAIr, composables entre eux et épinglables dans la *Boîte à outils* comme dans le tchat `/`.

## Décision
1. **Unification & Persistance dédiée (`0035_add_dynamic_components`)** : sortie de *« Mes Apps »* hors de *cLAIr Pages* (qui redevient 100 % éditorial/A4) vers les tables `dynamic_components` et `dynamic_component_runs` scopées par `user_id`, avec migration idempotente des anciennes `web_pages` (`kind = 'app'`) via `source_web_page_id` tout en conservant la compatibilité API `/api/pages`.
2. **Manifeste Canonique Unique (`ComponentManifest`) & Rendu Hybride** : le Mode `🧱 Briques Lego` et le Mode `🪄 Wizard` produisent et éditent le même schéma JSON strict (entrées riches, connecteurs cLAIr, briques médias, briques UI natives, tchat multi-tours, état persistant `user_state_json` et sous-composants validés en DAG sans cycle `max_depth = 2`). Par défaut, le composant est rendu en **React natif** (`render_mode = "native"`) ; une interface HTML/JS sur-mesure optionnelle (`render_mode = "custom_html"`) s'exécute dans une iframe d'origine opaque `null` conforme à `ADR-0006` via `postMessage`.
3. **Sécurité d'Exécution & Portabilité par Recette** : aucune exécution anonyme publique n'est exposée afin de protéger les données personnelles et les quotas API ; le partage s'effectue via des **recettes `.json` assainies** (sans données privées, historique ni clés) ou par clonage de modèles partagés entre membres authentifiés de l'instance.

## Conséquences
- **Positives** : Zéro duplication entre *Mes Apps* et *Mes Composants*, fiabilité immédiate sans génération HTML fragile par défaut, et accès natif aux connecteurs Finance EODHD, SearXNG, Documents Illustrés, Vidéos, Mémoire, Image et Audio.
- **Contraintes** : Toute lecture de connecteurs internes, d'historique `dynamic_component_runs` ou d'état `user_state_json` filtre strictement par `user_id` ; tout graphe de sous-composants rejette les références circulaires et plafonne la profondeur d'imbrication à `2`.
