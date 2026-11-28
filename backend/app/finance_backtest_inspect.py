"""Extraction des séries visuelles d'explication des trades (Cours + Overlays + Sous-panneaux + Seuils).

Permet d'afficher sous la courbe d'équité les indicateurs techniques (ex. `SMA 20`, `SMA 50`,
`IsoPressure 20/50`, `RSI 14`) et les ratios fondamentaux Point-in-Time (ex. `ROIC`, `PER`)
exactement utilisés par les règles de la stratégie, alignés date par date sur `equity_curve`.
"""

from __future__ import annotations

from collections import Counter
import math
from typing import Any

import pandas as pd

from .finance_backtest_factors import FUNDAMENTAL_PIT_FIELDS, BacktestMarketPanel
from .finance_backtest_strategy import TECHNICAL_CATALOG

_LABEL_MAP: dict[str, str] = {
    **{it["key"]: it["label"] for it in FUNDAMENTAL_PIT_FIELDS},
    **{it["key"]: it["label"] for it in TECHNICAL_CATALOG},
}

_OVERLAY_PALETTE: tuple[str, ...] = (
    "#f59e0b",  # ambre (SMA rapide)
    "#8b5cf6",  # violet (SMA lente)
    "#06b6d4",  # cyan
    "#ec4899",  # rose
    "#10b981",  # émeraude
    "#f97316",  # orange
)

_SUBPANE_PALETTE: tuple[str, ...] = (
    "#0ea5e9",
    "#f59e0b",
    "#8b5cf6",
    "#10b981",
)

_PRICE_SCALE_PREFIXES = ("sma_", "ema_", "wma_", "boll_upper", "boll_mid", "boll_lower", "highest_", "lowest_")


def _human_label(key: str, custom_names: dict[str, str] | None = None) -> str:
    if key in _LABEL_MAP:
        return _LABEL_MAP[key]
    if key.startswith("custom:") and custom_names:
        cid = key[7:]
        if cid in custom_names:
            return custom_names[cid]
    kl = key.lower()
    for pref, title in (("sma_", "SMA "), ("ema_", "EMA "), ("wma_", "WMA "), ("rsi_", "RSI "), ("roc_", "ROC "), ("atr_", "ATR "), ("adx_", "ADX "), ("highest_", "Plus haut "), ("lowest_", "Plus bas ")):
        if kl.startswith(pref):
            return f"{title}{kl[len(pref):]}"
    return key


def _is_price_scale_feature(key: str, series_s: pd.Series, close_s: pd.Series) -> bool:
    kl = key.lower()
    if kl in {"close", "open", "high", "low", "price"}:
        return True
    if any(kl.startswith(p) for p in _PRICE_SCALE_PREFIXES):
        return True
    if key.startswith("custom:") or key.startswith("formula:"):
        valid_f = series_s.dropna()
        valid_c = close_s.dropna()
        if len(valid_f) >= 5 and len(valid_c) >= 5:
            med_f = float(valid_f.median())
            med_c = float(valid_c.median())
            if med_c > 0 and (0.35 * med_c <= med_f <= 2.8 * med_c):
                return True
    return False


def _subpane_group_id(key: str) -> tuple[str, str]:
    kl = key.lower()
    if kl.startswith("isopressure"):
        return "isopressure", "IsoPressure"
    if kl.startswith("macd"):
        return "macd", "MACD (12, 26, 9)"
    if kl.startswith("stoch_"):
        return "stoch", "Stochastique (14, 3)"
    if kl in {"adx_14", "plus_di", "minus_di"} or kl.startswith("adx_"):
        return "dmi", "ADX & DMI"
    return f"single:{key}", _human_label(key)


def _clean_num_list(s: pd.Series, idx: pd.DatetimeIndex, digits: int = 3) -> list[float | None]:
    aligned = s.reindex(idx)
    out: list[float | None] = []
    for val in aligned.to_numpy(dtype=float):
        if math.isfinite(val):
            out.append(round(float(val), digits))
        else:
            out.append(None)
    return out


def build_strategy_inspection_payload(
    panel: BacktestMarketPanel,
    cfg: dict[str, Any],
    *,
    curve_dates: list[str],
    trades_list: list[dict[str, Any]],
    target_symbol: str | None = None,
    custom_names: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Construit les courbes de prix, d'overlays et de sous-panneaux explicatifs d'un titre testé."""
    if not panel.symbols or not curve_dates:
        return {}

    # Choisir le titre demandé, sinon le titre ayant généré le plus de trades (ou le 1er de l'univers)
    sym = target_symbol.strip().upper() if target_symbol else ""
    if sym not in panel.symbols:
        counts = Counter(str(t.get("symbol") or "") for t in trades_list if t.get("symbol") in panel.symbols)
        sym = counts.most_common(1)[0][0] if counts else panel.symbols[0]

    target_idx = pd.to_datetime(curve_dates, format="%Y-%m-%d")
    close_s = panel.close_df[sym]

    # Collecter dans l'ordre les features et seuils numériques référencés dans les règles actives
    ordered_features: list[tuple[str, float]] = []
    thresholds_by_feature: dict[str, list[float]] = {}

    def _register_feat(fkey: str, mult: float = 1.0) -> None:
        if not fkey or fkey.lower() in {"close", "price", "open", "high", "low"}:
            return
        pair = (fkey, round(float(mult), 4))
        if pair not in ordered_features:
            ordered_features.append(pair)

    all_rules: list[dict[str, Any]] = []
    if cfg["mode"] in {"fundamental", "hybrid"}:
        all_rules.extend(cfg.get("fundamental_rules") or [])
    if cfg["mode"] in {"technical", "hybrid"}:
        all_rules.extend(cfg.get("entry_rules") or [])
        all_rules.extend(cfg.get("exit_rules") or [])

    for r in all_rules:
        left = str(r.get("left") or "")
        _register_feat(left, 1.0)
        if r.get("right_field"):
            rf = str(r["right_field"])
            mult = float(r.get("multiplier") or 1.0)
            _register_feat(rf, 1.0)
            if abs(mult - 1.0) > 1e-4:
                _register_feat(rf, mult)
        else:
            if r.get("value") is not None:
                v1 = float(r["value"])
                thresholds_by_feature.setdefault(left, [])
                if v1 not in thresholds_by_feature[left]:
                    thresholds_by_feature[left].append(v1)
            if r.get("value_max") is not None:
                v2 = float(r["value_max"])
                thresholds_by_feature.setdefault(left, [])
                if v2 not in thresholds_by_feature[left]:
                    thresholds_by_feature[left].append(v2)

    if cfg["mode"] in {"fundamental", "hybrid"} and cfg.get("ranking_field"):
        _register_feat(str(cfg["ranking_field"]), 1.0)

    overlays: list[dict[str, Any]] = []
    sub_groups: dict[str, dict[str, Any]] = {}

    for fkey, mult in ordered_features[:12]:
        try:
            feat_df = panel.get_feature(fkey)
        except ValueError:
            continue
        if sym not in feat_df.columns:
            continue
        raw_s = feat_df[sym] * mult
        base_lbl = _human_label(fkey, custom_names)
        lbl = f"{base_lbl} × {mult:g}" if abs(mult - 1.0) > 1e-4 else base_lbl

        if _is_price_scale_feature(fkey, raw_s, close_s):
            if len(overlays) < 6:
                color = _OVERLAY_PALETTE[len(overlays) % len(_OVERLAY_PALETTE)]
                overlays.append(
                    {
                        "key": f"{fkey}:{mult:g}",
                        "label": lbl,
                        "color": color,
                        "dashed": abs(mult - 1.0) > 1e-4,
                        "values": _clean_num_list(raw_s, target_idx, digits=3),
                    }
                )
        else:
            gid, gtitle = _subpane_group_id(fkey)
            if gid not in sub_groups and len(sub_groups) >= 5:
                continue
            grp = sub_groups.setdefault(
                gid,
                {
                    "id": gid,
                    "title": custom_names.get(fkey[7:], gtitle) if (fkey.startswith("custom:") and custom_names) else gtitle,
                    "series": [],
                    "thresholds": [],
                },
            )
            s_idx = len(grp["series"])
            grp["series"].append(
                {
                    "key": fkey,
                    "label": lbl,
                    "color": _SUBPANE_PALETTE[s_idx % len(_SUBPANE_PALETTE)],
                    "kind": "histogram" if fkey.lower() == "macd_hist" else "line",
                    "values": _clean_num_list(raw_s, target_idx, digits=2),
                }
            )
            for th in thresholds_by_feature.get(fkey, []):
                if th not in grp["thresholds"]:
                    grp["thresholds"].append(th)

    sym_trades = [t for t in trades_list if t.get("symbol") == sym]
    meta = panel.meta_by_symbol.get(sym) or {}

    # Ordonner les symboles du sélecteur en mettant en tête ceux qui ont eu le plus de trades
    trade_counts = Counter(str(t.get("symbol") or "") for t in trades_list)
    available_symbols = [
        {
            "symbol": s,
            "name": (panel.meta_by_symbol.get(s) or {}).get("name", s),
            "trades_count": int(trade_counts.get(s, 0)),
        }
        for s in sorted(panel.symbols, key=lambda x: (-trade_counts.get(x, 0), x))
    ]

    return {
        "symbol": sym,
        "name": meta.get("name", sym),
        "currency": meta.get("currency", "EUR"),
        "dates": curve_dates,
        "close": _clean_num_list(close_s, target_idx, digits=3),
        "overlays": overlays,
        "sub_panes": list(sub_groups.values()),
        "symbol_trades": sym_trades,
        "available_symbols": available_symbols,
    }
