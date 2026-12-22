"use client";

import {
  AlertTriangle,
  BookOpen,
  Briefcase,
  Compass,
  Database,
  FlaskConical,
  Search,
  ShieldCheck,
} from "lucide-react";

import type { FinanceHelpGuideId } from "./finance-help-modal";

type FinanceHelpStartPanelProps = {
  onOpenGuide: (guide: FinanceHelpGuideId) => void;
};

const JOURNEY_STEPS = [
  {
    step: "1. Préparer & Sécuriser ses données",
    icon: Database,
    desc: "Activez vos indices/bourses dans Données & Sécurité (Synchronisation), vérifiez votre quota EODHD et exportez votre archive complète (.zip) dans Sauvegardes & Intégrité.",
    tip: "Toutes les analyses locales (Screener, Cockpit, Backtest, Replay, Sauvegardes) consomment 0 crédit API et fonctionnent même en Mode Hors-Ligne.",
  },
  {
    step: "2. Trouver des idées d'investissement",
    icon: Search,
    desc: "Utilisez le Screener (32 presets académiques + vos filtres persos), les Rapports Thématiques (REITs, Holdings, Gérants 13F) ou le Journal Bourse pour repérer des titres.",
    tip: "Appuyez sur Ctrl+K (⌘K) depuis n'importe quel écran pour ouvrir instantanément un titre.",
  },
  {
    step: "3. Analyser une valeur en profondeur",
    icon: Compass,
    desc: "Ouvrez Fiche Valeur (31 Scores, 13 Valorisations Intrinsèques, États Financiers, Studio IA MOAT/Experts/Slides), Graphique (76 indicateurs + Ichimoku) ou Cockpit Pro.",
    tip: "Survolez ou cliquez sur n'importe quel icône ? pour lire la formule, les seuils d'interprétation et les pièges.",
  },
  {
    step: "4. Construire, Tester & S'entraîner",
    icon: Briefcase,
    desc: "Suivez vos poches dans Portefeuille (Mes Positions, Créer un portefeuille, Stratège IA, Optimiseur Quant), testez vos règles en Backtest PIT sans look-ahead bias, ou entraînez-vous dans Replay.",
    tip: "Les suppressions sensibles sont protégées par une confirmation en 2 temps et des snapshots auto pre_restore.",
  },
];

const CLASSIC_PITFALLS = [
  {
    title: "GBX (pence) vs GBP (livres) sur Londres (.LSE)",
    detail: "Les actions britanniques sont souvent cotées en pence (1/100ᵉ de £). Vérifiez toujours l'unité lors d'une saisie manuelle de PRU.",
  },
  {
    title: "Piège de valeur (Value Trap)",
    detail: "Une décote > 40 % ne suffit pas : vérifiez toujours FCF positif, Piotroski ≥ 6, Beneish ≤ −1,78 et chiffre d'affaires non décroissant.",
  },
  {
    title: "Overfitting sur la Heatmap Sweep 2D (Backtest)",
    detail: "Ne choisissez jamais une case verte isolée entourée de rouge : cherchez toujours un large plateau stable de paramètres.",
  },
  {
    title: "Biais d'anticipation (Look-Ahead Bias)",
    detail: "Les bilans sont publiés 45 à 90 jours après clôture. Le moteur Backtest PIT décale automatiquement sur filing_date pour rester réaliste.",
  },
  {
    title: "Délai de 45 jours SEC 13F & biais du consensus",
    detail: "Les portefeuilles de gérants (13F) datent de 45 jours et les analystes sell-side ont un biais structurellement optimiste.",
  },
];

export function FinanceHelpStartPanel({ onOpenGuide }: FinanceHelpStartPanelProps) {
  return (
    <div style={{ padding: "20px 24px", overflowY: "auto", display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h3 style={{ margin: "0 0 6px", fontSize: "1.1rem" }}>Par où commencer dans l&apos;espace Finance ?</h3>
        <p style={{ margin: 0, fontSize: "0.88rem", color: "var(--ink-muted, var(--muted-foreground))", maxWidth: "74ch" }}>
          Suivez ce parcours en 4 étapes pour maîtriser l&apos;outil sans vous perdre, ou ouvrez directement l&apos;un
          des 6 cours complets de l&apos;Académie Finance.
        </p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14 }}>
        {JOURNEY_STEPS.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.step}
              style={{
                padding: 14,
                borderRadius: 10,
                background: "var(--bg-subtle, var(--muted))",
                border: "1px solid var(--border-subtle, var(--border))",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: "0.92rem" }}>
                <Icon size={16} />
                <span>{item.step}</span>
              </div>
              <p style={{ margin: 0, fontSize: "0.83rem", lineHeight: 1.5 }}>{item.desc}</p>
              <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--ink-muted, var(--muted-foreground))" }}>
                {item.tip}
              </p>
            </div>
          );
        })}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        <button type="button" className="finance-tf-btn active" onClick={() => onOpenGuide("course_fundamental")}>
          <BookOpen size={14} /> Cours 1 : Analyse Fondamentale (12 chap.)
        </button>
        <button type="button" className="finance-tf-btn active" onClick={() => onOpenGuide("course_technical")}>
          <BookOpen size={14} /> Cours 2 : Analyse Technique (12 chap.)
        </button>
        <button type="button" className="finance-tf-btn active" onClick={() => onOpenGuide("course_trading")}>
          <FlaskConical size={14} /> Cours 3 : Trading &amp; Risque (12 chap.)
        </button>
        <button type="button" className="finance-tf-btn active" onClick={() => onOpenGuide("course_buffett")}>
          <BookOpen size={14} /> Cours 4 : Préceptes Warren Buffett (10 chap.)
        </button>
        <button type="button" className="finance-tf-btn active" onClick={() => onOpenGuide("course_investors")}>
          <BookOpen size={14} /> Cours 5 : Lynch &amp; Grands Maîtres (12 chap.)
        </button>
        <button type="button" className="finance-tf-btn active" onClick={() => onOpenGuide("course_divergences")}>
          <BookOpen size={14} /> Cours 6 : Divergences &amp; Schémas (10 chap.)
        </button>
        <button type="button" className="finance-tf-btn" onClick={() => onOpenGuide("local_library")}>
          <BookOpen size={14} /> Bibliothèque Bourse (PDF locaux &amp; Lecteur)
        </button>
        <button type="button" className="finance-tf-btn" onClick={() => onOpenGuide("glossary")}>
          <ShieldCheck size={14} /> Explorer le Glossaire Universel (460+ notions)
        </button>
      </div>

      <div
        style={{
          padding: 16,
          borderRadius: 10,
          background: "var(--bg-surface, var(--card))",
          border: "1px solid var(--border-subtle, var(--border))",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, marginBottom: 10 }}>
          <AlertTriangle size={16} />
          <span>5 pièges classiques à connaître absolument</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
          {CLASSIC_PITFALLS.map((p) => (
            <div key={p.title} style={{ fontSize: "0.82rem", lineHeight: 1.45 }}>
              <strong>{p.title}</strong>
              <p style={{ margin: "3px 0 0", color: "var(--ink-muted, var(--muted-foreground))" }}>{p.detail}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
