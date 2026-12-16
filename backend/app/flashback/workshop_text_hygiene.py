from __future__ import annotations

import re
from typing import Any

# Codes d'ancres internes générés par l'ingestion/bundle : [S01-P01], [C9F1A2B3-B01], [S1B398F4F-F01], etc.
_ANCHOR_BRACKET_RE = re.compile(r"\[[A-Z0-9]{2,14}-[A-Z0-9_]{2,14}\]")

# Mentions de sources ajoutées en fin ou milieu de phrase : *(Source : [S01-P01])*, (Source : p. 3), etc.
_SOURCE_TAIL_RE = re.compile(
    r"\s*\*?\(\s*(?:source|réf\.?|ref\.?|voir|cf\.?)\s*:?[^)]*\)\*?",
    re.IGNORECASE,
)

# Queue de description de schéma fusionnée dans une ligne ou un choix existant :
# ex. « ... vecteur $\overrightarrow{AB}$. [Description du schéma S1B398F4F-F01] Observation visuelle : ... »
_INLINE_FIGURE_DESC_TAIL_RE = re.compile(
    r"\s*(?:>\s*)?(?:\*\*)?\[?Description\s+du\s+sch[eé]ma[^\]]*\]?(?:\*\*)?.*$",
    re.IGNORECASE | re.DOTALL,
)
_INLINE_OBSERVATION_TAIL_RE = re.compile(
    r"\s*(?:\*\*)?(?:Observation\s+visuelle|Int[eé]r[êe]t\s+p[eé]dagogique)\s*:(?:\*\*)?.*$",
    re.IGNORECASE | re.DOTALL,
)

# Bandeaux d'en-tête OCR récurrents de manuels/fiches (ex. « COURS Les vecteurs Kartable »)
_OCR_BANNER_PREFIX_RE = re.compile(
    r"^\s*COURS\s+(?:[A-ZÀ-Ýa-zà-ÿ0-9'’_-]+\s+){1,6}?(?:Kartable|SchoolMouv|Maxicours|Lumni|Annales)?\s*"
    r"(?=(?:D[EÉ]FINITION|PROPRI[EÉ]T[EÉ]|TH[EÉ]OR[EÈ]ME|COROLLAIRE|LEMME|M[EÉ]THODE|EXEMPLE|REMARQUE|Soient|Soit|On\s+appelle|Un\s+|Une\s+|Le\s+|La\s+|Les\s+|Deux\s+|Tout\s+|Dans\s+))",
)
_OCR_PURE_BANNER_LINE_RE = re.compile(
    r"^\s*COURS\s+.{2,70}?(?:\bKartable\b|\bSchoolMouv\b|\bMaxicours\b|\bLumni\b)\s*$",
    re.IGNORECASE,
)
_LEADING_SEMANTIC_TAG_RE = re.compile(
    r"^\s*(?:D[EÉ]FINITION|PROPRI[EÉ]T[EÉ]|TH[EÉ]OR[EÈ]ME|COROLLAIRE|LEMME|REMARQUE)\s*[:—-]?\s+(?=[A-ZÀ-Ý])",
)

# Préfixes méta introduisant inutilement « D'après le cours : », « Selon le document, », etc.
_LEADING_COURSE_REF_RE = re.compile(
    r"^\s*(?:d['’]apr[eè]s|selon|dans|conform[eé]ment\s+(?:au|à\s+la)|suivant)\s+"
    r"(?:le\s+cours|ce\s+cours|ton\s+cours|votre\s+cours|le\s+document|le\s+support|le\s+chapitre|"
    r"le\s+polycopi[eé]|la\s+page\s+\d+|le\s+paragraphe\s+\d+|la\s+section\s+[^\s,:;]+)"
    r"(?:\s*\[[^\]]+\])?\s*[,:;—–-]*\s*",
    re.IGNORECASE,
)

# Segments incises du type « d'après le cours », « selon le cours », « conforme au cours »
_INLINE_COURSE_CLAUSES: tuple[tuple[re.Pattern[str], str], ...] = (
    (
        re.compile(
            r"\s*,?\s*(?:d['’]apr[eè]s|selon)\s+(?:le|ce|ton|votre)\s+"
            r"(?:cours|document|chapitre|polycopi[eé]|support)(?:\s*\([^)]*\))?\s*,?",
            re.IGNORECASE,
        ),
        " ",
    ),
    (
        re.compile(
            r"\bconforme\s+au\s+cours\b",
            re.IGNORECASE,
        ),
        "exact",
    ),
    (
        re.compile(
            r"\b(?:vue?s?|étudiée?s?|présentée?s?|donnée?s?|mentionnée?s?|citée?s?)\s+dans\s+"
            r"(?:le|ce)\s+(?:cours|document|chapitre|support)\b",
            re.IGNORECASE,
        ),
        "",
    ),
    (
        re.compile(
            r"\(\s*(?:voir|cf\.?)\s+(?:le\s+)?(?:cours|chapitre|document|page|p\.)[^)]*\)",
            re.IGNORECASE,
        ),
        "",
    ),
)

_MULTI_SPACE_RE = re.compile(r"[ \t]{2,}")
_SPACE_BEFORE_PUNCT_RE = re.compile(r"\s+([,.;:?!])")
_THINK_TAG_BLOCK_RE = re.compile(
    r"<(?:think|internal_validation)\b[^>]*>[\s\S]*?(?:</(?:think|internal_validation)>|$)",
    re.IGNORECASE,
)
_STRAY_THINK_TAG_RE = re.compile(r"</?(?:think|internal_validation)\b[^>]*>", re.IGNORECASE)
_REASONING_LINE_PREFIX_RE = re.compile(
    r"^\s*(?:[-*•]\s*)?(?:\*\*)?"
    r"(?:passe\s*[123](?:\s*\([^)]*\))?"
    r"|m[eé]thode\s*(?:1|2|directe|inverse)\b[^:\n]{0,40}"
    r"|v[eé]rification(?:\s+(?:par\s+une\s+2e\s+m[eé]thode|inverse|des\s+distracteurs|num[eé]rique|finale|interne))?"
    r"|relecture\s*(?:critique|finale|[123])?"
    r"|raisonnement(?:\s+interne)?"
    r"|auto-?v[eé]rification"
    r"|notes?\s+de\s+v[eé]rification"
    r"|verification_notes"
    r"|rectification)"
    r"(?:\*\*)?\s*:\s*",
    re.IGNORECASE,
)
_INLINE_REASONING_TAIL_RE = re.compile(
    r"(?:\s*[—–-]\s*|\s*\(\s*|\s+)"
    r"(?:passe\s*[123]\s*:|v[eé]rification\s*(?:par\s+une\s+2e\s+m[eé]thode|interne|inverse)\s*:|"
    r"raisonnement\s+interne\s*:|verification_notes\s*:|attends\s*,?\s*v[eé]rifions\b|"
    r"en\s+relisant\s*,?\s*(?:je\s+vois|on\s+remarque|il\s+faut)\b|rectification\s*:)[\s\S]*$",
    re.IGNORECASE,
)
_VALID_CHOICE_TOKEN_RE = re.compile(r"[0-9A-Za-zÀ-ÿ∞π∑∫√≠≤≥∈∉∪∩∅±×÷]")


def strip_llm_reasoning_leaks(text: str, *, is_choice: bool = False) -> str:
    """Supprime les fuites de réflexion/vérification interne IA (`<think>`, `Passe 1/2/3`,
    `Vérification par une 2e méthode`, monologues d'auto-correction) sans toucher au contenu pédagogique."""
    if not text:
        return ""
    work = _THINK_TAG_BLOCK_RE.sub("", text)
    work = _STRAY_THINK_TAG_RE.sub("", work)

    kept_lines: list[str] = []
    skip_internal_section = False
    for raw_line in work.splitlines():
        stripped = raw_line.strip()
        if not stripped:
            if not skip_internal_section and kept_lines and kept_lines[-1] != "":
                kept_lines.append("")
            continue
        if _REASONING_LINE_PREFIX_RE.match(stripped):
            skip_internal_section = True
            continue
        if re.match(
            r"^(?:attends\s*,?\s*v[eé]rifions|v[eé]rifions\s+(?:cela|par|les\s+bornes|avec\s+un\s+point)|"
            r"en\s+relisant\s*,?\s*(?:je|on)|en\s+fait\s+non\s*,?)\b",
            stripped,
            re.IGNORECASE,
        ):
            skip_internal_section = True
            continue
        if skip_internal_section:
            # Si on retrouve une phrase pédagogique explicite après un bloc interne, on reprend
            if re.match(
                r"^(?:\*\*)?(?:explication|conclusion|r[eé]ponse|donc|ainsi|en\s+r[eé]sum[eé]|pi[eè]ge)\b",
                stripped,
                re.IGNORECASE,
            ):
                skip_internal_section = False
                stripped = re.sub(
                    r"^(?:\*\*)?(?:explication|conclusion)\s*:\s*(?:\*\*)?\s*",
                    "",
                    stripped,
                    flags=re.IGNORECASE,
                ).strip()
                if not stripped:
                    continue
            else:
                continue
        cleaned_ln = _INLINE_REASONING_TAIL_RE.sub("", stripped).strip()
        if cleaned_ln:
            kept_lines.append(cleaned_ln)

    result = "\n".join(kept_lines).strip()
    result = re.sub(r"\n{3,}", "\n\n", result)
    if is_choice and "\n" in result:
        first_line = next((ln.strip() for ln in result.splitlines() if ln.strip()), "")
        if first_line and (
            len(result) > 220
            or re.search(
                r"\b(?:v[eé]rifi|passe\s*[123]|calcul\s+inverse|distracteur|rectification)\b",
                result[len(first_line) :],
                re.IGNORECASE,
            )
        ):
            result = first_line
    return result
_FIG_HEADER_LINE_RE = re.compile(
    r"^\s*(?:>\s*)?(?:\*\*)?\[?Description\s+du\s+sch[eé]ma[^\]]*\]?(?:\*\*)?\s*$",
    re.IGNORECASE,
)
_FIG_SUBLINE_RE = re.compile(
    r"^\s*(?:>\s*)?(?:\*\*)?(?:Observation\s+visuelle|Int[eé]r[êe]t\s+p[eé]dagogique)\s*:",
    re.IGNORECASE,
)


def strip_figure_descriptions_from_markdown(markdown: str) -> str:
    """Retire tous les blocs d'encadrés `[Description du schéma ...]` (et leurs lignes `>` suivantes
    `Observation visuelle` / `Intérêt pédagogique` / puces), ainsi que les images Markdown et bandeaux OCR,
    pour ne conserver que le texte mathématique/pédagogique pur destiné aux flashcards et aux QCM."""
    if not markdown:
        return ""

    out_lines: list[str] = []
    skipping_fig_quote = False

    for raw_line in markdown.splitlines():
        stripped = raw_line.strip()

        if _FIG_HEADER_LINE_RE.match(stripped) or _FIG_SUBLINE_RE.match(stripped):
            skipping_fig_quote = True
            continue

        if skipping_fig_quote:
            # Tant qu'on reste dans le blockquote `>` ou dans les puces descriptives du schéma, on ignore
            if (
                stripped.startswith(">")
                or stripped.startswith("- Points")
                or stripped.startswith("- Vecteurs")
                or stripped.startswith("- Segments")
                or stripped.startswith("- Axes")
                or _FIG_SUBLINE_RE.match(stripped)
            ):
                continue
            skipping_fig_quote = False

        if stripped.startswith("!["):
            continue
        if _OCR_PURE_BANNER_LINE_RE.match(stripped):
            continue

        line_clean = _INLINE_FIGURE_DESC_TAIL_RE.sub("", raw_line)
        line_clean = _INLINE_OBSERVATION_TAIL_RE.sub("", line_clean)
        out_lines.append(line_clean)

    return "\n".join(out_lines)


def truncate_at_sentence_boundary(text: str, max_chars: int = 260) -> str:
    """Tronque proprement sur une fin de phrase complète (ou de proposition) sans jamais couper
    au milieu d'une expression LaTeX `$...$` ni finir sur un mot de liaison (« et », « tel que »)."""
    cleaned = " ".join(text.split()).strip()
    if len(cleaned) <= max_chars:
        return cleaned

    window = cleaned[:max_chars]
    # Évite de couper à l'intérieur d'une formule inline `$...$` (nombre impair de `$`)
    if window.count("$") % 2 == 1:
        last_dollar = window.rfind("$")
        if last_dollar > 30:
            window = window[:last_dollar].rstrip()

    for sep in (". ", " ; ", "; "):
        pos = window.rfind(sep)
        if pos >= int(max_chars * 0.45):
            return window[: pos + 1].strip()

    last_space = window.rfind(" ")
    if last_space > 40:
        window = window[:last_space].rstrip(" ,;:-")

    # Supprime les mots outils finaux en suspens (« tel que », « et », « ou », « de », « par »)
    window = re.sub(
        r"\s+(?:tel\s+que|tels\s+que|telle\s+que|et|ou|de|du|des|par|avec|dans|pour|sur|qui|que|dont|où)\s*$",
        "",
        window,
        flags=re.IGNORECASE,
    ).rstrip(" ,;:-")
    return f"{window}." if window and window[-1] not in ".?!" else window


def _uppercase_first_alpha(text: str) -> str:
    """Rétablit une majuscule initiale propre si un préfixe méta a été retiré en début de phrase."""
    for idx, ch in enumerate(text):
        if ch.isalpha():
            if ch.islower():
                return f"{text[:idx]}{ch.upper()}{text[idx + 1 :]}"
            return text
        if ch in ("$", "\\", "`", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"):
            return text
    return text


def clean_self_contained_text(raw: str) -> str:
    """Nettoie un texte de flashcard ou de quiz pour supprimer toute référence externe au cours,
    tout code d'ancre (`[S01-P01]`), toute description de schéma OCR (`[Description du schéma ...]`,
    `Observation visuelle : ...`) et tout bandeau parasite (`COURS ... Kartable`), tout en
    préservant intégralement le Markdown et les formules LaTeX (`$...$`, `$[AD]$`, `$$...$$`)."""
    if not raw:
        return ""

    without_figs = strip_figure_descriptions_from_markdown(raw)
    had_leading_ref = bool(_LEADING_COURSE_REF_RE.match(without_figs))
    cleaned_lines: list[str] = []

    for idx, line in enumerate(without_figs.splitlines()):
        ln = _INLINE_FIGURE_DESC_TAIL_RE.sub("", line)
        ln = _INLINE_OBSERVATION_TAIL_RE.sub("", ln)
        ln = _SOURCE_TAIL_RE.sub("", ln)
        ln = _ANCHOR_BRACKET_RE.sub("", ln)
        ln = _OCR_BANNER_PREFIX_RE.sub("", ln)
        ln = _LEADING_SEMANTIC_TAG_RE.sub("", ln)
        if _OCR_PURE_BANNER_LINE_RE.match(ln):
            continue
        if idx == 0:
            ln = _LEADING_COURSE_REF_RE.sub("", ln)
        for pattern, repl in _INLINE_COURSE_CLAUSES:
            ln = pattern.sub(repl, ln)
        ln = _SPACE_BEFORE_PUNCT_RE.sub(r"\1", ln)
        ln = _MULTI_SPACE_RE.sub(" ", ln).strip()
        if ln:
            cleaned_lines.append(ln)

    result = "\n".join(cleaned_lines).strip()
    result = re.sub(r"\n{3,}", "\n\n", result)
    if had_leading_ref and result:
        result = _uppercase_first_alpha(result)
    return result


def is_polluted_or_fragmentary_choice(choice_txt: str) -> bool:
    """Détecte un choix issu d'un ancien set cassé (bandeau pur « COURS Les vecteurs Kartable »
    ou chaîne vide sans aucun symbole/alphanumérique), tout en préservant les réponses courtes
    valides d'un seul caractère (`0`, `1`, `2`, `x`, `a`, `∞`)."""
    stripped = choice_txt.strip()
    if not stripped:
        return True
    if _VALID_CHOICE_TOKEN_RE.search(stripped) is None:
        return True
    if _OCR_PURE_BANNER_LINE_RE.match(stripped):
        return True
    if stripped.lower().startswith("cours ") and len(stripped.split()) <= 6:
        return True
    return False


def sanitize_quiz_question_dict(q: dict[str, Any]) -> dict[str, Any]:
    """Assainit un objet question de quiz (énoncé, choix A/B/C/D, réponse attendue, explication)
    contre les références externes ET les fuites de réflexion IA, sans casser `correct_answer in choices`."""
    raw_choices = [str(c) for c in (q.get("choices") or [])]
    raw_correct = str(q.get("correct_answer") or "")
    correct_idx = raw_choices.index(raw_correct) if raw_correct in raw_choices else -1

    cleaned_stem = clean_self_contained_text(
        strip_llm_reasoning_leaks(str(q.get("stem") or ""), is_choice=False)
    )
    # Répare les anciens énoncés méta du type « Concernant « Cette transformation est appelée... », quel énoncé est exact ? »
    m_meta = re.match(r'^Concernant\s+«\s*(.+?)\s*»\s*,\s*quel\s+[eé]nonc[eé].*$', cleaned_stem)
    if m_meta:
        inner_topic = m_meta.group(1).strip().rstrip(".")
        if len(inner_topic) > 55:
            cleaned_stem = f"Quelle propriété mathématique complète l'affirmation suivante : « {inner_topic} » ?"
        else:
            cleaned_stem = f"Quelle affirmation définit ou caractérise exactement « {inner_topic} » ?"

    fallback_distractors = (
        "La proposition inverse appliquée sans ses conditions de validité.",
        "Une généralisation abusive qui omet les hypothèses nécessaires.",
        "Une affirmation partielle ne couvrant pas le cas général.",
        "Aucune des autres propositions n'est toujours vérifiée.",
    )

    cleaned_choices: list[str] = []
    for idx, raw_c in enumerate(raw_choices):
        c_no_think = strip_llm_reasoning_leaks(raw_c, is_choice=True)
        c_clean = clean_self_contained_text(c_no_think)
        if is_polluted_or_fragmentary_choice(c_no_think) or is_polluted_or_fragmentary_choice(c_clean):
            if idx != correct_idx:
                c_clean = fallback_distractors[idx % len(fallback_distractors)]
        if c_clean.endswith((" et", " tel que", " où", " car")):
            c_clean = truncate_at_sentence_boundary(c_clean, max_chars=max(80, len(c_clean) - 1))
        cleaned_choices.append(c_clean or fallback_distractors[idx % len(fallback_distractors)])

    if correct_idx >= 0 and correct_idx < len(cleaned_choices):
        cleaned_correct = cleaned_choices[correct_idx]
    else:
        cleaned_correct = clean_self_contained_text(
            strip_llm_reasoning_leaks(raw_correct, is_choice=True)
        ) or (cleaned_choices[0] if cleaned_choices else "")
        if cleaned_choices and cleaned_correct not in cleaned_choices:
            cleaned_choices[0] = cleaned_correct

    raw_explanation = str(q.get("explanation") or "")
    cleaned_explanation = clean_self_contained_text(
        strip_llm_reasoning_leaks(raw_explanation, is_choice=False)
    )

    return {
        **q,
        "stem": cleaned_stem,
        "choices": cleaned_choices,
        "correct_answer": cleaned_correct,
        "explanation": cleaned_explanation,
    }


_GENERIC_HEADING_STOPWORDS: frozenset[str] = frozenset(
    {
        "propriété",
        "propriétés",
        "propriete",
        "proprietes",
        "les propriétés",
        "les proprietes",
        "propriété fondamentale",
        "propriete fondamentale",
        "propriétés fondamentales",
        "proprietes fondamentales",
        "propriété du chapitre",
        "propriete du chapitre",
        "définition",
        "définitions",
        "definition",
        "definitions",
        "les définitions",
        "les definitions",
        "définition du chapitre",
        "definition du chapitre",
        "théorème",
        "théorèmes",
        "theoreme",
        "theoremes",
        "théorème fondamental",
        "theoreme fondamental",
        "théorème du chapitre",
        "theoreme du chapitre",
        "corollaire",
        "lemme",
        "méthode",
        "méthodes",
        "methode",
        "methodes",
        "remarque",
        "remarques",
        "exemple",
        "exemples",
        "introduction",
        "conclusion",
        "bilan",
        "synthèse",
        "synthese",
        "résumé",
        "resume",
        "rappel",
        "rappels",
        "exercice",
        "exercices",
        "application",
        "applications",
        "notion fondamentale",
        "notions fondamentales",
        "généralités",
        "generalites",
        "partie",
        "section",
        "chapitre",
    }
)

_SECTION_PREFIX_RE = re.compile(
    r"^(?:(?:partie|section|chapitre|paragraphe)\s+[A-Z0-9IVXLCDM]+\s*[:.)–—-]?\s*|"
    r"(?:[IVXLCDM]+|[A-Z]|\d+)(?:[.)]\s*|\s+)(?=[A-ZÀ-Ýa-zà-ÿ]))",
)

_VAGUE_QUESTION_RE = re.compile(
    r"(?:«\s*(?:(?:[A-Z]|[IVXLCDM]+|\d+)[.)]?\s+)?(?:les?\s+)?(?:propri[eé]t[eé]s?(?:\s+fondamentales?|\s+du\s+chapitre)?|"
    r"d[eé]finitions?(?:\s+du\s+chapitre)?|th[eé]or[eè]mes?(?:\s+du\s+chapitre)?|"
    r"remarques?|exemples?|m[eé]thodes?|notions?\s+fondamentales?|introduction|conclusion|bilan|rappels?)\s*»|"
    r"\b(?:la\s+)?partie\s+[A-Z0-9IVXLCDM]+\b|"
    r"\b(?:le\s+)?paragraphe\s+[A-Z0-9IVXLCDM]+\b)",
    re.IGNORECASE,
)


def strip_section_numbering(heading: str) -> str:
    """Retire les préfixes de numérotation de plan (« I. », « B », « 2) », « Partie B : »)."""
    cleaned = " ".join((heading or "").split()).strip()
    prev = None
    while cleaned and cleaned != prev:
        prev = cleaned
        cleaned = _SECTION_PREFIX_RE.sub("", cleaned).strip(" :–—-")
    return cleaned


def is_generic_section_heading(heading: str) -> bool:
    """Retourne True si l'intitulé est un titre structurel générique (« B Les propriétés »,
    « Propriété fondamentale », « Définition », etc.) impropre à former une question précise."""
    stripped = strip_section_numbering(heading).lower().strip(" .,:;!?«»\"'")
    if not stripped or len(stripped) < 4:
        return True
    if stripped in _GENERIC_HEADING_STOPWORDS:
        return True
    # Ex: « Propriété — Les propriétés » ou « Définition — Propriété fondamentale »
    parts = [p.strip() for p in re.split(r"\s*[—–:-]\s*", stripped) if p.strip()]
    if parts and all(p in _GENERIC_HEADING_STOPWORDS for p in parts):
        return True
    return False


def is_vague_or_meta_question(question: str) -> bool:
    """Détecte une question de flashcard trop vague ou référençant un titre de section générique
    (ex. « Énoncer la règle de « B Les propriétés » » ou « concernant « Propriété fondamentale » »)."""
    if not question or len(question.strip()) < 10:
        return True
    return bool(_VAGUE_QUESTION_RE.search(question))


def derive_specific_topic_from_statement(statement: str, theme_title: str = "") -> str:
    """Extrait un sujet concret (objet mathématique, concept, condition) depuis l'énoncé lui-même
    lorsque le titre de section OCR est absent ou générique (« Les propriétés »)."""
    text = clean_self_contained_text(statement)
    if not text:
        return theme_title.strip() or "ce concept"

    # 1. Motif « On appelle X ... » ou « On note X ... »
    m_appelle = re.search(
        r"\bon\s+appelle\s+([^.,;:]{4,75}?)(?:\s+(?:le|la|les|l['’]|un|une|des|tout|toute|ce)\b|[.,;:])",
        text,
        re.IGNORECASE,
    )
    if m_appelle:
        cand = m_appelle.group(1).strip(" «»\"'")
        if len(cand) >= 4 and not is_generic_section_heading(cand):
            return cand

    # 2. Motif « Soit/Soient ..., ... » → garde les hypothèses initiales pour poser une question ciblée
    m_soit = re.match(
        r"^(Soi(?:t|ent)\s+[^.?!]{8,110}?)(?:[.,;]\s+|$)",
        text,
    )
    if m_soit:
        return m_soit.group(1).strip(" ,;:")

    # 3. Sujet nominal avant le verbe principal (« Deux vecteurs ... sont égaux si ... »)
    m_subj = re.match(
        r"^([^.?!]{6,95}?)\s+(?:est|sont|vérifie|vérifient|correspond|désigne|représente|permet|implique|équivaut)\b",
        text,
        re.IGNORECASE,
    )
    if m_subj:
        cand = m_subj.group(1).strip(" ,;:")
        if len(cand) >= 6 and not is_generic_section_heading(cand):
            return cand

    # 4. Repli : première proposition courte + contexte du thème
    first_clause = re.split(r"[.;!?]", text)[0].strip()
    snippet = truncate_at_sentence_boundary(first_clause, max_chars=75).rstrip(".")
    if theme_title.strip() and theme_title.strip().lower() not in snippet.lower():
        return f"{snippet} ({theme_title.strip()})"
    return snippet or theme_title.strip() or "ce concept"


def build_specific_fallback_question(
    concept_title: str,
    statement: str,
    theme_title: str,
    idx: int,
    cycle_num: int = 0,
) -> str:
    """Construit une question de flashcard précise et autonome (jamais « B Les propriétés » ni
    « Propriété fondamentale ») lorsque le moteur local de secours est sollicité."""
    clean_title = strip_section_numbering(concept_title)
    specific_topic = (
        clean_title
        if clean_title and not is_generic_section_heading(clean_title)
        else derive_specific_topic_from_statement(statement, theme_title=theme_title)
    )
    theme_ctx = (
        f" dans le cadre de « {theme_title} »"
        if theme_title and theme_title.lower() not in specific_topic.lower()
        else ""
    )

    # Si le sujet commence par « Soit / Soient ... », varie les 5 angles d'interrogation sur ces hypothèses
    if re.match(r"^Soi(?:t|ent)\b", specific_topic):
        soit_angles = (
            f"{specific_topic}. Quelle propriété ou caractérisation exacte relie ces éléments{theme_ctx} ?",
            f"{specific_topic}. Quelle condition nécessaire et suffisante permet de caractériser cette situation{theme_ctx} ?",
            f"{specific_topic}. Quelle formule ou relation fondamentale s'applique directement{theme_ctx} ?",
            f"{specific_topic}. Comment démontrer ou vérifier rigoureusement la propriété associée{theme_ctx} ?",
            f"{specific_topic}. Quel cas d'application ou piège classique faut-il éviter{theme_ctx} ?",
        )
        suffix = f" (aspect {cycle_num + 1})" if cycle_num >= len(soit_angles) else ""
        return soit_angles[idx % len(soit_angles)] + suffix

    angles = (
        f"Quelle est la définition ou caractérisation précise de « {specific_topic} »{theme_ctx} ?",
        f"À quelle condition exacte et selon quelle formule caractérise-t-on « {specific_topic} »{theme_ctx} ?",
        f"Comment énoncer rigoureusement la règle portant sur « {specific_topic} »{theme_ctx} ?",
        f"Comment appliquer concrètement « {specific_topic} » et quelles hypothèses vérifier{theme_ctx} ?",
        f"Quelle conséquence clé ou réciproque découle de « {specific_topic} »{theme_ctx} ?",
    )
    suffix = f" (aspect {cycle_num + 1})" if cycle_num >= len(angles) else ""
    return angles[idx % len(angles)] + suffix


SELF_CONTAINED_FLASHCARD_RULES = (
    "RÈGLE D'OR D'AUTONOMIE ABSOLUE (RECTO + VERSO SUFFISANTS À EUX-MÊMES) :\n"
    "- L'élève révise la flashcard SANS avoir le cours ni ses figures sous les yeux.\n"
    "- Le RECTO doit être une vraie question pédagogique PRÉCISE et complète contenant 100 % des hypothèses, "
    "points, notations et du contexte nécessaires pour savoir EXACTEMENT de quel concept il s'agit "
    "(ex. « Soient $A, B, C, D$ quatre points du plan. À quelle condition sur les segments $[AD]$ et $[BC]$ "
    "le point $D$ est-il l'image de $C$ par la translation de vecteur $\\overrightarrow{AB}$ ? »).\n"
    "- INTERDICTION ABSOLUE des questions vagues, génériques ou liées au plan du cours : NE JAMAIS demander "
    "« Énoncer la partie B », « Que contient B Les propriétés ? », « Quelle est la propriété fondamentale ? » "
    "ou « Quelle est la définition du chapitre ? ». Nomme TOUJOURS l'objet ou le théorème précis "
    "(ex. égalité de deux vecteurs, relation de Chasles, coordonnées du milieu, règle du parallélogramme).\n"
    "- Le VERSO donne la définition, la propriété ou la démonstration complète et autonome.\n"
    "- INTERDICTION ABSOLUE de copier une « Description du schéma », une « Observation visuelle », un bandeau de page "
    "ou une phrase tronquée.\n"
    "- INTERDICTION STRICTE dans 'front' et 'back' d'écrire « d'après le cours », « selon le cours/document », "
    "« sur la figure ci-contre », ou d'inclure un code d'ancre ([S01-P01], [C...-B01])."
)

SELF_CONTAINED_QUIZ_RULES = (
    "RÈGLE D'OR D'AUTONOMIE ABSOLUE (ÉNONCÉ + CHOIX + CORRECTION SUFFISANTS À EUX-MÊMES) :\n"
    "- L'élève passe le quiz SANS avoir le cours ni les schémas sous les yeux.\n"
    "- Chaque énoncé ('stem') pose explicitement ce que l'on cherche avec toutes les hypothèses et notations "
    "(ex. « Soient $A, B, C, D$ quatre points distincts du plan tels que $\\overrightarrow{AB} = \\overrightarrow{CD}$. "
    "Quel quadrilatère est nécessairement un parallélogramme ? »).\n"
    "- INTERDICTION ABSOLUE des questions vagues citant un titre de section (« Partie B », « Les propriétés », "
    "« Propriété fondamentale ») sans nommer l'objet mathématique ou notionnel précis.\n"
    "- Les 4 choix ('choices') sont 4 propositions complètes, claires, de même nature grammaticale, sans troncature.\n"
    "- INTERDICTION ABSOLUE de mentionner « Description du schéma », « Observation visuelle », un titre de fiche, "
    "« d'après le cours », « conforme au cours », ou des codes d'ancre ([S01-P01])."
)
