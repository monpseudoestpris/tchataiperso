"use client";

import { Calculator, Check, Copy, X } from "lucide-react";
import { useEffect, useState } from "react";

import type { FinanceDebugMetric } from "@/lib/finance-debug-api";
import styles from "./finance-debug-calc-modal.module.css";

function formatRaw(val: FinanceDebugMetric["raw_value"]): string | null {
  if (val == null || typeof val === "boolean" || typeof val === "string") return null;
  if (!Number.isFinite(val)) return null;
  return String(val);
}

type FinanceDebugCalcModalProps = {
  symbol: string;
  metric: FinanceDebugMetric;
  initialYear: string | null;
  onClose: () => void;
};

export function FinanceDebugCalcModal({
  symbol,
  metric,
  initialYear,
  onClose,
}: FinanceDebugCalcModalProps) {
  const history = metric.history_5y ?? [];
  const [selectedYear, setSelectedYear] = useState<string | null>(initialYear);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const { code } = event;
      if (code === "Escape") {
        event.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose]);

  const activePoint = selectedYear
    ? history.find((pt) => pt.year === selectedYear) ?? null
    : null;

  const displayValue = activePoint ? activePoint.formatted_value : metric.formatted_value;
  const displayRaw = formatRaw(activePoint ? activePoint.raw_value : metric.raw_value);
  const displayCalc = activePoint
    ? activePoint.calculation || (displayValue !== "—" ? `Exercice ${activePoint.year} : ${displayValue}` : "—")
    : metric.substitution || (displayValue !== "—" ? `Valeur : ${displayValue}` : "—");
  const displaySteps = activePoint
    ? activePoint.steps && activePoint.steps.length > 0
      ? activePoint.steps
      : []
    : metric.steps;

  async function handleCopyProof() {
    const lines = [
      `### ${metric.label} (${symbol} · \`${metric.metric_id}\`)`,
      `- **Période** : ${activePoint ? `Exercice ${activePoint.year}` : metric.period || "Actuel"}`,
      `- **Valeur** : ${displayValue}${displayRaw ? ` (raw: ${displayRaw})` : ""}`,
      `- **Formule** : ${metric.formula || "—"}`,
      `- **Calcul** : ${displayCalc}`,
    ];
    if (displaySteps.length > 0) {
      lines.push("", "**Opérandes / Étapes :**");
      for (const st of displaySteps) {
        lines.push(`- ${st.label} : **${st.value}**${st.source_field ? ` (\`${st.source_field}\`)` : ""}`);
      }
    }
    if (history.length > 0) {
      lines.push("", "**Historique 5 ans :**");
      for (const pt of history) {
        lines.push(`- ${pt.year} : **${pt.formatted_value}** — ${pt.calculation || "—"}`);
      }
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* Clipboard unavailable */
    }
  }

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={`Détail du calcul — ${metric.label}`}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div className={styles.dialog} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <div className={styles.titleWrap}>
            <div className={styles.titleRow}>
              <span className={styles.titleIcon}>
                <Calculator size={15} />
              </span>
              <h3 className={styles.title}>{metric.label}</h3>
            </div>
            <div className={styles.metaTags}>
              <span className={styles.monoTag}>{metric.metric_id}</span>
              <span className={styles.pillTag}>{symbol}</span>
              {metric.sub_category && <span className={styles.monoTag}>{metric.sub_category}</span>}
              {metric.period && <span className={styles.monoTag}>{metric.period}</span>}
            </div>
          </div>

          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.copyBtn}
              onClick={() => void handleCopyProof()}
              title="Copier la formule, les valeurs et l'historique en Markdown"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? "Copié" : "Copier preuve"}</span>
            </button>
            <button
              type="button"
              className={styles.closeBtn}
              onClick={onClose}
              aria-label="Fermer la modale de calcul"
              title="Fermer (Échap)"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className={styles.body}>
          {history.length > 0 && (
            <div className={styles.periodTabs} role="tablist" aria-label="Période du calcul">
              <button
                type="button"
                role="tab"
                aria-selected={selectedYear === null}
                className={`${styles.periodTab} ${selectedYear === null ? styles.periodTabActive : ""}`}
                onClick={() => setSelectedYear(null)}
              >
                Actuel ({metric.period || "Spot"})
              </button>
              {history.map((pt) => (
                <button
                  key={pt.year}
                  type="button"
                  role="tab"
                  aria-selected={selectedYear === pt.year}
                  className={`${styles.periodTab} ${selectedYear === pt.year ? styles.periodTabActive : ""}`}
                  onClick={() => setSelectedYear(pt.year)}
                >
                  {pt.year}
                </button>
              ))}
            </div>
          )}

          <div className={styles.heroBox}>
            <div className={styles.heroTop}>
              <span className={styles.heroValue}>{displayValue}</span>
              {displayRaw && <span className={styles.heroRaw}>Valeur brute : {displayRaw}</span>}
            </div>
            {!activePoint && metric.screener_formatted && (
              <div className={styles.heroRaw}>
                Screener ({metric.screener_key || "—"}) : <strong>{metric.screener_formatted}</strong>
                {metric.screener_delta_pct != null
                  ? ` · Écart ${metric.screener_delta_pct > 0 ? "+" : ""}${metric.screener_delta_pct} %`
                  : " · Cohérent"}
              </div>
            )}
          </div>

          <div className={styles.sectionBlock}>
            <span className={styles.sectionLabel}>Formule littérale</span>
            <div className={styles.formulaBox}>{metric.formula || "Valeur directe issue des données financières"}</div>
          </div>

          <div className={styles.sectionBlock}>
            <span className={styles.sectionLabel}>
              Calcul numérique ({activePoint ? `Exercice ${activePoint.year}` : metric.period || "Actuel"})
            </span>
            <div className={styles.calcBox}>{displayCalc}</div>
          </div>

          {displaySteps.length > 0 && (
            <div className={styles.sectionBlock}>
              <span className={styles.sectionLabel}>Valeurs des opérandes &amp; composantes ({displaySteps.length})</span>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Composante</th>
                      <th>Valeur</th>
                      <th>Source / Détail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displaySteps.map((st, idx) => (
                      <tr key={`${st.label}-${idx}`}>
                        <td>{st.label}</td>
                        <td className={styles.numCell}>{st.value}</td>
                        <td className={styles.monoCell}>
                          {[st.source_field, st.note].filter(Boolean).join(" · ") || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {history.length > 0 && (
            <div className={styles.sectionBlock}>
              <span className={styles.sectionLabel}>Historique &amp; calculs des 5 dernières années</span>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Exercice</th>
                      <th>Valeur</th>
                      <th>Brut</th>
                      <th>Calcul détaillé</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((pt) => {
                      const rawPt = formatRaw(pt.raw_value);
                      const isSel = selectedYear === pt.year;
                      return (
                        <tr
                          key={pt.year}
                          className={`${styles.clickableRow} ${isSel ? styles.selectedRow : ""}`}
                          onClick={() => setSelectedYear(pt.year)}
                          title="Cliquer pour inspecter les opérandes de cet exercice"
                        >
                          <td className={styles.numCell}>{pt.year}</td>
                          <td className={styles.numCell}>{pt.formatted_value}</td>
                          <td className={styles.monoCell}>{rawPt ?? "—"}</td>
                          <td className={styles.monoCell}>{pt.calculation || "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {metric.notes && (
            <div className={styles.sectionBlock}>
              <span className={styles.sectionLabel}>Notes méthodologiques</span>
              <p className={styles.notesText}>{metric.notes}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
