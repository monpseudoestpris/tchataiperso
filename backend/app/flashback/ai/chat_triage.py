"""Triage ultra-rapide de complexité des questions de tuteurs IA."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Literal

from ..config_adapter import FlashbackSettingsAdapter
from .clair_adapter import VertexGenAiAdapter
from .contracts import (
    AiProviderError,
    GenerationRequest,
    ModelRouteDecision,
    SubjectDomainHint,
)

ChatComplexityTier = Literal["fast", "standard", "deep"]

_TRIVIAL_CHAT_RE = re.compile(
    r"^\s*(?:bonjour|bonsoir|salut|coucou|hello|hi|hey|yo|merci(?:\s+beaucoup)?|"
    r"ok(?:ay)?|d['’]accord|compris|entendu|parfait|super|g[eé]nial|cool|top|"
    r"oui|non|ouais|yep|nope|au\s+revoir|a\s+plus|à\s+bient[oô]t|ça\s+marche|"
    r"ca\s+marche|c['’]est\s+clair|j['’]ai\s+compris)[\s!?.…]*$",
    re.IGNORECASE,
)

_DEEP_COMPLEXITY_HINTS = (
    "démontre",
    "demontre",
    "démonstration",
    "demonstration",
    "prouve",
    "preuve",
    "récurrence",
    "recurrence",
    "par l'absurde",
    "tout résumer",
    "tout resumer",
    "synthèse complète",
    "synthese complete",
    "dissertation",
    "analyse approfondie",
    "compare en détail",
    "compare en detail",
    "étape par étape",
    "etape par etape",
    "résous ce problème",
    "resous ce probleme",
    "contre-exemple",
    "cas limite",
    "complexité asymptotique",
    "complexite asymptotique",
    "intégrale",
    "integrale",
    "équation différentielle",
    "equation diff",
)

_STANDARD_COMPLEXITY_HINTS = (
    "explique",
    "pourquoi",
    "comment",
    "différence",
    "difference",
    "compare",
    "exemple",
    "exercice",
    "applique",
    "calcule",
    "corrige",
    "résume",
    "resume",
    "schéma",
    "schema",
    "formule",
    "théorème",
    "theoreme",
)


@dataclass(frozen=True)
class ChatTriageDecision:
    tier: ChatComplexityTier
    route: ModelRouteDecision
    rationale: str


def _resolve_model(settings: FlashbackSettingsAdapter, canonical: str) -> str:
    bare = canonical.removeprefix("google/")
    mapped = settings.resolved_model_map().get(canonical) or settings.resolved_model_map().get(bare)
    if mapped:
        return mapped if "/" in mapped else f"google/{mapped}"
    return canonical if "/" in canonical else f"google/{canonical}"


def _should_use_cache(settings: FlashbackSettingsAdapter, context_tokens: int) -> bool:
    return (
        context_tokens >= settings.explicit_cache_min_tokens
        and context_tokens <= settings.direct_context_max_tokens
    )


def _route_for_tier(
    *,
    tier: ChatComplexityTier,
    settings: FlashbackSettingsAdapter,
    context_tokens: int,
    rationale: str,
) -> ChatTriageDecision:
    use_cache = _should_use_cache(settings, context_tokens)
    if tier == "deep":
        route = ModelRouteDecision(
            model_id=_resolve_model(settings, settings.reasoning_pro_model),
            thinking_budget=4_096,
            temperature=0.2,
            max_output_tokens=8_192,
            use_explicit_context_cache=use_cache,
            rationale=rationale,
        )
        return ChatTriageDecision(tier="deep", route=route, rationale=rationale)

    if tier == "standard":
        route = ModelRouteDecision(
            model_id=_resolve_model(settings, settings.standard_flash_model),
            thinking_budget=1_024,
            temperature=0.25,
            max_output_tokens=4_096,
            use_explicit_context_cache=use_cache,
            rationale=rationale,
        )
        return ChatTriageDecision(tier="standard", route=route, rationale=rationale)

    route = ModelRouteDecision(
        model_id=_resolve_model(settings, settings.chat_fast_model),
        thinking_budget=0,
        temperature=0.25,
        max_output_tokens=4_096,
        use_explicit_context_cache=use_cache,
        rationale=rationale,
    )
    return ChatTriageDecision(tier="fast", route=route, rationale=rationale)


def heuristic_classify_chat_question(
    *,
    question: str,
    domain: SubjectDomainHint,
    requires_deep_proof: bool,
) -> tuple[ChatComplexityTier, str]:
    q = (question or "").strip()
    if requires_deep_proof:
        return ("deep", "Mode démonstration approfondie demandé.")
    if not q or _TRIVIAL_CHAT_RE.match(q) or len(q) <= 18:
        return ("fast", "Message court ou salutation — réponse instantanée.")

    low = q.lower()
    if any(tok in low for tok in _DEEP_COMPLEXITY_HINTS) or len(q) >= 360:
        return ("deep", "Question complexe, démonstration ou synthèse approfondie.")
    if domain == SubjectDomainHint.STEM or any(tok in low for tok in _STANDARD_COMPLEXITY_HINTS):
        return ("standard", "Explication structurée ou raisonnement disciplinaire.")
    return ("fast", "Question factuelle directe.")


def _parse_triage_json(raw_text: str) -> tuple[ChatComplexityTier, str] | None:
    cleaned = (raw_text or "").strip()
    if not cleaned:
        return None
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start == -1 or end <= start:
        return None
    try:
        obj = json.loads(cleaned[start : end + 1])
    except json.JSONDecodeError:
        return None
    if not isinstance(obj, dict):
        return None
    raw_tier = str(obj.get("tier") or "").strip().lower()
    if raw_tier not in ("fast", "standard", "deep"):
        return None
    reason = str(obj.get("reason") or "").strip()[:140]
    tier_typed: ChatComplexityTier = raw_tier
    return (tier_typed, reason or f"Routeur rapide : niveau {tier_typed}.")


def classify_and_route_chat_question(
    *,
    question: str,
    persona: str,
    domain: SubjectDomainHint,
    context_tokens: int,
    requires_deep_proof: bool,
    settings: FlashbackSettingsAdapter,
    vertex: VertexGenAiAdapter | None,
) -> ChatTriageDecision:
    trimmed = (question or "").strip()
    if requires_deep_proof:
        return _route_for_tier(
            tier="deep",
            settings=settings,
            context_tokens=context_tokens,
            rationale="Démonstration approfondie demandée → Argon.",
        )
    if not trimmed or _TRIVIAL_CHAT_RE.match(trimmed):
        return _route_for_tier(
            tier="fast",
            settings=settings,
            context_tokens=context_tokens,
            rationale="Salutation ou message trivial → Gemini 3.8 Flash.",
        )

    if not settings.demo_mode and vertex is not None:
        triage_route = ModelRouteDecision(
            model_id=_resolve_model(settings, settings.chat_triage_model),
            thinking_budget=0,
            temperature=0.0,
            max_output_tokens=256,
            use_explicit_context_cache=False,
            rationale="Triage de complexité ultra-rapide.",
        )
        triage_prompt = (
            "Classe la complexité de cette question d'élève pour choisir le modèle IA optimal.\n"
            f"Persona : {persona} · Domaine : {domain.value}\n"
            "Règles strictes :\n"
            '- "fast" : salutation, remerciement, acquiescement, définition courte, rappel simple.\n'
            '- "standard" : explication de concept, exercice classique, comparaison, reformulation.\n'
            '- "deep" : démonstration formelle, problème STEM multi-étapes, synthèse complète, analyse critique complexe.\n'
            'Réponds UNIQUEMENT en JSON : {"tier": "fast"|"standard"|"deep", "reason": "8 mots max"}\n\n'
            f"Question : {trimmed[:1000]}"
        )
        try:
            gen = vertex.generate_text(
                GenerationRequest(
                    prompt=triage_prompt,
                    response_mime_type="application/json",
                    timeout_seconds=6,
                ),
                triage_route,
            )
            parsed = _parse_triage_json(gen.text)
            if parsed is not None:
                tier, reason = parsed
                return _route_for_tier(
                    tier=tier,
                    settings=settings,
                    context_tokens=context_tokens,
                    rationale=reason,
                )
        except AiProviderError:
            pass

    tier, reason = heuristic_classify_chat_question(
        question=trimmed,
        domain=domain,
        requires_deep_proof=requires_deep_proof,
    )
    return _route_for_tier(
        tier=tier,
        settings=settings,
        context_tokens=context_tokens,
        rationale=reason,
    )
