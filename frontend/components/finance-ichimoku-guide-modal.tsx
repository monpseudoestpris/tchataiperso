"use client";

import { Activity, BookOpen, CheckSquare, Compass, Layers, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import {
  ICHIMOKU_PRESETS,
  type IchimokuDiagnostic,
  type IchimokuOptions,
  type IchimokuPillarStatus,
  type IchimokuVerdict,
} from "@/lib/indicators-ichimoku";

import styles from "./finance-ichimoku-guide-modal.module.css";

type GuideTab = "live" | "anatomy" | "signals" | "checklist";

function verdictClass(verdict: IchimokuVerdict): string {
  if (verdict === "strong_bull" || verdict === "bull") return styles.verdictBull;
  if (verdict === "strong_bear" || verdict === "bear") return styles.verdictBear;
  return styles.verdictNeutral;
}

function dotClass(status: IchimokuPillarStatus): string {
  if (status === "bull") return styles.dotBull;
  if (status === "bear") return styles.dotBear;
  return styles.dotNeutral;
}

function fmtNum(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return Math.abs(v) >= 100 ? v.toFixed(2) : v.toFixed(3).replace(/0$/, "");
}

function fmtPct(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(1)} %`;
}

export function FinanceIchimokuLiveBanner({
  symbol,
  diagnostic,
  dark,
  onOpenGuide,
}: {
  symbol?: string;
  diagnostic: IchimokuDiagnostic;
  dark: boolean;
  onOpenGuide: () => void;
}) {
  const kumoPillar = diagnostic.pillars.find(p => p.id === "kumo_position");
  const tkPillar = diagnostic.pillars.find(p => p.id === "tk_momentum");
  const chikouPillar = diagnostic.pillars.find(p => p.id === "chikou_filter");

  return (
    <div className={`${styles.banner}${dark ? ` ${styles.bannerDark}` : ""}`}>
      <div className={styles.bannerLeft}>
        <span className={styles.bannerKicker}>
          Ichimoku{symbol ? ` · ${symbol}` : ""}
        </span>

        <span className={`${styles.verdictPill} ${verdictClass(diagnostic.verdict)}`}>
          {diagnostic.verdictLabel}
          {!diagnostic.insufficientData && ` (${diagnostic.bullCount}/5)`}
        </span>

        {!diagnostic.insufficientData && (
          <div className={styles.miniBadges}>
            {kumoPillar && (
              <span className={styles.miniBadge} title={kumoPillar.detail}>
                <span className={`${styles.dot} ${dotClass(kumoPillar.status)}`} />
                {kumoPillar.status === "bull"
                  ? "Prix > Kumo"
                  : kumoPillar.status === "bear"
                    ? "Prix < Kumo"
                    : "Dans Kumo"}
              </span>
            )}
            {tkPillar && (
              <span className={styles.miniBadge} title={tkPillar.detail}>
                <span className={`${styles.dot} ${dotClass(tkPillar.status)}`} />
                {tkPillar.status === "bull"
                  ? "Tenkan > Kijun"
                  : tkPillar.status === "bear"
                    ? "Tenkan < Kijun"
                    : "T = K"}
              </span>
            )}
            {chikouPillar && (
              <span className={styles.miniBadge} title={chikouPillar.detail}>
                <span className={`${styles.dot} ${dotClass(chikouPillar.status)}`} />
                {chikouPillar.status === "bull"
                  ? "Chikou libre ↑"
                  : chikouPillar.status === "bear"
                    ? "Chikou libre ↓"
                    : "Chikou freinée"}
              </span>
            )}
            {diagnostic.futureTwist && (
              <span className={styles.miniBadge}>
                <span
                  className={`${styles.dot} ${
                    diagnostic.futureTwist === "bullish" ? styles.dotBull : styles.dotBear
                  }`}
                />
                Twist {diagnostic.futureTwist === "bullish" ? "haussier" : "baissier"} (+
                {diagnostic.futureTwistBarsAhead}j)
              </span>
            )}
          </div>
        )}
      </div>

      <button type="button" className={styles.guideBtn} onClick={onOpenGuide}>
        <BookOpen size={13} />
        <span>Guide complet Ichimoku</span>
      </button>
    </div>
  );
}

function IchimokuAnatomySvg({ dark }: { dark: boolean }) {
  const axis = dark ? "#334155" : "#cbd5e1";
  const text = dark ? "#cbd5e1" : "#334155";
  const muted = dark ? "#94a3b8" : "#64748b";

  return (
    <div className={styles.svgWrap}>
      <svg
        viewBox="0 0 760 220"
        width="100%"
        height="auto"
        role="img"
        aria-label="Schéma pédagogique des 5 lignes d'Ichimoku Kinko Hyo et du nuage Kumo projeté"
      >
        <line x1="20" y1="45" x2="740" y2="45" stroke={axis} strokeDasharray="3 4" strokeWidth="1" />
        <line x1="20" y1="105" x2="740" y2="105" stroke={axis} strokeDasharray="3 4" strokeWidth="1" />
        <line x1="20" y1="165" x2="740" y2="165" stroke={axis} strokeDasharray="3 4" strokeWidth="1" />

        <line x1="560" y1="18" x2="560" y2="195" stroke={muted} strokeDasharray="4 4" strokeWidth="1.2" />
        <text x="554" y="16" textAnchor="end" fontSize="10.5" fontWeight="700" fill={muted}>
          Dernière bougie (t)
        </text>
        <text x="568" y="16" textAnchor="start" fontSize="10.5" fontWeight="700" fill="#10b981">
          Nuage futur (+26) →
        </text>

        <polygon
          points="150,150 260,135 370,112 480,96 560,88 635,98 665,112 635,124 560,132 480,145 370,155 260,155 150,165"
          fill="rgba(16, 185, 129, 0.22)"
        />
        <polygon
          points="665,112 705,126 740,136 740,114 705,112"
          fill="rgba(244, 63, 94, 0.24)"
        />

        <polyline
          fill="none"
          stroke="#10b981"
          strokeWidth="1.8"
          points="150,150 260,135 370,112 480,96 560,88 635,98 665,112 705,126 740,136"
        />
        <polyline
          fill="none"
          stroke="#f43f5e"
          strokeWidth="1.8"
          points="150,165 260,155 370,155 480,145 560,132 635,124 665,112 705,112 740,114"
        />

        <polyline
          fill="none"
          stroke="#a855f7"
          strokeWidth="2"
          strokeDasharray="5 3"
          points="40,150 110,132 180,114 250,95 320,76 400,56"
        />
        <circle cx="400" cy="56" r="3.5" fill="#a855f7" />

        <polyline
          fill="none"
          stroke="#dc2626"
          strokeWidth="2.2"
          points="110,142 190,126 270,110 350,96 450,96 510,82 560,74"
        />

        <polyline
          fill="none"
          stroke="#2563eb"
          strokeWidth="2"
          points="110,136 190,114 270,96 350,82 430,72 500,62 560,56"
        />

        {[
          { x: 180, o: 122, c: 112, h: 108, l: 128 },
          { x: 230, o: 112, c: 100, h: 96, l: 116 },
          { x: 280, o: 100, c: 88, h: 83, l: 105 },
          { x: 330, o: 88, c: 80, h: 74, l: 93 },
          { x: 380, o: 80, c: 74, h: 68, l: 85 },
          { x: 430, o: 74, c: 64, h: 59, l: 78 },
          { x: 480, o: 64, c: 58, h: 52, l: 69 },
          { x: 530, o: 58, c: 48, h: 42, l: 63 },
          { x: 556, o: 48, c: 44, h: 38, l: 54 },
        ].map(b => (
          <g key={b.x}>
            <line x1={b.x} y1={b.h} x2={b.x} y2={b.l} stroke="#10b981" strokeWidth="1.5" />
            <rect
              x={b.x - 4}
              y={Math.min(b.o, b.c)}
              width="8"
              height={Math.max(4, Math.abs(b.o - b.c))}
              fill="#10b981"
              rx="1.5"
            />
          </g>
        ))}

        <text x="392" y="42" textAnchor="end" fontSize="11" fontWeight="700" fill="#a855f7">
          Chikou (−26) libre ↑
        </text>
        <text x="530" y="34" textAnchor="end" fontSize="11" fontWeight="700" fill="#2563eb">
          Tenkan (9)
        </text>
        <text x="400" y="112" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#dc2626">
          Plat de Kijun (Support)
        </text>
        <text x="315" y="172" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#f43f5e">
          Plat de SSB (Aimant S/R)
        </text>
        <text x="515" y="120" textAnchor="middle" fontSize="11" fontWeight="700" fill="#10b981">
          Kumo vert
        </text>
        <circle cx="665" cy="112" r="4" fill="#f59e0b" />
        <text x="665" y="96" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#f59e0b">
          Kumo Twist
        </text>
        <text x="720" y="152" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#f43f5e">
          Kumo rouge
        </text>
        <text x="24" y="210" fontSize="10.5" fill={text}>
          Lecture rapide : Prix &gt; Tenkan &gt; Kijun &gt; Kumo + Chikou libre = configuration haussière San-Yaku Koten.
        </text>
      </svg>
    </div>
  );
}

const CHECKLIST_ITEMS = [
  {
    id: "cloud",
    label: "1. Tendance de fond (Kumo)",
    detail:
      "Le cours clôture-t-il clairement AU-DESSUS du nuage (pour acheter) ou EN DESSOUS (pour vendre) ? Jamais au milieu du nuage.",
  },
  {
    id: "chikou",
    label: "2. Voie libre sur la Chikou Span (−26)",
    detail:
      "En regardant 26 barres à gauche, la Chikou a-t-elle dépassé les bougies et le nuage, ou bute-t-elle sur un obstacle ?",
  },
  {
    id: "tk",
    label: "3. Momentum Tenkan / Kijun",
    detail:
      "Tenkan est-elle au-dessus de Kijun (hausse) et orientée dans le sens de mon trade ?",
  },
  {
    id: "elastic",
    label: "4. Distance à la Kijun (anti-FOMO)",
    detail:
      "Le prix n'est-il pas trop loin de la Kijun (> 8–10 %) ? Sinon, mieux vaut attendre un repli vers la Tenkan ou la Kijun.",
  },
  {
    id: "flats",
    label: "5. Plats de SSB / Kijun & Kumo futur",
    detail:
      "Y a-t-il un plat horizontal majeur juste devant moi (résistance) ou un Twist du nuage futur qui annonce un ralentissement ?",
  },
] as const;

export function FinanceIchimokuGuideModal({
  open,
  onClose,
  symbol,
  diagnostic,
  currentParams,
  onApplyPreset,
  dark,
}: {
  open: boolean;
  onClose: () => void;
  symbol?: string;
  diagnostic: IchimokuDiagnostic;
  currentParams: IchimokuOptions;
  onApplyPreset: (preset: IchimokuOptions) => void;
  dark: boolean;
}) {
  const [tab, setTab] = useState<GuideTab>("live");
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  const checkedCount = CHECKLIST_ITEMS.filter(item => checkedIds[item.id]).length;

  return createPortal(
    <div
      className={styles.backdrop}
      role="presentation"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Grand guide d'interprétation Ichimoku Kinko Hyo"
        className={`${styles.modal}${dark ? ` ${styles.modalDark}` : ""}`}
      >
        <div className={styles.header}>
          <div className={styles.titleGroup}>
            <span className={styles.kicker}>Guide pédagogique &amp; lecture en direct</span>
            <h2 className={styles.title}>
              Ichimoku Kinko Hyo{symbol ? ` — ${symbol}` : ""}
            </h2>
            <p className={styles.subtitle}>
              « L&apos;équilibre en un coup d&apos;œil » : comprendre les 5 lignes, le nuage projeté (+{currentParams.displacement}) et lire les signaux concrets.
            </p>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Fermer le guide Ichimoku"
          >
            <X size={16} />
          </button>
        </div>

        <div className={styles.tabs} role="tablist" aria-label="Sections du guide Ichimoku">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "live"}
            className={`${styles.tabBtn}${tab === "live" ? ` ${styles.tabBtnActive}` : ""}`}
            onClick={() => setTab("live")}
          >
            <Activity size={14} />
            <span>Lecture en direct</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "anatomy"}
            className={`${styles.tabBtn}${tab === "anatomy" ? ` ${styles.tabBtnActive}` : ""}`}
            onClick={() => setTab("anatomy")}
          >
            <Layers size={14} />
            <span>Les 5 lignes &amp; schéma</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "signals"}
            className={`${styles.tabBtn}${tab === "signals" ? ` ${styles.tabBtnActive}` : ""}`}
            onClick={() => setTab("signals")}
          >
            <Compass size={14} />
            <span>Signaux &amp; Stratégies</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "checklist"}
            className={`${styles.tabBtn}${tab === "checklist" ? ` ${styles.tabBtnActive}` : ""}`}
            onClick={() => setTab("checklist")}
          >
            <CheckSquare size={14} />
            <span>Checklist &amp; Réglages</span>
          </button>
        </div>

        <div className={styles.body}>
          {tab === "live" && (
            <>
              <div className={styles.heroCard}>
                <div className={styles.heroTop}>
                  <span className={`${styles.verdictPill} ${verdictClass(diagnostic.verdict)}`}>
                    {diagnostic.verdictLabel}
                  </span>
                  {!diagnostic.insufficientData && (
                    <span className={styles.scoreTag}>
                      Confluence : {diagnostic.bullCount}/5 haussier · {diagnostic.bearCount}/5 baissier
                    </span>
                  )}
                </div>
                <p className={styles.summaryText}>{diagnostic.summaryText}</p>
              </div>

              {!diagnostic.insufficientData && (
                <>
                  <div>
                    <h3 className={styles.sectionHeading}>Les 5 piliers sur ce titre</h3>
                    <div className={styles.grid2}>
                      {diagnostic.pillars.map(p => (
                        <div key={p.id} className={styles.pillarCard}>
                          <div className={styles.pillarHead}>
                            <span className={styles.pillarLabel}>{p.label}</span>
                            <span className={`${styles.dot} ${dotClass(p.status)}`} />
                          </div>
                          <div className={styles.pillarTitle}>{p.headline}</div>
                          <p className={styles.pillarDetail}>{p.detail}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h3 className={styles.sectionHeading}>Niveaux clés actuels</h3>
                    <div className={styles.levelsGrid}>
                      <div className={styles.levelBox}>
                        <span className={styles.levelName}>Cours actuel</span>
                        <span className={styles.levelVal}>{fmtNum(diagnostic.levels.close)}</span>
                      </div>
                      <div className={styles.levelBox}>
                        <span className={styles.levelName}>
                          <span className={styles.swatch} style={{ background: "#2563eb" }} />
                          Tenkan ({currentParams.tenkanPeriod})
                        </span>
                        <span className={styles.levelVal}>{fmtNum(diagnostic.levels.tenkan)}</span>
                      </div>
                      <div className={styles.levelBox}>
                        <span className={styles.levelName}>
                          <span className={styles.swatch} style={{ background: "#dc2626" }} />
                          Kijun ({currentParams.kijunPeriod})
                        </span>
                        <span className={styles.levelVal}>{fmtNum(diagnostic.levels.kijun)}</span>
                      </div>
                      <div className={styles.levelBox}>
                        <span className={styles.levelName}>
                          <span className={styles.swatch} style={{ background: "#10b981" }} />
                          SSA actuelle
                        </span>
                        <span className={styles.levelVal}>{fmtNum(diagnostic.levels.ssa)}</span>
                      </div>
                      <div className={styles.levelBox}>
                        <span className={styles.levelName}>
                          <span className={styles.swatch} style={{ background: "#f43f5e" }} />
                          SSB actuelle
                        </span>
                        <span className={styles.levelVal}>{fmtNum(diagnostic.levels.ssb)}</span>
                      </div>
                      <div className={styles.levelBox}>
                        <span className={styles.levelName}>Épaisseur Kumo</span>
                        <span className={styles.levelVal}>
                          {diagnostic.levels.cloudThicknessPct != null
                            ? `${diagnostic.levels.cloudThicknessPct.toFixed(1)} %`
                            : "—"}
                        </span>
                      </div>
                      <div className={styles.levelBox}>
                        <span className={styles.levelName}>Écart Prix / Kijun</span>
                        <span className={styles.levelVal}>{fmtPct(diagnostic.levels.kijunDistancePct)}</span>
                      </div>
                      <div className={styles.levelBox}>
                        <span className={styles.levelName}>Plats (Kijun / SSB)</span>
                        <span className={styles.levelVal}>
                          {diagnostic.levels.flatKijunLevel != null || diagnostic.levels.flatSsbLevel != null
                            ? `${fmtNum(diagnostic.levels.flatKijunLevel)} / ${fmtNum(diagnostic.levels.flatSsbLevel)}`
                            : "Aucun"}
                        </span>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {tab === "anatomy" && (
            <>
              <IchimokuAnatomySvg dark={dark} />

              <div className={styles.grid2}>
                <div className={styles.pillarCard}>
                  <div className={styles.pillarHead}>
                    <span className={styles.pillarTitle}>Tenkan-sen (Ligne de conversion)</span>
                    <span className={styles.swatch} style={{ background: "#2563eb" }} />
                  </div>
                  <code className={styles.formula}>(Plus Haut 9 + Plus Bas 9) / 2</code>
                  <p className={styles.pillarDetail}>
                    Reflète l&apos;équilibre <strong>court terme</strong> et la vigueur immédiate du mouvement. En tendance forte, le cours rebondit dessus ; lorsqu&apos;elle s&apos;aplatit, la dynamique s&apos;essouffle.
                  </p>
                </div>

                <div className={styles.pillarCard}>
                  <div className={styles.pillarHead}>
                    <span className={styles.pillarTitle}>Kijun-sen (Ligne de base)</span>
                    <span className={styles.swatch} style={{ background: "#dc2626" }} />
                  </div>
                  <code className={styles.formula}>(Plus Haut 26 + Plus Bas 26) / 2</code>
                  <p className={styles.pillarDetail}>
                    La <strong>colonne vertébrale</strong> d&apos;Ichimoku : équilibre moyen terme, support/résistance majeur et stop suiveur naturel. Un prix trop éloigné de la Kijun finit presque toujours par revenir vers elle (« effet élastique »).
                  </p>
                </div>

                <div className={styles.pillarCard}>
                  <div className={styles.pillarHead}>
                    <span className={styles.pillarTitle}>Senkou Span A (SSA) — Projetée +26</span>
                    <span className={styles.swatch} style={{ background: "#10b981" }} />
                  </div>
                  <code className={styles.formula}>(Tenkan + Kijun) / 2 décalée +26</code>
                  <p className={styles.pillarDetail}>
                    Bordure rapide du nuage. Elle représente l&apos;équilibre court/moyen terme projeté dans le futur et forme le premier amortisseur lors d&apos;un repli sur le Kumo.
                  </p>
                </div>

                <div className={styles.pillarCard}>
                  <div className={styles.pillarHead}>
                    <span className={styles.pillarTitle}>Senkou Span B (SSB) — Projetée +26</span>
                    <span className={styles.swatch} style={{ background: "#f43f5e" }} />
                  </div>
                  <code className={styles.formula}>(Plus Haut 52 + Plus Bas 52) / 2 décalée +26</code>
                  <p className={styles.pillarDetail}>
                    Bordure lente et <strong>niveau le plus puissant du système</strong>. Ses segments horizontaux (« plats de SSB ») sont de véritables murs institutionnels (supports ou résistances) et des aimants de prix.
                  </p>
                </div>

                <div className={styles.pillarCard}>
                  <div className={styles.pillarHead}>
                    <span className={styles.pillarTitle}>Kumo (Le Nuage)</span>
                    <span
                      className={styles.swatch}
                      style={{ background: "linear-gradient(135deg, #10b981 50%, #f43f5e 50%)" }}
                    />
                  </div>
                  <code className={styles.formula}>Zone entre SSA et SSB</code>
                  <p className={styles.pillarDetail}>
                    Vert quand SSA &gt; SSB (biais haussier), rouge quand SSA &lt; SSB (biais baissier). Plus il est <strong>épais</strong>, plus il est difficile à traverser ; plus il est <strong>fin</strong> (ou en <em>Twist</em>), plus un renversement est facile.
                  </p>
                </div>

                <div className={styles.pillarCard}>
                  <div className={styles.pillarHead}>
                    <span className={styles.pillarTitle}>Chikou Span (Ligne retardée −26)</span>
                    <span className={styles.swatch} style={{ background: "#a855f7" }} />
                  </div>
                  <code className={styles.formula}>Clôture actuelle décalée −26</code>
                  <p className={styles.pillarDetail}>
                    Le <strong>filtre de vérité</strong> : elle compare le prix d&apos;aujourd&apos;hui à l&apos;historique d&apos;il y a 26 séances. Tant que la Chikou est bloquée par les anciennes bougies ou l&apos;ancien nuage, le signal reste fragile.
                  </p>
                </div>
              </div>

              <div className={styles.callout}>
                <strong>Pourquoi les nombres 9, 26 et 52 ?</strong> Goichi Hosoda a conçu Ichimoku dans les années 1930–1960 à Tokyo, quand la Bourse ouvrait 6 jours par semaine : <strong>9</strong> = 1 semaine et demie, <strong>26</strong> = 1 mois ouvré, <strong>52</strong> = 2 mois ouvrés. Ces ratios restent la référence mondiale sur actions et indices ; pour les cryptos (24h/24, 7j/7), beaucoup utilisent <strong>20 / 60 / 120 / 30</strong> (disponible en 1 clic dans l&apos;onglet <em>Checklist &amp; Réglages</em>).
              </div>
            </>
          )}

          {tab === "signals" && (
            <>
              <div className={styles.pillarCard}>
                <div className={styles.pillarTitle}>
                  1. Le signal roi : San-Yaku Koten (Haussier) &amp; Gyakuten (Baissier)
                </div>
                <p className={styles.pillarDetail}>
                  En japonais, <em>San-Yaku Koten</em> signifie « les 3 rôles s&apos;améliorent » : c&apos;est la confluence la plus fiable d&apos;Ichimoku lorsque 3 conditions sont réunies simultanément :
                  <strong> (1) Prix &gt; Kumo</strong>, <strong>(2) Tenkan &gt; Kijun</strong> et{" "}
                  <strong>(3) Chikou libre au-dessus des prix et du nuage d&apos;il y a 26 séances</strong>.
                  L&apos;inverse exact (Prix &lt; Kumo + Tenkan &lt; Kijun + Chikou libre en dessous) forme le signal baissier <em>San-Yaku Gyakuten</em>.
                </p>
              </div>

              <div>
                <h3 className={styles.sectionHeading}>2. Matrice de fiabilité des croisements Tenkan / Kijun (TK)</h3>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Position du croisement</th>
                      <th>Tenkan passe AU-DESSUS de Kijun (TK↑)</th>
                      <th>Tenkan passe EN DESSOUS de Kijun (TK↓)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td><strong>Au-dessus du Kumo</strong></td>
                      <td><strong>Signal FORT</strong> (poursuite de tendance haussière validée)</td>
                      <td>Signal <em>Faible</em> (simple respiration ou début d&apos;alerte)</td>
                    </tr>
                    <tr>
                      <td><strong>À l&apos;intérieur du Kumo</strong></td>
                      <td>Signal <em>Neutre</em> (attendre la sortie du nuage)</td>
                      <td>Signal <em>Neutre</em> (zone de turbulences)</td>
                    </tr>
                    <tr>
                      <td><strong>En dessous du Kumo</strong></td>
                      <td>Signal <em>Faible</em> (rebond technique contre-tendance)</td>
                      <td><strong>Signal FORT</strong> (accélération baissière confirmée)</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className={styles.grid2}>
                <div className={styles.pillarCard}>
                  <div className={styles.pillarTitle}>3. Cassure du Kumo (Kumo Breakout)</div>
                  <p className={styles.pillarDetail}>
                    Une clôture franche au-dessus du nuage (marqueur <code>Kumo↑</code>) signale un changement de régime majeur. Elle est encore plus fiable si le nuage futur est vert et que la Chikou est dégagée.
                  </p>
                </div>
                <div className={styles.pillarCard}>
                  <div className={styles.pillarTitle}>4. Rebonds sur Kijun &amp; Effet élastique</div>
                  <p className={styles.pillarDetail}>
                    Dans une tendance établie, les replis sur la <strong>Kijun</strong> (rouge) offrent souvent les meilleurs points d&apos;entrée avec un stop serré juste sous la Kijun ou sous le Kumo. À l&apos;inverse, acheter à +10 % au-dessus de la Kijun expose à un retour brutal.
                  </p>
                </div>
                <div className={styles.pillarCard}>
                  <div className={styles.pillarTitle}>5. Kumo Twist (Changement de couleur futur)</div>
                  <p className={styles.pillarDetail}>
                    Quand SSA croise SSB dans le nuage projeté (+26), le nuage devient ponctuellement très fin : cette date future agit souvent comme un <strong>point d&apos;inflexion temporel</strong> ou une fenêtre où le prix traverse plus facilement le nuage.
                  </p>
                </div>
                <div className={styles.pillarCard}>
                  <div className={styles.pillarTitle}>6. Plats de SSB &amp; Plats de Kijun</div>
                  <p className={styles.pillarDetail}>
                    Contrairement aux moyennes mobiles, Ichimoku trace des <strong>paliers parfaitement horizontaux</strong> (50 % d&apos;un range sur 26 ou 52 barres). Un long plat de SSB attire le prix comme un aimant et bloque souvent les rebonds au centime près.
                  </p>
                </div>
              </div>
            </>
          )}

          {tab === "checklist" && (
            <>
              <div>
                <h3 className={styles.sectionHeading}>
                  Checklist avant décision ({checkedCount}/{CHECKLIST_ITEMS.length} vérifiés)
                </h3>
                <div className={styles.checklist}>
                  {CHECKLIST_ITEMS.map(item => {
                    const checked = Boolean(checkedIds[item.id]);
                    return (
                      <label
                        key={item.id}
                        className={`${styles.checkRow}${checked ? ` ${styles.checkRowChecked}` : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setCheckedIds(prev => ({ ...prev, [item.id]: !prev[item.id] }))
                          }
                        />
                        <div>
                          <strong>{item.label}</strong>
                          <div className={styles.pillarDetail}>{item.detail}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <h3 className={styles.sectionHeading}>Les 5 pièges classiques à éviter</h3>
                <ul className={styles.pitfallList}>
                  <li>
                    <strong>Trader à l&apos;intérieur du nuage :</strong> le Kumo est une zone d&apos;équilibre où acheteurs et vendeurs se neutralisent — les faux signaux y sont très fréquents.
                  </li>
                  <li>
                    <strong>Oublier la Chikou Span :</strong> un beau breakout de prix échoue souvent si la Chikou vient heurter de plein fouet une grosse bougie ou un plat de SSB d&apos;il y a 26 séances.
                  </li>
                  <li>
                    <strong>Courir après le prix (FOMO) :</strong> plus le cours s&apos;éloigne de la Kijun, plus l&apos;effet élastique augmente le risque d&apos;un repli douloureux.
                  </li>
                  <li>
                    <strong>Ignorer l&apos;unité de temps supérieure :</strong> un signal haussier en <em>Jour</em> qui tape sous un nuage baissier en <em>Semaine</em> a peu de marge de progression.
                  </li>
                  <li>
                    <strong>Confondre Ichimoku avec une moyenne mobile :</strong> ce sont des <em>points médians (Haut+Bas)/2</em> — les plats horizontaux sont une information précieuse, pas un défaut.
                  </li>
                </ul>
              </div>

              <div>
                <h3 className={styles.sectionHeading}>Préréglages en 1 clic (appliqués sur le graphique)</h3>
                <div className={styles.presetsRow}>
                  {ICHIMOKU_PRESETS.map(preset => {
                    const isActive =
                      currentParams.tenkanPeriod === preset.params.tenkanPeriod &&
                      currentParams.kijunPeriod === preset.params.kijunPeriod &&
                      currentParams.senkouBPeriod === preset.params.senkouBPeriod &&
                      currentParams.displacement === preset.params.displacement;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`${styles.presetBtn}${isActive ? ` ${styles.presetBtnActive}` : ""}`}
                        onClick={() => onApplyPreset(preset.params)}
                      >
                        <span className={styles.presetTitle}>
                          {preset.label} {isActive ? "✓" : ""}
                        </span>
                        <span className={styles.presetSub}>{preset.subtitle}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
