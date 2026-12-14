from __future__ import annotations

from app.flashback.pedagogical_prompts import (
    LATEX_RULES_JSON,
    TRIPLE_VALIDATION_CALCUL,
    UNIVERSAL_AUTONOMY_AND_UTILITY_RULE,
)

# =============================================================================
# PROMPTS SLIDES PORTÉS DEPUIS flash/backend/app/Agents/prompts.py
# - Mode NotebookLM : Plan structuré Gemini + Infographie 16:9 Nano Banana Pro
# - Mode Texte : Fiches synthétiques autonomes Markdown + LaTeX
# =============================================================================

_COMMON_SLIDE_IMAGE_RULES = (
    "COMMON REQUIREMENTS FOR ALL STYLES: front-facing, full-slide 16:9. "
    "Typography is PRINTED, bold, crisp high-contrast sans-serif (or ultra-legible neat chalk lettering for chalkboard), "
    "never messy illegible handwriting. "
    "Place a clear large title across the top, then a visual explanation with clearly associated text blocks. "
    "Choose a network, comparison, sequence, annotated drawing, geometric diagram, split board, or visual metaphor "
    "according to the content; vary layouts across slides so the deck feels original and alive. "
    "SAFE MARGINS: keep at least 8% clean breathing margin on all 4 edges (top, bottom, left, right) so NO text or "
    "diagram is ever clipped at the bottom or sides. Text must be large enough to read on a slide, fit inside each "
    "text box with generous padding, and never overlap, truncate, or be crossed by arrows, drawings, tape or pins. "
    "EXACT SPELLING: copy every supplied word, accent (é, è, ê, à, ç, ô, û), number, and superscript (², ³, ⁵) "
    "LETTER BY LETTER with ZERO typos, ZERO doubled letters, ZERO invented words, and ZERO dropped letters. "
    "Use only the supplied title and exact text blocks; explain through their spatial relationships, "
    "not extra invented prose. CONTENT COMPLETENESS: create exactly one fully populated visual group per supplied "
    "content item. Never draw blank paper labels, empty sticky notes, unfinished columns, or placeholders. "
    "No tiny background document text, watermarks, logos, or application chrome.\n\n"
)

SLIDE_VISUAL_STYLE_PRESETS: dict[str, str] = {
    "auto": (
        "ADAPTIVE ORIGINAL ART DIRECTION: pick the most original, memorable, subject-authentic educational aesthetic "
        "for this specific lesson and slide (for example: classic dark green/slate classroom chalkboard with colored chalk "
        "diagrams for maths/physics; crisp whiteboard covered with colorful pastel Post-it sticky notes and marker arrows "
        "for methods/synthesis; illustrated study notebook on light graph paper with taped paper slips and highlighter "
        "accents; architectural blueprint with crisp geometric diagrams; or museum-grade illustrated editorial poster "
        "for history/sciences). Be creative, varied, and pedagogically vivid.\n"
    ),
    "chalkboard": (
        "ART DIRECTION — CLASSROOM CHALKBOARD: authentic dark slate-green or charcoal school blackboard, front-facing 16:9. "
        "Crisp white, soft yellow, sky-blue, and coral chalk diagrams, geometric vectors, boxed key formulas, and clean "
        "chalk arrows. Subtle chalk dust texture and warm wooden frame edge accents without distracting clutter. "
        "Ultra-legible bold printed chalk-style typography with high contrast against the dark board.\n"
    ),
    "postit_board": (
        "ART DIRECTION — POST-IT STUDY WALL & WHITEBOARD: bright clean studio whiteboard or light cork-and-grid pinboard, "
        "front-facing 16:9. Organize each supplied text block onto vibrant, cleanly angled pastel Post-it sticky notes "
        "(sunny yellow, mint green, soft coral, sky blue, lavender) and taped index cards with soft drop shadows. "
        "Connect ideas with crisp colored marker arrows, small sketched diagrams, and subtle highlighter underlines.\n"
    ),
    "notebook": (
        "ART DIRECTION — ILLUSTRATED STUDY NOTEBOOK: white or very light gray graph paper with a subtle square grid, "
        "front-facing 16:9. Fine graphite pencil diagrams with clean geometry, layered white paper labels attached with "
        "discreet masking tape or pins, red ink arrows showing relationships, and pink/yellow highlighter accents.\n"
    ),
    "blueprint": (
        "ART DIRECTION — SCIENTIFIC BLUEPRINT & LAB SHEET: crisp deep-cobalt or clean ivory technical blueprint aesthetic, "
        "front-facing 16:9. Precision drafting grid, sharp white/cyan or ink-blue geometric vector diagrams, callout boxes "
        "with fine leader lines, clean tabular badges, and high-contrast Swiss engineering typography.\n"
    ),
    "editorial": (
        "ART DIRECTION — MUSEUM EDITORIAL INFOGRAPHIC: warm archival cream poster layout, front-facing 16:9. "
        "Bold editorial serif/sans-serif hierarchy, refined color-blocked cards (terracotta, deep navy, ochre, sage), "
        "clean bespoke flat-ink illustrations or annotated diagrams, generous whitespace, magazine-quality polish.\n"
    ),
}


def resolve_slide_art_direction(*, visual_style: str = "auto", custom_style_prompt: str = "") -> str:
    """Résout la direction artistique Nano Banana (preset choisi + consigne libre éventuelle)."""
    preset_key = (visual_style or "auto").strip().lower()
    base = SLIDE_VISUAL_STYLE_PRESETS.get(preset_key, SLIDE_VISUAL_STYLE_PRESETS["auto"])
    custom = " ".join((custom_style_prompt or "").split()).strip()[:400]
    if custom:
        return (
            f"USER CUSTOM VISUAL STYLE (HIGHEST PRIORITY — FOLLOW THIS LOOK): {custom}\n"
            f"COMPLEMENTARY BASE GUIDANCE: {base}"
            f"{_COMMON_SLIDE_IMAGE_RULES}"
        )
    return f"{base}{_COMMON_SLIDE_IMAGE_RULES}"


def build_notebooklm_slides_plan_prompt(
    *,
    theme_title: str,
    target_count: int,
    language: str,
    clean_course_markdown: str,
    include_plan_slide: bool = True,
) -> str:
    """Construit le prompt de planification des slides NotebookLM."""
    first_slide_rule = (
        "1. PREMIÈRE SLIDE OBLIGATOIRE (PLAN & VUE D'ENSEMBLE) : le premier objet présente TOUJOURS le thème et le plan "
        "du diaporama. Son 'title' nomme précisément le thème (jamais « Introduction » ni « Plan » ni « Point clé #1 »). "
        "Ses 'key_labels' contiennent un bloc « Thème : ... », un bloc « Objectif : ... », puis 2 à 5 parties numérotées "
        "correspondant exactement aux grandes sections développées dans les slides suivantes dans le même ordre.\n"
        if include_plan_slide
        else "1. CONTINUITÉ DIRECTE (PAS DE SLIDE DE PLAN) : ces slides poursuivent une présentation déjà commencée. "
        "Ne génère AUCUNE slide de titre, d'introduction ni de plan : attaque directement le premier concept clé de ce bloc.\n"
    )
    return (
        "Tu es Directeur Artistique, Expert en Ingénierie Pédagogique et Rédacteur Senior spécialisé en micro-learning.\n"
        f"Thème : {theme_title} · Langue : {language} EXCLUSIVEMENT · Nombre EXACT de slides : {target_count}.\n"
        "Mission : structurer le cours fourni en une série de slides infographiques optimisées pour l'apprentissage visuel.\n"
        "Chaque slide doit enseigner UNE idée précise et mémorisable, pas seulement décorer un résumé.\n\n"
        "DIRECTIVES DE STRUCTURE :\n"
        f"{first_slide_rule}"
        "2. CONCEPT UNIQUE (SLIDES SUIVANTES) : chaque slide introduit UN seul concept clé, lié logiquement au précédent. "
        "Titre court et accrocheur (4 à 9 mots, jamais « Point clé #N » ni « Définition »).\n"
        "3. AUTO-SUFFISANCE & ZÉRO BLANC À REMPLIR : aucun texte tronqué, aucune case vide, aucun « ____ », aucun "
        "bandeau OCR (« COURS », « Kartable ») ni code d'ancre dans le texte visible.\n\n"
        f"{UNIVERSAL_AUTONOMY_AND_UTILITY_RULE}\n\n"
        f"{TRIPLE_VALIDATION_CALCUL}\n\n"
        "POUR CHAQUE SLIDE, GÉNÈRE EXACTEMENT CES 5 CHAMPS :\n"
        f"- 'title' (string) : titre court (4-9 mots) en {language}, spécifique et accrocheur.\n"
        f"- 'summary' (string) : narration orale fluide de 35 à 75 mots en {language} qui explique le POURQUOI "
        "et le COMMENT, avec un exemple concret tangible (introduit par « Par exemple ») à partir de la slide 2. "
        "Ton oral pédagogique, SANS Markdown, SANS liste à puces, SANS retour à la ligne.\n"
        "- 'key_labels' (array de 3 à 5 strings) : blocs textuels EXACTS et CONCIS qui apparaîtront ÉCRITS dans l'infographie. "
        "Format strict : « Intitulé : explication très courte ou formule en Unicode propre » (max 12 mots par bloc, "
        "30-55 mots au total pour garantir une lisibilité parfaite sans faute d'orthographe ; utilise les exposants "
        "Unicode 1s² 2s² 2p⁵, 10⁻¹⁹, ×, → au lieu de LaTeX brut ou de '1s2'). Orthographe et accents irréprochables.\n"
        "- 'concrete_example' (string) : guide de composition visuelle en 1 à 3 phrases courtes (qui ne sera PAS écrit "
        "dans l'image) décrivant le schéma/dessin principal, la disposition des blocs key_labels et leurs relations.\n"
        "- 'anchor_code' (string) : code d'ancre source correspondant si présent, sinon chaîne vide.\n\n"
        'Réponds UNIQUEMENT en JSON strict : {"slides": [{"title": "...", "summary": "...", '
        '"key_labels": ["Intitulé : explication..."], "concrete_example": "...", "anchor_code": ""}]}\n\n'
        f"--- SOURCE DU COURS ---\n{clean_course_markdown}\n--- FIN SOURCE ---"
    )


def build_banana_pro_slide_image_prompt(
    *,
    title: str,
    summary: str,
    key_labels: list[str],
    concrete_example: str,
    language: str,
    visual_style: str = "auto",
    custom_style_prompt: str = "",
) -> str:
    """Construit le prompt image 16:9 pour Google Nano Banana avec variation de style."""
    labels_joined = "\n".join(f"- {lbl}" for lbl in key_labels if lbl.strip())
    example_line = (
        f"\nVisual composition guide (do NOT print as text): {concrete_example}"
        if concrete_example
        else ""
    )
    text_block = (
        f"EXACT TEXT BLOCKS TO RENDER IN {language.upper()} (render every item once, verbatim, with exact accents):\n"
        f"TITLE: {title}\n"
        f"{labels_joined}"
    )
    art_direction = resolve_slide_art_direction(
        visual_style=visual_style,
        custom_style_prompt=custom_style_prompt,
    )
    return (
        f"Create a CLEAR, ORIGINAL, and PEDAGOGICAL illustrated study slide in {language} about: {title}\n\n"
        f"CONCEPT TO ILLUSTRATE (context only, do NOT print this whole paragraph):\n{summary}"
        f"{example_line}\n\n"
        f"{art_direction}"
        f"{text_block}\n\n"
        "Render every supplied text block exactly once, grouping related headings and explanations cleanly. "
        "Visual clarity, clean diagrams/vectors/graphs, and spelling accuracy take precedence over decoration."
    )


def build_text_slides_plan_prompt(
    *,
    theme_title: str,
    target_count: int,
    language: str,
    clean_course_markdown: str,
) -> str:
    """Construit le prompt Mode Texte Structuré."""
    return (
        "Tu es un Expert en Ingénierie Pédagogique et Didactique.\n"
        f"Thème : {theme_title} · Langue : {language} · Nombre EXACT de slides : {target_count}.\n"
        "Ces slides sont des supports de synthèse écrits à parcourir du regard, autonomes et rigoureux.\n\n"
        "RÈGLES DE STRUCTURE (slides RICHES et bien remplies, jamais 3 puces maigres) :\n"
        "1. SLIDE 1 = PLAN & VUE D'ENSEMBLE du thème (kind='overview' : titre nommant le thème, objectif + grandes parties).\n"
        "2. SLIDES 2 À N = 1 concept unique par slide, titre spécifique 3 à 8 mots (jamais « Point clé #N »).\n"
        "3. 'kind' : nature de la slide parmi overview | concept | definition | method | comparison | example | synthesis "
        "(la dernière slide d'une présentation complète est une 'synthesis').\n"
        "4. 'bullets' : 5 à 7 puces au format « **Mot-clé** : définition, règle, condition, étape ou formule exacte "
        "en LaTeX `$...$` » (8 à 20 mots par puce, 70 à 120 mots au total).\n"
        "5. 'visual_callout' : la formule centrale, la règle encadrée ou le théorème clé de la slide (1 à 2 lignes).\n"
        "6. 'example' : un exemple concret ou mini-exercice résolu 100 % complet (données + résultat), 1 à 3 phrases.\n"
        "7. 'pitfall' : l'erreur fréquente ou le piège à éviter sur ce concept (1 phrase). Vide pour la slide de plan.\n"
        "8. 'takeaway' : la phrase à retenir, courte et mémorable (≤ 20 mots).\n"
        "9. 'speaker_notes' : 2 à 3 phrases orales fluides expliquant la slide à voix haute (SANS Markdown ni liste).\n"
        "10. AUTO-SUFFISANCE & ZÉRO BLANC À REMPLIR : jamais « ____ », jamais « x = ? », jamais de bandeau OCR « COURS ».\n\n"
        f"{UNIVERSAL_AUTONOMY_AND_UTILITY_RULE}\n\n"
        f"{TRIPLE_VALIDATION_CALCUL}\n\n"
        f"{LATEX_RULES_JSON}\n\n"
        'Réponds UNIQUEMENT en JSON strict : {"slides": [{"title": "...", "kind": "concept", "bullets": ["**Notion** : ..."], '
        '"visual_callout": "...", "example": "...", "pitfall": "...", "takeaway": "...", "speaker_notes": "...", "anchor_code": ""}]}\n\n'
        f"--- SOURCE DU COURS ---\n{clean_course_markdown}\n--- FIN SOURCE ---"
    )
