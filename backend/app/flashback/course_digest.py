"""Génération et résolution du condensé IA haute densité d'un cours.

Produit une représentation structurée (~20–35 % des tokens bruts) préservant 100 % des
concepts, définitions, formules, faits, exceptions, exemples canoniques brefs et ancres
de citation `[CODE]` pour tous les générateurs IA (Ateliers, Mindmap, Studio, Mémo, Chat).
"""

from __future__ import annotations

import logging
import re
from typing import Any, Protocol

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai.contracts import (
    AiProviderError,
    AiTaskKind,
    GenerationRequest,
    GenerationResult,
    ModelRouteDecision,
    SubjectDomainHint,
)
from app.flashback.ai.router import ModelRouter
from app.flashback.ai.vertex_adapter import VertexGenAiAdapter
from app.flashback.config import AppSettings
from app.flashback.coverage_text import split_text_chunks
from app.flashback.models import (
    CitationAnchor,
    Course,
    CourseMode,
    CourseThemeLink,
    Theme,
    utc_now,
)
from app.flashback.zero_loss import estimate_token_count

logger = logging.getLogger("flash2.course_digest")

_MAX_DIGEST_CHUNK_CHARS = 55_000
_DIGEST_TARGET_MIN_RATIO = 0.08
_DIGEST_HEURISTIC_TARGET_RATIO = 0.30
_FORMULA_OR_FACT_RE = re.compile(
    r"(\$\$?.+?\$\$?|\\(?:frac|sum|int|sqrt|alpha|beta|gamma|theta|lambda|Delta|Sigma|forall|exists)"
    r"|\b\d{3,4}\b|\b\d+(?:[.,]\d+)?\s*%|\b(?:définition|théorème|propriété|formule|règle|exception|piège|attention|exemple|loi|principe)\b)",
    re.IGNORECASE,
)


class _TextGenerator(Protocol):
    def generate_text(
        self,
        request: GenerationRequest,
        route: ModelRouteDecision,
    ) -> GenerationResult: ...


def resolve_effective_course_markdown(course: Course) -> tuple[str, bool]:
    """Retourne `(markdown_effectif, uses_digest)` en privilégiant le condensé IA s'il existe."""
    digest = (course.ai_digest_markdown or "").strip()
    if digest:
        return digest, True
    return (course.ocr_markdown or ""), False


def build_digest_debug_payload(course: Course) -> dict[str, Any]:
    """Construit la charge utile de debug du condensé IA pour `GET /api/courses/{id}`."""
    digest_md = (course.ai_digest_markdown or "").strip()
    raw_tokens = max(0, course.token_estimate or estimate_token_count(course.ocr_markdown or ""))
    digest_tokens = (
        max(0, course.ai_digest_tokens or estimate_token_count(digest_md)) if digest_md else 0
    )
    savings_pct = 0
    if digest_md and raw_tokens > 0:
        savings_pct = max(0, min(99, round((1 - (digest_tokens / raw_tokens)) * 100)))
    return {
        "has_digest": bool(digest_md),
        "markdown": digest_md,
        "digest_tokens": digest_tokens,
        "raw_tokens": raw_tokens,
        "savings_pct": savings_pct,
        "updated_at": (
            course.ai_digest_updated_at.isoformat() if course.ai_digest_updated_at else None
        ),
    }


def _heuristic_digest_markdown(content_markdown: str, *, course_title: str = "") -> str:
    """Repli déterministe sans IA : extrait titres, définitions, formules, listes et faits clés."""
    raw = (content_markdown or "").strip()
    if not raw:
        return ""

    target_chars = max(400, min(24_000, int(len(raw) * _DIGEST_HEURISTIC_TARGET_RATIO)))
    lines = raw.splitlines()
    picked: list[str] = []
    seen: set[str] = set()
    used_chars = 0

    if course_title.strip():
        header = f"# Condensé IA : {course_title.strip()}"
        picked.append(header)
        used_chars += len(header)

    def _add(line_text: str) -> bool:
        nonlocal used_chars
        norm = line_text.strip()
        if not norm or norm in seen or norm == "---":
            return True
        if used_chars + len(norm) + 1 > target_chars and len(picked) >= 6:
            return False
        seen.add(norm)
        picked.append(norm)
        used_chars += len(norm) + 1
        return True

    # Passe 1 : titres et lignes à haute densité (listes, formules, définitions, dates)
    for line in lines:
        s = line.strip()
        if not s:
            continue
        is_heading = s.startswith("#")
        is_bullet = s.startswith(("- ", "* ", "+ ")) or bool(re.match(r"^\d+[.)]\s+", s))
        is_callout = s.startswith(">") or "**" in s
        has_signal = bool(_FORMULA_OR_FACT_RE.search(s))
        if is_heading or is_bullet or is_callout or has_signal:
            if not _add(s):
                break

    # Passe 2 : compléter avec les premières phrases des paragraphes si encore sous le budget
    if used_chars < int(target_chars * 0.65):
        for para in raw.split("\n\n"):
            p = " ".join(para.strip().split())
            if not p or p.startswith("#"):
                continue
            sentence_end = re.search(r"[.!?](?:\s|$)", p[:320])
            excerpt = p[: sentence_end.end()].strip() if sentence_end else p[:260].strip()
            if not _add(f"- {excerpt}"):
                break

    result = "\n".join(picked).strip()
    if len(result) < 80:
        return raw[:target_chars].strip()
    return result


def _split_for_digest_chunks(content_markdown: str, max_chars: int = _MAX_DIGEST_CHUNK_CHARS) -> list[str]:
    """Découpe sur les chapitres `## ` quand possible pour conserver la cohérence structurelle."""
    clean = (content_markdown or "").strip()
    if not clean:
        return []
    if len(clean) <= max_chars:
        return [clean]

    sections = re.split(r"(?m)(?=^##\s+)", clean)
    chunks: list[str] = []
    current: list[str] = []
    current_len = 0
    for sec in sections:
        sec_clean = sec.strip()
        if not sec_clean:
            continue
        if len(sec_clean) > max_chars:
            if current:
                chunks.append("\n\n".join(current))
                current, current_len = [], 0
            chunks.extend(split_text_chunks(sec_clean, max_chars))
            continue
        if current_len + len(sec_clean) + 2 > max_chars and current:
            chunks.append("\n\n".join(current))
            current = [sec_clean]
            current_len = len(sec_clean)
        else:
            current.append(sec_clean)
            current_len += len(sec_clean) + 2
    if current:
        chunks.append("\n\n".join(current))
    return chunks or split_text_chunks(clean, max_chars)


def _build_digest_prompts(
    *,
    course_title: str,
    chunk_text: str,
    chunk_idx: int,
    total_chunks: int,
    native_language: str,
    target_language: str | None,
    course_mode: str,
    anchor_codes: list[str] | None,
) -> tuple[str, str]:
    lang_line = f"Langue de rédaction : {native_language or 'fr'}."
    if course_mode == "language" and target_language:
        lang_line += (
            f" Cours de langue ({native_language} -> {target_language}) : "
            f"conserve intégralement les mots, expressions, conjugaisons et exemples en {target_language} "
            "avec leur traduction/nuance."
        )

    anchors_line = ""
    if anchor_codes:
        sample_codes = ", ".join(f"[{c}]" for c in anchor_codes[:60])
        anchors_line = (
            f"\nCodes d'ancres disponibles pour ce cours : {sample_codes}. "
            "Conserve ou rattache les codes [CODE] exacts sur les notions correspondantes."
        )

    system_prompt = (
        "Tu produis un CONDENSÉ IA HAUTE DENSITÉ destiné exclusivement à des agents IA pédagogiques "
        "(génération de flashcards, quiz, mindmaps, fiches, podcasts et chat tuteur).\n"
        f"{lang_line}\n"
        "Objectif : 20 à 35 % des tokens d'origine, mais 100 % de la substance cognitive.\n"
        "Règles strictes :\n"
        "1. Structure par chapitres/sections en Markdown (`## Titre de section`, puces denses).\n"
        "2. Conserve INTÉGRALEMENT : toutes les définitions exactes, théorèmes, propriétés, formules LaTeX ($...$ / $$...$$), "
        "règles grammaticales/méthodologiques, exceptions, pièges fréquents, dates, chiffres, mécanismes cause->effet, comparaisons et exemples canoniques brefs.\n"
        "3. Supprime impitoyablement : formules de politesse, introductions rhétoriques, transitions narratives, répétitions, métadiscours.\n"
        "4. Conserve les marqueurs de citation `[CODE]` présents dans le texte (ou rattache ceux fournis) sans jamais inventer de code.\n"
        "5. Ne résume pas en vague abstraction : reste factuel, précis et directement exploitable pour poser des questions difficiles."
    )

    part_tag = f" (Tranche {chunk_idx + 1}/{total_chunks})" if total_chunks > 1 else ""
    user_prompt = (
        f"Cours : {course_title.strip() or 'Cours sans titre'}{part_tag}"
        f"{anchors_line}\n\n"
        f"Contenu source à condenser sans perte de notions :\n\n{chunk_text}"
    )
    return system_prompt, user_prompt


def generate_course_ai_digest(
    *,
    course_title: str,
    content_markdown: str,
    native_language: str = "fr",
    target_language: str | None = None,
    course_mode: str = "standard",
    anchor_codes: list[str] | None = None,
    settings: AppSettings,
    ai_adapter: _TextGenerator | None = None,
) -> str:
    """Génère le condensé IA structuré haute densité (~20–35 % des tokens) d'un cours."""
    clean_content = (content_markdown or "").strip()
    if not clean_content:
        return ""

    adapter = ai_adapter
    if adapter is None and settings.google_cloud_project and not settings.demo_mode:
        try:
            adapter = VertexGenAiAdapter(settings)
        except AiProviderError as exc:
            logger.warning("Vertex AI indisponible pour le condensé IA : %s", exc)
            adapter = None

    if adapter is None or (settings.demo_mode and isinstance(adapter, VertexGenAiAdapter)):
        return _heuristic_digest_markdown(clean_content, course_title=course_title)

    chunks = _split_for_digest_chunks(clean_content)
    router = ModelRouter(settings)
    base_route = router.route(
        task=AiTaskKind.MEMO_AND_STYLED_HTML,
        domain=SubjectDomainHint.GENERAL,
        course_mode=CourseMode.LANGUAGE if course_mode == "language" else CourseMode.STANDARD,
        context_tokens=estimate_token_count(clean_content),
    )
    digest_route = ModelRouteDecision(
        model_id=base_route.model_id,
        thinking_budget=0,
        temperature=0.15,
        max_output_tokens=min(8_192, max(2_048, base_route.max_output_tokens)),
        use_explicit_context_cache=False,
        rationale="Condensé IA haute densité rapide sans latence de réflexion.",
    )

    condensed_parts: list[str] = []
    for idx, chunk in enumerate(chunks):
        system_prompt, user_prompt = _build_digest_prompts(
            course_title=course_title,
            chunk_text=chunk,
            chunk_idx=idx,
            total_chunks=len(chunks),
            native_language=native_language,
            target_language=target_language,
            course_mode=course_mode,
            anchor_codes=anchor_codes,
        )
        try:
            res = adapter.generate_text(
                GenerationRequest(
                    system_instruction=system_prompt,
                    prompt=user_prompt,
                    timeout_seconds=180,
                ),
                digest_route,
            )
            out = (res.text or "").strip()
            if out.startswith("[DEMO:") or len(out) < max(40, int(len(chunk) * _DIGEST_TARGET_MIN_RATIO)):
                condensed_parts.append(
                    _heuristic_digest_markdown(chunk, course_title=course_title if idx == 0 else "")
                )
            else:
                condensed_parts.append(out)
        except (AiProviderError, TimeoutError, OSError) as exc:
            logger.warning(
                "Échec fournisseur sur tranche %d/%d du condensé (%s) — repli heuristique.",
                idx + 1,
                len(chunks),
                exc,
            )
            condensed_parts.append(
                _heuristic_digest_markdown(chunk, course_title=course_title if idx == 0 else "")
            )

    return "\n\n".join(part for part in condensed_parts if part).strip()


def apply_course_digest(
    db: Session,
    *,
    course: Course,
    digest_markdown: str,
) -> Course:
    """Persiste le condensé IA sur le cours et invalide le cache des thèmes liés."""
    clean = (digest_markdown or "").strip()
    course.ai_digest_markdown = clean or None
    course.ai_digest_tokens = estimate_token_count(clean) if clean else 0
    course.ai_digest_updated_at = utc_now() if clean else None

    linked_theme_ids = {course.theme_id}
    extra = (
        db.execute(
            select(CourseThemeLink.theme_id).where(
                CourseThemeLink.course_id == course.id,
                CourseThemeLink.user_id == course.user_id,
            )
        )
        .scalars()
        .all()
    )
    linked_theme_ids.update(extra)
    themes = db.execute(select(Theme).where(Theme.id.in_(linked_theme_ids))).scalars().all()
    for theme in themes:
        theme.bundle_sha256 = None
        theme.vertex_cache_name = None
        theme.vertex_cache_expires_at = None

    db.flush()
    return course


def load_course_anchor_codes(db: Session, *, course_id: str, user_id: str) -> list[str]:
    """Charge les codes d'ancres existants d'un cours pour préserver le groundage dans le condensé."""
    return list(
        db.execute(
            select(CitationAnchor.anchor_code).where(
                CitationAnchor.course_id == course_id,
                CitationAnchor.user_id == user_id,
            )
        )
        .scalars()
        .all()
    )
