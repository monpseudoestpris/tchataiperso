# Guide Pas-à-Pas : Installer ou Migrer `cLAIr` (`tchataiperso`) sur une Autre Machine

Ce guide détaille pas à pas comment installer l'application complète — **y compris le Studio de Backtesting Finance propulsé par votre licence à vie VectorBT PRO** et, si vous le souhaitez, vos données existantes — sur un nouveau PC ou serveur (Linux, WSL2 ou macOS).

---

## 0. Comprendre ce qui est dans Git vs hors Git

Pour protéger vos clés API et votre licence privée VectorBT PRO, le dépôt Git ne contient volontairement **aucun secret ni code propriétaire tiers** :

| Élément | Présent dans Git ? | Emplacement | Rôle sur la nouvelle machine |
| :--- | :---: | :--- | :--- |
| Code `frontend/`, `backend/`, migrations SQL (`0001..0039`) & dépendances publiques (`requirements.lock.txt`) | **Oui** | Racine du dépôt | Récupéré par `git clone` |
| Wheel hors-ligne **VectorBT PRO** (`vectorbtpro-*-py3-none-any.whl`) | **Non** *(ignoré)* | `backend/vendor/wheels/` | **1 fichier `.whl` (~4 Mo) à copier** pour activer VectorBT PRO *(sinon repli automatique NumPy/Pandas)* |
| Vos clés API (`.env`) | **Non** *(ignoré)* | `~/.secrets/.env` *(par défaut)* | Créé interactivement par `./scripts/install.sh` (ou recopié manuellement en `chmod 600`) |
| Entrepôt boursier local (`finance_warehouse.db` : cours EODHD, bilans, runs de backtest) | **Non** *(volume)* | Volume Docker `tchataiperso_finance_data` *(ou `backend/finance_data/`)* | *Optionnel* : copiable pour éviter de re-télécharger vos cours EODHD |
| Base principale PostgreSQL (comptes, conversations, listes, stratégies sauvées) | **Non** *(volume)* | Volume Docker `tchataiperso_postgres_data` | *Optionnel* : sauvegardable via `pg_dump` si vous migrez votre historique |

---

## Étape 1 — Sur votre machine actuelle : récupérer le fichier VectorBT PRO (et vos données si souhaité)

### 1.1 Vérifier que le wheel propre `vectorbtpro` est bien présent
Dans le dossier du projet sur votre machine actuelle :

```bash
ls -lh backend/vendor/wheels/
```

Vous devez voir un fichier du type :
`vectorbtpro-2026.10.5-py3-none-any.whl`

> **Et s'il n'est pas là ou si vous avez mis à jour VectorBT PRO dans `~/vbt_pro/.venv` ?**
> Régénérez-le en 2 secondes avec le script intégré (qui purge automatiquement tout jeton/URL privée `direct_url.json`) :
> ```bash
> python3 scripts/package_vbtpro_wheel.py ~/vbt_pro/.venv
> ```

Ce fichier `py3-none-any.whl` est **pur Python et universel** : le même fichier fonctionne sur Ubuntu/Debian/Fedora/Arch, macOS (Intel ou Apple Silicon M1/M2/M3/M4), WSL2 et dans les conteneurs Docker Linux.

### 1.2 *(Optionnel)* Sauvegarder vos données existantes pour les transférer
Si vous souhaitez repartir de zéro sur la nouvelle machine, passez directement à l'**Étape 2**.
Si vous voulez conserver tout votre historique :

```bash
mkdir -p ~/migration_clair

# A. Copier le wheel VectorBT PRO
cp backend/vendor/wheels/vectorbtpro-*.whl ~/migration_clair/

# B. (Optionnel) Exporter l'entrepôt boursier EODHD (cours, bilans Point-in-Time, backtests)
docker cp "$(docker compose ps -q clair-api)":/app/finance_data/finance_warehouse.db ~/migration_clair/finance_warehouse.db

# C. (Optionnel) Exporter la base PostgreSQL (comptes, discussions, filtres persos, stratégies)
./scripts/compose.sh exec -T clair-db pg_dump -U tchat -Fc tchat > ~/migration_clair/clair_postgres.dump
```

Transférez ensuite le dossier `~/migration_clair/` vers la nouvelle machine (clé USB, NAS, Tailscale ou `scp`) :

```bash
scp -r ~/migration_clair user@nouvelle-machine:~/
```

---

## Étape 2 — Sur la nouvelle machine : cloner le projet et placer le wheel VectorBT PRO

Ouvrez un terminal sur la nouvelle machine :

```bash
# 1. Cloner votre dépôt Git
git clone <URL_DE_VOTRE_DEPOT_GIT> ~/Projets/tchataiperso
cd ~/Projets/tchataiperso

# 2. Placer le wheel VectorBT PRO dans backend/vendor/wheels/ AVANT de lancer l'installation
cp ~/migration_clair/vectorbtpro-*.whl backend/vendor/wheels/
```

> **Que se passe-t-il si vous oubliez ou choisissez de ne pas copier le `.whl` ?**
> Rien ne casse : Docker et l'application s'installent et démarrent normalement. L'onglet `7 · Backtest` utilisera simplement le moteur vectorisé autonome (NumPy/Pandas) au lieu de VectorBT PRO jusqu'à ce que vous déposiez le `.whl` et relanciez `./scripts/compose.sh up --build -d clair-api`.

---

## Étape 3 — Lancer l'installation automatique sur la nouvelle machine

Le script `./scripts/install.sh` s'occupe de tout sur un PC vierge :
1. Vérifie et propose d'installer **Docker + Docker Compose v2**, **Python 3.12+**, **Node.js**, `git`, `curl`, `acl`.
2. Génère votre fichier sécurisé `~/.secrets/.env` (`chmod 600`) avec des secrets aléatoires forts (`POSTGRES_PASSWORD`, `SEARXNG_SECRET`, `SESSION_SECRET`) et vous propose de renseigner vos clés API (`LLM_API_KEY`, `EOD_HISTORICAL_DATA_KEY`, `MISTRAL_API_KEY`…).
3. Construit l'image `clair-api` en **installant automatiquement `backend/vendor/wheels/*.whl` hors-ligne** avec `VBT_DOTENV_PATH=/dev/null` et le cache JIT Numba préconfiguré.
4. Exécute toutes les migrations de base de données (jusqu'à `0039_add_finance_backtest_strategies`), crée votre compte administrateur et démarre tous les services.

### Cas A — Installation standard avec Docker *(Recommandé)*

```bash
./scripts/install.sh
```

*(Ajoutez `--lan` si vous voulez aussi accéder à l'application depuis un autre appareil de votre réseau local : `./scripts/install.sh --lan`.)*

Une fois terminé, ouvrez **http://localhost:3001** dans votre navigateur.

### Cas B — Installation locale de développement *(Sans conteneur applicatif)*

Si vous préférez faire tourner Python (`backend/.venv`) et Next.js directement sur la machine hôte (SQLite local) :

```bash
./scripts/install.sh --local
./scripts/dev.sh
```

Le script `install.sh --local` détecte lui aussi automatiquement `backend/vendor/wheels/*.whl` et l'installe dans `backend/.venv`.

---

## Étape 4 — *(Optionnel)* Restaurer vos bases de données transférées à l'Étape 1.2

Si vous aviez exporté vos bases à l'Étape 1.2 et souhaitez retrouver instantanément vos discussions, stratégies et milliers d'historiques boursiers EODHD sous Docker :

### 4.1 Restaurer l'entrepôt boursier `finance_warehouse.db` (0 crédit EODHD consommé)

```bash
# Arrêter brièvement l'API pour copier proprement le fichier SQLite WAL
./scripts/compose.sh stop clair-api

# Copier finance_warehouse.db dans le volume finance_data et fixer l'utilisateur UID 10001
docker compose run --rm --user root -v ~/migration_clair:/backup --entrypoint sh clair-api -c \
  "cp /backup/finance_warehouse.db /app/finance_data/finance_warehouse.db && chown -R 10001:10001 /app/finance_data"

# Redémarrer l'API
./scripts/compose.sh start clair-api
```

### 4.2 Restaurer la base PostgreSQL (`clair_postgres.dump`)

```bash
./scripts/compose.sh stop clair-api

cat ~/migration_clair/clair_postgres.dump | \
  ./scripts/compose.sh exec -T clair-db pg_restore -U tchat -d tchat --clean --if-exists --no-owner

# Appliquer les éventuelles migrations plus récentes puis relancer l'API
./scripts/compose.sh run --rm --no-deps clair-api python -m app.cli migrate-schema
./scripts/compose.sh start clair-api
```

---

## Étape 5 — Vérifier que tout fonctionne à 100 %

1. **Vérifier le parcours global sans appel payant** :
   ```bash
   python3 scripts/smoke.py
   ```
2. **Vérifier que VectorBT PRO est bien le moteur actif** :
   - Ouvrez **http://localhost:3001** → **Mode Finance** → onglet **`7 · Backtest`**.
   - En haut à droite de l'en-tête du Studio de Backtesting, vous devez voir le badge vert :
     **`VectorBT PRO 2026.10.5`**
   - Ou en ligne de commande dans le conteneur :
     ```bash
     ./scripts/compose.sh exec clair-api python -c "from app.finance_backtest_engine import get_backtest_engine_info; print(get_backtest_engine_info())"
     ```
     Résultat attendu :
     `{'engine': 'vectorbtpro', 'label': 'VectorBT PRO 2026.10.5', 'version': '2026.10.5', 'vbtpro_active': True}`

---

## Dépannage Rapide

- **Le badge affiche `Moteur Vectorisé Autonome (NumPy/Pandas)` au lieu de `VectorBT PRO`** :
  Vous avez probablement lancé `./scripts/install.sh` *avant* d'avoir copié le fichier `.whl` dans `backend/vendor/wheels/`. Copiez le `.whl` dans `backend/vendor/wheels/`, puis reconstruisez uniquement l'image API :
  ```bash
  ./scripts/compose.sh up --build -d clair-api
  ```
- **Modifier ou ajouter une clé API plus tard (ex. `EOD_HISTORICAL_DATA_KEY`)** :
  Éditez votre fichier `~/.secrets/.env`, puis relancez :
  ```bash
  ./scripts/compose.sh up -d clair-api
  ```
- **Mettre à jour VectorBT PRO vers une nouvelle version future** :
  1. Mettez à jour votre environnement source `vbt_pro`.
  2. Supprimez l'ancien `.whl` dans `backend/vendor/wheels/` et lancez `python3 scripts/package_vbtpro_wheel.py /chemin/vers/vbt_pro/.venv`.
  3. Reconstruisez l'API : `./scripts/compose.sh up --build -d clair-api`.
