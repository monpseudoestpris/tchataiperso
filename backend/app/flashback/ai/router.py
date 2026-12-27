"""Routage dynamique des modèles Vertex AI selon la tâche pédagogique et la difficulté."""

from __future__ import annotations

from ..config_adapter import FlashbackSettingsAdapter
from ..models import CourseMode
from .contracts import (
    AiTaskKind,
    DifficultyTier,
    ModelRouteDecision,
    SubjectDomainHint,
)


class ModelRouter:
    """Sélectionne le modèle Vertex AI et le budget de réflexion selon la tâche pédagogique."""

    def __init__(self, settings: FlashbackSettingsAdapter) -> None:
        self._settings = settings
        self._model_map = settings.resolved_model_map()

    def _resolve_model_alias(self, canonical_model: str) -> str:
        bare = canonical_model.removeprefix("google/")
        mapped = self._model_map.get(canonical_model) or self._model_map.get(bare)
        if mapped:
            return mapped if "/" in mapped else f"google/{mapped}"
        return canonical_model if "/" in canonical_model else f"google/{canonical_model}"

    def _should_use_explicit_cache(self, context_tokens: int) -> bool:
        return (
            context_tokens >= self._settings.explicit_cache_min_tokens
            and context_tokens <= self._settings.direct_context_max_tokens
        )

    def route(
        self,
        *,
        task: AiTaskKind,
        domain: SubjectDomainHint = SubjectDomainHint.GENERAL,
        course_mode: CourseMode = CourseMode.STANDARD,
        difficulty: DifficultyTier = DifficultyTier.MEDIUM,
        batch_index: int = 0,
        context_tokens: int = 0,
        requires_deep_proof: bool = False,
    ) -> ModelRouteDecision:
        use_cache = self._should_use_explicit_cache(context_tokens)
        effective_domain = (
            SubjectDomainHint.LANGUAGE if course_mode == CourseMode.LANGUAGE else domain
        )

        if task in {AiTaskKind.IMPORT_TEASER, AiTaskKind.TAXONOMY_AND_DRILL}:
            return ModelRouteDecision(
                model_id=self._resolve_model_alias(self._settings.fast_lite_model),
                thinking_budget=0,
                temperature=0.25 if task == AiTaskKind.TAXONOMY_AND_DRILL else 0.5,
                max_output_tokens=4_096,
                use_explicit_context_cache=use_cache,
                rationale="Démarrage instantané (< 2 s) via Gemini Helium.",
            )

        if task == AiTaskKind.PROGRESSIVE_BATCH:
            if effective_domain == SubjectDomainHint.STEM:
                if difficulty == DifficultyTier.HARD:
                    return ModelRouteDecision(
                        model_id=self._resolve_model_alias(self._settings.reasoning_pro_model),
                        thinking_budget=4_096,
                        temperature=0.2,
                        max_output_tokens=12_288,
                        use_explicit_context_cache=use_cache,
                        rationale="Niveau Expert STEM via Gemini Helium (raisonnement poussé ; IA+ sur demande).",
                    )
                return ModelRouteDecision(
                    model_id=self._resolve_model_alias(self._settings.standard_flash_model),
                    thinking_budget=512,
                    temperature=0.3,
                    max_output_tokens=8_192,
                    use_explicit_context_cache=use_cache,
                    rationale="Lot STEM (maths/sciences/logique) via Gemini Helium.",
                )
            if batch_index == 0 or difficulty == DifficultyTier.EASY:
                return ModelRouteDecision(
                    model_id=self._resolve_model_alias(self._settings.fast_lite_model),
                    thinking_budget=0,
                    temperature=0.3,
                    max_output_tokens=4_096,
                    use_explicit_context_cache=use_cache,
                    rationale="Premier lot rapide hors-sciences via Gemini Helium.",
                )
            if difficulty == DifficultyTier.HARD:
                return ModelRouteDecision(
                    model_id=self._resolve_model_alias(self._settings.standard_flash_model),
                    thinking_budget=512,
                    temperature=0.3,
                    max_output_tokens=6_144,
                    use_explicit_context_cache=use_cache,
                    rationale="Lot Expert hors-sciences via Gemini Helium.",
                )
            return ModelRouteDecision(
                model_id=self._resolve_model_alias(self._settings.fast_lite_model),
                thinking_budget=0,
                temperature=0.3,
                max_output_tokens=6_144,
                use_explicit_context_cache=use_cache,
                rationale="Lot fluide hors-sciences via Gemini Helium.",
            )

        if task == AiTaskKind.STEM_PROOFS_AND_GRADING:
            return ModelRouteDecision(
                model_id=self._resolve_model_alias(self._settings.reasoning_pro_model),
                thinking_budget=4_096 if effective_domain == SubjectDomainHint.STEM else 2_048,
                temperature=0.15,
                max_output_tokens=16_384,
                use_explicit_context_cache=use_cache,
                rationale="Correction et preuves via Gemini Helium (raisonnement poussé ; IA+ sur demande).",
            )

        if task == AiTaskKind.VISION_DIAGRAM_ANALYSIS:
            return ModelRouteDecision(
                model_id=self._resolve_model_alias(self._settings.standard_flash_model),
                thinking_budget=1_024,
                temperature=0.1,
                max_output_tokens=4_096,
                use_explicit_context_cache=False,
                rationale="Analyse multimodale de figure via Gemini Helium.",
            )

        if task == AiTaskKind.MEMO_AND_STYLED_HTML:
            return ModelRouteDecision(
                model_id=self._resolve_model_alias(self._settings.fast_lite_model),
                thinking_budget=0,
                temperature=0.2,
                max_output_tokens=32_768,
                use_explicit_context_cache=use_cache,
                rationale="Structuration HTML Cahier fun, Fiche Mémo, Mindmap & Slides via Gemini Helium.",
            )

        if task == AiTaskKind.COURSE_OUTLINE:
            return ModelRouteDecision(
                model_id=self._resolve_model_alias(self._settings.standard_flash_model),
                thinking_budget=1_024,
                temperature=0.35,
                max_output_tokens=4_096,
                use_explicit_context_cache=False,
                rationale="Architecture du plan de cours via Gemini Helium.",
            )

        if task == AiTaskKind.COURSE_SECTION_WRITING:
            if difficulty == DifficultyTier.HARD or requires_deep_proof:
                return ModelRouteDecision(
                    model_id=self._resolve_model_alias(self._settings.reasoning_pro_model),
                    thinking_budget=4_096,
                    temperature=0.25,
                    max_output_tokens=12_288,
                    use_explicit_context_cache=use_cache,
                    rationale="Rédaction experte approfondie via Gemini Helium (raisonnement poussé ; IA+ sur demande).",
                )
            return ModelRouteDecision(
                model_id=self._resolve_model_alias(self._settings.standard_flash_model),
                thinking_budget=1_024,
                temperature=0.3,
                max_output_tokens=8_192,
                use_explicit_context_cache=use_cache,
                rationale="Rédaction pédagogique structurée via Gemini Helium.",
            )

        if requires_deep_proof and effective_domain == SubjectDomainHint.STEM:
            return ModelRouteDecision(
                model_id=self._resolve_model_alias(self._settings.reasoning_pro_model),
                thinking_budget=4_096,
                temperature=0.2,
                max_output_tokens=6_144,
                use_explicit_context_cache=use_cache,
                rationale="Démonstration formelle via Gemini Helium (raisonnement poussé ; IA+ sur demande).",
            )

        if effective_domain == SubjectDomainHint.STEM:
            return ModelRouteDecision(
                model_id=self._resolve_model_alias(self._settings.standard_flash_model),
                thinking_budget=1_024,
                temperature=0.25,
                max_output_tokens=4_096,
                use_explicit_context_cache=use_cache,
                rationale="Dialogue STEM en streaming SSE via Gemini Helium.",
            )

        return ModelRouteDecision(
            model_id=self._resolve_model_alias(self._settings.fast_lite_model),
            thinking_budget=0,
            temperature=0.25,
            max_output_tokens=4_096,
            use_explicit_context_cache=use_cache,
            rationale="Dialogue pédagogique fluide via Gemini Helium.",
        )
