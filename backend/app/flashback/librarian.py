from __future__ import annotations

import json
import re
import unicodedata
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiProviderError,
    AiTaskKind,
    GenerationRequest,
    ModelRouter,
    VertexGenAiAdapter,
)
from app.flashback.config import AppSettings
from app.flashback.context_bundle import compile_theme_context_bundle, ensure_course_block_anchors
from app.flashback.dual_theme_linker import (
    attach_course_to_themes,
    infer_dual_themes_from_content,
    resolve_or_create_subject,
    resolve_or_create_theme,
)
from app.flashback.ingestion.editorial_html import compile_lossless_editorial_html
from app.flashback.pedagogical_prompts import TRIPLE_VERIFICATION_GENERATION_RULE
from app.scientific_diagrams_prompt import SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT
from app.flashback.models import (
    CitationAnchor,
    Course,
    CourseMode,
    CourseRevision,
    Subject,
    Theme,
    utc_now,
)
from app.flashback.models_learning import MemoSheet, ThemeTransversalLink
from app.flashback.zero_loss import estimate_token_count
from app.flashback.coverage_text import sample_text_evenly
from app.flashback.workshop_coverage import build_theme_coverage_context

_WORD_RE = re.compile(r"[a-zA-ZÀ-ÿ]{4,}")
_SUBJECT_COLORS = ("cobalt", "coral", "emerald", "amber", "iris", "rose")
_MATH_LATEX_RE = re.compile(
    r"\\(?:overrightarrow|vec|mathbb|frac|sqrt|sum|int|lim|sin|cos|tan|cdot|times|leq|geq|neq|forall|exists|in)\b"
)

# Catalogue canonique des matières préprogrammées (nom officiel, couleur, racines normalisées sans accent)
CANONICAL_DISCIPLINE_RULES: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    (
        "Mathématiques",
        "cobalt",
        (
            "mathematique",
            "maths",
            "vecteur",
            "translation",
            "geometrie",
            "parallelogramme",
            "colineaire",
            "coordonnee",
            "repere",
            "orthonorme",
            "abscisse",
            "ordonnee",
            "milieu",
            "norme",
            "produit scalaire",
            "trigonometrie",
            "cosinus",
            "sinus",
            "tangente",
            "theoreme",
            "pythagore",
            "thales",
            "corollaire",
            "lemme",
            "matrice",
            "determinant",
            "integrale",
            "primitive",
            "derivee",
            "differentielle",
            "suite",
            "convergence",
            "limite",
            "fonction",
            "polynome",
            "equation",
            "inequation",
            "logarithme",
            "exponentielle",
            "probabilite",
            "statistique",
            "variance",
            "ecart-type",
            "loi normale",
            "binomiale",
            "arithmetique",
            "nombre complexe",
            "espace vectoriel",
            "algebre",
            "analyse reelle",
            "cauchy",
            "banach",
            "bijection",
            "quadrilatere",
            "triangle",
            "homothetie",
            "symetrie",
        ),
    ),
    (
        "Physique & Ingénierie",
        "amber",
        (
            "physique",
            "mecanique",
            "cinematique",
            "dynamique",
            "newton",
            "force",
            "gravitation",
            "acceleration",
            "vitesse",
            "trajectoire",
            "energie",
            "energie cinetique",
            "energie potentielle",
            "travail",
            "puissance",
            "thermodynamique",
            "entropie",
            "enthalpie",
            "electromagnetisme",
            "champ magnetique",
            "champ electrique",
            "champ",
            "circuit",
            "resistance",
            "condensateur",
            "bobine",
            "tension",
            "intensite",
            "loi d'ohm",
            "optique",
            "lentille",
            "diffraction",
            "interference",
            "onde",
            "frequence",
            "longueur d'onde",
            "relativite",
            "quantique",
            "oscillateur",
            "pendule",
            "fluide",
            "pression",
            "archimede",
            "radioactivite",
            "nucleaire",
            "ingenierie",
        ),
    ),
    (
        "Chimie",
        "emerald",
        (
            "chimie",
            "atome",
            "molecule",
            "ion",
            "cation",
            "anion",
            "reaction chimique",
            "stoechiometrie",
            "mole",
            "molaire",
            "concentration",
            "acide",
            "base",
            "titrage",
            "dosage",
            "oxydoreduction",
            "oxydant",
            "reducteur",
            "tableau periodique",
            "liaison covalente",
            "chimie organique",
            "alcane",
            "alcene",
            "alcool",
            "ester",
            "acide carboxylique",
            "cinetique chimique",
            "catalyseur",
            "equilibre chimique",
            "solution aqueuse",
            "precipite",
        ),
    ),
    (
        "Informatique & Algorithmique",
        "iris",
        (
            "informatique",
            "algorithme",
            "algorithmique",
            "complexite",
            "structure de donnees",
            "arbre binaire",
            "graphe",
            "recursivite",
            "programmation",
            "python",
            "javascript",
            "typescript",
            "base de donnees",
            "requete sql",
            "reseau",
            "protocole",
            "tcp",
            "http",
            "systeme d'exploitation",
            "processus",
            "compilation",
            "automate",
            "cryptographie",
            "machine learning",
            "intelligence artificielle",
        ),
    ),
    (
        "Biologie & SVT",
        "emerald",
        (
            "biologie",
            "svt",
            "cellule",
            "adn",
            "arn",
            "gene",
            "genome",
            "chromosome",
            "mitose",
            "meiose",
            "proteine",
            "enzyme",
            "metabolisme",
            "photosynthese",
            "respiration cellulaire",
            "neurone",
            "synapse",
            "systeme nerveux",
            "immunite",
            "anticorps",
            "anatomie",
            "physiologie",
            "ecosysteme",
            "biodiversite",
            "geologie",
            "tectonique",
            "seisme",
            "volcan",
            "lithosphere",
            "evolution",
            "medecine",
        ),
    ),
    (
        "Histoire-Géographie",
        "amber",
        (
            "histoire",
            "geographie",
            "revolution francaise",
            "guerre mondiale",
            "guerre froide",
            "empire",
            "republique",
            "monarchie",
            "colonisation",
            "decolonisation",
            "moyen age",
            "antiquite",
            "renaissance",
            "traite de versailles",
            "mondialisation",
            "metropolisation",
            "demographie",
            "geopolitique",
            "urbanisation",
            "territoire",
        ),
    ),
    (
        "Français & Littérature",
        "rose",
        (
            "litterature",
            "roman",
            "poesie",
            "theatre",
            "tragedie",
            "comedie",
            "figure de style",
            "metaphore",
            "metonymie",
            "anaphore",
            "alexandrin",
            "sonnet",
            "narrateur",
            "dissertation",
            "commentaire compose",
            "romantisme",
            "realisme",
            "naturalisme",
            "humanisme",
            "baudelaire",
            "moliere",
            "balzac",
            "zola",
            "hugo",
        ),
    ),
    (
        "Philosophie",
        "iris",
        (
            "philosophie",
            "conscience",
            "inconscient",
            "liberte",
            "devoir",
            "morale",
            "ethique",
            "justice",
            "verite",
            "bonheur",
            "autrui",
            "existence",
            "essence",
            "metaphysique",
            "epistemologie",
            "kant",
            "platon",
            "aristote",
            "descartes",
            "nietzsche",
            "sartre",
            "spinoza",
            "hegel",
            "rousseau",
        ),
    ),
    (
        "Économie, Gestion & SES",
        "cobalt",
        (
            "economie",
            "macroeconomie",
            "microeconomie",
            "inflation",
            "chomage",
            "croissance economique",
            "offre et demande",
            "marche",
            "concurrence",
            "monopole",
            "politique monetaire",
            "banque centrale",
            "bilan comptable",
            "compte de resultat",
            "comptabilite",
            "tresorerie",
            "marketing",
            "sociologie",
            "stratification sociale",
            "mobilite sociale",
        ),
    ),
    (
        "Droit & Sciences Politiques",
        "rose",
        (
            "droit",
            "constitution",
            "jurisprudence",
            "contrat",
            "responsabilite civile",
            "droit penal",
            "droit administratif",
            "souverainete",
            "parlement",
            "separation des pouvoirs",
            "juridiction",
            "cour de cassation",
            "conseil constitutionnel",
            "code civil",
        ),
    ),
    (
        "Langues Vivantes",
        "coral",
        (
            "subjonctif",
            "vocabulaire",
            "grammaire",
            "conjugaison",
            "particule",
            "syntaxe",
            "traduction",
            "idiome",
            "preterit",
            "hiragana",
            "katakana",
            "kanji",
            "declinaison",
        ),
    ),
)

_CANONICAL_COLORS: dict[str, str] = {name: color for name, color, _ in CANONICAL_DISCIPLINE_RULES}

_SUBJECT_ALIASES: dict[str, str] = {
    "math": "Mathématiques",
    "maths": "Mathématiques",
    "mathematique": "Mathématiques",
    "mathematiques": "Mathématiques",
    "geometrie": "Mathématiques",
    "algebre": "Mathématiques",
    "analyse": "Mathématiques",
    "physique": "Physique & Ingénierie",
    "physique-chimie": "Physique & Ingénierie",
    "physique chimie": "Physique & Ingénierie",
    "mecanique": "Physique & Ingénierie",
    "chimie": "Chimie",
    "informatique": "Informatique & Algorithmique",
    "nsi": "Informatique & Algorithmique",
    "svt": "Biologie & SVT",
    "biologie": "Biologie & SVT",
    "biologie & medecine": "Biologie & SVT",
    "histoire": "Histoire-Géographie",
    "geographie": "Histoire-Géographie",
    "histoire-geographie": "Histoire-Géographie",
    "histoire geographie": "Histoire-Géographie",
    "francais": "Français & Littérature",
    "litterature": "Français & Littérature",
    "philo": "Philosophie",
    "philosophie": "Philosophie",
    "ses": "Économie, Gestion & SES",
    "economie": "Économie, Gestion & SES",
    "gestion": "Économie, Gestion & SES",
    "droit": "Droit & Sciences Politiques",
    "droit & sciences sociales": "Droit & Sciences Politiques",
    "langues": "Langues Vivantes",
    "langues vivantes": "Langues Vivantes",
}


def _strip_accents_lower(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")


def _normalize_canonical_subject(raw_subject: str, raw_color: str) -> tuple[str, str]:
    cleaned = raw_subject.strip()[:140]
    norm_key = _strip_accents_lower(cleaned)
    canonical = _SUBJECT_ALIASES.get(norm_key)
    if canonical is None:
        for name, _, _ in CANONICAL_DISCIPLINE_RULES:
            if _strip_accents_lower(name) == norm_key:
                canonical = name
                break
    final_name = canonical or cleaned
    if final_name in _CANONICAL_COLORS:
        return final_name, _CANONICAL_COLORS[final_name]
    final_color = raw_color if raw_color in _SUBJECT_COLORS else "cobalt"
    return final_name, final_color


def _infer_subject_fallback_from_text(
    *,
    title: str,
    ocr_markdown: str,
    course_mode: str,
    target_language: str | None,
) -> tuple[str, str, str]:
    if course_mode == CourseMode.LANGUAGE.value:
        lang_upper = (target_language or "Langue").upper()
        return (f"Langue ({lang_upper})", "coral", title[:120] or f"Cours de {lang_upper}")

    norm_title = _strip_accents_lower(title)
    norm_body = _strip_accents_lower(sample_text_evenly(ocr_markdown, 6000))
    scores: dict[str, int] = {}

    for subj_name, _, keywords in CANONICAL_DISCIPLINE_RULES:
        score = 0
        for kw in keywords:
            if kw in norm_title:
                score += 3
            if kw in norm_body:
                score += 1
        scores[subj_name] = score

    # Bonus LaTeX mathématique si présence de notations vectorielles / analytiques sans dominante physique/chimie
    math_latex_hits = len(_MATH_LATEX_RE.findall(sample_text_evenly(ocr_markdown, 6000)))
    if math_latex_hits >= 2:
        scores["Mathématiques"] = scores.get("Mathématiques", 0) + min(4, math_latex_hits)

    best_name = "Culture & Études Générales"
    best_color = "cobalt"
    best_score = 0
    for subj_name, color, _ in CANONICAL_DISCIPLINE_RULES:
        sc = scores.get(subj_name, 0)
        if sc > best_score:
            best_score = sc
            best_name = subj_name
            best_color = color

    return (best_name, best_color, title[:120] or "Nouveau Thème")


def infer_taxonomy_from_content(
    *,
    title: str,
    ocr_markdown: str,
    course_mode: str,
    target_language: str | None,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> tuple[str, str, str]:
    """Détecte automatiquement (Matière, Couleur, Thème) à partir du contenu extrait par l'OCR."""
    subj_name, color_tok, suggested_theme_title = _infer_subject_fallback_from_text(
        title=title,
        ocr_markdown=ocr_markdown,
        course_mode=course_mode,
        target_language=target_language,
    )

    if not settings.demo_mode:
        router = ModelRouter(settings)
        route = router.route(task=AiTaskKind.TAXONOMY_AND_DRILL)
        allowed_subjects = ", ".join(name for name, _, _ in CANONICAL_DISCIPLINE_RULES)
        prompt = (
            f"Titre du document : {title}\nExtrait OCR :\n{sample_text_evenly(ocr_markdown, 4000)}\n\n"
            "Classe ce cours avec précision. Choisis PRIORITAIREMENT `subject` parmi cette liste officielle "
            f": [{allowed_subjects}]. N'utilise 'Culture & Études Générales' qu'en tout dernier recours si aucune "
            "matière disciplinaire ne correspond.\n"
            'Réponds en JSON strict : {"subject": "...", "color_token": "cobalt|coral|emerald|amber|iris|rose", "theme": "..."}.'
        )
        try:
            gen = vertex.generate_text(
                GenerationRequest(prompt=prompt, response_mime_type="application/json"),
                route,
            )
            parsed = json.loads(gen.text)
            if isinstance(parsed, dict) and parsed.get("subject") and parsed.get("theme"):
                raw_subj = str(parsed["subject"])
                raw_color = str(parsed.get("color_token") or "cobalt")
                subj_name, color_tok = _normalize_canonical_subject(raw_subj, raw_color)
                suggested_theme_title = str(parsed["theme"])[:180]
        except (AiProviderError, json.JSONDecodeError, ValueError):
            pass

    return (subj_name, color_tok, suggested_theme_title)


def auto_organize_course_taxonomy(
    db: Session,
    *,
    user_id: str,
    course_id: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> dict[str, Any]:
    """Agent Bibliothécaire : classe un cours (Matière > Thème) sans toucher aux dossiers verrouillés
    et détecte les liens transversaux inter-disciplines.
    """
    course = db.execute(
        select(Course).where(
            Course.id == course_id,
            Course.user_id == user_id,
            Course.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if course is None:
        raise ValueError("Cours introuvable.")

    current_theme = db.get(Theme, course.theme_id)
    existing_theme_titles = [
        t
        for t in db.execute(
            select(Theme.title).where(
                Theme.user_id == user_id,
                Theme.deleted_at.is_(None),
            )
        ).scalars()
    ]
    is_locked = current_theme is not None and current_theme.is_locked_by_user
    subj_name, color_tok, suggested_themes = infer_dual_themes_from_content(
        title=course.title,
        ocr_markdown=course.ocr_markdown,
        course_mode=course.course_mode,
        target_language=course.target_language,
        settings=settings,
        vertex=vertex,
        existing_theme_titles=existing_theme_titles,
        fixed_primary_theme=current_theme.title if is_locked else None,
    )
    primary_theme_title = suggested_themes[0]
    secondary_theme_title = suggested_themes[1]

    moved = False
    target_theme_id = course.theme_id
    target_subject_id: str | None = current_theme.subject_id if current_theme is not None else None

    if not is_locked:
        subj = resolve_or_create_subject(
            db, user_id=user_id, name=subj_name, color_token=color_tok
        )
        target_subject_id = subj.id
        dest_theme = resolve_or_create_theme(
            db,
            user_id=user_id,
            subject_id=subj.id,
            title=primary_theme_title,
            course_mode=course.course_mode,
            native_language=course.native_language,
            target_language=course.target_language,
        )

        if dest_theme.id != course.theme_id:
            course.theme_id = dest_theme.id
            for anc in db.execute(
                select(CitationAnchor).where(CitationAnchor.course_id == course.id)
            ).scalars():
                anc.theme_id = dest_theme.id
            target_theme_id = dest_theme.id
            moved = True
            db.flush()

    if target_subject_id is None:
        subj = resolve_or_create_subject(
            db, user_id=user_id, name=subj_name, color_token=color_tok
        )
        target_subject_id = subj.id

    secondary_theme = resolve_or_create_theme(
        db,
        user_id=user_id,
        subject_id=target_subject_id,
        title=secondary_theme_title,
        course_mode=course.course_mode,
        native_language=course.native_language,
        target_language=course.target_language,
    )
    linked_theme_ids = attach_course_to_themes(
        db,
        user_id=user_id,
        course=course,
        primary_theme_id=target_theme_id,
        secondary_theme_ids=[secondary_theme.id],
    )

    my_terms = {w.casefold() for w in _WORD_RE.findall(sample_text_evenly(course.ocr_markdown, 6000))}
    other_courses = (
        db.execute(
            select(Course).where(
                Course.user_id == user_id,
                Course.theme_id != target_theme_id,
                Course.deleted_at.is_(None),
            )
        )
        .scalars()
        .all()
    )

    created_links: list[dict[str, str]] = []
    seen_targets: set[str] = set()
    stop_words = {"dans", "avec", "pour", "cette", "sont", "plus", "cours", "chapitre", "section"}
    for other in other_courses:
        if other.theme_id in seen_targets:
            continue
        other_terms = {w.casefold() for w in _WORD_RE.findall(sample_text_evenly(other.ocr_markdown, 6000))}
        shared = sorted((my_terms & other_terms) - stop_words)
        if len(shared) >= 2:
            seen_targets.add(other.theme_id)
            summary = f"Notions transversales partagées : {', '.join(shared[:4])}"
            link = ThemeTransversalLink(
                user_id=user_id,
                source_theme_id=target_theme_id,
                target_theme_id=other.theme_id,
                relation_summary=summary[:320],
            )
            db.add(link)
            created_links.append({"target_theme_id": other.theme_id, "summary": summary})

    db.flush()
    return {
        "course_id": course.id,
        "theme_id": target_theme_id,
        "linked_theme_ids": linked_theme_ids,
        "subject_name": subj_name,
        "moved": moved,
        "transversal_links": created_links,
    }


def generate_theme_memo_sheet(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> MemoSheet:
    """Extrait une Fiche Mémo haute densité adaptée au CourseMode (disciplinaire vs langue)."""
    bundle = compile_theme_context_bundle(
        db,
        user_id=user_id,
        theme_id=theme_id,
        settings=settings,
    )
    is_lang = bundle.course_mode == CourseMode.LANGUAGE.value

    if is_lang:
        section_spec = (
            f"1. Vocabulaire incontournable ({bundle.native_language} ↔ {bundle.target_language}) avec [CODE]\n"
            "2. Règles de grammaire & structures clés avec [CODE]\n"
            "3. Expressions idiomatiques & faux-amis à éviter avec [CODE]"
        )
    else:
        section_spec = (
            "1. Définitions strictes à connaître par cœur avec [CODE]\n"
            "2. Théorèmes, Formules & Propriétés clés (LaTeX) avec [CODE]\n"
            "3. Dates, repères & pièges classiques d'examen avec [CODE]"
        )

    memo_md = ""
    highlights: list[dict[str, Any]] = []

    if not settings.demo_mode:
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.MEMO_AND_STYLED_HTML,
            course_mode=CourseMode(bundle.course_mode),
            context_tokens=bundle.total_tokens,
        )
        memo_ctx = build_theme_coverage_context(
            db, user_id=user_id, theme_id=theme_id, bundle=bundle, max_chars=120_000
        ).context_markdown
        prompt = (
            f"À partir EXCLUSIVEMENT du cours intégral du thème « {bundle.theme_title} », "
            f"rédige une Fiche Mémo Haute Densité structurée selon :\n{section_spec}\n\n"
            f"SCHÉMAS VECTORIELS : inclus 1 à 2 blocs clôturés `clair-*` si le cours est scientifique/visuel.\n"
            f"{SCIENTIFIC_DIAGRAMS_COMPACT_PROMPT.replace(' ; Exercices interactifs : ```clair-exercise', '')}\n"
            f"{TRIPLE_VERIFICATION_GENERATION_RULE}\n\n"
            f"Contexte :\n{memo_ctx}"
        )
        try:
            gen = vertex.generate_text(
                GenerationRequest(
                    prompt=prompt,
                    cached_content_name=bundle.cached_content_name,
                ),
                route,
            )
            memo_md = gen.text.strip()
        except AiProviderError:
            memo_md = ""

    if not memo_md:
        header = (
            f"# Fiche Mémo Bilingue — {bundle.theme_title} ({bundle.native_language} → {bundle.target_language})"
            if is_lang
            else f"# Fiche Mémo Express — {bundle.theme_title}"
        )
        bullets: list[str] = []
        for code, anc in list(bundle.anchors_by_code.items())[:16]:
            first_line = anc.verbatim_excerpt.splitlines()[0].strip() if anc.verbatim_excerpt else ""
            if first_line:
                bullets.append(f"- **[{code}]** {first_line[:240]}")
                highlights.append({"anchor_code": code, "point": first_line[:200]})
        memo_md = (
            header
            + "\n\n"
            + ("\n".join(bullets) or "- Ajoute un premier cours pour extraire les incontournables.")
        )

    existing = (
        db.execute(
            select(MemoSheet).where(
                MemoSheet.user_id == user_id,
                MemoSheet.theme_id == theme_id,
                MemoSheet.title != "__mindmap__",
            )
        )
        .scalars()
        .first()
    )
    if existing is None:
        existing = MemoSheet(
            user_id=user_id,
            theme_id=theme_id,
            title=f"Fiche Mémo — {bundle.theme_title}"[:200],
            course_mode=bundle.course_mode,
            content_markdown=memo_md,
            highlights_json=highlights,
            bundle_sha256=bundle.bundle_sha256,
        )
        db.add(existing)
    else:
        existing.content_markdown = memo_md
        existing.highlights_json = highlights
        existing.bundle_sha256 = bundle.bundle_sha256
        existing.updated_at = utc_now()
    db.flush()
    return existing


def generate_tailored_course(
    db: Session,
    *,
    user_id: str,
    theme_id: str,
    title: str,
    instruction: str,
    settings: AppSettings,
    vertex: VertexGenAiAdapter,
) -> Course:
    """Génère un support de cours inédit et structuré prêt immédiatement pour les quiz/chats."""
    theme = db.execute(
        select(Theme).where(
            Theme.id == theme_id,
            Theme.user_id == user_id,
            Theme.deleted_at.is_(None),
        )
    ).scalar_one_or_none()
    if theme is None:
        raise ValueError("Thème introuvable.")

    bundle = compile_theme_context_bundle(
        db,
        user_id=user_id,
        theme_id=theme_id,
        settings=settings,
    )

    generated_md = ""
    if not settings.demo_mode:
        router = ModelRouter(settings)
        route = router.route(
            task=AiTaskKind.MEMO_AND_STYLED_HTML,
            course_mode=CourseMode(theme.course_mode),
            context_tokens=bundle.total_tokens,
        )
        lang_clause = (
            f"Cours de langue bilingue ({theme.native_language} + {theme.target_language})."
            if theme.course_mode == CourseMode.LANGUAGE.value
            else f"Cours rédigé en {theme.native_language}."
        )
        sources_ctx = build_theme_coverage_context(
            db, user_id=user_id, theme_id=theme_id, bundle=bundle, max_chars=80_000
        ).context_markdown
        prompt = (
            f"{lang_clause}\nConsigne de l'élève : {instruction}\n"
            f"Sources existantes du thème :\n{sources_ctx}\n\n"
            f"Rédige un cours complet, clair et structuré intitulé « {title} » en Markdown + LaTeX."
        )
        try:
            gen = vertex.generate_text(GenerationRequest(prompt=prompt), route)
            generated_md = gen.text.strip()
        except AiProviderError:
            generated_md = ""

    if not generated_md:
        if theme.course_mode == CourseMode.LANGUAGE.value:
            generated_md = (
                f"# {title}\n\n"
                f"> Vocabulaire ({theme.native_language} → {theme.target_language}) : Support généré selon « {instruction} ».\n\n"
                "## 1. Structures essentielles\n\n"
                "| Expression | Usage en contexte |\n| --- | --- |\n| Exemple clé | Application directe |\n\n"
                "## 2. Points de vigilance & mise en pratique\n\n"
                "Synthèse prête pour l'interrogation active (Flashcards FSRS, Quiz 5x5 et Personas)."
            )
        else:
            generated_md = (
                f"# {title}\n\n"
                f"> Définition : Support structuré sur mesure répondant à « {instruction} ».\n\n"
                "## 1. Concepts fondamentaux\n\n"
                "Exposé progressif des notions essentielles et propriétés associées.\n\n"
                "## 2. Synthèse & Application\n\n"
                "Support immédiatement indexé dans le dossier intégral du thème."
            )

    styled_html = compile_lossless_editorial_html(title=title, ocr_markdown=generated_md)
    course = Course(
        user_id=user_id,
        theme_id=theme_id,
        source_id=None,
        title=title[:240],
        course_mode=theme.course_mode,
        native_language=theme.native_language,
        target_language=theme.target_language,
        ocr_markdown=generated_md,
        styled_html=styled_html,
        token_estimate=estimate_token_count(generated_md),
        version=1,
    )
    db.add(course)
    db.flush()

    ensure_course_block_anchors(db, course=course)
    db.add(
        CourseRevision(
            user_id=user_id,
            course_id=course.id,
            revision_number=1,
            ocr_markdown=generated_md,
            styled_html=styled_html,
            change_reason="custom_course_generated",
        )
    )
    theme.bundle_sha256 = None
    theme.updated_at = utc_now()
    db.flush()
    return course
