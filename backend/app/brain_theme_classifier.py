"""Classeur de thèmes hiérarchiques du Deuxième Cerveau (ADR-0019, tranche A2).

Propose 1 à 3 thèmes (`ThemeProposal`) pour une note à partir de son titre, de son corps
(tronqué à `MAX_CLASSIFIER_BODY_CHARS`) et des thèmes existants de l'utilisateur :
- Réutilise en priorité les thèmes existants `validated` (y compris via leurs alias/libellés).
- Ne propose jamais un thème `rejected` ni un de ses alias.
- Rattache un nouveau thème à une racine existante si possible (2 niveaux maximum).
- Hors-ligne, en mode démo ou en échec réseau : heuristique locale déterministe sans création
  de thème nouveau (`is_new=False` uniquement).
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import offline_mode
from .brain_themes import get_theme_tree, list_themes, normalize_theme_slug
from .brain_triage import (
    MAX_AUTO_TAGS,
    _heuristic_triage,
    call_brain_fast_llm,
    sanitize_suggested_tags,
)
from .courses_router_ai import extract_json_object

MAX_CLASSIFIER_BODY_CHARS = 6000
MAX_PROPOSED_THEMES = MAX_AUTO_TAGS
CLASSIFIER_TIMEOUT_SECONDS = 20.0
MAX_EXISTING_THEMES_IN_PROMPT = 120

_URL_RE = re.compile(r"https?://[^\s<>\"']+", re.IGNORECASE)
_CODE_SPAN_RE = re.compile(r"`[^`]+`")
_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")


@dataclass(frozen=True, slots=True)
class ThemeProposal:
    slug: str
    label: str
    parent_slug: str = ""
    is_new: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "slug": self.slug,
            "label": self.label,
            "parent_slug": self.parent_slug,
            "is_new": self.is_new,
        }


@dataclass(frozen=True, slots=True)
class _ExistingTheme:
    slug: str
    label: str
    parent_slug: str
    status: str
    aliases: tuple[str, ...]


def _fold_text(text: str) -> str:
    """Normalise en ASCII minuscule sans accents, mots séparés par un espace simple."""
    decomposed = unicodedata.normalize("NFKD", (text or "").lower())
    ascii_only = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return _NON_ALNUM_RE.sub(" ", ascii_only).strip()


def _slug_key(raw: Any) -> str:
    """Clé canonique de comparaison (espaces/underscores convertis en tirets, sans accents)."""
    folded = _fold_text(str(raw or "").lstrip("#"))
    return folded.replace(" ", "-")


def _default_label(slug: str) -> str:
    text = re.sub(r"[-_]+", " ", slug).strip()
    return text[:1].upper() + text[1:] if text else slug


class _ThemeCatalog:
    """Index en mémoire (éphémère, par appel) des thèmes actifs et rejetés."""

    def __init__(self, existing_themes: Sequence[Mapping[str, Any]]) -> None:
        self.active: dict[str, _ExistingTheme] = {}
        self.key_to_slug: dict[str, str] = {}
        self.rejected_keys: set[str] = set()

        # 1. Enregistrer d'abord les thèmes rejetés et leurs alias pour les bloquer partout
        for item in existing_themes:
            slug = normalize_theme_slug(item.get("slug"))
            if not slug:
                continue
            status = str(item.get("status") or "validated").strip().lower()
            if status != "rejected":
                continue
            self.rejected_keys.add(_slug_key(slug))
            label = str(item.get("label") or "").strip()
            if label:
                self.rejected_keys.add(_slug_key(label))
            for raw_alias in item.get("aliases") or ():
                akey = _slug_key(raw_alias)
                if akey:
                    self.rejected_keys.add(akey)

        # 2. Enregistrer les thèmes actifs (validated en priorité sur proposed)
        ordered = sorted(
            existing_themes,
            key=lambda it: (0 if str(it.get("status") or "validated").strip().lower() == "validated" else 1),
        )
        for item in ordered:
            slug = normalize_theme_slug(item.get("slug"))
            if not slug:
                continue
            status = str(item.get("status") or "validated").strip().lower()
            if status == "rejected":
                continue
            skey = _slug_key(slug)
            if skey in self.rejected_keys or slug in self.active:
                continue
            label = str(item.get("label") or "").strip() or _default_label(slug)
            parent_slug = normalize_theme_slug(item.get("parent_slug"))
            aliases: list[str] = []
            for raw_alias in item.get("aliases") or ():
                norm_alias = normalize_theme_slug(raw_alias)
                if norm_alias and _slug_key(norm_alias) not in self.rejected_keys:
                    aliases.append(norm_alias)
            entry = _ExistingTheme(
                slug=slug,
                label=label,
                parent_slug=parent_slug,
                status=status if status in {"validated", "proposed"} else "validated",
                aliases=tuple(aliases),
            )
            self.active[slug] = entry
            self.key_to_slug.setdefault(skey, slug)
            lkey = _slug_key(label)
            if lkey and lkey not in self.rejected_keys:
                self.key_to_slug.setdefault(lkey, slug)
            for alias in aliases:
                akey = _slug_key(alias)
                if akey and akey not in self.rejected_keys:
                    self.key_to_slug.setdefault(akey, slug)

        self.root_slugs: set[str] = {
            slug for slug, entry in self.active.items() if not entry.parent_slug
        }

    def is_rejected(self, raw_slug: str, raw_label: str = "") -> bool:
        skey = _slug_key(raw_slug)
        if skey and skey in self.rejected_keys:
            return True
        lkey = _slug_key(raw_label)
        return bool(lkey and lkey in self.rejected_keys)

    def lookup_existing(self, raw_value: str) -> _ExistingTheme | None:
        key = _slug_key(raw_value)
        if not key or key in self.rejected_keys:
            return None
        slug = self.key_to_slug.get(key)
        return self.active.get(slug) if slug else None

    def resolve_candidate(
        self,
        raw_slug: str,
        raw_label: str = "",
        raw_parent: str = "",
        *,
        allow_new: bool,
    ) -> ThemeProposal | None:
        if self.is_rejected(raw_slug, raw_label):
            return None

        existing = self.lookup_existing(raw_slug) or (self.lookup_existing(raw_label) if raw_label else None)
        if existing is not None:
            return ThemeProposal(
                slug=existing.slug,
                label=existing.label,
                parent_slug=existing.parent_slug,
                is_new=False,
            )

        if not allow_new:
            return None

        cleaned = sanitize_suggested_tags([raw_slug or raw_label], limit=1)
        if not cleaned:
            return None
        slug = cleaned[0]
        if self.is_rejected(slug, raw_label):
            return None
        existing_after_clean = self.lookup_existing(slug)
        if existing_after_clean is not None:
            return ThemeProposal(
                slug=existing_after_clean.slug,
                label=existing_after_clean.label,
                parent_slug=existing_after_clean.parent_slug,
                is_new=False,
            )

        parent_slug = ""
        if raw_parent:
            parent_entry = self.lookup_existing(raw_parent)
            if parent_entry is not None and parent_entry.slug in self.root_slugs and parent_entry.slug != slug:
                parent_slug = parent_entry.slug

        label = str(raw_label or "").strip()[:64] or _default_label(slug)
        return ThemeProposal(slug=slug, label=label, parent_slug=parent_slug, is_new=True)


def _match_phrase(haystack_folded: str, phrase_folded: str) -> bool:
    if not haystack_folded or not phrase_folded or len(phrase_folded) < 2:
        return False
    return f" {phrase_folded} " in f" {haystack_folded} "


def propose_themes_local(
    title: str,
    body: str,
    existing_themes: Sequence[Mapping[str, Any]],
    *,
    limit: int = MAX_PROPOSED_THEMES,
) -> list[ThemeProposal]:
    """Heuristique locale déterministe (hors-ligne / repli) : ne crée jamais de thème nouveau."""
    safe_limit = max(1, min(int(limit), MAX_PROPOSED_THEMES))
    catalog = _ThemeCatalog(existing_themes)
    if not catalog.active:
        return []

    clean_title = (title or "").strip()
    truncated_body = (body or "")[:MAX_CLASSIFIER_BODY_CHARS]
    clean_body = _CODE_SPAN_RE.sub(" ", _URL_RE.sub(" ", truncated_body))
    title_folded = _fold_text(clean_title)
    body_folded = _fold_text(clean_body)

    scores: dict[str, int] = {}
    for slug, entry in catalog.active.items():
        terms = {_fold_text(slug), _fold_text(entry.label), *(_fold_text(a) for a in entry.aliases)}
        score = 0
        for term in terms:
            if not term:
                continue
            if _match_phrase(title_folded, term):
                score = max(score, 4)
            elif _match_phrase(body_folded, term):
                score = max(score, 2)
        if score > 0:
            if entry.status == "validated":
                score += 1
            scores[slug] = score

    # Complément via les règles déterministes de _heuristic_triage (uniquement si le thème existe déjà)
    triage = _heuristic_triage(f"{clean_title}\n{truncated_body}", existing_folders=[])
    for raw_tag in triage.get("tags") or ():
        matched = catalog.lookup_existing(str(raw_tag))
        if matched is not None:
            bonus = 3 if matched.status == "validated" else 2
            scores[matched.slug] = max(scores.get(matched.slug, 0), bonus)

    ranked = sorted(
        scores.items(),
        key=lambda kv: (
            -kv[1],
            0 if catalog.active[kv[0]].status == "validated" else 1,
            kv[0],
        ),
    )
    return [
        ThemeProposal(
            slug=catalog.active[slug].slug,
            label=catalog.active[slug].label,
            parent_slug=catalog.active[slug].parent_slug,
            is_new=False,
        )
        for slug, _ in ranked[:safe_limit]
    ]


def _build_llm_prompts(title: str, truncated_body: str, catalog: _ThemeCatalog, limit: int) -> tuple[str, str]:
    existing_lines: list[str] = []
    sorted_entries = sorted(
        catalog.active.values(),
        key=lambda e: (0 if not e.parent_slug else 1, 0 if e.status == "validated" else 1, e.slug),
    )
    for entry in sorted_entries[:MAX_EXISTING_THEMES_IN_PROMPT]:
        parent_info = f" (parent: {entry.parent_slug})" if entry.parent_slug else " (racine)"
        alias_info = f" [alias: {', '.join(entry.aliases[:5])}]" if entry.aliases else ""
        existing_lines.append(f"- {entry.slug}: {entry.label}{parent_info}{alias_info}")

    system_prompt = (
        "Tu es le classeur de thèmes du Deuxième Cerveau. "
        f"Propose 1 à {limit} thèmes généraux en français pour classer la note.\n"
        "Règles strictes :\n"
        "1. Réutilise en priorité les thèmes existants (en utilisant leur slug exact).\n"
        "2. Ne crée un nouveau thème que si aucun thème existant ne couvre le sujet. "
        "Si un nouveau thème est une sous-catégorie d'une racine existante, renseigne parent_slug avec le slug de cette racine.\n"
        "3. Hiérarchie limitée à 2 niveaux (parent_slug doit toujours être vide ou une racine existante, jamais un sous-thème).\n"
        "4. Jamais de mots vides, d'adverbes, ni de tags techniques ('web', 'video', 'pdf', 'note', 'import', 'inbox').\n"
        'Réponds UNIQUEMENT en JSON strict : {"themes":[{"slug":"...","label":"...","parent_slug":""}]}.'
    )
    themes_block = "\n".join(existing_lines) if existing_lines else "(Aucun thème existant)"
    user_prompt = (
        f"Thèmes existants :\n{themes_block}\n\n"
        f"Titre : {(title or '').strip()[:200]}\n"
        f"Contenu :\n{truncated_body}"
    )
    return system_prompt, user_prompt


async def propose_themes(
    title: str,
    body: str,
    existing_themes: Sequence[Mapping[str, Any]],
    *,
    settings: Any | None = None,
    limit: int = MAX_PROPOSED_THEMES,
) -> list[ThemeProposal]:
    """Propose 1 à 3 thèmes via LLM léger, avec repli local déterministe hors-ligne/démo/échec."""
    safe_limit = max(1, min(int(limit), MAX_PROPOSED_THEMES))
    if settings is None or getattr(settings, "demo_mode", False) or offline_mode.is_offline_mode(settings):
        return propose_themes_local(title, body, existing_themes, limit=safe_limit)

    catalog = _ThemeCatalog(existing_themes)
    truncated_body = (body or "")[:MAX_CLASSIFIER_BODY_CHARS]
    system_prompt, user_prompt = _build_llm_prompts(title, truncated_body, catalog, safe_limit)

    raw_response = await call_brain_fast_llm(
        settings,
        system_prompt,
        user_prompt,
        max_tokens=500,
        temperature=0.1,
        timeout_seconds=CLASSIFIER_TIMEOUT_SECONDS,
    )
    if not raw_response:
        return propose_themes_local(title, body, existing_themes, limit=safe_limit)

    parsed = extract_json_object(raw_response)
    if not isinstance(parsed, dict):
        try:
            loaded = json.loads(raw_response)
            parsed = loaded if isinstance(loaded, dict) else None
        except json.JSONDecodeError:
            parsed = None

    raw_items = parsed.get("themes") if isinstance(parsed, dict) else None
    if not isinstance(raw_items, list):
        return propose_themes_local(title, body, existing_themes, limit=safe_limit)

    proposals: list[ThemeProposal] = []
    seen_slugs: set[str] = set()
    for item in raw_items:
        if isinstance(item, str):
            raw_slug, raw_label, raw_parent = item, "", ""
        elif isinstance(item, Mapping):
            raw_slug = str(item.get("slug") or "").strip()
            raw_label = str(item.get("label") or "").strip()
            raw_parent = str(item.get("parent_slug") or item.get("parent") or "").strip()
        else:
            continue
        proposal = catalog.resolve_candidate(raw_slug, raw_label, raw_parent, allow_new=True)
        if proposal is None or proposal.slug in seen_slugs:
            continue
        seen_slugs.add(proposal.slug)
        proposals.append(proposal)

    if not proposals:
        return propose_themes_local(title, body, existing_themes, limit=safe_limit)

    # Prioriser les thèmes existants validés, puis existants proposés, puis nouveaux
    def _priority(p: ThemeProposal) -> int:
        if p.is_new:
            return 2
        entry = catalog.active.get(p.slug)
        return 0 if (entry and entry.status == "validated") else 1

    proposals.sort(key=_priority)
    return proposals[:safe_limit]


def load_existing_themes(brain_data_dir: Path, user_id: str) -> list[dict[str, Any]]:
    """Agrège les thèmes pivots (y compris `rejected` avec alias) et les thèmes implicites d'un utilisateur."""
    by_slug: dict[str, dict[str, Any]] = {}
    for pivot in list_themes(brain_data_dir, user_id):
        by_slug[pivot["slug"]] = {
            "slug": pivot["slug"],
            "label": pivot["label"],
            "parent_slug": pivot["parent_slug"],
            "status": pivot["status"],
            "aliases": list(pivot.get("aliases") or []),
        }

    def _collect_tree(nodes: list[dict[str, Any]]) -> None:
        for node in nodes:
            slug = str(node["slug"])
            if slug not in by_slug:
                by_slug[slug] = {
                    "slug": slug,
                    "label": str(node["label"]),
                    "parent_slug": str(node["parent_slug"]),
                    "status": str(node["status"]),
                    "aliases": [],
                }
            _collect_tree(node.get("children") or [])

    _collect_tree(get_theme_tree(brain_data_dir, user_id, include_rejected=False))
    return list(by_slug.values())
