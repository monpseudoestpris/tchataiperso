"""Évaluateur AST sûr pour mini-blocs dynamiques ```calc (tableur léger sans eval/exec)."""

from __future__ import annotations

import ast
import json
import operator
from pathlib import Path
import re
from typing import Any

from .brain_index import connect_brain_db

_BIN_OPS: dict[type[ast.operator], Any] = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}

_UNARY_OPS: dict[type[ast.unaryop], Any] = {
    ast.UAdd: operator.pos,
    ast.USub: operator.neg,
}

_ASSIGN_RE = re.compile(r"^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$")
_MAX_EXPRESSION_LEN = 300
_MAX_LINES = 60


class BrainCalcError(ValueError):
    """Erreur de syntaxe ou d'opération interdite dans un bloc ```calc."""


def _safe_agg(name: str, values: list[float]) -> float:
    if name == "COUNT":
        return float(len(values))
    if not values:
        return 0.0
    if name == "SUM":
        return float(sum(values))
    if name == "AVG":
        return float(sum(values) / len(values))
    if name == "MIN":
        return float(min(values))
    if name == "MAX":
        return float(max(values))
    raise BrainCalcError(f"Agrégat inconnu : {name}")


def _fetch_vault_field_numbers(
    brain_data_dir: Path | None,
    user_id: str | None,
    field: str,
    tag_or_folder: str = "",
) -> list[float]:
    if not brain_data_dir or not user_id:
        return []
    with connect_brain_db(brain_data_dir) as conn:
        clauses = ["n.user_id = ?"]
        params: list[Any] = [user_id]
        scope = tag_or_folder.strip()
        if scope.startswith("#"):
            clauses.append(
                "EXISTS (SELECT 1 FROM brain_tags t WHERE t.user_id = n.user_id AND t.note_id = n.note_id AND t.tag = ?)"
            )
            params.append(scope[1:].lower())
        elif scope:
            clean = scope.strip("/")
            clauses.append("(n.folder = ? OR n.folder LIKE ?)")
            params.extend([clean, f"{clean}/%"])

        rows = conn.execute(
            f"SELECT frontmatter_json, word_count, task_total, task_done, order_num FROM brain_notes n WHERE {' AND '.join(clauses)}",
            params,
        ).fetchall()

    nums: list[float] = []
    for r in rows:
        raw_val: Any
        if field in {"word_count", "task_total", "task_done"}:
            raw_val = r[field]
        elif field == "order":
            raw_val = r["order_num"]
        else:
            try:
                fm = json.loads(str(r["frontmatter_json"] or "{}"))
            except json.JSONDecodeError:
                fm = {}
            raw_val = fm.get(field)
        if raw_val is None or isinstance(raw_val, bool):
            continue
        try:
            nums.append(float(raw_val))
        except (TypeError, ValueError):
            continue
    return nums


def _eval_node(
    node: ast.AST,
    variables: dict[str, float],
    brain_data_dir: Path | None,
    user_id: str | None,
) -> float:
    if isinstance(node, ast.Constant):
        if isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
            return float(node.value)
        raise BrainCalcError("Seules les valeurs numériques sont autorisées dans les calculs.")

    if isinstance(node, ast.Name):
        if node.id not in variables:
            raise BrainCalcError(f"Variable inconnue : {node.id!r}")
        return variables[node.id]

    if isinstance(node, ast.UnaryOp):
        op_fn = _UNARY_OPS.get(type(node.op))
        if not op_fn:
            raise BrainCalcError("Opérateur unaire non autorisé.")
        return float(op_fn(_eval_node(node.operand, variables, brain_data_dir, user_id)))

    if isinstance(node, ast.BinOp):
        op_fn = _BIN_OPS.get(type(node.op))
        if not op_fn:
            raise BrainCalcError("Opérateur arithmétique non autorisé.")
        left = _eval_node(node.left, variables, brain_data_dir, user_id)
        right = _eval_node(node.right, variables, brain_data_dir, user_id)
        if isinstance(node.op, ast.Pow) and abs(right) > 100:
            raise BrainCalcError("Exposant trop grand (max 100).")
        if isinstance(node.op, (ast.Div, ast.FloorDiv, ast.Mod)) and right == 0:
            raise BrainCalcError("Division par zéro.")
        return float(op_fn(left, right))

    if isinstance(node, ast.Call):
        if not isinstance(node.func, ast.Name):
            raise BrainCalcError("Appel de méthode interdit.")
        fname = node.func.id.upper()
        if fname == "ROUND":
            if not (1 <= len(node.args) <= 2):
                raise BrainCalcError("ROUND attend 1 ou 2 arguments.")
            val = _eval_node(node.args[0], variables, brain_data_dir, user_id)
            ndigits = int(_eval_node(node.args[1], variables, brain_data_dir, user_id)) if len(node.args) == 2 else 0
            return float(round(val, max(0, min(ndigits, 6))))
        if fname == "ABS":
            if len(node.args) != 1:
                raise BrainCalcError("ABS attend 1 argument.")
            return float(abs(_eval_node(node.args[0], variables, brain_data_dir, user_id)))
        if fname in {"SUM", "AVG", "MIN", "MAX", "COUNT"}:
            # Cas 1 : agrégation sur le coffre : SUM("cost_usd", "#api")
            if node.args and isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str):
                field = node.args[0].value.strip()
                scope = ""
                if len(node.args) >= 2:
                    if not (isinstance(node.args[1], ast.Constant) and isinstance(node.args[1].value, str)):
                        raise BrainCalcError("Le second argument d'agrégation doit être une chaîne (#tag ou dossier).")
                    scope = node.args[1].value
                nums = _fetch_vault_field_numbers(brain_data_dir, user_id, field, scope)
                return _safe_agg(fname, nums)
            # Cas 2 : agrégation sur arguments numériques / variables : SUM(a, b, c)
            nums = [_eval_node(arg, variables, brain_data_dir, user_id) for arg in node.args]
            return _safe_agg(fname, nums)
        raise BrainCalcError(f"Fonction non autorisée : {fname!r}")

    raise BrainCalcError(f"Construction non autorisée : {type(node).__name__}")


def evaluate_brain_calc(
    script: str,
    *,
    brain_data_dir: Path | None = None,
    user_id: str | None = None,
) -> dict[str, Any]:
    """Évalue un bloc ```calc ligne par ligne (affectations + expressions) sans eval/exec."""
    lines = [line.strip() for line in (script or "").splitlines()]
    if len(lines) > _MAX_LINES:
        raise BrainCalcError(f"Bloc calc limité à {_MAX_LINES} lignes.")

    variables: dict[str, float] = {}
    results: list[dict[str, Any]] = []

    for idx, line in enumerate(lines, start=1):
        if not line or line.startswith("#") or line.startswith("//"):
            continue
        if len(line) > _MAX_EXPRESSION_LEN:
            raise BrainCalcError(f"Ligne {idx} trop longue.")
        m = _ASSIGN_RE.match(line)
        if m:
            var_name, expr_str = m.group(1), m.group(2).strip()
        else:
            var_name, expr_str = None, line

        try:
            tree = ast.parse(expr_str, mode="eval")
        except SyntaxError as exc:
            raise BrainCalcError(f"Erreur de syntaxe ligne {idx} : {exc.msg}") from exc

        value = _eval_node(tree.body, variables, brain_data_dir, user_id)
        if var_name:
            variables[var_name] = value
        results.append(
            {
                "line": idx,
                "label": var_name or expr_str,
                "expression": expr_str,
                "value": round(value, 6),
            }
        )

    return {"rows": results, "variables": {k: round(v, 6) for k, v in variables.items()}}
