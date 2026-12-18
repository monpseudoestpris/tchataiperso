/** Types et client REST pour Le Journal de la Bourse (`/api/finance/journal*`). */

import { api } from "./api-client";

export type JournalSentimentLabel = "positive" | "neutral" | "negative";
export type JournalArticleCategory = "companies" | "indices" | "press" | "advisory";
export type JournalCompanyTrend = "bullish" | "mixed" | "bearish" | "neutral";

export type JournalSentiment = {
  polarity?: number;
  pos?: number;
  neu?: number;
  neg?: number;
};

export type JournalFollowedCompany = {
  symbol: string;
  name: string;
  in_portfolio: boolean;
  watchlists: string[];
};

export type JournalFollowedIndex = {
  code: string;
  name: string;
  eod_ticker: string;
  yahoo_symbol: string;
  region: string;
  flag: string;
};

export type JournalArticle = {
  id: string;
  title: string;
  url: string;
  source: string;
  published_at: string;
  snippet: string;
  origin: string;
  category: JournalArticleCategory;
  preferred_domain?: boolean;
  sentiment: JournalSentiment | null;
  sentiment_label: JournalSentimentLabel;
  tags: string[];
  symbols: string[];
  company_names?: Record<string, string>;
  indices: string[];
  index_names?: Record<string, string>;
  in_portfolio?: boolean;
  watchlists?: string[];
  translated?: boolean;
  original_title?: string;
};

export type JournalCompanyDigest = {
  symbol: string;
  name: string;
  in_portfolio: boolean;
  watchlists: string[];
  article_count: number;
  positive_count: number;
  neutral_count: number;
  negative_count: number;
  avg_polarity: number | null;
  trend_label: JournalCompanyTrend;
  trend_summary: string;
  ai_analyzed?: boolean;
  articles: JournalArticle[];
};

export type FinanceJournalResponse = {
  generated_at: string;
  from_cache: boolean;
  offline: boolean;
  followed_companies: JournalFollowedCompany[];
  followed_indices: JournalFollowedIndex[];
  company_digests?: JournalCompanyDigest[];
  sections: {
    companies_news: JournalArticle[];
    indices_news: JournalArticle[];
    press_news: JournalArticle[];
    advisory_news?: JournalArticle[];
  };
  stats: {
    companies_count: number;
    indices_count: number;
    press_count: number;
    advisory_count?: number;
    total_articles: number;
    tracked_companies: number;
    tracked_indices: number;
  };
  warnings: string[];
};

export async function fetchFinanceJournal(): Promise<FinanceJournalResponse> {
  return api<FinanceJournalResponse>("/finance/journal");
}

export async function refreshFinanceJournal(): Promise<FinanceJournalResponse> {
  return api<FinanceJournalResponse>("/finance/journal/refresh", {
    method: "POST",
  });
}
