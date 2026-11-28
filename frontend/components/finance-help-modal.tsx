"use client";

import { BookOpen, ExternalLink, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { FinanceThemeSwitcher, useInterfaceTheme } from "@/components/finance-theme-switcher";

export type FinanceHelpGuideId = "intrinsic" | "scores" | "ratios" | "quant_algos";

const GUIDES: Record<FinanceHelpGuideId, { num: string; tabLabel: string; shortDesc: string; title: string; src: string }> = {
  intrinsic: {
    num: "1",
    tabLabel: "1 · Valeurs intrinsèques (20 chap.)",
    shortDesc: "DCF, Buffett, Graham, EPV, Lynch, WACC",
    title: "Guide 1/4 — Valeurs intrinsèques & Coût du capital (20 chapitres)",
    src: "/guides/intrinsic-values-guide.html",
  },
  scores: {
    num: "2",
    tabLabel: "2 · 31 Scores Uncle Stock (36 chap.)",
    shortDesc: "Quality, Value, Piotroski, Beneish, Slater, Levermann…",
    title: "Guide 2/4 — Les 31 Scores Uncle Stock (36 chapitres)",
    src: "/guides/uncle-stock-scores-guide.html",
  },
  ratios: {
    num: "3",
    tabLabel: "3 · Référentiel 508 Ratios & Calculs",
    shortDesc: "Toutes les formules, sous-métriques & export CSV",
    title: "Guide 3/4 — Référentiel complet des 508 métriques & calculs Uncle Stock",
    src: "/guides/uncle-stock-ratios-guide.html",
  },
  quant_algos: {
    num: "4",
    tabLabel: "4 · Algos Screening Quant (14 chap.)",
    shortDesc: "Amihud, Z-Score MSCI, Altman Z'', Weinstein, Minervini, Squeeze, Pocket Pivot, Hybrides",
    title: "Guide 4/4 — Algorithmes & Métriques de Screening Actions (Fondamental, Technique & Hybride)",
    src: "/guides/quant-screening-algorithms-guide.html",
  },
};

type FinanceHelpModalProps = {
  isOpen: boolean;
  initialGuide?: FinanceHelpGuideId;
  onClose: () => void;
};

/** Fenêtre d'aide à onglets affichant les guides complets (Valeurs intrinsèques & Scores Uncle Stock). */
export function FinanceHelpModal({ isOpen, initialGuide = "intrinsic", onClose }: FinanceHelpModalProps) {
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
          <div className="finance-help-submodal-tabs" role="tablist" aria-label="Les 4 guides de référence Finance & Screening">
            {(["intrinsic", "scores", "ratios", "quant_algos"] as FinanceHelpGuideId[]).map(gid => (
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
            <a
              href={meta.src}
              target="_blank"
              rel="noopener noreferrer"
              className="finance-help-ext-link"
            >
              <span>Ouvrir dans un onglet</span>
              <ExternalLink size={13} />
            </a>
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
        <iframe
          ref={iframeRef}
          key={meta.src}
          src={meta.src}
          title={meta.title}
          className="finance-help-iframe"
          onLoad={() => syncIframeTheme(theme.mode)}
        />
      </div>
    </div>
  );
}
