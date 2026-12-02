"""IA discrète & moteur sémantique local (TF-IDF/cosinus + FTS5 RRF, 3 connexions, actions inline, briefing)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
from typing import Any

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from .brain_index import connect_brain_db, get_note_links, list_indexed_notes
from .brain_triage import call_brain_fast_llm
from .brain_vault import get_user_vault_root, resolve_vault_file, split_frontmatter

_WORD_RE = re.compile(r"[a-zA-Z0-9À-ÿ]{2,}")


def _load_user_corpus(brain_data_dir: Path, user_id: str, limit: int = 400) -> list[dict[str, Any]]:
    vault_root = get_user_vault_root(brain_data_dir, user_id)
    with connect_brain_db(brain_data_dir) as conn:
        rows = conn.execute(
            """
            SELECT note_id, rel_path, folder, title, status, date_str, updated_at
            FROM brain_notes
            WHERE user_id = ?
            ORDER BY updated_at DESC
            LIMIT ?
            """,
            (user_id, limit),
        ).fetchall()

    corpus: list[dict[str, Any]] = []
    for r in rows:
        try:
            _, path = resolve_vault_file(vault_root, str(r["rel_path"]), require_ext=".md")
            raw = path.read_text(encoding="utf-8")
            _, body = split_frontmatter(raw)
        except Exception:
            body = ""
        corpus.append(
            {
                "note_id": str(r["note_id"]),
                "rel_path": str(r["rel_path"]),
                "folder": str(r["folder"]),
                "title": str(r["title"]),
                "status": str(r["status"]),
                "date": str(r["date_str"]),
                "updated_at": str(r["updated_at"]),
                "body": body,
                "text": f"{r['title']}\n{body[:12_000]}",
            }
        )
    return corpus


def _best_passage(body: str, query: str) -> str:
    if not body.strip():
        return ""
    q_terms = {w.lower() for w in _WORD_RE.findall(query)}
    paragraphs = [p.strip() for p in re.split(r"\n{2,}", body) if p.strip()]
    if not paragraphs:
        return body[:200].strip()
    if not q_terms:
        return paragraphs[0][:220]
    best_p = paragraphs[0]
    best_score = -1
    for p in paragraphs:
        p_words = {w.lower() for w in _WORD_RE.findall(p)}
        overlap = len(q_terms & p_words)
        if overlap > best_score:
            best_score = overlap
            best_p = p
    return best_p.replace("\n", " ")[:240]


def semantic_search_notes(
    brain_data_dir: Path,
    user_id: str,
    query: str,
    *,
    limit: int = 12,
    query_embedding: np.ndarray | None = None,
) -> list[dict[str, Any]]:
    """Recherche hybride cross-médias au niveau passage ancré (FTS5 + TF-IDF cosinus + embeddings RRF)."""
    from .brain_chunks import search_anchored_chunks

    q = (query or "").strip()
    if not q:
        return list_indexed_notes(brain_data_dir, user_id, limit=limit)

    chunk_hits = search_anchored_chunks(
        brain_data_dir,
        user_id,
        q,
        limit=limit,
        max_per_note=2,
        query_embedding=query_embedding,
    )
    if chunk_hits:
        return chunk_hits

    # Repli de sécurité au niveau note entière si aucun chunk n'est disponible
    fts_hits = list_indexed_notes(brain_data_dir, user_id, query=q, limit=30)
    corpus = _load_user_corpus(brain_data_dir, user_id, limit=400)
    if not corpus:
        return []

    rrf_scores: dict[str, float] = {}
    meta_by_id: dict[str, dict[str, Any]] = {item["note_id"]: item for item in corpus}
    snippet_by_id: dict[str, str] = {}

    for rank, hit in enumerate(fts_hits, start=1):
        nid = hit["note_id"]
        rrf_scores[nid] = rrf_scores.get(nid, 0.0) + 1.0 / (50.0 + rank)
        if hit.get("snippet"):
            snippet_by_id[nid] = str(hit["snippet"])

    # Similarité sémantique locale TF-IDF (caractères + mots pour tolérer les fautes/variations)
    texts = [item["text"] for item in corpus]
    try:
        vec = TfidfVectorizer(ngram_range=(1, 2), max_features=8000, sublinear_tf=True)
        mat = vec.fit_transform([*texts, q])
        sims = cosine_similarity(mat[-1], mat[:-1]).ravel()
        ranked_indices = np.argsort(-sims)
        for rank, idx in enumerate(ranked_indices[:25], start=1):
            score = float(sims[idx])
            if score <= 0.02:
                break
            nid = corpus[int(idx)]["note_id"]
            rrf_scores[nid] = rrf_scores.get(nid, 0.0) + 1.0 / (50.0 + rank)
    except ValueError:
        pass

    sorted_ids = sorted(rrf_scores, key=lambda nid: rrf_scores[nid], reverse=True)[:limit]
    results: list[dict[str, Any]] = []
    for nid in sorted_ids:
        item = meta_by_id.get(nid)
        if not item:
            continue
        passage = snippet_by_id.get(nid) or _best_passage(item["body"], q)
        results.append(
            {
                "note_id": nid,
                "title": item["title"],
                "rel_path": item["rel_path"],
                "folder": item["folder"],
                "status": item["status"],
                "date": item["date"],
                "score": round(rrf_scores[nid], 4),
                "passage": passage,
            }
        )
    return results


def get_note_connections(
    brain_data_dir: Path,
    user_id: str,
    note_id: str,
    *,
    limit: int = 3,
) -> dict[str, Any]:
    """Retourne les 3 notes les plus proches sémantiquement + les rétro-liens et liens sortants."""
    links = get_note_links(brain_data_dir, user_id, note_id)
    corpus = _load_user_corpus(brain_data_dir, user_id, limit=300)
    target_idx = next((i for i, item in enumerate(corpus) if item["note_id"] == note_id), -1)

    similar: list[dict[str, Any]] = []
    if target_idx != -1 and len(corpus) >= 2:
        texts = [item["text"] for item in corpus]
        try:
            vec = TfidfVectorizer(ngram_range=(1, 2), max_features=6000, sublinear_tf=True)
            mat = vec.fit_transform(texts)
            sims = cosine_similarity(mat[target_idx], mat).ravel()
            sims[target_idx] = -1.0
            for idx in np.argsort(-sims)[: max(1, min(limit, 8))]:
                score = float(sims[idx])
                if score < 0.10:
                    break
                other = corpus[int(idx)]
                similar.append(
                    {
                        "note_id": other["note_id"],
                        "title": other["title"],
                        "folder": other["folder"],
                        "status": other["status"],
                        "similarity": round(score, 3),
                        "excerpt": other["body"].replace("\n", " ").strip()[:140],
                    }
                )
        except ValueError:
            pass

    return {
        "similar": similar,
        "backlinks": links["backlinks"],
        "outgoing": links["outgoing"],
    }


async def run_inline_text_action(
    settings: Any,
    *,
    action: str,
    selected_text: str,
    target_lang: str = "anglais",
) -> dict[str, Any]:
    """Mini-menu IA sur sélection : Corriger, Raccourcir, Extraire les tâches, Traduire."""
    text = (selected_text or "").strip()
    if not text:
        raise ValueError("Sélection vide.")
    act = (action or "fix").strip().lower()
    prompts = {
        "fix": "Corrige l'orthographe, la grammaire et la ponctuation de ce passage en conservant strictement le sens et le format Markdown. Réponds uniquement par le texte corrigé.",
        "shorten": "Raccourcis et clarifie ce passage pour le rendre plus concis et percutant sans perdre les faits clés. Réponds uniquement par le texte raccourci.",
        "tasks": "Extrais toutes les actions concrètes de ce passage sous forme de liste de tâches Markdown (`- [ ] ...`). Réponds uniquement par la liste.",
        "translate": f"Traduis fidèlement ce passage en {target_lang} en préservant le format Markdown. Réponds uniquement par la traduction.",
    }
    sys_p = prompts.get(act, prompts["fix"])
    ai_out = await call_brain_fast_llm(settings, sys_p, text[:8000], max_tokens=1600, temperature=0.2)
    if ai_out:
        return {"action": act, "result": ai_out, "ai_used": True}

    # Repli local déterministe hors-ligne
    if act == "tasks":
        sentences = [s.strip() for s in re.split(r"[.!?\n]+", text) if len(s.strip()) > 4]
        tasks = "\n".join(f"- [ ] {s}" for s in sentences[:8]) or f"- [ ] {text}"
        return {"action": act, "result": tasks, "ai_used": False}
    if act == "shorten":
        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if s.strip()]
        shortened = " ".join(sentences[: max(1, len(sentences) // 2)])
        return {"action": act, "result": shortened, "ai_used": False}
    cleaned = re.sub(r"[ \t]{2,}", " ", text)
    return {"action": act, "result": cleaned, "ai_used": False}


async def ask_brain_quick(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    question: str,
) -> dict[str, Any]:
    """Réponse rapide depuis Ctrl+K ancrée uniquement sur les notes les plus pertinentes."""
    hits = semantic_search_notes(brain_data_dir, user_id, question, limit=5)
    if not hits:
        return {"answer": "Aucune note pertinente trouvée dans votre coffre.", "sources": [], "ai_used": False}

    vault_root = get_user_vault_root(brain_data_dir, user_id)
    excerpts: list[str] = []
    for h in hits:
        try:
            _, path = resolve_vault_file(vault_root, h["rel_path"], require_ext=".md")
            _, body = split_frontmatter(path.read_text(encoding="utf-8"))
        except Exception:
            body = h["passage"]
        excerpts.append(f"### [[{h['title']}]] ({h['folder'] or 'Racine'})\n{body[:2200]}")

    sys_p = (
        "Tu réponds à la question de l'utilisateur en t'appuyant UNIQUEMENT sur ses notes personnelles ci-dessous. "
        "Sois concis, direct, et cite les notes utilisées avec [[Titre]]."
    )
    usr_p = f"Question : {question}\n\nNotes pertinentes :\n" + "\n\n---\n\n".join(excerpts)
    ai_out = await call_brain_fast_llm(settings, sys_p, usr_p, max_tokens=900, temperature=0.2)
    if ai_out:
        return {"answer": ai_out, "sources": hits, "ai_used": True}

    summary = "Voici les passages les plus proches trouvés localement :\n" + "\n".join(
        f"- **[[{h['title']}]]** : {h['passage']}" for h in hits[:3]
    )
    return {"answer": summary, "sources": hits, "ai_used": False}


def get_morning_briefing(brain_data_dir: Path, user_id: str) -> dict[str, Any]:
    """Encart discret du matin pour la Note du jour : tâches en retard, notes du jour, rappel d'un mois."""
    today = datetime.now(timezone.utc).date()
    today_str = today.isoformat()
    month_ago_lo = (today - timedelta(days=45)).isoformat()
    month_ago_hi = (today - timedelta(days=14)).isoformat()

    with connect_brain_db(brain_data_dir) as conn:
        overdue_rows = conn.execute(
            """
            SELECT tk.line_no, tk.text, tk.due_date, n.note_id, n.title AS note_title
            FROM brain_tasks tk
            JOIN brain_notes n ON n.user_id = tk.user_id AND n.note_id = tk.note_id
            WHERE tk.user_id = ? AND tk.checked = 0 AND tk.due_date != '' AND tk.due_date <= ?
            ORDER BY tk.due_date ASC
            LIMIT 8
            """,
            (user_id, today_str),
        ).fetchall()

        today_rows = conn.execute(
            """
            SELECT note_id, title, folder, date_str
            FROM brain_notes
            WHERE user_id = ? AND date_str = ? AND folder != 'Journal'
            ORDER BY updated_at DESC
            LIMIT 5
            """,
            (user_id, today_str),
        ).fetchall()

        reminder_row = conn.execute(
            """
            SELECT note_id, title, folder, date_str, updated_at
            FROM brain_notes
            WHERE user_id = ? AND status != 'archive' AND folder != 'Journal'
              AND substr(updated_at, 1, 10) BETWEEN ? AND ?
            ORDER BY updated_at ASC
            LIMIT 1
            """,
            (user_id, month_ago_lo, month_ago_hi),
        ).fetchone()

    return {
        "date": today_str,
        "overdue_tasks": [
            {
                "note_id": str(r["note_id"]),
                "note_title": str(r["note_title"]),
                "line_no": int(r["line_no"]),
                "text": str(r["text"]),
                "due_date": str(r["due_date"]),
            }
            for r in overdue_rows
        ],
        "today_notes": [
            {"note_id": str(r["note_id"]), "title": str(r["title"]), "folder": str(r["folder"])}
            for r in today_rows
        ],
        "reading_reminder": (
            {
                "note_id": str(reminder_row["note_id"]),
                "title": str(reminder_row["title"]),
                "folder": str(reminder_row["folder"]),
                "updated_at": str(reminder_row["updated_at"]),
            }
            if reminder_row
            else None
        ),
    }
