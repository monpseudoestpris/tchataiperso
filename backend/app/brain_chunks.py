"""Découpage en passages ancrés (300–500 tokens, `#page=N`, `#t=SS`, `#sec=...`) & recherche RRF (ADR-0017).

- Zéro dépendance IA locale (pas d'Ollama ni sentence-transformers).
- Indexation automatique dans `brain_chunks` + `brain_chunks_fts` à chaque écriture de note.
- Recherche hybride 3 voies fusionnées par Reciprocal Rank Fusion (RRF) :
  1) FTS5 BM25 au niveau passage
  2) TF-IDF (mots + bigrammes) cosinus local au niveau passage
  3) Vecteurs `brain_embeddings` (`numpy` float32) mis en cache par SHA-256 via API Gemini (optionnel).
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import logging
from pathlib import Path
import re
import sqlite3
from typing import Any

import httpx
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from .brain_vault import slugify_filename, utc_now_iso

_logger = logging.getLogger("clair.brain_chunks")

_HEADING_LINE_RE = re.compile(r"^(#{1,4})\s+(.+?)\s*$")
_PAGE_MARKER_RE = re.compile(r"(?:\[\s*(?:Page|p\.)\s*(\d+)\s*\]|^#{1,4}\s*Page\s+(\d+)\b)", re.IGNORECASE)
_TIMESTAMP_RE = re.compile(
    r"(?:\[\s*(?:t\s*[:=]\s*)?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\s*\]|\(\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\s*\))"
)
_FTS_SAFE_TOKEN_RE = re.compile(r"[a-zA-Z0-9À-ÿ]{2,}")

TARGET_CHUNK_CHARS = 1450  # ~360 tokens
MAX_CHUNK_CHARS = 2200     # ~520 tokens


@dataclass(frozen=True)
class AnchoredChunk:
    chunk_idx: int
    heading: str
    anchor: str
    anchor_label: str
    content: str
    text_hash: str
    token_est: int


def _format_mmss(total_seconds: int) -> str:
    hrs, rem = divmod(max(0, total_seconds), 3600)
    mins, secs = divmod(rem, 60)
    if hrs > 0:
        return f"{hrs}:{mins:02d}:{secs:02d}"
    return f"{mins:02d}:{secs:02d}"


def _detect_timestamp_in_text(text: str) -> tuple[int, str] | None:
    m = _TIMESTAMP_RE.search(text)
    if not m:
        return None
    if m.group(2) is not None:
        h = int(m.group(1) or 0)
        mn = int(m.group(2))
        sc = int(m.group(3))
    else:
        h = int(m.group(4) or 0)
        mn = int(m.group(5))
        sc = int(m.group(6))
    total = h * 3600 + mn * 60 + sc
    return total, _format_mmss(total)


def _split_atomic_blocks(body: str) -> list[str]:
    """Découpe le Markdown en blocs atomiques sans couper un bloc de code ``` ni un bloc math $$...$$."""
    lines = (body or "").replace("\r\n", "\n").split("\n")
    blocks: list[str] = []
    buf: list[str] = []
    in_fence = False
    in_math = False

    for line in lines:
        stripped = line.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            buf.append(line)
            continue
        if stripped.startswith("$$") and not in_fence:
            if stripped == "$$" or stripped.count("$$") == 1:
                in_math = not in_math
            buf.append(line)
            continue

        if not in_fence and not in_math and not stripped:
            if buf:
                blocks.append("\n".join(buf).strip())
                buf = []
            continue

        if not in_fence and not in_math and _HEADING_LINE_RE.match(stripped) and buf:
            blocks.append("\n".join(buf).strip())
            buf = [line]
            continue

        buf.append(line)

    if buf:
        blocks.append("\n".join(buf).strip())
    return [b for b in blocks if b]


def split_markdown_into_anchored_chunks(title: str, body: str) -> list[AnchoredChunk]:
    """Découpe une note en passages de ~300–500 tokens avec ancre exacte (`page=N`, `t=SS`, `sec=slug`)."""
    clean_body = (body or "").strip()
    if not clean_body:
        if not title.strip():
            return []
        clean_body = title.strip()

    blocks = _split_atomic_blocks(clean_body)
    current_heading = title.strip()
    current_page: int | None = None

    raw_chunks: list[tuple[str, str, str, str]] = []  # (heading, anchor, anchor_label, text)
    acc_parts: list[str] = []
    acc_len = 0
    acc_heading = current_heading
    acc_page: int | None = None
    acc_ts: tuple[int, str] | None = None

    def flush_acc() -> None:
        nonlocal acc_parts, acc_len, acc_ts
        if not acc_parts:
            return
        merged = "\n\n".join(acc_parts).strip()
        acc_parts = []
        acc_len = 0
        if not merged:
            return
        if acc_ts is not None:
            anchor = f"t={acc_ts[0]}"
            label = acc_ts[1]
        elif acc_page is not None:
            anchor = f"page={acc_page}"
            label = f"p. {acc_page}"
        elif acc_heading:
            slug = slugify_filename(acc_heading, fallback="section")
            anchor = f"sec={slug}"
            label = f"§ {acc_heading[:34]}"
        else:
            anchor = ""
            label = ""
        raw_chunks.append((acc_heading, anchor, label, merged))
        acc_ts = None

    for blk in blocks:
        first_line = blk.splitlines()[0].strip()
        m_head = _HEADING_LINE_RE.match(first_line)
        m_page = _PAGE_MARKER_RE.search(first_line)

        if m_page:
            page_num = int(m_page.group(1) or m_page.group(2))
            flush_acc()
            current_page = page_num
            acc_page = current_page
            acc_heading = current_heading
            rest = "\n".join(blk.splitlines()[1:]).strip()
            if rest:
                ts_hit = _detect_timestamp_in_text(rest)
                if ts_hit and acc_ts is None:
                    acc_ts = ts_hit
                acc_parts.append(rest)
                acc_len += len(rest)
            continue

        if m_head:
            new_heading = m_head.group(2).strip()
            # Nouveau titre majeur -> on ferme le passage précédent s'il a déjà de la substance
            if acc_len >= 280:
                flush_acc()
            current_heading = new_heading
            if not acc_parts:
                acc_heading = current_heading
                acc_page = current_page

        ts_in_blk = _detect_timestamp_in_text(blk)
        # Si un nouveau timestamp vidéo arrive et que le chunk a déjà >= 500 car., on coupe pour garder une ancre précise
        if ts_in_blk is not None and acc_len >= 550:
            flush_acc()
            acc_heading = current_heading
            acc_page = current_page

        if not acc_parts:
            acc_heading = current_heading
            acc_page = current_page
        if ts_in_blk is not None and acc_ts is None:
            acc_ts = ts_in_blk

        # Si un bloc isolé dépasse MAX_CHUNK_CHARS, on le segmente proprement par phrases
        if len(blk) > MAX_CHUNK_CHARS:
            flush_acc()
            sentences = re.split(r"(?<=[.!?])\s+", blk)
            sub_buf: list[str] = []
            sub_len = 0
            for sent in sentences:
                if sub_len + len(sent) > TARGET_CHUNK_CHARS and sub_buf:
                    sub_txt = " ".join(sub_buf).strip()
                    ts_sub = _detect_timestamp_in_text(sub_txt) or ts_in_blk
                    if ts_sub is not None:
                        anc, lbl = f"t={ts_sub[0]}", ts_sub[1]
                    elif current_page is not None:
                        anc, lbl = f"page={current_page}", f"p. {current_page}"
                    else:
                        anc, lbl = f"sec={slugify_filename(current_heading, fallback='section')}", f"§ {current_heading[:34]}"
                    raw_chunks.append((current_heading, anc, lbl, sub_txt))
                    sub_buf = []
                    sub_len = 0
                sub_buf.append(sent)
                sub_len += len(sent) + 1
            if sub_buf:
                acc_heading = current_heading
                acc_page = current_page
                acc_ts = _detect_timestamp_in_text(" ".join(sub_buf)) or ts_in_blk
                acc_parts.append(" ".join(sub_buf).strip())
                acc_len = len(acc_parts[0])
            continue

        if acc_len + len(blk) > TARGET_CHUNK_CHARS and acc_parts:
            flush_acc()
            acc_heading = current_heading
            acc_page = current_page
            acc_ts = ts_in_blk

        acc_parts.append(blk)
        acc_len += len(blk) + 2

    flush_acc()

    result: list[AnchoredChunk] = []
    for idx, (heading, anchor, label, content) in enumerate(raw_chunks):
        h = hashlib.sha256(f"{heading}\n{anchor}\n{content}".encode("utf-8")).hexdigest()
        tok_est = max(1, len(content) // 4)
        result.append(
            AnchoredChunk(
                chunk_idx=idx,
                heading=heading,
                anchor=anchor,
                anchor_label=label,
                content=content,
                text_hash=h,
                token_est=tok_est,
            )
        )
    return result


def upsert_chunks_in_conn(
    conn: sqlite3.Connection,
    user_id: str,
    note_id: str,
    title: str,
    body: str,
) -> int:
    """Met à jour `brain_chunks` et `brain_chunks_fts` dans une transaction SQLite ouverte."""
    chunks = split_markdown_into_anchored_chunks(title, body)
    conn.execute("DELETE FROM brain_chunks WHERE user_id = ? AND note_id = ?", (user_id, note_id))
    conn.execute("DELETE FROM brain_chunks_fts WHERE user_id = ? AND note_id = ?", (user_id, note_id))
    # Purger uniquement les embeddings devenus obsolètes (text_hash modifié ou chunk supprimé)
    valid_hashes = {c.text_hash for c in chunks}
    if not valid_hashes:
        conn.execute("DELETE FROM brain_embeddings WHERE user_id = ? AND note_id = ?", (user_id, note_id))
        return 0

    existing_emb = conn.execute(
        "SELECT chunk_idx, text_hash FROM brain_embeddings WHERE user_id = ? AND note_id = ?",
        (user_id, note_id),
    ).fetchall()
    stale_indices = [
        int(r["chunk_idx"])
        for r in existing_emb
        if int(r["chunk_idx"]) >= len(chunks) or str(r["text_hash"]) != chunks[int(r["chunk_idx"])].text_hash
    ]
    if stale_indices:
        conn.executemany(
            "DELETE FROM brain_embeddings WHERE user_id = ? AND note_id = ? AND chunk_idx = ?",
            [(user_id, note_id, idx) for idx in stale_indices],
        )

    conn.executemany(
        """
        INSERT INTO brain_chunks (
            user_id, note_id, chunk_idx, heading, anchor, anchor_label, content, text_hash, token_est
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (user_id, note_id, c.chunk_idx, c.heading, c.anchor, c.anchor_label, c.content, c.text_hash, c.token_est)
            for c in chunks
        ],
    )
    conn.executemany(
        """
        INSERT INTO brain_chunks_fts (user_id, note_id, chunk_idx, heading, content)
        VALUES (?, ?, ?, ?, ?)
        """,
        [(user_id, note_id, c.chunk_idx, c.heading, c.content) for c in chunks],
    )
    return len(chunks)


def ensure_user_chunks_indexed(brain_data_dir: Path, user_id: str) -> int:
    """Backfill paresseux et idempotent des passages si des notes existaient avant l'ajout de brain_chunks."""
    from .brain_index import connect_brain_db
    from .brain_vault import get_user_vault_root, resolve_vault_file, split_frontmatter

    with connect_brain_db(brain_data_dir) as conn:
        missing_rows = conn.execute(
            """
            SELECT n.note_id, n.rel_path, n.title
            FROM brain_notes n
            WHERE n.user_id = ?
              AND NOT EXISTS (
                  SELECT 1 FROM brain_chunks c
                  WHERE c.user_id = n.user_id AND c.note_id = n.note_id
              )
            LIMIT 200
            """,
            (user_id,),
        ).fetchall()

    if not missing_rows:
        return 0

    vault_root = get_user_vault_root(brain_data_dir, user_id)
    loaded: list[tuple[str, str, str]] = []
    for r in missing_rows:
        try:
            _, p = resolve_vault_file(vault_root, str(r["rel_path"]), require_ext=".md")
            _, b = split_frontmatter(p.read_text(encoding="utf-8"))
        except OSError:
            b = ""
        loaded.append((str(r["note_id"]), str(r["title"]), b))

    backfilled = 0
    with connect_brain_db(brain_data_dir) as conn:
        for nid, ntitle, nbody in loaded:
            backfilled += upsert_chunks_in_conn(conn, user_id, nid, ntitle, nbody)
    return backfilled


def _resolve_gemini_api_secret(settings: Any) -> str:
    for attr in ("gemini_api_key", "google_api_key"):
        val = getattr(settings, attr, None)
        if val is None:
            continue
        secret = val.get_secret_value() if hasattr(val, "get_secret_value") else str(val)
        if secret and secret.strip():
            return secret.strip()
    return ""


def _normalize_l2_vector(vals: Any) -> np.ndarray | None:
    if not isinstance(vals, list) or not vals:
        return None
    vec = np.asarray(vals, dtype=np.float32)
    norm = float(np.linalg.norm(vec))
    return vec / norm if norm > 0 else vec


async def _fetch_google_embeddings(
    settings: Any,
    texts: list[str],
    *,
    task_type: str,
    timeout: httpx.Timeout,
) -> tuple[list[np.ndarray] | None, str]:
    """Vectorise un ou plusieurs textes via Vertex AI (`:predict`) en priorité, avec repli Gemini Developer API."""
    from .google_cloud import (
        ProviderError,
        clean_secret,
        get_google_cloud_access_token,
        resolve_google_cloud_mode,
        vertex_api_host,
    )

    raw_model = str(getattr(settings, "brain_embedding_model", "text-embedding-004") or "text-embedding-004").strip()
    model_slug = raw_model.split("/")[-1]
    if not texts:
        return [], model_slug

    gc_mode = resolve_google_cloud_mode(settings)
    instances = [{"content": t, "task_type": task_type} for t in texts]

    if gc_mode == "vertex_oauth":
        try:
            oauth_tok, project = await get_google_cloud_access_token(settings)
            cfg_loc = str(getattr(settings, "google_cloud_location", "global") or "global").strip().lower() or "global"
            cand_locs = ["us-central1"] if cfg_loc == "global" else list(dict.fromkeys([cfg_loc, "us-central1"]))
            headers = {"Authorization": f"Bearer {oauth_tok}", "Content-Type": "application/json"}
            async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
                for loc in cand_locs:
                    url = f"{vertex_api_host(loc)}/v1/projects/{project}/locations/{loc}/publishers/google/models/{model_slug}:predict"
                    resp = await client.post(url, headers=headers, json={"instances": instances})
                    if resp.status_code == 200:
                        preds = resp.json().get("predictions") or []
                        if len(preds) == len(texts):
                            vecs = [
                                _normalize_l2_vector((p.get("embeddings") or {}).get("values") if isinstance(p, dict) else None)
                                for p in preds
                            ]
                            if all(v is not None for v in vecs):
                                return [v for v in vecs if v is not None], model_slug
                    if resp.status_code != 404:
                        break
        except (ProviderError, httpx.HTTPError, ValueError):
            pass

    if gc_mode == "vertex_api_key":
        vkey = clean_secret(getattr(settings, "vertex_api_key", None))
        if vkey:
            url = f"https://aiplatform.googleapis.com/v1/publishers/google/models/{model_slug}:predict"
            try:
                async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
                    resp = await client.post(
                        url,
                        headers={"x-goog-api-key": vkey, "Content-Type": "application/json"},
                        json={"instances": instances},
                    )
                if resp.status_code == 200:
                    preds = resp.json().get("predictions") or []
                    if len(preds) == len(texts):
                        vecs = [
                            _normalize_l2_vector((p.get("embeddings") or {}).get("values") if isinstance(p, dict) else None)
                            for p in preds
                        ]
                        if all(v is not None for v in vecs):
                            return [v for v in vecs if v is not None], model_slug
            except (httpx.HTTPError, ValueError):
                pass

    token = _resolve_gemini_api_secret(settings)
    if not token:
        return None, model_slug

    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
            if len(texts) == 1:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_slug}:embedContent"
                resp = await client.post(
                    url,
                    headers={"x-goog-api-key": token, "Content-Type": "application/json"},
                    json={"model": f"models/{model_slug}", "content": {"parts": [{"text": texts[0]}]}},
                )
                if resp.status_code != 200:
                    return None, model_slug
                single_vec = _normalize_l2_vector((resp.json().get("embedding") or {}).get("values"))
                return ([single_vec] if single_vec is not None else None), model_slug

            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_slug}:batchEmbedContents"
            requests_payload = [
                {"model": f"models/{model_slug}", "content": {"parts": [{"text": t}]}}
                for t in texts
            ]
            resp = await client.post(
                url,
                headers={"x-goog-api-key": token, "Content-Type": "application/json"},
                json={"requests": requests_payload},
            )
            if resp.status_code != 200:
                return None, model_slug
            embeddings = resp.json().get("embeddings") or []
            if len(embeddings) != len(texts):
                return None, model_slug
            vecs = [
                _normalize_l2_vector(e.get("values") if isinstance(e, dict) else None)
                for e in embeddings
            ]
            return ([v for v in vecs if v is not None] if all(v is not None for v in vecs) else None), model_slug
    except (httpx.HTTPError, ValueError):
        return None, model_slug


async def embed_single_query_gemini(settings: Any, query: str) -> np.ndarray | None:
    """Vectorise une requête courte via Vertex AI ou l'API Gemini (sans modèle local). Retourne None hors-ligne/démo."""
    from .offline_mode import is_offline_mode

    if getattr(settings, "demo_mode", False) or is_offline_mode(settings) or not (query or "").strip():
        return None
    vecs, _ = await _fetch_google_embeddings(
        settings,
        [query.strip()[:1500]],
        task_type="RETRIEVAL_QUERY",
        timeout=httpx.Timeout(5.0, connect=3.0),
    )
    return vecs[0] if vecs else None


async def maybe_cache_gemini_embeddings(
    settings: Any,
    brain_data_dir: Path,
    user_id: str,
    *,
    max_new_chunks: int = 32,
) -> int:
    """Calcule et met en cache dans `brain_embeddings` les embeddings Vertex AI / Gemini (0 modèle local).
    S'efface silencieusement (retourne 0) en mode démo, hors-ligne ou sans accès Google.
    """
    from .brain_index import connect_brain_db
    from .google_cloud import resolve_google_cloud_mode
    from .offline_mode import is_offline_mode

    if getattr(settings, "demo_mode", False) or is_offline_mode(settings):
        return 0
    if resolve_google_cloud_mode(settings) is None and not _resolve_gemini_api_secret(settings):
        return 0

    with connect_brain_db(brain_data_dir) as conn:
        to_embed = conn.execute(
            """
            SELECT c.note_id, c.chunk_idx, c.heading, c.content, c.text_hash
            FROM brain_chunks c
            LEFT JOIN brain_embeddings e
              ON e.user_id = c.user_id AND e.note_id = c.note_id AND e.chunk_idx = c.chunk_idx AND e.text_hash = c.text_hash
            WHERE c.user_id = ? AND e.text_hash IS NULL
            LIMIT ?
            """,
            (user_id, max_new_chunks),
        ).fetchall()

    if not to_embed:
        return 0

    texts = [f"{r['heading']}\n{r['content']}"[:6000] for r in to_embed]
    vecs, model_slug = await _fetch_google_embeddings(
        settings,
        texts,
        task_type="RETRIEVAL_DOCUMENT",
        timeout=httpx.Timeout(8.0, connect=4.0),
    )
    if not vecs or len(vecs) != len(to_embed):
        return 0

    now_iso = utc_now_iso()
    rows_to_insert: list[tuple[Any, ...]] = [
        (
            user_id,
            str(row["note_id"]),
            int(row["chunk_idx"]),
            model_slug,
            int(vec.shape[0]),
            vec.tobytes(),
            str(row["text_hash"]),
            now_iso,
        )
        for row, vec in zip(to_embed, vecs, strict=False)
    ]

    if not rows_to_insert:
        return 0

    with connect_brain_db(brain_data_dir) as conn:
        conn.executemany(
            """
            INSERT INTO brain_embeddings (
                user_id, note_id, chunk_idx, model, dim, vector_blob, text_hash, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id, note_id, chunk_idx) DO UPDATE SET
                model=excluded.model,
                dim=excluded.dim,
                vector_blob=excluded.vector_blob,
                text_hash=excluded.text_hash,
                updated_at=excluded.updated_at
            """,
            rows_to_insert,
        )
    return len(rows_to_insert)


def search_anchored_chunks(
    brain_data_dir: Path,
    user_id: str,
    query: str,
    *,
    limit: int = 12,
    max_per_note: int = 2,
    query_embedding: np.ndarray | None = None,
) -> list[dict[str, Any]]:
    """Recherche hybride cross-médias au niveau passage ancré (FTS5 BM25 + TF-IDF cosinus + embeddings en cache)."""
    from .brain_index import connect_brain_db, list_indexed_notes

    q = (query or "").strip()
    if not q:
        return list_indexed_notes(brain_data_dir, user_id, limit=limit)

    ensure_user_chunks_indexed(brain_data_dir, user_id)

    fts_tokens = _FTS_SAFE_TOKEN_RE.findall(q)
    fts_expr = " OR ".join(f'"{tok}"*' for tok in fts_tokens[:10])

    with connect_brain_db(brain_data_dir) as conn:
        chunk_rows = conn.execute(
            """
            SELECT c.note_id, c.chunk_idx, c.heading, c.anchor, c.anchor_label, c.content,
                   n.title, n.rel_path, n.folder, n.status, n.date_str,
                   e.dim AS emb_dim, e.vector_blob AS emb_blob
            FROM brain_chunks c
            JOIN brain_notes n ON n.user_id = c.user_id AND n.note_id = c.note_id
            LEFT JOIN brain_embeddings e
              ON e.user_id = c.user_id AND e.note_id = c.note_id AND e.chunk_idx = c.chunk_idx
            WHERE c.user_id = ?
            LIMIT 1500
            """,
            (user_id,),
        ).fetchall()

        fts_rows = (
            conn.execute(
                """
                SELECT note_id, chunk_idx, bm25(brain_chunks_fts) AS rank_score
                FROM brain_chunks_fts
                WHERE user_id = ? AND brain_chunks_fts MATCH ?
                ORDER BY rank_score ASC
                LIMIT 40
                """,
                (user_id, fts_expr),
            ).fetchall()
            if fts_expr
            else []
        )

    if not chunk_rows:
        return []

    rrf_scores: dict[tuple[str, int], float] = {}
    meta_by_id: dict[tuple[str, int], sqlite3.Row] = {
        (str(r["note_id"]), int(r["chunk_idx"])): r for r in chunk_rows
    }

    # 1. Voie FTS5 BM25
    for rank, fr in enumerate(fts_rows, start=1):
        cid = (str(fr["note_id"]), int(fr["chunk_idx"]))
        if cid in meta_by_id:
            rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.0 / (45.0 + rank)

    # 2. Voie TF-IDF cosinus locale (mots + bigrammes)
    texts = [f"{r['title']} {r['heading']}\n{r['content']}" for r in chunk_rows]
    try:
        vec = TfidfVectorizer(ngram_range=(1, 2), max_features=10_000, sublinear_tf=True)
        mat = vec.fit_transform([*texts, q])
        sims = cosine_similarity(mat[-1], mat[:-1]).ravel()
        for rank, idx in enumerate(np.argsort(-sims)[:40], start=1):
            sc = float(sims[idx])
            if sc <= 0.02:
                break
            r = chunk_rows[int(idx)]
            cid = (str(r["note_id"]), int(r["chunk_idx"]))
            rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.0 / (45.0 + rank)
    except ValueError:
        pass

    # 3. Voie Embeddings Gemini mis en cache (si vecteur requête fourni)
    if query_embedding is not None and query_embedding.ndim == 1:
        q_dim = int(query_embedding.shape[0])
        emb_candidates: list[tuple[tuple[str, int], float]] = []
        for r in chunk_rows:
            blob = r["emb_blob"]
            if blob and int(r["emb_dim"] or 0) == q_dim:
                v = np.frombuffer(blob, dtype=np.float32)
                emb_candidates.append(((str(r["note_id"]), int(r["chunk_idx"])), float(np.dot(v, query_embedding))))
        emb_candidates.sort(key=lambda item: item[1], reverse=True)
        for rank, (cid, sim_val) in enumerate(emb_candidates[:40], start=1):
            if sim_val <= 0.15:
                break
            rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.2 / (45.0 + rank)

    ranked_keys = sorted(rrf_scores, key=lambda k: rrf_scores[k], reverse=True)
    per_note_counts: dict[str, int] = {}
    results: list[dict[str, Any]] = []

    for cid in ranked_keys:
        nid, cidx = cid
        if per_note_counts.get(nid, 0) >= max_per_note:
            continue
        row = meta_by_id.get(cid)
        if row is None:
            continue
        per_note_counts[nid] = per_note_counts.get(nid, 0) + 1
        snippet = re.sub(r"\s+", " ", str(row["content"])).strip()[:260]
        results.append(
            {
                "note_id": nid,
                "chunk_idx": cidx,
                "title": str(row["title"]),
                "rel_path": str(row["rel_path"]),
                "folder": str(row["folder"]),
                "status": str(row["status"]),
                "date": str(row["date_str"]),
                "heading": str(row["heading"]),
                "anchor": str(row["anchor"]),
                "anchor_label": str(row["anchor_label"]),
                "score": round(rrf_scores[cid], 4),
                "passage": snippet,
            }
        )
        if len(results) >= limit:
            break

    return results


def resurface_for_passage(
    brain_data_dir: Path,
    user_id: str,
    *,
    current_note_id: str,
    passage_text: str,
    limit: int = 3,
) -> list[dict[str, Any]]:
    """Resurfacing temps réel en marge (T3a) : retrouve jusqu'à `limit` passages anciens liés au paragraphe en cours."""
    clean = (passage_text or "").strip()
    if len(clean) < 25:
        return []
    candidates = search_anchored_chunks(
        brain_data_dir,
        user_id,
        clean[:800],
        limit=max(8, limit * 3),
        max_per_note=1,
    )
    filtered = [
        c
        for c in candidates
        if c["note_id"] != current_note_id and float(c.get("score") or 0.0) >= 0.018
    ]
    return filtered[: max(1, min(limit, 5))]

