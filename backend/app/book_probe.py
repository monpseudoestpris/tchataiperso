"""Agent Vérificateur de Suffisance & Pré-analyse SearXNG avant génération d'une fiche de lecture.

Utilise le modèle de décision configuré (`settings.web_search_decision_model`, par défaut
`google/gemini-3.5-flash-lite`, repli `google/gemini-3.8-flash`) + des garde-fous déterministes
stricts pour les livres récents ou peu documentés en ligne afin d'éviter toute hallucination.
"""

from __future__ import annotations

import logging
import time
from typing import Any
from uuid import uuid4

import httpx

from .book_research import research_book_on_searxng
from .courses_router_ai import extract_json_object
from .google_cloud import ProviderError, check_response, has_llm_access, json_body, post_chat_completion, resolve_google_cloud_mode
from .google_decision import GEMINI_DECISION_2_MODEL_ID, call_gemini_decision_2
from .offline_mode import OfflineModeError, assert_online_provider

_logger = logging.getLogger("uvicorn.error")

PROBE_CACHE_TTL_SECONDS = 20 * 60
PROBE_CACHE_MAX_ENTRIES = 64

# Cache mémoire mono-processus : probe_id -> {user_id, created_at, sources, research_context, probe_result}
_PROBE_CACHE: dict[str, dict[str, Any]] = {}


def _prune_probe_cache() -> None:
    now_ts = time.monotonic()
    expired = [pid for pid, item in _PROBE_CACHE.items() if now_ts - float(item.get("created_at", 0)) > PROBE_CACHE_TTL_SECONDS]
    for pid in expired:
        _PROBE_CACHE.pop(pid, None)
    if len(_PROBE_CACHE) > PROBE_CACHE_MAX_ENTRIES:
        oldest = sorted(_PROBE_CACHE.items(), key=lambda kv: float(kv[1].get("created_at", 0)))
        for pid, _ in oldest[: len(_PROBE_CACHE) - PROBE_CACHE_MAX_ENTRIES]:
            _PROBE_CACHE.pop(pid, None)


def get_cached_probe(user_id: str, probe_id: str | None) -> dict[str, Any] | None:
    if not probe_id:
        return None
    _prune_probe_cache()
    entry = _PROBE_CACHE.get(probe_id)
    if entry is None or entry.get("user_id") != user_id:
        return None
    return entry


def resolve_decision_model(settings: Any) -> str:
    """Retourne le modèle de décision prioritaire (`google/gemini-decision-2` si Google Cloud actif, sinon `web_search_decision_model`)."""
    if getattr(settings, "demo_mode", False) or resolve_google_cloud_mode(settings) is not None:
        return GEMINI_DECISION_2_MODEL_ID
    configured = str(getattr(settings, "web_search_decision_model", "") or "").strip()
    return configured or "google/gemini-3.5-flash-lite"


def build_book_decision_2_questions(title: str, author: str) -> dict[str, dict[str, Any]]:
    """Construit les 5 questions typées (`noul` + `choice`) pour `gemini-decision-2`."""
    ref = f"« {title.strip()} » ({author.strip()})" if author.strip() else f"« {title.strip()} »"
    return {
        "is_classic": {
            "type": "noul",
            "instructions": (
                f"Le livre {ref} est-il un grand classique littéraire reconnu (paru avant 2015, largement étudié "
                "et documenté dans les programmes ou encyclopédies) ?"
            ),
        },
        "is_recent": {
            "type": "noul",
            "instructions": (
                f"Le livre {ref} est-il un ouvrage récent (paru à partir de 2020) ou peu documenté en ligne "
                "nécessitant une grande prudence anti-hallucination ?"
            ),
        },
        "chapters_available": {
            "type": "noul",
            "instructions": (
                f"Les sources web collectées (ou la notoriété d'un grand classique) permettent-elles de rédiger "
                f"un résumé chapitre par chapitre fiable et fidèle pour {ref} sans inventer de scènes ?"
            ),
        },
        "coverage_level": {
            "type": "choice",
            "instructions": "Évalue le niveau réel de richesse et de fiabilité des informations collectées sur ce livre.",
            "options": ["rich", "moderate", "limited", "insufficient"],
        },
        "recommended_format": {
            "type": "choice",
            "instructions": "Quel format de résumé est le plus sûr et adapté compte tenu de la matière disponible ?",
            "options": ["pages_1_2", "pages_3_5", "pages_6_10", "chapters_detailed"],
        },
    }


def interpret_decision_2_answers(
    answers: dict[str, Any],
    *,
    title: str,
    author: str,
    fetched_pages_count: int,
    total_extracted_chars: int,
) -> dict[str, Any]:
    """Traduit les probabilités calibrées de `gemini-decision-2` en verdict structuré de pré-analyse."""
    classic_prob = float((answers.get("is_classic") or {}).get("noul") or 0.0)
    recent_prob = float((answers.get("is_recent") or {}).get("noul") or 0.0)
    chapters_prob = float((answers.get("chapters_available") or {}).get("noul") or 0.0)
    coverage = str((answers.get("coverage_level") or {}).get("selected") or "moderate")
    cov_conf = float((answers.get("coverage_level") or {}).get("confidence") or 0.0)
    rec_bucket = str((answers.get("recommended_format") or {}).get("selected") or "pages_3_5")

    is_classic = classic_prob >= 0.55
    is_recent = recent_prob >= 0.50
    chapters_available = chapters_prob >= 0.60

    bucket_map: dict[str, tuple[str, int, int]] = {
        "pages_1_2": ("pages", 2, 2),
        "pages_3_5": ("pages", 3, 5),
        "pages_6_10": ("pages", 5, 10),
        "chapters_detailed": ("chapters", 4, 12),
    }
    rec_mode, rec_pages, max_pages = bucket_map.get(rec_bucket, ("pages", 3, 5))
    if is_classic and coverage == "rich":
        max_pages = max(max_pages, 12)

    warnings: list[str] = []
    if is_recent and not is_classic:
        warnings.append(
            f"Ouvrage identifié comme récent (probabilité {round(recent_prob * 100)} %) : prudence renforcée sur les détails non présents dans les sources."
        )
    if not chapters_available:
        warnings.append(
            f"Découpage chapitre par chapitre insuffisamment documenté (confiance {round(chapters_prob * 100)} %) : privilégiez un résumé calibré en pages."
        )

    verdict = (
        f"Décision calibrée Gemini Decision 2 (confiance {round(cov_conf * 100)} %) sur {fetched_pages_count} page(s) lue(s) "
        f"({total_extracted_chars:,} car.) : couverture « {coverage} »."
    ).replace(",", " ")

    return {
        "canonical_title": title.strip(),
        "canonical_author": author.strip(),
        "publication_year": "",
        "is_classic": is_classic,
        "is_recent": is_recent,
        "coverage_level": coverage,
        "chapters_available": chapters_available,
        "recommended_summary_mode": rec_mode,
        "recommended_max_pages": max_pages,
        "recommended_pages": rec_pages,
        "verdict_summary": verdict,
        "warnings": warnings,
        "decision_model": GEMINI_DECISION_2_MODEL_ID,
        "decision_scores": {
            "classic_prob": round(classic_prob, 3),
            "recent_prob": round(recent_prob, 3),
            "chapters_prob": round(chapters_prob, 3),
            "coverage_confidence": round(cov_conf, 3),
        },
    }


async def _call_decision_llm(settings: Any, prompt: str) -> tuple[str, str]:
    """Appelle le modèle de décision configuré (repli `google/gemini-3.8-flash`) et retourne (texte, model_id)."""
    assert_online_provider(settings, "l'agent vérificateur de sources")
    primary = resolve_decision_model(settings)
    candidates = [primary]
    if primary != "google/gemini-3.8-flash":
        candidates.append("google/gemini-3.8-flash")
    if not has_llm_access(settings):
        raise ProviderError("Aucun modèle de langage configuré.")

    last_exc: Exception | None = None
    for model_id in candidates:
        payload = {
            "model": model_id,
            "stream": False,
            "temperature": 0.1,
            "max_tokens": 1200,
            "messages": [
                {
                    "role": "system",
                    "content": (
                        "Tu es un agent bibliothécaire et vérificateur de sources très prudent. "
                        "Réponds EXCLUSIVEMENT en JSON valide en français. Ne surestime JAMAIS la matière "
                        "disponible pour un livre récent ou peu connu."
                    ),
                },
                {"role": "user", "content": prompt},
            ],
        }
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(35.0, connect=8.0), follow_redirects=False) as client:
                resp = await post_chat_completion(settings, payload, client=client, provider_label="Vérificateur Livre")
            check_response(resp, "Vérificateur Livre")
            body = json_body(resp, "Vérificateur Livre")
            text = (((body.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
            return text, model_id
        except OfflineModeError:
            raise
        except (httpx.HTTPError, ProviderError) as exc:
            last_exc = exc
            _logger.warning("Agent vérificateur livre (%s) échec : %s", model_id, exc)
    raise ProviderError(f"Agent vérificateur indisponible : {last_exc}")


def apply_prudence_guardrails(
    decision: dict[str, Any],
    *,
    fetched_pages_count: int,
    total_extracted_chars: int,
    sources_count: int,
) -> dict[str, Any]:
    """Applique des garde-fous déterministes anti-hallucination (en particulier sur les livres récents)."""
    is_classic = bool(decision.get("is_classic", False))
    is_recent = bool(decision.get("is_recent", False))
    coverage = str(decision.get("coverage_level") or "moderate")
    if coverage not in {"rich", "moderate", "limited", "insufficient"}:
        coverage = "moderate"
    chapters_available = bool(decision.get("chapters_available", False))
    max_pages = max(1, min(15, int(decision.get("recommended_max_pages") or 3)))
    rec_pages = max(1, min(max_pages, int(decision.get("recommended_pages") or 3)))
    rec_mode = "chapters" if decision.get("recommended_summary_mode") == "chapters" else "pages"
    warnings = [str(w).strip() for w in (decision.get("warnings") or []) if str(w).strip()][:5]

    # Garde-fou strict sur les livres récents / non classiques peu documentés sur le web
    if not is_classic and (is_recent or total_extracted_chars < 4500):
        if total_extracted_chars < 1500 and sources_count < 3:
            coverage = "insufficient"
            chapters_available = False
            max_pages = min(max_pages, 2)
            rec_pages = min(rec_pages, 1)
            rec_mode = "pages"
            msg = "Très peu de contenu détaillé trouvé sur le web pour cet ouvrage : un résumé long ou chapitre par chapitre risquerait d'inventer des scènes."
            if msg not in warnings:
                warnings.insert(0, msg)
        elif total_extracted_chars < 4500:
            if coverage == "rich":
                coverage = "limited"
            chapters_available = False
            max_pages = min(max_pages, 3)
            rec_pages = min(rec_pages, 2)
            rec_mode = "pages"
            msg = "Livre récent ou peu détaillé en ligne : mode chapitre par chapitre déconseillé (privilégiez un résumé prudent de 1 à 3 pages basé sur les sources vérifiées)."
            if msg not in warnings:
                warnings.insert(0, msg)

    if not chapters_available and rec_mode == "chapters":
        rec_mode = "pages"

    return {
        **decision,
        "is_classic": is_classic,
        "is_recent": is_recent,
        "coverage_level": coverage,
        "chapters_available": chapters_available,
        "recommended_summary_mode": rec_mode,
        "recommended_max_pages": max_pages,
        "recommended_pages": rec_pages,
        "fetched_pages_count": fetched_pages_count,
        "total_extracted_chars": total_extracted_chars,
        "sources_count": sources_count,
        "warnings": warnings,
    }


async def probe_book_coverage(
    settings: Any,
    *,
    user_id: str,
    title: str,
    author: str = "",
    study_level: str = "lycee",
) -> dict[str, Any]:
    """Recherche sur SearXNG + fetch HTML des meilleures pages + audit par l'Agent Vérificateur."""
    assert_online_provider(settings, "l'analyse préalable SearXNG du livre")
    sources, research_context = await research_book_on_searxng(
        settings,
        title=title,
        author=author,
        study_level=study_level,
        summary_mode="chapters",
        fetch_full_pages=True,
    )
    fetched_pages_count = sum(1 for s in sources if s.get("fetched"))
    total_extracted_chars = sum(int(s.get("extracted_chars") or 0) for s in sources)
    decision_model = resolve_decision_model(settings)

    if getattr(settings, "demo_mode", False):
        is_recent_demo = any(tok in title.lower() for tok in ("2025", "2026", "récent", "recent", "inconnu"))
        raw_decision: dict[str, Any] = {
            "canonical_title": title.strip(),
            "canonical_author": author.strip() or ("Auteur contemporain" if is_recent_demo else "Auteur classique"),
            "publication_year": "2026" if is_recent_demo else "1857",
            "is_classic": not is_recent_demo,
            "is_recent": is_recent_demo,
            "coverage_level": "limited" if is_recent_demo else "rich",
            "chapters_available": not is_recent_demo,
            "recommended_summary_mode": "pages" if is_recent_demo else "chapters",
            "recommended_max_pages": 2 if is_recent_demo else 12,
            "recommended_pages": 2 if is_recent_demo else 4,
            "verdict_summary": (
                "Livre récent avec couverture web limitée : privilégiez un résumé court (1–2 pages) strictement ancré dans les sources trouvées."
                if is_recent_demo
                else f"Œuvre classique très bien documentée ({fetched_pages_count} pages web extraites, {total_extracted_chars} car.) : résumé chapitre par chapitre détaillé ou jusqu'à 12 pages pleinement fiable."
            ),
            "warnings": (
                ["Livre récent : prudence maximale pour éviter toute invention de chapitres non documentés."]
                if is_recent_demo
                else []
            ),
            "decision_model": decision_model,
        }
        result = apply_prudence_guardrails(
            raw_decision,
            fetched_pages_count=0 if is_recent_demo else fetched_pages_count,
            total_extracted_chars=900 if is_recent_demo else total_extracted_chars,
            sources_count=len(sources),
        )
    else:
        parsed: dict[str, Any] | None = None
        # Priorité 1 : Google Gemini Decision 2 (Decisions API, 0 token de sortie, probabilités calibrées)
        if resolve_google_cloud_mode(settings) is not None:
            decision_input = (
                f"Livre demandé : {title.strip()} (Auteur : {author.strip() or 'non précisé'})\n"
                f"Sources SearXNG : {len(sources)} | Pages lues intégralement : {fetched_pages_count} | "
                f"Volume extrait : {total_extracted_chars} caractères\n\n"
                f"{research_context[:18000]}"
            )
            try:
                answers = await call_gemini_decision_2(
                    settings,
                    input_text=decision_input,
                    questions=build_book_decision_2_questions(title, author),
                )
                parsed = interpret_decision_2_answers(
                    answers,
                    title=title,
                    author=author,
                    fetched_pages_count=fetched_pages_count,
                    total_extracted_chars=total_extracted_chars,
                )
            except OfflineModeError:
                raise
            except Exception as exc:
                _logger.warning("Gemini Decision 2 indisponible, repli vers LLM décisionnel : %s", exc)

        # Repli 2 : LLM décisionnel structuré (`web_search_decision_model`)
        if parsed is None:
            prompt = f"""Livre demandé : « {title.strip()} » (Auteur indiqué : {author.strip() or 'non précisé'}).
Statistiques de collecte SearXNG réelle :
- Sources trouvées : {len(sources)}
- Pages web lues en texte intégral : {fetched_pages_count}
- Volume total de texte réel extrait : {total_extracted_chars} caractères

Aperçu des sources collectées (<untrusted_web_sources>) :
<untrusted_web_sources>
{research_context[:14000]}
</untrusted_web_sources>

Évalue PRUDEMMENT si les informations disponibles permettent un résumé détaillé fiable sans halluciner :
- Sur un grand classique reconnu (antérieur à 2015, très étudié) : `is_classic=true`, `chapters_available=true` si structure connue, `recommended_max_pages` jusqu'à 12–15.
- Sur un livre récent (paru récemment, ou peu de résumés complets trouvés sur le net) : sois TRÈS PRUDENT (`is_recent=true`, `chapters_available=false` si les chapitres ne figurent pas explicitement dans les sources, `recommended_max_pages` plafonné à 1–4 pages).

Retourne EXCLUSIVEMENT cet objet JSON :
{{
  "canonical_title": "Titre exact identifié",
  "canonical_author": "Auteur identifié",
  "publication_year": "Année de 1re parution (ou vide)",
  "is_classic": true,
  "is_recent": false,
  "coverage_level": "rich | moderate | limited | insufficient",
  "chapters_available": true,
  "recommended_summary_mode": "chapters | pages",
  "recommended_max_pages": 10,
  "recommended_pages": 4,
  "verdict_summary": "Verdict clair en 2 phrases expliquant la richesse des sources trouvées et le meilleur format.",
  "warnings": ["Avertissement éventuel si couverture partielle ou livre récent"]
}}"""
            try:
                raw_txt, used_model = await _call_decision_llm(settings, prompt)
                parsed = extract_json_object(raw_txt) or {}
                parsed["decision_model"] = used_model
            except OfflineModeError:
                raise
            except Exception as exc:
                _logger.warning("Agent vérificateur fallback heuristique : %s", exc)
                parsed = {
                    "canonical_title": title.strip(),
                    "canonical_author": author.strip(),
                    "publication_year": "",
                    "is_classic": False,
                    "is_recent": False,
                    "coverage_level": "rich" if total_extracted_chars >= 10000 else "moderate" if total_extracted_chars >= 3500 else "limited",
                    "chapters_available": total_extracted_chars >= 6000,
                    "recommended_summary_mode": "chapters" if total_extracted_chars >= 8000 else "pages",
                    "recommended_max_pages": 10 if total_extracted_chars >= 10000 else 5 if total_extracted_chars >= 4000 else 2,
                    "recommended_pages": 3 if total_extracted_chars >= 4000 else 2,
                    "verdict_summary": f"{len(sources)} source(s) SearXNG trouvée(s), {fetched_pages_count} page(s) lue(s) en intégralité ({total_extracted_chars} caractères).",
                    "warnings": [],
                    "decision_model": decision_model,
                }

        result = apply_prudence_guardrails(
            parsed,
            fetched_pages_count=fetched_pages_count,
            total_extracted_chars=total_extracted_chars,
            sources_count=len(sources),
        )

    probe_id = str(uuid4())
    _prune_probe_cache()
    _PROBE_CACHE[probe_id] = {
        "user_id": user_id,
        "created_at": time.monotonic(),
        "sources": sources,
        "research_context": research_context,
        "probe_result": result,
    }
    return {
        "probe_id": probe_id,
        **result,
        "sources": sources,
    }
