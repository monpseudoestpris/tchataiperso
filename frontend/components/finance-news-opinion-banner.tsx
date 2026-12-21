"use client";

import { Minus, TrendingDown, TrendingUp } from "lucide-react";

import type { StockNewsOpinion } from "@/lib/api";

export type ArticleSentimentBadge = {
  label: "Positif" | "Neutre" | "Négatif";
  cls: "is-pos" | "is-neu" | "is-neg";
  text: string;
};

export function resolveArticleSentimentBadge(item: {
  sentiment?: { polarity?: number } | null;
  sentiment_label?: "positive" | "neutral" | "negative";
}): ArticleSentimentBadge | null {
  const pol = item.sentiment?.polarity;
  if (typeof pol === "number" && Number.isFinite(pol)) {
    const label = pol >= 0.15 ? "Positif" : pol <= -0.15 ? "Négatif" : "Neutre";
    const cls = pol >= 0.15 ? "is-pos" : pol <= -0.15 ? "is-neg" : "is-neu";
    return {
      label,
      cls,
      text: `${label} (${pol >= 0 ? "+" : ""}${pol.toFixed(2)})`,
    };
  }
  if (item.sentiment_label === "positive") {
    return { label: "Positif", cls: "is-pos", text: "Positif" };
  }
  if (item.sentiment_label === "negative") {
    return { label: "Négatif", cls: "is-neg", text: "Négatif" };
  }
  if (item.sentiment_label === "neutral") {
    return { label: "Neutre", cls: "is-neu", text: "Neutre" };
  }
  return null;
}

type FinanceNewsOpinionBannerProps = {
  opinion?: StockNewsOpinion | null;
  compact?: boolean;
};

export function FinanceNewsOpinionBanner({ opinion, compact = false }: FinanceNewsOpinionBannerProps) {
  const isAvailable = Boolean(
    opinion &&
      opinion.available !== false &&
      opinion.signal_source !== "none" &&
      (opinion.total_count > 0 || opinion.avg_score != null),
  );

  const trendCls = !isAvailable
    ? "is-neu"
    : opinion!.trend === "positive"
      ? "is-pos"
      : opinion!.trend === "negative"
        ? "is-neg"
        : "is-neu";
  const Icon = !isAvailable
    ? Minus
    : opinion!.trend === "positive"
      ? TrendingUp
      : opinion!.trend === "negative"
        ? TrendingDown
        : Minus;
  const shortLabel = !isAvailable
    ? "Pas dispo"
    : opinion!.trend === "positive"
      ? "Positive"
      : opinion!.trend === "negative"
        ? "Négative"
        : "Neutre";

  const formattedScore =
    isAvailable && opinion!.avg_score != null
      ? `${opinion!.avg_score >= 0 ? "+" : ""}${opinion!.avg_score.toFixed(2)}`
      : null;

  if (compact) {
    return (
      <span
        className={`finance-dossier-sentiment-badge finance-news-opinion-compact ${trendCls}`}
        title={opinion?.summary || "Consensus non disponible"}
      >
        <Icon size={11} aria-hidden="true" />
        <span>
          {shortLabel}
          {formattedScore ? ` (${formattedScore})` : ""}
        </span>
      </span>
    );
  }

  const total = Math.max(0, opinion?.total_count ?? 0);
  const posCount = opinion?.positive_count ?? 0;
  const neuCount = opinion?.neutral_count ?? 0;
  const negCount = opinion?.negative_count ?? 0;
  const posPct = total > 0 ? Math.round((posCount / total) * 100) : 0;
  const neuPct = total > 0 ? Math.round((neuCount / total) * 100) : 0;
  const negPct = total > 0 ? Math.max(0, 100 - posPct - neuPct) : 0;
  const scoreCaption =
    !isAvailable
      ? "Score moyen des news"
      : opinion!.signal_source === "lexical"
        ? "Score moyen des news (estimé)"
        : opinion!.signal_source === "sentiment_summary"
          ? "Score moyen (indice 90j)"
          : "Score moyen des news";
  const scoreToneCls =
    !isAvailable || opinion!.avg_score == null
      ? ""
      : opinion!.avg_score >= 0.12
        ? "is-pos"
        : opinion!.avg_score <= -0.12
          ? "is-neg"
          : "is-neu";

  return (
    <div
      className={`finance-news-opinion-banner ${trendCls}`}
      role="status"
      aria-label={isAvailable ? opinion!.label : "Consensus non disponible"}
    >
      <div className="finance-news-opinion-grid">
        <div className="finance-news-opinion-cell">
          <span className="finance-news-opinion-kicker">Consensus (tendance générale)</span>
          <span className={`finance-dossier-sentiment-badge finance-news-opinion-pill ${trendCls}`}>
            <Icon size={13} aria-hidden="true" />
            <span>{isAvailable ? opinion!.label : "Pas dispo"}</span>
          </span>
        </div>

        <div className="finance-news-opinion-cell">
          <span className="finance-news-opinion-kicker">{scoreCaption}</span>
          <strong className={`finance-news-opinion-score-val ${scoreToneCls}`}>
            {formattedScore ?? "Pas dispo"}
          </strong>
        </div>

        <div className="finance-news-opinion-cell">
          <span className="finance-news-opinion-kicker">Répartition des dépêches</span>
          {total > 0 ? (
            <span className="finance-news-opinion-counts">
              <span className="is-pos">{posCount} positive(s)</span>
              <span>·</span>
              <span className="is-neu">{neuCount} neutre(s)</span>
              <span>·</span>
              <span className="is-neg">{negCount} négative(s)</span>
            </span>
          ) : (
            <span className="finance-news-opinion-counts">Aucune dépêche</span>
          )}
        </div>
      </div>

      {total > 0 && (
        <div className="finance-news-opinion-bar" aria-hidden="true">
          {posPct > 0 && <span className="is-pos" style={{ width: `${posPct}%` }} />}
          {neuPct > 0 && <span className="is-neu" style={{ width: `${neuPct}%` }} />}
          {negPct > 0 && <span className="is-neg" style={{ width: `${negPct}%` }} />}
        </div>
      )}
      <p className="finance-news-opinion-summary">
        {opinion?.summary || "Consensus et score moyen non disponibles (aucune actualité récente)."}
      </p>
    </div>
  );
}
