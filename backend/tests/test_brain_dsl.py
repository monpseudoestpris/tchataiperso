"""Tests T2a : moteur Dataview (`brain_query.py`) & tableur AST sans eval (`brain_calc.py`)."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.brain_calc import BrainCalcError, evaluate_brain_calc
from app.brain_index import sync_user_vault
from app.brain_query import BrainQueryError, execute_brain_query
from app.brain_vault import build_new_note_content, get_user_vault_root, resolve_vault_file, write_text_atomic


def _seed_vault(tmp_path: Path) -> None:
    vault = get_user_vault_root(tmp_path, "u1")
    notes = [
        (
            "Suivi/Janvier.md",
            build_new_note_content(
                title="Coûts API Janvier",
                body="- [ ] Vérifier quota Vertex\n- [x] Archiver facture\n",
                status="evergreen",
                tags=["api", "budget"],
                project="monClair",
                date_str="2026-01-31",
                extra_frontmatter={"cost_usd": 12.5},
            )[1],
        ),
        (
            "Suivi/Fevrier.md",
            build_new_note_content(
                title="Coûts API Février",
                body="- [ ] Optimiser cache\n",
                status="sprout",
                tags=["api", "budget"],
                project="monClair",
                date_str="2026-02-28",
                extra_frontmatter={"cost_usd": 17.5},
            )[1],
        ),
        (
            "Archives/Old.md",
            build_new_note_content(
                title="Ancienne Note",
                body="Archivée",
                status="archive",
                tags=["api"],
                extra_frontmatter={"cost_usd": 99.0},
            )[1],
        ),
    ]
    for rel, raw in notes:
        _, path = resolve_vault_file(vault, rel)
        write_text_atomic(path, raw)
    sync_user_vault(tmp_path, "u1")


def test_dataview_table_and_task_queries(tmp_path: Path) -> None:
    _seed_vault(tmp_path)

    res = execute_brain_query(
        tmp_path,
        "u1",
        'TABLE status, cost_usd, date FROM #api WHERE status != "archive" SORT date DESC LIMIT 10',
    )
    assert res["mode"] == "TABLE"
    assert len(res["rows"]) == 2
    assert res["rows"][0]["title"] == "Coûts API Février"
    assert res["rows"][0]["values"]["cost_usd"] == 17.5

    tasks = execute_brain_query(tmp_path, "u1", 'TASK FROM "Suivi" WHERE !checked')
    assert tasks["mode"] == "TASK"
    assert len(tasks["rows"]) == 2
    assert all(not r["checked"] for r in tasks["rows"])

    with pytest.raises(BrainQueryError):
        execute_brain_query(tmp_path, "u1", "DROP TABLE brain_notes")


def test_calc_ast_and_vault_aggregation_security(tmp_path: Path) -> None:
    _seed_vault(tmp_path)

    out = evaluate_brain_calc(
        """
        # Agrégation sur le dossier Suivi
        total = SUM("cost_usd", "Suivi")
        moyenne = AVG("cost_usd", "Suivi")
        projection_an = ROUND(moyenne * 12, 2)
        """,
        brain_data_dir=tmp_path,
        user_id="u1",
    )
    assert out["variables"]["total"] == 30.0
    assert out["variables"]["moyenne"] == 15.0
    assert out["variables"]["projection_an"] == 180.0

    # Sécurité : aucune exécution arbitraire possible
    with pytest.raises(BrainCalcError):
        evaluate_brain_calc('__import__("os").system("echo pwn")')
    with pytest.raises(BrainCalcError):
        evaluate_brain_calc("1 / 0")
