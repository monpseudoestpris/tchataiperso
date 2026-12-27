"use client";

import { BookOpen, ExternalLink, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { DocumentReaderPanel } from "@/components/document-reader-panel";
import { FinanceHelpGlossaryPanel } from "@/components/finance-help-glossary-panel";
import { FinanceHelpStartPanel } from "@/components/finance-help-start-panel";
import { FinanceThemeSwitcher, useInterfaceTheme } from "@/components/finance-theme-switcher";

export type FinanceHelpGuideId =
  | "start"
  | "glossary"
  | "intrinsic"
  | "scores"
  | "ratios"
  | "quant_algos"
  | "course_fundamental"
  | "course_technical"
  | "course_trading"
  | "course_buffett"
  | "course_investors"
  | "course_divergences"
  | "local_library";

const GUIDES: Record<FinanceHelpGuideId, { num: string; tabLabel: string; shortDesc: string; title: string; src: string | null }> = {
  start: {
    num: "0",
    tabLabel: "Par où commencer ?",
    shortDesc: "Parcours guidé en 4 étapes, accès aux 3 cours et 5 pièges à connaître",
    title: "Centre d'Aide & Académie Finance — Par où commencer ?",
    src: null,
  },
  glossary: {
    num: "G",
    tabLabel: "Glossaire (460+)",
    shortDesc: "Recherche instantanée sur tous les ratios, scores, indicateurs techniques & quant",
    title: "Glossaire Universel Finance (460+ notions)",
    src: null,
  },
  intrinsic: {
    num: "1",
    tabLabel: "1 · Valeurs intrinsèques (20 chap.)",
    shortDesc: "DCF, Buffett, Graham, EPV, Lynch, WACC",
    title: "Guide 1/7 — Valeurs intrinsèques & Coût du capital (20 chapitres)",
    src: "/guides/intrinsic-values-guide.html",
  },
  scores: {
    num: "2",
    tabLabel: "2 · 31 Scores Fondamentaux (36 chap.)",
    shortDesc: "Quality, Value, Piotroski, Beneish, Slater, Levermann…",
    title: "Guide 2/7 — Les 31 Scores Fondamentaux (36 chapitres)",
    src: "/guides/uncle-stock-scores-guide.html",
  },
  ratios: {
    num: "3",
    tabLabel: "3 · Référentiel 508 Ratios & Calculs",
    shortDesc: "Toutes les formules, sous-métriques & export CSV",
    title: "Guide 3/7 — Référentiel complet des 508 métriques & calculs fondamentaux",
    src: "/guides/uncle-stock-ratios-guide.html",
  },
  quant_algos: {
    num: "4",
    tabLabel: "4 · Algos Screening Quant (14 chap.)",
    shortDesc: "Amihud, Z-Score MSCI, Altman Z'', Weinstein, Minervini, Squeeze, Pocket Pivot, Hybrides",
    title: "Guide 4/7 — Algorithmes & Métriques de Screening Actions (Fondamental, Technique & Hybride)",
    src: "/guides/quant-screening-algorithms-guide.html",
  },
  course_fundamental: {
    num: "5",
    tabLabel: "5 · Cours Fondamental (12 chap.)",
    shortDesc: "États financiers, ROCE/ROIC, MOAT, DCF, Value Traps, Buffett, Lynch, Graham",
    title: "Cours 5/7 — Cours Complet d'Analyse Fondamentale (12 chapitres)",
    src: "/guides/cours-analyse-fondamentale.html",
  },
  course_technical: {
    num: "6",
    tabLabel: "6 · Cours Analyse Tech. (12 chap.)",
    shortDesc: "Chandeliers, Weinstein, Supports, VCP, Moyennes mobiles, RSI, MACD, Volumes & SMC",
    title: "Cours 6/7 — Cours Complet d'Analyse Technique (12 chapitres)",
    src: "/guides/cours-analyse-technique.html",
  },
  course_trading: {
    num: "7",
    tabLabel: "7 · Cours Trading & Risque (12 chap.)",
    shortDesc: "Ordres, Espérance, Position Sizing, Stop-Loss, 4 Stratégies, Psychologie & Plan modèle",
    title: "Cours 7/10 — Cours Complet de Trading & Gestion du Risque (12 chapitres)",
    src: "/guides/cours-trading-gestion-risque.html",
  },
  course_buffett: {
    num: "8",
    tabLabel: "8 · Cours Warren Buffett (10 chap.)",
    shortDesc: "Mr. Market, MOAT, Owner Earnings, 1-Dollar Test, Float, Munger & Check-list Berkshire",
    title: "Cours 8/10 — Préceptes de Warren Buffett & Charlie Munger (10 chapitres)",
    src: "/guides/cours-warren-buffett.html",
  },
  course_investors: {
    num: "9",
    tabLabel: "9 · Lynch & Grands Maîtres (12 chap.)",
    shortDesc: "Peter Lynch (6 catégories, PEG, Tenbagger), Graham, Fisher, Greenblatt, Piotroski, Marks, Smith & Minervini",
    title: "Cours 9/10 — Préceptes de Peter Lynch & Autres Grands Investisseurs (12 chapitres)",
    src: "/guides/cours-grands-investisseurs.html",
  },
  course_divergences: {
    num: "10",
    tabLabel: "10 · Divergences & Schémas (10 chap.)",
    shortDesc: "Divergences régulières & cachées (haussières/baissières), schémas SVG, confluence RSI/MACD/MFI & pièges",
    title: "Cours 10/10 — Les Divergences sur Indicateurs : Normales & Cachées (10 chapitres)",
    src: "/guides/cours-divergences-indicateurs.html",
  },
  local_library: {
    num: "B",
    tabLabel: "Biblio Bourse (PDF locaux)",
    shortDesc: "Lire les PDFs de /home/chabert/Documents/Bourse/ ou tout document local (.pdf, .doc, .docx, .txt)",
    title: "Bibliothèque Locale Bourse & Lecteur de Documents (PDF, Word, Texte)",
    src: null,
  },
};

const GUIDE_ORDER: FinanceHelpGuideId[] = [
  "start",
  "glossary",
  "local_library",
  "course_fundamental",
  "course_technical",
  "course_trading",
  "course_buffett",
  "course_investors",
  "course_divergences",
  "intrinsic",
  "scores",
  "ratios",
  "quant_algos",
];

type FinanceHelpModalProps = {
  isOpen: boolean;
  initialGuide?: FinanceHelpGuideId;
  initialGlossaryQuery?: string;
  onClose: () => void;
};

/** Fenêtre d'aide à onglets affichant les guides complets (Valeurs intrinsèques & Scores Uncle Stock). */
export function FinanceHelpModal({
  isOpen,
  initialGuide = "intrinsic",
  initialGlossaryQuery = "",
  onClose,
}: FinanceHelpModalProps) {
  const theme = useInterfaceTheme();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [tabState, setTabState] = useState<{ initial: FinanceHelpGuideId; current: FinanceHelpGuideId }>({
    initial: initialGuide,
    current: initialGuide,
  });

  const selectedGuide: FinanceHelpGuideId =
    !isOpen || tabState.initial !== initialGuide ? initialGuide : tabState.current;

  const syncIframeTheme = useCallback((mode: "light" | "dark") => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc) return;
    doc.documentElement.dataset.theme = mode;
    doc.body?.classList.toggle("dark", mode === "dark");
    const toggleBtn = doc.getElementById("theme-toggle");
    if (toggleBtn) {
      toggleBtn.textContent = mode === "dark" ? "◐ \u00a0 Thème clair" : "◐ \u00a0 Thème sombre";
    }
    const darkBtn = doc.getElementById("dark");
    if (darkBtn) {
      darkBtn.textContent = mode === "dark" ? "☀ Mode clair" : "☾ Mode sombre";
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    syncIframeTheme(theme.mode);
  }, [isOpen, theme.mode, selectedGuide, syncIframeTheme]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const meta = GUIDES[selectedGuide];

  return (
    <div
      className="finance-submodal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={meta.title}
      onClick={e => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="finance-help-submodal" onClick={e => e.stopPropagation()}>
        <div className="finance-help-submodal-head">
          <div className="finance-help-submodal-title">
            <BookOpen size={17} />
            <strong>{meta.title}</strong>
          </div>
          <div className="finance-help-submodal-tabs" role="tablist" aria-label="Les 7 guides et cours de référence Finance & Trading">
            {GUIDE_ORDER.map(gid => (
              <button
                key={gid}
                type="button"
                role="tab"
                aria-selected={selectedGuide === gid}
                title={GUIDES[gid].shortDesc}
                className={`finance-tf-btn ${selectedGuide === gid ? "active" : ""}`}
                onClick={() => setTabState({ initial: initialGuide, current: gid })}
              >
                {GUIDES[gid].tabLabel}
              </button>
            ))}
          </div>
          <div className="finance-help-submodal-actions">
            <FinanceThemeSwitcher compact />
            {meta.src && (
              <a
                href={meta.src}
                target="_blank"
                rel="noopener noreferrer"
                className="finance-help-ext-link"
              >
                <span>Ouvrir dans un onglet</span>
                <ExternalLink size={13} />
              </a>
            )}
            <button
              type="button"
              className="finance-modal-close-btn"
              onClick={onClose}
              aria-label="Fermer le guide"
              title="Fermer (Échap)"
            >
              <X size={18} />
            </button>
          </div>
        </div>
        {selectedGuide === "start" ? (
          <FinanceHelpStartPanel onOpenGuide={(gid) => setTabState({ initial: initialGuide, current: gid })} />
        ) : selectedGuide === "glossary" ? (
          <FinanceHelpGlossaryPanel initialQuery={initialGlossaryQuery} />
        ) : selectedGuide === "local_library" ? (
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            <DocumentReaderPanel initialRoot="bourse" compact />
          </div>
        ) : (
          <iframe
            ref={iframeRef}
            key={meta.src || selectedGuide}
            src={meta.src || ""}
            title={meta.title}
            className="finance-help-iframe"
            onLoad={() => syncIframeTheme(theme.mode)}
          />
        )}
      </div>
    </div>
  );
}
