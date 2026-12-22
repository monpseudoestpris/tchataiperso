"use client";

import { AlertTriangle, CheckCircle2, RotateCcw, Sparkles } from "lucide-react";
import { useState } from "react";
import { normalizeHex } from "@/lib/miniature-paint-color";
import styles from "./miniature-paint-modal.module.css";

type NmmMetalId = "steel" | "gold" | "bronze" | "verdigris" | "dark_steel";
type NmmModelId = "blade" | "shield" | "pauldron" | "cylinder" | "axe" | "helmet";

const NMM_PALETTES: Record<
  NmmMetalId,
  {
    label: string;
    stops: [string, string, string, string, string];
    recipe: string;
  }
> = {
  steel: {
    label: "Acier / Fer",
    stops: ["#161922", "#3A4659", "#77889E", "#C6D3E3", "#FAFBFD"],
    recipe: "Noir bleuté → Gris acier → Gris clair → Blanc pur en filet d'arête",
  },
  gold: {
    label: "Or Héroïque",
    stops: ["#2E190C", "#7B4514", "#C98924", "#F2C956", "#FFF8DC"],
    recipe: "Terre d'ombre → Ocre brun → Jaune doré → Ivoire/Blanc en point focal",
  },
  bronze: {
    label: "Bronze / Cuivre",
    stops: ["#241410", "#633224", "#A95B38", "#DE9566", "#FBE4D2"],
    recipe: "Ombre brûlée → Terre de Sienne → Cuivre clair → Chair pâle / Ivoire",
  },
  verdigris: {
    label: "Cuivre Patiné",
    stops: ["#182524", "#3E5D55", "#9B5939", "#D7956C", "#F6E5D6"],
    recipe: "Vert-de-gris sombre dans les creux → Cuivre chaud → Reflet ivoire",
  },
  dark_steel: {
    label: "Armure Sombre",
    stops: ["#0E1117", "#232B38", "#4A596E", "#9CB0C9", "#F0F5FA"],
    recipe: "Noir profond très étendu → Transitions courtes bleu-gris → Éclat blanc vif",
  },
};

const NMM_MODELS: ReadonlyArray<{
  id: NmmModelId;
  label: string;
  tip: string;
}> = [
  {
    id: "blade",
    label: "Lame d'épée",
    tip: "Sur une lame à double tranchant, inversez toujours le contraste de part et d'autre de l'arête centrale : quand le haut passe au blanc, le bas passe au noir.",
  },
  {
    id: "shield",
    label: "Bouclier bombé",
    tip: "Le bouclier se lit comme un grand plan courbe : placez un reflet principal diagonal, une bande d'ombre profonde juste à côté, et un rebond secondaire du sol en bas.",
  },
  {
    id: "pauldron",
    label: "Épaulière",
    tip: "Une épaulière suit la logique d'une demi-sphère : point de lumière max vers le haut-avant, anneau d'ombre en croissant et filet blanc pur sur la bordure biseautée.",
  },
  {
    id: "cylinder",
    label: "Cylindre / Brassard",
    tip: "Sur un tube (canon, brassard, jambe d'armure), les reflets sont des bandes verticales nettes : principal large vers la lumière + rebond secondaire fin à l'opposé.",
  },
  {
    id: "axe",
    label: "Hache de bataille",
    tip: "Le tranchant courbe capte une ligne de lumière intense en croissant, tandis que le plat de la lame alterne ombre profonde et reflet du ciel.",
  },
  {
    id: "helmet",
    label: "Casque / Heaume",
    tip: "Sur un casque, concentrez le blanc pur sur le dôme frontal, le nasal et le bord de la visière pour attirer immédiatement le regard sur la tête de la figurine.",
  },
];

const STOP_LABELS = ["Ombre 1", "Sombre 2", "Médian 3", "Clair 4", "Reflet 5"];

export function MiniaturePaintEffectsTab() {
  const [nmmMetal, setNmmMetal] = useState<NmmMetalId>("gold");
  const [nmmModel, setNmmModel] = useState<NmmModelId>("blade");
  const [nmmShift, setNmmShift] = useState<number>(0);
  const [customStops, setCustomStops] = useState<Partial<Record<number, string>>>({});

  const basePalette = NMM_PALETTES[nmmMetal];
  const stops: [string, string, string, string, string] = [
    customStops[0] ?? basePalette.stops[0],
    customStops[1] ?? basePalette.stops[1],
    customStops[2] ?? basePalette.stops[2],
    customStops[3] ?? basePalette.stops[3],
    customStops[4] ?? basePalette.stops[4],
  ];

  const modelMeta = NMM_MODELS.find((m) => m.id === nmmModel) ?? NMM_MODELS[0];
  const shiftPct = Math.round(50 + nmmShift * 0.45);
  const hasCustomStops = Object.entries(customStops).length > 0;

  return (
    <div className={styles.splitGridWideLeft}>
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>
            <Sparkles size={16} />
            NMM (Métal Non-Métallique) — {basePalette.label}
          </h3>
          {hasCustomStops && (
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() => setCustomStops({})}
            >
              <RotateCcw size={13} />
              Réinitialiser les teintes
            </button>
          )}
        </div>

        {/* Sélecteur des 6 modèles NMM */}
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className={styles.presetLabel}>Choisir un modèle de pièce métallique</span>
          <div className={styles.pillRow} role="tablist" aria-label="Modèles NMM">
            {NMM_MODELS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={nmmModel === m.id}
                className={styles.pillBtn}
                data-active={nmmModel === m.id}
                onClick={() => setNmmModel(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* Sélecteur des 5 métaux */}
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className={styles.presetLabel}>Type de métal</span>
          <div className={styles.segmented}>
            {(Object.entries(NMM_PALETTES) as Array<[NmmMetalId, (typeof NMM_PALETTES)[NmmMetalId]]>).map(
              ([id, pal]) => (
                <button
                  key={id}
                  type="button"
                  className={styles.segBtn}
                  data-active={nmmMetal === id}
                  onClick={() => {
                    setNmmMetal(id);
                    setCustomStops({});
                  }}
                >
                  {pal.label}
                </button>
              ),
            )}
          </div>
        </div>

        {/* Scène SVG interactive du modèle choisi */}
        <div className={styles.effectDemoStage}>
          <svg
            viewBox="0 0 400 220"
            width="100%"
            style={{ maxWidth: 440 }}
            role="img"
            aria-label={`Exemple NMM sur ${modelMeta.label}`}
          >
            <defs>
              <linearGradient id="nmmMain" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor={stops[1]} />
                <stop offset={`${Math.max(8, shiftPct - 26)}%`} stopColor={stops[0]} />
                <stop offset={`${Math.max(16, shiftPct - 6)}%`} stopColor={stops[3]} />
                <stop offset={`${shiftPct}%`} stopColor={stops[4]} />
                <stop offset={`${Math.min(88, shiftPct + 16)}%`} stopColor={stops[1]} />
                <stop offset="100%" stopColor={stops[2]} />
              </linearGradient>
              <linearGradient id="nmmInv" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor={stops[3]} />
                <stop offset={`${Math.max(12, shiftPct - 22)}%`} stopColor={stops[4]} />
                <stop offset={`${Math.max(22, shiftPct - 4)}%`} stopColor={stops[0]} />
                <stop offset={`${Math.min(84, shiftPct + 14)}%`} stopColor={stops[1]} />
                <stop offset="100%" stopColor={stops[3]} />
              </linearGradient>
              <linearGradient id="nmmDiag" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={stops[2]} />
                <stop offset={`${Math.max(14, shiftPct - 22)}%`} stopColor={stops[4]} />
                <stop offset={`${Math.max(26, shiftPct - 2)}%`} stopColor={stops[0]} />
                <stop offset={`${Math.min(84, shiftPct + 20)}%`} stopColor={stops[1]} />
                <stop offset="100%" stopColor={stops[3]} />
              </linearGradient>
              <radialGradient
                id="nmmDome"
                cx={`${clampPct(38 + nmmShift * 0.45)}%`}
                cy="30%"
                r="68%"
              >
                <stop offset="0%" stopColor={stops[4]} />
                <stop offset="22%" stopColor={stops[3]} />
                <stop offset="52%" stopColor={stops[1]} />
                <stop offset="76%" stopColor={stops[0]} />
                <stop offset="94%" stopColor={stops[2]} />
                <stop offset="100%" stopColor={stops[1]} />
              </radialGradient>
            </defs>

            {nmmModel === "blade" && (
              <g>
                {/* Garde & Pommeau */}
                <rect x="24" y="102" width="38" height="16" rx="4" fill={stops[1]} stroke={stops[3]} strokeWidth="1.2" />
                <rect x="60" y="64" width="14" height="92" rx="5" fill="url(#nmmDiag)" stroke={stops[4]} strokeWidth="1.2" />
                {/* Lame double biseau */}
                <polygon points="74,88 332,76 378,110 332,110 74,110" fill="url(#nmmMain)" />
                <polygon points="74,110 332,110 378,110 332,144 74,132" fill="url(#nmmInv)" />
                <line x1="74" y1="110" x2="376" y2="110" stroke={stops[4]} strokeWidth="2.2" />
                <polyline points="74,88 332,76 378,110 332,144 74,132" fill="none" stroke={stops[4]} strokeWidth="1.2" opacity="0.85" />
              </g>
            )}

            {nmmModel === "shield" && (
              <g>
                <path
                  d="M126 24 L274 24 L268 124 Q264 176 200 202 Q136 176 132 124 Z"
                  fill="url(#nmmDiag)"
                  stroke={stops[4]}
                  strokeWidth="4"
                />
                <path
                  d="M140 38 L260 38 L255 120 Q251 162 200 184 Q149 162 145 120 Z"
                  fill="none"
                  stroke={stops[0]}
                  strokeWidth="3"
                />
                {/* Bossage central */}
                <circle cx="200" cy="104" r="28" fill="url(#nmmDome)" stroke={stops[4]} strokeWidth="2" />
              </g>
            )}

            {nmmModel === "pauldron" && (
              <g>
                {/* Bordure épaisse d'épaulière */}
                <path
                  d="M92 162 C92 64 140 28 200 28 C260 28 308 64 308 162 L292 184 C240 166 160 166 108 184 Z"
                  fill="url(#nmmMain)"
                  stroke={stops[4]}
                  strokeWidth="2.5"
                />
                {/* Dôme principal */}
                <path
                  d="M110 156 C110 78 148 44 200 44 C252 44 290 78 290 156 C244 142 156 142 110 156 Z"
                  fill="url(#nmmDome)"
                  stroke={stops[0]}
                  strokeWidth="2.5"
                />
                {/* Rivets lumineux */}
                <circle cx="122" cy="166" r="5" fill={stops[4]} stroke={stops[0]} strokeWidth="1.5" />
                <circle cx="200" cy="158" r="5" fill={stops[4]} stroke={stops[0]} strokeWidth="1.5" />
                <circle cx="278" cy="166" r="5" fill={stops[4]} stroke={stops[0]} strokeWidth="1.5" />
              </g>
            )}

            {nmmModel === "cylinder" && (
              <g>
                <rect x="44" y="60" width="312" height="98" rx="18" fill="url(#nmmMain)" stroke={stops[4]} strokeWidth="2" />
                {/* Anneaux de renfort */}
                <rect x="74" y="54" width="18" height="110" rx="5" fill="url(#nmmInv)" stroke={stops[4]} strokeWidth="1.4" />
                <rect x="308" y="54" width="18" height="110" rx="5" fill="url(#nmmInv)" stroke={stops[4]} strokeWidth="1.4" />
              </g>
            )}

            {nmmModel === "axe" && (
              <g>
                {/* Manche bois sombre */}
                <rect x="188" y="24" width="20" height="176" rx="6" fill="#463022" stroke="#241710" strokeWidth="1.5" />
                {/* Douille */}
                <rect x="180" y="52" width="36" height="44" rx="6" fill="url(#nmmMain)" stroke={stops[4]} strokeWidth="1.5" />
                {/* Fer de hache gauche & droite */}
                <path
                  d="M216 58 Q284 44 320 26 Q336 74 316 126 Q280 102 216 92 Z"
                  fill="url(#nmmDiag)"
                  stroke={stops[4]}
                  strokeWidth="2.4"
                />
                <path
                  d="M180 62 Q132 54 102 42 Q94 74 106 110 Q136 96 180 90 Z"
                  fill="url(#nmmInv)"
                  stroke={stops[4]}
                  strokeWidth="2"
                />
              </g>
            )}

            {nmmModel === "helmet" && (
              <g>
                {/* Dôme du heaume */}
                <path
                  d="M126 116 C126 48 158 24 200 24 C242 24 274 48 274 116 L264 190 L200 202 L136 190 Z"
                  fill="url(#nmmDome)"
                  stroke={stops[4]}
                  strokeWidth="2.2"
                />
                {/* Fente de visière noire */}
                <rect x="148" y="112" width="104" height="12" rx="4" fill="#0d0e11" stroke={stops[4]} strokeWidth="1.5" />
                {/* Nasal métallique central */}
                <rect x="192" y="42" width="16" height="148" rx="4" fill="url(#nmmInv)" stroke={stops[4]} strokeWidth="1.8" />
                {/* Aérations */}
                <line x1="154" y1="146" x2="180" y2="146" stroke="#0d0e11" strokeWidth="3.5" strokeLinecap="round" />
                <line x1="154" y1="160" x2="180" y2="160" stroke="#0d0e11" strokeWidth="3.5" strokeLinecap="round" />
                <line x1="220" y1="146" x2="246" y2="146" stroke="#0d0e11" strokeWidth="3.5" strokeLinecap="round" />
                <line x1="220" y1="160" x2="246" y2="160" stroke="#0d0e11" strokeWidth="3.5" strokeLinecap="round" />
              </g>
            )}
          </svg>

          <label className={styles.sliderRow} style={{ width: "100%" }}>
            <span className={styles.sliderLabelRow} style={{ color: "#e5e0d5" }}>
              <span>Angle du reflet lumineux</span>
              <span className={styles.monoValue} style={{ color: "#faf9f6" }}>{nmmShift}°</span>
            </span>
            <input
              type="range"
              min={-40}
              max={40}
              value={nmmShift}
              className={styles.rangeInput}
              onChange={(e) => setNmmShift(Number(e.target.value))}
            />
          </label>
        </div>

        {/* 5 paliers NMM directement éditables au clic */}
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className={styles.presetLabel}>Cliquez sur un palier pour personnaliser sa couleur</span>
          <div className={styles.zoneLegendGrid}>
            {stops.map((hex, idx) => (
              <label
                key={`stop-${idx}`}
                className={styles.zoneChip}
                style={{ cursor: "pointer", position: "relative" }}
                title={`Modifier ${STOP_LABELS[idx]} (${hex})`}
              >
                <div className={styles.zoneSwatch} style={{ background: hex, height: 36, position: "relative" }}>
                  <input
                    type="color"
                    className={styles.colorPickerInput}
                    value={hex}
                    aria-label={`Modifier ${STOP_LABELS[idx]}`}
                    onChange={(e) =>
                      setCustomStops((prev) => ({
                        ...prev,
                        [idx]: normalizeHex(e.target.value),
                      }))
                    }
                  />
                </div>
                <span className={styles.zoneText}>
                  {STOP_LABELS[idx]}
                  <br />
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.66rem", opacity: 0.78 }}>
                    {hex}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </div>
      </section>

      <section className={styles.card}>
        <h3 className={styles.cardTitle}>Guide NMM — {modelMeta.label}</h3>
        <div className={styles.tipBanner}>
          <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2, color: "var(--accent-primary)" }} />
          <span>{modelMeta.tip}</span>
        </div>

        <p className={styles.cardHint}>
          <strong>Recette {basePalette.label} :</strong> {basePalette.recipe}.
        </p>

        <ol className={styles.stepList}>
          <li><strong>Contraste extrême :</strong> allez du presque noir jusqu&apos;au blanc pur sur chaque surface métallique.</li>
          <li><strong>Transitions courtes :</strong> le métal passe vite de l&apos;ombre au reflet (sur quelques millimètres).</li>
          <li><strong>Rebond secondaire :</strong> ajoutez un petit reflet médian côté ombre pour simuler la lumière du sol.</li>
          <li><strong>Arêtes au blanc pur :</strong> un filet très fin sur chaque arête saillante et chaque rivet vend immédiatement l&apos;effet métal.</li>
        </ol>

        <div className={styles.warnBanner}>
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            <strong>Piège classique :</strong> si votre NMM ressemble à de la pierre grise ou du jaune mat, élargissez les zones d&apos;ombre profonde et affinez la bande de blanc pur.
          </span>
        </div>
      </section>
    </div>
  );
}

function clampPct(v: number): number {
  return Math.max(15, Math.min(85, Math.round(v)));
}
