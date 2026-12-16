"""Cœur pur du Mode Commentaire : calibrage 1-5, constructeurs de prompts et validation stricte JSON."""

from __future__ import annotations

import json
import math
import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from app.flashback.ai.json_utils import parse_llm_json_list, parse_llm_json_object
from app.flashback.pedagogical_prompts import (
    TRIPLE_VERIFICATION_GENERATION_RULE,
    TRIPLE_VERIFICATION_GRADING_RULE,
)

_VALID_MEDIA_TYPES = frozenset({"text", "chart", "table", "image"})
_VALID_CHART_TYPES = frozenset({"line", "bar", "scatter", "area"})
_VALID_COLOR_TOKENS = frozenset({"accent", "cobalt", "coral", "emerald", "iris", "amber"})
_VALID_REPLY_STATUSES = frozenset({"needs_precision", "partially_correct", "validated"})
_VALID_NEXT_ACTIONS = frozenset({"clarify", "next_question"})
_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)


@dataclass(frozen=True)
class DifficultyPreset:
    """Calibrage pédagogique d'un niveau de difficulté (1 à 5)."""

    level: int
    default_docs: int
    default_questions: int
    posture_key: str
    label: str
    examiner_instruction: str


DIFFICULTY_PRESETS: dict[int, DifficultyPreset] = {
    1: DifficultyPreset(
        level=1,
        default_docs=1,
        default_questions=2,
        posture_key="coach_guide",
        label="Niveau 1 — Découverte guidée",
        examiner_instruction=(
            "Posture : Coach bienveillant. Valorise chaque intuition juste, formule des relances "
            "simples et accessibles, et donne un indice méthodologique concret si l'élève hésite."
        ),
    ),
    2: DifficultyPreset(
        level=2,
        default_docs=1,
        default_questions=3,
        posture_key="coach_guide",
        label="Niveau 2 — Appropriation accompagnée",
        examiner_instruction=(
            "Posture : Coach structurant. Encourage l'élève à citer un exemple ou une valeur du "
            "document et guide l'organisation de sa réponse en 2 temps clairs."
        ),
    ),
    3: DifficultyPreset(
        level=3,
        default_docs=2,
        default_questions=3,
        posture_key="structured_professor",
        label="Niveau 3 — Professeur structuré",
        examiner_instruction=(
            "Posture : Professeur structuré. Exige des justifications appuyées sur des citations "
            "exactes (numéro de vers, valeur chiffrée, légende) et le vocabulaire du cours."
        ),
    ),
    4: DifficultyPreset(
        level=4,
        default_docs=3,
        default_questions=4,
        posture_key="rigorous_examiner",
        label="Niveau 4 — Examinateur exigeant (Bac / Licence)",
        examiner_instruction=(
            "Posture : Examinateur exigeant. Challenge les affirmations générales non prouvées, "
            "demande de croiser explicitement les documents et relève toute imprécision conceptuelle."
        ),
    ),
    5: DifficultyPreset(
        level=5,
        default_docs=3,
        default_questions=5,
        posture_key="rigorous_examiner",
        label="Niveau 5 — Jury Concours / Synthèse critique",
        examiner_instruction=(
            "Posture : Jury de concours. Attends une analyse nuancée, une mise en tension critique "
            "entre les documents, la maîtrise rigoureuse des concepts et une problématisation précise."
        ),
    ),
}


def get_difficulty_preset(level: int) -> DifficultyPreset:
    """Retourne le préréglage pédagogique associé à un niveau clampé entre 1 et 5."""
    clamped = max(1, min(5, int(level)))
    return DIFFICULTY_PRESETS[clamped]


def _strip_json_fences(raw_text: str) -> str:
    text = raw_text.strip()
    if text.startswith("```"):
        text = _CODE_FENCE_RE.sub("", text).strip()
    return text


def extract_json_object(raw_text: str) -> dict[str, Any] | None:
    """Extrait le premier objet JSON valide depuis une réponse texte LLM."""
    cleaned = _strip_json_fences(raw_text)
    if not cleaned:
        return None
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        try:
            parsed = json.loads(cleaned[start : end + 1])
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass

    repaired = parse_llm_json_object(raw_text)
    return repaired if repaired else None


def extract_json_list(raw_text: str) -> list[Any] | None:
    """Extrait la première liste JSON valide depuis une réponse texte LLM."""
    cleaned = _strip_json_fences(raw_text)
    if not cleaned:
        return None
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, list):
            return parsed
        if isinstance(parsed, dict):
            for key in ("topics", "items", "flashcards", "cards"):
                val = parsed.get(key)
                if isinstance(val, list):
                    return val
    except json.JSONDecodeError:
        pass

    start = cleaned.find("[")
    end = cleaned.rfind("]")
    if start != -1 and end > start:
        try:
            parsed = json.loads(cleaned[start : end + 1])
            if isinstance(parsed, list):
                return parsed
        except json.JSONDecodeError:
            pass

    repaired = parse_llm_json_list(
        raw_text, wrapper_keys=("topics", "items", "flashcards", "cards")
    )
    return repaired if repaired else None


def _clean_str(value: Any, *, max_len: int = 1200, default: str = "") -> str:
    if not isinstance(value, str):
        return default
    cleaned = " ".join(value.split())
    return cleaned[:max_len] if cleaned else default


def _clean_multiline_str(value: Any, *, max_len: int = 12_000, default: str = "") -> str:
    if not isinstance(value, str):
        return default
    lines = [line.rstrip() for line in value.replace("\r\n", "\n").split("\n")]
    joined = "\n".join(lines).strip()
    return joined[:max_len] if joined else default


def _clean_str_list(value: Any, *, max_items: int = 8, item_max_len: int = 320) -> list[str]:
    if not isinstance(value, list):
        return []
    out: list[str] = []
    for raw in value:
        text = _clean_str(raw, max_len=item_max_len)
        if text:
            out.append(text)
        if len(out) >= max_items:
            break
    return out


def _as_finite_float(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        num = float(value)
        return num if math.isfinite(num) else None
    if isinstance(value, str):
        stripped = value.strip().replace(",", ".")
        if not stripped:
            return None
        try:
            num = float(stripped)
        except ValueError:
            return None
        return num if math.isfinite(num) else None
    return None


def sanitize_topic_suggestions(
    raw_items: Sequence[Any],
    *,
    exclude_titles: Sequence[str] = (),
) -> list[dict[str, Any]]:
    """Nettoie et déduplique jusqu'à 10 suggestions de sujets de commentaire."""
    seen = {" ".join(t.casefold().split()) for t in exclude_titles if isinstance(t, str) and t.strip()}
    out: list[dict[str, Any]] = []
    for raw in raw_items:
        if not isinstance(raw, dict):
            continue
        title = _clean_str(raw.get("title"), max_len=200)
        if not title:
            continue
        norm = title.casefold()
        if norm in seen:
            continue
        seen.add(norm)

        raw_media = raw.get("suggested_media")
        media: list[str] = []
        if isinstance(raw_media, list):
            for m in raw_media:
                m_str = str(m).strip().lower()
                if m_str in _VALID_MEDIA_TYPES and m_str not in media:
                    media.append(m_str)
        if not media:
            media = ["text"]

        idx = len(out) + 1
        out.append(
            {
                "id": f"topic_{idx}",
                "title": title,
                "angle": _clean_str(raw.get("angle"), max_len=280, default="Analyse guidée du dossier"),
                "discipline_tag": _clean_str(raw.get("discipline_tag"), max_len=60, default="Commentaire"),
                "suggested_media": media[:3],
                "why_relevant": _clean_str(
                    raw.get("why_relevant"),
                    max_len=240,
                    default="Met en application les notions et la méthode du thème.",
                ),
            }
        )
        if len(out) >= 10:
            break
    return out


def sanitize_chart_spec(raw_spec: Any) -> dict[str, Any] | None:
    """Valide une spécification de graphique vectoriel SVG (nombres finis, bornes strictes)."""
    if not isinstance(raw_spec, dict):
        return None
    chart_type = str(raw_spec.get("chart_type") or "line").strip().lower()
    if chart_type not in _VALID_CHART_TYPES:
        chart_type = "line"

    raw_series = raw_spec.get("series")
    if not isinstance(raw_series, list) or not raw_series:
        return None

    clean_series: list[dict[str, Any]] = []
    default_colors = ("accent", "cobalt", "coral", "emerald", "iris")
    for s_idx, item in enumerate(raw_series[:5]):
        if not isinstance(item, dict):
            continue
        raw_points = item.get("points")
        if not isinstance(raw_points, list) or not raw_points:
            continue
        clean_points: list[dict[str, Any]] = []
        for p_idx, pt in enumerate(raw_points[:120]):
            if not isinstance(pt, dict):
                continue
            y_val = _as_finite_float(pt.get("y"))
            if y_val is None:
                continue
            raw_x = pt.get("x")
            x_num = _as_finite_float(raw_x)
            if x_num is not None:
                x_val: float | str = x_num
            else:
                x_label = _clean_str(raw_x, max_len=40)
                x_val = x_label if x_label else str(p_idx + 1)
            point_obj: dict[str, Any] = {"x": x_val, "y": round(y_val, 6)}
            pt_label = _clean_str(pt.get("label"), max_len=40)
            if pt_label:
                point_obj["label"] = pt_label
            clean_points.append(point_obj)
        if len(clean_points) < 2 and chart_type != "bar":
            continue
        if not clean_points:
            continue

        color_token = str(item.get("color_token") or "").strip().lower()
        if color_token not in _VALID_COLOR_TOKENS:
            color_token = default_colors[s_idx % len(default_colors)]
        clean_series.append(
            {
                "name": _clean_str(item.get("name"), max_len=80, default=f"Série {s_idx + 1}"),
                "color_token": color_token,
                "points": clean_points,
            }
        )

    if not clean_series:
        return None

    clean_annotations: list[dict[str, Any]] = []
    raw_ann = raw_spec.get("annotations")
    if isinstance(raw_ann, list):
        for ann in raw_ann[:5]:
            if not isinstance(ann, dict):
                continue
            label = _clean_str(ann.get("label"), max_len=80)
            x_raw = ann.get("x")
            x_num = _as_finite_float(x_raw)
            x_val_ann: float | str | None = (
                x_num if x_num is not None else (_clean_str(x_raw, max_len=40) or None)
            )
            if label and x_val_ann is not None:
                ann_obj: dict[str, Any] = {"x": x_val_ann, "label": label}
                y_ann = _as_finite_float(ann.get("y"))
                if y_ann is not None:
                    ann_obj["y"] = round(y_ann, 6)
                clean_annotations.append(ann_obj)

    return {
        "chart_type": chart_type,
        "title": _clean_str(raw_spec.get("title"), max_len=160, default="Graphique d'analyse"),
        "x_label": _clean_str(raw_spec.get("x_label"), max_len=80, default="x"),
        "y_label": _clean_str(raw_spec.get("y_label"), max_len=80, default="y"),
        "x_unit": _clean_str(raw_spec.get("x_unit"), max_len=24),
        "y_unit": _clean_str(raw_spec.get("y_unit"), max_len=24),
        "series": clean_series,
        "annotations": clean_annotations,
    }


def _sanitize_table_data(raw_table: Any) -> dict[str, Any] | None:
    if not isinstance(raw_table, dict):
        return None
    raw_headers = raw_table.get("headers")
    raw_rows = raw_table.get("rows")
    if not isinstance(raw_headers, list) or not isinstance(raw_rows, list):
        return None
    headers = [_clean_str(h, max_len=80) for h in raw_headers[:10]]
    headers = [h for h in headers if h]
    if not headers:
        return None
    rows: list[list[str]] = []
    for row in raw_rows[:30]:
        if not isinstance(row, list):
            continue
        cells = [_clean_str(c, max_len=160, default="—") for c in row[: len(headers)]]
        while len(cells) < len(headers):
            cells.append("—")
        rows.append(cells)
    if not rows:
        return None
    return {"headers": headers, "rows": rows}


def sanitize_documents_and_questions(
    raw_payload: dict[str, Any],
    *,
    expected_doc_count: int,
    expected_question_count: int,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Normalise le dossier documentaire (1-3 docs) et les questions (1-6) générés par l'IA."""
    raw_docs = raw_payload.get("documents")
    docs: list[dict[str, Any]] = []
    if isinstance(raw_docs, list):
        for raw_doc in raw_docs[:expected_doc_count]:
            if not isinstance(raw_doc, dict):
                continue
            doc_idx = len(docs) + 1
            doc_id = f"doc_{doc_idx}"
            doc_type = str(raw_doc.get("doc_type") or "text").strip().lower()
            if doc_type not in _VALID_MEDIA_TYPES:
                doc_type = "text"

            chart_spec = sanitize_chart_spec(raw_doc.get("chart_spec")) if doc_type == "chart" else None
            table_data = _sanitize_table_data(raw_doc.get("table_data")) if doc_type == "table" else None
            content_md = _clean_multiline_str(raw_doc.get("content_markdown"), max_len=12_000)

            if doc_type == "chart" and chart_spec is None:
                doc_type = "text"
            if doc_type == "table" and table_data is None:
                doc_type = "text"

            image_prompt = _clean_str(raw_doc.get("image_prompt"), max_len=600) if doc_type == "image" else ""
            image_alt = (
                _clean_str(raw_doc.get("image_alt"), max_len=240, default="Illustration documentaire")
                if doc_type == "image"
                else ""
            )
            if doc_type == "image" and not image_prompt:
                image_prompt = _clean_str(
                    raw_doc.get("title"), max_len=240, default="Document visuel pédagogique"
                )

            if doc_type == "text" and not content_md:
                content_md = "Document d'étude préparé pour le commentaire."

            docs.append(
                {
                    "doc_id": doc_id,
                    "doc_type": doc_type,
                    "title": _clean_str(raw_doc.get("title"), max_len=180, default=f"Document {doc_idx}"),
                    "subtitle": _clean_str(raw_doc.get("subtitle"), max_len=220),
                    "source_credit": _clean_str(raw_doc.get("source_credit"), max_len=220),
                    "content_markdown": content_md,
                    "show_line_numbers": bool(raw_doc.get("show_line_numbers", False)),
                    "chart_spec": chart_spec,
                    "table_data": table_data,
                    "image_prompt": image_prompt,
                    "image_alt": image_alt,
                    "image_storage_path": None,
                    "image_error": None,
                }
            )

    if not docs:
        docs.append(
            {
                "doc_id": "doc_1",
                "doc_type": "text",
                "title": "Document 1 — Support d'analyse",
                "subtitle": "",
                "source_credit": "Dossier pédagogique",
                "content_markdown": "Analyse ce document en mobilisant les notions et la méthode du cours.",
                "show_line_numbers": False,
                "chart_spec": None,
                "table_data": None,
                "image_prompt": "",
                "image_alt": "",
                "image_storage_path": None,
                "image_error": None,
            }
        )

    valid_doc_ids = {d["doc_id"] for d in docs}
    raw_questions = raw_payload.get("questions")
    questions: list[dict[str, Any]] = []
    if isinstance(raw_questions, list):
        for raw_q in raw_questions[:expected_question_count]:
            if not isinstance(raw_q, dict):
                continue
            q_idx = len(questions) + 1
            prompt_md = _clean_multiline_str(raw_q.get("prompt_markdown"), max_len=2000)
            if not prompt_md:
                continue
            raw_targets = raw_q.get("target_doc_ids")
            targets = [
                str(t).strip()
                for t in (raw_targets if isinstance(raw_targets, list) else [])
                if str(t).strip() in valid_doc_ids
            ]
            if not targets:
                targets = [docs[min(q_idx - 1, len(docs) - 1)]["doc_id"]]
            hints = _clean_str_list(raw_q.get("hint_ladder"), max_items=3, item_max_len=360)
            if not hints:
                hints = [
                    "Appuie-toi explicitement sur un élément précis du document ciblé et relie-le au cours."
                ]
            expected_points = _clean_str_list(
                raw_q.get("expected_points"), max_items=6, item_max_len=260
            )
            model_answer = _clean_multiline_str(
                raw_q.get("model_answer_markdown"),
                max_len=3500,
                default=(
                    "Une réponse solide identifie le procédé ou la donnée clé du document, "
                    "le cite avec précision et l'interprète grâce aux notions du cours."
                ),
            )
            questions.append(
                {
                    "id": f"q_{q_idx}",
                    "order": q_idx,
                    "prompt_markdown": prompt_md,
                    "target_doc_ids": targets,
                    "expected_points": expected_points,
                    "hint_ladder": hints,
                    "model_answer_markdown": model_answer,
                }
            )

    if not questions:
        questions.append(
            {
                "id": "q_1",
                "order": 1,
                "prompt_markdown": (
                    "Présente l'idée directrice du Document 1 en justifiant ton analyse par des éléments précis."
                ),
                "target_doc_ids": [docs[0]["doc_id"]],
                "expected_points": ["Idée directrice", "Justification précise tirée du document"],
                "hint_ladder": ["Commence par situer le document, puis relève deux indices précis."],
                "model_answer_markdown": (
                    "Identifie l'idée centrale du document et appuie-la sur des citations ou relevés exacts."
                ),
            }
        )

    return docs, questions


def sanitize_socratic_reply(raw_payload: dict[str, Any]) -> dict[str, Any]:
    """Valide et normalise le commentaire de l'agent sur la réponse de l'élève."""
    status = str(raw_payload.get("status") or "needs_precision").strip().lower()
    if status not in _VALID_REPLY_STATUSES:
        status = "needs_precision"

    next_action = str(raw_payload.get("suggested_next_action") or "").strip().lower()
    if next_action not in _VALID_NEXT_ACTIONS:
        next_action = "next_question" if status == "validated" else "clarify"

    feedback = _clean_multiline_str(
        raw_payload.get("feedback_markdown"),
        max_len=3000,
        default=(
            "Merci pour ta réponse. Précise ton raisonnement en citant un passage "
            "ou une donnée exacte du document."
        ),
    )
    follow_up = _clean_str(raw_payload.get("follow_up_question"), max_len=400)
    if status != "validated" and not follow_up:
        follow_up = "Peux-tu étayer ce point en t'appuyant sur un élément précis du document ?"

    return {
        "status": status,
        "feedback_markdown": feedback,
        "strengths": _clean_str_list(raw_payload.get("strengths"), max_items=5, item_max_len=240),
        "missing_points": _clean_str_list(
            raw_payload.get("missing_points"), max_items=5, item_max_len=240
        ),
        "follow_up_question": follow_up,
        "suggested_next_action": next_action,
    }


def sanitize_final_evaluation(raw_payload: dict[str, Any]) -> dict[str, Any]:
    """Valide la grille notée /20, les 3 critères et le corrigé modèle final."""
    score_20 = _as_finite_float(raw_payload.get("score_on_20"))
    if score_20 is None:
        score_20 = 12.0
    score_20 = round(max(0.0, min(20.0, score_20)), 1)
    score_pct = round((score_20 / 20.0) * 100.0, 1)

    default_labels = (
        "Méthode & structure",
        "Mobilisation des documents",
        "Argumentation & concepts du cours",
    )
    raw_criteria = raw_payload.get("criteria")
    criteria: list[dict[str, Any]] = []
    if isinstance(raw_criteria, list):
        for idx, item in enumerate(raw_criteria[:4]):
            if not isinstance(item, dict):
                continue
            pct = _as_finite_float(item.get("pct"))
            pct_clean = round(max(0.0, min(100.0, pct if pct is not None else score_pct)), 1)
            criteria.append(
                {
                    "label": _clean_str(
                        item.get("label"), max_len=80, default=default_labels[min(idx, 2)]
                    ),
                    "pct": pct_clean,
                    "comment": _clean_str(
                        item.get("comment"),
                        max_len=280,
                        default="Critère évalué sur l'ensemble des échanges.",
                    ),
                }
            )
    if not criteria:
        criteria = [
            {
                "label": lbl,
                "pct": score_pct,
                "comment": "Évaluation globale fondée sur tes réponses.",
            }
            for lbl in default_labels
        ]

    return {
        "score_on_20": score_20,
        "score_pct": score_pct,
        "criteria": criteria,
        "overall_feedback_markdown": _clean_multiline_str(
            raw_payload.get("overall_feedback_markdown"),
            max_len=3000,
            default="Bilan synthétique de ton commentaire.",
        ),
        "key_takeaways": _clean_str_list(
            raw_payload.get("key_takeaways"), max_items=6, item_max_len=240
        ),
        "missed_notions": _clean_str_list(
            raw_payload.get("missed_notions"), max_items=6, item_max_len=240
        ),
        "full_model_commentary_markdown": _clean_multiline_str(
            raw_payload.get("full_model_commentary_markdown"),
            max_len=12_000,
            default="Corrigé rédigé structuré reprenant l'analyse des documents et la problématique.",
        ),
    }


def sanitize_gap_flashcards(raw_items: Sequence[Any]) -> list[dict[str, str]]:
    """Valide les flashcards FSRS générées depuis les lacunes du commentaire."""
    out: list[dict[str, str]] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        front = _clean_multiline_str(item.get("front_markdown"), max_len=800)
        back = _clean_multiline_str(item.get("back_markdown"), max_len=1400)
        if not front or not back:
            continue
        tier = str(item.get("difficulty_tier") or "medium").strip().lower()
        if tier not in {"easy", "medium", "hard"}:
            tier = "medium"
        out.append({"front_markdown": front, "back_markdown": back, "difficulty_tier": tier})
        if len(out) >= 8:
            break
    return out


VALID_COMMENTARY_EXERCISE_MODES = frozenset(
    {"corpus_commentary", "introduction", "conclusion", "essay_plan"}
)

_EXERCISE_MODE_DIRECTIVES: dict[str, tuple[str, str]] = {
    "corpus_commentary": (
        "COMMENTAIRE DE TEXTE / ÉTUDE DE CORPUS (2 à 3 textes/documents)",
        "Posture de PROFESSEUR AGRÉGÉ : conçois un corpus cohérent de 2 à 3 textes/documents riches à analyser "
        "en lien avec le thème appris (extraits littéraires, historiques, philosophiques, économiques ou scientifiques), "
        "accompagné d'un questionnaire progressif (compréhension fine, analyse des procédés/arguments, mise en relation "
        "et synthèse critique) conçu pour des allers-retours exigeants avec l'élève.",
    ),
    "introduction": (
        "ATELIER RÉDACTION D'INTRODUCTION (Français, Histoire-Géo, Philosophie, SES…)",
        "Posture de PROFESSEUR AGRÉGÉ : conçois un sujet précis tiré du thème appris (et un court extrait ou document "
        "d'appui si utile) destiné à entraîner l'élève à rédiger une INTRODUCTION IRRÉPROCHABLE. "
        "Structure les questions comme un guidage progressif : (1) Accroche / amorce et mise en contexte, "
        "(2) Définition des termes et formulation d'une problématique en tension, "
        "(3) Annonce claire et fluide du plan, (4) Rédaction intégrale de l'introduction. "
        "Chaque `expected_points` liste les critères précis de prof agrégé et `model_answer_markdown` donne un modèle exemplaire.",
    ),
    "conclusion": (
        "ATELIER RÉDACTION DE CONCLUSION (Français, Histoire-Géo, Philosophie, SES…)",
        "Posture de PROFESSEUR AGRÉGÉ : fournis dans les documents le sujet du devoir ET le plan détaillé du développement "
        "supposé déjà rédigé (2 ou 3 axes avec arguments et exemples du cours). "
        "Structure les questions pour guider l'élève sur : (1) Bilan synthétique sans résumer mécaniquement, "
        "(2) Réponse directe et nuancée à la problématique, (3) Ouverture pertinente (œuvre, période, débat ou prolongement), "
        "(4) Rédaction intégrale de la conclusion.",
    ),
    "essay_plan": (
        "ATELIER PROBLÉMATIQUE & PLAN DÉTAILLÉ (Dissertation / Composition)",
        "Posture de PROFESSEUR AGRÉGÉ : propose un sujet de dissertation/composition ou d'étude critique ancré sur le thème, "
        "avec 1 à 2 courts documents/repères si pertinent. "
        "Guide l'élève étape par étape : (1) Analyse des termes et présupposés du sujet, "
        "(2) Formulation d'une problématique rigoureuse, (3) Construction d'un plan détaillé en 2 ou 3 parties "
        "avec sous-parties et exemples précis mobilisant le cours.",
    ),
}


def normalize_commentary_exercise_mode(raw: str | None) -> str:
    val = str(raw or "").strip().lower()
    return val if val in VALID_COMMENTARY_EXERCISE_MODES else "corpus_commentary"


def build_topics_proposal_prompt(
    *,
    subject_name: str,
    theme_title: str,
    course_context: str,
    focus_prompt: str = "",
    exclude_titles: Sequence[str] = (),
    language: str = "fr",
    exercise_mode: str = "corpus_commentary",
) -> str:
    """Construit le prompt proposant 10 sujets variés d'application à commenter."""
    mode = normalize_commentary_exercise_mode(exercise_mode)
    mode_label, mode_directive = _EXERCISE_MODE_DIRECTIVES[mode]
    excl_block = ""
    if exclude_titles:
        joined = "\n".join(f"- {t}" for t in exclude_titles[:30])
        excl_block = f"\nSujets DÉJÀ proposés à NE PAS répéter :\n{joined}\n"

    focus_block = (
        f"\nDemande / orientation particulière de l'élève : {focus_prompt.strip()}\n"
        if focus_prompt.strip()
        else ""
    )

    return (
        f"Tu es un professeur agrégé expert en {subject_name} ({theme_title}). Langue : {language}.\n"
        f"FORMAT D'ENTRAÎNEMENT DEMANDÉ : {mode_label}.\n"
        f"{mode_directive}\n"
        "À partir des notions et de la méthode du cours ci-dessous, propose EXACTEMENT 10 sujets originaux, "
        "variés et directement exploitables dans ce format.\n"
        "Chaque sujet doit porter sur des textes, corpus ou problématiques INÉDITS D'APPLICATION liés au thème "
        "(ex. extraits littéraires, documents historiques, textes philosophiques, débats économiques, courbes/tableaux).\n"
        'Varie les formats pertinents selon la discipline parmi : "text", "chart", "table", "image".\n'
        f"{focus_block}{excl_block}"
        "\nRéponds STRICTEMENT en JSON valide (tableau de 10 objets) avec ce schéma :\n"
        "[\n"
        "  {\n"
        '    "title": "Titre précis et concret du sujet (max 140 car.)",\n'
        '    "angle": "Problématique ou axe d\'analyse principal (max 220 car.)",\n'
        '    "discipline_tag": "Ex: Littérature, Histoire-Géo, Philosophie, SES, Analyse...",\n'
        '    "suggested_media": ["text", "table"],\n'
        '    "why_relevant": "Lien concret avec les notions du cours (max 180 car.)"\n'
        "  }\n"
        "]\n\n"
        f"Contexte du cours :\n{course_context[:18000]}"
    )


def build_dossier_generation_prompt(
    *,
    subject_name: str,
    theme_title: str,
    subject_title: str,
    subject_angle: str,
    difficulty_level: int,
    doc_count: int,
    question_count: int,
    preferred_media: Sequence[str],
    course_context: str,
    language: str = "fr",
    exercise_mode: str = "corpus_commentary",
) -> str:
    """Construit le prompt de génération du dossier documentaire hybride et des Y questions."""
    preset = get_difficulty_preset(difficulty_level)
    mode = normalize_commentary_exercise_mode(exercise_mode)
    mode_label, mode_directive = _EXERCISE_MODE_DIRECTIVES[mode]
    media_hint = ", ".join(preferred_media) if preferred_media else "libre selon la discipline"

    return (
        f"Tu conçois une épreuve de {mode_label} en {language} pour la matière « {subject_name} » "
        f"(thème « {theme_title} »).\n"
        f"{mode_directive}\n"
        f"Sujet choisi : {subject_title}\n"
        f"Angle / Problématique : {subject_angle or 'Analyse méthodique et interprétation'}\n"
        f"Difficulté : {preset.label}\n"
        f"{preset.examiner_instruction}\n"
        "EXIGENCES STRICTES DE QUANTITÉ :\n"
        f"- Génère EXACTEMENT {doc_count} document(s) dans `documents`.\n"
        f"- Génère EXACTEMENT {question_count} question(s) progressives dans `questions`.\n"
        f"- Formats autorisés pour `doc_type` (médias suggérés : {media_hint}) :\n"
        "  1) `text` : texte riche Markdown/LaTeX (`$...$`), complet et autosuffisant (pour un poème ou extrait littéraire, "
        "mets chaque vers/ligne sur sa propre ligne et active `show_line_numbers: true`).\n"
        "  2) `chart` : courbe ou graphique vectoriel de données exactes dans `chart_spec` "
        "(`chart_type` in `line|bar|scatter|area`, `title`, `x_label`, `y_label`, `x_unit`, `y_unit`, `series` avec `name`, "
        "`color_token` in `accent|cobalt|coral|emerald|iris|amber`, `points: [{x, y, label?}]`, et `annotations?`).\n"
        "  3) `table` : tableau comparatif ou chiffré dans `table_data` (`headers: [...]`, `rows: [[...]]`).\n"
        "  4) `image` : document iconographique, œuvre, photo historique ou schéma visuel (privilégie `image` uniquement si "
        "un visuel illustré apporte un vrai sens ; fournis alors `image_prompt` descriptif en anglais/français sans texte illisible "
        "et `image_alt` en français).\n"
        "RÈGLES PÉDAGOGIQUES :\n"
        "- Chaque document doit être 100 % autosuffisant, daté/sourcé (`source_credit`) et exploitable sans document externe.\n"
        '- Chaque question doit citer explicitement les documents concernés (`target_doc_ids`, ex. `["doc_1"]`), '
        "inclure 2-3 indices graduels (`hint_ladder`) et un corrigé détaillé (`model_answer_markdown`).\n"
        "- Ne jamais utiliser de marqueurs opaques (`[source_1]`, `[chunk_4]`).\n"
        f"{TRIPLE_VERIFICATION_GENERATION_RULE}\n\n"
        "Réponds STRICTEMENT en JSON valide selon cette structure :\n"
        "{\n"
        '  "documents": [\n'
        "    {\n"
        '      "doc_type": "text | chart | table | image",\n'
        '      "title": "...",\n'
        '      "subtitle": "...",\n'
        '      "source_credit": "Auteur, œuvre, date ou source",\n'
        '      "content_markdown": "...",\n'
        '      "show_line_numbers": false,\n'
        '      "chart_spec": null,\n'
        '      "table_data": null,\n'
        '      "image_prompt": "",\n'
        '      "image_alt": ""\n'
        "    }\n"
        "  ],\n"
        '  "questions": [\n'
        "    {\n"
        '      "prompt_markdown": "...",\n'
        '      "target_doc_ids": ["doc_1"],\n'
        '      "expected_points": ["point clé 1", "point clé 2"],\n'
        '      "hint_ladder": ["Indice 1 (notion)", "Indice 2 (méthode/passage)"],\n'
        '      "model_answer_markdown": "..."\n'
        "    }\n"
        "  ]\n"
        "}\n\n"
        f"Notions et méthode du cours :\n{course_context[:18000]}"
    )


def build_commentary_image_prompt(*, doc_title: str, image_prompt: str, subject_title: str) -> str:
    """Enrichit la consigne visuelle pour Nano Banana afin d'obtenir un document commentable lisible."""
    return (
        f"Create a clean, museum/textbook-quality visual document for an academic commentary exercise on '{subject_title}' "
        f"(document title: '{doc_title}'). Scene / subject description: {image_prompt}. "
        "Style: crisp high-resolution editorial illustration or realistic archival artwork, balanced composition, "
        "rich meaningful visual details to analyze, NO gibberish text, NO watermarks."
    )


def build_socratic_reply_prompt(
    *,
    subject_title: str,
    difficulty_level: int,
    documents_summary: str,
    question: dict[str, Any],
    turns: Sequence[dict[str, Any]],
    latest_answer: str,
    language: str = "fr",
) -> str:
    """Construit le prompt de dialogue socratique pour commenter une réponse d'élève."""
    preset = get_difficulty_preset(difficulty_level)
    history_lines: list[str] = []
    for t in turns[-8:]:
        role = "Élève" if t.get("role") == "user" else "Examinateur"
        history_lines.append(f"{role} : {t.get('content_markdown', '')}")
    history_text = (
        "\n".join(history_lines) if history_lines else "(Premier essai sur cette question)"
    )

    expected = "\n".join(f"- {p}" for p in question.get("expected_points", []))
    model_answer = str(question.get("model_answer_markdown") or "").strip()
    model_answer_block = (
        f"Corrigé modèle produit par l'agent générateur :\n{model_answer}\n\n"
        if model_answer
        else ""
    )

    return (
        f"Tu mènes un échange socratique de commentaire de documents en {language} sur le sujet « {subject_title} ».\n"
        f"Niveau : {preset.label}\n"
        f"{preset.examiner_instruction}\n\n"
        f"Dossier documentaire disponible :\n{documents_summary[:10000]}\n\n"
        f"Question active ({question.get('id')}) :\n{question.get('prompt_markdown')}\n\n"
        f"Points attendus de correction :\n{expected}\n\n"
        f"{model_answer_block}"
        f"Échanges précédents sur cette question :\n{history_text}\n\n"
        f"Nouvelle réponse de l'élève :\n{latest_answer}\n\n"
        f"{TRIPLE_VERIFICATION_GRADING_RULE}\n\n"
        "Règles :\n"
        "- Commentaire constructif et précis : distingue clairement les acquis (`strengths`), les manques/imprécisions (`missing_points`), "
        "et pose UNE demande de précision ciblée (`follow_up_question`) si la réponse est incomplète ou non justifiée par le document.\n"
        "- Ne donne PAS la solution complète d'emblée tant que `status != 'validated'`.\n"
        "- `status` = `validated` si l'essentiel est juste et justifié ; `partially_correct` si bon début mais incomplet ; `needs_precision` si hors-piste ou trop vague.\n\n"
        "Réponds STRICTEMENT en JSON valide :\n"
        "{\n"
        '  "status": "needs_precision | partially_correct | validated",\n'
        '  "feedback_markdown": "Commentaire pédagogique structuré",\n'
        '  "strengths": ["ce qui est juste"],\n'
        '  "missing_points": ["ce qui manque ou reste à prouver"],\n'
        '  "follow_up_question": "Demande de précision (vide si validated)",\n'
        '  "suggested_next_action": "clarify | next_question"\n'
        "}"
    )


def build_final_evaluation_prompt(
    *,
    subject_title: str,
    difficulty_level: int,
    documents_summary: str,
    questions: Sequence[dict[str, Any]],
    turns_by_question: dict[str, list[dict[str, Any]]],
    language: str = "fr",
) -> str:
    """Construit le prompt de notation finale /20, critères et corrigé modèle rédigé."""
    preset = get_difficulty_preset(difficulty_level)
    qa_blocks: list[str] = []
    for q in questions:
        qid = str(q.get("id", ""))
        q_turns = turns_by_question.get(qid, [])
        t_txt = (
            "\n".join(
                f"  - [{'Élève' if t.get('role') == 'user' else 'Agent'}] {t.get('content_markdown', '')}"
                for t in q_turns
            )
            or "  - (Aucune réponse soumise)"
        )
        expected_pts = "; ".join(str(p) for p in (q.get("expected_points") or []) if str(p).strip())
        model_ans = str(q.get("model_answer_markdown") or "").strip()
        key_lines = []
        if expected_pts:
            key_lines.append(f"  [Critères attendus du générateur] {expected_pts}")
        if model_ans:
            key_lines.append(f"  [Corrigé modèle du générateur] {model_ans[:600]}")
        key_txt = ("\n".join(key_lines) + "\n") if key_lines else ""
        qa_blocks.append(f"Question {q.get('order')} ({qid}) : {q.get('prompt_markdown')}\n{key_txt}{t_txt}")

    return (
        f"Tu établis le BILAN FINAL d'un commentaire de documents en {language} sur « {subject_title} ».\n"
        f"Niveau : {preset.label}\n"
        f"{preset.examiner_instruction}\n\n"
        f"Dossier documentaire :\n{documents_summary[:10000]}\n\n"
        "Copie, corrigés de référence & échanges de l'élève :\n" + "\n\n".join(qa_blocks)[:14000] + "\n\n"
        f"{TRIPLE_VERIFICATION_GRADING_RULE}\n\n"
        "Évalue honnêtement l'élève (si des questions n'ont pas reçu de réponse, pénalise proportionnellement).\n"
        "Réponds STRICTEMENT en JSON valide :\n"
        "{\n"
        '  "score_on_20": 14.5,\n'
        '  "criteria": [\n'
        '    {"label": "Méthode & structure", "pct": 75, "comment": "..."},\n'
        '    {"label": "Mobilisation des documents", "pct": 70, "comment": "..."},\n'
        '    {"label": "Argumentation & concepts du cours", "pct": 72, "comment": "..."}\n'
        "  ],\n"
        '  "overall_feedback_markdown": "Synthèse personnalisée (acquis, axes de progrès)",\n'
        '  "key_takeaways": ["point fort ou notion validée"],\n'
        '  "missed_notions": ["notion ou réflexe méthodologique manqué à transformer en flashcard"],\n'
        '  "full_model_commentary_markdown": "Corrigé modèle complet et rédigé mobilisant chaque document"\n'
        "}"
    )


def build_gap_flashcards_prompt(
    *,
    subject_name: str,
    theme_title: str,
    subject_title: str,
    missed_notions: Sequence[str],
    overall_feedback: str,
    language: str = "fr",
) -> str:
    """Construit le prompt transformant les lacunes du commentaire en flashcards FSRS autonomes."""
    gaps = (
        "\n".join(f"- {m}" for m in missed_notions)
        if missed_notions
        else "- Consolider la méthode d'analyse."
    )
    return (
        f"Tu crées des Flashcards de mémorisation espacée (FSRS) en {language} pour {subject_name} — {theme_title}.\n"
        f"À partir des lacunes constatées lors du commentaire « {subject_title} », génère entre 3 et 6 flashcards.\n"
        "RÈGLE ABSOLUE D'AUTOSUFFISANCE : chaque carte sera revue isolément dans plusieurs semaines sans le dossier "
        "documentaire ; ne fais JAMAIS référence à « ce document » ou « la question 2 ». Nomme explicitement le concept, "
        "l'œuvre, la formule ou la règle de méthode.\n\n"
        f"Lacunes constatées :\n{gaps}\n\nSynthèse : {overall_feedback[:1200]}\n\n"
        "Réponds STRICTEMENT en JSON valide (tableau d'objets) :\n"
        "[\n"
        '  {"front_markdown": "...", "back_markdown": "...", "difficulty_tier": "easy | medium | hard"}\n'
        "]"
    )
