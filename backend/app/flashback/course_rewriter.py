"""Réécriture pédagogique fidèle d'un cours multi-documents (« un cours génial, sans rien perdre »).

Principe (skill `pedagogie`) : on garde TOUT le contenu utile, on retire le bruit (en-têtes
administratifs, marqueurs de page, balises HTML brutes, artefacts OCR), et on réécrit chaque extrait
comme un excellent professeur : chapitres clairs, définitions et règles encadrées, exemples complets
dans leur encadré, pièges, « À retenir », mini-exercice de rappel actif avec corrigé.

Pour ne rien perdre, chaque ressource est découpée en extraits courts réécrits séparément (en
parallèle) ; un extrait dont la réécriture échoue est conservé tel quel (nettoyé). Un dernier appel
compose le titre, les objectifs observables (Bloom) et la synthèse finale.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, Protocol

from app.flashback.ai.contracts import AiProviderError, AiTaskKind, GenerationRequest, GenerationResult, ModelRouteDecision, SubjectDomainHint
from app.flashback.ai.json_utils import extract_section_json_fields, looks_like_json_markdown_envelope
from app.flashback.ai.router import ModelRouter
from app.flashback.config import AppSettings
from app.flashback.coverage_text import split_text_chunks
from app.flashback.models import CourseMode
from app.flashback.source_noise import PAGE_MARKER_LINE_RE, is_admin_noise_line

logger = logging.getLogger("flash2.course_rewriter")

REWRITE_CHUNK_CHARS = 9_000
MAX_PARALLEL_REWRITES = 4

_RAW_INLINE_TAG_RE = re.compile(r"</?(?:u|b|i|em|strong|span|font|sup|sub|mark)\b[^>]*>", re.IGNORECASE)
_RAW_BR_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
_INLINE_CODE_RE = re.compile(r"(`[^`]+`)")
_H1_RE = re.compile(r"(?m)^#\s+(.+?)\s*$")
_FENCE_RE = re.compile(r"^```(?:markdown|md)?\s*|\s*```$", re.IGNORECASE)


class _TextGenerator(Protocol):
    def generate_text(self, req: GenerationRequest, route: ModelRouteDecision) -> GenerationResult: ...


@dataclass(frozen=True)
class RewriteChunk:
    resource_index: int
    resource_title: str
    chunk_index: int
    chunk_total: int
    text: str
    importance: str = "standard"


_IMPORTANCE_DIRECTIVES: dict[str, str] = {
    "primary": (
        "PRIORITÉ PRINCIPALE (document pilier) : ce document est au cœur du cours. "
        "Conserve son fil directeur et développe chaque notion, définition, formule et exemple en profondeur."
    ),
    "standard": (
        "Priorité standard : intègre intégralement les notions clés dans la continuité logique du cours."
    ),
    "secondary": (
        "Priorité complémentaire (document annexe) : synthétise les apports, nuances et exemples utiles "
        "sans diluer les notions principales du cours."
    ),
}


def clean_source_markdown(markdown: str) -> str:
    """Retire le bruit sans toucher au contenu : en-têtes administratifs, marqueurs de page, balises brutes."""
    raw_text = markdown or ""
    if looks_like_json_markdown_envelope(raw_text):
        extracted_md, _, _ = extract_section_json_fields(raw_text)
        if extracted_md:
            raw_text = extracted_md

    out: list[str] = []
    in_fence = False
    for raw in raw_text.splitlines():
        if raw.lstrip().startswith("```"):
            in_fence = not in_fence
            out.append(raw)
            continue
        if in_fence:
            out.append(raw)
            continue
        parts = _INLINE_CODE_RE.split(raw)
        for idx in range(0, len(parts), 2):
            seg = _RAW_BR_RE.sub("\n", parts[idx])
            parts[idx] = _RAW_INLINE_TAG_RE.sub("", seg)
        line = "".join(parts)
        for piece in line.split("\n"):
            stripped = piece.strip()
            if PAGE_MARKER_LINE_RE.match(stripped) or is_admin_noise_line(stripped):
                continue
            out.append(piece)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()


def plan_rewrite_chunks(
    resources: Sequence[tuple[str, str] | tuple[str, str, str]],
) -> list[RewriteChunk]:
    """Découpe chaque ressource (titre, markdown[, importance]) en extraits ≤ REWRITE_CHUNK_CHARS, sans perte."""
    chunks: list[RewriteChunk] = []
    for r_idx, res_item in enumerate(resources, start=1):
        if len(res_item) >= 3:
            title, markdown, raw_imp = res_item[0], res_item[1], res_item[2]
        else:
            title, markdown, raw_imp = res_item[0], res_item[1], "standard"
        imp = raw_imp if raw_imp in _IMPORTANCE_DIRECTIVES else "standard"
        parts = split_text_chunks(clean_source_markdown(markdown), REWRITE_CHUNK_CHARS)
        for c_idx, part in enumerate(parts, start=1):
            chunks.append(
                RewriteChunk(
                    resource_index=r_idx,
                    resource_title=title,
                    chunk_index=c_idx,
                    chunk_total=len(parts),
                    text=part,
                    importance=imp,
                )
            )
    return chunks


def _rewrite_system_prompt(language_note: str) -> str:
    return (
        "Tu es un professeur agrégé exceptionnel et un concepteur pédagogique expert (Bloom, Sweller, Mayer, "
        "Roediger). Tu réécris UN EXTRAIT de cours pour en faire une partie de manuel remarquable, "
        "en restant TRÈS PROCHE du contenu original.\n"
        f"{language_note}\n\n"
        "FIDÉLITÉ (prioritaire) :\n"
        "- Conserve 100 % des notions, définitions, règles, formules, dates, exemples, citations, tableaux et exercices "
        "de l'extrait. Ne résume pas, ne supprime rien d'utile.\n"
        "- Garde les exemples et citations d'origine (mot pour mot pour les citations littéraires).\n"
        "- N'invente aucun fait absent de l'extrait. Tu peux seulement ajouter des transitions, reformuler pour la "
        "clarté, et signaler une erreur fréquente évidente.\n\n"
        "NETTOYAGE :\n"
        "- Supprime en-têtes administratifs (université, faculté, niveau, module, enseignant, année), numéros et "
        "marqueurs de page, artefacts OCR, balises HTML brutes (<u>, <br>…), doublons.\n"
        "- Recolle les phrases coupées par un saut de page.\n\n"
        "STRUCTURE & STYLE (professeur top niveau) :\n"
        "- Commence par `## Titre précis du chapitre` (jamais « Page 3 », jamais un nom de fichier). Sous-parties en `###`.\n"
        "- Paragraphes courts, une idée par paragraphe, progression du concret vers l'abstrait, vocabulaire défini "
        "au moment où il apparaît.\n"
        "- Comparaisons et transformations (ex. temps verbaux, avant/après) en **tableau Markdown**.\n"
        "- Méthodes et procédures : exemple résolu étape par étape.\n\n"
        "ENCADRÉS (syntaxe exacte, l'encadré contient TOUT son contenu) :\n"
        "- `> **Définition :** …`\n"
        "- `> **Règle :** …` (ou `> **Propriété :** …`)\n"
        "- `> **Exemple :** …` — l'exemple complet est DANS l'encadré ; jamais une ligne « exemple : » seule suivie "
        "de l'exemple à l'extérieur. Plusieurs exemples : plusieurs lignes `>` dans le même encadré.\n"
        "- `> **Attention :** …` pour l'erreur fréquente ou le piège.\n"
        "- `> **À retenir :** …` en fin de chapitre (1 à 3 phrases).\n\n"
        "RAPPEL ACTIF : si l'extrait est substantiel, termine par un mini-exercice autonome avec corrigé expliqué :\n"
        ":::exercise\n**Question :** …\n:::solution\n**Corrigé :** … (pourquoi c'est juste, piège à éviter)\n:::\n\n"
        "Mathématiques en LaTeX (`$...$`, `$$...$$`). Réponds UNIQUEMENT par le Markdown de la partie "
        "(pas de titre `#`, pas de balises ```, pas de méta-commentaire)."
    )


def _strip_output(raw: str) -> tuple[str, str | None]:
    """Retire les fences et les titres H1 (renvoyés à part comme candidat titre du cours)."""
    text = _FENCE_RE.sub("", (raw or "").strip()).strip()
    h1 = _H1_RE.search(text)
    title = h1.group(1).strip() if h1 else None
    return _H1_RE.sub("", text).strip(), title


@dataclass(frozen=True)
class RewrittenCourse:
    markdown: str
    title_candidate: str | None
    rewritten_chunks: int
    total_chunks: int


def rewrite_course_resources(
    *,
    course_title: str,
    resources: Sequence[tuple[str, str] | tuple[str, str, str]],
    language_note: str,
    course_mode: CourseMode,
    settings: AppSettings,
    adapter: _TextGenerator,
    on_progress: Callable[[int, str], None] | None = None,
) -> RewrittenCourse:
    chunks = plan_rewrite_chunks(resources)
    router = ModelRouter(settings)
    route = router.route(
        task=AiTaskKind.COURSE_SECTION_WRITING,
        domain=SubjectDomainHint.GENERAL,
        course_mode=course_mode,
        context_tokens=REWRITE_CHUNK_CHARS // 4,
    )
    system_prompt = _rewrite_system_prompt(language_note)
    done = {"n": 0}

    def _one(chunk: RewriteChunk) -> tuple[str, str | None, bool]:
        position = (
            f"Ressource {chunk.resource_index}/{len(resources)} : « {chunk.resource_title} »"
            + (f" — extrait {chunk.chunk_index}/{chunk.chunk_total}" if chunk.chunk_total > 1 else "")
        )
        importance_line = _IMPORTANCE_DIRECTIVES.get(
            chunk.importance, _IMPORTANCE_DIRECTIVES["standard"]
        )
        prompt = (
            f"Cours : {course_title}\n{position}\n{importance_line}\n"
            + (
                "Cet extrait poursuit le précédent : ne répète pas l'introduction du chapitre.\n"
                if chunk.chunk_index > 1
                else ""
            )
            + f"\n--- EXTRAIT ---\n{chunk.text}\n--- FIN ---"
        )
        try:
            res = adapter.generate_text(GenerationRequest(system_instruction=system_prompt, prompt=prompt), route)
            raw_text = (res.text or "").strip()
            body, title = _strip_output(raw_text)
            ok = (
                not raw_text.startswith("[DEMO:")
                and len(body) >= min(200, len(chunk.text) // 3)
            )
        except AiProviderError as exc:
            logger.warning("Réécriture d'un extrait impossible (%s) : extrait conservé tel quel.", exc)
            body, title, ok = "", None, False
        if not ok:
            # Zéro perte : l'extrait d'origine (nettoyé) prend la place d'une réécriture absente ou tronquée.
            body = chunk.text if chunk.chunk_index > 1 else f"## {chunk.resource_title}\n\n{chunk.text}"
        elif chunk.chunk_index == 1 and not body.lstrip().startswith("## "):
            body = f"## {chunk.resource_title}\n\n{body}"
        done["n"] += 1
        if on_progress:
            on_progress(32 + int(46 * done["n"] / max(1, len(chunks))), f"Réécriture pédagogique {done['n']}/{len(chunks)}…")
        return body, title, ok

    with ThreadPoolExecutor(max_workers=min(MAX_PARALLEL_REWRITES, max(1, len(chunks)))) as pool:
        results = list(pool.map(_one, chunks))

    title_candidate = next((t for _b, t, _ok in results if t), None)
    return RewrittenCourse(
        markdown="\n\n".join(b for b, _t, _ok in results if b.strip()),
        title_candidate=title_candidate,
        rewritten_chunks=sum(1 for *_x, ok in results if ok),
        total_chunks=len(chunks),
    )


def compose_course_frame(
    *,
    course_title: str,
    chapters_markdown: str,
    language_note: str,
    settings: AppSettings,
    adapter: _TextGenerator,
) -> dict[str, Any]:
    """Titre court, sous-titre, objectifs observables (Bloom), synthèse et auto-évaluation finale."""
    headings = re.findall(r"(?m)^#{2,3}\s+(.+?)\s*$", chapters_markdown)[:60]
    takeaways = re.findall(r"(?m)^>\s*\*\*À retenir\s*:\*\*\s*(.+)$", chapters_markdown)[:20]
    prompt = (
        f"Cours : {course_title}\n{language_note}\n"
        "Plan du cours réécrit :\n" + "\n".join(f"- {h}" for h in headings)
        + ("\n\nPoints « À retenir » des chapitres :\n" + "\n".join(f"- {t}" for t in takeaways) if takeaways else "")
        + "\n\nProduis le cadrage du cours en JSON strict :\n"
        '{"title": "3 à 7 mots, sans nom de fichier", "subtitle": "1 phrase", '
        '"objectives": ["3 à 5 objectifs commençant par un verbe observable : identifier, expliquer, appliquer, comparer, transformer…"], '
        '"synthesis": ["4 à 8 points clés couvrant TOUT le cours"], '
        '"self_check": [{"question": "question autonome", "answer": "réponse expliquée"}]}\n'
        "Règles : uniquement le contenu du plan ci-dessus ; 3 à 5 questions d'auto-évaluation variées couvrant "
        "plusieurs chapitres."
    )
    route = ModelRouter(settings).route(
        task=AiTaskKind.COURSE_OUTLINE, domain=SubjectDomainHint.GENERAL, context_tokens=len(prompt) // 4
    )
    try:
        res = adapter.generate_text(GenerationRequest(prompt=prompt, response_mime_type="application/json"), route)
        match = re.search(r"\{[\s\S]*\}", res.text or "")
        data = json.loads(match.group(0)) if match else {}
    except (AiProviderError, json.JSONDecodeError) as exc:
        logger.warning("Cadrage du cours indisponible (%s) : titre et synthèse par défaut.", exc)
        data = {}
    return data if isinstance(data, dict) else {}


def synthesize_course_markdown(
    *,
    course_title: str,
    resources: Sequence[tuple[str, str] | tuple[str, str, str]],
    language_note: str,
    course_mode: CourseMode,
    settings: AppSettings,
    adapter: _TextGenerator,
    on_progress: Callable[[int, str], None] | None = None,
) -> str:
    """Pipeline complet (réécriture fidèle par extraits + cadrage) ; chaîne vide si rien n'a pu être réécrit."""
    rewritten = rewrite_course_resources(
        course_title=course_title,
        resources=resources,
        language_note=language_note,
        course_mode=course_mode,
        settings=settings,
        adapter=adapter,
        on_progress=on_progress,
    )
    if rewritten.rewritten_chunks == 0:
        return ""
    if on_progress:
        on_progress(79, "Titre, objectifs et synthèse finale…")
    frame = compose_course_frame(
        course_title=course_title,
        chapters_markdown=rewritten.markdown,
        language_note=language_note,
        settings=settings,
        adapter=adapter,
    )
    return assemble_course_markdown(
        frame=frame,
        chapters_markdown=rewritten.markdown,
        fallback_title=rewritten.title_candidate or course_title,
    )


def assemble_course_markdown(*, frame: dict[str, Any], chapters_markdown: str, fallback_title: str) -> str:
    title = str(frame.get("title") or fallback_title).strip() or fallback_title
    subtitle = str(frame.get("subtitle") or "").strip()
    objectives = [str(o).strip() for o in frame.get("objectives") or [] if str(o).strip()][:5]
    synthesis = [str(s).strip() for s in frame.get("synthesis") or [] if str(s).strip()][:8]
    checks = [
        c for c in frame.get("self_check") or []
        if isinstance(c, dict) and str(c.get("question") or "").strip() and str(c.get("answer") or "").strip()
    ][:5]

    head = [f"# {title}"]
    if subtitle:
        head.append(subtitle)
    head.extend(f"- {o}" for o in objectives)
    parts = ["\n".join(head), chapters_markdown.strip()]
    if synthesis or checks:
        tail = ["## Synthèse & auto-évaluation"]
        if synthesis:
            tail.append("> **À retenir :** " + synthesis[0])
            tail.extend(f"> {s}" for s in synthesis[1:])
        for c in checks:
            tail.append(
                f":::exercise\n**Question :** {str(c['question']).strip()}\n:::solution\n"
                f"**Corrigé :** {str(c['answer']).strip()}\n:::"
            )
        parts.append("\n\n".join(tail))
    return "\n\n".join(p for p in parts if p.strip())
