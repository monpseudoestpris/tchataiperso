"""Apprentissage actif du Deuxième Cerveau (Phase 4 — T4a, T4b, T4c).

- Extraction souveraine des flashcards depuis le Markdown (`Question :: Réponse` et `==concept==`).
- État SM-2 (`srs.py`) persisté dans `<vault>/srs/state.json` sous Git (`ADR-0017`).
- Génération IA (`google/gemini-4-hydrogen`) + repli déterministe hors-ligne de flashcards, mini-quiz et synthèse 3 lignes (Zoom niveau 4).
- Graphe de prérequis (`depends_on` / `precedes`) ordonné par tri topologique de Kahn.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
from typing import Any

from .brain_git import commit_vault_changes
from .brain_index import connect_brain_db, get_indexed_note_row, list_indexed_notes, upsert_indexed_note
from .brain_triage import BRAIN_PRIMARY_MODEL, call_brain_fast_llm, sanitize_brain_text
from .brain_vault import (
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    serialize_markdown,
    utc_now_iso,
    write_text_atomic,
)
from .courses_router_ai import extract_json_object
from .srs import apply_sm2

_FENCED_CODE_RE = re.compile(r"```[\s\S]*?```")
_WIKILINK_MASK_RE = re.compile(r"\[\[[^\[\]\n]+\]\]")
_CLOZE_RE = re.compile(r"==([^=\n]{2,140})==")
_BOLD_CONCEPT_RE = re.compile(r"\*\*([^*\n]{3,90})\*\*\s*[:—–-]\s*([^\n]{12,260})")
_DEF_LINE_RE = re.compile(r"^(?:[-*+]\s+)?([A-ZÀ-Ÿ][^:\n]{3,80})\s*:\s*([^\n]{15,260})$")


@dataclass
class _Sm2Carrier:
    ease_factor: float
    interval_days: int
    repetitions: int
    last_reviewed_at: datetime | None
    next_review_at: datetime


def _parse_iso_dt(raw: str | None, fallback: datetime) -> datetime:
    if not raw:
        return fallback
    try:
        dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            return dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return fallback


def _card_hash(note_id: str, kind: str, front: str) -> str:
    norm = re.sub(r"\s+", " ", front.strip().lower())
    return hashlib.sha256(f"{note_id}:{kind}:{norm}".encode("utf-8")).hexdigest()[:16]


def extract_flashcards_from_markdown(
    note_id: str,
    note_title: str,
    body: str,
) -> list[dict[str, str]]:
    """Extrait les cartes `Question :: Réponse` et les textes à trous `==concept==` hors blocs de code."""
    cleaned = _FENCED_CODE_RE.sub("", body or "")
    cards: list[dict[str, str]] = []
    seen_ids: set[str] = set()

    for raw_line in cleaned.splitlines():
        line = raw_line.strip()
        if not line or line.startswith(("#", "|", "```", "---")):
            continue
        line_unbulleted = re.sub(r"^(?:[-*+]|\d+\.)\s+", "", line).strip()

        # 1. Carte explicite `Question :: Réponse` (en ignorant `::` à l'intérieur des `[[wikilinks]]`)
        masked = _WIKILINK_MASK_RE.sub(lambda m: "_" * len(m.group(0)), line_unbulleted)
        sep_idx = masked.find("::")
        if sep_idx > 2:
            q_part = line_unbulleted[:sep_idx].strip()
            a_part = line_unbulleted[sep_idx + 2 :].strip()
            if len(q_part) >= 3 and len(a_part) >= 2:
                cid = _card_hash(note_id, "qa", q_part)
                if cid not in seen_ids:
                    seen_ids.add(cid)
                    cards.append(
                        {
                            "card_id": cid,
                            "note_id": note_id,
                            "note_title": note_title,
                            "kind": "qa",
                            "front": q_part,
                            "back": a_part,
                        }
                    )
                continue

        # 2. Surlignages `==concept==` -> carte à trou (Cloze)
        if "==" in line_unbulleted:
            for match in _CLOZE_RE.finditer(line_unbulleted):
                concept = match.group(1).strip()
                if not concept:
                    continue
                cloze_sentence = (
                    line_unbulleted[: match.start()]
                    + " [ … ] "
                    + line_unbulleted[match.end() :]
                )
                cloze_sentence = re.sub(r"==([^=\n]+)==", r"\1", cloze_sentence).strip()
                front = f"[{note_title}] Compléter : {cloze_sentence}"
                cid = _card_hash(note_id, "cloze", front)
                if cid not in seen_ids:
                    seen_ids.add(cid)
                    cards.append(
                        {
                            "card_id": cid,
                            "note_id": note_id,
                            "note_title": note_title,
                            "kind": "cloze",
                            "front": front,
                            "back": concept,
                        }
                    )

    return cards


def _load_srs_state_file(vault_root: Path) -> dict[str, dict[str, Any]]:
    _, path = resolve_vault_file(vault_root, "srs/state.json", require_ext=".json")
    if not path.is_file():
        return {}
    try:
        loaded = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if isinstance(loaded, dict) and isinstance(loaded.get("cards"), dict):
        return {str(k): dict(v) for k, v in loaded["cards"].items() if isinstance(v, dict)}
    return {}


def _save_srs_state_file(
    vault_root: Path,
    cards_map: dict[str, dict[str, Any]],
    *,
    commit_msg: str = "",
    git_enabled: bool = True,
) -> None:
    rel_norm, path = resolve_vault_file(vault_root, "srs/state.json", require_ext=".json")
    payload = {
        "version": 1,
        "updated_at": utc_now_iso(),
        "cards": dict(sorted(cards_map.items())),
    }
    write_text_atomic(path, json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
    if commit_msg:
        commit_vault_changes(vault_root, commit_msg, rel_paths=[rel_norm], enabled=git_enabled)


def sync_and_list_srs_cards(
    brain_data_dir: Path,
    user_id: str,
    *,
    note_id: str = "",
    due_only: bool = False,
    persist_if_new: bool = False,
    git_enabled: bool = True,
) -> dict[str, Any]:
    """Parcourt les notes actives du coffre, réconcilie avec `srs/state.json` et retourne les cartes + stats."""
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    stored = _load_srs_state_file(vault_root)
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat(timespec="seconds")

    notes = list_indexed_notes(brain_data_dir, user_id, limit=400)
    all_cards: list[dict[str, Any]] = []
    notes_with_cards: set[str] = set()
    dirty_state = False

    for n in notes:
        if n.get("status") == "archive":
            continue
        nid = str(n["note_id"])
        if note_id and nid != note_id:
            continue
        rel_p = str(n["rel_path"])
        try:
            _, file_path = resolve_vault_file(vault_root, rel_p, require_ext=".md")
        except ValueError:
            continue
        if not file_path.is_file():
            continue
        raw = file_path.read_text(encoding="utf-8")
        parsed = parse_note_content(rel_p, raw, fallback_id=nid)
        extracted = extract_flashcards_from_markdown(nid, parsed.title, parsed.body)
        if not extracted:
            continue
        notes_with_cards.add(nid)

        for item in extracted:
            cid = item["card_id"]
            st = stored.get(cid)
            if st is None:
                st = {
                    "note_id": nid,
                    "ease_factor": 2.5,
                    "interval_days": 0,
                    "repetitions": 0,
                    "last_reviewed_at": None,
                    "next_review_at": now_iso,
                }
                stored[cid] = st
                dirty_state = True
            next_dt = _parse_iso_dt(st.get("next_review_at"), now)
            is_due = next_dt <= now
            card_obj = {
                **item,
                "note_folder": parsed.folder,
                "ease_factor": float(st.get("ease_factor") or 2.5),
                "interval_days": int(st.get("interval_days") or 0),
                "repetitions": int(st.get("repetitions") or 0),
                "last_reviewed_at": st.get("last_reviewed_at"),
                "next_review_at": next_dt.isoformat(timespec="seconds"),
                "is_due": is_due,
            }
            all_cards.append(card_obj)

    if persist_if_new and dirty_state:
        _save_srs_state_file(
            vault_root,
            stored,
            commit_msg="SRS : indexation de nouvelles cartes mémoire",
            git_enabled=git_enabled,
        )

    due_cards = [c for c in all_cards if c["is_due"]]
    mastered_cards = [c for c in all_cards if c["interval_days"] >= 14]
    returned = due_cards if due_only else all_cards
    returned.sort(key=lambda c: (not c["is_due"], c["next_review_at"], c["note_title"]))

    return {
        "cards": returned,
        "stats": {
            "total_cards": len(all_cards),
            "due_cards": len(due_cards),
            "mastered_cards": len(mastered_cards),
            "notes_with_cards": len(notes_with_cards),
        },
    }


def review_srs_card(
    brain_data_dir: Path,
    user_id: str,
    *,
    card_id: str,
    quality: int,
    git_enabled: bool = True,
) -> dict[str, Any]:
    """Applique une révision SM-2 (`quality` 0..5) et persiste `<vault>/srs/state.json`."""
    synced = sync_and_list_srs_cards(brain_data_dir, user_id, persist_if_new=False)
    target_card = next((c for c in synced["cards"] if c["card_id"] == card_id), None)
    if target_card is None:
        raise FileNotFoundError("Carte mémoire introuvable dans votre coffre.")

    vault_root = get_user_vault_root(brain_data_dir, user_id)
    stored = _load_srs_state_file(vault_root)
    now = datetime.now(timezone.utc)
    prev = stored.get(card_id, {})

    carrier = _Sm2Carrier(
        ease_factor=float(prev.get("ease_factor") or target_card["ease_factor"] or 2.5),
        interval_days=int(prev.get("interval_days") or target_card["interval_days"] or 0),
        repetitions=int(prev.get("repetitions") or target_card["repetitions"] or 0),
        last_reviewed_at=_parse_iso_dt(prev.get("last_reviewed_at"), now) if prev.get("last_reviewed_at") else None,
        next_review_at=_parse_iso_dt(prev.get("next_review_at"), now),
    )
    apply_sm2(carrier, quality, reviewed_at=now)

    stored[card_id] = {
        "note_id": target_card["note_id"],
        "ease_factor": carrier.ease_factor,
        "interval_days": carrier.interval_days,
        "repetitions": carrier.repetitions,
        "last_reviewed_at": carrier.last_reviewed_at.isoformat(timespec="seconds") if carrier.last_reviewed_at else None,
        "next_review_at": carrier.next_review_at.isoformat(timespec="seconds"),
    }
    _save_srs_state_file(
        vault_root,
        stored,
        commit_msg=f"Révision SRS ({target_card['note_title']})",
        git_enabled=git_enabled,
    )

    refreshed = sync_and_list_srs_cards(brain_data_dir, user_id)
    updated_card = next((c for c in refreshed["cards"] if c["card_id"] == card_id), target_card)
    return {
        "card": updated_card,
        "stats": refreshed["stats"],
    }


def _extract_local_flashcard_pairs(title: str, body: str, count: int) -> list[tuple[str, str]]:
    """Repli déterministe hors-ligne : extrait définitions, concepts en gras et points clés."""
    cleaned = _FENCED_CODE_RE.sub("", body or "")
    pairs: list[tuple[str, str]] = []
    seen_q: set[str] = set()

    for m in _BOLD_CONCEPT_RE.finditer(cleaned):
        term = m.group(1).strip()
        desc = m.group(2).strip().rstrip(".")
        q = f"Dans « {title} », que désigne « {term} » ?"
        if q.lower() not in seen_q:
            seen_q.add(q.lower())
            pairs.append((q, desc))
            if len(pairs) >= count:
                return pairs

    for raw_line in cleaned.splitlines():
        line = raw_line.strip()
        dm = _DEF_LINE_RE.match(line)
        if dm:
            term = dm.group(1).strip("*_ ")
            desc = dm.group(2).strip()
            if "::" in line:
                continue
            q = f"Expliquer « {term} » ({title})"
            if q.lower() not in seen_q:
                seen_q.add(q.lower())
                pairs.append((q, desc))
                if len(pairs) >= count:
                    return pairs

    # Fallback sur les phrases informatives par section
    current_heading = title
    for raw_line in cleaned.splitlines():
        s = raw_line.strip()
        if s.startswith("## "):
            current_heading = s.lstrip("#").strip() or title
            continue
        if not s or s.startswith(("#", "|", ">", "[[", "- [")) or "::" in s:
            continue
        plain = re.sub(r"^\s*[-*+]\s+", "", s).strip()
        if 35 <= len(plain) <= 240:
            q = f"Quel point clé retenir sur « {current_heading} » ?"
            if q.lower() in seen_q:
                q = f"Quelle règle ou idée précise est énoncée dans « {current_heading} » ({len(pairs) + 1}) ?"
            seen_q.add(q.lower())
            pairs.append((q, plain))
            if len(pairs) >= count:
                break

    return pairs[:count]


async def generate_note_flashcards(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    *,
    note_id: str,
    count: int = 5,
    git_enabled: bool = True,
) -> dict[str, Any]:
    """Génère `count` flashcards `Question :: Réponse` depuis un cours/vidéo/note et les ajoute à la note."""
    target_count = max(1, min(12, int(count)))
    nrow = get_indexed_note_row(brain_data_dir, user_id, note_id)
    if nrow is None:
        raise FileNotFoundError("Note introuvable.")

    vault_root = get_user_vault_root(brain_data_dir, user_id)
    rel_p, note_path = resolve_vault_file(vault_root, str(nrow["rel_path"]), require_ext=".md")
    if not note_path.is_file():
        raise FileNotFoundError("Fichier Markdown introuvable.")

    raw = note_path.read_text(encoding="utf-8")
    parsed = parse_note_content(rel_p, raw, fallback_id=note_id)

    sys_prompt = (
        "Tu es un pédagogue spécialiste de la répétition espacée (SuperMemo / Anki). "
        f"Génère exactement {target_count} cartes mémoire atomiques, précises et exigeantes en français "
        "à partir de la note ou transcription fournie.\n"
        'Réponds UNIQUEMENT en JSON strict : {"cards": [{"question": "...", "answer": "..."}]} '
        "(aucun saut de ligne dans question ni answer, pas de `::` à l'intérieur)."
    )
    usr_prompt = f"Titre : {parsed.title}\n\nContenu :\n{parsed.body[:12_000]}"
    llm_raw = await call_brain_fast_llm(settings, sys_prompt, usr_prompt, max_tokens=1600, temperature=0.25)

    pairs: list[tuple[str, str]] = []
    ai_used = False
    if llm_raw:
        obj = extract_json_object(llm_raw)
        if isinstance(obj, dict) and isinstance(obj.get("cards"), list):
            for item in obj["cards"]:
                if not isinstance(item, dict):
                    continue
                q = str(item.get("question") or "").replace("::", ":").replace("\n", " ").strip()
                a = str(item.get("answer") or "").replace("::", ":").replace("\n", " ").strip()
                if len(q) >= 5 and len(a) >= 2:
                    pairs.append((q, a))
            if pairs:
                ai_used = True
                pairs = pairs[:target_count]

    if not pairs:
        pairs = _extract_local_flashcard_pairs(parsed.title, parsed.body, target_count)

    if not pairs:
        raise ValueError("Contenu trop court pour en extraire automatiquement des cartes mémoire.")

    existing_cards = extract_flashcards_from_markdown(note_id, parsed.title, parsed.body)
    existing_fronts = {c["front"].strip().lower() for c in existing_cards}
    new_lines = [
        f"- {sanitize_brain_text(q)} :: {sanitize_brain_text(a)}"
        for q, a in pairs
        if sanitize_brain_text(q).lower() not in existing_fronts
    ]
    if not new_lines:
        synced = sync_and_list_srs_cards(brain_data_dir, user_id, note_id=note_id, persist_if_new=True, git_enabled=git_enabled)
        return {"added_count": 0, "ai_used": ai_used, "cards": synced["cards"], "stats": synced["stats"]}

    section_block = "\n".join(new_lines)
    if "## Cartes mémoire" in parsed.body:
        next_body = f"{parsed.body.rstrip()}\n{section_block}\n"
    else:
        next_body = f"{parsed.body.rstrip()}\n\n## Cartes mémoire (SRS)\n\n{section_block}\n"

    fm = dict(parsed.frontmatter)
    fm["updated_at"] = utc_now_iso()
    final_md = serialize_markdown(fm, next_body)
    write_text_atomic(note_path, final_md)
    updated_parsed = parse_note_content(rel_p, final_md, fallback_id=note_id)
    upsert_indexed_note(brain_data_dir, user_id, updated_parsed, note_path.stat().st_mtime)
    commit_vault_changes(
        vault_root,
        f"Ajout de {len(new_lines)} carte(s) mémoire SRS : {parsed.title}",
        rel_paths=[rel_p],
        enabled=git_enabled,
    )

    synced = sync_and_list_srs_cards(
        brain_data_dir,
        user_id,
        note_id=note_id,
        persist_if_new=True,
        git_enabled=git_enabled,
    )
    return {
        "added_count": len(new_lines),
        "ai_used": ai_used,
        "model": BRAIN_PRIMARY_MODEL if ai_used else "local-fallback",
        "cards": synced["cards"],
        "stats": synced["stats"],
    }


async def generate_review_quiz(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    *,
    note_id: str = "",
    count: int = 4,
) -> dict[str, Any]:
    """Génère un mini-quiz d'application QCM (4 choix) ciblé sur une note ou sur les cartes dues."""
    q_count = max(1, min(8, int(count)))
    synced = sync_and_list_srs_cards(brain_data_dir, user_id, note_id=note_id)
    source_cards = synced["cards"][:16]

    context_blocks: list[str] = []
    fallback_pool: list[dict[str, str]] = list(source_cards)

    if note_id:
        nrow = get_indexed_note_row(brain_data_dir, user_id, note_id)
        if nrow is not None:
            vault_root = get_user_vault_root(brain_data_dir, user_id)
            rel_p, fpath = resolve_vault_file(vault_root, str(nrow["rel_path"]), require_ext=".md")
            if fpath.is_file():
                parsed = parse_note_content(rel_p, fpath.read_text(encoding="utf-8"), fallback_id=note_id)
                context_blocks.append(f"Note « {parsed.title} » :\n{parsed.body[:6000]}")
                if not fallback_pool:
                    for q, a in _extract_local_flashcard_pairs(parsed.title, parsed.body, q_count + 3):
                        fallback_pool.append(
                            {"note_id": note_id, "note_title": parsed.title, "front": q, "back": a}
                        )
    else:
        for c in source_cards[:12]:
            context_blocks.append(f"[{c['note_title']}] {c['front']} -> {c['back']}")
        if len(fallback_pool) < 2:
            vault_root = get_user_vault_root(brain_data_dir, user_id)
            for n in list_indexed_notes(brain_data_dir, user_id, limit=6):
                if n.get("status") == "archive":
                    continue
                rel_p, fpath = resolve_vault_file(vault_root, str(n["rel_path"]), require_ext=".md")
                if fpath.is_file():
                    parsed = parse_note_content(rel_p, fpath.read_text(encoding="utf-8"), fallback_id=str(n["note_id"]))
                    context_blocks.append(f"Note « {parsed.title} » :\n{parsed.body[:1800]}")
                    for q, a in _extract_local_flashcard_pairs(parsed.title, parsed.body, 3):
                        fallback_pool.append(
                            {"note_id": str(n["note_id"]), "note_title": parsed.title, "front": q, "back": a}
                        )

    if not context_blocks and not fallback_pool:
        return {"questions": [], "ai_used": False}

    sys_prompt = (
        f"Tu conçois un mini-quiz d'application de {q_count} questions QCM (4 choix chacune) en français "
        "pour vérifier la compréhension active des notes de l'utilisateur.\n"
        "Réponds UNIQUEMENT en JSON strict :\n"
        '{"questions": [{"question": "...", "options": ["A", "B", "C", "D"], "correct_index": 0, "explanation": "...", "note_title": "..."}]}'
    )
    llm_raw = await call_brain_fast_llm(
        settings,
        sys_prompt,
        "\n\n".join(context_blocks)[:10_000],
        max_tokens=1800,
        temperature=0.3,
    )
    if llm_raw:
        obj = extract_json_object(llm_raw)
        if isinstance(obj, dict) and isinstance(obj.get("questions"), list):
            questions: list[dict[str, Any]] = []
            for item in obj["questions"][:q_count]:
                if not isinstance(item, dict):
                    continue
                opts = [sanitize_brain_text(str(x)) for x in (item.get("options") or []) if str(x).strip()]
                cidx = int(item.get("correct_index") or 0)
                if len(opts) >= 2 and 0 <= cidx < len(opts) and item.get("question"):
                    questions.append(
                        {
                            "question": sanitize_brain_text(str(item["question"])),
                            "options": opts[:4],
                            "correct_index": cidx,
                            "explanation": sanitize_brain_text(str(item.get("explanation") or "")),
                            "note_title": str(item.get("note_title") or "").strip(),
                        }
                    )
            if questions:
                return {"questions": questions, "ai_used": True}

    # Repli déterministe hors-ligne à partir du pool de cartes/concepts
    generic_distractors = [
        "Aucune de ces propositions ne s'applique dans ce contexte.",
        "L'affirmation inverse : augmenter l'exposition sans limite de risque.",
        "Une simple convention d'affichage sans impact sur le modèle sous-jacent.",
        "Un paramètre purement décoratif indépendant des données d'entrée.",
    ]
    all_backs = [c["back"] for c in fallback_pool if c.get("back")]
    built: list[dict[str, Any]] = []
    for idx, item in enumerate(fallback_pool[:q_count]):
        correct = item["back"]
        others = [b for b in all_backs if b != correct][:3]
        while len(others) < 3:
            cand = generic_distractors[(idx + len(others)) % len(generic_distractors)]
            if cand not in others and cand != correct:
                others.append(cand)
        pos = idx % 4
        options = others[:pos] + [correct] + others[pos:3]
        built.append(
            {
                "question": item["front"],
                "options": options,
                "correct_index": pos,
                "explanation": f"Réponse attendue issue de « {item.get('note_title') or 'vos notes'} » : {correct}",
                "note_title": item.get("note_title") or "",
            }
        )
    return {"questions": built, "ai_used": False}


def build_prerequisite_roadmap(
    brain_data_dir: Path,
    user_id: str,
    *,
    target_note_id: str = "",
) -> dict[str, Any]:
    """Construit l'ordre logique de lecture/révision par tri topologique sur `depends_on` et `precedes`."""
    with connect_brain_db(brain_data_dir) as conn:
        note_rows = conn.execute(
            """
            SELECT note_id, title, folder, status
            FROM brain_notes
            WHERE user_id = ? AND status != 'archive'
            """,
            (user_id,),
        ).fetchall()
        link_rows = conn.execute(
            """
            SELECT source_note_id, target_note_id, relation_type
            FROM brain_links
            WHERE user_id = ?
              AND target_note_id IS NOT NULL
              AND relation_type IN ('depends_on', 'precedes')
            """,
            (user_id,),
        ).fetchall()

    notes_by_id = {str(r["note_id"]): dict(r) for r in note_rows}
    prereqs_of: dict[str, set[str]] = {nid: set() for nid in notes_by_id}
    unlocks_of: dict[str, set[str]] = {nid: set() for nid in notes_by_id}
    edges: list[dict[str, str]] = []

    for lr in link_rows:
        src = str(lr["source_note_id"])
        tgt = str(lr["target_note_id"])
        rel = str(lr["relation_type"])
        if src == tgt or src not in notes_by_id or tgt not in notes_by_id:
            continue
        # `A` contient `[[B::depends_on]]` => B est un prérequis de A (`B -> A`)
        # `A` contient `[[B::precedes]]`   => A précède B, donc A est un prérequis de B (`A -> B`)
        if rel == "depends_on":
            prereq_id, adv_id = tgt, src
        else:
            prereq_id, adv_id = src, tgt
        if prereq_id not in prereqs_of[adv_id]:
            prereqs_of[adv_id].add(prereq_id)
            unlocks_of[prereq_id].add(adv_id)
            edges.append({"from": prereq_id, "to": adv_id, "relation": rel})

    # Si `target_note_id` est fourni, restreindre au sous-graphe des ancêtres + la cible
    if target_note_id and target_note_id in notes_by_id:
        active_ids: set[str] = {target_note_id}
        stack = [target_note_id]
        while stack:
            cur = stack.pop()
            for p in prereqs_of.get(cur, ()):
                if p not in active_ids:
                    active_ids.add(p)
                    stack.append(p)
    else:
        active_ids = {
            nid for nid in notes_by_id if prereqs_of.get(nid) or unlocks_of.get(nid)
        }

    in_degree = {
        nid: sum(1 for p in prereqs_of[nid] if p in active_ids)
        for nid in active_ids
    }
    level_of: dict[str, int] = {nid: 0 for nid in active_ids}
    queue: deque[str] = deque(
        sorted(
            (nid for nid, deg in in_degree.items() if deg == 0),
            key=lambda x: str(notes_by_id[x]["title"]).lower(),
        )
    )

    ordered: list[str] = []
    while queue:
        nid = queue.popleft()
        ordered.append(nid)
        for nxt in sorted(unlocks_of[nid], key=lambda x: str(notes_by_id[x]["title"]).lower()):
            if nxt not in active_ids:
                continue
            level_of[nxt] = max(level_of[nxt], level_of[nid] + 1)
            in_degree[nxt] -= 1
            if in_degree[nxt] == 0:
                queue.append(nxt)

    has_cycle = len(ordered) < len(active_ids)
    if has_cycle:
        for rem in sorted(active_ids - set(ordered), key=lambda x: str(notes_by_id[x]["title"]).lower()):
            ordered.append(rem)

    steps = [
        {
            "step": idx + 1,
            "level": level_of.get(nid, 0),
            "note_id": nid,
            "title": notes_by_id[nid]["title"],
            "folder": notes_by_id[nid]["folder"],
            "status": notes_by_id[nid]["status"],
            "prerequisites": [
                {"note_id": pid, "title": notes_by_id[pid]["title"]}
                for pid in sorted(prereqs_of[nid] & active_ids, key=lambda x: str(notes_by_id[x]["title"]).lower())
            ],
            "unlocks_count": len(unlocks_of[nid] & active_ids),
        }
        for idx, nid in enumerate(ordered)
    ]

    return {
        "steps": steps,
        "edges": [e for e in edges if e["from"] in active_ids and e["to"] in active_ids],
        "has_cycle": has_cycle,
        "total_linked": len(steps),
    }


async def summarize_note_three_lines(
    settings: Any,
    title: str,
    body: str,
) -> dict[str, Any]:
    """Produit le niveau 4 du Résumé Progressif : synthèse exécutive en exactement 3 lignes clés."""
    cleaned = _FENCED_CODE_RE.sub("", body or "").strip()
    if not cleaned:
        return {"lines": ["Note vide."], "ai_used": False}

    sys_prompt = (
        "Résume l'essentiel de cette note en exactement 3 points clés d'une phrase chacun en français.\n"
        'Réponds UNIQUEMENT en JSON strict : {"lines": ["Ligne 1...", "Ligne 2...", "Ligne 3..."]}.'
    )
    llm_raw = await call_brain_fast_llm(
        settings,
        sys_prompt,
        f"Titre : {title}\n\n{cleaned[:9000]}",
        max_tokens=450,
        temperature=0.2,
    )
    if llm_raw:
        obj = extract_json_object(llm_raw)
        if isinstance(obj, dict) and isinstance(obj.get("lines"), list):
            lines = [str(x).strip().lstrip("-•* ").strip() for x in obj["lines"] if str(x).strip()]
            if lines:
                return {"lines": lines[:3], "ai_used": True}

    # Repli extractif déterministe en 3 phrases saillantes
    sentences: list[str] = []
    for raw_line in cleaned.splitlines():
        s = raw_line.strip()
        if not s or s.startswith(("#", "|", "---", "![", "[[")):
            continue
        s = re.sub(r"^(?:[-*+]|\d+\.)\s+(\[[ xX]\]\s+)?", "", s)
        s = re.sub(r"==([^=\n]+)==", r"\1", s)
        s = re.sub(r"\*\*([^*\n]+)\*\*", r"\1", s).strip()
        if len(s) >= 25:
            sentences.append(s[:220])
            if len(sentences) >= 3:
                break
    if not sentences:
        sentences = [cleaned[:220]]
    return {"lines": sentences[:3], "ai_used": False}
