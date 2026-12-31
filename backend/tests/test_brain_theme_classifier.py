"""Tests A2 — Classeur de thèmes (brain_theme_classifier) : LLM léger, alias, rejetés et heuristique hors-ligne."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from app.brain_index import sync_user_vault
from app.brain_theme_classifier import (
    MAX_CLASSIFIER_BODY_CHARS,
    ThemeProposal,
    load_existing_themes,
    propose_themes,
    propose_themes_local,
)
from app.brain_vault import get_user_vault_root, serialize_markdown, write_text_atomic


class _FakeSettings:
    def __init__(self, *, demo_mode: bool = False, offline: bool = False) -> None:
        self.demo_mode = demo_mode
        self.offline_mode = offline


EXISTING_SAMPLE: list[dict[str, Any]] = [
    {
        "slug": "jeux-video",
        "label": "Jeux vidéo",
        "parent_slug": "",
        "status": "validated",
        "aliases": ["gaming", "jeu-video"],
    },
    {
        "slug": "rpg",
        "label": "RPG",
        "parent_slug": "jeux-video",
        "status": "validated",
        "aliases": ["jeu-de-role"],
    },
    {
        "slug": "finances",
        "label": "Finances",
        "parent_slug": "",
        "status": "validated",
        "aliases": ["bourse"],
    },
    {
        "slug": "crypto-spam",
        "label": "Crypto Spam",
        "parent_slug": "",
        "status": "rejected",
        "aliases": ["shitcoin", "memecoin"],
    },
]


@pytest.mark.anyio
async def test_llm_reuses_existing_and_proposes_new_subtheme_under_root(monkeypatch: pytest.MonkeyPatch) -> None:
    captured_prompt: dict[str, str] = {}

    async def _fake_llm(settings: Any, system_prompt: str, user_prompt: str, **kwargs: Any) -> str:
        captured_prompt["system"] = system_prompt
        captured_prompt["user"] = user_prompt
        return json.dumps(
            {
                "themes": [
                    {"slug": "gaming", "label": "Gaming", "parent_slug": ""},  # alias -> jeux-video
                    {"slug": "souls-like", "label": "Souls-like", "parent_slug": "jeux-video"},
                ]
            }
        )

    monkeypatch.setattr("app.brain_theme_classifier.call_brain_fast_llm", _fake_llm)
    proposals = await propose_themes(
        "Elden Ring — Guide des boss",
        "Analyse du gameplay exigeant de FromSoftware dans Elden Ring.",
        EXISTING_SAMPLE,
        settings=_FakeSettings(demo_mode=False),
    )

    assert proposals == [
        ThemeProposal(slug="jeux-video", label="Jeux vidéo", parent_slug="", is_new=False),
        ThemeProposal(slug="souls-like", label="Souls-like", parent_slug="jeux-video", is_new=True),
    ]
    assert "crypto-spam" not in captured_prompt["user"]


@pytest.mark.anyio
async def test_llm_never_proposes_rejected_theme_or_its_aliases(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _fake_llm(*args: Any, **kwargs: Any) -> str:
        return json.dumps(
            {
                "themes": [
                    {"slug": "crypto-spam", "label": "Crypto Spam", "parent_slug": ""},
                    {"slug": "shitcoin", "label": "Shitcoin", "parent_slug": ""},
                    {"slug": "memecoin", "label": "Memecoin", "parent_slug": "finances"},
                    {"slug": "finances", "label": "Finances", "parent_slug": ""},
                ]
            }
        )

    monkeypatch.setattr("app.brain_theme_classifier.call_brain_fast_llm", _fake_llm)
    proposals = await propose_themes(
        "Bilan shitcoin et finances",
        "Analyse d'un memecoin et de mon budget.",
        EXISTING_SAMPLE,
        settings=_FakeSettings(demo_mode=False),
    )

    assert proposals == [ThemeProposal(slug="finances", label="Finances", parent_slug="", is_new=False)]


@pytest.mark.anyio
async def test_llm_enforces_two_level_max_and_filters_technical_tags(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _fake_llm(*args: Any, **kwargs: Any) -> str:
        return json.dumps(
            {
                "themes": [
                    # parent "rpg" est déjà un sous-thème -> parent_slug doit être vidé (2 niveaux max)
                    {"slug": "action-rpg", "label": "Action RPG", "parent_slug": "rpg"},
                    # tag technique interdit par sanitize_suggested_tags
                    {"slug": "web", "label": "Web", "parent_slug": ""},
                    {"slug": "video", "label": "Video", "parent_slug": ""},
                    {"slug": "jeux-video", "label": "Jeux vidéo", "parent_slug": ""},
                ]
            }
        )

    monkeypatch.setattr("app.brain_theme_classifier.call_brain_fast_llm", _fake_llm)
    proposals = await propose_themes(
        "Action RPG",
        "Comparatif de jeux de rôle d'action.",
        EXISTING_SAMPLE,
        settings=_FakeSettings(demo_mode=False),
    )

    assert [p.slug for p in proposals] == ["jeux-video", "action-rpg"]
    new_item = next(p for p in proposals if p.slug == "action-rpg")
    assert new_item.is_new is True
    assert new_item.parent_slug == ""


@pytest.mark.anyio
async def test_llm_truncates_body_to_6000_chars(monkeypatch: pytest.MonkeyPatch) -> None:
    seen_user_prompt: list[str] = []

    async def _fake_llm(settings: Any, system_prompt: str, user_prompt: str, **kwargs: Any) -> str:
        seen_user_prompt.append(user_prompt)
        return json.dumps({"themes": [{"slug": "finances", "label": "Finances", "parent_slug": ""}]})

    monkeypatch.setattr("app.brain_theme_classifier.call_brain_fast_llm", _fake_llm)
    huge_body = "A" * (MAX_CLASSIFIER_BODY_CHARS + 5000) + "MARQUEUR_FIN_INVISIBLE"
    await propose_themes("Titre", huge_body, EXISTING_SAMPLE, settings=_FakeSettings(demo_mode=False))

    assert len(seen_user_prompt) == 1
    assert "MARQUEUR_FIN_INVISIBLE" not in seen_user_prompt[0]


@pytest.mark.anyio
async def test_offline_and_demo_mode_never_call_llm_and_never_create_new_themes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    called = False

    async def _boom(*args: Any, **kwargs: Any) -> str:
        nonlocal called
        called = True
        raise AssertionError("Aucun appel externe ne doit avoir lieu hors-ligne / démo")

    monkeypatch.setattr("app.brain_theme_classifier.call_brain_fast_llm", _boom)
    monkeypatch.setattr("app.offline_mode.is_offline_mode", lambda s: bool(getattr(s, "offline_mode", False)))

    # Hors-ligne : matche alias "gaming" -> jeux-video, et ignore un thème absent
    res_offline = await propose_themes(
        "Session gaming du soir",
        "Nouveau jeu indie sans thème existant, avec des idées de recette et cuisine.",
        EXISTING_SAMPLE,
        settings=_FakeSettings(demo_mode=False, offline=True),
    )
    assert called is False
    assert res_offline == [ThemeProposal(slug="jeux-video", label="Jeux vidéo", parent_slug="", is_new=False)]
    assert all(not p.is_new for p in res_offline)

    # Mode démo : même garantie, matche heuristique _heuristic_triage ("facture", "montant") -> finances
    res_demo = await propose_themes(
        "Facture électricité",
        "Montant 120 € et TVA payée ce matin.",
        EXISTING_SAMPLE,
        settings=_FakeSettings(demo_mode=True, offline=False),
    )
    assert called is False
    assert res_demo == [ThemeProposal(slug="finances", label="Finances", parent_slug="", is_new=False)]


@pytest.mark.anyio
async def test_llm_failure_falls_back_to_local_heuristic(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _returns_none(*args: Any, **kwargs: Any) -> None:
        return None

    monkeypatch.setattr("app.brain_theme_classifier.call_brain_fast_llm", _returns_none)
    proposals = await propose_themes(
        "Analyse bourse",
        "Portefeuille en bourse et jeu de rôle le weekend.",
        EXISTING_SAMPLE,
        settings=_FakeSettings(demo_mode=False),
    )

    assert {p.slug for p in proposals} == {"finances", "rpg"}
    assert all(not p.is_new for p in proposals)


def test_local_heuristic_blocks_rejected_and_bounds_to_limit() -> None:
    proposals = propose_themes_local(
        "Shitcoin memecoin gaming bourse jeu de rôle",
        "Texte qui mentionne crypto-spam, gaming, bourse et jeu de rôle.",
        EXISTING_SAMPLE,
        limit=2,
    )
    assert len(proposals) == 2
    assert all(p.slug != "crypto-spam" for p in proposals)
    assert all(not p.is_new for p in proposals)


def test_load_existing_themes_includes_rejected_aliases_and_implicit_tags(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")
    write_text_atomic(
        vault / "Thèmes/Jeux vidéo.md",
        serialize_markdown(
            {
                "id": "p-jv",
                "title": "Jeux vidéo",
                "type": "theme",
                "theme_slug": "jeux-video",
                "aliases": ["gaming"],
            },
            "# Jeux vidéo\n",
        ),
    )
    write_text_atomic(
        vault / "Thèmes/Rejeté.md",
        serialize_markdown(
            {
                "id": "p-rej",
                "title": "Crypto Spam",
                "type": "theme",
                "theme_slug": "crypto-spam",
                "theme_status": "rejected",
                "aliases": ["shitcoin"],
            },
            "# Rejeté\n",
        ),
    )
    write_text_atomic(
        vault / "Notes/Tarte.md",
        serialize_markdown({"id": "n-1", "title": "Tarte", "tags": ["recette"]}, "Ingrédients.\n"),
    )
    sync_user_vault(tmp_path, "u1", force=True)

    loaded = {t["slug"]: t for t in load_existing_themes(tmp_path, "u1")}
    assert loaded["jeux-video"]["aliases"] == ["gaming"]
    assert loaded["recette"]["status"] == "validated"
    assert loaded["crypto-spam"]["status"] == "rejected"
    assert loaded["crypto-spam"]["aliases"] == ["shitcoin"]

    # Vérifie que propose_themes_local bloque bien l'alias du thème rejeté chargé depuis le vault
    res = propose_themes_local("Guide shitcoin", "Recette de tarte aux pommes.", list(loaded.values()))
    assert [p.slug for p in res] == ["recette"]
