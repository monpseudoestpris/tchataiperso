"""Options typées et unifiées pour la génération de pages HTML clAIr Pages.

Source de vérité unique remplaçant la duplication des 25+ paramètres positionnels/nommés
entre `page_service.create_draft_web_page` et `page_generator.generate_page_html`.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class PageGenerationOptions:
    """Configuration immuable de mise en page, style et enrichissement d'une page clAIr."""

    page_type: str = "auto"
    target_audience: str = "general"
    editorial_tone: str = "auto"
    format_priorities: tuple[str, ...] = ()
    mandatory_sections: tuple[str, ...] = ()
    author_persona: str | None = None
    visual_description: str | None = None
    creative_freedom: str = "balanced"
    orientation: str = "portrait"
    layout_style: str = "auto"
    text_density: int = 5
    interactivity: str = "auto"
    include_quiz: bool = False
    include_svg: bool = True
    theme_palette: str = "editorial_warm"
    visual_style: str = "auto"
    animation_engine: str = "auto"
    font_family: str = "auto"
    text_effects: tuple[str, ...] = ()
    selected_topics: tuple[dict[str, Any], ...] = ()
    web_search: bool = True

    def to_generator_kwargs(self) -> dict[str, Any]:
        """Convertit les options en dictionnaire d'arguments compatibles avec `generate_page_html`."""
        return {
            "page_type": self.page_type,
            "target_audience": self.target_audience,
            "editorial_tone": self.editorial_tone,
            "format_priorities": list(self.format_priorities) or None,
            "mandatory_sections": list(self.mandatory_sections) or None,
            "author_persona": self.author_persona,
            "visual_description": self.visual_description,
            "creative_freedom": self.creative_freedom,
            "orientation": self.orientation,
            "layout_style": self.layout_style,
            "text_density": self.text_density,
            "interactivity": self.interactivity,
            "include_quiz": self.include_quiz,
            "include_svg": self.include_svg,
            "theme_palette": self.theme_palette,
            "visual_style": self.visual_style,
            "animation_engine": self.animation_engine,
            "font_family": self.font_family,
            "text_effects": list(self.text_effects) or None,
            "selected_topics": list(self.selected_topics) or None,
            "web_search": self.web_search,
        }


DEFAULT_PAGE_OPTIONS = PageGenerationOptions()
