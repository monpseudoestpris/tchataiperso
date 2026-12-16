"""Rapport Thématique 3 — Convictions des Meilleurs Gérants (SEC EDGAR 13F + Holders locaux).

Double source transparente (0 crédit API EODHD) :
1. **SEC EDGAR 13F officiel** (gratuit, synchro à la demande) sur ~30 super-investisseurs
   et fonds globaux majeurs, stocké dans `finance_manager_13f_holdings`.
2. **Repli local immédiat** : agrégation des `Holders.Funds` déjà présents dans
   `finance_raw_snapshots` (`fundamentals`) si aucune synchro 13F n'a encore été lancée.
"""

from __future__ import annotations

import asyncio
import datetime
import json
import logging
import re
import time
import urllib.parse
import xml.etree.ElementTree as ET
import zlib
from pathlib import Path
from typing import Any

import httpx

from .finance_thematic_common import (
    THEMATIC_SNAPSHOT_COLS,
    normalize_base_snapshot_row,
)
from .finance_warehouse import _connect, init_warehouse

_logger = logging.getLogger("uvicorn.error")

_SEC_ALLOWED_HOSTS = frozenset({"data.sec.gov", "www.sec.gov"})
_SEC_USER_AGENT = "monClairPersonalFinance/1.0 (contact@clair.local)"
_SYNC_COOLDOWN_S = 60.0
_LAST_13F_SYNC_MONO: dict[str, float] = {}

# Liste curatée de super-investisseurs & grands fonds (CIK officiels SEC EDGAR)
CURATED_13F_MANAGERS: tuple[dict[str, str], ...] = (
    {"cik": "0001067983", "name": "Berkshire Hathaway (W. Buffett)", "style": "Value / Quality"},
    {"cik": "0001569205", "name": "Fundsmith (Terry Smith)", "style": "Quality Compounders"},
    {"cik": "0001336528", "name": "Pershing Square (Bill Ackman)", "style": "Concentré / Activiste"},
    {"cik": "0001112520", "name": "Akre Capital Management (Chuck Akre)", "style": "Quality Compounders"},
    {"cik": "0001647251", "name": "TCI Fund Management (Chris Hohn)", "style": "Quality / Infra"},
    {"cik": "0001088875", "name": "Baillie Gifford & Co", "style": "Croissance Globale"},
    {"cik": "0001061165", "name": "Lone Pine Capital", "style": "Croissance / Tech"},
    {"cik": "0001103804", "name": "Viking Global Investors", "style": "Long/Short Fondamental"},
    {"cik": "0001135730", "name": "Coatue Management", "style": "Tech / Innovation"},
    {"cik": "0001167483", "name": "Tiger Global Management", "style": "Tech / Croissance"},
    {"cik": "0001061768", "name": "Baupost Group (Seth Klarman)", "style": "Deep Value"},
    {"cik": "0001040273", "name": "Third Point (Dan Loeb)", "style": "Event-Driven"},
    {"cik": "0001079114", "name": "Greenlight Capital (David Einhorn)", "style": "Value"},
    {"cik": "0001418814", "name": "ValueAct Capital", "style": "Activiste Constructif"},
    {"cik": "0001029160", "name": "Harris Associates (Oakmark)", "style": "Value Global"},
    {"cik": "0000807249", "name": "Dodge & Cox", "style": "Value Institutionnel"},
    {"cik": "0001709323", "name": "Himalaya Capital (Li Lu)", "style": "Value / Asie-US"},
    {"cik": "0001096343", "name": "Markel Group (Tom Gayner)", "style": "Quality Compounders"},
    {"cik": "0000860643", "name": "Gardner Russo & Quinn", "style": "Quality Global"},
    {"cik": "0000732905", "name": "Tweedy, Browne Company", "style": "Value Global"},
    {"cik": "0001034524", "name": "Polen Capital Management", "style": "Quality Growth"},
    {"cik": "0001279936", "name": "Sustainable Growth Advisers", "style": "Quality Growth"},
    {"cik": "0001730948", "name": "Giverny Capital (François Rochon)", "style": "Quality Compounders"},
    {"cik": "0001656456", "name": "Appaloosa Management (David Tepper)", "style": "Opportuniste"},
    {"cik": "0001536411", "name": "Duquesne Family Office (S. Druckenmiller)", "style": "Macro / Croissance"},
    {"cik": "0001037389", "name": "Renaissance Technologies", "style": "Quantitatif"},
    {"cik": "0001553733", "name": "Altarock Partners", "style": "Concentré / Quality"},
    {"cik": "0001364742", "name": "BlackRock (Réf. Institutionnel)", "style": "Multi-actifs"},
)

_NON_ALNUM_RE = re.compile(r"[^A-Z0-9]+")
_CORP_STOPWORDS = frozenset({
    "INC", "CORP", "CORPORATION", "CO", "COMPANY", "LTD", "LIMITED",
    "PLC", "SA", "SE", "NV", "AG", "HOLDINGS", "HOLDING", "GROUP",
    "CLASS", "CL", "COM", "COMMON", "NEW", "DEL", "ADR", "ADS", "SHS",
})


def is_allowed_sec_url(raw_url: str) -> bool:
    """Vérifie strictement que l'URL pointe en HTTPS vers `data.sec.gov` ou `www.sec.gov`."""
    try:
        parsed = urllib.parse.urlparse(raw_url)
    except ValueError:
        return False
    return (
        parsed.scheme == "https"
        and (parsed.hostname or "").lower() in _SEC_ALLOWED_HOSTS
        and parsed.port is None
    )


def _norm_issuer_key(name: str) -> str:
    tokens = [t for t in _NON_ALNUM_RE.split(name.upper()) if t and t not in _CORP_STOPWORDS]
    return "".join(tokens[:4])


def parse_sec_13f_infotable_xml(xml_bytes: bytes) -> list[dict[str, Any]]:
    """Parse un fichier XML SEC 13F infotable en bloquant strictement DOCTYPE/ENTITY (anti-XXE)."""
    if not xml_bytes or len(xml_bytes) > 25_000_000:
        return []
    head = xml_bytes[:4096].upper()
    if b"<!DOCTYPE" in head or b"<!ENTITY" in head:
        raise ValueError("Document XML 13F rejeté (DOCTYPE/ENTITY interdit).")

    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as exc:
        raise ValueError(f"XML 13F invalide : {exc}") from exc

    aggregated: dict[str, dict[str, Any]] = {}
    for elem in root.iter():
        tag = elem.tag.split("}")[-1].lower()
        if tag != "infotable":
            continue
        fields: dict[str, str] = {}
        shares = 0.0
        for child in elem:
            ctag = child.tag.split("}")[-1].lower()
            if ctag == "shrsorprnamt":
                for sub in child:
                    if sub.tag.split("}")[-1].lower() == "sshprnamt":
                        try:
                            shares = float((sub.text or "0").strip().replace(",", ""))
                        except ValueError:
                            shares = 0.0
            else:
                fields[ctag] = (child.text or "").strip()

        # Exclut les options PUT/CALL pour ne garder que les convictions actions longues
        if fields.get("putcall", "").strip():
            continue
        cusip = fields.get("cusip", "").strip().upper()
        issuer = fields.get("nameofissuer", "").strip()
        if not cusip and not issuer:
            continue
        try:
            raw_val = float(fields.get("value", "0").replace(",", ""))
        except ValueError:
            continue
        if raw_val <= 0:
            continue

        # SEC 13F : valeur historiquement en k$, parfois en $ selon version ; on conserve la valeur
        # relative pour les pondérations exactes.
        dedup_k = cusip or _norm_issuer_key(issuer)
        prev = aggregated.get(dedup_k)
        if prev is None:
            aggregated[dedup_k] = {
                "cusip": cusip,
                "issuer_name": issuer,
                "value_usd": raw_val,
                "shares": shares,
            }
        else:
            prev["value_usd"] += raw_val
            prev["shares"] += shares

    items = sorted(aggregated.values(), key=lambda x: x["value_usd"], reverse=True)
    total_val = sum(x["value_usd"] for x in items)
    if total_val <= 0:
        return []
    for idx, it in enumerate(items, start=1):
        it["weight_pct"] = round((it["value_usd"] / total_val) * 100.0, 2)
        it["position_rank"] = idx
    return items


def _build_issuer_symbol_lookup(db_path: Path) -> dict[str, str]:
    """Table de correspondance rapide `nom normalisé -> eod_ticker` depuis l'entrepôt local."""
    lookup: dict[str, str] = {}
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT eod_ticker, symbol, name
            FROM finance_screener_snapshots
            WHERE COALESCE(asset_type, 'stock') = 'stock'
              AND name != ''
            ORDER BY COALESCE(market_cap, 0) DESC
            """
        ).fetchall()
        for r in rows:
            k = _norm_issuer_key(str(r["name"] or ""))
            if len(k) >= 3 and k not in lookup:
                lookup[k] = str(r["eod_ticker"] or r["symbol"]).strip().upper()
    return lookup


async def _fetch_single_manager_13f(
    client: httpx.AsyncClient,
    manager: dict[str, str],
) -> tuple[str, str, list[dict[str, Any]]]:
    cik = manager["cik"].zfill(10)
    sub_url = f"https://data.sec.gov/submissions/CIK{cik}.json"
    if not is_allowed_sec_url(sub_url):
        return "", "", []
    resp = await client.get(sub_url)
    if resp.status_code != 200:
        return "", "", []
    sub_data = resp.json()
    recent = ((sub_data.get("filings") or {}).get("recent") or {}) if isinstance(sub_data, dict) else {}
    forms = recent.get("form") or []
    acc_nums = recent.get("accessionNumber") or []
    filing_dates = recent.get("filingDate") or []
    report_dates = recent.get("reportDate") or []

    target_idx = -1
    for i, form in enumerate(forms):
        if str(form).strip().upper() == "13F-HR":
            target_idx = i
            break
    if target_idx < 0 or target_idx >= len(acc_nums):
        return "", "", []

    acc_raw = str(acc_nums[target_idx]).strip()
    acc_nodash = acc_raw.replace("-", "")
    filing_date = str(filing_dates[target_idx]) if target_idx < len(filing_dates) else ""
    report_period = str(report_dates[target_idx]) if target_idx < len(report_dates) else ""
    cik_int = str(int(cik))

    index_url = f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc_nodash}/index.json"
    if not is_allowed_sec_url(index_url):
        return filing_date, report_period, []
    idx_resp = await client.get(index_url)
    if idx_resp.status_code != 200:
        return filing_date, report_period, []
    idx_json = idx_resp.json()
    files = ((idx_json.get("directory") or {}).get("item") or []) if isinstance(idx_json, dict) else []

    xml_name = ""
    for f in files:
        fname = str(f.get("name") or "")
        low = fname.lower()
        if low.endswith(".xml") and "primary_doc" not in low and ("infotable" in low or "informationtable" in low or "form13f" in low or "13f" in low):
            xml_name = fname
            break
    if not xml_name:
        for f in files:
            fname = str(f.get("name") or "")
            low = fname.lower()
            if low.endswith(".xml") and "primary_doc" not in low:
                xml_name = fname
                break
    if not xml_name:
        return filing_date, report_period, []

    xml_url = f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc_nodash}/{urllib.parse.quote(xml_name)}"
    if not is_allowed_sec_url(xml_url):
        return filing_date, report_period, []
    xml_resp = await client.get(xml_url)
    if xml_resp.status_code != 200:
        return filing_date, report_period, []
    parsed = parse_sec_13f_infotable_xml(xml_resp.content)
    return filing_date, report_period, parsed


async def sync_sec_13f_managers(
    db_path: Path,
    *,
    max_managers: int = 28,
    force: bool = False,
) -> dict[str, Any]:
    """Synchronise gratuitement les derniers 13F-HR SEC EDGAR pour la liste curatée de gérants."""
    init_warehouse(db_path)
    key = str(db_path.resolve())
    now_mono = time.monotonic()
    if not force and (now_mono - _LAST_13F_SYNC_MONO.get(key, 0.0)) < _SYNC_COOLDOWN_S:
        return {
            "ok": False,
            "reason": "cooldown",
            "managers_synced": 0,
            "positions_upserted": 0,
            "credits_used": 0,
        }
    _LAST_13F_SYNC_MONO[key] = now_mono

    lookup = _build_issuer_symbol_lookup(db_path)
    managers_to_sync = CURATED_13F_MANAGERS[: max(1, min(len(CURATED_13F_MANAGERS), int(max_managers)))]
    synced_at = datetime.datetime.now(datetime.timezone.utc).isoformat()

    managers_ok = 0
    rows_to_write: list[tuple[Any, ...]] = []
    errors: list[str] = []

    async with httpx.AsyncClient(
        headers={"User-Agent": _SEC_USER_AGENT, "Accept": "application/json, application/xml, */*"},
        timeout=httpx.Timeout(12.0, connect=6.0),
        follow_redirects=False,
    ) as client:
        for mgr in managers_to_sync:
            try:
                fdate, rperiod, positions = await _fetch_single_manager_13f(client, mgr)
                if positions:
                    managers_ok += 1
                    seen_sym_mgr: set[str] = set()
                    for pos in positions[:40]:
                        norm_k = _norm_issuer_key(pos["issuer_name"])
                        resolved_sym = lookup.get(norm_k) or f"CUSIP:{pos['cusip']}"
                        if resolved_sym in seen_sym_mgr:
                            continue
                        seen_sym_mgr.add(resolved_sym)
                        rows_to_write.append(
                            (
                                mgr["cik"],
                                mgr["name"],
                                mgr["style"],
                                fdate,
                                rperiod,
                                pos["cusip"],
                                resolved_sym,
                                pos["issuer_name"],
                                pos["value_usd"],
                                pos["shares"],
                                pos["weight_pct"],
                                pos["position_rank"],
                                synced_at,
                            )
                        )
            except (httpx.HTTPError, ValueError) as exc:
                errors.append(f"{mgr['name']}: {exc}")
            await asyncio.sleep(0.12)

    if rows_to_write:
        with _connect(db_path) as conn:
            synced_ciks = sorted({r[0] for r in rows_to_write})
            ph = ",".join("?" for _ in synced_ciks)
            conn.execute(f"DELETE FROM finance_manager_13f_holdings WHERE manager_cik IN ({ph})", tuple(synced_ciks))
            conn.executemany(
                """
                INSERT OR REPLACE INTO finance_manager_13f_holdings (
                    manager_cik, manager_name, manager_style, filing_date, report_period,
                    cusip, symbol, issuer_name, value_usd, shares, weight_pct, position_rank, synced_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                rows_to_write,
            )
            conn.commit()

    return {
        "ok": managers_ok > 0,
        "reason": "synced" if managers_ok > 0 else "no_data",
        "managers_synced": managers_ok,
        "managers_attempted": len(managers_to_sync),
        "positions_upserted": len(rows_to_write),
        "credits_used": 0,
        "synced_at": synced_at,
        "errors_count": len(errors),
    }


def _fallback_from_local_holders(db_path: Path, top_n: int) -> tuple[list[dict[str, Any]], int, str | None]:
    """Repli local (0 requête) : agrège `Holders.Funds` des snapshots EODHD déjà en base."""
    items_raw: list[dict[str, Any]] = []
    distinct_funds: set[str] = set()
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT symbol, raw_zlib
            FROM finance_raw_snapshots
            WHERE provider = 'eodhd' AND payload_type = 'fundamentals' AND raw_zlib IS NOT NULL
            LIMIT 600
            """
        ).fetchall()
    for r in rows:
        try:
            payload = json.loads(zlib.decompress(r["raw_zlib"]).decode("utf-8"))
        except Exception:
            continue
        holders = payload.get("Holders") if isinstance(payload, dict) else None
        funds = (holders.get("Funds") or {}) if isinstance(holders, dict) else {}
        if not isinstance(funds, dict) or not funds:
            continue
        mgrs: list[dict[str, Any]] = []
        for idx, f in enumerate(funds.values(), start=1):
            if not isinstance(f, dict):
                continue
            fname = str(f.get("name") or "").strip()
            if not fname:
                continue
            distinct_funds.add(fname)
            try:
                pct = float(f.get("totalAssets") or f.get("totalShares") or 0.0)
            except (TypeError, ValueError):
                pct = 0.0
            mgrs.append(
                {
                    "manager_name": fname,
                    "manager_style": "Fonds institutionnel",
                    "weight_pct": round(pct, 2),
                    "position_rank": idx,
                    "filing_date": str(f.get("date") or ""),
                }
            )
        if top_n > 0:
            mgrs = mgrs[:top_n]
        if not mgrs:
            continue
        cum_w = round(sum(m["weight_pct"] for m in mgrs), 2)
        items_raw.append(
            {
                "symbol": str(r["symbol"]).strip().upper(),
                "issuer_name": str(((payload.get("General") or {}).get("Name") or r["symbol"])).strip(),
                "funds_count": len(mgrs),
                "cumulative_weight_pct": cum_w,
                "avg_weight_pct": round(cum_w / len(mgrs), 2),
                "best_rank": min(m["position_rank"] for m in mgrs),
                "managers": mgrs[:12],
            }
        )
    return items_raw, len(distinct_funds), None


def get_managers_report(
    db_path: Path,
    *,
    top_n: int = 25,
    sector: str = "",
    search: str = "",
    limit: int = 100,
) -> dict[str, Any]:
    """Retourne les convictions agrégées des meilleurs gérants (SEC 13F ou repli Holders locaux)."""
    init_warehouse(db_path)
    safe_limit = max(1, min(200, int(limit or 100)))
    safe_top_n = int(top_n) if top_n in (0, 5, 10, 15, 20, 25) else 25

    source = "sec_13f"
    last_synced_at: str | None = None
    managers_analyzed = 0
    aggregated_list: list[dict[str, Any]] = []

    with _connect(db_path) as conn:
        cnt_row = conn.execute(
            "SELECT COUNT(DISTINCT manager_cik) AS mcnt, MAX(synced_at) AS last_sync FROM finance_manager_13f_holdings"
        ).fetchone()
        managers_analyzed = int(cnt_row["mcnt"] or 0) if cnt_row else 0
        last_synced_at = str(cnt_row["last_sync"]) if cnt_row and cnt_row["last_sync"] else None

        if managers_analyzed > 0:
            where_rank = "WHERE position_rank <= ?" if safe_top_n > 0 else ""
            params: tuple[Any, ...] = (safe_top_n,) if safe_top_n > 0 else ()
            hrows = conn.execute(
                f"""
                SELECT manager_cik, manager_name, manager_style, filing_date,
                       symbol, issuer_name, weight_pct, position_rank
                FROM finance_manager_13f_holdings
                {where_rank}
                ORDER BY weight_pct DESC
                """,
                params,
            ).fetchall()

            by_sym: dict[str, dict[str, Any]] = {}
            for hr in hrows:
                sym = str(hr["symbol"]).strip().upper()
                entry = by_sym.get(sym)
                if entry is None:
                    entry = {
                        "symbol": sym,
                        "issuer_name": str(hr["issuer_name"] or sym),
                        "managers": [],
                    }
                    by_sym[sym] = entry
                entry["managers"].append(
                    {
                        "manager_name": str(hr["manager_name"]),
                        "manager_style": str(hr["manager_style"] or ""),
                        "weight_pct": round(float(hr["weight_pct"] or 0.0), 2),
                        "position_rank": int(hr["position_rank"] or 0),
                        "filing_date": str(hr["filing_date"] or ""),
                    }
                )
            for entry in by_sym.values():
                mgrs = entry["managers"]
                cum_w = round(sum(m["weight_pct"] for m in mgrs), 2)
                aggregated_list.append(
                    {
                        "symbol": entry["symbol"],
                        "issuer_name": entry["issuer_name"],
                        "funds_count": len(mgrs),
                        "cumulative_weight_pct": cum_w,
                        "avg_weight_pct": round(cum_w / len(mgrs), 2) if mgrs else 0.0,
                        "best_rank": min(m["position_rank"] for m in mgrs) if mgrs else 99,
                        "managers": mgrs[:15],
                    }
                )
        else:
            source = "local_holders"
            aggregated_list, managers_analyzed, last_synced_at = _fallback_from_local_holders(db_path, safe_top_n)

        # Enrichissement avec les snapshots Screener locaux
        syms_to_load = [a["symbol"] for a in aggregated_list if not a["symbol"].startswith("CUSIP:")]
        snap_map: dict[str, dict[str, Any]] = {}
        if syms_to_load:
            ph = ",".join("?" for _ in syms_to_load)
            srows = conn.execute(
                f"""
                SELECT {THEMATIC_SNAPSHOT_COLS}
                FROM finance_screener_snapshots
                WHERE UPPER(symbol) IN ({ph}) OR UPPER(COALESCE(eod_ticker, '')) IN ({ph})
                """,
                (*syms_to_load, *syms_to_load),
            ).fetchall()
            for sr in srows:
                norm = normalize_base_snapshot_row(sr)
                snap_map[norm["eod_ticker"]] = norm
                snap_map[norm["symbol"]] = norm

    enriched: list[dict[str, Any]] = []
    sectors_seen: set[str] = set()
    for agg in aggregated_list:
        sym = agg["symbol"]
        snap = snap_map.get(sym)
        if snap:
            item = dict(snap)
        else:
            item = {
                "symbol": sym,
                "eod_ticker": sym,
                "name": agg["issuer_name"],
                "exchange": "",
                "country": "USA" if sym.endswith(".US") else "",
                "market_zone": "us" if sym.endswith(".US") else "",
                "currency": "USD" if sym.endswith(".US") else "",
                "sector": "",
                "industry": "",
                "market_cap": None,
                "price": None,
                "target_price": None,
                "analyst_upside_pct": None,
                "range_52w_pos_pct": None,
                "dividend_yield_pct": None,
                "div_frequency": "",
                "ev_ebitda": None,
                "beta": None,
                "pe_ttm": None,
                "ih_score": None,
                "change_1y_pct": None,
                "has_fundamentals": False,
            }
        item["funds_count"] = agg["funds_count"]
        item["cumulative_weight_pct"] = agg["cumulative_weight_pct"]
        item["avg_weight_pct"] = agg["avg_weight_pct"]
        item["best_rank"] = agg["best_rank"]
        item["managers"] = agg["managers"]
        if item.get("sector"):
            sectors_seen.add(str(item["sector"]))
        enriched.append(item)

    enriched.sort(
        key=lambda x: (int(x["funds_count"]), float(x["cumulative_weight_pct"]), float(x.get("market_cap") or 0.0)),
        reverse=True,
    )

    clean_sec = sector.strip().lower()
    q = search.strip().lower()
    filtered = [
        it
        for it in enriched
        if (not clean_sec or str(it.get("sector") or "").lower() == clean_sec)
        and (
            not q
            or q in str(it.get("name") or "").lower()
            or q in str(it.get("eod_ticker") or "").lower()
            or q in str(it.get("industry") or "").lower()
            or any(q in m["manager_name"].lower() for m in it["managers"])
        )
    ]

    return {
        "source": source,
        "top_n": safe_top_n,
        "managers_analyzed": managers_analyzed,
        "curated_managers_count": len(CURATED_13F_MANAGERS),
        "last_synced_at": last_synced_at,
        "total_stocks": len(enriched),
        "filtered_count": len(filtered),
        "available_sectors": sorted(sectors_seen),
        "items": filtered[:safe_limit],
    }
