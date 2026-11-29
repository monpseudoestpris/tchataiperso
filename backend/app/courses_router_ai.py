"""Routage automatique Google Vertex et taxonomie des thèmes du Studio Cours & Révision (ADR-0013).

Un modèle rapide (`google/gemini-3.5-flash-lite`) classe le thème et sélectionne
automatiquement le meilleur modèle Google Vertex selon la discipline et l'activité :
- STEM / Raisonnement / Exercices complexes -> `google/gemini-4-neon` (repli `google/gemini-4-argon` / `google/gemini-2.5-pro`)
- Sciences Humaines / Rédaction / Profs -> `google/gemini-4-hydrogen`
- Tâches rapides / légères -> `google/gemini-3.8-flash`
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

import httpx

from .google_cloud import (
    ProviderError,
    check_response,
    has_llm_access,
    json_body,
    post_chat_completion,
)

_logger = logging.getLogger("uvicorn.error")

COURSE_THEMES: list[str] = [
    "Mathématiques",
    "Informatique",
    "Physique-Chimie",
    "SVT & Biologie",
    "Histoire",
    "Géographie",
    "Économie & Finance",
    "Philosophie",
    "Littérature & Français",
    "Langues",
    "Droit",
    "Médecine & Santé",
    "Sciences Politiques",
    "Art & Culture",
    "Psychologie & Sociologie",
    "Ingénierie & Tech",
    "Gestion & Management",
    "Autre",
]

STEM_THEMES: set[str] = {
    "Mathématiques",
    "Informatique",
    "Physique-Chimie",
    "Ingénierie & Tech",
}

HUMANITIES_THEMES: set[str] = {
    "Histoire",
    "Géographie",
    "Philosophie",
    "Littérature & Français",
    "Langues",
    "Droit",
    "Sciences Politiques",
    "Art & Culture",
    "Psychologie & Sociologie",
    "Économie & Finance",
    "Gestion & Management",
}

VERTEX_ROUTER_MODEL = "google/gemini-3.5-flash-lite"
VERTEX_REASONING_MODEL = "google/gemini-4-neon"
VERTEX_HUMANITIES_MODEL = "google/gemini-4-hydrogen"
VERTEX_FAST_MODEL = "google/gemini-3.8-flash"
VERTEX_VISION_MODEL = "google/gemini-3.8-flash"

VERTEX_SELECTABLE_MODELS: list[dict[str, str]] = [
    {"id": "", "label": "Auto (Vertex intelligent)", "profile": "auto"},
    {"id": "google/gemini-4-neon", "label": "Gemini 4 Neon · Raisonnement & STEM", "profile": "reasoning"},
    {"id": "google/gemini-4-argon", "label": "Gemini 4 Argon · Raisonnement profond", "profile": "reasoning"},
    {"id": "google/gemini-4-hydrogen", "label": "Gemini 4 Hydrogen · Sciences Humaines & Rédaction", "profile": "humanities"},
    {"id": "google/gemini-3.8-flash", "label": "Gemini 3.8 Flash · Polyvalent rapide", "profile": "fast"},
    {"id": "google/gemini-2.5-pro", "label": "Gemini 2.5 Pro · Analytique", "profile": "reasoning"},
    {"id": "google/gemini-3.5-flash-lite", "label": "Gemini 3.5 Flash Lite · Ultra-rapide", "profile": "fast"},
]

_THEME_KEYWORDS: list[tuple[str, tuple[str, ...]]] = [
    ("Mathématiques", ("algèbre", "analyse", "intégrale", "dérivée", "matrice", "probabilité", "statistique", "géométrie", "théorème", "équation", "polynôme", "vecteur", "suite", "maths", "mathématique")),
    ("Informatique", ("algorithme", "python", "javascript", "sql", "base de données", "réseau", "système", "compilation", "complexité", "graphe", "machine learning", "ia", "architecture", "linux", "code", "programmation")),
    ("Physique-Chimie", ("mécanique", "thermodynamique", "électromagnétisme", "quantique", "optique", "relativité", "molécule", "réaction", "acide", "atome", "chimie", "physique", "circuit", "newton")),
    ("SVT & Biologie", ("cellule", "adn", "génétique", "mitose", "évolution", "écosystème", "photosynthèse", "neurone", "biologie", "géologie", "tectonique", "svt")),
    ("Histoire", ("crise de 1929", "crise de 29", "guerre mondiale", "révolution", "antiquité", "moyen âge", "renaissance", "napoléon", "guerre froide", "décolonisation", "empire", "siècle", "histoire", "traité de versailles")),
    ("Géographie", ("mondialisation", "métropole", "démographie", "climat", "territoire", "géopolitique", "urbanisation", "géographie", "continent", "frontière")),
    ("Économie & Finance", ("pib", "inflation", "keynes", "marché", "banque centrale", "bourse", "comptabilité", "bilan", "microéconomie", "macroéconomie", "économie", "finance", "krach")),
    ("Philosophie", ("kant", "platon", "aristote", "descartes", "nietzsche", "spinoza", "conscience", "liberté", "éthique", "épistémologie", "philosophie", "métaphysique")),
    ("Littérature & Français", ("roman", "poésie", "théâtre", "commentaire composé", "dissertation", "baudelaire", "hugo", "zola", "molière", "grammaire", "littérature", "stylistique")),
    ("Langues", ("anglais", "espagnol", "allemand", "italien", "vocabulaire", "conjugaison", "grammar", "translation", "langue")),
    ("Droit", ("constitution", "code civil", "jurisprudence", "contrat", "droit pénal", "droit administratif", "juridique", "loi", "tribunal")),
    ("Médecine & Santé", ("anatomie", "pathologie", "pharmacologie", "cardiologie", "immunologie", "diagnostic", "médecine", "physiologie")),
    ("Sciences Politiques", ("démocratie", "régime politique", "élection", "état", "relations internationales", "onu", "union européenne", "sciences politiques")),
    ("Art & Culture", ("peinture", "sculpture", "architecture", "cinéma", "musique", "impressionnisme", "baroque", "histoire de l'art")),
    ("Psychologie & Sociologie", ("bourdieu", "durkheim", "weber", "freud", "cognitif", "socialisation", "psychologie", "sociologie")),
    ("Ingénierie & Tech", ("électronique", "automatique", "matériaux", "robotique", "signal", "cao", "mécatronique", "ingénierie")),
    ("Gestion & Management", ("marketing", "stratégie", "ressources humaines", "supply chain", "management", "entreprise", "gestion")),
]


_GENERIC_TITLES = {
    "",
    "nouveau cours",
    "sans titre",
    "cours",
    "document",
    "notes",
    "untitled",
}

_STOPWORDS_FR = {
    "dans", "avec", "pour", "plus", "moins", "comme", "cette", "cela", "sont", "être", "avoir",
    "mais", "donc", "alors", "entre", "vers", "sous", "sans", "tout", "tous", "toute", "toutes",
    "leur", "leurs", "notre", "votre", "nous", "vous", "elle", "elles", "ils", "aussi", "ainsi",
    "fait", "faire", "peut", "peuvent", "deux", "trois", "très", "bien", "dont", "quand", "quel",
    "quelle", "quels", "quelles", "cours", "chapitre", "partie", "section", "source", "exemple",
}


def is_generic_title(title: str) -> bool:
    clean = (title or "").strip().lower()
    if clean in _GENERIC_TITLES:
        return True
    # Noms de fichiers photo/scan génériques (IMG_1234, PXL_..., scan_01, screenshot...)
    if re.match(r"^(img|pxl|dsc|scan|screenshot|capture|photo|doc|file)[_\-\s0-9]*$", clean):
        return True
    return False


def infer_auto_title(raw_title: str, excerpt: str = "", theme: str = "Autre") -> str:
    """Produit un titre propre si l'utilisateur n'en a pas fourni (ou a laissé 'Nouveau cours')."""
    if not is_generic_title(raw_title):
        return raw_title.strip()[:255]
    for line in (excerpt or "").splitlines():
        cleaned = re.sub(r"^[#>*\-\s]+", "", line).strip()
        if cleaned and not cleaned.lower().startswith("source :") and not is_generic_title(cleaned) and len(cleaned) >= 4:
            return cleaned[:90]
    return f"Cours · {theme}" if theme and theme != "Autre" else "Cours de révision"


def ensure_min_keywords(
    keywords: list[str] | None,
    *,
    title: str,
    excerpt: str = "",
    theme: str = "Autre",
    min_count: int = 2,
    max_count: int = 5,
) -> list[str]:
    """Garantit toujours au moins `min_count` mots-clés propres et dédoublonnés."""
    result: list[str] = []
    seen: set[str] = set()

    def _add(raw: str) -> None:
        clean = re.sub(r"^[#\s]+", "", (raw or "").strip())[:40]
        if len(clean) < 2:
            return
        norm = clean.lower()
        if norm in seen or norm in _STOPWORDS_FR:
            return
        seen.add(norm)
        result.append(clean)

    for kw in keywords or []:
        _add(str(kw))
        if len(result) >= max_count:
            return result

    # Extraction déterministe depuis les mots significatifs du titre puis de l'extrait
    tokens = re.findall(r"[A-Za-zÀ-ÿ0-9]{4,}", f"{title} {excerpt[:1500]}")
    freq: dict[str, tuple[int, str]] = {}
    for tok in tokens:
        low = tok.lower()
        if low in _STOPWORDS_FR or low.isdigit():
            continue
        cnt, sample = freq.get(low, (0, tok))
        freq[low] = (cnt + 1, sample)
    for _low, (_cnt, sample) in sorted(freq.items(), key=lambda kv: (-kv[1][0], kv[0])):
        _add(sample.capitalize() if sample.islower() else sample)
        if len(result) >= max(min_count, 3):
            break

    # Filet de sécurité absolu : thème + niveau/notion générique si texte quasi vide
    if len(result) < min_count and theme and theme != "Autre":
        _add(theme)
    for fallback_kw in ("Notions clés", "Révision", "Synthèse"):
        if len(result) >= min_count:
            break
        _add(fallback_kw)

    return result[:max_count]


def infer_theme_heuristic(title: str, excerpt: str = "", theme_hint: str = "") -> str:
    if theme_hint and theme_hint in COURSE_THEMES and theme_hint != "Autre":
        return theme_hint
    haystack = f"{title} {excerpt[:2500]}".lower()
    best_theme = "Autre"
    best_hits = 0
    for theme, keywords in _THEME_KEYWORDS:
        hits = sum(1 for kw in keywords if kw in haystack)
        if hits > best_hits:
            best_hits = hits
            best_theme = theme
    return best_theme


def pick_vertex_model_heuristic(theme: str, activity: str = "course") -> tuple[str, str]:
    """Sélection déterministe du modèle Google Vertex selon le thème et l'activité (optimisée vitesse)."""
    act = (activity or "course").lower()
    if act in {"classify", "search_rank", "flashcards", "quiz", "cloze", "cheatsheet", "mindmap", "podcast"}:
        return VERTEX_FAST_MODEL, f"Génération rapide ({act}) → Gemini 3.8 Flash"
    if theme in STEM_THEMES or act in {"coach", "mock_exam", "erroneous_text_stem"}:
        return VERTEX_REASONING_MODEL, f"Discipline analytique ({theme}) → Gemini 4 Neon"
    if theme in HUMANITIES_THEMES or act in {"course", "feynman", "socrates", "naive_student", "explainer", "blank_page"}:
        return VERTEX_HUMANITIES_MODEL, f"Rédaction & pédagogie ({theme}) → Gemini 4 Hydrogen"
    return VERTEX_FAST_MODEL, f"Polyvalent rapide ({theme}) → Gemini 3.8 Flash"


_LATEX_AMBIGUOUS_JSON_ESCAPES = re.compile(
    r"(?<!\\)((?:\\\\)*)\\(?="
    r"(?:neq|ne|not|notin|nexists|neg|nabla|nu|ni|natural|nleq|ngeq|nless|ngtr|nsim|ncong|napprox|nmid|nparallel|nsubseteq|nsubset|normalsize|notag|nonumber|newline)(?![A-Za-z])"
    r"|(?:times|text|textbf|textit|textrm|textsf|texttt|textnormal|textstyle|tilde|tanh|to|theta|tan|tau|triangle|triangledown|triangleleft|triangleright|therefore|top|tfrac|tiny|tag)(?![A-Za-z])"
    r"|(?:rightarrow|Rightarrow|right|rightharpoonup|rightharpoondown|rightleftharpoons|rightarrowtail|rho|rangle|rbrace|rbrack|rceil|rfloor|rvert|rVert|restriction|rm|ref)(?![A-Za-z])"
    r"|(?:frac|forall|flat|frown|footnotesize|fbox)(?![A-Za-z])"
    r"|(?:beta|bar|begin|binom|big|Big|bigg|Bigg|bigl|bigr|bigm|Bigl|Bigr|biggl|biggr|Biggl|Biggr|bf|bm|bmod|because|bowtie|bigcirc|bigcup|bigcap|bigoplus|bigotimes|bigvee|bigwedge|bigsqcup|biguplus|boldsymbol|bot|bullet|boxed|bmatrix|backslash)(?![A-Za-z])"
    r")"
)
_INVALID_JSON_BACKSLASH = re.compile(r'(?<!\\)((?:\\\\)*)\\(?!(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))')


def _sanitize_latex_escapes_in_json(text: str) -> str:
    """Protège les commandes LaTeX non doublées (`\\neq`, `\\frac`, `\\times`, `\\vec`...) avant `json.loads`."""
    fixed = _LATEX_AMBIGUOUS_JSON_ESCAPES.sub(r"\1\\\\", text)
    fixed = _INVALID_JSON_BACKSLASH.sub(r"\1\\\\", fixed)
    return fixed


def extract_json_object(raw: str) -> dict[str, Any]:
    """Extrait proprement un objet JSON depuis une réponse LLM (avec ou sans bloc ```json)."""
    text = (raw or "").strip()
    if not text:
        return {}
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, flags=re.DOTALL)
    if fenced:
        text = fenced.group(1).strip()
    else:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end != -1 and end > start:
            text = text[start : end + 1]
    sanitized = _sanitize_latex_escapes_in_json(text)
    for candidate in (sanitized, text):
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            continue
    return {}


async def route_vertex_model(
    settings: Any,
    *,
    title: str,
    excerpt: str = "",
    theme_hint: str = "",
    activity: str = "course",
    override_model: str = "",
) -> dict[str, Any]:
    """Demande à `google/gemini-3.5-flash-lite` de nommer le cours, classer le thème, générer >= 2 mots-clés et choisir le modèle Vertex."""
    heuristic_theme = infer_theme_heuristic(title, excerpt, theme_hint=theme_hint)
    fallback_title = infer_auto_title(title, excerpt, theme=heuristic_theme)
    fallback_keywords = ensure_min_keywords([], title=fallback_title, excerpt=excerpt, theme=heuristic_theme, min_count=2)

    if override_model and override_model.strip():
        return {
            "model": override_model.strip(),
            "title": fallback_title,
            "theme": heuristic_theme,
            "subthemes": fallback_keywords,
            "reason": f"Modèle choisi manuellement ({override_model.strip()})",
            "router_used": "manual",
        }

    fallback_model, fallback_reason = pick_vertex_model_heuristic(heuristic_theme, activity)
    if not has_llm_access(settings) or getattr(settings, "demo_mode", False):
        return {
            "model": fallback_model,
            "title": fallback_title,
            "theme": heuristic_theme,
            "subthemes": fallback_keywords,
            "reason": fallback_reason,
            "router_used": "heuristic",
        }

    prompt = (
        "Tu es un routeur pédagogique rapide. Analyse le titre, l'extrait et l'activité demandée, puis réponds UNIQUEMENT en JSON strict :\n"
        '{"title": "<titre clair, précis et concis du cours en français (3 à 8 mots)>", "theme": "<un des thèmes autorisés>", '
        '"subthemes": ["mot-clé 1", "mot-clé 2", "mot-clé 3", "mot-clé 4"], "profile": "reasoning|humanities|fast", "reason": "<courte justification FR>"}\n\n'
        "IMPORTANT : génère TOUJOURS entre 2 et 5 mots-clés pertinents et courts dans `subthemes` (ex: ['Vecteurs', 'Parallélogramme', 'Géométrie']).\n"
        f"Thèmes autorisés : {', '.join(COURSE_THEMES)}\n"
        "Règles de profil :\n"
        "- reasoning : Maths, Physique-Chimie, Informatique, Ingénierie, calculs, démonstrations, exercices techniques, examens scientifiques.\n"
        "- humanities : Histoire, Géographie, Philosophie, Littérature, Économie, Droit, Sciences Politiques, rédaction de cours, synthèse, tuteurs pédagogiques.\n"
        "- fast : tâches simples, courtes ou mécaniques.\n\n"
        f"Activité : {activity}\n"
        f"Thème suggéré : {theme_hint or '(aucun)'}\n"
        f"Titre actuel : {title[:200] or '(à nommer automatiquement)'}\n"
        f"Extrait : {excerpt[:1400]}"
    )

    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(12.0, connect=5.0), follow_redirects=False) as client:
            resp = await post_chat_completion(
                settings,
                {
                    "model": VERTEX_ROUTER_MODEL,
                    "stream": False,
                    "temperature": 0.0,
                    "max_tokens": 260,
                    "messages": [{"role": "user", "content": prompt}],
                },
                client=client,
                provider_label="Routeur Vertex",
            )
        check_response(resp, "Routeur Vertex")
        body = json_body(resp, "Routeur Vertex")
        raw = ((body.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
        data = extract_json_object(raw)
        chosen_theme = data.get("theme") if data.get("theme") in COURSE_THEMES else heuristic_theme
        if theme_hint and theme_hint in COURSE_THEMES and theme_hint != "Autre":
            chosen_theme = theme_hint
        suggested_title = str(data.get("title") or "").strip()[:140]
        final_title = (
            suggested_title
            if (is_generic_title(title) and suggested_title and not is_generic_title(suggested_title))
            else fallback_title
        )
        profile = str(data.get("profile") or "").lower().strip()
        if profile == "reasoning":
            model = VERTEX_REASONING_MODEL
        elif profile == "humanities":
            model = VERTEX_HUMANITIES_MODEL
        elif profile == "fast":
            model = VERTEX_FAST_MODEL
        else:
            model = fallback_model
        reason = str(data.get("reason") or fallback_reason).strip()[:180]
        subthemes = ensure_min_keywords(
            data.get("subthemes") if isinstance(data.get("subthemes"), list) else [],
            title=final_title,
            excerpt=excerpt,
            theme=chosen_theme,
            min_count=2,
            max_count=5,
        )
        return {
            "model": model,
            "title": final_title,
            "theme": chosen_theme,
            "subthemes": subthemes,
            "reason": reason,
            "router_used": VERTEX_ROUTER_MODEL,
        }
    except (httpx.HTTPError, ProviderError, ValueError, KeyError) as exc:
        _logger.debug("Fallback heuristique du routeur Vertex : %s", exc)
        return {
            "model": fallback_model,
            "title": fallback_title,
            "theme": heuristic_theme,
            "subthemes": fallback_keywords,
            "reason": fallback_reason,
            "router_used": "heuristic",
        }


async def call_course_llm(
    settings: Any,
    *,
    system_prompt: str,
    user_prompt: str = "",
    messages: list[dict[str, Any]] | None = None,
    title: str = "",
    excerpt: str = "",
    theme_hint: str = "",
    activity: str = "course",
    override_model: str = "",
    temperature: float = 0.35,
    max_tokens: int = 6000,
    timeout_seconds: float = 180.0,
) -> dict[str, Any]:
    """Appelle le LLM Google Vertex routé automatiquement avec repli rapide automatique en cas de timeout."""
    route = await route_vertex_model(
        settings,
        title=title,
        excerpt=excerpt or user_prompt[:1200],
        theme_hint=theme_hint,
        activity=activity,
        override_model=override_model,
    )
    model = route["model"]

    if not has_llm_access(settings) or getattr(settings, "demo_mode", False):
        return {
            "content": "",
            "model_used": model,
            "title": route["title"],
            "theme": route["theme"],
            "subthemes": route["subthemes"],
            "routing_reason": route["reason"],
            "offline_fallback": True,
        }

    msg_list: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
    if messages:
        msg_list.extend(messages)
    if user_prompt:
        msg_list.append({"role": "user", "content": user_prompt})

    fast_activities = {
        "course",
        "flashcards",
        "quiz",
        "cloze",
        "qa",
        "mindmap",
        "erroneous_text",
        "cheatsheet",
        "podcast",
        "search_rank",
        "feynman",
        "socrates",
        "naive_student",
        "explainer",
        "reciter",
    }

    def _build_payload(target_model: str) -> dict[str, Any]:
        pl: dict[str, Any] = {
            "model": target_model,
            "stream": False,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "messages": msg_list,
        }
        if target_model in {VERTEX_REASONING_MODEL, "google/gemini-4-argon", "google/gemini-2.5-pro"}:
            pl["reasoning_effort"] = "low" if activity in fast_activities else "medium"
        return pl

    candidates = [model]
    if model != VERTEX_FAST_MODEL:
        candidates.append(VERTEX_FAST_MODEL)

    last_exc: Exception | None = None
    for idx, candidate in enumerate(candidates):
        cur_timeout = timeout_seconds if idx == 0 else 90.0
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(cur_timeout, connect=10.0),
                follow_redirects=False,
            ) as client:
                resp = await post_chat_completion(
                    settings,
                    _build_payload(candidate),
                    client=client,
                    provider_label="Studio Cours Vertex",
                )
            check_response(resp, "Studio Cours Vertex")
            body = json_body(resp, "Studio Cours Vertex")
            content = (((body.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
            reason = (
                route["reason"]
                if idx == 0
                else f"Repli automatique rapide ({candidate}) après délai dépassé sur {model}"
            )
            return {
                "content": content,
                "model_used": candidate,
                "title": route["title"],
                "theme": route["theme"],
                "subthemes": route["subthemes"],
                "routing_reason": reason,
                "offline_fallback": False,
            }
        except (httpx.TimeoutException, httpx.HTTPError, ProviderError) as exc:
            last_exc = exc
            _logger.warning(
                "Échec/timeout modèle Vertex %s (activité=%s) : %s",
                candidate,
                activity,
                type(exc).__name__,
            )
            continue

    raise ProviderError(
        f"Le modèle IA a dépassé le délai de réponse ({type(last_exc).__name__ if last_exc else 'Timeout'}). Réessayez ou choisissez Gemini 3.8 Flash."
    )
