"""Tests A1 — Thèmes hiérarchiques du Deuxième Cerveau (notes pivots + index dérivé reconstructible)."""

from __future__ import annotations

from pathlib import Path

from app.brain_index import get_index_db_path, sync_user_vault, upsert_indexed_note
from app.brain_themes import get_theme_alias_map, get_theme_tree, list_theme_notes, list_themes
from app.brain_vault import get_user_vault_root, parse_note_content, serialize_markdown, write_text_atomic


def _write(vault: Path, rel: str, frontmatter: dict, body: str = "Contenu.") -> Path:
    target = vault / rel
    write_text_atomic(target, serialize_markdown(frontmatter, body))
    return target


def _pivot(vault: Path, label: str, slug: str, **extra: object) -> Path:
    fm: dict = {"id": f"pivot-{slug}", "title": label, "type": "theme", "theme_slug": slug}
    fm.update(extra)
    return _write(vault, f"Thèmes/{label}.md", fm, f"# {label}\n")


def _note(vault: Path, rel: str, note_id: str, tags: list[str]) -> Path:
    return _write(vault, rel, {"id": note_id, "title": Path(rel).stem, "tags": tags})


def _themes_by_slug(tmp_path: Path, user: str = "u1") -> dict[str, dict]:
    return {t["slug"]: t for t in list_themes(tmp_path, user)}


def test_theme_lists_notes_of_descendants_after_reindex(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")
    _pivot(vault, "Souls-like", "souls-like", parent="jeux-video")
    _note(vault, "Jeux/Elden Ring.md", "n-elden", ["jeux-video", "souls-like"])
    _note(vault, "Jeux/Dark Souls.md", "n-ds", ["souls-like"])
    _note(vault, "Jeux/Zelda.md", "n-zelda", ["jeux-video"])
    _note(vault, "Cuisine/Tarte.md", "n-tarte", ["recette"])

    sync_user_vault(tmp_path, "u1", force=True)

    result = list_theme_notes(tmp_path, "u1", "jeux-video")
    assert result["total"] == 3
    assert {n["note_id"] for n in result["notes"]} == {"n-elden", "n-ds", "n-zelda"}

    sub = list_theme_notes(tmp_path, "u1", "souls-like")
    assert {n["note_id"] for n in sub["notes"]} == {"n-elden", "n-ds"}

    tree = {t["slug"]: t for t in get_theme_tree(tmp_path, "u1")}
    root = tree["jeux-video"]
    assert root["parent_slug"] == ""
    assert root["status"] == "validated"
    assert root["note_count"] == 3  # notes distinctes, descendants inclus
    assert [c["slug"] for c in root["children"]] == ["souls-like"]
    assert root["children"][0]["label"] == "Souls-like"
    assert root["children"][0]["note_count"] == 2
    assert "souls-like" not in tree  # pas listé comme racine
    assert tree["recette"]["note_count"] == 1


def test_pivot_note_itself_is_not_listed_as_theme_member(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")
    _pivot(vault, "Jeux vidéo", "jeux-video", tags=["jeux-video"])
    _note(vault, "Jeux/Zelda.md", "n-zelda", ["jeux-video"])
    sync_user_vault(tmp_path, "u1", force=True)

    result = list_theme_notes(tmp_path, "u1", "jeux-video")
    assert [n["note_id"] for n in result["notes"]] == ["n-zelda"]
    assert get_theme_tree(tmp_path, "u1")[0]["label"] == "Jeux vidéo"


def test_invalid_parents_are_indexed_as_roots_without_error(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")
    _pivot(vault, "Jeux vidéo", "jeux-video")
    _pivot(vault, "Souls-like", "souls-like", parent="jeux-video")
    _pivot(vault, "Boss", "boss", parent="souls-like")  # 3e niveau interdit
    _pivot(vault, "Moi", "moi", parent="moi")  # auto-parent
    _pivot(vault, "Orphelin", "orphelin", parent="inconnu")  # parent inexistant
    sync_user_vault(tmp_path, "u1", force=True)

    themes = _themes_by_slug(tmp_path)
    assert themes["souls-like"]["parent_slug"] == "jeux-video"
    assert themes["souls-like"]["parent_invalid"] is False
    for slug in ("boss", "moi", "orphelin"):
        assert themes[slug]["parent_slug"] == ""
        assert themes[slug]["parent_invalid"] is True

    roots = {t["slug"] for t in get_theme_tree(tmp_path, "u1")}
    assert {"jeux-video", "boss", "moi", "orphelin"} <= roots


def test_parent_may_be_an_implicit_tag_theme(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")
    _pivot(vault, "Souls-like", "souls-like", parent="Jeux-Video")
    _note(vault, "Jeux/Zelda.md", "n-zelda", ["jeux-video"])
    sync_user_vault(tmp_path, "u1", force=True)
    theme = _themes_by_slug(tmp_path)["souls-like"]
    assert theme["parent_slug"] == "jeux-video"
    assert theme["parent_invalid"] is False


def test_aliases_duplicates_and_status_normalization(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")
    _pivot(vault, "Jeux vidéo", "jeux-video", aliases=["Gaming", "jeu-video", "souls-like"])
    _pivot(vault, "Souls-like", "souls-like", theme_status="nimporte")
    _write(
        vault,
        "Zzz/Doublon.md",
        {"id": "pivot-dup", "title": "Doublon", "type": "theme", "theme_slug": "jeux-video", "theme_status": "rejected"},
    )
    _pivot(vault, "Rejeté", "rejete", theme_status="rejected", aliases=["gaming"])
    sync_user_vault(tmp_path, "u1", force=True)

    themes = _themes_by_slug(tmp_path)
    assert themes["jeux-video"]["pivot_note_id"] == "pivot-jeux-video"  # premier chemin gagnant
    assert themes["jeux-video"]["status"] == "validated"
    assert themes["souls-like"]["status"] == "validated"
    assert themes["rejete"]["status"] == "rejected"

    aliases = get_theme_alias_map(tmp_path, "u1")
    assert aliases == {"gaming": "jeux-video", "jeu-video": "jeux-video"}  # un alias = slug existant est ignoré

    tree_slugs = {t["slug"] for t in get_theme_tree(tmp_path, "u1")}
    assert "rejete" not in tree_slugs
    assert "rejete" in {t["slug"] for t in get_theme_tree(tmp_path, "u1", include_rejected=True)}


def test_missing_theme_slug_falls_back_to_title(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")
    _write(vault, "Thèmes/Finance.md", {"id": "pivot-fin", "title": "Finance", "type": "theme"})
    sync_user_vault(tmp_path, "u1", force=True)
    assert "finance" in _themes_by_slug(tmp_path)


def test_themes_are_isolated_per_user(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")
    _pivot(vault, "Souls-like", "souls-like", parent="jeux-video", aliases=["soulslike"])
    _note(vault, "Jeux/Elden Ring.md", "n-elden", ["jeux-video", "souls-like"])
    sync_user_vault(tmp_path, "u1", force=True)
    sync_user_vault(tmp_path, "u2", force=True)

    assert list_themes(tmp_path, "u2") == []
    assert get_theme_tree(tmp_path, "u2") == []
    assert get_theme_alias_map(tmp_path, "u2") == {}
    assert list_theme_notes(tmp_path, "u2", "jeux-video")["total"] == 0


def test_index_is_rebuilt_from_disk_and_follows_pivot_changes(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")
    pivot_path = _pivot(vault, "Souls-like", "souls-like", parent="jeux-video")
    _note(vault, "Jeux/Elden Ring.md", "n-elden", ["souls-like"])
    sync_user_vault(tmp_path, "u1", force=True)
    before = list_themes(tmp_path, "u1")

    get_index_db_path(tmp_path).unlink()
    for suffix in ("-wal", "-shm"):
        extra = Path(f"{get_index_db_path(tmp_path)}{suffix}")
        if extra.exists():
            extra.unlink()
    import app.brain_index as brain_index

    brain_index._INITIALIZED_DBS.clear()
    sync_user_vault(tmp_path, "u1", force=True)
    assert list_themes(tmp_path, "u1") == before

    pivot_path.unlink()
    sync_user_vault(tmp_path, "u1")
    assert list_themes(tmp_path, "u1") == []
    assert list_theme_notes(tmp_path, "u1", "jeux-video")["total"] == 0


def test_upsert_indexed_note_refreshes_themes(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")
    sync_user_vault(tmp_path, "u1", force=True)
    path = _pivot(vault, "Souls-like", "souls-like", parent="jeux-video")
    raw = path.read_text(encoding="utf-8")
    upsert_indexed_note(tmp_path, "u1", parse_note_content("Thèmes/Souls-like.md", raw), path.stat().st_mtime)
    note_path = _note(vault, "Jeux/Elden Ring.md", "n-elden", ["jeux-video"])
    upsert_indexed_note(
        tmp_path,
        "u1",
        parse_note_content("Jeux/Elden Ring.md", note_path.read_text(encoding="utf-8")),
        note_path.stat().st_mtime,
    )
    theme = _themes_by_slug(tmp_path)["souls-like"]
    assert theme["parent_slug"] == "jeux-video"
    assert theme["parent_invalid"] is False


def test_list_theme_notes_paginates(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")
    for i in range(5):
        _note(vault, f"Jeux/Jeu {i}.md", f"n-{i}", ["jeux-video"])
    sync_user_vault(tmp_path, "u1", force=True)
    page = list_theme_notes(tmp_path, "u1", "jeux-video", limit=2, offset=2)
    assert page["total"] == 5
    assert len(page["notes"]) == 2
    capped = list_theme_notes(tmp_path, "u1", "jeux-video", limit=10_000)
    assert len(capped["notes"]) == 5
