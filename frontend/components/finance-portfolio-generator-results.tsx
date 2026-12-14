"use client";

import {
  Check,
  FileText,
  FolderPlus,
  LineChart,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";

import { FinanceInteractiveDataTable } from "@/components/finance-reorderable-th";
import {
  ACCOUNT_TYPE_LABELS,
  parseFrenchNumber,
  type PortfolioAccountType,
  type PortfolioBuilderGenerateResponse,
  type PortfolioBuilderLine,
} from "@/lib/api";

import styles from "./finance-portfolio-generator.module.css";

type FinancePortfolioGeneratorResultsProps = {
  generated: PortfolioBuilderGenerateResponse;
  customAmounts: Record<string, string>;
  onChangeAmount: (symbol: string, value: string) => void;
  onReplaceLine: (symbol: string) => void;
  onRemoveLine: (symbol: string) => void;
  onRegenerate: () => void;
  onOpenStock: (target: string, displayName: string, openTab: "fundamentals" | "chart_tech") => void | Promise<void>;
  generating: boolean;
  applying: boolean;
  peaOnly: boolean;
  applyMode: "new_pocket" | "existing_pockets";
  onChangeApplyMode: (mode: "new_pocket" | "existing_pockets") => void;
  newPocketName: string;
  onChangeNewPocketName: (name: string) => void;
  newPocketType: PortfolioAccountType;
  onChangeNewPocketType: (type: PortfolioAccountType) => void;
  onMaterialize: () => void;
};

function fmtEur(v: number | null | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })} €`;
}

export function FinancePortfolioGeneratorResults({
  generated,
  customAmounts,
  onChangeAmount,
  onReplaceLine,
  onRemoveLine,
  onRegenerate,
  onOpenStock,
  generating,
  applying,
  peaOnly,
  applyMode,
  onChangeApplyMode,
  newPocketName,
  onChangeNewPocketName,
  newPocketType,
  onChangeNewPocketType,
  onMaterialize,
}: FinancePortfolioGeneratorResultsProps) {
  const visibleRows = generated.lines.filter(ln => customAmounts[ln.symbol] !== undefined);

  return (
    <section className={styles.card} aria-label="Portefeuille généré">
      <div className={styles.cardHeader}>
        <h3 className={styles.title}>
          <Sparkles size={16} />
          Portefeuille Généré ({generated.summary.lines_count} lignes · {generated.summary.distinct_sectors} secteurs ·{" "}
          {generated.summary.distinct_zones} zones)
        </h3>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnCompact}`}
          disabled={generating}
          onClick={onRegenerate}
        >
          <RefreshCw size={13} />
          Recalculer
        </button>
      </div>

      {generated.warnings.map((wMsg, idx) => (
        <div key={idx} className={styles.warnBox}>
          {wMsg}
        </div>
      ))}

      {/* KPIs incluant Uncle Score, IH Score, Piotroski et Dividendes */}
      <div className={styles.kpiGrid}>
        <div className={styles.kpiBox}>
          <span className={styles.kpiLabel}>Capital Alloué</span>
          <span className={styles.kpiVal}>{fmtEur(generated.summary.total_capital_eur)}</span>
          <span className={styles.kpiSub}>{generated.summary.lines_count} actions sélectionnées</span>
        </div>

        <div className={styles.kpiBox}>
          <span className={styles.kpiLabel}>Dividendes Estimés</span>
          <span className={`${styles.kpiVal} ${styles.posText}`}>
            {generated.summary.dividend_yield_pct.toFixed(2)} %
          </span>
          <span className={styles.kpiSub}>
            {fmtEur(generated.summary.annual_dividend_eur)}/an ({fmtEur(generated.summary.monthly_dividend_eur, 0)}
            /mois)
            {generated.summary.target_dividend_yield_pct != null
              ? ` · Cible ${generated.summary.target_dividend_yield_pct.toFixed(1)} %`
              : ""}
          </span>
        </div>

        <div className={styles.kpiBox}>
          <span className={styles.kpiLabel}>Uncle Stock Score</span>
          <span className={styles.kpiVal}>
            {generated.summary.weighted_uncle_score != null
              ? `${generated.summary.weighted_uncle_score.toFixed(1)} / 100`
              : "—"}
          </span>
          <span className={styles.kpiSub}>Moyenne pondérée</span>
        </div>

        <div className={styles.kpiBox}>
          <span className={styles.kpiLabel}>IH Score &amp; Piotroski</span>
          <span className={styles.kpiVal}>
            IH {generated.summary.weighted_ih_score != null ? generated.summary.weighted_ih_score.toFixed(1) : "—"}/9 ·
            Pio{" "}
            {generated.summary.weighted_piotroski_f != null ? generated.summary.weighted_piotroski_f.toFixed(1) : "—"}
            /9
          </span>
          <span className={styles.kpiSub}>Qualité &amp; solidité bilan</span>
        </div>

        <div className={styles.kpiBox}>
          <span className={styles.kpiLabel}>PER &amp; Décote VI</span>
          <span className={styles.kpiVal}>
            {generated.summary.weighted_pe != null ? `${generated.summary.weighted_pe.toFixed(1)}×` : "—"}
          </span>
          <span className={styles.kpiSub}>
            MoS :{" "}
            {generated.summary.weighted_mos_pct != null
              ? `${generated.summary.weighted_mos_pct >= 0 ? "+" : ""}${generated.summary.weighted_mos_pct.toFixed(1)} %`
              : "—"}
          </span>
        </div>
      </div>

      {/* Cible vs Obtenu */}
      <div className={styles.twoCols}>
        <div className={styles.compPanel}>
          <strong style={{ fontSize: 12 }}>Zones Géographiques (Cible → Obtenu)</strong>
          {generated.zone_comparison.map(zc => (
            <div key={zc.id} className={styles.compRow}>
              <div className={styles.compHead}>
                <span>{zc.label}</span>
                <span>
                  {zc.target_pct.toFixed(0)} % → <strong>{zc.achieved_pct.toFixed(1)} %</strong>
                </span>
              </div>
              <div className={styles.compTrack}>
                <div className={styles.compFill} style={{ width: `${Math.min(100, zc.achieved_pct)}%` }} />
              </div>
            </div>
          ))}
        </div>

        <div className={styles.compPanel}>
          <strong style={{ fontSize: 12 }}>Secteurs (Cible → Obtenu)</strong>
          {generated.sector_comparison.map(sc => (
            <div key={sc.id} className={styles.compRow}>
              <div className={styles.compHead}>
                <span>{sc.label}</span>
                <span>
                  {sc.target_pct.toFixed(0)} % → <strong>{sc.achieved_pct.toFixed(1)} %</strong>
                </span>
              </div>
              <div className={styles.compTrack}>
                <div className={styles.compFill} style={{ width: `${Math.min(100, sc.achieved_pct)}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Tableau interactif des actions sélectionnées */}
      <FinanceInteractiveDataTable<PortfolioBuilderLine>
        tableId="portfolio-generator-v2"
        rows={visibleRows}
        rowId={ln => ln.symbol}
        defaultSortCol="amount_eur"
        defaultSortDir="desc"
        wrapClassName={styles.tableWrap}
        tableClassName={styles.table}
        columns={[
          {
            id: "symbol",
            label: "Action",
            termId: "col_asset",
            sortValue: ln => ln.symbol,
            renderCell: ln => (
              <>
                <div>
                  <strong>{ln.symbol}</strong> {ln.pea_eligible && <span className={styles.peaBadge}>PEA</span>}
                </div>
                <div className={styles.subtitle}>{ln.name}</div>
              </>
            ),
          },
          {
            id: "sector",
            label: "Secteur",
            termId: "sector_domain",
            sortValue: ln => ln.sector_label,
            renderCell: ln => ln.sector_label,
          },
          {
            id: "zone",
            label: "Zone",
            termId: "zone_country",
            sortValue: ln => ln.country || ln.zone_label,
            renderCell: ln => (
              <>
                <div>{ln.country || ln.zone_label}</div>
                <div className={styles.subtitle}>{ln.zone_label}</div>
              </>
            ),
          },
          {
            id: "uncle_stock_score",
            label: "Uncle",
            align: "right",
            thClassName: styles.numCol,
            tdClassName: styles.numCol,
            sortValue: ln => ln.uncle_stock_score ?? -1,
            renderCell: ln =>
              ln.uncle_stock_score != null ? (
                <span className={styles.scorePill}>{ln.uncle_stock_score.toFixed(0)}</span>
              ) : (
                "—"
              ),
          },
          {
            id: "ih_score",
            label: "IH /9",
            align: "right",
            thClassName: styles.numCol,
            tdClassName: styles.numCol,
            sortValue: ln => ln.ih_score ?? -1,
            renderCell: ln => (ln.ih_score != null ? `${ln.ih_score.toFixed(1)}` : "—"),
          },
          {
            id: "piotroski_f",
            label: "Pio /9",
            align: "right",
            thClassName: styles.numCol,
            tdClassName: styles.numCol,
            sortValue: ln => ln.piotroski_f ?? -1,
            renderCell: ln => (ln.piotroski_f != null ? `${ln.piotroski_f.toFixed(0)}` : "—"),
          },
          {
            id: "dividend_yield_pct",
            label: "Rdt Div.",
            termId: "dividend_yield_pct",
            align: "right",
            thClassName: styles.numCol,
            tdClassName: styles.numCol,
            sortValue: ln => ln.dividend_yield_pct,
            renderCell: ln => `${ln.dividend_yield_pct.toFixed(2)} %`,
          },
          {
            id: "pe_ttm",
            label: "PER",
            termId: "pe_ttm",
            align: "right",
            thClassName: styles.numCol,
            tdClassName: styles.numCol,
            sortValue: ln => ln.pe_ttm,
            renderCell: ln => (ln.pe_ttm != null ? `${ln.pe_ttm.toFixed(1)}×` : "—"),
          },
          {
            id: "weight_pct",
            label: "Poids",
            termId: "col_weight_pct",
            align: "right",
            thClassName: styles.numCol,
            tdClassName: styles.numCol,
            sortValue: ln => ln.weight_pct,
            renderCell: ln => `${ln.weight_pct.toFixed(1)} %`,
          },
          {
            id: "amount_eur",
            label: "Montant (€)",
            termId: "amount_eur",
            align: "right",
            thClassName: styles.numCol,
            tdClassName: styles.numCol,
            sortValue: ln => parseFrenchNumber(customAmounts[ln.symbol] ?? "") ?? 0,
            renderCell: ln => (
              <input
                type="text"
                inputMode="decimal"
                className={`${styles.input} ${styles.amountInput}`}
                aria-label={`Montant ${ln.symbol}`}
                value={customAmounts[ln.symbol] ?? ""}
                onChange={e => onChangeAmount(ln.symbol, e.target.value)}
              />
            ),
          },
          {
            id: "actions",
            label: "Actions",
            termId: "col_actions",
            sortable: false,
            renderCell: ln => (
              <div style={{ display: "inline-flex", gap: 4 }}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnCompact}`}
                  title="Ouvrir le dossier fondamental"
                  aria-label={`Dossier ${ln.symbol}`}
                  onClick={() => void onOpenStock(ln.eod_ticker || ln.symbol, ln.name, "fundamentals")}
                >
                  <FileText size={12} />
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnCompact}`}
                  title="Ouvrir le graphique"
                  aria-label={`Graphique ${ln.symbol}`}
                  onClick={() => void onOpenStock(ln.eod_ticker || ln.symbol, ln.name, "chart_tech")}
                >
                  <LineChart size={12} />
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnCompact}`}
                  title="Remplacer par une autre action"
                  aria-label={`Remplacer ${ln.symbol}`}
                  disabled={generating}
                  onClick={() => onReplaceLine(ln.symbol)}
                >
                  <RefreshCw size={12} />
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnCompact} ${styles.btnDangerGhost}`}
                  title="Retirer cette ligne"
                  aria-label={`Retirer ${ln.symbol}`}
                  onClick={() => onRemoveLine(ln.symbol)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ),
          },
        ]}
      />

      {/* Barre de création / injection 1-clic */}
      <div className={styles.applyBar}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <FolderPlus size={16} />
          <select
            className={styles.select}
            aria-label="Destination du portefeuille généré"
            value={applyMode}
            onChange={e => onChangeApplyMode(e.target.value as "new_pocket" | "existing_pockets")}
          >
            <option value="new_pocket">Créer une nouvelle poche</option>
            <option value="existing_pockets">Injecter dans mes poches existantes</option>
          </select>

          {applyMode === "new_pocket" && (
            <>
              <input
                type="text"
                className={styles.input}
                style={{ width: 230 }}
                placeholder="Nom de la nouvelle poche…"
                value={newPocketName}
                onChange={e => onChangeNewPocketName(e.target.value)}
              />
              <select
                className={styles.select}
                value={peaOnly ? "pea" : newPocketType}
                disabled={peaOnly}
                onChange={e => onChangeNewPocketType(e.target.value as PortfolioAccountType)}
              >
                {(["cto", "pea", "av", "per"] as PortfolioAccountType[]).map(t => (
                  <option key={t} value={t}>
                    {ACCOUNT_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>

        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary}`}
          disabled={applying}
          onClick={onMaterialize}
        >
          {applying ? <LoaderCircle size={14} className={styles.spin} /> : <Check size={14} />}
          {applying
            ? "Application…"
            : applyMode === "new_pocket"
              ? "Créer cette poche"
              : "Injecter dans mon portefeuille"}
        </button>
      </div>
    </section>
  );
}
