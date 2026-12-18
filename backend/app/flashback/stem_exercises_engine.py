"""Moteur d'exercices Maths & Physique avec schémas vectoriels `clair-*`,
vérificateur numérique AST sûr, indices graduels 1->2->3 et pont FSRS."""

from __future__ import annotations

import ast
import asyncio
import math
import operator
import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.flashback.ai import (
    AiTaskKind,
    DifficultyTier,
    GenerationRequest,
    ModelRouteDecision,
    ModelRouter,
    VertexGenAiAdapter,
)
from app.flashback.ai.json_utils import parse_llm_json_object
from app.flashback.config_adapter import FlashbackSettingsAdapter
from app.flashback.context_bundle import compile_theme_context_bundle
from app.flashback.models import Theme, utc_now
from app.flashback.models_learning import (
    FailedQuestionEntry,
    Flashcard,
    FlashcardSet,
    StemExerciseSession,
)
from app.flashback.pedagogical_prompts import (
    TRIPLE_VERIFICATION_GENERATION_RULE,
    TRIPLE_VERIFICATION_GRADING_RULE,
    build_difficulty_10_directive,
    difficulty_tier_from_level_10,
)

VALID_DISCIPLINES = ("math", "physics", "svt", "technology", "history_geo", "languages")
VALID_LEVELS = ("college", "seconde", "premiere", "terminale", "superieur")
VALID_FORMATS = ("guided_steps", "bac_problem", "application", "challenge")
VALID_VISUAL_TYPES = (
    "plot",
    "variation",
    "geometry",
    "geo3d",
    "circuit",
    "graph",
    "mechanics",
    "optics",
    "stats",
    "interval",
)

DISCIPLINE_META: dict[str, dict[str, Any]] = {
    "math": {
        "label": "Mathématiques",
        "professor_role": "professeur agrégé de Mathématiques",
        "default_visuals": ["plot", "variation"],
        "visual_required": True,
        "categories_hint": '"Lecture graphique", "Calcul algébrique", "Intervalles", "Variations", "Modélisation", "Synthèse"',
    },
    "physics": {
        "label": "Physique-Chimie",
        "professor_role": "professeur agrégé de Physique-Chimie",
        "default_visuals": ["mechanics", "circuit"],
        "visual_required": True,
        "categories_hint": '"Mécanique", "Électricité", "Optique", "Chimie", "Incertitudes & Mesures", "Synthèse"',
    },
    "svt": {
        "label": "SVT (Sciences de la Vie et de la Terre)",
        "professor_role": "professeur agrégé de SVT (Biologie et Géologie)",
        "default_visuals": ["plot", "stats"],
        "visual_required": False,
        "categories_hint": '"Protocole expérimental", "Analyse de données", "Génétique", "Géologie", "Physiologie", "Synthèse"',
    },
    "technology": {
        "label": "Technologie / Sciences de l'Ingénieur",
        "professor_role": "professeur agrégé de Technologie et Sciences de l'Ingénieur",
        "default_visuals": ["circuit", "graph"],
        "visual_required": False,
        "categories_hint": '"Chaîne d\'énergie", "Chaîne d\'information", "Circuits & Capteurs", "Algorithmique", "Conception", "Synthèse"',
    },
    "history_geo": {
        "label": "Histoire-Géographie",
        "professor_role": "professeur agrégé d'Histoire-Géographie",
        "default_visuals": ["stats", "graph"],
        "visual_required": False,
        "categories_hint": '"Repères & Chronologie", "Étude de document", "Géographie & Territoires", "Chiffres & Dynamiques", "Argumentation", "Synthèse"',
    },
    "languages": {
        "label": "Langues Vivantes",
        "professor_role": "professeur agrégé de Langues Vivantes",
        "default_visuals": [],
        "visual_required": False,
        "categories_hint": '"Compréhension écrite", "Grammaire & Syntaxe", "Vocabulaire en contexte", "Traduction (Thème/Version)", "Expression guidée", "Culture"',
    },
}

_SAFE_BINOPS: dict[type[ast.operator], Any] = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
}
_SAFE_UNARYOPS: dict[type[ast.unaryop], Any] = {
    ast.UAdd: operator.pos,
    ast.USub: operator.neg,
}
_SAFE_FUNCS: dict[str, Any] = {
    "sqrt": math.sqrt,
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "asin": math.asin,
    "acos": math.acos,
    "atan": math.atan,
    "ln": math.log,
    "log": math.log,
    "log10": math.log10,
    "exp": math.exp,
    "abs": abs,
}
_SAFE_CONSTS: dict[str, float] = {
    "pi": math.pi,
    "e": math.e,
}

_KNOWN_UNITS = (
    "m/s2", "m/s²", "m/s", "km/h", "rad/s", "mol/l",
    "ohms", "ohm", "khz", "mhz", "mev", "kpa", "bar", "mol", "rad", "deg",
    "cm", "mm", "km", "kg", "ms", "hz", "kn", "kj", "ev", "kw", "mv", "ma",
    "µf", "uf", "nf", "pf", "mh", "pa", "ml", "°c",
    "°", "ω", "%", "m", "g", "s", "n", "j", "w", "v", "a", "f", "h", "t", "l", "k",
)


def _strip_trailing_unit(text: str) -> str:
    low = text.lower().rstrip()
    for unit in _KNOWN_UNITS:
        if low.endswith(unit):
            prefix = text[: len(text) - len(unit)].rstrip()
            if prefix and (prefix[-1].isdigit() or prefix[-1] in ")π"):
                return prefix
    return text


def _eval_ast_node(node: ast.AST, depth: int = 0) -> float:
    if depth > 24:
        raise ValueError("Expression trop profonde")
    if isinstance(node, ast.Expression):
        return _eval_ast_node(node.body, depth + 1)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
        return float(node.value)
    if isinstance(node, ast.Name):
        const_name = node.id.lower()
        if const_name in _SAFE_CONSTS:
            return _SAFE_CONSTS[const_name]
        raise ValueError(f"Symbole inconnu: {node.id}")
    if isinstance(node, ast.UnaryOp) and type(node.op) in _SAFE_UNARYOPS:
        return float(_SAFE_UNARYOPS[type(node.op)](_eval_ast_node(node.operand, depth + 1)))
    if isinstance(node, ast.BinOp) and type(node.op) in _SAFE_BINOPS:
        left = _eval_ast_node(node.left, depth + 1)
        right = _eval_ast_node(node.right, depth + 1)
        if isinstance(node.op, ast.Pow) and abs(right) > 100:
            raise ValueError("Exposant hors borne")
        return float(_SAFE_BINOPS[type(node.op)](left, right))
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
        fn_name = node.func.id.lower()
        if fn_name in _SAFE_FUNCS and len(node.args) == 1:
            arg_val = _eval_ast_node(node.args[0], depth + 1)
            return float(_SAFE_FUNCS[fn_name](arg_val))
        raise ValueError(f"Fonction non autorisée: {fn_name}")
    raise ValueError("Nœud AST non autorisé")


def safe_eval_numeric_expression(raw: str) -> float | None:
    """Évalue une réponse numérique (ex. '3,5 m/s', 'sqrt(2)/2', '1.5*10^-3 N') via AST pur."""
    if not raw or not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned or len(cleaned) > 120:
        return None
    if "=" in cleaned:
        cleaned = cleaned.split("=")[-1].strip()
    cleaned = _strip_trailing_unit(cleaned).strip()
    cleaned = (
        cleaned.replace(",", ".")
        .replace("−", "-")
        .replace("×", "*")
        .replace("·", "*")
        .replace("÷", "/")
        .replace("π", "pi")
        .replace("^", "**")
        .replace(" ", "")
    )
    if not cleaned:
        return None
    try:
        tree = ast.parse(cleaned, mode="eval")
        val = _eval_ast_node(tree)
        return val if math.isfinite(val) else None
    except (SyntaxError, ValueError, ZeroDivisionError, OverflowError):
        return None


def check_numeric_answer(
    student_answer: str,
    expected_numeric: float,
    tolerance_pct: float = 2.0,
) -> tuple[bool, float | None]:
    val = safe_eval_numeric_expression(student_answer)
    if val is None:
        return False, None
    tol = max(1e-6, abs(expected_numeric) * (max(0.1, tolerance_pct) / 100.0))
    if abs(expected_numeric) < 1e-9:
        tol = 1e-3
    return abs(val - expected_numeric) <= tol, val


def _demo_exercise_payload(
    discipline: str,
    level: str,
    exercise_format: str,
    visual_types: list[str],
    topic_prompt: str,
) -> dict[str, Any]:
    vis = visual_types[0] if visual_types else ("mechanics" if discipline == "physics" else "variation")
    if discipline == "physics" or vis in ("mechanics", "circuit", "optics"):
        if vis == "optics":
            statement = (
                "Un objet lumineux $AB$ de hauteur $2{,}0\\,\\text{cm}$ est placé à $8{,}0\\,\\text{cm}$ "
                "devant une lentille mince convergente de distance focale $f' = 4{,}0\\,\\text{cm}$ "
                "($\\overline{OA} = -8{,}0\\,\\text{cm}$).\n\n"
                "```clair-optics\n"
                '{"title":"Lentille mince convergente","mode":"converging_lens","focalLength":4,"objectDistance":-8,"objectHeight":2}\n'
                "```"
            )
            questions = [
                {
                    "id": "q1",
                    "prompt_markdown": "En utilisant la relation de conjugaison de Descartes, calculer la position $\\overline{OA'}$ de l'image (en cm).",
                    "question_type": "numeric",
                    "expected_answer": "8 cm",
                    "expected_numeric": 8.0,
                    "unit": "cm",
                    "tolerance_pct": 2.0,
                    "hints": [
                        "Rappel : la relation de conjugaison relie $\\overline{OA}$, $\\overline{OA'}$ et $f'$.",
                        "Écris $\\frac{1}{\\overline{OA'}} = \\frac{1}{f'} + \\frac{1}{\\overline{OA}}$ en respectant le signe négatif de $\\overline{OA}$.",
                        "Calcule $\\frac{1}{4} + \\frac{1}{-8} = \\frac{2-1}{8} = \\frac{1}{8}$.",
                    ],
                    "solution_markdown": "D'après $\\frac{1}{\\overline{OA'}} - \\frac{1}{\\overline{OA}} = \\frac{1}{f'}$, on obtient $\\frac{1}{\\overline{OA'}} = \\frac{1}{4} - \\frac{1}{8} = \\frac{1}{8}$, soit $\\overline{OA'} = +8{,}0\\,\\text{cm}$.",
                    "points": 10.0,
                },
                {
                    "id": "q2",
                    "prompt_markdown": "Calculer le grandissement $\\gamma = \\frac{\\overline{OA'}}{\\overline{OA}}$ et préciser la nature de l'image.",
                    "question_type": "numeric",
                    "expected_answer": "-1",
                    "expected_numeric": -1.0,
                    "unit": "",
                    "tolerance_pct": 2.0,
                    "hints": [
                        "Le grandissement est le rapport algébrique $\\gamma = \\frac{\\overline{OA'}}{\\overline{OA}}$.",
                        "Remplace $\\overline{OA'} = +8$ et $\\overline{OA} = -8$.",
                        "$\\gamma = \\frac{8}{-8} = -1$ : l'image est réelle, renversée et de même taille.",
                    ],
                    "solution_markdown": "$\\gamma = \\frac{8}{-8} = -1$. Comme $\\overline{OA'} > 0$ et $\\gamma < 0$, l'image est **réelle**, **renversée** et de même taille que l'objet ($A'B' = 2{,}0\\,\\text{cm}$).",
                    "points": 10.0,
                },
            ]
            return {
                "title": topic_prompt.strip()[:120] or "Optique géométrique — Formation d'image par lentille convergente",
                "statement_markdown": statement,
                "questions": questions,
            }

        statement = (
            "Un solide de masse $m = 2{,}0\\,\\text{kg}$ glisse sans frottement sur un plan incliné "
            "d'un angle $\\alpha = 30^\\circ$ par rapport à l'horizontale ($g = 9{,}8\\,\\text{m}\\cdot\\text{s}^{-2}$).\n\n"
            "```clair-mechanics\n"
            '{"title":"Solide sur plan incliné sans frottement","scene":"inclined_plane","angleDeg":30,"bodyLabel":"m","forces":[{"label":"P","direction":"down","color":"rose","decompose":true},{"label":"R_N","direction":"normal","color":"indigo"}]}\n'
            "```"
        )
        questions = [
            {
                "id": "q1",
                "prompt_markdown": "Calculer la norme du poids $P = m \\cdot g$ du solide (en N).",
                "question_type": "numeric",
                "expected_answer": "19.6 N",
                "expected_numeric": 19.6,
                "unit": "N",
                "tolerance_pct": 2.0,
                "hints": [
                    "Le poids d'un solide vaut $P = m \\cdot g$.",
                    "Multiplie $m = 2{,}0\\,\\text{kg}$ par $g = 9{,}8\\,\\text{m}\\cdot\\text{s}^{-2}$.",
                    "$P = 2{,}0 \\times 9{,}8 = 19{,}6\\,\\text{N}$.",
                ],
                "solution_markdown": "$P = m \\cdot g = 2{,}0 \\times 9{,}8 = 19{,}6\\,\\text{N}$.",
                "points": 6.0,
            },
            {
                "id": "q2",
                "prompt_markdown": "En appliquant la 2e loi de Newton projetée selon la pente, calculer la norme de l'accélération $a$ (en $\\text{m}\\cdot\\text{s}^{-2}$).",
                "question_type": "numeric",
                "expected_answer": "4.9 m/s²",
                "expected_numeric": 4.9,
                "unit": "m/s²",
                "tolerance_pct": 2.5,
                "hints": [
                    "Selon la pente, la réaction normale $\\vec{R}_N$ a une composante nulle.",
                    "La composante tangentielle du poids vaut $P_x = m g \\sin(\\alpha)$.",
                    "Donc $a = g \\sin(30^\\circ) = 9{,}8 \\times 0{,}5$.",
                ],
                "solution_markdown": "Par la 2e loi de Newton : $m a = m g \\sin(\\alpha) \\Rightarrow a = g \\sin(30^\\circ) = 9{,}8 \\times 0{,}5 = 4{,}9\\,\\text{m}\\cdot\\text{s}^{-2}$.",
                "points": 8.0,
            },
            {
                "id": "q3",
                "prompt_markdown": "Quelle est la valeur de la réaction normale $R_N = m g \\cos(30^\\circ)$ (arrondie à 0,1 N) ?",
                "question_type": "numeric",
                "expected_answer": "17.0 N",
                "expected_numeric": 16.97,
                "unit": "N",
                "tolerance_pct": 2.5,
                "hints": [
                    "Il n'y a pas de mouvement perpendiculaire au plan, donc $\\sum F_y = 0$.",
                    "On en déduit $R_N = P_y = m g \\cos(\\alpha)$.",
                    "Calcule $19{,}6 \\times \\frac{\\sqrt{3}}{2} \\approx 19{,}6 \\times 0{,}866$.",
                ],
                "solution_markdown": "Projection orthogonale : $R_N - m g \\cos(30^\\circ) = 0 \\Rightarrow R_N = 19{,}6 \\times \\frac{\\sqrt{3}}{2} \\approx 17{,}0\\,\\text{N}$.",
                "points": 6.0,
            },
        ]
        return {
            "title": topic_prompt.strip()[:120] or "Mécanique — Dynamique sur un plan incliné",
            "statement_markdown": statement,
            "questions": questions,
        }

    if vis == "interval":
        statement = (
            "On considère les deux intervalles réels $I = [-2 ; 3]$ et $J = [0 ; 5[$ représentés ci-dessous "
            "sur la droite réelle $\\mathbb{R}$.\n\n"
            "```clair-interval\n"
            '{"title":"Intervalles I = [-2 ; 3] et J = [0 ; 5[","intervals":[{"label":"I","min":-2,"max":3,"minClosed":true,"maxClosed":true,"color":"indigo"},{"label":"J","min":0,"max":5,"minClosed":true,"maxClosed":false,"color":"emerald"}],"showOperation":"both","showSetNotation":true}\n'
            "```"
        )
        questions = [
            {
                "id": "q1",
                "prompt_markdown": "Traduire l'appartenance $x \\in [-2 ; 2]$ sous forme d'encadrement (ensemble des réels $x$ tels que…).",
                "question_type": "mcq",
                "choices": ["-2 ≤ x ≤ 2", "-2 < x < 2", "-2 ≤ x < 2", "x ≤ -2 ou x ≥ 2"],
                "expected_answer": "-2 ≤ x ≤ 2",
                "hints": [
                    "Les crochets `[` et `]` tournés vers l'intérieur signifient que les bornes sont incluses.",
                    "Une borne incluse se traduit par une inégalité large (`≤`).",
                    "Donc $x \\in [-2 ; 2] \\iff -2 \\le x \\le 2$.",
                ],
                "solution_markdown": "Comme les deux crochets sont fermés, $-2$ et $2$ appartiennent à l'intervalle : $[-2 ; 2] = \\{x \\in \\mathbb{R} \\mid -2 \\le x \\le 2\\}$.",
                "points": 6.0,
            },
            {
                "id": "q2",
                "prompt_markdown": "Déterminer l'intersection $I \\cap J$ des intervalles $I = [-2 ; 3]$ et $J = [0 ; 5[$.",
                "question_type": "mcq",
                "choices": ["[0 ; 3]", "]0 ; 3[", "[-2 ; 5[", "[3 ; 5["],
                "expected_answer": "[0 ; 3]",
                "hints": [
                    "L'intersection $I \\cap J$ regroupe les réels qui appartiennent **à la fois** à $I$ et à $J$.",
                    "On prend la plus grande borne inférieure ($\\max(-2, 0) = 0$) et la plus petite borne supérieure ($\\min(3, 5) = 3$).",
                    "$0$ et $3$ appartiennent tous deux à $I$ et à $J$, donc les crochets sont fermés : $[0 ; 3]$.",
                ],
                "solution_markdown": "$I \\cap J = [-2 ; 3] \\cap [0 ; 5[ = [0 ; 3] = \\{x \\in \\mathbb{R} \\mid 0 \\le x \\le 3\\}$.",
                "points": 7.0,
            },
            {
                "id": "q3",
                "prompt_markdown": "Déterminer la réunion $I \\cup J$ des intervalles $I = [-2 ; 3]$ et $J = [0 ; 5[$.",
                "question_type": "mcq",
                "choices": ["[-2 ; 5[", "[-2 ; 5]", "[0 ; 3]", "]-2 ; 5["],
                "expected_answer": "[-2 ; 5[",
                "hints": [
                    "La réunion $I \\cup J$ regroupe les réels qui appartiennent à $I$ **ou** à $J$.",
                    "Comme $I$ et $J$ se chevauchent, la réunion forme un seul intervalle de $-2$ à $5$.",
                    "$-2$ est inclus dans $I$ (crochet fermé), mais $5$ est exclu de $J$ (crochet ouvert) : $[-2 ; 5[$.",
                ],
                "solution_markdown": "$I \\cup J = [-2 ; 5[ = \\{x \\in \\mathbb{R} \\mid -2 \\le x < 5\\}$.",
                "points": 7.0,
            },
        ]
        return {
            "title": topic_prompt.strip()[:120] or "Intervalles réels — Encadrements, intersection et réunion",
            "statement_markdown": statement,
            "questions": questions,
        }

    statement = (
        "On considère la fonction définie sur $\\mathbb{R}$ par $f(x) = x^3 - 3x$.\n\n"
        "```clair-plot\n"
        '{"title":"Courbe de f(x) = x³ - 3x","domain":[-2.8,2.8],"range":[-4,4],"functions":[{"expr":"x^3-3*x","label":"f(x)=x³-3x"}],"points":[{"x":-1,"y":2,"label":"A(-1;2)"},{"x":1,"y":-2,"label":"B(1;-2)"}]}\n'
        "```\n\n"
        "```clair-variation\n"
        '{"title":"Tableau de signes et variations","xValues":["-∞","-1","1","+∞"],"rows":[{"label":"f\'(x)","type":"sign","values":["+","0","-","0","+"]},{"label":"f(x)","type":"variation","items":[{"value":"-∞","pos":"bottom"},{"value":"2","pos":"top"},{"value":"-2","pos":"bottom"},{"value":"+∞","pos":"top"}]}]}\n'
        "```"
    )
    questions = [
        {
            "id": "q1",
            "prompt_markdown": "Calculer la valeur du maximum local $f(-1)$.",
            "question_type": "numeric",
            "expected_answer": "2",
            "expected_numeric": 2.0,
            "unit": "",
            "tolerance_pct": 1.0,
            "hints": [
                "Remplace $x$ par $-1$ dans $f(x) = x^3 - 3x$.",
                "Attention aux signes : $(-1)^3 = -1$ et $-3 \\times (-1) = +3$.",
                "$f(-1) = -1 + 3 = 2$.",
            ],
            "solution_markdown": "$f(-1) = (-1)^3 - 3(-1) = -1 + 3 = 2$.",
            "points": 6.0,
        },
        {
            "id": "q2",
            "prompt_markdown": "Quelle est l'expression de la dérivée $f'(x)$ ?",
            "question_type": "mcq",
            "choices": ["3x² - 3", "3x² + 3", "x² - 3", "3x - 3"],
            "expected_answer": "3x² - 3",
            "hints": [
                "La dérivée de $x^n$ est $n x^{n-1}$.",
                "Dérive chaque terme séparément : $(x^3)' = 3x^2$ et $(-3x)' = -3$.",
                "On obtient $f'(x) = 3x^2 - 3 = 3(x-1)(x+1)$.",
            ],
            "solution_markdown": "$f'(x) = 3x^2 - 3 = 3(x-1)(x+1)$, qui s'annule bien en $x = -1$ et $x = 1$.",
            "points": 7.0,
        },
        {
            "id": "q3",
            "prompt_markdown": "Calculer $f'(2)$, le coefficient directeur de la tangente en $x = 2$.",
            "question_type": "numeric",
            "expected_answer": "9",
            "expected_numeric": 9.0,
            "unit": "",
            "tolerance_pct": 1.0,
            "hints": [
                "Utilise l'expression $f'(x) = 3x^2 - 3$.",
                "Remplace $x$ par $2$ : $3 \\times 2^2 - 3$.",
                "$3 \\times 4 - 3 = 12 - 3 = 9$.",
            ],
            "solution_markdown": "$f'(2) = 3 \\times 2^2 - 3 = 12 - 3 = 9$.",
            "points": 7.0,
        },
    ]
    return {
        "title": topic_prompt.strip()[:120] or f"Étude de fonction ({level}) — {exercise_format}",
        "statement_markdown": statement,
        "questions": questions,
    }


def _normalize_comparable_answer(raw: str) -> str:
    """Normalise une réponse courte/QCM pour tolérer délimiteurs LaTeX, espaces et symboles équivalents."""
    text = (raw or "").strip()
    text = text.replace("$", "").replace("\\(", "").replace("\\)", "")
    text = text.replace("\\cup", "u").replace("∪", "u")
    text = text.replace("\\le", "<=").replace("≤", "<=").replace("\\ge", ">=").replace("≥", ">=")
    text = text.replace("−", "-").replace("–", "-").replace(";", ",")
    text = re.sub(r"\s+", "", text)
    return text.lower()


def build_high_reasoning_exercise_route(
    settings: FlashbackSettingsAdapter,
    *,
    difficulty_level: int = 5,
    rationale: str = "Génération d'exercice en réflexion HIGH avec triple vérification multi-méthodes.",
) -> ModelRouteDecision:
    """Construit une route en réflexion HIGH (`thinking_budget=16384`) avec budget de sortie généreux."""
    base = ModelRouter(settings).route(
        task=AiTaskKind.STEM_PROOFS_AND_GRADING,
        difficulty=difficulty_tier_from_level_10(difficulty_level),
    )
    return ModelRouteDecision(
        model_id=base.model_id,
        thinking_budget=16_384,
        temperature=min(base.temperature, 0.25),
        max_output_tokens=max(base.max_output_tokens, 24_576),
        use_explicit_context_cache=False,
        rationale=rationale,
    )


def _normalize_questions(raw_questions: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_questions, list):
        return []
    out: list[dict[str, Any]] = []
    for idx, q in enumerate(raw_questions[:8], start=1):
        if not isinstance(q, dict):
            continue
        prompt = str(q.get("prompt_markdown") or q.get("question") or "").strip()
        if not prompt:
            continue
        qtype = str(q.get("question_type") or "open").strip().lower()
        if qtype not in ("numeric", "mcq", "open"):
            qtype = "open"
        raw_hints = q.get("hints")
        hints = [str(h).strip() for h in raw_hints if str(h).strip()][:3] if isinstance(raw_hints, list) else []
        while len(hints) < 3:
            hints.append(
                [
                    "Relis attentivement les données de l'énoncé et identifie la formule ou le théorème applicable.",
                    "Pose l'expression littérale avant toute application numérique et vérifie les unités.",
                    "Vérifie les signes et l'ordre de grandeur de ton calcul intermédiaire.",
                ][len(hints)]
            )
        exp_num = q.get("expected_numeric")
        if not isinstance(exp_num, (int, float)) or isinstance(exp_num, bool):
            exp_num = safe_eval_numeric_expression(str(q.get("expected_answer") or "")) if qtype == "numeric" else None
        raw_accepted = q.get("accepted_answers")
        accepted_answers = (
            [str(a).strip()[:400] for a in raw_accepted if str(a).strip()][:8]
            if isinstance(raw_accepted, list)
            else []
        )
        choices = (
            [str(c).strip() for c in (q.get("choices") or []) if str(c).strip()][:6]
            if qtype == "mcq"
            else []
        )
        expected_str = str(q.get("expected_answer") or "").strip()
        if qtype == "mcq" and choices and expected_str and expected_str not in choices:
            norm_exp = _normalize_comparable_answer(expected_str)
            for ch in choices:
                if _normalize_comparable_answer(ch) == norm_exp:
                    expected_str = ch
                    break
        out.append(
            {
                "id": str(q.get("id") or f"q{idx}")[:24],
                "prompt_markdown": prompt,
                "question_type": qtype,
                "choices": choices,
                "expected_answer": expected_str,
                "accepted_answers": accepted_answers,
                "expected_numeric": float(exp_num) if isinstance(exp_num, (int, float)) else None,
                "unit": str(q.get("unit") or "").strip()[:24],
                "tolerance_pct": float(q.get("tolerance_pct") or 2.0),
                "hints": hints,
                "solution_markdown": str(q.get("solution_markdown") or "").strip(),
                "verification_notes": str(q.get("verification_notes") or "").strip()[:800],
                "points": float(q.get("points") or 4.0),
            }
        )
    total_pts = sum(q["points"] for q in out)
    if out and total_pts > 0 and abs(total_pts - 20.0) > 0.05:
        factor = 20.0 / total_pts
        for q in out:
            q["points"] = round(q["points"] * factor, 2)
    return out


async def generate_stem_exercise(
    db: Session,
    settings: FlashbackSettingsAdapter,
    vertex: VertexGenAiAdapter,
    *,
    user_id: str,
    theme_id: str | None = None,
    discipline: str = "math",
    level: str = "terminale",
    exercise_format: str = "guided_steps",
    visual_types: list[str] | None = None,
    topic_prompt: str = "",
    difficulty_level: int = 5,
    source_origin: str = "studio",
) -> StemExerciseSession:
    clean_disc = discipline if discipline in VALID_DISCIPLINES else "math"
    disc_meta = DISCIPLINE_META[clean_disc]
    clean_level = level if level in VALID_LEVELS else "terminale"
    clean_fmt = exercise_format if exercise_format in VALID_FORMATS else "guided_steps"
    if visual_types is None:
        clean_vis = list(disc_meta["default_visuals"])
    else:
        clean_vis = [v for v in visual_types if v in VALID_VISUAL_TYPES][:4]
        if not clean_vis and disc_meta["visual_required"]:
            clean_vis = list(disc_meta["default_visuals"])

    course_context = ""
    if theme_id:
        theme = db.scalar(select(Theme).where(Theme.id == theme_id, Theme.user_id == user_id))
        if not theme:
            raise ValueError("Thème introuvable.")
        bundle = compile_theme_context_bundle(
            db,
            user_id=user_id,
            theme_id=theme_id,
            settings=settings,
            focus_query=topic_prompt[:300],
        )
        course_context = (getattr(bundle, "context_markdown", "") or "")[:24_000]

    model_id = "demo-stem"
    is_demo_only = vertex is None or (
        settings.demo_mode and getattr(vertex, "_sdk_client", None) is None
    )
    if is_demo_only:
        payload = _demo_exercise_payload(clean_disc, clean_level, clean_fmt, clean_vis, topic_prompt)
    else:
        vis_list = ", ".join(f"`clair-{v}`" for v in clean_vis)
        visual_instruction = (
            f"- Inclus OBLIGATOIREMENT dans `statement_markdown` au moins un bloc schéma vectoriel parmi : {vis_list} "
            "(JSON valide à l'intérieur du bloc clôturé ```clair-... ).\n"
            if clean_vis
            else "- Aucun schéma vectoriel obligatoire : privilégie un énoncé clair, des documents/textes ou tableaux Markdown authentiques adaptés à la discipline.\n"
        )
        sys_prompt = (
            f"Tu es un {disc_meta['professor_role']}. "
            "Génère un exercice rigoureux, 100 % autosuffisant (toutes données, documents, constantes et unités explicites), "
            "au format JSON strict (aucun texte hors JSON).\n"
            f"{build_difficulty_10_directive(difficulty_level)}\n"
            "RÈGLES PÉDAGOGIQUES STRICTES :\n"
            f"- Discipline : {disc_meta['label']} (`{clean_disc}`) | Niveau : {clean_level} | Format : {clean_fmt}.\n"
            f"{visual_instruction}"
            "- COHÉRENCE GRAPHIQUE STRICTE (`clair-plot`) : pour une courbe de lecture graphique définie par des points remarquables (A, B, C…), "
            "utilise TOUJOURS `\"functions\":[{\"label\":\"Cf\",\"points\":[[-4,-5],[-2,2],...]}]` (spline monotone passant EXACTEMENT par chaque point) "
            "au lieu d'inventer un polynôme `expr` approximatif ; si tu donnes une formule `expr`, vérifie que chaque point `(x, y)` satisfait EXACTEMENT `y = f(x)`.\n"
            "- Produis 3 à 5 questions progressives (`numeric`, `mcq` ou `open`), total = 20 points.\n"
            "- Chaque question DOIT contenir 3 indices graduels `hints` : "
            "[1: rappel de notion, 2: piste de méthode, 3: amorce de réponse/calcul] sans donner directement la réponse finale dans l'indice 1.\n"
            f"{TRIPLE_VERIFICATION_GENERATION_RULE}\n"
            "- Format JSON attendu :\n"
            '{"title":"...","statement_markdown":"...","questions":[{"id":"q1","prompt_markdown":"...","question_type":"numeric|mcq|open","choices":[],"expected_answer":"...","accepted_answers":["..."],"expected_numeric":4.9,"unit":"m/s²","tolerance_pct":2.0,"hints":["...","...","..."],"solution_markdown":"...","verification_notes":"Méthode 1 : ... | Méthode 2 : ...","points":6}]}\n'
        )
        user_msg = f"Sujet demandé : {topic_prompt.strip() or 'Exercice représentatif du chapitre.'}"
        if course_context:
            user_msg += f"\n\nExtraits du cours de référence :\n{course_context[:14000]}"

        route = build_high_reasoning_exercise_route(
            settings,
            difficulty_level=difficulty_level,
            rationale="Génération d'exercice en réflexion HIGH avec triple relecture et double vérification.",
        )
        req = GenerationRequest(
            prompt=user_msg,
            system_instruction=sys_prompt,
            response_mime_type="application/json",
        )
        resp = await asyncio.to_thread(vertex.generate_text, req, route)
        model_id = resp.model_id or route.model_id or "vertex-stem"
        parsed = parse_llm_json_object(resp.text)
        if not parsed or not parsed.get("questions"):
            payload = _demo_exercise_payload(clean_disc, clean_level, clean_fmt, clean_vis, topic_prompt)
        else:
            payload = parsed

    questions = _normalize_questions(payload.get("questions"))
    if not questions:
        fallback = _demo_exercise_payload(clean_disc, clean_level, clean_fmt, clean_vis, topic_prompt)
        questions = _normalize_questions(fallback["questions"])
        payload["statement_markdown"] = payload.get("statement_markdown") or fallback["statement_markdown"]
        payload["title"] = payload.get("title") or fallback["title"]

    session = StemExerciseSession(
        user_id=user_id,
        theme_id=theme_id,
        discipline=clean_disc,
        level=clean_level,
        exercise_format=clean_fmt,
        visual_types_json=clean_vis,
        title=str(payload.get("title") or "Exercice Maths & Physique")[:240],
        topic_prompt=topic_prompt.strip()[:1000],
        statement_markdown=str(payload.get("statement_markdown") or "").strip(),
        questions_json=questions,
        student_answers_json={},
        revealed_hints_json={},
        grading_json=None,
        score_20=None,
        status="in_progress",
        source_origin=source_origin if source_origin in ("studio", "chat") else "studio",
        model_id=model_id,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


async def grade_single_question(
    settings: FlashbackSettingsAdapter,
    vertex: VertexGenAiAdapter,
    question: dict[str, Any],
    student_answer: str,
    *,
    statement_markdown: str = "",
) -> dict[str, Any]:
    ans = (student_answer or "").strip()
    max_pts = float(question.get("points") or 4.0)
    qtype = str(question.get("question_type") or "open")
    expected = str(question.get("expected_answer") or "").strip()
    accepted_list = [
        str(a).strip() for a in (question.get("accepted_answers") or []) if str(a).strip()
    ]
    solution = str(question.get("solution_markdown") or expected).strip()
    verif_notes = str(question.get("verification_notes") or "").strip()

    if not ans:
        return {
            "question_id": question["id"],
            "is_correct": False,
            "earned_points": 0.0,
            "max_points": max_pts,
            "feedback_markdown": f"Aucune réponse saisie. **Méthode attendue** : {solution}",
        }

    norm_ans = _normalize_comparable_answer(ans)
    comparable_targets = {_normalize_comparable_answer(expected)} | {
        _normalize_comparable_answer(a) for a in accepted_list
    }
    comparable_targets.discard("")

    if qtype == "mcq":
        is_ok = ans.lower() == expected.lower() or (bool(norm_ans) and norm_ans in comparable_targets)
        return {
            "question_id": question["id"],
            "is_correct": is_ok,
            "earned_points": max_pts if is_ok else 0.0,
            "max_points": max_pts,
            "feedback_markdown": (
                f"Exact ! {solution}"
                if is_ok
                else f"Réponse attendue : **{expected}** (tu as répondu « {ans} »). {solution}"
            ),
        }

    if qtype == "numeric" and isinstance(question.get("expected_numeric"), (int, float)):
        exp_num = float(question["expected_numeric"])
        tol = float(question.get("tolerance_pct") or 2.0)
        is_ok, parsed_val = check_numeric_answer(ans, exp_num, tol)
        if is_ok or (bool(norm_ans) and norm_ans in comparable_targets):
            return {
                "question_id": question["id"],
                "is_correct": True,
                "earned_points": max_pts,
                "max_points": max_pts,
                "feedback_markdown": f"Bravo ! Valeur exacte dans la tolérance ({tol:.0f} %). {solution}",
            }
        detail = f"Valeur lue : `{parsed_val:g}` au lieu de `{exp_num:g}`." if parsed_val is not None else "Format numérique non reconnu."
        return {
            "question_id": question["id"],
            "is_correct": False,
            "earned_points": 0.0,
            "max_points": max_pts,
            "feedback_markdown": f"Pas tout à fait. {detail} **Correction** : {solution}",
        }

    # Correspondance exacte normalisée sur `expected_answer` ou `accepted_answers` -> 100 % juste sans ambiguïté
    if norm_ans and norm_ans in comparable_targets:
        return {
            "question_id": question["id"],
            "is_correct": True,
            "earned_points": max_pts,
            "max_points": max_pts,
            "feedback_markdown": f"Exact ! {solution}",
        }

    from app.offline_mode import is_offline_mode

    offline = is_offline_mode(getattr(settings, "clair_settings", None))
    is_demo_only = offline or vertex is None or (
        settings.demo_mode and getattr(vertex, "_sdk_client", None) is None
    )
    if is_demo_only:
        exp_tokens = {w.lower() for w in re.findall(r"[a-zA-Z0-9éèêàùç]+", expected) if len(w) > 2}
        ans_tokens = {w.lower() for w in re.findall(r"[a-zA-Z0-9éèêàùç]+", ans) if len(w) > 2}
        overlap = len(exp_tokens & ans_tokens) / max(1, len(exp_tokens))
        is_ok = overlap >= 0.5
        earned = round(max_pts * (1.0 if is_ok else min(0.5, overlap)), 2)
        offline_note = " *(Évaluation locale hors-ligne)*" if offline else ""
        return {
            "question_id": question["id"],
            "is_correct": is_ok,
            "earned_points": earned,
            "max_points": max_pts,
            "feedback_markdown": f"{'Bonne démarche !' if is_ok else 'Démarche incomplète.'}{offline_note} {solution}",
        }

    sys_prompt = (
        "Tu es professeur agrégé correcteur, bienveillant et d'une rigueur mathématique/scientifique absolue.\n"
        f"{TRIPLE_VERIFICATION_GRADING_RULE}\n"
        "Renvoie UNIQUEMENT un JSON strict : "
        '{"is_correct":true,"ratio":0.0..1.0,"feedback_markdown":"Explication diagnostique claire"}'
    )
    accepted_block = (
        f"\nFormes équivalentes acceptées : {', '.join(accepted_list)}" if accepted_list else ""
    )
    verif_block = f"\nNotes de vérification du générateur : {verif_notes}" if verif_notes else ""
    stmt_block = (
        f"Énoncé complet de l'exercice (incluant courbes/données) :\n{statement_markdown[:8000]}\n\n"
        if statement_markdown.strip()
        else ""
    )
    user_msg = (
        f"{stmt_block}"
        f"Question posée : {question.get('prompt_markdown')}\n"
        f"Réponse canonique fournie par l'agent générateur : {expected}"
        f"{accepted_block}\n"
        f"Corrigé détaillé fourni par l'agent générateur : {solution}"
        f"{verif_block}\n\n"
        f"Réponse de l'élève : {ans}"
    )
    route = ModelRouter(settings).route(
        task=AiTaskKind.STEM_PROOFS_AND_GRADING,
        difficulty=DifficultyTier.HARD,
    )
    req = GenerationRequest(
        prompt=user_msg,
        system_instruction=sys_prompt,
        response_mime_type="application/json",
    )
    resp = await asyncio.to_thread(vertex.generate_text, req, route)
    parsed = parse_llm_json_object(resp.text) or {}
    ratio = max(0.0, min(1.0, float(parsed.get("ratio") or (1.0 if parsed.get("is_correct") else 0.0))))
    is_ok = bool(parsed.get("is_correct")) or ratio >= 0.8
    fb = str(parsed.get("feedback_markdown") or solution).strip()
    return {
        "question_id": question["id"],
        "is_correct": is_ok,
        "earned_points": round(max_pts * ratio, 2),
        "max_points": max_pts,
        "feedback_markdown": fb,
    }


async def grade_stem_exercise_session(
    db: Session,
    settings: FlashbackSettingsAdapter,
    vertex: VertexGenAiAdapter,
    session: StemExerciseSession,
    answers: dict[str, str],
) -> StemExerciseSession:
    clean_answers = {str(k): str(v or "").strip()[:4000] for k, v in answers.items()}
    results: list[dict[str, Any]] = []
    earned_total = 0.0
    max_total = 0.0

    for q in session.questions_json or []:
        qid = str(q.get("id") or "")
        res = await grade_single_question(
            settings,
            vertex,
            q,
            clean_answers.get(qid, ""),
            statement_markdown=session.statement_markdown or "",
        )
        results.append(res)
        earned_total += float(res["earned_points"])
        max_total += float(res["max_points"])

        if session.theme_id and not res["is_correct"]:
            db.add(
                FailedQuestionEntry(
                    user_id=session.user_id,
                    theme_id=session.theme_id,
                    question_stem=f"[{session.title}] {q.get('prompt_markdown', '')}",
                    choices_json=list(q.get("choices") or []),
                    correct_answer=str(q.get("expected_answer") or ""),
                    wrong_user_answer=clean_answers.get(qid, "(sans réponse)"),
                    explanation_markdown=str(q.get("solution_markdown") or res["feedback_markdown"]),
                    difficulty_tier="medium",
                )
            )

    score_20 = round((earned_total / max(1e-6, max_total)) * 20.0, 1) if max_total > 0 else 0.0
    session.student_answers_json = clean_answers
    session.grading_json = {
        "results": results,
        "earned_points": round(earned_total, 2),
        "max_points": round(max_total, 2),
        "score_20": score_20,
    }
    session.score_20 = score_20
    session.status = "graded"
    session.updated_at = utc_now()
    db.commit()
    db.refresh(session)
    return session


def convert_stem_session_to_flashcards(
    db: Session,
    session: StemExerciseSession,
    target_theme_id: str | None = None,
) -> list[dict[str, Any]]:
    theme_id = target_theme_id or session.theme_id
    if not theme_id:
        raise ValueError("Un thème cible est requis pour créer des flashcards FSRS.")
    theme = db.scalar(select(Theme).where(Theme.id == theme_id, Theme.user_id == session.user_id))
    if not theme:
        raise ValueError("Thème cible introuvable.")

    fset = db.scalar(
        select(FlashcardSet).where(
            FlashcardSet.user_id == session.user_id,
            FlashcardSet.theme_id == theme_id,
            FlashcardSet.label == "Exos Maths & Physique",
        )
    )
    if not fset:
        fset = FlashcardSet(
            user_id=session.user_id,
            theme_id=theme_id,
            label="Exos Maths & Physique",
            difficulty_tier="medium",
        )
        db.add(fset)
        db.flush()

    grading_results = {
        r["question_id"]: r for r in ((session.grading_json or {}).get("results") or [])
    }
    targets = [
        q
        for q in (session.questions_json or [])
        if not grading_results or not grading_results.get(q["id"], {}).get("is_correct", False)
    ]
    if not targets:
        targets = list(session.questions_json or [])[:3]

    created: list[dict[str, Any]] = []
    for q in targets[:5]:
        front = f"**{session.title}** — {q.get('prompt_markdown', '')}"
        back = f"**Réponse** : {q.get('expected_answer', '')}\n\n{q.get('solution_markdown', '')}"
        card = Flashcard(
            user_id=session.user_id,
            set_id=fset.id,
            theme_id=theme_id,
            card_kind="standard",
            difficulty_tier="medium",
            front_markdown=front.strip(),
            back_markdown=back.strip(),
        )
        db.add(card)
        db.flush()
        created.append({"id": card.id, "front_markdown": card.front_markdown, "back_markdown": card.back_markdown})

    db.commit()
    return created


def serialize_stem_session(session: StemExerciseSession) -> dict[str, Any]:
    revealed = session.revealed_hints_json or {}
    is_graded = session.status == "graded"
    public_questions = []
    for q in session.questions_json or []:
        qid = str(q.get("id") or "")
        hint_count = int(revealed.get(qid, 0) or 0)
        hints_all = list(q.get("hints") or [])
        item: dict[str, Any] = {
            "id": qid,
            "prompt_markdown": q.get("prompt_markdown", ""),
            "question_type": q.get("question_type", "open"),
            "choices": q.get("choices") or [],
            "unit": q.get("unit", ""),
            "points": q.get("points", 4.0),
            "total_hints": len(hints_all),
            "revealed_hints": hints_all[:hint_count],
        }
        if is_graded:
            item["expected_answer"] = q.get("expected_answer", "")
            item["solution_markdown"] = q.get("solution_markdown", "")
        public_questions.append(item)

    return {
        "id": session.id,
        "theme_id": session.theme_id,
        "discipline": session.discipline,
        "level": session.level,
        "exercise_format": session.exercise_format,
        "visual_types": list(session.visual_types_json or []),
        "title": session.title,
        "topic_prompt": session.topic_prompt,
        "statement_markdown": session.statement_markdown,
        "questions": public_questions,
        "student_answers": dict(session.student_answers_json or {}),
        "revealed_hints": dict(revealed),
        "grading": session.grading_json,
        "score_20": session.score_20,
        "status": session.status,
        "source_origin": session.source_origin,
        "model_id": session.model_id,
        "created_at": session.created_at.isoformat() if session.created_at else None,
        "updated_at": session.updated_at.isoformat() if session.updated_at else None,
    }
