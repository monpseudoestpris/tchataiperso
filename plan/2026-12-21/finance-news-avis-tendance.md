# Plan & Deltas de Spécification — Stockage Persistant des Dépêches, Score Moyen & Avis de Tendance

Date : `2026-12-21`  
Domaine : Finance (`specs/04-finance-data-screener-dossier.md`)  
Statut : **TERMINÉ** (deltas fusionnés dans `specs/04-finance-data-screener-dossier.md`)

---

## 1. Objectif

1. **Stockage persistant des dépêches par action (Cache-First)** : ne pas recharger les dépêches à chaque visite d'une action ; les conserver dans `finance_warehouse.db` (`finance_raw_snapshots`, `payload_type = 'news'`) tous providers confondus (EODHD prioritaire, sinon Yahoo) pour qu'en revenant sur une action elles soient déjà là à **0 crédit API / 0 appel réseau**. Un clic explicite sur **Actualiser** (`refresh=true`) récupère les nouvelles dépêches et les **fusionne** (dédupliquées par URL, triées par date décroissante, plafonnées à 30) avec celles déjà stockées.
2. **Score moyen de secours & Consensus 3 états** (`Tendance positive` / `Tendance neutre` / `Tendance négative`) : calculer automatiquement l'avis et un score moyen à partir des dépêches lorsque `sentiment_summary` (EODHD `/api/sentiments`) n'est pas disponible, et afficher le consensus + score moyen + répartition dans :
   - l'onglet **Actualités & Veille IA** (`FinanceNewsPanel`),
   - le **Dossier Valeur** (`FinanceDossierPanel`, section `#dossier-news`),
   - le **Cockpit Pro** (`FinanceCockpitPanel`, colonne 4 *News*, pastille compacte).

---

## 2. Deltas de Spécification (`specs/04-finance-data-screener-dossier.md`)

### ADDED
- **Avis synthétique & score moyen de secours sur les actualités d'une action (`compute_stock_news_opinion` dans `backend/app/finance_news.py`)** :
  - Calcule de manière 100 % déterministe (0 crédit API, compatible Mode Hors-Ligne, sans migration DB) un objet `opinion` (`StockNewsOpinion`) :
    - `trend`: `"positive" | "neutral" | "negative"`
    - `label`: `"Tendance positive" | "Tendance neutre" | "Tendance négative"`
    - `summary`: phrase courte et factuelle en français résumant le consensus et la répartition
    - `positive_count`, `neutral_count`, `negative_count`, `total_count` (`int`)
    - `avg_score`: `float | None` (score moyen normalisé `[-1, +1]` : moyenne des polarités EODHD des dépêches si présentes, sinon `sentiment_summary.avg_normalized` si présent, sinon score moyen issu de la classification lexicale des dépêches)
    - `avg_polarity`: `float | None` (moyenne des polarités EODHD des dépêches si présentes)
    - `signal_source`: `"eodhd" | "lexical" | "mixed" | "sentiment_summary" | "none"`
  - **Classification par article (`classify_news_article_sentiment`)** :
    1. Priorité à `sentiment.polarity` (numérique non booléen) : `>= 0.15` → `"positive"`, `<= -0.15` → `"negative"`, sinon `"neutral"`.
    2. En l'absence de polarité EODHD (repli Yahoo ou dépêche sans score), classifieur lexical financier déterministe bilingue FR/EN sur `title` et `snippet` (avec frontières de mots) : `pos_hits > neg_hits` → `"positive"`, `neg_hits > pos_hits` → `"negative"`, sinon `"neutral"`.
    3. Chaque article exposé reçoit le champ additif `sentiment_label` (`"positive" | "neutral" | "negative"`) sans altérer `sentiment`.
  - **Agrégation en 3 états (`positive` / `neutral` / `negative`)** :
    - Si `total_count == 0` : si `sentiment_summary.avg_normalized` numérique est présent, `>= 0.10` → `"positive"`, `<= -0.10` → `"negative"`, sinon `"neutral"` (`signal_source = "sentiment_summary"`) ; sinon `"neutral"` (`signal_source = "none"`).
    - Si `total_count > 0` avec `avg_polarity` disponible :
      - `"positive"` si `(avg_polarity >= 0.12 et positive_count >= negative_count)` ou `(positive_count > negative_count et avg_polarity >= 0.05)`
      - `"negative"` si `(avg_polarity <= -0.12 et negative_count >= positive_count)` ou `(negative_count > positive_count et avg_polarity <= -0.05)`
      - sinon `"neutral"`.
    - Si `total_count > 0` sans `avg_polarity` (repli lexical seul) :
      - `net_ratio = (positive_count - negative_count) / total_count`
      - `"positive"` si `positive_count > negative_count` et `net_ratio >= 0.15`
      - `"negative"` si `negative_count > positive_count` et `net_ratio <= -0.15`
      - sinon `"neutral"`.
- **Composant UI `FinanceNewsOpinionBanner`** :
  - Affiche le consensus (**Tendance positive** / **Tendance neutre** / **Tendance négative**), le score moyen (90j EODHD ou calculé sur les dépêches), la répartition (`X positives · Y neutres · Z négatives`), une barre proportionnelle et la phrase de synthèse ; variante `compact` (badge) pour le Cockpit Pro.

### MODIFIED
- **Persistance Cache-First des dépêches (`get_cached_or_fetch_eodhd_news_feed` et `_sync_dossier_news`)** :
  - Ancien comportement : TTL automatique de 6 h + filtre `provider="eodhd"` qui ignorait un cache `yahoo_finance` lorsque la clé EODHD était présente, provoquant des rechargements réseau répétés ; un `refresh=true` écrasait les dépêches précédentes.
  - Nouveau comportement : en `refresh=false`, tout snapshot `news` déjà stocké en SQLite (EODHD en priorité, sinon Yahoo) est retourné immédiatement sans expiration automatique (`0` appel réseau, `0` crédit API) ; un premier chargement n'a lieu que si aucune dépêche n'est encore stockée (en ligne) ; sur `refresh=true`, les nouvelles dépêches sont **fusionnées** avec le cache existant (déduplication URL, tri date décroissante, plafond `30`) sans perdre les dépêches précédentes.
- **Contrats API `GET /api/finance/news` (`feed`) et `GET /api/finance/dossier` (`news`)** :
  - Ajout additif rétro-compatible de `opinion: StockNewsOpinion` (et `sentiment_summary` lu depuis le cache SQLite dans `feed` s'il existe) + `sentiment_label` sur chaque article.

### REMOVED
- Aucune suppression ni rupture de contrat existant.
