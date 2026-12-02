"""Le Jardinier Patch-Only (T3b) : contradictions, revue de 3 orphelines, fusion douce & propositions de compost.

Respecte strictement `ADR-0016` & `ADR-0017` :
- Aucune modification silencieuse d'une note existante sans validation explicite de l'utilisateur.
- Les contradictions et propositions de compost passent par `brain_patches` (avec `diff_unified` et `original_sha256`).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import difflib
import json
from pathlib import Path
import re
from typing import Any
from uuid import uuid4

from .brain_git import commit_vault_changes
from .brain_index import (
    connect_brain_db,
    get_indexed_note_row,
    list_indexed_notes,
    list_orphan_notes,
    upsert_indexed_note,
)
from .brain_semantic import get_note_connections
from .brain_triage import call_brain_fast_llm
from .brain_vault import (
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    serialize_markdown,
    split_frontmatter,
    utc_now_iso,
    write_text_atomic,
)
from .courses_router_ai import extract_json_object

_NEGATION_RE = re.compile(
    r"\b(?:ne\s+\w+\s+pas|ne\s+\w+\s+jamais|faux|erroné|contrairement\s+à|au\s+contraire|invalide|interdit|déconseillé)\b",
    re.IGNORECASE,
)


def _unified_diff(old_text: str, new_text: str, rel_path: str) -> str:
    lines = difflib.unified_diff(
        old_text.splitlines(keepends=True),
        new_text.splitlines(keepends=True),
        fromfile=f"a/{rel_path}",
        tofile=f"b/{rel_path}",
        n=2,
    )
    return "".join(lines)[:16_000]


def create_note_patch(
    brain_data_dir: Path,
    user_id: str,
    *,
    note_id: str,
    source_kind: str,
    title: str,
    rationale: str,
    original_raw: str,
    original_sha256: str,
    proposed_content: str,
    rel_path: str,
) -> dict[str, Any] | None:
    """Enregistre une proposition de patch `pending` si aucun patch équivalent n'est déjà ouvert."""
    if original_raw.strip() == proposed_content.strip():
        return None
    diff_txt = _unified_diff(original_raw, proposed_content, rel_path)
    now_iso = utc_now_iso()
    patch_id = uuid4().hex[:16]

    with connect_brain_db(brain_data_dir) as conn:
        dup = conn.execute(
            """
            SELECT id FROM brain_patches
            WHERE user_id = ? AND note_id = ? AND source_kind = ? AND status = 'pending'
            LIMIT 1
            """,
            (user_id, note_id, source_kind),
        ).fetchone()
        if dup is not None:
            return None
        conn.execute(
            """
            INSERT INTO brain_patches (
                id, user_id, note_id, source_kind, title, rationale,
                original_sha256, proposed_content, diff_unified, status, created_at, resolved_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, '')
            """,
            (
                patch_id,
                user_id,
                note_id,
                source_kind,
                title[:200],
                rationale[:600],
                original_sha256,
                proposed_content,
                diff_txt,
                now_iso,
            ),
        )
    return {
        "id": patch_id,
        "note_id": note_id,
        "source_kind": source_kind,
        "title": title,
        "rationale": rationale,
        "diff_unified": diff_txt,
        "status": "pending",
        "created_at": now_iso,
    }


def list_user_patches(brain_data_dir: Path, user_id: str, *, status: str = "pending") -> list[dict[str, Any]]:
    with connect_brain_db(brain_data_dir) as conn:
        rows = conn.execute(
            """
            SELECT p.id, p.note_id, p.source_kind, p.title, p.rationale, p.diff_unified,
                   p.status, p.created_at, COALESCE(n.title, '') AS note_title, COALESCE(n.folder, '') AS note_folder
            FROM brain_patches p
            LEFT JOIN brain_notes n ON n.user_id = p.user_id AND n.note_id = p.note_id
            WHERE p.user_id = ? AND p.status = ?
            ORDER BY p.created_at DESC
            LIMIT 40
            """,
            (user_id, status),
        ).fetchall()
    return [dict(r) for r in rows]


def dismiss_user_patch(brain_data_dir: Path, user_id: str, patch_id: str) -> bool:
    with connect_brain_db(brain_data_dir) as conn:
        cur = conn.execute(
            """
            UPDATE brain_patches
            SET status = 'rejected', resolved_at = ?
            WHERE id = ? AND user_id = ? AND status = 'pending'
            """,
            (utc_now_iso(), patch_id, user_id),
        )
        return int(cur.rowcount or 0) > 0


def apply_user_patch(
    brain_data_dir: Path,
    user_id: str,
    patch_id: str,
    *,
    git_enabled: bool = True,
) -> dict[str, Any]:
    """Applique en 1 clic un patch validé par l'utilisateur avec garde `sha256`."""
    with connect_brain_db(brain_data_dir) as conn:
        prow = conn.execute(
            "SELECT * FROM brain_patches WHERE id = ? AND user_id = ?",
            (patch_id, user_id),
        ).fetchone()
    if prow is None:
        raise FileNotFoundError("Proposition introuvable.")
    if str(prow["status"]) != "pending":
        raise ValueError("Cette proposition a déjà été traitée.")

    note_id = str(prow["note_id"])
    nrow = get_indexed_note_row(brain_data_dir, user_id, note_id)
    if nrow is None:
        raise FileNotFoundError("La note cible n'existe plus.")

    vault_root = get_user_vault_root(brain_data_dir, user_id)
    norm_rel, note_path = resolve_vault_file(vault_root, str(nrow["rel_path"]), require_ext=".md")
    if not note_path.is_file():
        raise FileNotFoundError("Fichier de note absent sur le disque.")

    current_raw = note_path.read_text(encoding="utf-8")
    current_parsed = parse_note_content(norm_rel, current_raw, fallback_id=note_id)
    proposed_raw = str(prow["proposed_content"])

    # Garde sha256 : si la note a bougé depuis la création du patch, on applique prudemment sans perdre le texte récent
    if current_parsed.sha256 != str(prow["original_sha256"]):
        prop_fm, prop_body = split_frontmatter(proposed_raw)
        cur_fm = dict(current_parsed.frontmatter)
        if str(prow["source_kind"]) == "compost":
            cur_fm["status"] = "archive"
            cur_fm["updated_at"] = utc_now_iso()
            final_raw = serialize_markdown(cur_fm, current_parsed.body)
        else:
            # Extraire uniquement le bloc ajouté en fin de proposition
            added_tail = prop_body[len(prop_body) // 2 :] if "## Tension" in prop_body else ""
            idx_t = prop_body.find("## Tension épistémique")
            addon = prop_body[idx_t:].strip() if idx_t >= 0 else added_tail.strip()
            merged_body = f"{current_parsed.body.rstrip()}\n\n{addon}\n" if addon else current_parsed.body
            cur_fm["updated_at"] = utc_now_iso()
            final_raw = serialize_markdown(cur_fm, merged_body)
    else:
        final_raw = proposed_raw

    write_text_atomic(note_path, final_raw)
    updated_parsed = parse_note_content(norm_rel, final_raw, fallback_id=note_id)
    upsert_indexed_note(brain_data_dir, user_id, updated_parsed, note_path.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Jardinier (validé) : {prow['title']}",
        rel_paths=[norm_rel],
        enabled=git_enabled,
    )

    with connect_brain_db(brain_data_dir) as conn:
        conn.execute(
            "UPDATE brain_patches SET status = 'accepted', resolved_at = ? WHERE id = ? AND user_id = ?",
            (utc_now_iso(), patch_id, user_id),
        )
    return {
        "patch_id": patch_id,
        "note_id": note_id,
        "status": "accepted",
        "title": updated_parsed.title,
    }


def get_orphan_trio(brain_data_dir: Path, user_id: str) -> list[dict[str, Any]]:
    """Sélectionne jusqu'à 3 notes orphelines avec pour chacune la meilleure cible de liaison/fusion."""
    orphans = [
        o for o in list_orphan_notes(brain_data_dir, user_id)
        if str(o.get("folder") or "").lower() not in {"journal", "archives"}
        and str(o.get("status") or "") != "archive"
    ][:3]
    enriched: list[dict[str, Any]] = []
    for orph in orphans:
        conn = get_note_connections(brain_data_dir, user_id, str(orph["note_id"]), limit=2)
        best = conn["similar"][0] if conn.get("similar") else None
        enriched.append(
            {
                "note_id": orph["note_id"],
                "title": orph["title"],
                "folder": orph["folder"],
                "updated_at": orph["updated_at"],
                "suggested_target": (
                    {
                        "note_id": best["note_id"],
                        "title": best["title"],
                        "similarity_pct": int(round(float(best.get("similarity") or 0) * 100)),
                    }
                    if best
                    else None
                ),
            }
        )
    return enriched


def merge_orphan_into_target(
    brain_data_dir: Path,
    user_id: str,
    *,
    source_note_id: str,
    target_note_id: str,
    git_enabled: bool = True,
) -> dict[str, Any]:
    """Fusionne sans perte une note dans une note cible et place la source en `archive` avec renvoi."""
    if source_note_id == target_note_id:
        raise ValueError("Impossible de fusionner une note avec elle-même.")
    src_row = get_indexed_note_row(brain_data_dir, user_id, source_note_id)
    tgt_row = get_indexed_note_row(brain_data_dir, user_id, target_note_id)
    if src_row is None or tgt_row is None:
        raise FileNotFoundError("Note source ou cible introuvable.")

    vault_root = get_user_vault_root(brain_data_dir, user_id)
    src_rel, src_path = resolve_vault_file(vault_root, str(src_row["rel_path"]), require_ext=".md")
    tgt_rel, tgt_path = resolve_vault_file(vault_root, str(tgt_row["rel_path"]), require_ext=".md")

    src_parsed = parse_note_content(src_rel, src_path.read_text(encoding="utf-8"), fallback_id=source_note_id)
    tgt_parsed = parse_note_content(tgt_rel, tgt_path.read_text(encoding="utf-8"), fallback_id=target_note_id)

    now_iso = utc_now_iso()
    merged_tags = list(dict.fromkeys([*tgt_parsed.tags, *src_parsed.tags]))[:10]
    tgt_fm = dict(tgt_parsed.frontmatter)
    tgt_fm["tags"] = merged_tags
    tgt_fm["updated_at"] = now_iso
    tgt_body = (
        f"{tgt_parsed.body.rstrip()}\n\n---\n\n"
        f"## Fusion — {src_parsed.title}\n\n{src_parsed.body.strip()}\n"
    )
    new_tgt_raw = serialize_markdown(tgt_fm, tgt_body)
    write_text_atomic(tgt_path, new_tgt_raw)
    upsert_indexed_note(
        brain_data_dir,
        user_id,
        parse_note_content(tgt_rel, new_tgt_raw, fallback_id=target_note_id),
        tgt_path.stat().st_mtime,
    )

    src_fm = dict(src_parsed.frontmatter)
    src_fm["status"] = "archive"
    src_fm["merged_into"] = target_note_id
    src_fm["updated_at"] = now_iso
    src_body = f"> _Note fusionnée dans [[{tgt_parsed.title}]] le {now_iso[:10]}._\n\n{src_parsed.body}"
    new_src_raw = serialize_markdown(src_fm, src_body)
    write_text_atomic(src_path, new_src_raw)
    upsert_indexed_note(
        brain_data_dir,
        user_id,
        parse_note_content(src_rel, new_src_raw, fallback_id=source_note_id),
        src_path.stat().st_mtime,
    )

    commit_vault_changes(
        vault_root,
        f"Fusion : {src_parsed.title} -> {tgt_parsed.title}",
        rel_paths=[tgt_rel, src_rel],
        enabled=git_enabled,
    )
    return {
        "target_note_id": target_note_id,
        "source_note_id": source_note_id,
        "target_title": tgt_parsed.title,
    }


async def run_gardener_scan(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    *,
    compost_days: int = 180,
) -> dict[str, Any]:
    """Scanne le coffre pour détecter :
    1) les contradictions entre notes récentes et notes anciennes proches,
    2) les candidats au compost (notes froides non épinglées > `compost_days` jours),
    3) le trio de 3 notes orphelines à relier/fusionner.
    """
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    all_notes = list_indexed_notes(brain_data_dir, user_id, limit=150)
    created_patches = 0

    # 1. Détection de contradictions sur les 6 notes les plus récentes
    recent_candidates = [n for n in all_notes if n.get("status") != "archive"][:6]
    checked_pairs: set[tuple[str, str]] = set()

    for rec in recent_candidates:
        nid = str(rec["note_id"])
        conn_info = get_note_connections(brain_data_dir, user_id, nid, limit=2)
        for sim in conn_info.get("similar", []):
            other_id = str(sim["note_id"])
            pair = (min(nid, other_id), max(nid, other_id))
            if pair in checked_pairs or float(sim.get("similarity") or 0) < 0.12:
                continue
            checked_pairs.add(pair)

            row_a = get_indexed_note_row(brain_data_dir, user_id, nid)
            row_b = get_indexed_note_row(brain_data_dir, user_id, other_id)
            if row_a is None or row_b is None:
                continue
            rel_a, path_a = resolve_vault_file(vault_root, str(row_a["rel_path"]), require_ext=".md")
            rel_b, path_b = resolve_vault_file(vault_root, str(row_b["rel_path"]), require_ext=".md")
            if not path_a.is_file() or not path_b.is_file():
                continue
            raw_a = path_a.read_text(encoding="utf-8")
            raw_b = path_b.read_text(encoding="utf-8")
            parsed_a = parse_note_content(rel_a, raw_a, fallback_id=nid)
            parsed_b = parse_note_content(rel_b, raw_b, fallback_id=other_id)
            if f"[[{parsed_b.title}::contradicts]]" in parsed_a.body:
                continue

            contradiction_reason = ""
            sys_p = (
                "Tu es un auditeur épistémique rigoureux. Compare la Note A (récente) et la Note B (ancienne). "
                "Détermine si la Note A contredit directement une affirmation, une règle ou une conclusion de la Note B. "
                'Réponds UNIQUEMENT en JSON strict : {"contradicts": true/false, "reason": "1 phrase précise si true, vide sinon"}.'
            )
            usr_p = (
                f"Note A ({parsed_a.title}) :\n{parsed_a.body[:2500]}\n\n"
                f"Note B ({parsed_b.title}) :\n{parsed_b.body[:2500]}"
            )
            llm_out = await call_brain_fast_llm(settings, sys_p, usr_p, max_tokens=350, temperature=0.1)
            if llm_out:
                obj = extract_json_object(llm_out)
                if isinstance(obj, dict) and obj.get("contradicts") is True and obj.get("reason"):
                    contradiction_reason = str(obj["reason"]).strip()
            else:
                # Heuristique locale déterministe hors-ligne : marqueur explicite d'opposition dans l'une des deux notes
                has_neg_a = bool(_NEGATION_RE.search(parsed_a.body))
                has_neg_b = bool(_NEGATION_RE.search(parsed_b.body))
                if has_neg_a != has_neg_b:
                    contradiction_reason = (
                        f"Opposition détectée entre « {parsed_a.title} » et « {parsed_b.title} » sur un même sujet."
                    )

            if contradiction_reason:
                addon = (
                    f"\n\n## Tension épistémique détectée\n\n"
                    f"- [[{parsed_b.title}::contradicts]] — {contradiction_reason}\n"
                )
                fm_copy = dict(parsed_a.frontmatter)
                fm_copy["updated_at"] = utc_now_iso()
                proposed = serialize_markdown(fm_copy, f"{parsed_a.body.rstrip()}{addon}")
                created = create_note_patch(
                    brain_data_dir,
                    user_id,
                    note_id=nid,
                    source_kind="contradiction",
                    title=f"Contradiction avec « {parsed_b.title} »",
                    rationale=contradiction_reason,
                    original_raw=raw_a,
                    original_sha256=parsed_a.sha256,
                    proposed_content=proposed,
                    rel_path=rel_a,
                )
                if created:
                    created_patches += 1

    # 2. Propositions de Compost (notes froides > compost_days, ni épinglées ni evergreen ni déjà archivées)
    cutoff_iso = (datetime.now(timezone.utc) - timedelta(days=max(30, compost_days))).isoformat()
    for n in all_notes:
        if (
            n.get("pinned")
            or n.get("status") in {"evergreen", "archive"}
            or str(n.get("folder") or "").lower() in {"archives", "journal"}
        ):
            continue
        upd = str(n.get("updated_at") or "")
        date_s = str(n.get("date") or "")
        is_stale = (upd and upd < cutoff_iso) or (not upd and date_s and date_s < cutoff_iso[:10])
        if not is_stale:
            continue
        nrow = get_indexed_note_row(brain_data_dir, user_id, str(n["note_id"]))
        if nrow is None:
            continue
        rel_n, path_n = resolve_vault_file(vault_root, str(nrow["rel_path"]), require_ext=".md")
        if not path_n.is_file():
            continue
        raw_n = path_n.read_text(encoding="utf-8")
        parsed_n = parse_note_content(rel_n, raw_n, fallback_id=str(n["note_id"]))
        try:
            fm_json = json.loads(str(nrow["frontmatter_json"] or "{}"))
        except ValueError:
            fm_json = {}
        if fm_json.get("pinned"):
            continue
        fm_new = dict(parsed_n.frontmatter)
        fm_new["status"] = "archive"
        proposed_compost = serialize_markdown(fm_new, parsed_n.body)
        created = create_note_patch(
            brain_data_dir,
            user_id,
            note_id=parsed_n.note_id,
            source_kind="compost",
            title=f"Mettre au compost « {parsed_n.title} »",
            rationale=f"Note non consolidée et inactive depuis plus de {compost_days} jours.",
            original_raw=raw_n,
            original_sha256=parsed_n.sha256,
            proposed_content=proposed_compost,
            rel_path=rel_n,
        )
        if created:
            created_patches += 1
            if created_patches >= 8:
                break

    return {
        "created_patches": created_patches,
        "patches": list_user_patches(brain_data_dir, user_id, status="pending"),
        "orphan_trio": get_orphan_trio(brain_data_dir, user_id),
    }
