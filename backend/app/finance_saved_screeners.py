"""Gestion des « Filtres persos » du Screener boursier (Module Sprout).

Responsabilités :
- Initialisation idempotente par utilisateur des 19 filtres Uncle Stock (anciennement « Autres »),
  pré-classés en 4 catégories modifiables avec anti-résurrection (`is_deleted` sur `seed_key`).
- Validation stricte, normalisation et résumé automatique de `config_json`.
- Opérations CRUD, classement par catégorie, renommage groupé de catégorie, épinglage (`is_pinned`)
  et réordonnancement (`position`).
- Synchronisation miroir dans `finance_warehouse.db` (`ADR-0001`) sous verrou par utilisateur (`ADR-0011`).
"""

from __future__ import annotations

import logging
import math
import sqlite3
import threading
import zlib
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import Settings
from .finance_screener_presets_uncle_stock import UNCLE_STOCK_OTHER_PRESETS
from .finance_warehouse import (
    load_user_saved_screeners_from_warehouse,
    sync_user_saved_screeners_to_warehouse,
    warehouse_db_path,
)
from .models import FinanceSavedScreener

_logger = logging.getLogger("uvicorn.error")

PERSONAL_FILTERS_FAMILY_ID = "filtres_persos"
DEFAULT_PERSONAL_CATEGORY = "Mes stratégies"

DEFAULT_UNCLE_STOCK_CATEGORIES: dict[str, str] = {
    "us_baggers_monde_2_2": "Baggers & Multibaggers",
    "us_baggers_europe_20": "Baggers & Multibaggers",
    "us_baggers_europe_2": "Baggers & Multibaggers",
    "us_ultra_baggers_mix_gp": "Baggers & Multibaggers",
    "us_ultra_baggers_cro": "Baggers & Multibaggers",
    "us_ultra_baggers_cyc": "Baggers & Multibaggers",
    "us_ultra_baggers_mix_ps": "Baggers & Multibaggers",
    "us_abadie_deep_val_ncav": "Deep Value & NCAV",
    "us_abadie_deep_val_expert": "Deep Value & NCAV",
    "us_ncav_nncw": "Deep Value & NCAV",
    "us_ncac_067_ev_eb_eu": "Deep Value & NCAV",
    "us_ncav_067_ev_eb_nae": "Deep Value & NCAV",
    "us_micro_cap_pio_n": "Deep Value & NCAV",
    "us_strategie_1_conqu": "Conquérir la Bourse",
    "us_strategie_3_conq": "Conquérir la Bourse",
    "us_strategie_4_conqu": "Conquérir la Bourse",
    "us_greenblatt_scor": "Qualité & Greenblatt",
    "us_greenblatt_magic": "Qualité & Greenblatt",
    "us_uncle_stock_score_eu": "Qualité & Greenblatt",
}

_SAVED_SCREENER_STRIPE_LOCKS: tuple[threading.Lock, ...] = tuple(threading.Lock() for _ in range(64))

_ALLOWED_TIMEFRAMES = {"day", "week", "month", "quarter"}
_ALLOWED_ASSET_TYPES = {"", "stock", "etf", "fund"}
_ALLOWED_UNIVERSE_TYPES = {"all", "watchlist"}
_ALLOWED_SCORING_METHODS = {"percentile", "zscore_msci"}
_ALLOWED_COLUMN_GROUPS = {
    "preset",
    "overview",
    "valuation",
    "quality",
    "dividends",
    "scores_iv",
    "technical",
    "long_term",
    "custom",
}
_ALLOWED_RULE_KINDS = {"metric", "score", "compare", "signal"}
_ALLOWED_METRIC_OPS = {"gt", "gte", "lt", "lte", "eq", "neq", "between", "is_not_null"}
_ALLOWED_COMPARE_OPS = {"gt", "gte", "lt", "lte"}
_OP_SYMBOLS = {"gt": ">", "gte": "≥", "lt": "<", "lte": "≤", "eq": "=", "neq": "≠"}
_TF_SHORT = {"day": "Jour", "week": "Sem.", "month": "Mois", "quarter": "3 Mois"}


def saved_screener_user_lock(user_id: str) -> threading.Lock:
    """Sérialise par utilisateur les écritures des filtres persos (ORM + miroir SQLite WAL)."""
    return _SAVED_SCREENER_STRIPE_LOCKS[zlib.crc32(user_id.encode("utf-8")) % len(_SAVED_SCREENER_STRIPE_LOCKS)]


def _finite_float(val: Any, field_label: str) -> float:
    if isinstance(val, bool) or val is None or val == "":
        raise ValueError(f"Valeur numérique requise pour {field_label}.")
    try:
        f = float(val)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Valeur numérique invalide pour {field_label}.") from exc
    if not math.isfinite(f):
        raise ValueError(f"Valeur numérique non finie pour {field_label}.")
    return f


def _clean_str_list(raw: Any, *, max_items: int = 40, upper: bool = False) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    for item in raw:
        s = str(item or "").strip()
        if not s:
            continue
        norm = s.upper() if upper else s
        if norm not in out:
            out.append(norm[:80])
        if len(out) >= max_items:
            break
    return out


def _normalize_rules(raw_rules: Any) -> list[dict[str, Any]]:
    if raw_rules is None:
        return []
    if not isinstance(raw_rules, list):
        raise ValueError("La liste des règles du filtre est invalide.")
    out: list[dict[str, Any]] = []
    for r in raw_rules[:50]:
        if not isinstance(r, dict):
            raise ValueError("Chaque règle du filtre doit être un objet JSON.")
        kind = str(r.get("kind") or "").strip().lower()
        if kind not in _ALLOWED_RULE_KINDS:
            raise ValueError(f"Type de règle non pris en charge : {kind!r}.")
        tf_raw = str(r.get("timeframe") or "").strip().lower()
        tf_part = {"timeframe": tf_raw} if tf_raw in _ALLOWED_TIMEFRAMES else {}

        if kind == "compare":
            left = str(r.get("left") or "").strip()[:80]
            right = str(r.get("right") or "").strip()[:80]
            op = str(r.get("op") or "gt").strip().lower()
            if not left or not right or left == right:
                raise ValueError("Une règle de comparaison requiert deux champs distincts.")
            if op not in _ALLOWED_COMPARE_OPS:
                raise ValueError(f"Opérateur de comparaison invalide : {op!r}.")
            entry: dict[str, Any] = {"kind": "compare", "left": left, "op": op, "right": right, **tf_part}
            if r.get("multiplier") is not None and r.get("multiplier") != "":
                mult = _finite_float(r["multiplier"], "multiplier")
                if mult != 1.0:
                    entry["multiplier"] = round(mult, 4)
            out.append(entry)
            continue

        field = str(r.get("field") or "").strip()[:80]
        if not field:
            raise ValueError("Nom de champ manquant dans une règle du filtre.")
        if kind == "score" and field.startswith("score:"):
            field = field[6:]

        if kind == "signal":
            op_sig = str(r.get("op") or "eq").strip().lower()
            raw_val = r.get("value")
            if op_sig == "in" and isinstance(raw_val, list):
                vals = [int(_finite_float(x, field)) for x in raw_val[:10]]
                out.append({"kind": "signal", "field": field, "op": "in", "value": vals, **tf_part})
            else:
                val_num = int(_finite_float(raw_val, field))
                out.append({"kind": "signal", "field": field, "op": "eq", "value": val_num, **tf_part})
            continue

        op_m = str(r.get("op") or "gte").strip().lower()
        if op_m not in _ALLOWED_METRIC_OPS:
            raise ValueError(f"Opérateur de critère invalide : {op_m!r}.")
        if op_m == "is_not_null":
            out.append({"kind": kind, "field": field, "op": "is_not_null", **tf_part})
        elif op_m == "between":
            lo = _finite_float(r.get("value"), f"{field} (min)")
            hi = _finite_float(r.get("value_max"), f"{field} (max)")
            if lo > hi:
                lo, hi = hi, lo
            out.append({"kind": kind, "field": field, "op": "between", "value": lo, "value_max": hi, **tf_part})
        else:
            val_f = _finite_float(r.get("value"), field)
            out.append({"kind": kind, "field": field, "op": op_m, "value": val_f, **tf_part})
    return out


def _normalize_ranking_weights(raw_weights: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_weights, list):
        return []
    out: list[dict[str, Any]] = []
    for w in raw_weights[:20]:
        if not isinstance(w, dict):
            continue
        field = str(w.get("field") or "").strip()[:80]
        if not field:
            continue
        weight = _finite_float(w.get("weight", 1.0), f"poids ({field})")
        if weight <= 0:
            continue
        out.append({"field": field, "weight": round(weight, 4), "asc": bool(w.get("asc", False))})
    return out


def validate_and_normalize_filter_config(raw: Any) -> dict[str, Any]:
    """Valide et normalise un objet de configuration de filtre Screener personnel."""
    if not isinstance(raw, dict):
        raise ValueError("La configuration du filtre doit être un objet JSON.")

    tf = str(raw.get("timeframe") or "day").strip().lower()
    if tf not in _ALLOWED_TIMEFRAMES:
        tf = "day"

    asset_type = str(raw.get("asset_type") or "").strip().lower()
    if asset_type not in _ALLOWED_ASSET_TYPES:
        asset_type = ""

    universe_type = str(raw.get("universe_type") or "all").strip().lower()
    if universe_type not in _ALLOWED_UNIVERSE_TYPES:
        universe_type = "all"
    universe_value = str(raw.get("universe_value") or "").strip()[:80] or None
    if universe_type != "watchlist":
        universe_value = None

    raw_hyg = raw.get("hygiene") if isinstance(raw.get("hygiene"), dict) else {}
    raw_min_turn = raw_hyg.get("min_turnover_3m_eur", raw.get("min_turnover_3m_eur"))
    min_turn: float | None = None
    if raw_min_turn is not None and raw_min_turn != "" and not isinstance(raw_min_turn, bool):
        parsed_turn = _finite_float(raw_min_turn, "min_turnover_3m_eur")
        min_turn = max(0.0, round(parsed_turn, 0)) if parsed_turn > 0 else None

    hygiene = {
        "min_turnover_3m_eur": min_turn,
        "exclude_financials_reits": bool(
            raw_hyg.get("exclude_financials_reits", raw.get("exclude_financials_reits", False))
        ),
        "exclude_utilities": bool(raw_hyg.get("exclude_utilities", raw.get("exclude_utilities", False))),
        "beneish_guardrail": bool(raw_hyg.get("beneish_guardrail", raw.get("beneish_guardrail", False))),
    }

    scoring_method = str(raw.get("scoring_method") or "percentile").strip().lower()
    if scoring_method not in _ALLOWED_SCORING_METHODS:
        scoring_method = "percentile"

    sort_by = str(raw.get("sort_by") or "market_cap").strip()[:80] or "market_cap"
    sort_dir = "asc" if str(raw.get("sort_dir") or "desc").strip().lower() == "asc" else "desc"

    col_group = str(raw.get("column_group") or "preset").strip().lower()
    if col_group not in _ALLOWED_COLUMN_GROUPS:
        col_group = "preset"

    preset_columns = _clean_str_list(raw.get("preset_columns"), max_items=40)
    custom_columns = _clean_str_list(raw.get("custom_columns"), max_items=40)

    return {
        "timeframe": tf,
        "asset_type": asset_type,
        "universe_type": universe_type,
        "universe_value": universe_value,
        "index_codes": _clean_str_list(raw.get("index_codes"), max_items=30, upper=True),
        "market_zones": [z.lower() for z in _clean_str_list(raw.get("market_zones"), max_items=12)],
        "countries": _clean_str_list(raw.get("countries"), max_items=40),
        "exchanges": _clean_str_list(raw.get("exchanges"), max_items=40, upper=True),
        "sector": str(raw.get("sector") or "").strip()[:80],
        "currency": str(raw.get("currency") or "").strip().upper()[:16],
        "cap_category": str(raw.get("cap_category") or "").strip()[:60],
        "search": str(raw.get("search") or "").strip()[:100],
        "only_with_fundamentals": bool(raw.get("only_with_fundamentals", False)),
        "hygiene": hygiene,
        "advice_filter": str(raw.get("advice_filter") or "").strip()[:40],
        "category_filter": str(raw.get("category_filter") or "").strip()[:40],
        "scoring_method": scoring_method,
        "sector_neutral": bool(raw.get("sector_neutral", False)),
        "anti_value_trap_gate": bool(raw.get("anti_value_trap_gate", False)),
        "sort_by": sort_by,
        "sort_dir": sort_dir,
        "column_group": col_group,
        "preset_columns": preset_columns,
        "custom_columns": custom_columns,
        "ranking_weights": _normalize_ranking_weights(raw.get("ranking_weights")),
        "rules": _normalize_rules(raw.get("rules")),
        "relaxed_rules": _normalize_rules(raw.get("relaxed_rules")),
    }


def build_saved_filter_description(config: dict[str, Any]) -> str:
    """Construit un résumé synthétique lisible d'une configuration de filtre perso."""
    parts: list[str] = []
    for r in (config.get("rules") or [])[:5]:
        kind = r.get("kind")
        if kind == "compare":
            mult = r.get("multiplier")
            mult_txt = f"{mult}× " if mult and mult != 1 else ""
            parts.append(f"{r.get('left')} {_OP_SYMBOLS.get(r.get('op', 'gt'), r.get('op'))} {mult_txt}{r.get('right')}")
        elif r.get("op") == "between":
            parts.append(f"{r.get('field')} ∈ [{r.get('value')} ; {r.get('value_max')}]")
        elif r.get("op") == "is_not_null":
            parts.append(f"{r.get('field')} renseigné")
        else:
            parts.append(f"{r.get('field')} {_OP_SYMBOLS.get(r.get('op', 'gte'), r.get('op'))} {r.get('value')}")
    extra_rules = max(0, len(config.get("rules") or []) - 5)
    if extra_rules > 0:
        parts.append(f"+{extra_rules} critère(s)")

    geo: list[str] = []
    geo.extend(config.get("countries") or [])
    geo.extend(config.get("exchanges") or [])
    geo.extend(config.get("market_zones") or [])
    geo.extend(config.get("index_codes") or [])
    if geo:
        parts.append(" + ".join(geo[:3]) + (f" (+{len(geo) - 3})" if len(geo) > 3 else ""))
    if config.get("sector"):
        parts.append(str(config["sector"]))
    if config.get("asset_type") == "etf":
        parts.append("ETFs")
    elif config.get("asset_type") == "stock":
        parts.append("Actions")

    tf = str(config.get("timeframe") or "day")
    if tf != "day":
        parts.append(f"Unité {_TF_SHORT.get(tf, tf)}")

    sort_by = str(config.get("sort_by") or "market_cap")
    arrow = "↑" if config.get("sort_dir") == "asc" else "↓"
    parts.append(f"Tri : {sort_by} {arrow}")
    return " · ".join(parts)[:500] if parts else "Filtre personnalisé"


def _preset_to_seed_config(preset: dict[str, Any]) -> dict[str, Any]:
    return validate_and_normalize_filter_config(
        {
            "timeframe": "day",
            "asset_type": "",
            "universe_type": "all",
            "universe_value": None,
            "index_codes": [],
            "market_zones": list(preset.get("default_market_zones") or []),
            "countries": [],
            "exchanges": [],
            "sector": "",
            "currency": "",
            "cap_category": "",
            "search": "",
            "only_with_fundamentals": False,
            "hygiene": dict(preset.get("hygiene") or {}),
            "advice_filter": "",
            "category_filter": "",
            "scoring_method": "percentile",
            "sector_neutral": False,
            "anti_value_trap_gate": False,
            "sort_by": preset.get("sort_by") or "market_cap",
            "sort_dir": preset.get("sort_dir") or "desc",
            "column_group": "preset" if preset.get("preset_columns") else "overview",
            "preset_columns": list(preset.get("preset_columns") or []),
            "custom_columns": [],
            "ranking_weights": list(preset.get("ranking_weights") or []),
            "rules": list(preset.get("rules") or []),
            "relaxed_rules": list(preset.get("relaxed_rules") or []),
        }
    )


def _backup_to_warehouse(settings: Settings | None, db: Session, user_id: str) -> None:
    if settings is None:
        return
    try:
        all_rows = list(
            db.scalars(
                select(FinanceSavedScreener)
                .where(FinanceSavedScreener.user_id == user_id)
                .order_by(FinanceSavedScreener.position.asc(), FinanceSavedScreener.created_at.asc())
            )
        )
        sync_user_saved_screeners_to_warehouse(
            warehouse_db_path(settings),
            user_id,
            [
                {
                    "id": r.id,
                    "seed_key": r.seed_key,
                    "name": r.name,
                    "category": r.category,
                    "description": r.description,
                    "rationale": r.rationale,
                    "position": r.position,
                    "is_pinned": r.is_pinned,
                    "is_deleted": r.is_deleted,
                    "config_json": r.config_json if isinstance(r.config_json, dict) else {},
                    "created_at": r.created_at.isoformat() if r.created_at else None,
                    "updated_at": r.updated_at.isoformat() if r.updated_at else None,
                }
                for r in all_rows
            ],
        )
        from .finance_user_backup import trigger_finance_user_backup_safe

        trigger_finance_user_backup_safe(
            warehouse_db_path(settings),
            settings.resolved_finance_backup_dir,
            reason="saved_screener",
        )
    except (sqlite3.Error, OSError) as exc:
        _logger.warning("Synchronisation miroir des filtres persos vers l'entrepôt ignorée : %s", exc)


def ensure_user_saved_screeners(
    db: Session,
    user_id: str,
    settings: Settings | None = None,
) -> list[FinanceSavedScreener]:
    """Garantit l'initialisation (ou restauration entrepôt) des filtres persos et des 19 Uncle Stock."""
    existing_all = list(
        db.scalars(
            select(FinanceSavedScreener)
            .where(FinanceSavedScreener.user_id == user_id)
            .order_by(
                FinanceSavedScreener.is_pinned.desc(),
                FinanceSavedScreener.position.asc(),
                FinanceSavedScreener.created_at.asc(),
            )
        )
    )
    changed = False

    if not existing_all and settings is not None:
        backup = load_user_saved_screeners_from_warehouse(warehouse_db_path(settings), user_id)
        if backup:
            for b in backup:
                row = FinanceSavedScreener(
                    id=str(b["id"]),
                    user_id=user_id,
                    seed_key=str(b["seed_key"]) if b.get("seed_key") else None,
                    name=str(b.get("name") or "Filtre perso")[:120],
                    category=str(b.get("category") or DEFAULT_PERSONAL_CATEGORY)[:80],
                    description=str(b.get("description") or "")[:500],
                    rationale=str(b.get("rationale") or ""),
                    position=int(b.get("position") or 0),
                    is_pinned=bool(b.get("is_pinned", False)),
                    is_deleted=bool(b.get("is_deleted", False)),
                    config_json=b.get("config_json") if isinstance(b.get("config_json"), dict) else {},
                )
                db.add(row)
                existing_all.append(row)
            db.commit()
            for r in existing_all:
                db.refresh(r)

    known_seed_keys = {r.seed_key for r in existing_all if r.seed_key}
    max_pos = max((r.position for r in existing_all), default=-1)
    for preset in UNCLE_STOCK_OTHER_PRESETS:
        seed_key = str(preset["id"])
        if seed_key in known_seed_keys:
            continue
        max_pos += 1
        cat = str(preset.get("category") or DEFAULT_UNCLE_STOCK_CATEGORIES.get(seed_key, "Uncle Stock"))[:80]
        seeded = FinanceSavedScreener(
            user_id=user_id,
            seed_key=seed_key,
            name=str(preset["name"])[:120],
            category=cat,
            description=str(preset.get("description") or "")[:500],
            rationale=str(preset.get("rationale") or ""),
            position=max_pos,
            is_pinned=False,
            is_deleted=False,
            config_json=_preset_to_seed_config(preset),
        )
        db.add(seeded)
        existing_all.append(seeded)
        known_seed_keys.add(seed_key)
        changed = True

    if changed:
        db.commit()
        for r in existing_all:
            db.refresh(r)
        _backup_to_warehouse(settings, db, user_id)

    active = [r for r in existing_all if not r.is_deleted]
    active.sort(key=lambda r: (not bool(r.is_pinned), int(r.position or 0), r.created_at or 0))
    return active


def saved_screener_to_preset_dict(row: FinanceSavedScreener) -> dict[str, Any]:
    """Sérialise une ligne `FinanceSavedScreener` en dictionnaire compatible `ScreenerPreset` + `filter_config`."""
    raw_cfg = row.config_json if isinstance(row.config_json, dict) else {}
    try:
        cfg = validate_and_normalize_filter_config(raw_cfg)
    except ValueError:
        cfg = validate_and_normalize_filter_config({})
    desc = (row.description or "").strip() or build_saved_filter_description(cfg)
    return {
        "id": f"saved:{row.id}",
        "saved_filter_id": row.id,
        "seed_key": row.seed_key,
        "is_personal": True,
        "is_pinned": bool(row.is_pinned),
        "position": int(row.position or 0),
        "category": (row.category or DEFAULT_PERSONAL_CATEGORY).strip() or DEFAULT_PERSONAL_CATEGORY,
        "number": None,
        "family": PERSONAL_FILTERS_FAMILY_ID,
        "name": row.name,
        "description": desc,
        "rationale": row.rationale or "",
        "sort_by": cfg.get("sort_by") or "market_cap",
        "sort_dir": cfg.get("sort_dir") or "desc",
        "default_market_zones": list(cfg.get("market_zones") or []),
        "hygiene": dict(cfg.get("hygiene") or {}),
        "preset_columns": list(cfg.get("preset_columns") or []),
        "ranking_weights": list(cfg.get("ranking_weights") or []),
        "rules": list(cfg.get("rules") or []),
        "relaxed_rules": list(cfg.get("relaxed_rules") or []),
        "filter_config": cfg,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def list_saved_filter_categories(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Extrait la liste ordonnée des catégories personnelles avec leur nombre de filtres."""
    counts: dict[str, int] = {}
    for it in items:
        cat = str(it.get("category") or DEFAULT_PERSONAL_CATEGORY).strip() or DEFAULT_PERSONAL_CATEGORY
        counts[cat] = counts.get(cat, 0) + 1
    return [{"name": cat, "count": cnt} for cat, cnt in counts.items()]


def list_user_saved_screeners_payload(
    db: Session,
    user_id: str,
    settings: Settings | None = None,
) -> dict[str, Any]:
    rows = ensure_user_saved_screeners(db, user_id, settings=settings)
    items = [saved_screener_to_preset_dict(r) for r in rows]
    return {
        "items": items,
        "categories": list_saved_filter_categories(items),
    }


def create_user_saved_screener(
    db: Session,
    user_id: str,
    *,
    name: str,
    category: str = DEFAULT_PERSONAL_CATEGORY,
    description: str = "",
    rationale: str = "",
    is_pinned: bool = False,
    config: dict[str, Any],
    settings: Settings | None = None,
) -> dict[str, Any]:
    clean_name = str(name or "").strip()[:120]
    if not clean_name:
        raise ValueError("Veuillez saisir un nom pour ce filtre personnel.")
    clean_cat = str(category or "").strip()[:80] or DEFAULT_PERSONAL_CATEGORY
    norm_cfg = validate_and_normalize_filter_config(config)
    clean_desc = str(description or "").strip()[:500] or build_saved_filter_description(norm_cfg)
    clean_rat = str(rationale or "").strip()[:2000]

    active_rows = ensure_user_saved_screeners(db, user_id, settings=settings)
    for r in active_rows:
        r.position = int(r.position or 0) + 1

    item = FinanceSavedScreener(
        user_id=user_id,
        seed_key=None,
        name=clean_name,
        category=clean_cat,
        description=clean_desc,
        rationale=clean_rat,
        position=0,
        is_pinned=bool(is_pinned),
        is_deleted=False,
        config_json=norm_cfg,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    _backup_to_warehouse(settings, db, user_id)
    return saved_screener_to_preset_dict(item)


def update_user_saved_screener(
    db: Session,
    user_id: str,
    filter_id: str,
    patch: dict[str, Any],
    *,
    settings: Settings | None = None,
) -> dict[str, Any] | None:
    clean_id = str(filter_id or "").strip()
    if clean_id.startswith("saved:"):
        clean_id = clean_id[6:]
    ensure_user_saved_screeners(db, user_id, settings=settings)
    row = db.scalar(
        select(FinanceSavedScreener).where(
            FinanceSavedScreener.id == clean_id,
            FinanceSavedScreener.user_id == user_id,
            FinanceSavedScreener.is_deleted.is_(False),
        )
    )
    if row is None:
        return None

    if "name" in patch:
        clean_name = str(patch.get("name") or "").strip()[:120]
        if not clean_name:
            raise ValueError("Le nom du filtre ne peut pas être vide.")
        row.name = clean_name
    if "category" in patch:
        row.category = str(patch.get("category") or "").strip()[:80] or DEFAULT_PERSONAL_CATEGORY
    if "rationale" in patch:
        row.rationale = str(patch.get("rationale") or "").strip()[:2000]
    if "is_pinned" in patch:
        row.is_pinned = bool(patch.get("is_pinned"))
    if "position" in patch and patch.get("position") is not None:
        row.position = max(0, int(_finite_float(patch["position"], "position")))
    if "config" in patch and isinstance(patch.get("config"), dict):
        norm_cfg = validate_and_normalize_filter_config(patch["config"])
        row.config_json = norm_cfg
        if "description" not in patch or not str(patch.get("description") or "").strip():
            row.description = build_saved_filter_description(norm_cfg)
    if "description" in patch and str(patch.get("description") or "").strip():
        row.description = str(patch["description"]).strip()[:500]

    db.commit()
    db.refresh(row)
    _backup_to_warehouse(settings, db, user_id)
    return saved_screener_to_preset_dict(row)


def delete_user_saved_screener(
    db: Session,
    user_id: str,
    filter_id: str,
    *,
    settings: Settings | None = None,
) -> bool:
    clean_id = str(filter_id or "").strip()
    if clean_id.startswith("saved:"):
        clean_id = clean_id[6:]
    ensure_user_saved_screeners(db, user_id, settings=settings)
    row = db.scalar(
        select(FinanceSavedScreener).where(
            FinanceSavedScreener.id == clean_id,
            FinanceSavedScreener.user_id == user_id,
            FinanceSavedScreener.is_deleted.is_(False),
        )
    )
    if row is None:
        return False
    if row.seed_key:
        row.is_deleted = True
        row.is_pinned = False
    else:
        db.delete(row)
    db.commit()
    _backup_to_warehouse(settings, db, user_id)
    return True


def reorder_and_classify_saved_screeners(
    db: Session,
    user_id: str,
    *,
    ordered_ids: list[str] | None = None,
    rename_category_from: str | None = None,
    rename_category_to: str | None = None,
    settings: Settings | None = None,
) -> dict[str, Any]:
    active_rows = ensure_user_saved_screeners(db, user_id, settings=settings)
    by_id = {r.id: r for r in active_rows}

    if rename_category_from and rename_category_to is not None:
        src_cat = rename_category_from.strip()
        dst_cat = rename_category_to.strip()[:80] or DEFAULT_PERSONAL_CATEGORY
        if src_cat:
            for r in active_rows:
                if (r.category or DEFAULT_PERSONAL_CATEGORY).strip() == src_cat:
                    r.category = dst_cat

    if ordered_ids:
        clean_ids = [
            (cid[6:] if cid.startswith("saved:") else cid)
            for cid in (str(x).strip() for x in ordered_ids)
            if cid
        ]
        unknown = [cid for cid in clean_ids if cid not in by_id]
        if unknown:
            raise ValueError("Un ou plusieurs filtres n'appartiennent pas à votre espace personnel.")
        seen = set(clean_ids)
        final_rows = [by_id[cid] for cid in clean_ids] + [r for r in active_rows if r.id not in seen]
        for idx, r in enumerate(final_rows):
            r.position = idx

    db.commit()
    _backup_to_warehouse(settings, db, user_id)
    return list_user_saved_screeners_payload(db, user_id, settings=settings)


def restore_default_uncle_stock_screeners(
    db: Session,
    user_id: str,
    *,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """Réactive les filtres Uncle Stock supprimés sans altérer les filtres créés ou modifiés."""
    ensure_user_saved_screeners(db, user_id, settings=settings)
    tombstones = list(
        db.scalars(
            select(FinanceSavedScreener).where(
                FinanceSavedScreener.user_id == user_id,
                FinanceSavedScreener.seed_key.is_not(None),
                FinanceSavedScreener.is_deleted.is_(True),
            )
        )
    )
    restored_count = 0
    if tombstones:
        max_pos = max(
            (
                int(r.position or 0)
                for r in db.scalars(
                    select(FinanceSavedScreener).where(
                        FinanceSavedScreener.user_id == user_id,
                        FinanceSavedScreener.is_deleted.is_(False),
                    )
                )
            ),
            default=-1,
        )
        for row in tombstones:
            max_pos += 1
            row.is_deleted = False
            row.position = max_pos
            restored_count += 1
        db.commit()
        _backup_to_warehouse(settings, db, user_id)

    payload = list_user_saved_screeners_payload(db, user_id, settings=settings)
    return {**payload, "restored_count": restored_count}


def resolve_user_saved_screener_for_query(
    db: Session,
    user_id: str,
    ref: str,
    *,
    settings: Settings | None = None,
) -> dict[str, Any] | None:
    """Résout un filtre personnel par `saved:<uuid>`, `uuid`, `seed_key` ou nom insensible à la casse."""
    clean = str(ref or "").strip()
    if not clean:
        return None
    active_rows = ensure_user_saved_screeners(db, user_id, settings=settings)
    raw_id = clean[6:].strip() if clean.lower().startswith("saved:") else clean
    low = clean.lower()
    for r in active_rows:
        if r.id == raw_id or (r.seed_key and r.seed_key.lower() == low):
            return saved_screener_to_preset_dict(r)
    for r in active_rows:
        if r.name.strip().lower() == low:
            return saved_screener_to_preset_dict(r)
    return None
