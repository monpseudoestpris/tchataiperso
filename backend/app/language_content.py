"""Moteur de contenu du Studio Langues : appels LLM, leçons de vocabulaire, quiz et diff de prononciation (ADR-0014).

Fonctions pures testables (normalisation, diff, construction de quiz) + génération LLM en JSON strict
avec repli de démonstration déterministe. Aucune écriture BDD ici (voir `language_store.py`).
"""

from __future__ import annotations

import difflib
import logging
import random
import unicodedata
from typing import Any

import httpx

from .courses_router_ai import extract_json_object
from .google_cloud import ProviderError, check_response, has_llm_access, json_body, post_chat_completion
from .language_catalog import Language, LanguageVariant, level_guidance
from .offline_mode import OfflineModeError

_logger = logging.getLogger("uvicorn.error")

LANGUAGE_FAST_MODEL = "google/gemini-3.8-flash"
LANGUAGE_FALLBACK_MODEL = "google/gemini-3.5-flash-lite"
MAX_LESSON_WORDS = 15
_CHAR_TOKEN_SCRIPTS = {"cjk", "kana"}


class LanguageLLMUnavailable(RuntimeError):
    """Aucun LLM configuré (hors mode démo) : l'appelant renvoie un 503 explicite."""


# --------------------------------------------------------------------------- LLM


async def call_language_llm(
    settings: Any,
    messages: list[dict[str, str]],
    *,
    max_tokens: int = 3000,
    temperature: float = 0.5,
    timeout_seconds: float = 60.0,
) -> str:
    """Appelle le modèle rapide (repli flash-lite) et renvoie le texte brut ; lève `ProviderError` si tout échoue."""
    if not has_llm_access(settings):
        raise LanguageLLMUnavailable("Aucun modèle de langage configuré (clé Google Cloud / OpenRouter requise).")
    last_exc: Exception | None = None
    for candidate in (LANGUAGE_FAST_MODEL, LANGUAGE_FALLBACK_MODEL):
        payload = {
            "model": candidate,
            "stream": False,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "messages": messages,
        }
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(timeout_seconds, connect=10.0), follow_redirects=False) as client:
                resp = await post_chat_completion(settings, payload, client=client, provider_label="Studio Langues")
            check_response(resp, "Studio Langues")
            body = json_body(resp, "Studio Langues")
            return (((body.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
        except OfflineModeError:
            raise
        except (httpx.HTTPError, ProviderError) as exc:
            last_exc = exc
            _logger.warning("Studio Langues : échec du modèle %s (%s)", candidate, type(exc).__name__)
    raise ProviderError(f"Studio Langues : modèles indisponibles ({type(last_exc).__name__ if last_exc else 'inconnu'}).")


# ------------------------------------------------------------- normalisation & diff


def normalize_term(text: str) -> str:
    """Forme canonique pour dédupliquer les cartes : NFC, minuscules, sans ponctuation ni espaces superflus."""
    value = unicodedata.normalize("NFC", text or "").casefold()
    value = "".join(ch for ch in value if not unicodedata.category(ch).startswith("P"))
    return " ".join(value.split())[:255]


def _tokens(text: str, script: str) -> list[str]:
    norm = normalize_term(text)
    if script in _CHAR_TOKEN_SCRIPTS:
        return [ch for ch in norm if not ch.isspace()]
    return norm.split()


def compare_pronunciation(expected: str, transcript: str, *, script: str = "latin") -> dict[str, Any]:
    """Diff mot à mot (caractère par caractère pour CJK/kana) entre la phrase attendue et la transcription STT."""
    exp_tokens = _tokens(expected, script)
    got_tokens = _tokens(transcript, script)
    words: list[dict[str, str]] = []
    matcher = difflib.SequenceMatcher(a=exp_tokens, b=got_tokens, autojunk=False)
    matched = 0
    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            matched += i2 - i1
            words.extend({"word": w, "status": "ok", "heard": w} for w in exp_tokens[i1:i2])
        elif tag == "replace":
            heard = got_tokens[j1:j2]
            for offset, w in enumerate(exp_tokens[i1:i2]):
                words.append({"word": w, "status": "wrong", "heard": heard[offset] if offset < len(heard) else ""})
        elif tag == "delete":
            words.extend({"word": w, "status": "missing", "heard": ""} for w in exp_tokens[i1:i2])
        # "insert" : mots en trop entendus, ignorés pour le score mais visibles dans `transcript`
    total = max(1, len(exp_tokens))
    score = round(100 * matched / total) if exp_tokens else 0
    return {"score_pct": score, "words": words, "transcript": transcript.strip(), "passed": score >= 80}


# ------------------------------------------------------------------- leçons vocab


def _clean_str(value: Any, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


def sanitize_vocab_words(raw_words: Any, *, limit: int = MAX_LESSON_WORDS) -> list[dict[str, str]]:
    """Valide la liste de mots renvoyée par le LLM (champs bornés, doublons et entrées vides retirés)."""
    if not isinstance(raw_words, list):
        return []
    seen: set[str] = set()
    words: list[dict[str, str]] = []
    for item in raw_words:
        if not isinstance(item, dict):
            continue
        term = _clean_str(item.get("term"), 200)
        translation = _clean_str(item.get("translation"), 200)
        norm = normalize_term(term)
        if not term or not translation or not norm or norm in seen:
            continue
        seen.add(norm)
        words.append(
            {
                "term": term,
                "translation": translation,
                "transliteration": _clean_str(item.get("transliteration"), 200),
                "emoji": _clean_str(item.get("emoji"), 16),
                "example": _clean_str(item.get("example"), 300),
                "example_translation": _clean_str(item.get("example_translation"), 300),
                "tip_fr": _clean_str(item.get("tip_fr"), 300),
                "image_query": _clean_str(item.get("image_query"), 120),
            }
        )
        if len(words) >= limit:
            break
    return words


def _vocab_system_prompt(language: Language, variant: LanguageVariant, level: str, count: int) -> str:
    translit = (
        "Renseigne `transliteration` (romanisation standard : pinyin avec tons, romaji Hepburn, romanisation révisée, "
        "translittération ISO usuelle)."
        if language.needs_transliteration
        else "Laisse `transliteration` vide."
    )
    return (
        f"Tu es un professeur de {language.name_fr} ({variant.label}) pour un apprenant francophone de niveau CECRL {level}. "
        f"Consigne de niveau : {level_guidance(level)}\n"
        f"Produis exactement {count} mots ou expressions utiles et fréquents du thème demandé, adaptés au niveau, "
        f"dans la variante {variant.id} (orthographe et vocabulaire régionaux). {translit}\n"
        "Réponds UNIQUEMENT avec un objet JSON : "
        '{"title": "titre court en français", "intro_fr": "1-2 phrases d\'introduction en français", '
        '"words": [{"term": "mot dans la langue cible (avec article si pertinent)", "translation": "traduction française", '
        '"transliteration": "", "emoji": "un emoji représentatif ou vide", "example": "phrase d\'exemple courte dans la langue cible", '
        '"example_translation": "traduction française de l\'exemple", "tip_fr": "astuce de prononciation ou d\'usage en français, courte", '
        '"image_query": "courte description visuelle concrète en anglais (3-6 mots) d\'une vraie photo illustrant le sens dans ce thème, sans texte ni mot écrit (ex: two people shaking hands greeting photo)"}]}'
    )


def _demo_vocab_lesson(theme_label: str) -> dict[str, Any]:
    words = [
        {"term": "hello", "translation": "bonjour", "emoji": "👋", "example": "Hello, how are you?", "example_translation": "Bonjour, comment ça va ?"},
        {"term": "thank you", "translation": "merci", "emoji": "🙏", "example": "Thank you very much.", "example_translation": "Merci beaucoup."},
        {"term": "please", "translation": "s'il vous plaît", "emoji": "🙂", "example": "A coffee, please.", "example_translation": "Un café, s'il vous plaît."},
        {"term": "goodbye", "translation": "au revoir", "emoji": "👋", "example": "Goodbye, see you soon!", "example_translation": "Au revoir, à bientôt !"},
        {"term": "water", "translation": "eau", "emoji": "💧", "example": "Some water, please.", "example_translation": "De l'eau, s'il vous plaît."},
    ]
    return {
        "title": f"Démo · {theme_label}",
        "intro_fr": "Leçon de démonstration (mode démo : aucun appel au modèle).",
        "words": sanitize_vocab_words(words),
        "model_used": "demo",
    }


async def generate_vocab_lesson(
    settings: Any,
    *,
    language: Language,
    variant: LanguageVariant,
    level: str,
    theme_label: str,
    count: int = 10,
) -> dict[str, Any]:
    """Génère une leçon de vocabulaire validée `{title, intro_fr, words[], model_used}`."""
    count = max(4, min(MAX_LESSON_WORDS, int(count)))
    if getattr(settings, "demo_mode", False):
        return _demo_vocab_lesson(theme_label)
    raw = await call_language_llm(
        settings,
        [
            {"role": "system", "content": _vocab_system_prompt(language, variant, level, count)},
            {"role": "user", "content": f"Thème : {theme_label[:160]}"},
        ],
        max_tokens=3500,
        temperature=0.6,
    )
    data = extract_json_object(raw)
    words = sanitize_vocab_words(data.get("words"), limit=count)
    if len(words) < 3:
        raise ProviderError("Studio Langues : la leçon générée est vide ou illisible ; réessayez.")
    return {
        "title": _clean_str(data.get("title"), 200) or theme_label[:200],
        "intro_fr": _clean_str(data.get("intro_fr"), 600),
        "words": words,
        "model_used": LANGUAGE_FAST_MODEL,
    }


# ------------------------------------------------------------------------- quiz

QUIZ_KINDS = ("mcq_to_fr", "mcq_to_target", "listen_choose", "listen_type", "speak")


def build_quiz(words: list[dict[str, str]], *, size: int = 10, seed: int | None = None) -> list[dict[str, Any]]:
    """Construit un quiz déterministe (pour une graine donnée) à partir d'une liste de mots, sans appel LLM.

    Types : QCM vers le français, QCM vers la langue cible, écoute & choisis, écoute & écris (dictée), dis-le à voix haute.
    """
    pool = [w for w in words if w.get("term") and w.get("translation")]
    if not pool:
        return []
    rng = random.Random(seed)
    items: list[dict[str, Any]] = []
    order = pool[:]
    rng.shuffle(order)
    for index in range(min(size, max(len(order), 1) * 2)):
        word = order[index % len(order)]
        kind = QUIZ_KINDS[index % len(QUIZ_KINDS)] if len(pool) >= 4 else ("listen_type", "speak")[index % 2]
        others = [w for w in pool if w is not word]
        item: dict[str, Any] = {
            "id": f"q{index}",
            "kind": kind,
            "term": word["term"],
            "translation": word["translation"],
            "transliteration": word.get("transliteration", ""),
            "emoji": word.get("emoji", ""),
        }
        if word.get("card_id"):
            item["card_id"] = word["card_id"]
        if kind in {"mcq_to_fr", "listen_choose"}:
            distractors = list(dict.fromkeys(w["translation"] for w in others if w["translation"] != word["translation"]))
            options = [word["translation"]] + rng.sample(distractors, k=min(3, len(distractors)))
            rng.shuffle(options)
            item["options"] = options
            item["answer"] = word["translation"]
        elif kind == "mcq_to_target":
            distractors = list(dict.fromkeys(w["term"] for w in others if w["term"] != word["term"]))
            options = [word["term"]] + rng.sample(distractors, k=min(3, len(distractors)))
            rng.shuffle(options)
            item["options"] = options
            item["answer"] = word["term"]
        else:
            item["answer"] = word["term"]
        items.append(item)
        if len(items) >= size:
            break
    return items


def check_typed_answer(expected: str, given: str) -> bool:
    """Tolère casse, ponctuation, espaces et environ une faute de frappe par tranche de 6 caractères."""
    a, b = normalize_term(expected), normalize_term(given)
    if not a or not b:
        return False
    if a == b:
        return True
    allowed_typos = max(1, len(a) // 6)
    distance_proxy = round((1 - difflib.SequenceMatcher(a=a, b=b, autojunk=False).ratio()) * max(len(a), len(b)))
    return distance_proxy <= allowed_typos and len(a) >= 3
