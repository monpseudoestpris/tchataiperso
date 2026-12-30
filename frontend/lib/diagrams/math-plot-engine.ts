/**
 * Moteur pur TypeScript de tracé mathématique & géométrique 2D (`clair-plot`).
 * - Parseur lexical + AST récursif descendant borné : ZÉRO `eval`, ZÉRO `new Function`.
 * - Gère les discontinuités (1/x, tan(x), ln(x)), tangentes, asymptotes, aires d'intégrales,
 *   courbes paramétriques, vecteurs, points et graduations en multiples de π.
 */

const MAX_EXPR_LEN = 400;
const MAX_AST_DEPTH = 32;
const MAX_AST_NODES = 200;
const DEFAULT_SAMPLES = 320;
const MAX_CURVES = 8;
const MAX_PARAMETRIC = 4;
const MAX_ASYMPTOTES = 8;
const MAX_SHADED_AREAS = 4;
const MAX_POINTS = 24;
const MAX_VECTORS = 16;

type TokenKind = "num" | "ident" | "op" | "lparen" | "rparen" | "pipe" | "comma";

interface Token {
  kind: TokenKind;
  value: string;
}

type AstNode =
  | { kind: "num"; value: number }
  | { kind: "var"; name: "x" | "t" }
  | { kind: "unary"; op: "-" | "+"; arg: AstNode }
  | { kind: "binary"; op: "+" | "-" | "*" | "/" | "^"; left: AstNode; right: AstNode }
  | { kind: "call"; fn: string; args: AstNode[] };

const CONSTANTS: Readonly<Record<string, number>> = {
  pi: Math.PI,
  π: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
  phi: (1 + Math.sqrt(5)) / 2,
};

const FUNCTIONS_1: Readonly<Record<string, (x: number) => number>> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  exp: Math.exp,
  ln: (x) => (x > 0 ? Math.log(x) : Number.NaN),
  log10: (x) => (x > 0 ? Math.log10(x) : Number.NaN),
  log2: (x) => (x > 0 ? Math.log2(x) : Number.NaN),
  sqrt: (x) => (x >= 0 ? Math.sqrt(x) : Number.NaN),
  cbrt: Math.cbrt,
  abs: Math.abs,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sign: Math.sign,
  sinc: (x) => (Math.abs(x) < 1e-12 ? 1 : Math.sin(x) / x),
  step: (x) => (x >= 0 ? 1 : 0),
};

function tokenizeMath(raw: string): Token[] {
  const input = raw
    .trim()
    .replace(/−/g, "-")
    .replace(/×/g, "*")
    .replace(/·/g, "*")
    .replace(/÷/g, "/")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3");

  if (!input) {
    throw new Error("Expression mathématique vide.");
  }
  if (input.length > MAX_EXPR_LEN) {
    throw new Error(`Expression trop longue (>${MAX_EXPR_LEN} caractères).`);
  }

  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      let hasDot = false;
      while (j < input.length && (/[0-9]/.test(input[j]!) || (!hasDot && input[j] === "."))) {
        if (input[j] === ".") hasDot = true;
        j += 1;
      }
      if (j < input.length && (input[j] === "e" || input[j] === "E")) {
        const expNext = input[j + 1];
        const expStart = expNext === "+" || expNext === "-" ? j + 2 : j + 1;
        if (expStart < input.length && /[0-9]/.test(input[expStart]!)) {
          j = expStart;
          while (j < input.length && /[0-9]/.test(input[j]!)) j += 1;
        }
      }
      const slice = input.slice(i, j);
      const val = Number(slice);
      if (!Number.isFinite(val)) {
        throw new Error(`Nombre invalide: "${slice}"`);
      }
      tokens.push({ kind: "num", value: slice });
      i = j;
      continue;
    }
    if (/[a-zA-Zπ]/.test(ch)) {
      let j = i + 1;
      while (j < input.length && /[a-zA-Z0-9_π]/.test(input[j]!)) {
        j += 1;
      }
      tokens.push({ kind: "ident", value: input.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if ("+-*/^".includes(ch)) {
      tokens.push({ kind: "op", value: ch });
      i += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen", value: "(" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen", value: ")" });
      i += 1;
      continue;
    }
    if (ch === "|") {
      tokens.push({ kind: "pipe", value: "|" });
      i += 1;
      continue;
    }
    if (ch === ",") {
      tokens.push({ kind: "comma", value: "," });
      i += 1;
      continue;
    }
    throw new Error(`Caractère non pris en charge dans l'expression: "${ch}"`);
  }
  return tokens;
}

class MathParser {
  private readonly tokens: Token[];
  private pos = 0;
  private nodes = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    const tok = this.tokens[this.pos];
    if (!tok) {
      throw new Error("Fin d'expression inattendue.");
    }
    this.pos += 1;
    return tok;
  }

  private addNode<T extends AstNode>(node: T): T {
    this.nodes += 1;
    if (this.nodes > MAX_AST_NODES) {
      throw new Error("Expression trop complexe.");
    }
    return node;
  }

  parse(): AstNode {
    const root = this.parseAddSub(0);
    if (this.pos < this.tokens.length) {
      throw new Error(`Jeton inattendu "${this.tokens[this.pos]?.value ?? ""}".`);
    }
    return root;
  }

  private checkDepth(depth: number): void {
    if (depth > MAX_AST_DEPTH) {
      throw new Error("Profondeur maximale d'expression dépassée.");
    }
  }

  private parseAddSub(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseMulDiv(depth + 1);
    while (true) {
      const tok = this.peek();
      if (tok && tok.kind === "op" && (tok.value === "+" || tok.value === "-")) {
        this.consume();
        const right = this.parseMulDiv(depth + 1);
        left = this.addNode({ kind: "binary", op: tok.value, left, right });
      } else {
        break;
      }
    }
    return left;
  }

  private isImplicitMulStart(tok: Token | undefined): boolean {
    if (!tok) return false;
    return tok.kind === "num" || tok.kind === "ident" || tok.kind === "lparen";
  }

  private parseMulDiv(depth: number): AstNode {
    this.checkDepth(depth);
    let left = this.parseUnary(depth + 1);
    while (true) {
      const tok = this.peek();
      if (tok && tok.kind === "op" && (tok.value === "*" || tok.value === "/")) {
        this.consume();
        const right = this.parseUnary(depth + 1);
        left = this.addNode({ kind: "binary", op: tok.value, left, right });
      } else if (this.isImplicitMulStart(tok)) {
        const right = this.parseUnary(depth + 1);
        left = this.addNode({ kind: "binary", op: "*", left, right });
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(depth: number): AstNode {
    this.checkDepth(depth);
    const tok = this.peek();
    if (tok && tok.kind === "op" && (tok.value === "-" || tok.value === "+")) {
      this.consume();
      const arg = this.parseUnary(depth + 1);
      return this.addNode({ kind: "unary", op: tok.value, arg });
    }
    return this.parsePow(depth + 1);
  }

  private parsePow(depth: number): AstNode {
    this.checkDepth(depth);
    const base = this.parsePrimary(depth + 1);
    const tok = this.peek();
    if (tok && tok.kind === "op" && tok.value === "^") {
      this.consume();
      const exp = this.parseUnary(depth + 1);
      return this.addNode({ kind: "binary", op: "^", left: base, right: exp });
    }
    return base;
  }

  private parsePrimary(depth: number): AstNode {
    this.checkDepth(depth);
    const tok = this.consume();
    if (tok.kind === "num") {
      return this.addNode({ kind: "num", value: Number(tok.value) });
    }
    if (tok.kind === "lparen") {
      const inner = this.parseAddSub(depth + 1);
      const close = this.peek();
      if (!close || close.kind !== "rparen") {
        throw new Error("Parenthèse fermante ')' manquante.");
      }
      this.consume();
      return inner;
    }
    if (tok.kind === "pipe") {
      const inner = this.parseAddSub(depth + 1);
      const close = this.peek();
      if (!close || close.kind !== "pipe") {
        throw new Error("Barre de valeur absolue '|' manquante.");
      }
      this.consume();
      return this.addNode({ kind: "call", fn: "abs", args: [inner] });
    }
    if (tok.kind === "ident") {
      const name = tok.value;
      if (name === "x" || name === "t") {
        return this.addNode({ kind: "var", name });
      }
      if (this.peek()?.kind === "lparen") {
        this.consume();
        const args: AstNode[] = [];
        if (this.peek()?.kind !== "rparen") {
          args.push(this.parseAddSub(depth + 1));
          while (this.peek()?.kind === "comma") {
            this.consume();
            args.push(this.parseAddSub(depth + 1));
          }
        }
        const close = this.peek();
        if (!close || close.kind !== "rparen") {
          throw new Error(`Parenthèse fermante manquante après ${name}(...).`);
        }
        this.consume();
        this.validateFunctionCall(name, args.length);
        return this.addNode({ kind: "call", fn: name, args });
      }
      const constant = CONSTANTS[name];
      if (constant !== undefined) {
        return this.addNode({ kind: "num", value: constant });
      }
      throw new Error(`Symbole inconnu "${name}".`);
    }
    throw new Error(`Jeton inattendu "${tok.value}".`);
  }

  private validateFunctionCall(fn: string, argc: number): void {
    if (fn === "min" || fn === "max") {
      if (argc < 2 || argc > 6) {
        throw new Error(`La fonction ${fn}() attend entre 2 et 6 arguments.`);
      }
      return;
    }
    if (fn === "log") {
      if (argc < 1 || argc > 2) {
        throw new Error("La fonction log() attend 1 ou 2 arguments.");
      }
      return;
    }
    if (!(fn in FUNCTIONS_1)) {
      throw new Error(`Fonction mathématique inconnue "${fn}".`);
    }
    if (argc !== 1) {
      throw new Error(`La fonction ${fn}() attend exactement 1 argument.`);
    }
  }
}

export type CompiledMathFn = (variableValue: number) => number;

function evalAst(node: AstNode, variableValue: number): number {
  switch (node.kind) {
    case "num":
      return node.value;
    case "var":
      return variableValue;
    case "unary": {
      const val = evalAst(node.arg, variableValue);
      return node.op === "-" ? -val : val;
    }
    case "binary": {
      const l = evalAst(node.left, variableValue);
      const r = evalAst(node.right, variableValue);
      switch (node.op) {
        case "+":
          return l + r;
        case "-":
          return l - r;
        case "*":
          return l * r;
        case "/":
          return Math.abs(r) < 1e-12 ? Number.NaN : l / r;
        case "^": {
          // Supporte les exposants rationnels simples sur négatif ex. cbrt si entier
          if (l < 0 && !Number.isInteger(r)) return Number.NaN;
          const out = Math.pow(l, r);
          return Number.isFinite(out) ? out : Number.NaN;
        }
      }
    }
    case "call": {
      const args = node.args.map((a) => evalAst(a, variableValue));
      if (args.some((v) => !Number.isFinite(v))) return Number.NaN;
      if (node.fn === "min") return Math.min(...args);
      if (node.fn === "max") return Math.max(...args);
      if (node.fn === "log") {
        const x = args[0]!;
        if (x <= 0) return Number.NaN;
        if (args.length === 1) return Math.log(x);
        const base = args[1]!;
        if (base <= 0 || Math.abs(base - 1) < 1e-12) return Number.NaN;
        return Math.log(x) / Math.log(base);
      }
      const impl = FUNCTIONS_1[node.fn];
      if (!impl) return Number.NaN;
      const out = impl(args[0]!);
      return Number.isFinite(out) ? out : Number.NaN;
    }
  }
}

export function compileMathExpression(rawExpr: string): CompiledMathFn {
  const cleaned = rawExpr.replace(/^(?:y|f\(x\)|g\(x\)|h\(x\)|x\(t\)|y\(t\))\s*=\s*/i, "").trim();
  const tokens = tokenizeMath(cleaned);
  const ast = new MathParser(tokens).parse();
  return (value: number) => {
    if (!Number.isFinite(value)) return Number.NaN;
    return evalAst(ast, value);
  };
}

/**
 * Interpolation cubique monotone (Fritsch-Carlson) garantissant un passage EXACT
 * par chaque point (x_i, y_i) sans oscillation parasite entre extrema.
 */
export function compileMonotoneSpline(rawPoints: ReadonlyArray<readonly [number, number]>): (x: number) => number {
  const sorted = [...rawPoints]
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
    .sort((a, b) => a[0] - b[0]);

  // Déduplique les abscisses identiques (garde la dernière)
  const pts: Array<[number, number]> = [];
  for (const [x, y] of sorted) {
    if (pts.length > 0 && Math.abs(pts[pts.length - 1]![0] - x) < 1e-9) {
      pts[pts.length - 1] = [x, y];
    } else {
      pts.push([x, y]);
    }
  }
  const n = pts.length;
  if (n < 2) {
    return () => Number.NaN;
  }

  const h: number[] = [];
  const d: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const dx = pts[i + 1]![0] - pts[i]![0];
    h.push(dx);
    d.push((pts[i + 1]![1] - pts[i]![1]) / dx);
  }

  const m: number[] = new Array<number>(n).fill(0);
  m[0] = d[0]!;
  m[n - 1] = d[n - 2]!;
  for (let i = 1; i < n - 1; i += 1) {
    const dPrev = d[i - 1]!;
    const dNext = d[i]!;
    if (dPrev * dNext <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * h[i]! + h[i - 1]!;
      const w2 = h[i]! + 2 * h[i - 1]!;
      m[i] = (w1 + w2) / (w1 / dPrev + w2 / dNext);
    }
  }

  // Condition de monotonie de Fritsch-Carlson
  for (let i = 0; i < n - 1; i += 1) {
    const di = d[i]!;
    if (Math.abs(di) < 1e-12) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const alpha = m[i]! / di;
      const beta = m[i + 1]! / di;
      const r2 = alpha * alpha + beta * beta;
      if (r2 > 9) {
        const tau = 3 / Math.sqrt(r2);
        m[i] = tau * alpha * di;
        m[i + 1] = tau * beta * di;
      }
    }
  }

  const xMin = pts[0]![0];
  const xMax = pts[n - 1]![0];
  return (x: number) => {
    if (!Number.isFinite(x) || x < xMin - 1e-9 || x > xMax + 1e-9) {
      return Number.NaN;
    }
    if (x <= xMin) return pts[0]![1];
    if (x >= xMax) return pts[n - 1]![1];

    let lo = 0;
    let hi = n - 2;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (x < pts[mid]![0]) {
        hi = mid - 1;
      } else if (x > pts[mid + 1]![0]) {
        lo = mid + 1;
      } else {
        lo = mid;
        break;
      }
    }
    const i = Math.max(0, Math.min(n - 2, lo));
    const hiLen = h[i]!;
    const t = (x - pts[i]![0]) / hiLen;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    return h00 * pts[i]![1] + h10 * hiLen * m[i]! + h01 * pts[i + 1]![1] + h11 * hiLen * m[i + 1]!;
  };
}

export interface PlotFunctionSpec {
  expr: string;
  splinePoints?: Array<[number, number]>;
  label?: string;
  color?: string;
  dashed?: boolean;
  domain?: [number, number];
}

export interface PlotParametricSpec {
  xExpr: string;
  yExpr: string;
  tDomain: [number, number];
  label?: string;
  color?: string;
}

export interface PlotAsymptoteSpec {
  x?: number;
  y?: number;
  slope?: number;
  intercept?: number;
  label?: string;
}

export interface PlotShadedAreaSpec {
  expr: string;
  expr2?: string;
  from: number;
  to: number;
  label?: string;
}

export interface PlotPointSpec {
  x: number;
  y: number;
  label?: string;
}

export interface PlotVectorSpec {
  from: [number, number];
  to: [number, number];
  label?: string;
}

export interface PlotSpec {
  title?: string;
  xLabel?: string;
  yLabel?: string;
  xDomain: [number, number];
  yDomain?: [number, number];
  piTicks: boolean;
  functions: PlotFunctionSpec[];
  parametric: PlotParametricSpec[];
  asymptotes: PlotAsymptoteSpec[];
  shadedAreas: PlotShadedAreaSpec[];
  points: PlotPointSpec[];
  vectors: PlotVectorSpec[];
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asFiniteNum(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const cleaned = v.trim().toLowerCase();
    if (cleaned === "pi" || cleaned === "π") return Math.PI;
    if (cleaned === "-pi" || cleaned === "-π") return -Math.PI;
    if (cleaned === "2pi" || cleaned === "2*pi") return Math.PI * 2;
    if (cleaned === "-2pi" || cleaned === "-2*pi") return -Math.PI * 2;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function parsePair(v: unknown): [number, number] | undefined {
  if (!Array.isArray(v) || v.length < 2) return undefined;
  const a = asFiniteNum(v[0]);
  const b = asFiniteNum(v[1]);
  if (a === undefined || b === undefined) return undefined;
  return [a, b];
}

function strOpt(v: unknown, maxLen = 120): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, maxLen) : undefined;
}

function parseAxisDomain(axis: unknown): [number, number] | undefined {
  if (!isObj(axis)) return undefined;
  const min = asFiniteNum(axis.min ?? axis.from ?? axis.start);
  const max = asFiniteNum(axis.max ?? axis.to ?? axis.end);
  if (min === undefined || max === undefined || !(min < max)) return undefined;
  return [min, max];
}

function extractAxisLabel(parsed: Record<string, unknown>, axis: "x" | "y"): string | undefined {
  const direct =
    axis === "x"
      ? (parsed.xLabel ?? parsed.x_label ?? parsed.xlabel ?? parsed.xAxisLabel ?? parsed.x_axis_label)
      : (parsed.yLabel ?? parsed.y_label ?? parsed.ylabel ?? parsed.yAxisLabel ?? parsed.y_axis_label);
  const directStr = strOpt(direct, 64);
  if (directStr) return directStr;

  const axisObj = axis === "x" ? (parsed.xAxis ?? parsed.x_axis) : (parsed.yAxis ?? parsed.y_axis);
  if (typeof axisObj === "string") {
    const s = strOpt(axisObj, 64);
    if (s) return s;
  } else if (isObj(axisObj)) {
    const s = strOpt(axisObj.label ?? axisObj.title ?? axisObj.name, 64);
    if (s) return s;
  }

  if (isObj(parsed.axes)) {
    const sub = parsed.axes[axis];
    if (typeof sub === "string") return strOpt(sub, 64);
    if (isObj(sub)) return strOpt(sub.label ?? sub.title ?? sub.name, 64);
  }
  return undefined;
}

export function parsePlotSpec(rawSource: string): PlotSpec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawSource);
  } catch {
    throw new Error("Bloc clair-plot invalide (JSON attendu).");
  }
  if (!isObj(parsed)) {
    throw new Error("Le bloc clair-plot doit être un objet JSON.");
  }

  const explicitXDomain =
    parsePair(
      parsed.xDomain ?? parsed.domain ?? parsed.xlim ?? parsed.xRange ?? parsed.x_domain ?? parsed.x_range,
    ) ?? parseAxisDomain(parsed.xAxis ?? parsed.x_axis);

  const rawRange =
    parsePair(
      parsed.yDomain ?? parsed.range ?? parsed.ylim ?? parsed.yRange ?? parsed.y_domain ?? parsed.y_range,
    ) ?? parseAxisDomain(parsed.yAxis ?? parsed.y_axis);
  const yDomain = rawRange && rawRange[0] < rawRange[1] ? rawRange : undefined;

  const rawFuncs = Array.isArray(parsed.functions)
    ? parsed.functions
    : Array.isArray(parsed.curves)
      ? parsed.curves
      : typeof parsed.expr === "string" || typeof parsed.fn === "string"
        ? [parsed]
        : [];

  const functions: PlotFunctionSpec[] = [];
  for (const item of rawFuncs.slice(0, MAX_CURVES)) {
    if (typeof item === "string" && item.trim()) {
      compileMathExpression(item);
      functions.push({ expr: item.trim(), label: item.trim() });
      continue;
    }
    if (!isObj(item)) continue;
    const rawSpline = Array.isArray(item.points)
      ? item.points
      : Array.isArray(item.spline)
        ? item.spline
        : null;
    if (rawSpline && rawSpline.length >= 2) {
      const parsedPts: Array<[number, number]> = [];
      for (const p of rawSpline.slice(0, 64)) {
        if (Array.isArray(p) && p.length >= 2) {
          const px = asFiniteNum(p[0]);
          const py = asFiniteNum(p[1]);
          if (px !== undefined && py !== undefined) parsedPts.push([px, py]);
        } else if (isObj(p)) {
          const px = asFiniteNum(p.x);
          const py = asFiniteNum(p.y);
          if (px !== undefined && py !== undefined) parsedPts.push([px, py]);
        }
      }
      if (parsedPts.length >= 2) {
        parsedPts.sort((a, b) => a[0] - b[0]);
        const fnDomain = parsePair(item.domain ?? item.xDomain) ?? [
          parsedPts[0]![0],
          parsedPts[parsedPts.length - 1]![0],
        ];
        functions.push({
          expr: "",
          splinePoints: parsedPts,
          label: strOpt(item.label) ?? "Cf",
          color: strOpt(item.color, 32),
          dashed: Boolean(item.dashed) || item.style === "dashed" || item.style === "dotted",
          domain: fnDomain[0] < fnDomain[1] ? fnDomain : undefined,
        });
        continue;
      }
    }
    const expr = strOpt(item.expr ?? item.fn ?? item.formula, MAX_EXPR_LEN);
    if (!expr) continue;
    compileMathExpression(expr);
    const fnDomain = parsePair(item.domain ?? item.xDomain);
    functions.push({
      expr,
      label: strOpt(item.label) ?? `f(x) = ${expr}`,
      color: strOpt(item.color, 32),
      dashed: Boolean(item.dashed) || item.style === "dashed" || item.style === "dotted",
      domain: fnDomain && fnDomain[0] < fnDomain[1] ? fnDomain : undefined,
    });
  }

  const rawParam = Array.isArray(parsed.parametric) ? parsed.parametric : [];
  const parametric: PlotParametricSpec[] = [];
  for (const item of rawParam.slice(0, MAX_PARAMETRIC)) {
    if (!isObj(item)) continue;
    const xExpr = strOpt(item.xExpr ?? item.xFn ?? item.x, MAX_EXPR_LEN);
    const yExpr = strOpt(item.yExpr ?? item.yFn ?? item.y, MAX_EXPR_LEN);
    if (!xExpr || !yExpr) continue;
    compileMathExpression(xExpr);
    compileMathExpression(yExpr);
    const tDomain = parsePair(item.tDomain ?? item.domain) ?? [0, Math.PI * 2];
    if (!(tDomain[0] < tDomain[1])) continue;
    parametric.push({
      xExpr,
      yExpr,
      tDomain,
      label: strOpt(item.label),
      color: strOpt(item.color, 32),
    });
  }

  const rawAsymptotes = Array.isArray(parsed.asymptotes) ? parsed.asymptotes : [];
  const asymptotes: PlotAsymptoteSpec[] = [];
  for (const item of rawAsymptotes.slice(0, MAX_ASYMPTOTES)) {
    if (!isObj(item)) continue;
    const x = asFiniteNum(item.x);
    const y = asFiniteNum(item.y);
    const slope = asFiniteNum(item.slope);
    const intercept = asFiniteNum(item.intercept);
    if (x === undefined && y === undefined && slope === undefined) continue;
    asymptotes.push({ x, y, slope, intercept, label: strOpt(item.label) });
  }

  const rawShadedList = Array.isArray(parsed.shadedAreas)
    ? parsed.shadedAreas
    : isObj(parsed.shadedArea)
      ? [parsed.shadedArea]
      : [];
  const shadedAreas: PlotShadedAreaSpec[] = [];
  for (const item of rawShadedList.slice(0, MAX_SHADED_AREAS)) {
    if (!isObj(item)) continue;
    const expr = strOpt(item.expr ?? item.fn, MAX_EXPR_LEN);
    const from = asFiniteNum(item.from ?? item.a);
    const to = asFiniteNum(item.to ?? item.b);
    if (!expr || from === undefined || to === undefined || !(from < to)) continue;
    compileMathExpression(expr);
    const expr2 = strOpt(item.expr2 ?? item.fn2, MAX_EXPR_LEN);
    if (expr2) compileMathExpression(expr2);
    shadedAreas.push({ expr, expr2, from, to, label: strOpt(item.label) });
  }

  const rawPoints = Array.isArray(parsed.points) ? parsed.points : [];
  const points: PlotPointSpec[] = [];
  for (const item of rawPoints.slice(0, MAX_POINTS)) {
    if (!isObj(item)) continue;
    const x = asFiniteNum(item.x);
    const y = asFiniteNum(item.y);
    if (x === undefined || y === undefined) continue;
    points.push({ x, y, label: strOpt(item.label, 64) });
  }

  const rawVectors = Array.isArray(parsed.vectors) ? parsed.vectors : [];
  const vectors: PlotVectorSpec[] = [];
  for (const item of rawVectors.slice(0, MAX_VECTORS)) {
    if (!isObj(item)) continue;
    const from = parsePair(item.from);
    const to = parsePair(item.to);
    if (!from || !to) continue;
    vectors.push({ from, to, label: strOpt(item.label, 64) });
  }

  if (!functions.length && !parametric.length && !points.length && !vectors.length) {
    throw new Error("Aucune fonction, courbe paramétrique, point ou vecteur à tracer.");
  }

  // Inférence automatique du domaine X si non fourni explicitement : évite le défaut [-6, 6]
  // qui laissait une moitié négative vide et tronquait les courbes expérimentales (ex. t ∈ [0, 10]).
  let rawDomain: [number, number];
  if (explicitXDomain) {
    rawDomain = explicitXDomain;
  } else {
    const inferredXs: number[] = [];
    for (const f of functions) {
      if (f.splinePoints) {
        for (const [px] of f.splinePoints) inferredXs.push(px);
      }
      if (f.domain) {
        inferredXs.push(f.domain[0], f.domain[1]);
      }
    }
    for (const pt of points) inferredXs.push(pt.x);
    for (const vec of vectors) inferredXs.push(vec.from[0], vec.to[0]);
    for (const asym of asymptotes) {
      if (asym.x !== undefined) inferredXs.push(asym.x);
    }
    for (const area of shadedAreas) {
      inferredXs.push(area.from, area.to);
    }
    if (inferredXs.length >= 2) {
      const lo = Math.min(...inferredXs);
      const hi = Math.max(...inferredXs);
      if (hi > lo) {
        const hasSpline = functions.some((f) => f.splinePoints && f.splinePoints.length >= 2);
        if (hasSpline) {
          // Pour les courbes définies par points, couvre exactement [lo, hi] sans inventer de zone négative
          rawDomain = [lo, hi];
        } else {
          const pad = (hi - lo) * 0.1;
          rawDomain = [lo >= 0 && lo - pad < 0 ? 0 : lo - pad, hi + pad];
        }
      } else {
        rawDomain = [lo - 3, hi + 3];
      }
    } else if (inferredXs.length === 1) {
      rawDomain = [inferredXs[0]! - 3, inferredXs[0]! + 3];
    } else {
      rawDomain = [-6, 6];
    }
  }

  const xMin = Math.max(-1e4, Math.min(1e4, rawDomain[0]));
  const xMax = Math.max(-1e4, Math.min(1e4, rawDomain[1]));
  if (!(xMin < xMax)) {
    throw new Error("Domaine x invalide (borne gauche >= borne droite).");
  }

  const hasTrig = functions.some((f) => /\b(?:sin|cos|tan)\b/i.test(f.expr));
  const autoPi = parsed.piTicks === true || (parsed.piTicks !== false && hasTrig && xMax - xMin >= 3);

  return {
    title: strOpt(parsed.title, 160),
    xLabel: extractAxisLabel(parsed, "x"),
    yLabel: extractAxisLabel(parsed, "y"),
    xDomain: [xMin, xMax],
    yDomain,
    piTicks: autoPi,
    functions,
    parametric,
    asymptotes,
    shadedAreas,
    points,
    vectors,
  };
}

export interface PlotTick {
  value: number;
  pos: number;
  label: string;
}

export interface RenderedCurve {
  id: string;
  label: string;
  colorIndex: number;
  dashed: boolean;
  paths: string[];
  evaluate: (x: number) => number;
}

export interface RenderedShadedArea {
  id: string;
  label?: string;
  polygonPoints: string;
}

export interface RenderedAsymptote {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label?: string;
}

export interface RenderedPoint {
  id: string;
  cx: number;
  cy: number;
  x: number;
  y: number;
  label?: string;
}

export interface RenderedVector {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label?: string;
}

export interface PlotGeometry {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  xDomain: [number, number];
  yDomain: [number, number];
  xAxisY: number | null;
  yAxisX: number | null;
  xTicks: PlotTick[];
  yTicks: PlotTick[];
  curves: RenderedCurve[];
  parametricPaths: Array<{ id: string; label?: string; colorIndex: number; paths: string[] }>;
  shadedAreas: RenderedShadedArea[];
  asymptotes: RenderedAsymptote[];
  points: RenderedPoint[];
  vectors: RenderedVector[];
  toPxX: (x: number) => number;
  toPxY: (y: number) => number;
  fromPxX: (px: number) => number;
  evaluateAtX: (x: number) => Array<{ id: string; label: string; colorIndex: number; y: number | null }>;
}

function niceStep(span: number, targetTicks: number): number {
  const rough = span / Math.max(2, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  const nice = norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10;
  return nice * mag;
}

function formatTickValue(val: number): string {
  if (Math.abs(val) < 1e-10) return "0";
  const rounded = Number(val.toPrecision(4));
  return String(rounded);
}

function formatPiTick(multipleOfHalfPi: number): string {
  if (multipleOfHalfPi === 0) return "0";
  const sign = multipleOfHalfPi < 0 ? "−" : "";
  const absN = Math.abs(multipleOfHalfPi);
  if (absN % 2 === 0) {
    const k = absN / 2;
    return k === 1 ? `${sign}π` : `${sign}${k}π`;
  }
  return absN === 1 ? `${sign}π/2` : `${sign}${absN}π/2`;
}

function computeAutoYDomain(
  spec: PlotSpec,
  compiled: Array<{ fn: CompiledMathFn; domain?: [number, number] }>,
  compiledParam: Array<{ fx: CompiledMathFn; fy: CompiledMathFn; tDomain: [number, number] }>,
): [number, number] {
  if (spec.yDomain) return spec.yDomain;
  const ys: number[] = [];
  const [xMin, xMax] = spec.xDomain;
  const steps = 160;
  for (const item of compiled) {
    const dMin = item.domain ? Math.max(xMin, item.domain[0]) : xMin;
    const dMax = item.domain ? Math.min(xMax, item.domain[1]) : xMax;
    if (!(dMin < dMax)) continue;
    for (let i = 0; i <= steps; i += 1) {
      const x = dMin + ((dMax - dMin) * i) / steps;
      const y = item.fn(x);
      if (Number.isFinite(y) && Math.abs(y) < 1e5) ys.push(y);
    }
  }
  for (const p of compiledParam) {
    const [t0, t1] = p.tDomain;
    for (let i = 0; i <= steps; i += 1) {
      const t = t0 + ((t1 - t0) * i) / steps;
      const y = p.fy(t);
      if (Number.isFinite(y) && Math.abs(y) < 1e5) ys.push(y);
    }
  }
  for (const pt of spec.points) ys.push(pt.y);
  for (const v of spec.vectors) {
    ys.push(v.from[1], v.to[1]);
  }
  if (!ys.length) return [-5, 5];

  ys.sort((a, b) => a - b);
  const rawLo = ys[0]!;
  const rawHi = ys[ys.length - 1]!;
  // N'écrête les extrêmes que s'il existe un véritable pôle/asymptote (ex. 1/x, tan(x)),
  // jamais sur une courbe continue bornée dont les extrémités doivent rester 100 % visibles.
  const trim = ys.length >= 20 ? Math.floor(ys.length * 0.04) : 0;
  const trimLo = ys[trim]!;
  const trimHi = ys[ys.length - 1 - trim]!;
  const trimSpan = Math.max(trimHi - trimLo, 1e-3);
  let yLo = trimLo - rawLo > trimSpan * 1.5 ? trimLo : rawLo;
  let yHi = rawHi - trimHi > trimSpan * 1.5 ? trimHi : rawHi;

  // Garantit que tous les points et vecteurs explicites restent dans le cadre
  for (const pt of spec.points) {
    if (pt.y < yLo) yLo = pt.y;
    if (pt.y > yHi) yHi = pt.y;
  }
  for (const v of spec.vectors) {
    yLo = Math.min(yLo, v.from[1], v.to[1]);
    yHi = Math.max(yHi, v.from[1], v.to[1]);
  }
  if (Math.abs(yHi - yLo) < 1e-6) {
    yLo -= 2;
    yHi += 2;
  }
  // Inclut l'axe y=0 s'il est proche
  if (yLo > 0 && yLo < (yHi - yLo) * 0.45) yLo = 0;
  if (yHi < 0 && -yHi < (yHi - yLo) * 0.45) yHi = 0;
  const pad = (yHi - yLo) * 0.14;
  return [yLo - pad, yHi + pad];
}

export function buildPlotGeometry(
  spec: PlotSpec,
  width = 640,
  height = 380,
): PlotGeometry {
  const padLeft = spec.yLabel ? 68 : 52;
  const padRight = 22;
  const padTop = 22;
  const padBottom = spec.xLabel ? 52 : 38;
  const innerW = Math.max(120, width - padLeft - padRight);
  const innerH = Math.max(100, height - padTop - padBottom);

  const compiledFuncs = spec.functions.map((f) => ({
    spec: f,
    fn: f.splinePoints && f.splinePoints.length >= 2
      ? compileMonotoneSpline(f.splinePoints)
      : compileMathExpression(f.expr),
    domain: f.domain,
  }));
  const compiledParam = spec.parametric.map((p) => ({
    spec: p,
    fx: compileMathExpression(p.xExpr),
    fy: compileMathExpression(p.yExpr),
    tDomain: p.tDomain,
  }));

  const xDomain = spec.xDomain;
  const yDomain = computeAutoYDomain(spec, compiledFuncs, compiledParam);
  const [xMin, xMax] = xDomain;
  const [yMin, yMax] = yDomain;
  const xSpan = xMax - xMin;
  const ySpan = yMax - yMin;

  const toPxX = (x: number) => padLeft + ((x - xMin) / xSpan) * innerW;
  const toPxY = (y: number) => padTop + (1 - (y - yMin) / ySpan) * innerH;
  const fromPxX = (px: number) => xMin + ((px - padLeft) / innerW) * xSpan;

  const xAxisY = yMin <= 0 && yMax >= 0 ? toPxY(0) : null;
  const yAxisX = xMin <= 0 && xMax >= 0 ? toPxX(0) : null;

  const xTicks: PlotTick[] = [];
  if (spec.piTicks) {
    const unit = Math.PI / 2;
    const mult = xSpan / unit > 12 ? 2 : 1;
    const startK = Math.ceil(xMin / (unit * mult)) * mult;
    const endK = Math.floor(xMax / (unit * mult)) * mult;
    for (let k = startK; k <= endK; k += mult) {
      const val = k * unit;
      xTicks.push({ value: val, pos: toPxX(val), label: formatPiTick(k) });
    }
  } else {
    const stepX = niceStep(xSpan, 7);
    const startX = Math.ceil(xMin / stepX - 1e-9) * stepX;
    for (let val = startX; val <= xMax + stepX * 1e-6; val += stepX) {
      if (val < xMin - 1e-9 || val > xMax + 1e-9) continue;
      xTicks.push({ value: val, pos: toPxX(val), label: formatTickValue(val) });
    }
  }

  const yTicks: PlotTick[] = [];
  const stepY = niceStep(ySpan, 6);
  const startY = Math.ceil(yMin / stepY - 1e-9) * stepY;
  for (let val = startY; val <= yMax + stepY * 1e-6; val += stepY) {
    if (val < yMin - 1e-9 || val > yMax + 1e-9) continue;
    yTicks.push({ value: val, pos: toPxY(val), label: formatTickValue(val) });
  }

  const yClipMin = yMin - ySpan * 2.5;
  const yClipMax = yMax + ySpan * 2.5;

  const curves: RenderedCurve[] = compiledFuncs.map((item, idx) => {
    const dMin = item.domain ? Math.max(xMin, item.domain[0]) : xMin;
    const dMax = item.domain ? Math.min(xMax, item.domain[1]) : xMax;
    const paths: string[] = [];
    if (dMin < dMax) {
      let currentPts: string[] = [];
      let prevY: number | null = null;
      const flush = () => {
        if (currentPts.length >= 2) {
          paths.push(`M ${currentPts.join(" L ")}`);
        }
        currentPts = [];
      };
      for (let i = 0; i <= DEFAULT_SAMPLES; i += 1) {
        const x = dMin + ((dMax - dMin) * i) / DEFAULT_SAMPLES;
        const y = item.fn(x);
        if (!Number.isFinite(y) || y < yClipMin || y > yClipMax) {
          flush();
          prevY = null;
          continue;
        }
        // Détecte une asymptote verticale (saut massif avec inversion de signe ou > 1.8 * ySpan en 1 pas)
        if (prevY !== null && Math.abs(y - prevY) > ySpan * 1.65) {
          flush();
        }
        currentPts.push(`${toPxX(x).toFixed(2)} ${toPxY(y).toFixed(2)}`);
        prevY = y;
      }
      flush();
    }
    return {
      id: `fn-${idx}`,
      label: item.spec.label ?? item.spec.expr,
      colorIndex: idx,
      dashed: Boolean(item.spec.dashed),
      paths,
      evaluate: (x: number) => {
        if (item.domain && (x < item.domain[0] || x > item.domain[1])) return Number.NaN;
        return item.fn(x);
      },
    };
  });

  const parametricPaths = compiledParam.map((p, idx) => {
    const [t0, t1] = p.tDomain;
    const paths: string[] = [];
    let currentPts: string[] = [];
    for (let i = 0; i <= DEFAULT_SAMPLES; i += 1) {
      const t = t0 + ((t1 - t0) * i) / DEFAULT_SAMPLES;
      const x = p.fx(t);
      const y = p.fy(t);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < xMin - xSpan || x > xMax + xSpan || y < yClipMin || y > yClipMax) {
        if (currentPts.length >= 2) paths.push(`M ${currentPts.join(" L ")}`);
        currentPts = [];
        continue;
      }
      currentPts.push(`${toPxX(x).toFixed(2)} ${toPxY(y).toFixed(2)}`);
    }
    if (currentPts.length >= 2) paths.push(`M ${currentPts.join(" L ")}`);
    return {
      id: `param-${idx}`,
      label: p.spec.label ?? `(${p.spec.xExpr}, ${p.spec.yExpr})`,
      colorIndex: (curves.length + idx) % 6,
      paths,
    };
  });

  const shadedAreas: RenderedShadedArea[] = [];
  spec.shadedAreas.forEach((area, idx) => {
    const a = Math.max(xMin, area.from);
    const b = Math.min(xMax, area.to);
    if (!(a < b)) return;
    const fn1 = compileMathExpression(area.expr);
    const fn2 = area.expr2 ? compileMathExpression(area.expr2) : () => 0;
    const topPts: Array<[number, number]> = [];
    const botPts: Array<[number, number]> = [];
    const steps = 96;
    for (let i = 0; i <= steps; i += 1) {
      const x = a + ((b - a) * i) / steps;
      const y1 = fn1(x);
      const y2 = fn2(x);
      if (!Number.isFinite(y1) || !Number.isFinite(y2)) continue;
      const clamped1 = Math.max(yMin, Math.min(yMax, y1));
      const clamped2 = Math.max(yMin, Math.min(yMax, y2));
      topPts.push([toPxX(x), toPxY(clamped1)]);
      botPts.push([toPxX(x), toPxY(clamped2)]);
    }
    if (topPts.length >= 2) {
      const poly = [...topPts, ...botPts.reverse()]
        .map(([px, py]) => `${px.toFixed(2)},${py.toFixed(2)}`)
        .join(" ");
      shadedAreas.push({ id: `area-${idx}`, label: area.label, polygonPoints: poly });
    }
  });

  const asymptotes: RenderedAsymptote[] = [];
  spec.asymptotes.forEach((asym, idx) => {
    if (asym.x !== undefined && asym.x >= xMin && asym.x <= xMax) {
      const px = toPxX(asym.x);
      asymptotes.push({ id: `asym-${idx}`, x1: px, y1: padTop, x2: px, y2: padTop + innerH, label: asym.label });
    } else if (asym.y !== undefined && asym.y >= yMin && asym.y <= yMax) {
      const py = toPxY(asym.y);
      asymptotes.push({ id: `asym-${idx}`, x1: padLeft, y1: py, x2: padLeft + innerW, y2: py, label: asym.label });
    } else if (asym.slope !== undefined) {
      const b = asym.intercept ?? 0;
      const y1 = asym.slope * xMin + b;
      const y2 = asym.slope * xMax + b;
      asymptotes.push({
        id: `asym-${idx}`,
        x1: toPxX(xMin),
        y1: toPxY(y1),
        x2: toPxX(xMax),
        y2: toPxY(y2),
        label: asym.label,
      });
    }
  });

  const points: RenderedPoint[] = spec.points
    .filter((pt) => pt.x >= xMin && pt.x <= xMax && pt.y >= yMin && pt.y <= yMax)
    .map((pt, idx) => ({
      id: `pt-${idx}`,
      cx: toPxX(pt.x),
      cy: toPxY(pt.y),
      x: pt.x,
      y: pt.y,
      label: pt.label,
    }));

  const vectors: RenderedVector[] = spec.vectors.map((vec, idx) => ({
    id: `vec-${idx}`,
    x1: toPxX(vec.from[0]),
    y1: toPxY(vec.from[1]),
    x2: toPxX(vec.to[0]),
    y2: toPxY(vec.to[1]),
    label: vec.label,
  }));

  return {
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    xDomain,
    yDomain,
    xAxisY,
    yAxisX,
    xTicks,
    yTicks,
    curves,
    parametricPaths,
    shadedAreas,
    asymptotes,
    points,
    vectors,
    toPxX,
    toPxY,
    fromPxX,
    evaluateAtX: (x: number) =>
      curves.map((c) => {
        const y = c.evaluate(x);
        return {
          id: c.id,
          label: c.label,
          colorIndex: c.colorIndex,
          y: Number.isFinite(y) ? y : null,
        };
      }),
  };
}
