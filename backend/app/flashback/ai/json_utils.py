"""Utilitaires canoniques pour parser et réparer les réponses JSON produites par les LLM."""

from __future__ import annotations

import json
import re
from typing import Any

_OUTER_FENCE_OPEN_RE = re.compile(r"\A```(?:json)?[ \t]*\r?\n?", re.IGNORECASE)
_OUTER_FENCE_CLOSE_RE = re.compile(r"\r?\n?```\s*\Z")
_VALID_OR_STRAY_BS_RE = re.compile(r'\\(\\|["/bfnrt]|u[0-9a-fA-F]{4})|\\')
_LATEX_CTRL_CMD_RE = re.compile(
    r"(?<!\\)\\(?="
    r"(?:frac|tfrac|dfrac|binom|text(?:bf|it|rm|tt|sf|normal)?|bar|hat|tilde|begin|boxed)(?=\s*\{)"
    r"|(?:rightarrow|Rightarrow|leftrightarrow|Leftrightarrow|right(?:harpoondown|harpoonup|leftharpoons|rightarrows)?|right(?=\s*\\?[{}\[\]()|.])"
    r"|rceil|rfloor|rangle|theta|times|tau|tan|triangle(?:left|right|q)?|to|top|tiny"
    r"|beta|bullet|big[glmrt]?|Big[glmrt]?|forall|frown|neq|neg|nleq|ngeq|nless|ngtr|natural|nabla|notin|nu|rho)\b"
    r")"
)
_TRAILING_COMMA_RE = re.compile(r",\s*([\]}])")
_HEX4_RE = re.compile(r"^[0-9a-fA-F]{4}$")
_MARKDOWN_KEY_RE = re.compile(r'"markdown"\s*:')

DEFAULT_LIST_WRAPPER_KEYS: tuple[str, ...] = (
    "items",
    "drills",
    "nodes",
    "cards",
    "flashcards",
    "questions",
    "quiz",
    "slides",
    "turns",
    "dialogue",
    "subjects",
)


def repair_invalid_json_escapes(text: str) -> str:
    """Échappe les commandes LaTeX (`\\frac`, `\\vec`, `\\phi`, `\\approx`) et supprime les virgules finales."""
    protected = _LATEX_CTRL_CMD_RE.sub(r"\\\\", text)
    escaped = _VALID_OR_STRAY_BS_RE.sub(
        lambda m: m.group(0) if m.group(1) is not None else r"\\",
        protected,
    )
    return _TRAILING_COMMA_RE.sub(r"\1", escaped)


def _strip_outer_code_fence(text: str) -> str:
    stripped = text.strip()
    if not stripped.startswith("```"):
        return stripped
    opened = _OUTER_FENCE_OPEN_RE.sub("", stripped, count=1)
    return _OUTER_FENCE_CLOSE_RE.sub("", opened, count=1).strip()


def _slice_bounds(base: str, open_ch: str, close_ch: str) -> str | None:
    first, last = base.find(open_ch), base.rfind(close_ch)
    if first != -1 and last > first:
        return base[first : last + 1]
    return None


def _build_candidates(raw_text: str, *, prefer_array: bool = False) -> list[str]:
    cleaned = (raw_text or "").strip()
    if not cleaned:
        return []

    bases = [cleaned]
    if cleaned.startswith("```"):
        unwrapped = _strip_outer_code_fence(cleaned)
        if unwrapped and unwrapped != cleaned:
            bases.append(unwrapped)

    candidates: list[str] = []
    seen: set[str] = set()

    def _add(val: str | None) -> None:
        if val and val not in seen:
            seen.add(val)
            candidates.append(val)

    for base in bases:
        _add(base)
        obj_slice = _slice_bounds(base, "{", "}")
        arr_slice = _slice_bounds(base, "[", "]")
        if prefer_array:
            first_obj = base.find("{")
            first_arr = base.find("[")
            if first_arr != -1 and (first_obj == -1 or first_arr < first_obj):
                _add(arr_slice)
                _add(obj_slice)
            else:
                _add(obj_slice)
                _add(arr_slice)
        else:
            _add(obj_slice)
            _add(arr_slice)

    return candidates


def _loads_lenient(candidate: str) -> Any:
    pre_protected = _LATEX_CTRL_CMD_RE.sub(r"\\\\", candidate)
    for attempt in (pre_protected, repair_invalid_json_escapes(pre_protected)):
        try:
            return json.loads(attempt, strict=False)
        except json.JSONDecodeError:
            continue
    return None


def parse_llm_json_object(
    raw_text: str,
    *,
    allow_single_element_list: bool = False,
) -> dict[str, Any]:
    """Parse un objet JSON LLM en tolérant fences externes, retours à la ligne bruts et LaTeX."""
    for cand in _build_candidates(raw_text, prefer_array=False):
        parsed = _loads_lenient(cand)
        if isinstance(parsed, dict):
            return parsed
        if (
            allow_single_element_list
            and isinstance(parsed, list)
            and parsed
            and isinstance(parsed[0], dict)
        ):
            return parsed[0]
    return {}


def salvage_json_object_list(
    raw_text: str,
    *,
    array_keys: tuple[str, ...] = DEFAULT_LIST_WRAPPER_KEYS,
) -> list[dict[str, Any]]:
    """Récupère les objets `{...}` complets d'un tableau JSON même si la fin de la réponse a été tronquée."""
    cleaned = _strip_outer_code_fence(raw_text or "").strip()
    if not cleaned:
        return []

    start_pos = 0
    if not cleaned.startswith("["):
        found_arr = -1
        for k in array_keys:
            m = re.search(rf'"{re.escape(k)}"\s*:\s*\[', cleaned)
            if m is not None:
                found_arr = m.end()
                break
        if found_arr != -1:
            start_pos = found_arr
        else:
            first_bracket = cleaned.find("[")
            if first_bracket == -1:
                return []
            start_pos = first_bracket + 1

    recovered: list[dict[str, Any]] = []
    in_str = False
    escaped = False
    depth = 0
    obj_start = -1

    for idx in range(start_pos, len(cleaned)):
        ch = cleaned[idx]
        if in_str:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
            continue
        if ch == "{":
            if depth == 0:
                obj_start = idx
            depth += 1
        elif ch == "}":
            if depth > 0:
                depth -= 1
                if depth == 0 and obj_start != -1:
                    parsed_item = _loads_lenient(cleaned[obj_start : idx + 1])
                    if isinstance(parsed_item, dict):
                        recovered.append(parsed_item)
                    obj_start = -1
        elif ch == "]" and depth == 0:
            break
    return recovered


def parse_llm_json_list(
    raw_text: str,
    *,
    wrapper_keys: tuple[str, ...] = DEFAULT_LIST_WRAPPER_KEYS,
) -> list[dict[str, Any]]:
    """Parse une liste JSON LLM (ou un objet enveloppant) sans casser les fences Markdown internes."""
    for cand in _build_candidates(raw_text, prefer_array=True):
        parsed = _loads_lenient(cand)
        if isinstance(parsed, dict):
            for key in wrapper_keys:
                val = parsed.get(key)
                if isinstance(val, list):
                    return [x for x in val if isinstance(x, dict)]
        elif isinstance(parsed, list):
            return [x for x in parsed if isinstance(x, dict)]
    salvaged = salvage_json_object_list(raw_text, array_keys=wrapper_keys)
    return salvaged if salvaged else []


def looks_like_json_markdown_envelope(raw_text: str) -> bool:
    cleaned = _strip_outer_code_fence(raw_text or "").lstrip()
    return cleaned.startswith("{") and bool(_MARKDOWN_KEY_RE.search(cleaned))


def _close_unterminated_markdown_fence(text: str) -> str:
    fence_lines = sum(1 for ln in text.splitlines() if ln.lstrip().startswith("```"))
    if fence_lines % 2 == 1:
        return f"{text.rstrip()}\n```"
    return text


def salvage_json_string_field(raw_text: str, field_name: str) -> str | None:
    """Récupère un champ chaîne depuis un JSON objet partiellement tronqué ou mal fermé."""
    cleaned = _strip_outer_code_fence(raw_text or "").lstrip()
    if not cleaned.startswith("{"):
        return None
    key_match = re.search(rf'"{re.escape(field_name)}"\s*:\s*"', cleaned)
    if key_match is None:
        return None

    simple_escapes = {
        "n": "\n",
        "r": "\r",
        "t": "\t",
        '"': '"',
        "\\": "\\",
        "/": "/",
        "b": "\b",
        "f": "\f",
    }
    out: list[str] = []
    idx = key_match.end()
    length = len(cleaned)
    while idx < length:
        ch = cleaned[idx]
        if ch == '"':
            break
        if ch == "\\":
            if idx + 1 >= length:
                break
            nxt = cleaned[idx + 1]
            if nxt in simple_escapes:
                out.append(simple_escapes[nxt])
                idx += 2
                continue
            if nxt == "u" and idx + 6 <= length and _HEX4_RE.match(cleaned[idx + 2 : idx + 6]):
                out.append(chr(int(cleaned[idx + 2 : idx + 6], 16)))
                idx += 6
                continue
            out.append("\\" + nxt)
            idx += 2
            continue
        out.append(ch)
        idx += 1

    recovered = "".join(out).strip()
    if not recovered:
        return None
    return _close_unterminated_markdown_fence(recovered)


def extract_section_json_fields(raw_text: str) -> tuple[str | None, str, str]:
    """Extrait `(markdown, summary, illustration_prompt)` sans jamais renvoyer du JSON brut."""
    parsed = parse_llm_json_object(raw_text)
    raw_md = parsed.get("markdown")
    if isinstance(raw_md, str) and raw_md.strip():
        return (
            raw_md.strip(),
            str(parsed.get("summary") or "").strip(),
            str(parsed.get("illustration_prompt") or "").strip(),
        )

    if looks_like_json_markdown_envelope(raw_text):
        salvaged_md = salvage_json_string_field(raw_text, "markdown")
        if salvaged_md:
            salvaged_summary = salvage_json_string_field(raw_text, "summary") or ""
            salvaged_illus = salvage_json_string_field(raw_text, "illustration_prompt") or ""
            return salvaged_md, salvaged_summary.strip(), salvaged_illus.strip()
        return None, "", ""

    plain = (raw_text or "").strip()
    return (plain if plain else None), "", ""
