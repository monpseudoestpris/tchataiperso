"""Routeur `/api/flashback/courses` d'assistance de prise de notes non-destructive et d'aperçu HTML."""

from __future__ import annotations

import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiProviderError,
    AiTaskKind,
    GenerationRequest,
    ModelRouter,
    VertexGenAiAdapter,
)
from app.flashback.ai.json_utils import parse_llm_json_list
from app.flashback.deps import (
    CurrentUser,
    FlashbackSettingsAdapter,
    get_fb_db_session,
    get_fb_settings,
    get_fb_vertex,
    require_current_user,
)
from app.flashback.editorial_prestige import (
    PrestigeCourseMeta,
    PrestigeDocumentBlock,
    compile_prestige_course_html,
)
from app.flashback.models import CitationAnchor, Course, CourseMode, Subject, Theme

router = APIRouter(prefix="/api/flashback/courses", tags=["flashback-notes"])

SuggestionKind = Literal["completion", "structure", "formula_or_grammar"]


class NoteAssistRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    draft_markdown: str = Field(default="", max_length=500_000)


class NoteSuggestionCard(BaseModel):
    id: str
    kind: SuggestionKind
    title: str
    suggested_markdown: str
    source_anchor: str | None = None


def _build_deterministic_suggestions(
    *,
    course: Course,
    draft: str,
    anchors: list[CitationAnchor],
) -> list[NoteSuggestionCard]:
    """Génère des suggestions non-destructives ancrées sur les sources du thème (secours/démo)."""
    cards: list[NoteSuggestionCard] = []

    draft_low = draft.lower()
    for anc in anchors[:8]:
        snippet = anc.verbatim_excerpt.strip()
        if snippet and snippet[:32].lower() not in draft_low:
            cards.append(
                NoteSuggestionCard(
                    id=f"sug-{anc.anchor_code}",
                    kind="completion",
                    title=f"Complément issu de la source [{anc.anchor_code}]",
                    suggested_markdown=f"\n\n> Complément [{anc.anchor_code}] : {snippet[:360]}",
                    source_anchor=anc.anchor_code,
                )
            )
            if len(cards) >= 2:
                break

    if course.course_mode == CourseMode.LANGUAGE.value:
        cards.append(
            NoteSuggestionCard(
                id="sug-lang-struct",
                kind="formula_or_grammar",
                title=f"Encadré bilingue ({course.native_language} → {course.target_language})",
                suggested_markdown=(
                    f"\n\n> Vocabulaire ({course.native_language} / {course.target_language}) :\n"
                    "| Terme | Traduction & Exemple en contexte |\n"
                    "| --- | --- |\n"
                    "| ... | ... |"
                ),
                source_anchor=None,
            )
        )
    elif "$$" not in draft and "Définition" not in draft:
        cards.append(
            NoteSuggestionCard(
                id="sug-std-callout",
                kind="structure",
                title="Ajouter un encadré Définition / Formule clé",
                suggested_markdown="\n\n> Définition : Énoncé précis à retenir.\n\n$$f(x) = ...$$",
                source_anchor=None,
            )
        )

    return cards[:3]


@router.post("/{course_id}/ai-suggestions")
def generate_non_destructive_note_suggestions(
    course_id: str,
    payload: NoteAssistRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
    settings: FlashbackSettingsAdapter = Depends(get_fb_settings),
    vertex: VertexGenAiAdapter = Depends(get_fb_vertex),
) -> dict[str, object]:
    """Propose 1 à 3 blocs d'enrichissement non-destructifs à partir des sources du thème."""
    course = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == current_user.id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cours introuvable.")

    anchors = (
        db.execute(
            select(CitationAnchor)
            .where(
                CitationAnchor.theme_id == course.theme_id,
                CitationAnchor.user_id == current_user.id,
            )
            .limit(15)
        )
        .scalars()
        .all()
    )

    fallback_cards = _build_deterministic_suggestions(
        course=course,
        draft=payload.draft_markdown,
        anchors=list(anchors),
    )

    if settings.demo_mode:
        return {"suggestions": [c.model_dump() for c in fallback_cards]}

    router_ai = ModelRouter(settings)
    route = router_ai.route(
        task=AiTaskKind.MEMO_AND_STYLED_HTML,
        course_mode=CourseMode(course.course_mode),
    )

    anchors_ctx = (
        "\n".join(f"[{a.anchor_code}] {a.verbatim_excerpt[:300]}" for a in anchors)
        or "Aucune autre source rattachée."
    )
    lang_rule = (
        f"Cours bilingue ({course.native_language} + {course.target_language}) : préserve les deux langues."
        if course.course_mode == CourseMode.LANGUAGE.value
        else f"Cours en langue {course.native_language}."
    )
    prompt = (
        f"{lang_rule}\nSources vérifiées du thème :\n{anchors_ctx}\n\n"
        f"Notes actuelles de l'élève :\n{payload.draft_markdown[:12000]}\n\n"
        "Propose jusqu'à 3 suggestions non-destructives (complétions issues UNIQUEMENT des sources ci-dessus, "
        "corrections LaTeX ou structuration) au format JSON strict : "
        '{"suggestions": [{"id": "s1", "kind": "completion", "title": "...", "suggested_markdown": "...", "source_anchor": "S01-P01"}]}.'
    )

    try:
        gen = vertex.generate_text(
            GenerationRequest(prompt=prompt, response_mime_type="application/json"),
            route,
        )
        raw_list = parse_llm_json_list(gen.text, wrapper_keys=("suggestions", "items"))
        if raw_list:
            valid_codes = {a.anchor_code for a in anchors}
            validated: list[dict[str, object]] = []
            for idx, item in enumerate(raw_list[:3], start=1):
                if not isinstance(item, dict) or not item.get("suggested_markdown"):
                    continue
                anc_code = item.get("source_anchor")
                checked_anc = (
                    anc_code if (isinstance(anc_code, str) and anc_code in valid_codes) else None
                )
                raw_kind = item.get("kind")
                resolved_kind: SuggestionKind = (
                    "structure"
                    if raw_kind == "structure"
                    else (
                        "formula_or_grammar"
                        if raw_kind == "formula_or_grammar"
                        else "completion"
                    )
                )
                card = NoteSuggestionCard(
                    id=str(item.get("id") or f"ai-sug-{idx}")[:40],
                    kind=resolved_kind,
                    title=str(item.get("title") or "Suggestion du cours")[:140],
                    suggested_markdown=str(item["suggested_markdown"])[:2000],
                    source_anchor=checked_anc,
                )
                validated.append(card.model_dump())
            if validated:
                return {"suggestions": validated}
    except (AiProviderError, json.JSONDecodeError, ValueError):
        pass

    return {"suggestions": [c.model_dump() for c in fallback_cards]}


@router.post("/{course_id}/preview-styled-html")
def preview_lossless_styled_html(
    course_id: str,
    payload: NoteAssistRequest,
    current_user: CurrentUser = Depends(require_current_user),
    db: Session = Depends(get_fb_db_session),
) -> dict[str, str]:
    course = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == current_user.id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cours introuvable.")

    theme = db.get(Theme, course.theme_id)
    subject = db.get(Subject, theme.subject_id) if theme is not None else None
    rendered = compile_prestige_course_html(
        meta=PrestigeCourseMeta(
            title=course.title,
            subject_name=subject.name if subject is not None else "",
            theme_title=theme.title if theme is not None else "",
            course_mode=course.course_mode,
            native_language=course.native_language,
            target_language=course.target_language,
        ),
        documents=[
            PrestigeDocumentBlock(
                doc_id=f"{course.id}-preview",
                position=0,
                doc_kind="manual_note",
                title=course.title,
                markdown_content=payload.draft_markdown,
            )
        ],
    )
    return {"styled_html": rendered}
