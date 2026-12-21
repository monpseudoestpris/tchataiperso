"""Moteur IA du Studio Code : génération d'exercices, revue de code structurée, Coach Socratique et fiches (ADR-0015).

Aucune exécution de code utilisateur côté serveur (zéro RCE).
Repli déterministe de démonstration lorsqu'aucune clé LLM n'est configurée.
"""

from __future__ import annotations

import logging
import re
from typing import Any

import httpx

from .code_catalog import EXERCISE_KIND_IDS, LEVEL_IDS
from .courses_router_ai import extract_json_object
from .google_cloud import ProviderError, check_response, has_llm_access, json_body, post_chat_completion

_logger = logging.getLogger("uvicorn.error")

CODE_FAST_MODEL = "google/gemini-3.8-flash"
CODE_FALLBACK_MODEL = "google/gemini-3.5-flash-lite"


async def _call_code_llm(
    settings: Any,
    messages: list[dict[str, str]],
    *,
    max_tokens: int = 3200,
    temperature: float = 0.35,
    timeout_seconds: float = 60.0,
) -> str | None:
    """Appelle le modèle rapide (repli flash-lite). Retourne `None` si aucun LLM n'est configuré."""
    if not has_llm_access(settings):
        return None
    last_exc: Exception | None = None
    for candidate in (CODE_FAST_MODEL, CODE_FALLBACK_MODEL):
        payload = {
            "model": candidate,
            "stream": False,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "messages": messages,
        }
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(timeout_seconds, connect=10.0),
                follow_redirects=False,
            ) as client:
                resp = await post_chat_completion(settings, payload, client=client, provider_label="Studio Code")
            check_response(resp, "Studio Code")
            body = json_body(resp, "Studio Code")
            text = (((body.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
            if text:
                return text
        except (httpx.HTTPError, ProviderError) as exc:
            from .offline_mode import OfflineModeError

            if isinstance(exc, OfflineModeError):
                raise
            last_exc = exc
            _logger.warning("Studio Code : échec du modèle %s (%s)", candidate, type(exc).__name__)
    raise ProviderError(f"Studio Code : modèles indisponibles ({type(last_exc).__name__ if last_exc else 'inconnu'}).")


def _clean_str_list(items: Any, limit: int = 5) -> list[str]:
    if not isinstance(items, list):
        return []
    out: list[str] = []
    for item in items:
        text = str(item or "").strip()
        if text:
            out.append(text[:600])
        if len(out) >= limit:
            break
    return out


def _clean_tests(items: Any) -> list[dict[str, str]]:
    if not isinstance(items, list):
        return []
    out: list[dict[str, str]] = []
    for idx, item in enumerate(items[:8], start=1):
        if not isinstance(item, dict):
            continue
        out.append(
            {
                "name": str(item.get("name") or f"Cas {idx}").strip()[:120],
                "input": str(item.get("input") or "").strip()[:300],
                "expected": str(item.get("expected") or "").strip()[:300],
            }
        )
    return out


def _clean_concepts(items: Any) -> list[dict[str, str]]:
    if not isinstance(items, list):
        return []
    out: list[dict[str, str]] = []
    for item in items[:6]:
        if not isinstance(item, dict):
            continue
        front = str(item.get("front") or "").strip()[:300]
        back = str(item.get("back") or "").strip()[:800]
        if front and back:
            out.append(
                {
                    "front": front,
                    "back": back,
                    "code_snippet": str(item.get("code_snippet") or "").strip()[:800],
                }
            )
    return out


# --------------------------------------------------------- fallback démo


def _demo_exercise(tech_label: str, editor_lang: str, level: str, kind: str, theme: str) -> dict[str, Any]:
    theme_clean = theme or "Fondamentaux"
    if editor_lang == "python":
        starter = (
            "def group_by_initial(words: list[str]) -> dict[str, list[str]]:\n"
            "    \"\"\"Regroupe les mots non vides par initiale en minuscule.\"\"\"\n"
            "    # TODO: implémente la logique ici\n"
            "    return {}\n"
        )
        if kind == "debug":
            starter = (
                "def group_by_initial(words: list[str], acc: dict[str, list[str]] = {}) -> dict[str, list[str]]:\n"
                "    for word in words:\n"
                "        first = word[0].lower()\n"
                "        acc[first].append(word)\n"
                "    return acc\n"
            )
        solution = (
            "def group_by_initial(words: list[str]) -> dict[str, list[str]]:\n"
            "    grouped: dict[str, list[str]] = {}\n"
            "    for raw in words:\n"
            "        word = raw.strip()\n"
            "        if not word:\n"
            "            continue\n"
            "        grouped.setdefault(word[0].lower(), []).append(word)\n"
            "    return grouped\n"
        )
    elif editor_lang in ("typescript", "javascript", "tsx"):
        starter = (
            "export function groupByInitial(words: string[]): Record<string, string[]> {\n"
            "  // TODO: regroupe les mots non vides par initiale en minuscule\n"
            "  return {};\n"
            "}\n"
        )
        solution = (
            "export function groupByInitial(words: string[]): Record<string, string[]> {\n"
            "  const grouped: Record<string, string[]> = {};\n"
            "  for (const raw of words) {\n"
            "    const word = raw.trim();\n"
            "    if (!word) continue;\n"
            "    const initial = word[0].toLowerCase();\n"
            "    (grouped[initial] ??= []).push(word);\n"
            "  }\n"
            "  return grouped;\n"
            "}\n"
        )
    elif editor_lang == "sql":
        starter = (
            "-- TODO: écris une requête SELECT retournant category et total_amount\n"
            "-- pour les commandes 'paid', triées par total_amount décroissant.\n"
            "SELECT\n"
            "  category\n"
            "FROM orders;\n"
        )
        solution = (
            "SELECT\n"
            "  category,\n"
            "  SUM(amount) AS total_amount\n"
            "FROM orders\n"
            "WHERE status = 'paid'\n"
            "GROUP BY category\n"
            "ORDER BY total_amount DESC;\n"
        )
    else:
        starter = f"// Exercice {tech_label} ({level}) — {theme_clean}\n// TODO: écris ta solution ici\n"
        solution = f"// Solution idiomatique {tech_label} ({level}) pour {theme_clean}\n"

    return {
        "title": f"{tech_label} · {theme_clean} ({level})",
        "prompt_md": (
            f"### Objectif ({kind})\n\n"
            f"Pratique **{theme_clean}** en **{tech_label}** (niveau `{level}`).\n\n"
            "Complète le code dans l'éditeur en gérant proprement les entrées vides et la casse.\n\n"
            "#### Critères de réussite\n"
            "- Code clair, idiomatique et sans effet de bord involontaire\n"
            "- Gestion des cas limites (chaînes vides ou espaces)\n"
            "- Résultat conforme aux cas de test ci-dessous"
        ),
        "starter_code": starter,
        "solution_code": solution,
        "hints": [
            "Commence par normaliser chaque élément et ignorer les valeurs vides.",
            "Utilise une structure clé → liste et initialise l'entrée si elle n'existe pas encore.",
            "Vérifie la gestion des majuscules/minuscules avant d'insérer dans le résultat.",
        ],
        "tests": [
            {"name": "Cas nominal", "input": "['Alpha', 'beta', 'avion']", "expected": "{'a': ['Alpha', 'avion'], 'b': ['beta']}"},
            {"name": "Entrées vides", "input": "['', '  ', 'Code']", "expected": "{'c': ['Code']}"},
        ],
        "key_concepts": [
            {
                "front": f"{tech_label} : comment éviter les pièges d'initialisation de groupes ?",
                "back": "Initialiser un conteneur neuf dans la fonction (jamais en argument mutable par défaut) et vérifier les entrées vides.",
                "code_snippet": solution[:400],
            }
        ],
    }


def _demo_evaluation(exercise_title: str, starter_code: str, user_code: str, tests: list[dict[str, Any]]) -> dict[str, Any]:
    cleaned = user_code.strip()
    starter_cleaned = starter_code.strip()
    has_todo = bool(re.search(r"\bTODO\b", cleaned, flags=re.IGNORECASE))
    unchanged = cleaned == starter_cleaned or len(cleaned) < 12

    if unchanged or has_todo:
        score = 30 if not unchanged else 10
        verdict = "needs_work"
        summary = (
            "Le code semble incomplet (marqueur TODO encore présent ou identique au squelette). "
            "Complète l'implémentation puis soumets à nouveau."
        )
        passed = False
        line_comments = [
            {
                "line": 1,
                "severity": "warn",
                "message": "Implémentation incomplète détectée (repli local hors-LLM).",
            }
        ]
    else:
        score = 88
        verdict = "passed"
        summary = (
            f"Belle tentative sur « {exercise_title} » ! Le code est structuré et couvre la logique attendue "
            "(validation locale de démonstration ; configure une clé LLM pour une revue sémantique approfondie)."
        )
        passed = True
        line_comments = [
            {
                "line": 1,
                "severity": "info",
                "message": "Structure lisible et cohérente avec le format demandé.",
            }
        ]

    test_results = [
        {
            "name": str(t.get("name") or f"Cas {idx}"),
            "passed": passed,
            "detail": "Validé" if passed else "À finaliser avant validation",
        }
        for idx, t in enumerate(tests or [{"name": "Cas principal"}], start=1)
    ]

    return {
        "verdict": verdict,
        "score_pct": score,
        "summary": summary,
        "strengths": ["Code lisible et structuré"] if passed else ["Base de départ bien reprise"],
        "improvements": (
            ["Pense à comparer avec la solution idiomatique pour vérifier les cas limites."]
            if passed
            else ["Remplace le commentaire TODO par ta propre logique et gère les entrées vides."]
        ),
        "test_results": test_results,
        "line_comments": line_comments,
        "suggested_cards": [],
    }


# --------------------------------------------------------- opérations IA


async def generate_exercise(
    settings: Any,
    *,
    tech_label: str,
    editor_lang: str,
    level: str,
    kind: str,
    theme: str,
    bridge_tech: str = "",
) -> dict[str, Any]:
    """Génère un exercice structuré (énoncé, squelette, solution, 3 indices, tests, notions)."""
    safe_level = level if level in LEVEL_IDS else "L1"
    safe_kind = kind if kind in EXERCISE_KIND_IDS else "write"
    safe_theme = (theme or "Fondamentaux").strip()[:140]

    bridge_note = (
        f"L'apprenant maîtrise déjà {bridge_tech} : glisse si utile une courte analogie avec {bridge_tech}."
        if bridge_tech.strip()
        else ""
    )
    system_prompt = (
        "Tu es un mentor senior en génie logiciel qui conçoit des exercices pratiques progressifs en français. "
        "Réponds UNIQUEMENT par un objet JSON valide sans texte autour, avec les clés exactes : "
        "title (str), prompt_md (str Markdown clair en français), starter_code (str), solution_code (str), "
        "hints (liste de 3 indices progressifs en français), "
        "tests (liste de 2 à 4 objets {name, input, expected}), "
        "key_concepts (liste de 1 à 3 objets {front, back, code_snippet})."
    )
    user_prompt = (
        f"Technologie / langage : {tech_label} (mode éditeur : {editor_lang}).\n"
        f"Niveau : {safe_level}.\n"
        f"Format d'exercice : {safe_kind} "
        "(write = implémentation guidée, debug = code contenant 1-2 bugs subtils à corriger, "
        "fill = code réaliste avec zones TODO à compléter, refactor = code fonctionnel mais non-idiomatique à améliorer).\n"
        f"Thème : {safe_theme}.\n"
        f"{bridge_note}\n"
        "Le code doit être concis (10 à 40 lignes), réaliste et auto-contenu."
    )

    raw = await _call_code_llm(
        settings,
        [{"role": "system", "content": system_prompt}, {"role": "user", "content": user_prompt}],
        max_tokens=3000,
        temperature=0.45,
    )
    if raw is None:
        return _demo_exercise(tech_label, editor_lang, safe_level, safe_kind, safe_theme)

    parsed = extract_json_object(raw)
    if not isinstance(parsed, dict) or not str(parsed.get("prompt_md") or "").strip():
        return _demo_exercise(tech_label, editor_lang, safe_level, safe_kind, safe_theme)

    return {
        "title": str(parsed.get("title") or f"{tech_label} · {safe_theme}").strip()[:240],
        "prompt_md": str(parsed.get("prompt_md") or "").strip()[:8000],
        "starter_code": str(parsed.get("starter_code") or "").rstrip()[:12000],
        "solution_code": str(parsed.get("solution_code") or "").rstrip()[:12000],
        "hints": _clean_str_list(parsed.get("hints"), limit=3)
        or ["Relis attentivement les cas de test et découpe le problème étape par étape."],
        "tests": _clean_tests(parsed.get("tests")),
        "key_concepts": _clean_concepts(parsed.get("key_concepts")),
    }


async def evaluate_submission(
    settings: Any,
    *,
    tech_label: str,
    level: str,
    exercise_title: str,
    prompt_md: str,
    starter_code: str,
    solution_code: str,
    tests: list[dict[str, Any]],
    user_code: str,
) -> dict[str, Any]:
    """Évalue la soumission de code sans jamais l'exécuter sur le serveur."""
    system_prompt = (
        "Tu es un reviewer senior bienveillant et rigoureux. Analyse le code soumis par l'apprenant en français "
        "sans l'exécuter. Vérifie la justesse logique, les cas limites, la syntaxe et le caractère idiomatique. "
        "Réponds UNIQUEMENT par un objet JSON valide avec les clés exactes : "
        "verdict ('passed' | 'partial' | 'needs_work'), score_pct (int 0..100), summary (str), "
        "strengths (liste str), improvements (liste str), "
        "test_results (liste d'objets {name, passed: bool, detail}), "
        "line_comments (liste d'objets {line: int >= 1, severity: 'error'|'warn'|'info', message}), "
        "suggested_cards (liste de 0 à 2 objets {front, back, code_snippet})."
    )
    numbered_code = "\n".join(f"{idx}: {line}" for idx, line in enumerate(user_code.splitlines(), start=1))
    user_prompt = (
        f"Langage / techno : {tech_label} (niveau {level}).\n"
        f"Exercice : {exercise_title}\n"
        f"Énoncé :\n{prompt_md[:3000]}\n\n"
        f"Cas de test attendus :\n{tests}\n\n"
        f"Solution de référence (indicative, d'autres approches valides sont acceptées) :\n{solution_code[:3000]}\n\n"
        f"Code soumis par l'apprenant (lignes numérotées) :\n{numbered_code[:8000]}"
    )

    raw = await _call_code_llm(
        settings,
        [{"role": "system", "content": system_prompt}, {"role": "user", "content": user_prompt}],
        max_tokens=2600,
        temperature=0.2,
    )
    if raw is None:
        return _demo_evaluation(exercise_title, starter_code, user_code, tests)

    parsed = extract_json_object(raw)
    if not isinstance(parsed, dict):
        return _demo_evaluation(exercise_title, starter_code, user_code, tests)

    verdict = str(parsed.get("verdict") or "needs_work").strip().lower()
    if verdict not in ("passed", "partial", "needs_work"):
        verdict = "needs_work"
    try:
        score_pct = max(0, min(100, int(parsed.get("score_pct", 0))))
    except (TypeError, ValueError):
        score_pct = 0

    raw_tests = parsed.get("test_results") if isinstance(parsed.get("test_results"), list) else []
    test_results = [
        {
            "name": str(item.get("name") or f"Cas {idx}").strip()[:120],
            "passed": bool(item.get("passed")),
            "detail": str(item.get("detail") or "").strip()[:300],
        }
        for idx, item in enumerate(raw_tests[:10], start=1)
        if isinstance(item, dict)
    ]

    raw_comments = parsed.get("line_comments") if isinstance(parsed.get("line_comments"), list) else []
    line_comments: list[dict[str, Any]] = []
    max_line = max(1, len(user_code.splitlines()))
    for item in raw_comments[:12]:
        if not isinstance(item, dict):
            continue
        try:
            line_no = max(1, min(max_line, int(item.get("line", 1))))
        except (TypeError, ValueError):
            line_no = 1
        sev = str(item.get("severity") or "info").strip().lower()
        if sev not in ("error", "warn", "info"):
            sev = "info"
        msg = str(item.get("message") or "").strip()[:360]
        if msg:
            line_comments.append({"line": line_no, "severity": sev, "message": msg})

    return {
        "verdict": verdict,
        "score_pct": score_pct,
        "summary": str(parsed.get("summary") or "Revue terminée.").strip()[:1200],
        "strengths": _clean_str_list(parsed.get("strengths"), limit=5),
        "improvements": _clean_str_list(parsed.get("improvements"), limit=6),
        "test_results": test_results,
        "line_comments": line_comments,
        "suggested_cards": _clean_concepts(parsed.get("suggested_cards")),
    }


async def coach_reply(
    settings: Any,
    *,
    tech_label: str,
    level: str,
    exercise_title: str,
    prompt_md: str,
    user_code: str,
    history: list[dict[str, Any]],
    question: str,
    bridge_tech: str = "",
) -> str:
    """Coach Socratique contextuel : répond en lisant le code actuel sans dévoiler la solution complète."""
    if not has_llm_access(settings):
        return (
            f"Piste rapide pour **{exercise_title}** ({tech_label}) : relis les cas limites de l'énoncé "
            "et vérifie comment ton code traite une entrée vide ou inattendue. "
            "(Mode démonstration hors-LLM : configure une clé API pour un coaching détaillé.)"
        )

    bridge_note = f"Tu peux faire de brèves analogies avec {bridge_tech}." if bridge_tech.strip() else ""
    system_prompt = (
        f"Tu es un Coach Socratique en {tech_label} (niveau {level}). "
        "Réponds en français, de manière concise (4 à 8 lignes max), en guidant l'apprenant avec des pistes "
        "et de petits exemples abstraits. NE DONNE JAMAIS la solution complète de l'exercice sauf si l'utilisateur "
        "demande explicitement un micro-exemple de syntaxe. "
        f"{bridge_note}"
    )
    messages: list[dict[str, str]] = [
        {"role": "system", "content": system_prompt},
        {
            "role": "user",
            "content": (
                f"Contexte exercice : {exercise_title}\n"
                f"Énoncé : {prompt_md[:2500]}\n\n"
                f"Code actuel dans l'éditeur :\n```\n{user_code[:5000]}\n```"
            ),
        },
    ]
    for msg in history[-8:]:
        role = msg.get("role")
        content = str(msg.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            messages.append({"role": role, "content": content[:1500]})
    messages.append({"role": "user", "content": question.strip()[:1500]})

    reply = await _call_code_llm(settings, messages, max_tokens=900, temperature=0.4)
    return reply or "Je n'ai pas pu formuler de réponse pour l'instant. Réessaie dans un instant."


async def generate_lesson(
    settings: Any,
    *,
    tech_label: str,
    editor_lang: str,
    level: str,
    theme: str,
    kind: str = "lesson",
    bridge_tech: str = "",
) -> dict[str, Any]:
    """Génère un mini-cours ou une fiche mémo persistée."""
    safe_kind = "cheatsheet" if kind == "cheatsheet" else "lesson"
    safe_theme = (theme or "Fondamentaux").strip()[:140]
    safe_level = level if level in LEVEL_IDS else "L1"

    demo_payload = {
        "title": f"{'Fiche mémo' if safe_kind == 'cheatsheet' else 'Mini-cours'} · {tech_label} — {safe_theme}",
        "summary": f"Essentiel à connaître sur {safe_theme} en {tech_label} (niveau {safe_level}).",
        "sections": [
            {
                "heading": "Idée clé",
                "body_md": f"En **{tech_label}**, maîtriser *{safe_theme}* permet d'écrire du code plus sûr et plus lisible.",
                "code_example": f"// Exemple {tech_label} ({editor_lang}) — {safe_theme}\n",
            },
            {
                "heading": "Piège courant",
                "body_md": "Vérifie toujours les cas limites (valeurs nulles, collections vides, gestion d'erreurs explicite).",
                "code_example": "",
            },
        ],
        "key_concepts": [
            {
                "front": f"{tech_label} — {safe_theme} : quel est le réflexe clé ?",
                "back": "Privilégier des fonctions courtes, typées et sans effets de bord cachés.",
                "code_snippet": "",
            }
        ],
    }

    bridge_note = (
        f"Ajoute si pertinent une courte comparaison avec {bridge_tech}." if bridge_tech.strip() else ""
    )
    system_prompt = (
        "Tu rédiges des mini-cours et fiches mémo techniques en français, clairs et pragmatiques. "
        "Réponds UNIQUEMENT par un objet JSON valide avec les clés exactes : "
        "title (str), summary (str), "
        "sections (liste de 3 à 5 objets {heading, body_md, code_example}), "
        "key_concepts (liste de 2 à 4 objets {front, back, code_snippet})."
    )
    user_prompt = (
        f"Format : {'fiche mémo condensée' if safe_kind == 'cheatsheet' else 'mini-cours progressif'}.\n"
        f"Langage / techno : {tech_label} (niveau {safe_level}).\n"
        f"Thème : {safe_theme}.\n{bridge_note}"
    )

    raw = await _call_code_llm(
        settings,
        [{"role": "system", "content": system_prompt}, {"role": "user", "content": user_prompt}],
        max_tokens=2800,
        temperature=0.35,
    )
    if raw is None:
        return demo_payload

    parsed = extract_json_object(raw)
    if not isinstance(parsed, dict) or not isinstance(parsed.get("sections"), list):
        return demo_payload

    sections = []
    for item in parsed["sections"][:6]:
        if not isinstance(item, dict):
            continue
        heading = str(item.get("heading") or "").strip()[:160]
        body_md = str(item.get("body_md") or "").strip()[:3000]
        if heading or body_md:
            sections.append(
                {
                    "heading": heading or "Section",
                    "body_md": body_md,
                    "code_example": str(item.get("code_example") or "").rstrip()[:3000],
                }
            )
    if not sections:
        return demo_payload

    return {
        "title": str(parsed.get("title") or demo_payload["title"]).strip()[:240],
        "summary": str(parsed.get("summary") or "").strip()[:800],
        "sections": sections,
        "key_concepts": _clean_concepts(parsed.get("key_concepts")),
    }
