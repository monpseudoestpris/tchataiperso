"""Registre canonique et helpers de filtrage des modules activables par utilisateur."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

# Ordre canonique des 20 modules/studios activables dans les paramètres utilisateur.
# Doit rester aligné avec frontend/lib/user-modules.ts et studio-standalone-registry.ts.
USER_MODULE_IDS: tuple[str, ...] = (
    # Savoir & Notes
    "notes",
    "learn",
    "visual-docs",
    "books",
    "doc-reader",
    # Création
    "writing",
    "images",
    "presentations",
    "pages",
    "sounds",
    "blogs",
    "miniature-paint",
    "interior",
    # Analyse & Marchés
    "finance",
    "deepsearch",
    "videos",
    # Apprentissage & Dev
    "code",
    "language",
    "components",
    "hermes",
    "arena",
)

USER_MODULE_SET: frozenset[str] = frozenset(USER_MODULE_IDS)
_CANONICAL_RANK: dict[str, int] = {slug: idx for idx, slug in enumerate(USER_MODULE_IDS)}

# Correspondance entre module utilisateur et domaine d'outils de chat_studio_agent.
_MODULE_TO_CHAT_DOMAIN: dict[str, str] = {
    "finance": "finance",
    "images": "images",
    "sounds": "sound",
    "videos": "videos",
    "presentations": "presentations",
    "pages": "pages",
    "components": "components",
    "visual-docs": "visual_docs",
    "notes": "notes",
    "learn": "courses",
    "language": "language",
    "code": "code",
    "arena": "arena",
}

# Correspondance entre module utilisateur et cibles de studio_workspace.
_MODULE_TO_WORKSPACE_TARGETS: dict[str, tuple[str, ...]] = {
    "deepsearch": ("deep_search",),
    "learn": ("learn", "study"),
    "language": ("language",),
    "blogs": ("blogs",),
    "hermes": ("hermes",),
}

_WORKSPACE_TARGET_TO_MODULE: dict[str, str] = {
    target: module_id
    for module_id, targets in _MODULE_TO_WORKSPACE_TARGETS.items()
    for target in targets
}

_CHAT_DOMAIN_TO_MODULE: dict[str, str] = {
    domain: module_id for module_id, domain in _MODULE_TO_CHAT_DOMAIN.items()
}


def normalize_disabled_modules(raw: Any) -> list[str]:
    """Normalise une valeur stockée en base en liste triée d'identifiants connus."""
    if not isinstance(raw, (list, tuple, set, frozenset)):
        return []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, str):
            continue
        cleaned = item.strip().lower()
        if cleaned in USER_MODULE_SET:
            seen.add(cleaned)
    return sorted(seen, key=lambda slug: _CANONICAL_RANK[slug])


def validate_disabled_modules(raw: Iterable[str]) -> list[str]:
    """Valide strictement une liste soumise par l'API (rejette tout slug inconnu)."""
    seen: set[str] = set()
    unknown: list[str] = []
    for item in raw:
        cleaned = str(item or "").strip().lower()
        if not cleaned or cleaned not in USER_MODULE_SET:
            unknown.append(cleaned or repr(item))
        else:
            seen.add(cleaned)
    if unknown:
        joined = ", ".join(unknown[:5])
        raise ValueError(f"Module(s) inconnu(s) : {joined}")
    return sorted(seen, key=lambda slug: _CANONICAL_RANK[slug])


def is_module_disabled(disabled_modules: Iterable[str] | None, module_id: str) -> bool:
    if not disabled_modules:
        return False
    target = module_id.strip().lower()
    return any(str(item).strip().lower() == target for item in disabled_modules)


def disabled_chat_studio_domains(disabled_modules: Iterable[str] | None) -> set[str]:
    """Retourne les domaines chat_studio_agent à exclure pour cet utilisateur."""
    disabled = set(normalize_disabled_modules(list(disabled_modules or ())))
    return {
        domain
        for module_id, domain in _MODULE_TO_CHAT_DOMAIN.items()
        if module_id in disabled
    }


def disabled_workspace_targets(disabled_modules: Iterable[str] | None) -> set[str]:
    """Retourne les cibles `studio_workspace` désactivées pour cet utilisateur."""
    disabled = set(normalize_disabled_modules(list(disabled_modules or ())))
    targets: set[str] = set()
    for module_id, module_targets in _MODULE_TO_WORKSPACE_TARGETS.items():
        if module_id in disabled:
            targets.update(module_targets)
    return targets


def module_for_slash_command(
    domain: str,
    payload: dict[str, Any] | None = None,
) -> str | None:
    """Retourne l'identifiant de module associé à une commande slash, ou None si cœur."""
    if domain in _CHAT_DOMAIN_TO_MODULE:
        return _CHAT_DOMAIN_TO_MODULE[domain]
    if domain == "workspace" and isinstance(payload, dict):
        target = str(payload.get("target") or "").strip().lower()
        return _WORKSPACE_TARGET_TO_MODULE.get(target)
    return None
