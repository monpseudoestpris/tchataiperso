"""Ingestion multi-sources, OCR hybride (Mistral / Google Vertex) et Backup ZIP anti-perte (T2)."""

from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import re
import zipfile
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import providers
from .courses_router_ai import (
    VERTEX_VISION_MODEL,
    call_course_llm,
    extract_json_object,
)
from .courses_store import (
    compile_course_full_markdown,
    make_block,
    serialize_artifact,
    serialize_document,
    serialize_tutor_thread,
    strip_nul_json,
    strip_nul_text,
)
from .documents import normalize_unlocked_pdf, render_pdf_page
from .google_cloud import ProviderError, check_response, has_llm_access, json_body, post_chat_completion
from .models import Course, CourseArtifact, CourseDocument, CourseDocumentBlob, CourseTutorThread

_logger = logging.getLogger("uvicorn.error")

_TEXT_MIMES = {
    "text/plain",
    "text/markdown",
    "text/csv",
    "application/json",
    "text/html",
}


def _count_pdf_pages(content_bytes: bytes) -> int:
    try:
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(content_bytes))
        return max(1, min(len(reader.pages), 300))
    except Exception:
        return 1


def _extract_pdf_local_text(content_bytes: bytes) -> tuple[str, list[dict[str, Any]]]:
    try:
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(content_bytes))
        pages: list[dict[str, Any]] = []
        parts: list[str] = []
        for idx, page in enumerate(reader.pages):
            txt = strip_nul_text(page.extract_text() or "").strip()
            pages.append({"index": idx, "markdown": txt})
            if txt:
                parts.append(f"### Page {idx + 1}\n\n{txt}")
        return "\n\n".join(parts), pages
    except Exception:
        return "", []


def _extract_docx_text(content_bytes: bytes) -> str:
    try:
        import docx

        doc = docx.Document(io.BytesIO(content_bytes))
        lines = [strip_nul_text(p.text).strip() for p in doc.paragraphs if p.text and strip_nul_text(p.text).strip()]
        for table in doc.tables:
            for row in table.rows:
                cells = [strip_nul_text(c.text).strip() for c in row.cells if c.text and strip_nul_text(c.text).strip()]
                if cells:
                    lines.append(" | ".join(cells))
        return "\n\n".join(lines)
    except Exception:
        return ""


async def _ocr_via_google_vertex(settings: Any, content_bytes: bytes, mime_type: str) -> tuple[str, str]:
    """OCR + déchiffrage manuscrit haute précision + description structurée des schémas via Google Vertex Gemini Vision."""
    encoded = base64.b64encode(content_bytes).decode("ascii")
    data_uri = f"data:{mime_type};base64,{encoded}"
    prompt = (
        "Tu es un expert en paléographie scolaire et déchiffrage d'écriture manuscrite d'élèves et de professeurs (cahiers, copies, tableaux, polycopiés).\n"
        "Effectue une transcription OCR EXHAUSTIVE, MOT À MOT et ULTRA-FIDÈLE de tout le texte manuscrit et imprimé présent sur cette image ou ce document.\n"
        "- Déchiffre attentivement l'écriture cursive ou rapide grâce au contexte grammatical et scientifique de la phrase.\n"
        "- Transcris toutes les formules mathématiques, vecteurs, fractions, indices et exposants en LaTeX propre ($...$ en ligne ou $$...$$ en bloc).\n"
        "- Inclus les annotations dans les marges, les flèches, les encadrés, les ratures significatives et les soulignements (en **gras**).\n"
        "- S'il y a des figures géométriques, graphiques, schémas ou tableaux, décris-les avec toutes leurs étiquettes et valeurs.\n"
        "Structure ta réponse en Markdown clair (`## Transcription intégrale` puis si pertinent `## Schémas & Annotations visuelles`). N'invente rien."
    )
    async with httpx.AsyncClient(timeout=httpx.Timeout(180.0, connect=10.0), follow_redirects=False) as client:
        resp = await post_chat_completion(
            settings,
            {
                "model": VERTEX_VISION_MODEL,
                "stream": False,
                "temperature": 0.1,
                "max_tokens": 8000,
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": prompt},
                            {"type": "image_url", "image_url": {"url": data_uri}},
                        ],
                    }
                ],
            },
            client=client,
            provider_label="Google Vertex OCR",
        )
    check_response(resp, "Google Vertex OCR")
    body = json_body(resp, "Google Vertex OCR")
    text = strip_nul_text(((body.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
    return text, f"google_vertex:{VERTEX_VISION_MODEL}"


def _format_mistral_page_markdown(page: Any) -> str:
    """Assemble le Markdown Mistral OCR 4.1 d'une page + toutes les transcriptions de figures/annotations manuscrites."""
    parts: list[str] = []
    md = strip_nul_text(getattr(page, "markdown", "") or "").strip()
    if md:
        parts.append(md)
    for fig in getattr(page, "images", None) or []:
        ann = getattr(fig, "annotation", None)
        if ann is None:
            continue
        vis_txt = strip_nul_text(getattr(ann, "visible_text", "") or "").strip()
        desc = strip_nul_text(getattr(ann, "description", "") or "").strip()
        fig_lines: list[str] = []
        if vis_txt:
            fig_lines.append(f"**Texte figure / manuscrit ({fig.id}) :**\n{vis_txt}")
        if desc:
            fig_lines.append(f"*Schéma / figure ({fig.id}) :* {desc}")
        if fig_lines:
            parts.append("\n".join(fig_lines))
    return "\n\n".join(parts).strip()


def _usable_alnum_count(markdown_text: str) -> int:
    """Compte le nombre de caractères alphanumériques réels (hors balises d'image Markdown `![...](...)`)."""
    without_imgs = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", markdown_text or "")
    return sum(1 for ch in without_imgs if ch.isalnum())


def _sanitize_extraction_result(res: dict[str, Any]) -> dict[str, Any]:
    return {
        "ocr_engine": strip_nul_text(res.get("ocr_engine") or "stored_only")[:60],
        "ocr_text": strip_nul_text(res.get("ocr_text") or ""),
        "ocr_pages": strip_nul_json(list(res.get("ocr_pages") or [])),
        "description_markdown": strip_nul_text(res.get("description_markdown") or ""),
    }


async def extract_uploaded_document(
    settings: Any,
    *,
    filename: str,
    mime_type: str,
    content_bytes: bytes,
    ocr_mode: str = "auto",
) -> dict[str, Any]:
    """Extrait le texte OCR / description d'un document uploadé en privilégiant Mistral OCR 4.1 + renfort Vision Manuscrit."""
    clean_fname = strip_nul_text(filename) or "document"
    mime = (strip_nul_text(mime_type) or "application/octet-stream").lower().split(";")[0].strip()
    lower_name = clean_fname.lower()
    mode = (strip_nul_text(ocr_mode) or "auto").lower().strip()

    refresh_fn = getattr(settings, "refresh_from_env_file", None)
    if callable(refresh_fn):
        refresh_fn()
    has_mistral = bool(
        not getattr(settings, "demo_mode", False)
        and getattr(settings, "mistral_api_key", None)
        and settings.mistral_api_key.get_secret_value().strip()
    )
    from .vertex_ocr import extract_ocr_via_vertex, has_vertex_ocr_access

    has_google_cloud_ocr = has_vertex_ocr_access(settings)
    has_vertex = bool((has_google_cloud_ocr or has_llm_access(settings)) and not getattr(settings, "demo_mode", False))

    # Détection par signature binaire (Magic Bytes) au cas où le navigateur envoie application/octet-stream ou text/plain
    is_magic_pdf = content_bytes[:5] == b"%PDF-" or content_bytes.find(b"%PDF-", 0, 1024) >= 0
    is_magic_png = content_bytes[:8] == b"\x89PNG\r\n\x1a\n"
    is_magic_jpeg = content_bytes[:3] == b"\xff\xd8\xff"
    is_magic_webp = len(content_bytes) >= 12 and content_bytes[:4] == b"RIFF" and content_bytes[8:12] == b"WEBP"
    is_magic_gif = content_bytes[:6] in {b"GIF87a", b"GIF89a"}

    # 1. Fichiers texte / Markdown / CSV (uniquement si ce n'est pas un PDF/Image binaire déguisé)
    if (
        not (is_magic_pdf or is_magic_png or is_magic_jpeg or is_magic_webp or is_magic_gif)
        and (mime in _TEXT_MIMES or lower_name.endswith((".txt", ".md", ".csv", ".json")))
    ):
        decoded = strip_nul_text(content_bytes.decode("utf-8", errors="replace")).strip()
        return _sanitize_extraction_result({
            "ocr_engine": "local_text",
            "ocr_text": decoded,
            "ocr_pages": [{"index": 0, "markdown": decoded}],
            "description_markdown": "",
        })

    # 2. DOCX
    if mime == "application/vnd.openxmlformats-officedocument.wordprocessingml.document" or lower_name.endswith(".docx"):
        txt = _extract_docx_text(content_bytes)
        return _sanitize_extraction_result({
            "ocr_engine": "local_docx",
            "ocr_text": txt,
            "ocr_pages": [{"index": 0, "markdown": txt}],
            "description_markdown": "",
        })

    # 3. Images (photos de cahiers manuscrits, tableaux, schémas) -> Priorité Mistral OCR 4.1 + Fusion Vision Manuscrit
    is_image = (
        mime.startswith("image/")
        or lower_name.endswith((".png", ".jpg", ".jpeg", ".webp", ".gif"))
        or is_magic_png
        or is_magic_jpeg
        or is_magic_webp
        or is_magic_gif
    )
    if is_image and not is_magic_pdf:
        if not mime.startswith("image/"):
            if is_magic_png:
                mime = "image/png"
            elif is_magic_jpeg:
                mime = "image/jpeg"
            elif is_magic_webp:
                mime = "image/webp"
            elif is_magic_gif:
                mime = "image/gif"
            else:
                ext = lower_name.rsplit(".", 1)[-1] if "." in lower_name else "png"
                mime = "image/jpeg" if ext in {"jpg", "jpeg"} else f"image/{ext}"

        mistral_text = ""
        mistral_pages: list[dict[str, Any]] = []
        mistral_doc_summary = ""
        mistral_engine = ""

        # A) En mode auto, si Google Cloud Vertex AI est actif, on passe directement par Vertex Vision (zéro appel Mistral OCR)
        if (mode == "mistral" and has_mistral) or (mode == "auto" and has_mistral and not has_google_cloud_ocr):
            try:
                ext = await providers.extract_ocr(settings, content_bytes, mime, page_count=1)
                mistral_pages = [{"index": p.index, "markdown": _format_mistral_page_markdown(p)} for p in ext.pages]
                mistral_text = "\n\n".join(p["markdown"] for p in mistral_pages if p["markdown"]).strip()
                if getattr(ext, "annotations", None):
                    summaries = [
                        strip_nul_text(getattr(a, "summary", "") or "").strip()
                        for a in ext.annotations
                        if getattr(a, "summary", "")
                    ]
                    mistral_doc_summary = "\n\n".join(s for s in summaries if s)
                mistral_engine = f"mistral:{ext.model}"
            except (ProviderError, httpx.HTTPError) as exc:
                _logger.warning("Mistral OCR image échoué, bascule Vertex Vision : %s", exc)

        # B) Passe Google Vertex Vision : en mode Auto sur toute image (photo de cahier manuscrit, tableau, schéma) ou si demandé explicitement
        need_vertex_boost = (
            mode in {"auto", "google_vertex"}
            or (mode == "mistral" and not mistral_text and has_vertex)
        )
        vertex_text = ""
        vertex_engine = ""
        if need_vertex_boost and has_vertex:
            try:
                vertex_text, vertex_engine = await _ocr_via_google_vertex(settings, content_bytes, mime)
            except (ProviderError, httpx.HTTPError) as exc:
                _logger.warning("OCR Google Vertex image indisponible : %s", exc)

        if mistral_text and vertex_text:
            combined = f"{mistral_text}\n\n---\n\n### Déchiffrage manuscrit & visuel complémentaire\n\n{vertex_text}"
            return _sanitize_extraction_result({
                "ocr_engine": f"{mistral_engine}+vertex",
                "ocr_text": combined,
                "ocr_pages": [{"index": 0, "markdown": combined}],
                "description_markdown": mistral_doc_summary or vertex_text[:800],
            })
        if mistral_text:
            return _sanitize_extraction_result({
                "ocr_engine": mistral_engine,
                "ocr_text": mistral_text,
                "ocr_pages": mistral_pages,
                "description_markdown": mistral_doc_summary,
            })
        if vertex_text:
            return _sanitize_extraction_result({
                "ocr_engine": vertex_engine,
                "ocr_text": vertex_text,
                "ocr_pages": [{"index": 0, "markdown": vertex_text}],
                "description_markdown": vertex_text[:800],
            })

        return _sanitize_extraction_result({
            "ocr_engine": "stored_only",
            "ocr_text": "",
            "ocr_pages": [],
            "description_markdown": f"Image stockée en base ({clean_fname}). Lancez l'OCR lorsqu'un moteur Mistral ou Google Vertex est configuré.",
        })

    # 4. PDF -> Normalisation/déverrouillage + Mistral OCR 4.1 prioritaire + renfort manuscrit page par page si page scan/manuscrite
    is_pdf = mime == "application/pdf" or lower_name.endswith(".pdf") or is_magic_pdf
    if is_pdf:
        norm_bytes = content_bytes
        page_count = _count_pdf_pages(content_bytes)
        try:
            norm_bytes, page_count, _ = await asyncio.to_thread(normalize_unlocked_pdf, content_bytes, 300)
        except Exception:
            pass

        if mode in {"auto", "google_vertex"} and has_google_cloud_ocr:
            try:
                vtx_ext = await extract_ocr_via_vertex(settings, norm_bytes, "application/pdf", page_count=page_count)
                vtx_pages = [{"index": p.index, "markdown": strip_nul_text(p.markdown).strip()} for p in vtx_ext.pages]
                vtx_joined = "\n\n".join(
                    f"### Page {p['index'] + 1}\n\n{p['markdown']}" for p in vtx_pages if p["markdown"]
                ).strip()
                if vtx_joined:
                    return _sanitize_extraction_result({
                        "ocr_engine": f"google_vertex:{vtx_ext.model}",
                        "ocr_text": vtx_joined,
                        "ocr_pages": vtx_pages,
                        "description_markdown": vtx_joined[:800],
                    })
            except (ProviderError, httpx.HTTPError, HTTPException) as exc:
                _logger.warning("Vertex OCR PDF échoué sur Studio Cours, repli Mistral/local : %s", exc)

        if mode in {"auto", "mistral"} and has_mistral:
            try:
                ext = await providers.extract_ocr(settings, norm_bytes, "application/pdf", page_count=page_count)
                pages: list[dict[str, Any]] = []
                used_vertex_on_page = False
                for p in ext.pages:
                    page_md = _format_mistral_page_markdown(p)
                    # Si une page PDF est un scan manuscrit très peu déchiffré, on la rend en image PNG HD et on complète avec Vertex Vision
                    if _usable_alnum_count(page_md) < 40 and has_vertex and p.index < 12:
                        try:
                            png_bytes = await asyncio.to_thread(render_pdf_page, norm_bytes, p.index)
                            v_txt, _ = await _ocr_via_google_vertex(settings, png_bytes, "image/png")
                            if v_txt:
                                page_md = f"{page_md}\n\n{v_txt}".strip() if page_md else v_txt
                                used_vertex_on_page = True
                        except Exception as page_exc:
                            _logger.debug("Renfort Vision sur page PDF %s ignoré : %s", p.index, page_exc)
                    pages.append({"index": p.index, "markdown": page_md})

                joined = "\n\n".join(
                    f"### Page {p['index'] + 1}\n\n{p['markdown']}" for p in pages if p["markdown"]
                ).strip()
                doc_summary = ""
                if getattr(ext, "annotations", None):
                    summaries = [
                        strip_nul_text(getattr(a, "summary", "") or "").strip()
                        for a in ext.annotations
                        if getattr(a, "summary", "")
                    ]
                    doc_summary = "\n\n".join(s for s in summaries if s)
                if joined or doc_summary:
                    engine_label = f"mistral:{ext.model}+vertex" if used_vertex_on_page else f"mistral:{ext.model}"
                    return _sanitize_extraction_result({
                        "ocr_engine": engine_label,
                        "ocr_text": joined or doc_summary,
                        "ocr_pages": pages,
                        "description_markdown": doc_summary,
                    })
            except (ProviderError, httpx.HTTPError) as exc:
                _logger.warning("Mistral OCR PDF échoué, repli Vertex/local : %s", exc)

        if has_vertex and mode in {"auto", "google_vertex", "mistral"}:
            try:
                # Si PDF court (<= 6 pages), on peut aussi rendre chaque page en image HD pour le manuscrit si l'envoi PDF direct échoue
                text, engine_used = await _ocr_via_google_vertex(settings, norm_bytes, "application/pdf")
                if text:
                    return _sanitize_extraction_result({
                        "ocr_engine": engine_used,
                        "ocr_text": text,
                        "ocr_pages": [{"index": 0, "markdown": text}],
                        "description_markdown": "",
                    })
            except (ProviderError, httpx.HTTPError) as exc:
                _logger.warning("Google Vertex PDF direct échoué, tentative rendu image par page : %s", exc)
                try:
                    rendered_pages: list[dict[str, Any]] = []
                    for idx in range(min(page_count, 8)):
                        png_bytes = await asyncio.to_thread(render_pdf_page, norm_bytes, idx)
                        v_txt, engine_used = await _ocr_via_google_vertex(settings, png_bytes, "image/png")
                        if v_txt:
                            rendered_pages.append({"index": idx, "markdown": v_txt})
                    if rendered_pages:
                        joined = "\n\n".join(
                            f"### Page {p['index'] + 1}\n\n{p['markdown']}" for p in rendered_pages
                        )
                        return _sanitize_extraction_result({
                            "ocr_engine": f"google_vertex:{VERTEX_VISION_MODEL}",
                            "ocr_text": joined,
                            "ocr_pages": rendered_pages,
                            "description_markdown": "",
                        })
                except Exception as render_exc:
                    _logger.warning("Rendu PDF image par page échoué : %s", render_exc)

        local_text, local_pages = _extract_pdf_local_text(norm_bytes)
        return _sanitize_extraction_result({
            "ocr_engine": "local_pypdf" if local_text else "stored_only",
            "ocr_text": local_text,
            "ocr_pages": local_pages,
            "description_markdown": "",
        })

    return _sanitize_extraction_result({
        "ocr_engine": "stored_only",
        "ocr_text": "",
        "ocr_pages": [],
        "description_markdown": f"Fichier archivé en base ({clean_fname}).",
    })


def _split_markdown_into_blocks(markdown_text: str, fallback_title: str) -> list[dict[str, Any]]:
    """Découpe un cours Markdown par titres `## ` en blocs modulaires déplaçables."""
    text = (markdown_text or "").strip()
    if not text:
        return [make_block("section", title=fallback_title or "Cours", content_markdown="")]

    sections = re.split(r"(?m)^##\s+", text)
    blocks: list[dict[str, Any]] = []
    for idx, chunk in enumerate(sections):
        part = chunk.strip()
        if not part:
            continue
        if idx == 0:
            lines = part.splitlines()
            first = lines[0].lstrip("# ").strip()
            body = "\n".join(lines[1:]).strip() if lines[0].startswith("#") else part
            if body or first:
                blocks.append(make_block("section", title=first[:140] or fallback_title, content_markdown=body or first))
        else:
            lines = part.splitlines()
            heading = lines[0].strip()[:140]
            body = "\n".join(lines[1:]).strip()
            blocks.append(make_block("section", title=heading, content_markdown=body))
    return blocks or [make_block("section", title=fallback_title or "Cours", content_markdown=text)]


async def generate_structured_course(
    settings: Any,
    *,
    title: str,
    source_text: str,
    source_kind: str = "upload",
    fidelity: str = "faithful",
    theme_hint: str = "",
    class_level: str = "",
    override_model: str = "",
) -> dict[str, Any]:
    """Génère un cours complet découpé en blocs modulaires, proche du document source ou complet sur un sujet."""
    fid = (fidelity or "faithful").lower().strip()
    title = strip_nul_text(title)
    source_text = strip_nul_text(source_text)
    is_topic_only = source_kind == "topic" or len((source_text or "").strip()) < 60
    target_level = (strip_nul_text(class_level) or "Seconde").strip()

    tone_rules = (
        f"TON & STYLE : Adresse-toi directement à un élève de niveau **{target_level}** en le tutoyant naturellement. "
        "Sois ultra-clair, vivant, motivant et structuré : paragraphes courts et aérés, exemples parlants de la vraie vie d'un ado, "
        "formules mathématiques en LaTeX propre ($...$ / $$...$$), et ajoute dans chaque section importante un encadré citation "
        "`> **Astuce de contrôle :** ...` ou `> **Piège classique du prof :** ...`."
    )

    if is_topic_only:
        instruction = (
            "L'utilisateur fournit un sujet/concept à apprendre. Rédige un COURS COMPLET, structuré, pédagogique et rigoureux en français : "
            "accroche claire pour comprendre à quoi ça sert, plan progressif en sections `##`, définitions précises, formules LaTeX si pertinent, "
            f"exemples concrets, pièges à éviter et synthèse express à retenir.\n{tone_rules}"
        )
    elif fid == "faithful":
        instruction = (
            "Rédige un cours complet, clair et TRÈS FIDÈLE au document fourni. "
            "Conserve 100 % des notions, définitions, dates, formules, exemples et structure du document source. "
            "Mets au propre, explique simplement les passages compliqués sans inventer de hors-programme. "
            f"Structure le cours avec des titres `## ` nets.\n{tone_rules}"
        )
    else:
        instruction = (
            "À partir du document source, rédige un cours complet et ENRICHI : reprends intégralement toutes les notions du document, "
            "puis approfondis avec des explications intuitives, des exemples supplémentaires et un récapitulatif de contrôle. "
            f"Structure le cours avec des titres `## ` nets.\n{tone_rules}"
        )

    level_line = f"Classe / Niveau visé : {target_level}\n"
    user_prompt = (
        f"Sujet / Titre : {title}\n"
        f"{level_line}"
        f"Contenu source :\n{(source_text or title)[:45000]}"
    )

    llm_res = await call_course_llm(
        settings,
        system_prompt=instruction,
        user_prompt=user_prompt,
        title=title,
        excerpt=(source_text or title)[:1500],
        theme_hint=theme_hint,
        activity="course",
        override_model=override_model,
        temperature=0.25 if fid == "faithful" else 0.4,
        max_tokens=7000,
    )

    content = strip_nul_text(llm_res["content"])
    if not content:
        # Repli hors-ligne propre (préserve 100% du texte source sans perte)
        content = source_text.strip() if source_text.strip() else f"## {title}\n\nCours initialisé sur le sujet **{title}**."

    final_title = strip_nul_text(llm_res.get("title") or title or "Cours de révision")
    blocks = _split_markdown_into_blocks(content, fallback_title=final_title)
    return {
        "title": final_title,
        "blocks": strip_nul_json(blocks),
        "theme": strip_nul_text(llm_res["theme"]),
        "subthemes": strip_nul_json(llm_res["subthemes"]),
        "model_used": strip_nul_text(llm_res["model_used"]),
        "routing_reason": strip_nul_text(llm_res["routing_reason"]),
        "markdown": content,
    }


def _safe_zip_segment(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._\- ]+", "_", (name or "item").strip())
    return cleaned[:80] or "item"


def build_courses_backup_zip(db: Session, user_id: str, include_deleted: bool = True) -> bytes:
    """Construit une archive ZIP complète anti-perte de tous les cours et binaires originaux de l'utilisateur."""
    stmt = select(Course).where(Course.user_id == user_id).order_by(Course.created_at.asc())
    if not include_deleted:
        stmt = stmt.where(Course.is_deleted.is_(False))
    courses = db.scalars(stmt).all()

    buf = io.BytesIO()
    manifest: list[dict[str, Any]] = []

    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for idx, course in enumerate(courses, start=1):
            folder = f"{idx:03d}_{_safe_zip_segment(course.title)}_{course.id[:8]}"
            docs = db.scalars(
                select(CourseDocument)
                .where(CourseDocument.course_id == course.id, CourseDocument.user_id == user_id)
                .order_by(CourseDocument.position.asc())
            ).all()
            artifacts = db.scalars(
                select(CourseArtifact).where(CourseArtifact.course_id == course.id, CourseArtifact.user_id == user_id)
            ).all()
            threads = db.scalars(
                select(CourseTutorThread).where(CourseTutorThread.course_id == course.id, CourseTutorThread.user_id == user_id)
            ).all()

            course_meta = {
                "id": course.id,
                "title": course.title,
                "theme": course.theme,
                "subthemes": course.subthemes_json,
                "class_level": course.class_level,
                "description": course.description,
                "blocks": course.blocks_json,
                "is_deleted": course.is_deleted,
                "created_at": course.created_at.isoformat() if course.created_at else None,
                "updated_at": course.updated_at.isoformat() if course.updated_at else None,
                "documents": [serialize_document(d) for d in docs],
                "artifacts": [serialize_artifact(a) for a in artifacts],
                "tutor_threads": [serialize_tutor_thread(t) for t in threads],
            }
            manifest.append({"id": course.id, "title": course.title, "theme": course.theme, "folder": folder, "docs_count": len(docs)})
            zf.writestr(f"{folder}/course.json", json.dumps(course_meta, ensure_ascii=False, indent=2))
            zf.writestr(f"{folder}/course.md", compile_course_full_markdown(course, docs))

            for d_idx, doc in enumerate(docs, start=1):
                if doc.blob_sha256:
                    blob = db.get(CourseDocumentBlob, doc.blob_sha256)
                    if blob is not None:
                        safe_doc = _safe_zip_segment(doc.filename)
                        zf.writestr(f"{folder}/documents/{d_idx:02d}_{safe_doc}", blob.content_bytes)
                if doc.ocr_text:
                    zf.writestr(f"{folder}/documents/{d_idx:02d}_{_safe_zip_segment(doc.filename)}.ocr.md", doc.ocr_text)

        zf.writestr("manifest.json", json.dumps({"courses_count": len(courses), "courses": manifest}, ensure_ascii=False, indent=2))

    return buf.getvalue()
