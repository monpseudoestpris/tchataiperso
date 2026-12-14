import type {
  UncleStockFormulaTerm,
  UncleStockStatementColumn,
  UncleStockStatementRow,
  UncleStockStatementSection,
} from "@/lib/api";

export function formatUncleStockValue(
  v: number | null | undefined,
  unit: UncleStockStatementRow["unit"],
): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (unit === "pct") return `${v.toFixed(2)}%`;
  if (unit === "per_share") return v.toFixed(2);
  if (unit === "ratio") return v.toFixed(2);
  const abs = Math.abs(v);
  if (unit === "int") {
    if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
    if (abs >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
    return Math.round(v).toLocaleString("fr-FR");
  }
  if (abs >= 1e12) return `${(v / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(v / 1e3).toFixed(2)}K`;
  return v.toFixed(2);
}

export function buildCellFormulaSubstitution(
  row: UncleStockStatementRow,
  colIndex: number,
  colLabel: string,
  currency: string,
): string | null {
  const terms: UncleStockFormulaTerm[] | null | undefined = row.formula_terms;
  if (!terms || terms.length === 0) return row.formula || null;
  const parts: string[] = [];
  for (const term of terms) {
    const val = term.values[colIndex];
    const unitSuffix = term.unit === "currency" ? ` ${currency}` : "";
    const formatted =
      val == null || !Number.isFinite(val)
        ? "—"
        : `${formatUncleStockValue(val, term.unit)}${unitSuffix}`;
    const prefix = term.op ? ` ${term.op} ` : "";
    parts.push(`${prefix}[${term.label_en} (${colLabel}): ${formatted}]`);
  }
  const resultVal = row.values[colIndex];
  const resFormatted =
    resultVal == null || !Number.isFinite(resultVal)
      ? "—"
      : `${formatUncleStockValue(resultVal, row.unit)}${row.unit === "currency" ? ` ${currency}` : ""}`;
  return `${parts.join("")} = ${resFormatted}`;
}

export function filterUncleStockSections(
  sections: UncleStockStatementSection[],
  query: string,
  showEmptyRows: boolean,
  visibleIndices: number[],
): UncleStockStatementSection[] {
  const q = query.trim().toLowerCase();
  const out: UncleStockStatementSection[] = [];
  for (const sec of sections) {
    const secMatch =
      !q ||
      sec.title_en.toLowerCase().includes(q) ||
      sec.title_fr.toLowerCase().includes(q);
    const rows = sec.rows.filter(row => {
      if (!showEmptyRows) {
        const hasAny = visibleIndices.some(i => row.values[i] != null && Number.isFinite(row.values[i]));
        if (!hasAny) return false;
      }
      if (!q || secMatch) return true;
      const hay = `${row.label_en} ${row.label_fr} ${row.code} ${row.subsection_en ?? ""} ${row.subsection_fr ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
    if (rows.length > 0) {
      out.push({ ...sec, rows });
    }
  }
  return out;
}

export function computeVisibleColumnIndices(
  columns: UncleStockStatementColumn[],
  depth: "5" | "10" | "all",
  newestFirst: boolean,
): number[] {
  const total = columns.length;
  if (total === 0) return [];
  let start = 0;
  if (depth !== "all") {
    const hasTrailingLive =
      columns[total - 1]?.kind === "ttm" || columns[total - 1]?.kind === "recent";
    const keep = Number(depth) + (hasTrailingLive ? 1 : 0);
    if (Number.isFinite(keep) && total > keep) {
      start = total - keep;
    }
  }
  const indices: number[] = [];
  for (let i = start; i < total; i += 1) {
    indices.push(i);
  }
  return newestFirst ? indices.reverse() : indices;
}
