# ADR 0011 — Studios autonomes multi-onglets (`/studio/[tool]`) et pont inter-onglets `BroadcastChannel`

- **Statut** : Accepté
- **Date** : 2026-11-28

## Contexte
Les 13 Studios spécialisés de **cLAIr** (Marchés Financiers, Mes Vidéos, Studio Présentations, Mes Composants, Documents Illustrés, cLAIr Pages, Hermes Agent, Studio Image, Sons & Musique, Blogs, Mode Réviser, DeepSearch, Cours) étaient uniquement accessibles en tant que modales superposées au composant principal `<ChatApp />` sur `/`. L'utilisation simultanée d'un Studio lourd (ex. graphiques TradingView et Screener Finance) et du Tchat dans deux onglets distincts imposait soit de dupliquer tout l'arbre `<ChatApp />` en mémoire, soit de perdre les passerelles métier vers la discussion active.

## Décision
1. **Routes dédiées légères (`/studio/[tool]`)** : exposer chaque Studio autonome via `frontend/app/studio/[tool]/page.tsx` et `StudioStandaloneShell` (`frontend/lib/studio-standalone-registry.ts`), qui vérifient `/api/auth/session` (cookie `HttpOnly` `tchat_session` partagé nativement selon `ADR-0002`, en HTTP `:3001` comme en HTTPS `:3443`) et `/api/config` sans monter `<ChatApp />` ni charger l'historique des conversations.
2. **Pont navigateur même-origine (`BroadcastChannel`)** : acheminer les actions inter-espaces (*Envoyer au tchat*, *Ouvrir un rapport trimestriel en Document Illustré*, *Joindre une vidéo*, synchronisation `logout`) via `BroadcastChannel("clair_cross_tab_v1")` (`frontend/lib/cross-tab-bridge.ts`) avec élection par accusé `ping_chat`/`ack_chat` d'un seul onglet Tchat cible (priorité à l'onglet visible) et repli automatique par ouverture d'un onglet `/?handoff=1` à consommation unique lorsqu'aucun onglet Tchat n'est ouvert.
3. **Concurrence BDD & connexions** : dimensionner le pool PostgreSQL SQLAlchemy (`pool_size=12, max_overflow=24`), sérialiser par utilisateur la double écriture des Watchlists (`_watchlist_user_lock`) hors de la boucle asyncio (`asyncio.to_thread`), et suspendre les pollings de fond dans les onglets masqués (`document.visibilityState === "hidden"`).

## Conséquences
- **Positives** : Multi-écrans et multi-onglets fluides sans duplication mémoire du Tchat, zéro doublon lors d'envois vers le tchat même si plusieurs onglets `/` sont ouverts, préservation du budget de 6 connexions HTTP/1.1 sur `localhost:3001` et absence de blocage SSE sous `uvicorn --workers 1`.
- **Contraintes** : Tout nouveau Studio autonome ajouté à `ToolsModal` doit être déclaré dans `STANDALONE_STUDIO_SPECS` (`studio-standalone-registry.ts`) et ne jamais imbriquer de balise `<a>` à l'intérieur d'un `<button>`.
