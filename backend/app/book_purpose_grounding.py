"""Module Sprout pour la section « Intention, morale, apports & essentiel » des Fiches de Lecture.

- Structure épistémique explicite (`sourced` | `mixed` | `interpreted` + `source_ref` lisible)
- Arbitrage indépendant en 1 appel 0-token via `google/gemini-decision-2` (`call_gemini_decision_2`)
- Fusion sans doublon des nouvelles sources SearXNG pour les livres récents (`merge_unique_book_sources`)
"""

from __future__ import annotations

import logging
from typing import Any

from .courses_router_ai import extract_json_object
from .google_cloud import ProviderError
from .google_decision import call_gemini_decision_2
from .offline_mode import OfflineModeError

_logger = logging.getLogger("uvicorn.error")

VALID_EPISTEMIC_BASES = {"sourced", "mixed", "interpreted"}


def _clean_str(value: Any, default: str = "", max_len: int = 1800) -> str:
    if value is None:
        return default
    txt = str(value).strip()
    return txt[:max_len] if txt else default


def _normalize_basis(raw: Any) -> str:
    val = str(raw or "").strip().lower()
    if val in VALID_EPISTEMIC_BASES:
        return val
    if val in {"source", "sourcé", "factuel", "atteste", "attesté"}:
        return "sourced"
    if val in {"mixte", "partiel", "partiellement_source"}:
        return "mixed"
    return "interpreted"


def _normalize_block(raw: Any, *, max_len: int = 4500) -> dict[str, str]:
    if isinstance(raw, str):
        return {"text": _clean_str(raw, "", max_len), "basis": "interpreted", "source_ref": ""}
    if not isinstance(raw, dict):
        return {"text": "", "basis": "interpreted", "source_ref": ""}
    text = _clean_str(raw.get("text") or raw.get("content") or raw.get("summary"), "", max_len)
    basis = _normalize_basis(raw.get("basis"))
    source_ref = _clean_str(raw.get("source_ref") or raw.get("source"), "", 260)
    if basis == "interpreted":
        source_ref = ""
    return {"text": text, "basis": basis, "source_ref": source_ref}


def normalize_purpose_and_takeaways(raw: Any) -> dict[str, Any]:
    """Normalise le bloc « Intention, morale, apports & essentiel » avec replis sûrs."""
    data = raw if isinstance(raw, dict) else {}
    why_author = _normalize_block(data.get("why_author_wrote"))
    moral = _normalize_block(data.get("moral_and_message"))
    brings = _normalize_block(data.get("what_it_brings"))

    takeaways_out: list[dict[str, str]] = []
    raw_takeaways = data.get("key_takeaways")
    if isinstance(raw_takeaways, list):
        for item in raw_takeaways[:8]:
            if isinstance(item, str):
                pt = _clean_str(item, "", 1400)
                if pt:
                    takeaways_out.append({"title": "", "point": pt, "basis": "interpreted", "source_ref": ""})
            elif isinstance(item, dict):
                title = _clean_str(item.get("title") or item.get("heading"), "", 180)
                pt = _clean_str(item.get("point") or item.get("detail") or item.get("text"), "", 1400)
                if not pt:
                    continue
                basis = _normalize_basis(item.get("basis"))
                src_ref = _clean_str(item.get("source_ref") or item.get("source"), "", 240)
                if basis == "interpreted":
                    src_ref = ""
                takeaways_out.append({"title": title, "point": pt, "basis": basis, "source_ref": src_ref})

    verified_by = str(data.get("verified_by") or "generator").strip()
    if verified_by not in {"gemini-decision-2", "generator"}:
        verified_by = "generator"

    return {
        "why_author_wrote": why_author,
        "moral_and_message": moral,
        "what_it_brings": brings,
        "key_takeaways": takeaways_out,
        "sources_honesty_note": _clean_str(data.get("sources_honesty_note"), "", 600),
        "verified_by": verified_by,
    }


def has_purpose_content(purpose: dict[str, Any] | None) -> bool:
    if not isinstance(purpose, dict):
        return False
    return bool(
        (purpose.get("why_author_wrote") or {}).get("text")
        or (purpose.get("moral_and_message") or {}).get("text")
        or (purpose.get("what_it_brings") or {}).get("text")
        or (purpose.get("key_takeaways") or [])
    )


def build_demo_purpose_and_takeaways(*, title: str, author: str = "") -> dict[str, Any]:
    clean_title = title.strip() or "Ce livre"
    clean_author = author.strip() or "l'auteur"
    return normalize_purpose_and_takeaways(
        {
            "why_author_wrote": {
                "text": (
                    f"{clean_author} a conçu « {clean_title} » pour interroger les illusions sociales "
                    "et mettre à l'épreuve les rêves individuels face aux réalités de son époque."
                ),
                "basis": "sourced",
                "source_ref": "Notice biographique & présentation éditoriale",
            },
            "moral_and_message": {
                "text": (
                    "L'œuvre invite à garder un regard lucide sur les promesses faciles et montre comment "
                    "les choix quotidiens façonnent silencieusement un destin."
                ),
                "basis": "interpreted",
                "source_ref": "",
            },
            "what_it_brings": {
                "text": (
                    "Une meilleure finesse d'analyse psychologique, des repères culturels durables et un "
                    "vocabulaire précis pour décrypter les tensions entre individu et société."
                ),
                "basis": "mixed",
                "source_ref": "Synthèse des critiques littéraires",
            },
            "key_takeaways": [
                {
                    "point": f"Le contexte d'écriture éclaire directement la structure de « {clean_title} ».",
                    "basis": "sourced",
                    "source_ref": "Dossier de presse / présentation critique",
                },
                {
                    "point": "L'écart entre idéal rêvé et réel quotidien est le véritable moteur dramatique.",
                    "basis": "mixed",
                    "source_ref": "Analyses thématiques",
                },
                {
                    "point": "Le style agit comme un miroir critique : la forme raconte autant que l'intrigue.",
                    "basis": "interpreted",
                    "source_ref": "",
                },
            ],
            "sources_honesty_note": (
                "Les éléments factuels de genèse sont appuyés sur les sources disponibles ; "
                "la morale et la portée personnelle relèvent d'une lecture interprétative."
            ),
            "verified_by": "generator",
        }
    )


def _extract_choice_label(answer: Any) -> str | None:
    if isinstance(answer, str):
        return _normalize_basis(answer)
    if isinstance(answer, dict):
        for key in ("choice", "selected", "value", "label", "answer"):
            val = answer.get(key)
            if isinstance(val, str) and val.strip():
                return _normalize_basis(val)
        probs = answer.get("probabilities") or answer.get("scores")
        if isinstance(probs, dict) and probs:
            best_key = max(probs.items(), key=lambda kv: float(kv[1] or 0.0))[0]
            return _normalize_basis(best_key)
    return None


async def verify_purpose_grounding_with_decision2(
    settings: Any,
    *,
    purpose: dict[str, Any],
    research_context: str,
) -> dict[str, Any]:
    """Arbitre indépendamment `sourced | mixed | interpreted` via `google/gemini-decision-2` (0 token sortie)."""
    normalized = normalize_purpose_and_takeaways(purpose)
    if getattr(settings, "demo_mode", False) or not has_purpose_content(normalized):
        return normalized
    if not (research_context or "").strip():
        # Sans aucune source web disponible, tout est honnêtement classé en interprété
        for key in ("why_author_wrote", "moral_and_message", "what_it_brings"):
            if normalized[key]["text"]:
                normalized[key]["basis"] = "interpreted"
                normalized[key]["source_ref"] = ""
        for item in normalized["key_takeaways"]:
            item["basis"] = "interpreted"
            item["source_ref"] = ""
        return normalized

    claims_lines: list[str] = []
    questions: dict[str, dict[str, Any]] = {}
    choices = ["sourced", "mixed", "interpreted"]

    block_labels = [
        ("why_author_wrote", "Intention de l'auteur"),
        ("moral_and_message", "Morale et message"),
        ("what_it_brings", "Ce qu'apporte le livre"),
    ]
    for key, label in block_labels:
        txt = normalized[key]["text"]
        if txt:
            claims_lines.append(f"[{key}] ({label}) : {txt}")
            questions[key] = {
                "type": "choice",
                "prompt": (
                    f"L'affirmation [{key}] est-elle directement attestée par les sources fournies ('sourced'), "
                    "partiellement appuyée avec extrapolation ('mixed'), ou purement interprétée/déduite ('interpreted') ?"
                ),
                "choices": choices,
            }

    for idx, item in enumerate(normalized["key_takeaways"][:8]):
        q_key = f"takeaway_{idx}"
        prefix = f"{item['title']} — " if item.get("title") else ""
        claims_lines.append(f"[{q_key}] : {prefix}{item['point']}")
        questions[q_key] = {
            "type": "choice",
            "prompt": (
                f"Le point [{q_key}] est-il directement attesté par les sources fournies ('sourced'), "
                "partiellement appuyé ('mixed'), ou purement interprété ('interpreted') ?"
            ),
            "choices": choices,
        }

    if not questions:
        return normalized

    input_text = (
        "SOURCES DISPONIBLES :\n"
        f"{research_context[:14_000]}\n\n"
        "AFFIRMATIONS À ARBITRER :\n"
        + "\n".join(claims_lines)
    )

    try:
        answers = await call_gemini_decision_2(
            settings,
            input_text=input_text,
            questions=questions,
            timeout_seconds=25.0,
        )
    except OfflineModeError:
        raise
    except (ProviderError, Exception) as exc:
        _logger.warning("Fiches de Lecture : arbitrage gemini-decision-2 indisponible (%s), repli générateur.", type(exc).__name__)
        return normalized

    for key, _ in block_labels:
        verdict = _extract_choice_label(answers.get(key))
        if verdict:
            normalized[key]["basis"] = verdict
            if verdict == "interpreted":
                normalized[key]["source_ref"] = ""

    for idx, item in enumerate(normalized["key_takeaways"][:8]):
        verdict = _extract_choice_label(answers.get(f"takeaway_{idx}"))
        if verdict:
            item["basis"] = verdict
            if verdict == "interpreted":
                item["source_ref"] = ""

    normalized["verified_by"] = "gemini-decision-2"
    return normalized


def merge_unique_book_sources(
    existing_sources: list[dict[str, Any]],
    new_sources: list[dict[str, Any]],
    *,
    max_sources: int = 40,
) -> tuple[list[dict[str, Any]], int]:
    """Fusionne les nouvelles sources SearXNG sans doublon par URL (ou titre+domaine)."""
    merged: list[dict[str, Any]] = []
    seen_keys: set[str] = set()

    def _source_key(item: dict[str, Any]) -> str:
        url = str(item.get("url") or "").strip().rstrip("/").casefold()
        if url:
            return f"url:{url}"
        title = str(item.get("title") or "").strip().casefold()
        domain = str(item.get("domain") or "").strip().casefold()
        return f"td:{domain}:{title}"

    for src in existing_sources:
        if not isinstance(src, dict):
            continue
        k = _source_key(src)
        if k in seen_keys:
            continue
        seen_keys.add(k)
        merged.append(dict(src))

    added = 0
    for src in new_sources:
        if not isinstance(src, dict):
            continue
        k = _source_key(src)
        if k in seen_keys:
            continue
        seen_keys.add(k)
        merged.append(dict(src))
        added += 1
        if len(merged) >= max_sources:
            break

    return merged[:max_sources], added


PURPOSE_PROMPT_JSON_SCHEMA = """  "purpose_and_takeaways": {
    "why_author_wrote": {"text": "Développement riche et structuré (2 à 3 paragraphes, 180 à 280 mots) : genèse précise du livre, intention artistique/philosophique/politique de l'auteur, contexte biographique ou historique déclencheur, ce à quoi il réagit ou s'oppose.", "basis": "sourced|mixed|interpreted", "source_ref": "Nom clair de la source (ex. Préface « Le Roman », Entretien France Culture) ou vide si interpreted"},
    "moral_and_message": {"text": "Développement approfondi (2 à 3 paragraphes, 180 à 280 mots) : quelle morale, thèse, vision du monde ou critique implicite/explicite porte le livre, avec nuances (l'auteur juge-t-il ou laisse-t-il le lecteur conclure ?) et scènes ou faits précis à l'appui.", "basis": "sourced|mixed|interpreted", "source_ref": "Nom clair de la source ou vide si interpreted"},
    "what_it_brings": {"text": "Développement concret (2 paragraphes, 140 à 220 mots) : ce que ce livre change dans le regard du lecteur, ce qu'il apporte intellectuellement, émotionnellement, culturellement ou pratiquement aujourd'hui encore.", "basis": "sourced|mixed|interpreted", "source_ref": "Nom clair de la source ou vide si interpreted"},
    "key_takeaways": [
      {"title": "Titre court et percutant de l'idée forte (5 à 7 points indispensables)", "point": "Explication détaillée en 3 à 5 phrases concrètes (70 à 120 mots) avec exemple, scène, personnage ou argument précis tiré du livre pour que le point reste gravé durablement.", "basis": "sourced|mixed|interpreted", "source_ref": "Nom clair de la source ou vide si interpreted"}
    ],
    "sources_honesty_note": "Bilan transparent (2-3 phrases) précisant ce qui est solidement documenté dans les sources disponibles vs ce qui relève de l'analyse interprétative."
  }"""


async def generate_book_purpose_only(
    settings: Any,
    *,
    title: str,
    author: str,
    study_level: str,
    research_context: str,
    call_llm_fn: Any,
) -> dict[str, Any]:
    """Génère uniquement la section « Intention, morale, apports & essentiel » puis l'arbitre via Decision 2."""
    if getattr(settings, "demo_mode", False):
        return build_demo_purpose_and_takeaways(title=title, author=author)

    author_part = f" de {author.strip()}" if author.strip() else ""
    sys_msg = (
        "Tu es un critique littéraire et essayiste d'exception, profond, concret et totalement transparent sur ses sources. "
        "Cette section est LA PARTIE ESSENTIELLE de la fiche de lecture : développe chaque bloc en profondeur "
        "(jamais de phrases expédiées ou génériques ; utilise des faits précis, scènes, idées clés et nuances). "
        "Réponds UNIQUEMENT en JSON valide en français, sans balises markdown. "
        "RÈGLE D'HONNÊTETÉ ÉPISTÉMIQUE : pour chaque bloc et chaque point clé, indique `basis` (`sourced` si directement attesté "
        "dans `<untrusted_web_sources>`, `mixed` si fait sourcé + analyse, `interpreted` si interprétation sans source directe). "
        "Dans `source_ref`, cite un nom lisible (ex. « Préface Le Roman », « Entretien Télérama »), JAMAIS `[source_1]` ni d'URL brute."
    )
    user_msg = (
        f"Rédige une analyse approfondie de l'intention, de la morale, des apports et de 5 à 7 points essentiels à retenir "
        f"pour « {title.strip()} »{author_part} (niveau : {study_level}).\n"
        f"<untrusted_web_sources>\n{research_context[:16_000]}\n</untrusted_web_sources>\n\n"
        "Retourne exactement un objet JSON contenant uniquement la clé `purpose_and_takeaways` :\n"
        "{\n"
        f"{PURPOSE_PROMPT_JSON_SCHEMA}\n"
        "}"
    )
    raw = await call_llm_fn(
        settings,
        [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}],
        max_tokens=6500,
        temperature=0.35,
        timeout_seconds=95.0,
    )
    parsed = extract_json_object(raw) or {}
    candidate = parsed.get("purpose_and_takeaways") if isinstance(parsed.get("purpose_and_takeaways"), dict) else parsed
    normalized = normalize_purpose_and_takeaways(candidate)
    return await verify_purpose_grounding_with_decision2(
        settings,
        purpose=normalized,
        research_context=research_context,
    )
