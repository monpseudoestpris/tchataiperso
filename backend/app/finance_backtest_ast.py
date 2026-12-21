"""Évaluateur AST sécurisé (zéro `eval`/`exec`) pour les formules d'indicateurs personnalisés.

Portage Python fidèle de `frontend/lib/custom-indicators.ts` enrichi de `isopressure`,
`crossover` et `crossunder` pour permettre de backtester directement les `FinanceCustomIndicator`
créés par l'utilisateur dans le graphique TradingView.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import math
from typing import Any

from .finance_divergences import (
    SIGNAL_BEAR_HIDDEN,
    SIGNAL_BEAR_REGULAR,
    SIGNAL_BULL_HIDDEN,
    SIGNAL_BULL_REGULAR,
    DivergenceConfig,
    build_causal_divergence_series,
)
from .finance_technicals import (
    adx,
    atr,
    bollinger,
    cci,
    ema,
    iso_pressure,
    macd,
    mfi,
    rma,
    roc,
    rsi,
    sma,
    stochastic,
    wma,
)

Num = float | None

_TWO_CHAR_OPS = {">=", "<=", "==", "!=", "&&", "||"}
_ONE_CHAR_OPS = {"+", "-", "*", "/", "%", ">", "<", "!"}

_BINARY_OPS: dict[str, Callable[[float, float], Num]] = {
    "+": lambda a, b: a + b,
    "-": lambda a, b: a - b,
    "*": lambda a, b: a * b,
    "/": lambda a, b: None if b == 0 else a / b,
    "%": lambda a, b: None if b == 0 else a % b,
    ">": lambda a, b: 1.0 if a > b else 0.0,
    ">=": lambda a, b: 1.0 if a >= b else 0.0,
    "<": lambda a, b: 1.0 if a < b else 0.0,
    "<=": lambda a, b: 1.0 if a <= b else 0.0,
    "==": lambda a, b: 1.0 if a == b else 0.0,
    "!=": lambda a, b: 1.0 if a != b else 0.0,
    "&&": lambda a, b: 1.0 if (a != 0 and b != 0) else 0.0,
    "||": lambda a, b: 1.0 if (a != 0 or b != 0) else 0.0,
}


@dataclass(frozen=True)
class _Token:
    kind: str
    value: str
    pos: int


def _tokenize(expr: str) -> list[_Token]:
    if len(expr) > 2000:
        raise ValueError("Formule personnalisée trop longue (max 2000 caractères).")
    tokens: list[_Token] = []
    i = 0
    n = len(expr)
    while i < n:
        ch = expr[i]
        if ch.isspace():
            i += 1
            continue
        if ch.isdigit() or (ch == "." and i + 1 < n and expr[i + 1].isdigit()):
            start = i
            dot_seen = False
            while i < n and (expr[i].isdigit() or (expr[i] == "." and not dot_seen)):
                if expr[i] == ".":
                    dot_seen = True
                i += 1
            tokens.append(_Token("num", expr[start:i], start))
            continue
        if ch.isalpha() or ch == "_":
            start = i
            while i < n and (expr[i].isalnum() or expr[i] == "_"):
                i += 1
            ident = expr[start:i].lower()
            if ident == "and":
                tokens.append(_Token("op", "&&", start))
            elif ident == "or":
                tokens.append(_Token("op", "||", start))
            elif ident == "not":
                tokens.append(_Token("op", "!", start))
            else:
                tokens.append(_Token("ident", ident, start))
            continue
        pair = expr[i : i + 2]
        if pair in _TWO_CHAR_OPS:
            tokens.append(_Token("op", pair, i))
            i += 2
            continue
        if ch in _ONE_CHAR_OPS:
            tokens.append(_Token("op", ch, i))
            i += 1
            continue
        if ch == "(":
            tokens.append(_Token("lparen", ch, i))
            i += 1
            continue
        if ch == ")":
            tokens.append(_Token("rparen", ch, i))
            i += 1
            continue
        if ch == "[":
            tokens.append(_Token("lbracket", ch, i))
            i += 1
            continue
        if ch == "]":
            tokens.append(_Token("rbracket", ch, i))
            i += 1
            continue
        if ch == ",":
            tokens.append(_Token("comma", ch, i))
            i += 1
            continue
        raise ValueError(f"Caractère inattendu « {ch} » à la position {i + 1}.")
    return tokens


class _Parser:
    def __init__(self, tokens: list[_Token]) -> None:
        self._tokens = tokens
        self._pos = 0
        self._depth = 0

    def _peek(self) -> _Token | None:
        return self._tokens[self._pos] if self._pos < len(self._tokens) else None

    def _next(self) -> _Token:
        tok = self._peek()
        if tok is None:
            raise ValueError("Expression incomplète.")
        self._pos += 1
        return tok

    def parse(self) -> dict[str, Any]:
        if not self._tokens:
            raise ValueError("La formule est vide.")
        node = self._parse_or()
        if self._pos < len(self._tokens):
            tok = self._tokens[self._pos]
            raise ValueError(f"Jeton inattendu « {tok.value} » à la position {tok.pos + 1}.")
        return node

    def _parse_or(self) -> dict[str, Any]:
        self._depth += 1
        if self._depth > 48:
            raise ValueError("Imbrication excessive dans la formule.")
        try:
            node = self._parse_and()
            while (tok := self._peek()) is not None and tok.kind == "op" and tok.value == "||":
                self._next()
                node = {"kind": "binary", "op": "||", "left": node, "right": self._parse_and()}
            return node
        finally:
            self._depth -= 1

    def _parse_and(self) -> dict[str, Any]:
        node = self._parse_cmp()
        while (tok := self._peek()) is not None and tok.kind == "op" and tok.value == "&&":
            self._next()
            node = {"kind": "binary", "op": "&&", "left": node, "right": self._parse_cmp()}
        return node

    def _parse_cmp(self) -> dict[str, Any]:
        node = self._parse_add()
        while (tok := self._peek()) is not None and tok.kind == "op" and tok.value in {"<", "<=", ">", ">=", "==", "!="}:
            op = self._next().value
            node = {"kind": "binary", "op": op, "left": node, "right": self._parse_add()}
        return node

    def _parse_add(self) -> dict[str, Any]:
        node = self._parse_mul()
        while (tok := self._peek()) is not None and tok.kind == "op" and tok.value in {"+", "-"}:
            op = self._next().value
            node = {"kind": "binary", "op": op, "left": node, "right": self._parse_mul()}
        return node

    def _parse_mul(self) -> dict[str, Any]:
        node = self._parse_unary()
        while (tok := self._peek()) is not None and tok.kind == "op" and tok.value in {"*", "/", "%"}:
            op = self._next().value
            node = {"kind": "binary", "op": op, "left": node, "right": self._parse_unary()}
        return node

    def _parse_unary(self) -> dict[str, Any]:
        tok = self._peek()
        if tok is not None and tok.kind == "op" and tok.value in {"+", "-", "!"}:
            op = self._next().value
            return {"kind": "unary", "op": op, "expr": self._parse_unary()}
        return self._parse_postfix()

    def _parse_postfix(self) -> dict[str, Any]:
        node = self._parse_primary()
        while (tok := self._peek()) is not None and tok.kind == "lbracket":
            self._next()
            offset = self._parse_or()
            close_tok = self._peek()
            if close_tok is None or close_tok.kind != "rbracket":
                raise ValueError("Crochet fermant « ] » attendu.")
            self._next()
            node = {"kind": "index", "target": node, "offset": offset}
        return node

    def _parse_primary(self) -> dict[str, Any]:
        tok = self._next()
        if tok.kind == "num":
            val = float(tok.value)
            if not math.isfinite(val):
                raise ValueError(f"Nombre invalide « {tok.value} ».")
            return {"kind": "number", "value": val}
        if tok.kind == "ident":
            if (nxt := self._peek()) is not None and nxt.kind == "lparen":
                self._next()
                args: list[dict[str, Any]] = []
                if (pk := self._peek()) is not None and pk.kind != "rparen":
                    while True:
                        args.append(self._parse_or())
                        if (sep := self._peek()) is not None and sep.kind == "comma":
                            self._next()
                            continue
                        break
                end_tok = self._peek()
                if end_tok is None or end_tok.kind != "rparen":
                    raise ValueError(f"Parenthèse fermante « ) » attendue pour {tok.value}().")
                self._next()
                return {"kind": "call", "name": tok.value, "args": args}
            return {"kind": "ident", "name": tok.value}
        if tok.kind == "lparen":
            inner = self._parse_or()
            end_tok = self._peek()
            if end_tok is None or end_tok.kind != "rparen":
                raise ValueError("Parenthèse fermante « ) » attendue.")
            self._next()
            return inner
        raise ValueError(f"Expression inattendue près de « {tok.value} ».")


def _map_valid_tail(series: list[Num], fn: Any) -> list[Num]:
    n = len(series)
    out: list[Num] = [None] * n
    first_valid = next((i for i, v in enumerate(series) if v is not None and math.isfinite(v)), -1)
    if first_valid < 0:
        return out
    tail: list[float] = []
    last = float(series[first_valid])  # type: ignore[arg-type]
    for v in series[first_valid:]:
        if v is not None and math.isfinite(v):
            last = float(v)
        tail.append(last)
    computed = fn(tail)
    for idx, val in enumerate(computed):
        if first_valid + idx < n:
            out[first_valid + idx] = val
    return out


def _as_int(node: dict[str, Any] | None, fallback: int, lo: int = 1, hi: int = 500) -> int:
    if node is None:
        return fallback
    if node["kind"] == "number":
        return max(lo, min(hi, int(round(node["value"]))))
    if node["kind"] == "unary" and node["op"] == "-" and node["expr"]["kind"] == "number":
        return max(lo, min(hi, int(round(-node["expr"]["value"]))))
    raise ValueError("La période doit être un nombre constant (ex. 14, 20).")


def _as_num(node: dict[str, Any] | None, fallback: float) -> float:
    if node is None:
        return fallback
    if node["kind"] == "number":
        return float(node["value"])
    if node["kind"] == "unary" and node["op"] == "-" and node["expr"]["kind"] == "number":
        return -float(node["expr"]["value"])
    raise ValueError("Ce paramètre doit être un nombre constant.")


def _shift_series(series: list[Num], offset: int) -> list[Num]:
    n = len(series)
    if offset <= 0:
        return list(series)
    if offset >= n:
        return [None] * n
    return [None] * offset + series[: n - offset]


def _rolling_window(series: list[Num], period: int, reducer: Any) -> list[Num]:
    n = len(series)
    out: list[Num] = [None] * n
    if period < 1 or n < period:
        return out
    for i in range(period - 1, n):
        win: list[float] = []
        ok = True
        for j in range(i - period + 1, i + 1):
            v = series[j]
            if v is None or not math.isfinite(v):
                ok = False
                break
            win.append(float(v))
        if ok:
            out[i] = reducer(win)
    return out


def _obv(closes: list[float], volumes: list[float]) -> list[Num]:
    n = len(closes)
    if n == 0:
        return []
    out: list[Num] = [0.0] * n
    acc = 0.0
    for i in range(1, n):
        if closes[i] > closes[i - 1]:
            acc += volumes[i]
        elif closes[i] < closes[i - 1]:
            acc -= volumes[i]
        out[i] = acc
    return out


def _williams_r(highs: list[float], lows: list[float], closes: list[float], period: int) -> list[Num]:
    n = len(closes)
    out: list[Num] = [None] * n
    if period < 1 or n < period:
        return out
    for i in range(period - 1, n):
        hh = max(highs[i - period + 1 : i + 1])
        ll = min(lows[i - period + 1 : i + 1])
        denom = hh - ll
        out[i] = -50.0 if denom <= 0 else ((hh - closes[i]) / denom) * -100.0
    return out


def extract_formula_identifiers(formula: str) -> set[str]:
    """Retourne l'ensemble des identifiants variables (hors appels de fonctions) référencés par une formule."""
    try:
        tokens = _tokenize(formula)
    except ValueError:
        return set()
    names: set[str] = set()
    for idx, tok in enumerate(tokens):
        if tok.kind != "ident":
            continue
        # Ignorer les noms de fonctions suivis de '('
        if idx + 1 < len(tokens) and tokens[idx + 1].kind == "lparen":
            continue
        names.add(tok.value)
    return names


def evaluate_custom_formula_on_bars(
    formula: str,
    opens: list[float],
    highs: list[float],
    lows: list[float],
    closes: list[float],
    volumes: list[float],
    extra_series: dict[str, list[Num]] | None = None,
) -> list[Num]:
    """Évalue une formule d'indicateur personnalisé sur des vecteurs OHLCV (et séries fondamentales PIT optionnelles)."""
    n = len(closes)
    if n == 0:
        return []
    ast = _Parser(_tokenize(formula)).parse()

    sources: dict[str, list[Num]] = {
        "open": [float(x) for x in opens],
        "high": [float(x) for x in highs],
        "low": [float(x) for x in lows],
        "close": [float(x) for x in closes],
        "volume": [float(x) for x in volumes],
        "hl2": [(highs[i] + lows[i]) / 2.0 for i in range(n)],
        "hlc3": [(highs[i] + lows[i] + closes[i]) / 3.0 for i in range(n)],
        "typical": [(highs[i] + lows[i] + closes[i]) / 3.0 for i in range(n)],
        "ohlc4": [(opens[i] + highs[i] + lows[i] + closes[i]) / 4.0 for i in range(n)],
        "pi": [math.pi] * n,
        "true": [1.0] * n,
        "false": [0.0] * n,
    }
    if extra_series:
        for k, vec in extra_series.items():
            norm_k = k.strip().lower()
            if norm_k and norm_k not in sources and len(vec) == n:
                sources[norm_k] = vec

    def _apply_binary_op(op: str, left: list[Num], right: list[Num]) -> list[Num]:
        """Évalue un opérateur binaire élément par élément via une table de dispatch pure (zéro `eval`)."""
        fn = _BINARY_OPS.get(op)
        if fn is None:
            return [None] * n
        out_bin: list[Num] = [None] * n
        for i in range(n):
            a, b = left[i], right[i]
            if a is not None and b is not None:
                out_bin[i] = fn(a, b)
        return out_bin

    def eval_node(node: dict[str, Any]) -> list[Num]:
        """Évalue récursivement un nœud AST typé sur la fenêtre OHLCV + séries fondamentales PIT."""
        kind = node["kind"]
        if kind == "number":
            return [float(node["value"])] * n
        if kind == "ident":
            name = node["name"]
            if name not in sources:
                raise ValueError(
                    f"Série inconnue « {name} ». Utilisez close, open, high, low, volume, hl2, hlc3, ohlc4 ou un champ fondamental PIT."
                )
            return sources[name]
        if kind == "index":
            return _shift_series(eval_node(node["target"]), _as_int(node["offset"], 1, 0, 500))
        if kind == "unary":
            inner = eval_node(node["expr"])
            op = node["op"]
            if op == "+":
                return inner
            if op == "-":
                return [None if v is None else -v for v in inner]
            return [None if v is None else (1.0 if v == 0 else 0.0) for v in inner]
        if kind == "binary":
            return _apply_binary_op(node["op"], eval_node(node["left"]), eval_node(node["right"]))

        args: list[dict[str, Any]] = node["args"]
        fn_name: str = node["name"]

        def src_or_close(idx: int) -> list[Num]:
            return eval_node(args[idx]) if idx < len(args) else sources["close"]

        if fn_name == "sma":
            return _map_valid_tail(src_or_close(0), lambda vals: sma(vals, _as_int(args[1] if len(args) > 1 else None, 20)))
        if fn_name == "ema":
            return _map_valid_tail(src_or_close(0), lambda vals: ema(vals, _as_int(args[1] if len(args) > 1 else None, 20)))
        if fn_name == "wma":
            return _map_valid_tail(src_or_close(0), lambda vals: wma(vals, _as_int(args[1] if len(args) > 1 else None, 20)))
        if fn_name in {"rma", "smma"}:
            return _map_valid_tail(src_or_close(0), lambda vals: rma(vals, _as_int(args[1] if len(args) > 1 else None, 14)))
        if fn_name == "rsi":
            has_two = len(args) >= 2
            src = eval_node(args[0]) if has_two else (eval_node(args[0]) if len(args) == 1 and args[0]["kind"] != "number" else sources["close"])
            per = _as_int(args[1], 14) if has_two else (_as_int(args[0], 14) if len(args) == 1 and args[0]["kind"] == "number" else 14)
            return _map_valid_tail(src, lambda vals: rsi(vals, per))
        if fn_name == "roc":
            has_two = len(args) >= 2
            src = eval_node(args[0]) if has_two else sources["close"]
            per = _as_int(args[1], 12) if has_two else _as_int(args[0] if args else None, 12)
            return _map_valid_tail(src, lambda vals: roc(vals, per))
        if fn_name == "atr":
            return atr(highs, lows, closes, _as_int(args[0] if args else None, 14))
        if fn_name == "cci":
            return cci(highs, lows, closes, _as_int(args[0] if args else None, 20))
        if fn_name in {"willr", "williamsr"}:
            return _williams_r(highs, lows, closes, _as_int(args[0] if args else None, 14))
        if fn_name == "adx":
            return adx(highs, lows, closes, _as_int(args[0] if args else None, 14))["adx"]
        if fn_name in {"plus_di", "pdi"}:
            return adx(highs, lows, closes, _as_int(args[0] if args else None, 14))["plus_di"]
        if fn_name in {"minus_di", "mdi"}:
            return adx(highs, lows, closes, _as_int(args[0] if args else None, 14))["minus_di"]
        if fn_name == "obv":
            return _obv(closes, volumes)
        if fn_name == "mfi":
            per = _as_int(args[0] if args else None, 14)
            return mfi(highs, lows, closes, volumes, per) if any(v > 0 for v in volumes) else [None] * n
        if fn_name in {"divergence", "bull_div", "bear_div", "hidden_bull_div", "hidden_bear_div"}:
            osc_s = src_or_close(0)
            left = _as_int(args[1] if len(args) > 1 else None, 5, 1, 50)
            right = _as_int(args[2] if len(args) > 2 else None, 2, 1, 30)
            hold = _as_int(args[3] if len(args) > 3 else None, 1, 1, 20)
            causal = build_causal_divergence_series(
                highs,
                lows,
                closes,
                osc_s,
                DivergenceConfig(pivot_left=left, pivot_right=right, include_hidden=True),
                hold_bars=hold,
            )
            if fn_name == "divergence":
                return [float(v) if v is not None else None for v in causal]
            target_map = {
                "bull_div": SIGNAL_BULL_REGULAR,
                "bear_div": SIGNAL_BEAR_REGULAR,
                "hidden_bull_div": SIGNAL_BULL_HIDDEN,
                "hidden_bear_div": SIGNAL_BEAR_HIDDEN,
            }
            expected_sig = target_map[fn_name]
            return [None if v is None else (1.0 if v == expected_sig else 0.0) for v in causal]
        if fn_name in {"boll_upper", "bb_upper", "boll_mid", "bb_mid", "boll_lower", "bb_lower", "boll_width", "bb_width"}:
            src = src_or_close(0)
            per = _as_int(args[1] if len(args) > 1 else None, 20)
            mult = _as_num(args[2] if len(args) > 2 else None, 2.0)

            def _calc_bb(vals: list[float]) -> list[Num]:
                bb = bollinger(vals, per, mult)
                if fn_name in {"boll_upper", "bb_upper"}:
                    return bb["upper"]
                if fn_name in {"boll_mid", "bb_mid"}:
                    return bb["mid"]
                if fn_name in {"boll_lower", "bb_lower"}:
                    return bb["lower"]
                out_w: list[Num] = []
                for i in range(len(vals)):
                    u_v, lo_v, m_v = bb["upper"][i], bb["lower"][i], bb["mid"][i]
                    out_w.append(((u_v - lo_v) / m_v) * 100.0 if (m_v and u_v is not None and lo_v is not None) else None)
                return out_w

            return _map_valid_tail(src, _calc_bb)
        if fn_name in {"macd", "macd_line", "macd_signal", "macd_hist"}:
            src = src_or_close(0)
            fast = _as_int(args[1] if len(args) > 1 else None, 12)
            slow = _as_int(args[2] if len(args) > 2 else None, 26)
            sig = _as_int(args[3] if len(args) > 3 else None, 9)
            key = "signal" if fn_name == "macd_signal" else ("hist" if fn_name == "macd_hist" else "line")
            return _map_valid_tail(src, lambda vals: macd(vals, fast, slow, sig)[key])
        if fn_name in {"stoch_k", "stoch_d"}:
            res = stochastic(
                highs,
                lows,
                closes,
                _as_int(args[0] if args else None, 14),
                _as_int(args[1] if len(args) > 1 else None, 3),
            )
            return res["k"] if fn_name == "stoch_k" else res["d"]
        if fn_name == "isopressure":
            per = _as_int(args[0] if args else None, 20)
            iso = iso_pressure(highs, lows, closes, volumes)
            bucket = {5: "p5", 20: "p20", 50: "p50", 100: "p100", 200: "p200"}.get(per, "raw")
            return iso[bucket]
        if fn_name == "stdev":
            return _rolling_window(
                src_or_close(0),
                _as_int(args[1] if len(args) > 1 else None, 20),
                lambda win: math.sqrt(sum((x - (sum(win) / len(win))) ** 2 for x in win) / len(win)),
            )
        if fn_name == "highest":
            return _rolling_window(src_or_close(0), _as_int(args[1] if len(args) > 1 else None, 20), max)
        if fn_name == "lowest":
            return _rolling_window(src_or_close(0), _as_int(args[1] if len(args) > 1 else None, 20), min)
        if fn_name == "shift":
            return _shift_series(src_or_close(0), _as_int(args[1] if len(args) > 1 else None, 1, 0, 500))
        if fn_name == "change":
            src = src_or_close(0)
            prev = _shift_series(src, _as_int(args[1] if len(args) > 1 else None, 1, 1, 500))
            return [
                None if (s_v is None or p_v is None) else (s_v - p_v)
                for s_v, p_v in zip(src, prev)
            ]
        if fn_name == "pct_change":
            src = src_or_close(0)
            prev = _shift_series(src, _as_int(args[1] if len(args) > 1 else None, 1, 1, 500))
            return [
                None if (s_v is None or p_v is None or p_v == 0) else ((s_v - p_v) / p_v) * 100.0
                for s_v, p_v in zip(src, prev)
            ]
        if fn_name in {"crossover", "crossunder"}:
            if len(args) < 2:
                raise ValueError(f"{fn_name}(a, b) attend 2 arguments.")
            sa, sb = eval_node(args[0]), eval_node(args[1])
            out_c: list[Num] = [0.0] * n
            for i in range(1, n):
                a0, b0, a1, b1 = sa[i - 1], sb[i - 1], sa[i], sb[i]
                if a0 is None or b0 is None or a1 is None or b1 is None:
                    out_c[i] = None
                elif fn_name == "crossover":
                    out_c[i] = 1.0 if (a0 <= b0 and a1 > b1) else 0.0
                else:
                    out_c[i] = 1.0 if (a0 >= b0 and a1 < b1) else 0.0
            return out_c
        if fn_name == "abs":
            return [None if v is None else abs(v) for v in src_or_close(0)]
        if fn_name == "sqrt":
            return [None if (v is None or v < 0) else math.sqrt(v) for v in src_or_close(0)]
        if fn_name == "log":
            return [None if (v is None or v <= 0) else math.log(v) for v in src_or_close(0)]
        if fn_name in {"max", "min"}:
            sa = eval_node(args[0]) if args else [0.0] * n
            sb = eval_node(args[1]) if len(args) > 1 else [0.0] * n
            comb = max if fn_name == "max" else min
            return [None if (a_v is None or b_v is None) else comb(a_v, b_v) for a_v, b_v in zip(sa, sb)]
        if fn_name == "nz":
            fb = _as_num(args[1] if len(args) > 1 else None, 0.0)
            return [fb if (v is None or not math.isfinite(v)) else v for v in src_or_close(0)]
        if fn_name == "iff":
            if len(args) < 3:
                raise ValueError("iff(condition, si_vrai, si_faux) attend 3 arguments.")
            cond, tv, fv = eval_node(args[0]), eval_node(args[1]), eval_node(args[2])
            return [None if cond[i] is None else (tv[i] if cond[i] != 0 else fv[i]) for i in range(n)]
        raise ValueError(f"Fonction inconnue « {fn_name}() ».")

    return eval_node(ast)
