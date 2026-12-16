"""Tests unitaires socle du Deuxième Cerveau (T1a + T1b) : Vault, Git, FTS5 et Graphe."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.brain_git import commit_vault_changes, get_file_at_commit, get_file_history, git_available
from app.brain_index import (
    analyze_graph_impact,
    get_note_links,
    get_subgraph,
    get_tree_summary,
    list_indexed_notes,
    list_orphan_notes,
    sync_user_vault,
)
from app.brain_vault import (
    VaultPathError,
    build_new_note_content,
    get_user_vault_root,
    parse_note_content,
    resolve_vault_file,
    toggle_task_in_markdown,
    write_text_atomic,
)


def test_vault_path_traversal_blocked(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "user-1")
    with pytest.raises(VaultPathError):
        resolve_vault_file(vault, "../escape.md")
    with pytest.raises(VaultPathError):
        resolve_vault_file(vault, ".git/config", require_ext=None)
    rel, target = resolve_vault_file(vault, "Projets/Architecture")
    assert rel == "Projets/Architecture.md"
    assert target.is_relative_to(vault)


def test_parse_frontmatter_typed_links_and_tasks() -> None:
    nid, raw = build_new_note_content(
        title="Module Auth",
        body=(
            "# Module Auth\n\n"
            "Dépend de [[Base SQLite::depends_on]] et [[Proxy Caddy::precedes|Caddy]].\n"
            "Attention : [[Ancien Auth::contradicts]] #securite #Backend\n\n"
            "- [ ] Ajouter tests BOLA @2026-12-05 !high\n"
            "- [x] Vérifier cookies HttpOnly\n"
        ),
        status="sprout",
        tags=["archi"],
        project="monClair",
    )
    parsed = parse_note_content("Tech/Module Auth.md", raw)
    assert parsed.note_id == nid
    assert parsed.status == "sprout"
    assert parsed.project == "monClair"
    assert set(parsed.tags) == {"archi", "securite", "backend"}
    rels = {(lnk.target_raw, lnk.relation_type, lnk.alias) for lnk in parsed.links}
    assert ("Base SQLite", "depends_on", "") in rels
    assert ("Proxy Caddy", "precedes", "Caddy") in rels
    assert ("Ancien Auth", "contradicts", "") in rels
    assert len(parsed.tasks) == 2
    assert parsed.tasks[0].checked is False
    assert parsed.tasks[0].due_date == "2026-12-05"
    assert parsed.tasks[0].priority == "high"

    toggled_raw, new_state = toggle_task_in_markdown(raw, parsed.tasks[0].line_no)
    assert new_state is True
    reparsed = parse_note_content("Tech/Module Auth.md", toggled_raw)
    assert reparsed.tasks[0].checked is True


def test_git_history_and_restore(tmp_path: Path) -> None:
    if not git_available():
        pytest.skip("git absent de l'environnement")
    vault = get_user_vault_root(tmp_path, "user-git")
    rel, path = resolve_vault_file(vault, "Inbox/Idée.md")
    _, v1 = build_new_note_content(title="Idée", body="Version 1", status="seed")
    write_text_atomic(path, v1)
    sha1 = commit_vault_changes(vault, "Création idée", rel_paths=[rel])
    assert sha1 is not None

    _, v2 = build_new_note_content(title="Idée", body="Version 2 enrichie", status="sprout")
    write_text_atomic(path, v2)
    sha2 = commit_vault_changes(vault, "Mise à jour idée", rel_paths=[rel])
    assert sha2 is not None and sha2 != sha1

    hist = get_file_history(vault, rel)
    assert len(hist) >= 2
    old_content = get_file_at_commit(vault, rel, sha1)
    assert old_content is not None and "Version 1" in old_content


def test_sqlite_fts5_graph_and_impact(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")

    id_db, raw_db = build_new_note_content(title="Base SQLite", body="Stockage WAL rapide.", status="evergreen", tags=["db"])
    id_api, raw_api = build_new_note_content(
        title="API FastAPI",
        body="Cette API repose sur [[Base SQLite::depends_on]] et contredit [[Ancien Monolithe::contradicts]].",
        status="sprout",
        tags=["backend"],
    )
    id_ui, raw_ui = build_new_note_content(
        title="Interface Next",
        body="Consomme [[API FastAPI::depends_on]].",
        status="seed",
        tags=["frontend"],
    )
    id_old, raw_old = build_new_note_content(title="Ancien Monolithe", body="Obsolète.", status="archive")
    id_orphan, raw_orphan = build_new_note_content(title="Idée Isolée", body="Aucune connexion.", status="seed")

    for rel, content in [
        ("Archi/Base SQLite.md", raw_db),
        ("Archi/API FastAPI.md", raw_api),
        ("UI/Interface Next.md", raw_ui),
        ("Archives/Ancien Monolithe.md", raw_old),
        ("Inbox/Idée Isolée.md", raw_orphan),
    ]:
        _, target = resolve_vault_file(vault, rel)
        write_text_atomic(target, content)

    stats = sync_user_vault(tmp_path, "u1")
    assert stats["total"] == 5

    # FTS5 recherche insensible aux accents
    found = list_indexed_notes(tmp_path, "u1", query="idee isolee")
    assert [n["note_id"] for n in found] == [id_orphan]

    # Rétro-liens typés
    links_db = get_note_links(tmp_path, "u1", id_db)
    assert len(links_db["backlinks"]) == 1
    assert links_db["backlinks"][0]["source_note_id"] == id_api
    assert links_db["backlinks"][0]["relation_type"] == "depends_on"

    # Sous-graphe BFS 1 saut vs 2 sauts
    sub1 = get_subgraph(tmp_path, "u1", center_note_id=id_db, depth=1)
    assert {n["id"] for n in sub1["nodes"]} == {id_db, id_api}
    sub2 = get_subgraph(tmp_path, "u1", center_note_id=id_db, depth=2)
    assert {n["id"] for n in sub2["nodes"]} == {id_db, id_api, id_ui, id_old}

    # Analyse d'impact : supprimer Base SQLite impacte API FastAPI (1 saut) puis Interface Next (2 sauts)
    impact = analyze_graph_impact(tmp_path, "u1", id_db, max_depth=3)
    impacted_ids = [item["note_id"] for item in impact["impacted"]]
    assert impacted_ids == [id_api, id_ui]

    # Orphelines
    orphans = list_orphan_notes(tmp_path, "u1")
    assert [o["note_id"] for o in orphans] == [id_orphan]

    # Résumé arbre
    tree = get_tree_summary(tmp_path, "u1")
    assert tree["notes_count"] == 5
    assert tree["statuses"]["evergreen"] == 1
