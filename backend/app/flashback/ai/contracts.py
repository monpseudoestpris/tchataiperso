"""Contrats typés du sous-système IA Flashback (zéro fuite de types SDK fournisseurs)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum


class AiProviderError(Exception):
    """Erreur opérationnelle renvoyée par un fournisseur IA externe (zéro secret exposé)."""

    def __init__(
        self,
        message: str,
        *,
        provider: str,
        operation: str,
        status_code: int | None = None,
    ) -> None:
        super().__init__(message)
        self.provider = provider
        self.operation = operation
        self.status_code = status_code


class AiTimeoutError(AiProviderError):
    """Délai d'attente dépassé lors d'un appel Vertex AI ou Mistral."""


class AiQuotaExceededError(AiProviderError):
    """Quota ou limite de débit (HTTP 429) atteint chez le fournisseur."""


class AiConfigurationError(AiProviderError):
    """Configuration d'authentification manquante ou incohérente pour un fournisseur actif."""


class AiTaskKind(str, Enum):
    IMPORT_TEASER = "import_teaser"
    PROGRESSIVE_BATCH = "progressive_batch"
    TAXONOMY_AND_DRILL = "taxonomy_and_drill"
    PERSONA_CHAT = "persona_chat"
    MEMO_AND_STYLED_HTML = "memo_and_styled_html"
    STEM_PROOFS_AND_GRADING = "stem_proofs_and_grading"
    VISION_DIAGRAM_ANALYSIS = "vision_diagram_analysis"
    COURSE_OUTLINE = "course_outline"
    COURSE_SECTION_WRITING = "course_section_writing"


class DifficultyTier(str, Enum):
    EASY = "easy"
    MEDIUM = "medium"
    HARD = "hard"
    ADAPTIVE = "adaptive"


class SubjectDomainHint(str, Enum):
    STEM = "stem"
    HUMANITIES = "humanities"
    LANGUAGE = "language"
    GENERAL = "general"


@dataclass(frozen=True)
class ModelRouteDecision:
    model_id: str
    thinking_budget: int
    temperature: float
    max_output_tokens: int
    use_explicit_context_cache: bool
    rationale: str


@dataclass(frozen=True)
class MediaPart:
    mime_type: str
    data: bytes
    caption: str = ""


@dataclass(frozen=True)
class GenerationRequest:
    prompt: str
    system_instruction: str = ""
    cached_content_name: str | None = None
    media_parts: tuple[MediaPart, ...] = ()
    response_mime_type: str | None = None
    timeout_seconds: int | None = None


@dataclass(frozen=True)
class GenerationResult:
    text: str
    model_id: str
    input_tokens: int = 0
    output_tokens: int = 0
    cached_tokens: int = 0


@dataclass(frozen=True)
class StreamChunk:
    delta_text: str
    is_final: bool = False


@dataclass(frozen=True)
class CachedBundleHandle:
    cache_name: str
    model_id: str
    expires_at: datetime
    token_count: int


@dataclass(frozen=True)
class ExtractedFigure:
    figure_id: str
    mime_type: str
    image_bytes: bytes
    page_number: int
    description: str = ""


@dataclass(frozen=True)
class OcrPageResult:
    page_number: int
    markdown: str
    figures: tuple[ExtractedFigure, ...] = ()


@dataclass(frozen=True)
class OcrDocumentResult:
    pages: tuple[OcrPageResult, ...]
    provider_model: str

    @property
    def full_markdown(self) -> str:
        return "\n\n".join(p.markdown for p in self.pages if p.markdown.strip())


@dataclass(frozen=True)
class TranscriptSegment:
    start_seconds: float
    end_seconds: float
    text: str


@dataclass(frozen=True)
class TranscriptionResult:
    full_text: str
    segments: tuple[TranscriptSegment, ...] = ()
    provider_model: str = ""


@dataclass(frozen=True)
class DialogueTurn:
    speaker: str
    text: str
    language_code: str = "fr"


@dataclass(frozen=True)
class ProgressiveBatchSpec:
    batch_index: int = 0
    batch_size: int = 5
    difficulty: DifficultyTier = DifficultyTier.MEDIUM
    excluded_concepts: tuple[str, ...] = field(default_factory=tuple)
