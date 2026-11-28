# clAIr — tchat IA personnel

Une application de tchat en français avec **Next.js / React / Tailwind**, **FastAPI** et **PostgreSQL**. Conversation en streaming, historique persistant, choix du modèle, mémoires personnelles, résumé de conversation, documents joints, recherche web SearXNG avec Brave en repli facultatif et génération d'images Ideogram.

La première exécution utilise un **mode démo explicitement signalé**. Il produit des réponses locales déterministes pour vérifier l'interface et la persistance ; il ne contacte aucune IA. Les fournisseurs réels se configurent uniquement dans le backend.

Dans **Paramètres → Apparence de l’application**, 12 thèmes sont disponibles : Clair,
Sombre, Océan, Forêt, Lavande, Sable, Rose, Nuit bleue, Graphite, Aubergine,
Émeraude et Cacao. Le choix s’applique immédiatement, indépendamment du bouton
d’enregistrement des autres paramètres. Il est conservé dans ce navigateur et
synchronisé entre ses onglets ; il ne suit pas le compte sur les autres appareils.
Les documents générés, aperçus intégrés et styles éditoriaux des blogs gardent
leur présentation propre. Si le stockage local est bloqué, le thème reste actif
pendant la page courante et un message indique qu’il ne sera pas mémorisé.

## Sortie du tchat en site HTML

Dans **Sortie → Site HTML**, le tour sélectionné ou la discussion complète est
transformé en page éditoriale par le générateur **clAIr Pages** : synthèse rédigée,
sections thématiques, sommaire, cartes et illustrations SVG adaptées au sujet.
La page contient uniquement la synthèse des informations et les sources utiles :
aucune transcription, aucun volet d’échanges et aucune copie cachée de l’historique
dans le fichier téléchargé.
Les longues discussions sont condensées par étapes, sans supprimer silencieusement
les derniers messages. La page est isolée de la session de l’application ; le
JavaScript généré est désactivé et les appels aux API sont bloqués. Les textes,
SVG et styles restent lisibles sans script.

Chaque page réussie est enregistrée automatiquement et apparaît sous **Pages HTML
attachées** dans la discussion, avec sa date et son périmètre (tour ou discussion).
Le lien ouvre l’instantané enregistré sans appel IA. La liste se recharge à la
réouverture du tchat et au retour de l’onglet de génération. Une discussion modifiée
peut produire un nouvel instantané ; les précédents restent consultables. Les pages
restent privées et sont supprimées avec leur discussion. Les générations en erreur
ne sont jamais enregistrées.

Cette sortie utilise le modèle Pages déjà configuré (`PAGE_MODEL`). Les boutons
**Site HTML** réutilisent le résultat enregistré pour un même contenu et périmètre ;
une génération sur un nouveau contenu et les synthèses longues peuvent nécessiter
plusieurs appels IA. Le bouton **Télécharger .html** dans la page conserve le résultat
affiché sans nouvel appel IA. Les instantanés sont rattachés au tchat ; ils ne sont
pas publiés ni ajoutés à la bibliothèque indépendante Pages. La table `chat_sites`
est créée au démarrage du backend ; la migration additive `0018_add_chat_sites`
permet aussi de l’intégrer au schéma versionné. Si la réponse HTML est tronquée ou non terminée, une seule nouvelle
tentative régénère une synthèse plus compacte (quatre sections, texte et SVG
simplifiés) depuis les mêmes informations. Un document partiel n’est jamais
complété artificiellement par des balises de fermeture.
En mode démo ou si la génération échoue encore, un message
d’indisponibilité précise la cause (délai dépassé, réponse incomplète, refus
d’accès ou crédits insuffisants), sans réintroduire les échanges ni afficher de
détails privés du fournisseur. Si le modèle Pages est refusé comme non pris en
charge, une seconde tentative utilise le modèle par défaut du tchat. **Beau PDF** conserve
l’export documentaire existant. Le rendu exact et la fidélité de la synthèse restent
à relire, comme pour toute sortie générative.

## Démarrer avec Docker (ou installer sur un nouveau PC)

> **Guide complet de migration / nouvelle machine (incluant VectorBT PRO & sauvegarde des bases)** : consultez le pas-à-pas détaillé dans **[docs/INSTALLATION_NOUVELLE_MACHINE.md](docs/INSTALLATION_NOUVELLE_MACHINE.md)**.

En résumé, pour installer l'application sur une autre machine **avec le moteur de Backtesting Finance VectorBT PRO actif** :
1. Sur votre machine actuelle, récupérez le wheel hors-ligne pur Python déjà généré dans `backend/vendor/wheels/vectorbtpro-*.whl` (ou régénérez-le sans jeton privé via `python3 scripts/package_vbtpro_wheel.py ~/vbt_pro/.venv`).
2. Sur la nouvelle machine, clonez le dépôt et déposez ce fichier `.whl` dans `backend/vendor/wheels/` *(si vous ne le copiez pas, l'application démarrera quand même normalement sur son moteur vectorisé autonome NumPy/Pandas)*.
3. Lancez `./scripts/install.sh` : le Dockerfile et le mode `--local` détectent et installent automatiquement tout fichier `.whl` présent dans `backend/vendor/wheels/`.

Le script d'installation prépare un PC neuf de bout en bout (Linux `apt`/`dnf`/`pacman`/`zypper`, WSL2 ou macOS `brew`) : il vérifie et propose d'installer automatiquement les prérequis manquants (Docker Engine + Compose v2, Python 3.12+, Node.js 24, `curl`, `git`, `acl`), crée `.env` en mode `600` avec secrets aléatoires et assistant interactif facultatif pour vos clés API, prépare le fichier Google Cloud ADC (`~/.config/gcloud/application_default_credentials.json`) et ses permissions UID `10001`, télécharge les banques SVG locales, initialise la base, crée le premier administrateur et démarre toute la stack.

```bash
./scripts/install.sh            # Installation complète avec Docker (recommandé)
./scripts/install.sh --all      # Docker + environnement de développement local (venv + Node)
./scripts/install.sh --local    # Installation locale seule (SQLite + Next.js dev)
./scripts/install.sh --lan      # Installe et expose sur le réseau local (http://<IP-LAN>:3001)
./scripts/install.sh --check    # Diagnostic des prérequis sans rien modifier
./scripts/install.sh --help     # Toutes les options (--yes, --skip-system, --skip-gcloud, --skip-smoke)
```

Le script est idempotent : il conserve toujours un `.env` existant, ne recrée pas l'administrateur s'il existe déjà, et n'écrit jamais le mot de passe administrateur dans `.env`. Les ports sont liés à l'interface locale : `clair-web` **3001**, `clair-api` **8001**, `clair-searxng` **8080**, `clair-hermes` **8642** ; PostgreSQL (`clair-db`) reste sur le réseau Docker interne.

```bash
./scripts/compose.sh up --build -d --wait  # démarrer / reconstruire
./scripts/compose.sh logs -f clair-api   # diagnostiquer le backend
./scripts/compose.sh stop                # arrêter sans supprimer les données
python3 scripts/smoke.py            # vérifier le parcours local sans appel payant
```

Les volumes `postgres_data` et `uploads_data` conservent les données après un redémarrage. `docker compose down -v` les **efface**. Une sauvegarde doit couvrir la base et les fichiers ; les volumes seuls ne constituent pas une sauvegarde.

### Développement avec Docker

Après l'installation initiale, lancez les trois services avec rechargement automatique :

```bash
./scripts/compose.sh dev
```

Le site est accessible sur http://localhost:3001. Les modifications dans `backend/app` relancent FastAPI ; celles du frontend sont prises en compte par Next.js sans reconstruire l'image. `Ctrl+C` arrête les services sans supprimer les données. Après une modification des dépendances ou du `.env`, relancez la commande. Ce mode utilise les mêmes données PostgreSQL et fichiers joints que le lancement Docker normal.

### Accès depuis une autre machine du réseau local

Ajoutez `--lan` pour rendre le site accessible via l'adresse IP de la machine, en plus de http://localhost:3001 :

```bash
./scripts/compose.sh up --build -d --wait --lan  # production
./scripts/compose.sh dev --lan                   # développement Docker
./scripts/dev.sh --lan                           # développement sans Docker
```

Le script détecte l'IP locale (forçable avec `LAN_IP=192.168.x.y`), affiche l'URL `http://<IP>:3001`, publie le port 3001 sur toutes les interfaces et ajoute cette origine à `CORS_ORIGINS`. L'API (8001) reste liée à `127.0.0.1` : le proxy Next lui transmet les requêtes. Ouvrez le port 3001 dans le pare-feu si besoin (`sudo ufw allow 3001/tcp`). Relancez sans `--lan` pour revenir au mode local seul. Le trafic est en HTTP clair : réservez ce mode à un réseau de confiance et n'exposez pas ce port sur Internet.

Les routes de données exigent une session. L'inscription est fermée : un administrateur connecté crée une invitation dans le panneau Utilisateurs, puis transmet le lien à usage unique. Les conversations, mémoires et pièces jointes sont cloisonnées par compte dans la base partagée. Derrière HTTPS, configurez `SESSION_COOKIE_SECURE=true` avant de démarrer le backend; ne publiez pas le backend directement.

## Brancher vos API

Modifiez le fichier **`.env` ignoré par Git**, puis recréez le backend :

```dotenv
DEMO_MODE=false
LLM_API_KEY=...
BRAVE_API_KEY=...
DUCKDUCKGO_ENABLED=false
MISTRAL_API_KEY=...
OCR_MODEL=mistral-ocr-4-1
VISION_MODEL=openai/gpt-4o-mini
IDEOGRAM_API_KEY=...
```

```bash
./scripts/compose.sh up --build -d clair-searxng clair-api
```

Seule `LLM_API_KEY` est nécessaire au tchat réel. La recherche utilise d'abord SearXNG, lancé par Compose sur le réseau privé, puis Brave si SearXNG échoue ou ne renvoie aucun résultat. `BRAVE_API_KEY` reste facultative. `SEARXNG_SECRET` est généré automatiquement pour un nouveau `.env` et complété par `scripts/compose.sh` dans un `.env` existant. Ne mettez jamais les clés API dans une variable `NEXT_PUBLIC_*`, un message de tchat ou un fichier suivi par Git. Dans l'environnement cloud, utilisez les paramètres sécurisés de l'environnement ; les variables injectées dans le shell prennent aussi priorité pour les clés dans Compose.

Avant chaque recherche web, `SEARCH_QUERY_MODEL` reformule la question à partir du résumé et des quatre derniers messages précédents. Mistral Small est utilisé par défaut via `LLM_BASE_URL` et `LLM_API_KEY`; en cas d'échec, la recherche conserve la question originale. Cette requête de reformulation ajoute un appel au modèle uniquement lorsque la recherche web est activée.

DeepSearch et le Mode Apprendre conservent les sources et leurs passages documentaires avec le rapport. Les citations retrouvent leurs documents dans les exports HTML ; les références locales sont remappées lors d’un export de conversation complète. Le texte est affiché après le contrôle documentaire ; les étapes de progression restent visibles pendant la recherche et la rédaction. Sans document exploitable, la rédaction est refusée. Les chiffres non étayés sont retirés ; si des références invalides ou un avis de révision persistent, un avis de révision remplace le rapport. Une relecture par modèle indisponible est signalée et ne vaut pas validation. La présence d'un chiffre dans un document ne démontre pas à elle seule que sa population, sa période et sa définition conviennent à la comparaison. Le registre distingue désormais la présence numérique, les affirmations étayées après examen sémantique sur un passage exact et les réécritures réellement appliquées. Le plan reste hors du périmètre de réparation ; les corrections visent des affirmations localisées. Une sous-question n’est déclarée couverte qu’avec des preuves adaptées à son objet (données d’emploi, projections, textes applicables, etc.). L’épuisement du budget ou l’absence de nouvelle requête ne vaut pas preuve de couverture. Les lacunes restent visibles dans le rapport.

Pendant DeepSearch, le bouton **Voir l’activité** ouvre un suivi facultatif des étapes, requêtes, résultats trouvés, documents retenus et pages dont le texte a effectivement été récupéré. Fermer la modale laisse la recherche continuer. Le bouton reste disponible sur la réponse terminée. Le journal détaillé est conservé pendant la session de la page ; après rechargement, la modale présente les sources enregistrées avec le rapport. Ce suivi expose les opérations observables, sans les brouillons ni le raisonnement interne des modèles.

Par défaut (`DEEP_SEARCH_ENGINE=sonar`), DeepSearch délègue l'investigation complète au modèle `perplexity/sonar-deep-research` via OpenRouter. Le modèle réalise de manière autonome ses explorations web multi-sources, ses confrontations de données et sa rédaction structurée avec citations sourcées `[1]`, `[2]`. Les flux sont transmis en continu (SSE) avec capture des sources et archivage automatique des rapports en base et exports HTML/PDF. Le pipeline multi-étapes interne (`DEEP_SEARCH_ENGINE=pipeline`) reste disponible en option.

| Fonction | Intégration | Comportement sans clé |
| --- | --- | --- |
| Modèles de tchat et vision | API compatible OpenAI, OpenRouter par défaut | Mode démo, ou message explicite si la démo est désactivée |
| Recherche web | SearXNG local, puis Brave Search API et secours DuckDuckGo Instant Answers optionnel | SearXNG inclus dans Compose ; clé Brave et secours DuckDuckGo (`DUCKDUCKGO_ENABLED=true`) facultatifs |
| DOCX, texte, Markdown, CSV, JSON | Extraction locale Python | Disponible sans fournisseur |
| PDF, même avec texte, et images | Mistral OCR 4.1 avec annotations des figures | `MISTRAL_API_KEY` requise en mode réel |
| Pages et images sans texte | Modèle dédié `VISION_MODEL`, via `LLM_BASE_URL` et `LLM_API_KEY` | Erreur explicite si le secours vision n'est pas configuré |
| Génération d'images | Ideogram | Bouton désactivé |

Les modèles proposés dans `.env.example` sont des exemples d'identifiants OpenRouter. Vérifiez leur disponibilité sur votre compte ; `DEFAULT_MODEL` doit appartenir à la liste `LLM_MODELS`. Pour un fournisseur direct, changez aussi `LLM_BASE_URL`, la clé et les identifiants. Un seul endpoint de conversation est configuré à la fois. Chaque modèle doit annoncer correctement sa capacité `vision`.

### Secours DuckDuckGo

Dans `.env`, activez `DUCKDUCKGO_ENABLED=true` pour autoriser l’API officielle **Instant Answers**, sans clé ni dépendance supplémentaire. Brave reste prioritaire : DuckDuckGo est sollicité une fois si Brave n’est pas configuré, échoue ou ne renvoie aucun résultat. L’option est désactivée par défaut et aucun appel n’est effectué en mode démo.

Instant Answers fournit des résumés, définitions et sujets associés ; sa couverture est plus limitée qu’une recherche web complète, notamment pour l’actualité et les questions précises. Le tchat identifie les sources DuckDuckGo et explique le recours au secours. Si aucune source exploitable n’est trouvée, il affiche une erreur avant d’appeler le modèle ; désactivez Web pour continuer sans recherche.

Après récupération de cette version et modification du `.env`, reconstruisez les services :

```bash
./scripts/compose.sh up -d --build --wait
```

### Lecture des pièces jointes

En mode réel, chaque nouveau PDF ou image est analysé dès l'ajout par `OCR_MODEL` (Mistral OCR 4.1 par défaut). Le texte, les tableaux Markdown et les annotations détaillées des figures sont conservés par page. Chaque page sans texte est décrite par `VISION_MODEL` : pour un PDF, le backend rend la page entière avec PDFium. Ce modèle doit réellement prendre en charge les images ; il est indépendant du modèle de discussion et n'a pas besoin d'être ajouté au sélecteur `LLM_MODELS`.

Ouvrez **Contenu extrait** sous une pièce jointe, avant ou après l'envoi, pour consulter les pages et les descriptions. La transcription OCR brute est affichée par défaut, sans résumé ni reformulation ; le rendu Markdown reste disponible via **Mise en forme**. L'analyse documentaire complémentaire est séparée et repliée : elle ne remplace pas le texte extrait. Les consignes d'annotations demandent une transcription verbatim des textes des figures, dans leur langue originale, et des descriptions détaillées sans recherche de concision. Le secours vision dispose de 8000 tokens de sortie et refuse une réponse signalée comme coupée. Les passages illisibles restent incertains : aucune fidélité parfaite ne peut être garantie par un OCR génératif.

Le résultat est chargé à la demande et accessible uniquement au propriétaire. Le chat et ses résumés réutilisent cette analyse, sans nouvel appel OCR à chaque message. Le chat reçoit le texte OCR et les descriptions, pas une synthèse substituée au document ; il utilise le budget de contexte disponible au lieu d'une coupure fixe à 16000 caractères. Si les pièces jointes dépassent ce budget, des extraits sont répartis entre les pages, avec un avertissement de sélection ; leur extraction complète reste consultable, sans garantie que chaque réponse prenne en compte tous les détails. Joignez à nouveau un ancien document pour bénéficier des nouvelles consignes d'analyse ; aucune réanalyse payante n'est déclenchée automatiquement.

Limites : 300 pages par PDF, lots OCR de 8 pages, 8 Mo par image et `MAX_UPLOAD_MB` par fichier ; résultat structuré limité à 4 Mo, réponse OCR à 8 Mo par lot, délai global de 10 minutes. Les dépassements ou erreurs fournisseur refusent l'ajout au lieu d'enregistrer une analyse prétendument complète. L'OCR, ses annotations et les appels vision peuvent chacun être facturés. Le document est envoyé à Mistral ; les pages/images sans texte sont aussi envoyées au fournisseur LLM configuré. L'annotation documentaire est un relevé complémentaire, pas la transcription ni la description exhaustive des figures : Mistral n'y fournit que les huit premières images du lot.

Avec `DEMO_MODE=true`, aucun OCR ni appel vision n'est effectué : seuls les textes locaux restent disponibles et les PDF sans texte sont refusés. Les anciennes pièces jointes ne sont pas réanalysées automatiquement ; joignez-les à nouveau pour obtenir l'analyse complète.

Pour une base existante, sauvegardez la base et les fichiers, puis appliquez la migration avant de redémarrer : `cd backend && .venv/bin/python -m app.cli migrate-legacy` en local, ou `./scripts/compose.sh run --rm clair-api python -m app.cli migrate-legacy` avec Docker. Les extractions historiques restent inchangées.

Sur une machine standard, le wrapper utilise simplement `compose.yaml` ; `docker compose up --build -d` fonctionne aussi après création du `.env`. Dans un cloud avec proxy TLS, il active `compose.cloud.yaml` si `SSL_CERT_FILE` ou `CLOUD_CA_BUNDLE` désigne un bundle de confiance fourni par la plateforme. Le bundle passe comme secret BuildKit à l'installation et comme montage en lecture seule au backend et à SearXNG, avec les paramètres du proxy pour leurs appels sortants. TLS et les empreintes des paquets restent vérifiés ; aucun certificat personnalisé n'est embarqué dans Git ou les images.

Les services externes reçoivent les éléments nécessaires à leur fonction : contexte du tchat au LLM, requête à SearXNG puis éventuellement à Brave ou DuckDuckGo selon le fournisseur utilisé, document à Mistral si l'OCR est utilisé, prompt à Ideogram. SearXNG transmet la recherche aux moteurs amont qu'il utilise. Les logs du backend contiennent le texte envoyé au moteur de recherche pour faciliter le diagnostic ; évitez de partager ces logs sans les vérifier. La recherche consulte des **titres, URL et extraits** ; elle ne lit pas automatiquement les pages intégrales. Les images Ideogram sont téléchargées depuis les hôtes exacts de `IDEOGRAM_IMAGE_HOSTS` (`ideogram.ai` par défaut), sans redirection ni transmission de la clé au CDN. Si Ideogram retourne un autre hôte, vérifiez-le avant de l'ajouter ici et à la politique réseau du cloud.

Les choix économiques et les alternatives **Tavily, SearXNG, Supabase, PowerSync, pgvector** sont détaillés dans [le comparatif des services](docs/services.md). Les tarifs actuels n'ont pas été vérifiés depuis ce cloud : les sites documentaires étaient bloqués par sa politique réseau.

## Historique et mémoire

- L'historique complet des messages reste dans la base.
- Un résumé progressif condense les échanges anciens et accompagne les messages récents dans le contexte du modèle. Réglez `SUMMARY_MODEL` (`openai/gpt-4o-mini`), `SUMMARY_EVERY_MESSAGES` (12), `MAX_SUMMARY_CHARS` (6000), `SUMMARY_TEMPERATURE` (0.2) et `SUMMARY_MAX_TOKENS` (900) dans `.env`.
- Les mémoires personnelles sont des informations que vous ajoutez explicitement, consultables et supprimables dans le panneau Mémoire. Elles sont injectées dans les conversations.
- Les compétences sont des prompts personnels réutilisables, enregistrés en base et sélectionnables par conversation. Le modèle IA configuré peut en proposer une amélioration ; elle reste un brouillon jusqu'à son enregistrement explicite.
- Le budget de contexte se règle avec `MAX_CONTEXT_CHARS` (60000). Pour les réponses du modèle, `LLM_TEMPERATURE` (0.7) et `LLM_MAX_TOKENS` (2048) sont également configurables dans `.env`.
- Les fichiers sont conservés sur un volume privé ; leurs métadonnées et le texte extrait sont enregistrés en base.

Le résumé peut perdre des détails ; ce n'est pas une seconde copie fidèle de l'historique. Les documents et mémoires sont bornés par la limite de contexte, donc tout le contenu stocké n'est pas forcément transmis à chaque tour. Supprimer une mémoire ne réécrit pas les messages et résumés où vous aviez déjà évoqué cette information. Supprimez aussi les conversations concernées si nécessaire. Pas de recherche vectorielle ni de synchronisation hors ligne dans cette première version.

## Développement sans Docker

Prérequis : Python 3.12+, Node.js 24 et npm.

```bash
./scripts/install.sh --local
./scripts/dev.sh
```

Le backend utilise alors SQLite (fichier dans `backend/data`) et le frontend Next en développement. Il s'agit de données distinctes des volumes PostgreSQL Docker. Arrêtez Compose avant de réutiliser les ports 3001/8001. Le script charge le `.env` racine pour le backend ; le proxy Next pointe vers le backend local.

```bash
cd backend
.venv/bin/python -m pytest
.venv/bin/python -m app.cli migrate-schema
.venv/bin/python -m app.cli create-admin --username mon-identifiant
.venv/bin/python -m app.cli migrate-legacy --owner mon-identifiant
cd ../frontend
npm run typecheck
npm run build
cd ..
python3 scripts/smoke.py
```

Les commandes de migration/création du compte sont requises avant de démarrer une base locale. Pour une base existante, sauvegardez la base et les fichiers, puis attribuez l'historique à un administrateur explicitement choisi avec `migrate-legacy`. Les tests fournisseurs utilisent des réponses simulées, sans facturation. `smoke.py` vérifie le refus anonyme, vous demande les identifiants, puis exerce le tchat en mode démo et nettoie les données temporaires. En mode réel, il vérifie la connexion et la configuration sans déclencher de génération payante. `SMOKE_USERNAME` et `SMOKE_PASSWORD` permettent d'automatiser cette connexion.

## Organisation

```text
frontend/             Next App Router, composants React, Tailwind, client SSE
backend/app/          API, authentification, modèles SQLAlchemy, contexte et fournisseurs
backend/migrations/   Migrations versionnées et reprise des données existantes
backend/tests/        Tests API, persistance et fournisseurs simulés
compose.yaml          Frontend + backend + PostgreSQL avec contrôles de santé
scripts/install.sh    Installation complète sur un nouveau PC (Docker, local, --all, --check)
scripts/install_lib/  Modules de l'installeur (prérequis système, .env sécurisé, Google Cloud ADC)
scripts/compose.sh    Compose avec prise en charge du proxy TLS cloud
scripts/dev.sh        Démarrage local des deux serveurs
scripts/smoke.py      Parcours de validation via le proxy frontend
scripts/package_vbtpro_wheel.py  Génération hors-ligne sans secret du wheel VectorBT PRO
docs/INSTALLATION_NOUVELLE_MACHINE.md  Guide pas-à-pas d'installation / migration sur un autre PC
docs/architecture.md  Flux et décisions techniques
docs/services.md      Services, alternatives et maîtrise du budget
```

## Périmètre de cette version

Cette version prend en charge les comptes sur invitation et l'isolation par compte, mais lie ses ports à l'interface locale. Avant toute exposition, configurez HTTPS, `SESSION_COOKIE_SECURE=true`, des origines autorisées précises et des sauvegardes testées de la base et des fichiers. Les quotas par utilisateur ne sont pas encore appliqués; la configuration fournie n'est pas un déploiement public prêt à l'emploi.

Les véritables appels LLM, Brave, DuckDuckGo, OCR et Ideogram doivent être vérifiés avec la configuration nécessaire et les domaines autorisés. Le mode démo et les tests simulés ne valident pas un abonnement ou un fournisseur distant.
