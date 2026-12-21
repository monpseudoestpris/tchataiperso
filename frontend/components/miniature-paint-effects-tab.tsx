"use client";

import { AlertTriangle, Brush, CheckCircle2, Droplets, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { computeHueShiftedRamp, contrastInkForHex } from "@/lib/miniature-paint-color";
import styles from "./miniature-paint-modal.module.css";

export interface MiniaturePaintEffectsTabProps {
  activeHex: string;
}

type EffectId = "nmm" | "glaze" | "wash" | "edge";
type NmmMetalId = "steel" | "gold" | "bronze";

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
};

export function MiniaturePaintEffectsTab({ activeHex }: MiniaturePaintEffectsTabProps) {
  const [effectId, setEffectId] = useState<EffectId>("nmm");
  const [nmmMetal, setNmmMetal] = useState<NmmMetalId>("gold");
  const [nmmShift, setNmmShift] = useState<number>(0);
  const [glazeCoats, setGlazeCoats] = useState<number>(3);
  const [washIntensity, setWashIntensity] = useState<number>(75);
  const [edgeStrength, setEdgeStrength] = useState<number>(80);

  const ramp = useMemo(
    () => computeHueShiftedRamp(activeHex, "warm_zenithal"),
    [activeHex],
  );
  const shadowHex = ramp.steps[0]?.shiftedHex ?? "#1E1B2E";
  const midHex = ramp.steps[2]?.shiftedHex ?? activeHex;
  const lightHex = ramp.steps[4]?.shiftedHex ?? "#F5EFE0";

  const nmm = NMM_PALETTES[nmmMetal];
  const shiftPct = Math.round(50 + nmmShift * 0.45);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Sélecteur des 4 effets */}
      <div className={styles.pillRow} role="tablist" aria-label="Techniques de peinture">
        {[
          { id: "nmm" as const, label: "NMM · Métal non-métallique" },
          { id: "glaze" as const, label: "Glacis · Transitions fondues" },
          { id: "wash" as const, label: "Lavis · Ombres dans les creux" },
          { id: "edge" as const, label: "Brossage à sec & Arêtes" },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={effectId === item.id}
            className={styles.pillBtn}
            data-active={effectId === item.id}
            onClick={() => setEffectId(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* 1. NMM */}
      {effectId === "nmm" && (
        <div className={styles.splitGrid}>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>
                <Sparkles size={16} />
                Démo NMM — {nmm.label}
              </h3>
              <div className={styles.segmented}>
                {(["steel", "gold", "bronze"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={styles.segBtn}
                    data-active={nmmMetal === m}
                    onClick={() => setNmmMetal(m)}
                  >
                    {NMM_PALETTES[m].label.split(" ")[0]}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.effectDemoStage}>
              <svg viewBox="0 0 360 190" width="100%" style={{ maxWidth: 380 }} role="img" aria-label="Exemple NMM sur lame et cylindre">
                <defs>
                  {/* Face supérieure de lame : contraste brutal ombre -> blanc -> rebond secondaire */}
                  <linearGradient id="nmmBladeTop" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor={nmm.stops[1]} />
                    <stop offset={`${Math.max(10, shiftPct - 26)}%`} stopColor={nmm.stops[0]} />
                    <stop offset={`${Math.max(18, shiftPct - 6)}%`} stopColor={nmm.stops[3]} />
                    <stop offset={`${shiftPct}%`} stopColor={nmm.stops[4]} />
                    <stop offset={`${Math.min(88, shiftPct + 16)}%`} stopColor={nmm.stops[1]} />
                    <stop offset="100%" stopColor={nmm.stops[2]} />
                  </linearGradient>
                  {/* Face inférieure inversée (règle d'or du NMM sur arête centrale !) */}
                  <linearGradient id="nmmBladeBot" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor={nmm.stops[3]} />
                    <stop offset={`${Math.max(12, shiftPct - 22)}%`} stopColor={nmm.stops[4]} />
                    <stop offset={`${Math.max(22, shiftPct - 4)}%`} stopColor={nmm.stops[0]} />
                    <stop offset={`${Math.min(84, shiftPct + 14)}%`} stopColor={nmm.stops[1]} />
                    <stop offset="100%" stopColor={nmm.stops[3]} />
                  </linearGradient>
                  {/* Cylindre NMM avec double rebond */}
                  <linearGradient id="nmmCyl" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor={nmm.stops[1]} />
                    <stop offset="18%" stopColor={nmm.stops[0]} />
                    <stop offset={`${Math.max(28, shiftPct - 8)}%`} stopColor={nmm.stops[3]} />
                    <stop offset={`${Math.min(72, shiftPct + 2)}%`} stopColor={nmm.stops[4]} />
                    <stop offset="80%" stopColor={nmm.stops[0]} />
                    <stop offset="93%" stopColor={nmm.stops[2]} />
                    <stop offset="100%" stopColor={nmm.stops[1]} />
                  </linearGradient>
                </defs>

                {/* Lame d'épée à arête centrale */}
                <text x="18" y="22" fill="#d6d0c5" fontSize="11" fontWeight="600">
                  Lame (contrastes inversés de part et d&apos;autre de l&apos;arête)
                </text>
                <polygon points="24,58 296,42 338,62 296,62 24,62" fill="url(#nmmBladeTop)" />
                <polygon points="24,62 296,62 338,62 296,82 24,66" fill="url(#nmmBladeBot)" />
                {/* Filet blanc pur sur l'arête centrale */}
                <line x1="24" y1="62" x2="336" y2="62" stroke={nmm.stops[4]} strokeWidth="1.6" opacity="0.92" />

                {/* Cylindre / Brassard */}
                <text x="18" y="116" fill="#d6d0c5" fontSize="11" fontWeight="600">
                  Cylindre / Armure (reflet principal + reflet secondaire)
                </text>
                <rect x="24" y="128" width="312" height="44" rx="12" fill="url(#nmmCyl)" stroke="rgba(255,255,255,0.22)" />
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

            <div className={styles.zoneLegendGrid}>
              {nmm.stops.map((hex, i) => (
                <div key={hex} className={styles.zoneChip}>
                  <div className={styles.zoneSwatch} style={{ background: hex }} />
                  <span className={styles.zoneText}>
                    {["Ombre 1", "Sombre 2", "Médian 3", "Clair 4", "Reflet 5"][i]}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className={styles.card}>
            <h3 className={styles.cardTitle}>Comment réussir un NMM crédible</h3>
            <p className={styles.cardHint}>
              Le secret du NMM n&apos;est pas la peinture métallique : c&apos;est le{" "}
              <strong>contraste extrême</strong> (presque noir juste à côté du blanc pur) et le{" "}
              <strong>placement des reflets</strong>.
            </p>
            <div className={styles.tipBanner}>
              <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2, color: "var(--accent-primary)" }} />
              <span><strong>Palette :</strong> {nmm.recipe}.</span>
            </div>
            <ol className={styles.stepList}>
              <li><strong>Inversion sur les arêtes :</strong> sur une lame, quand la face du haut passe au clair, la face du bas passe au sombre en vis-à-vis.</li>
              <li><strong>Règle du rebond secondaire :</strong> ajoutez toujours un petit reflet moins lumineux (niveau 3) sur le côté opposé au reflet principal pour simuler le sol/ciel.</li>
              <li><strong>Transitions courtes :</strong> contrairement au tissu, un métal passe très vite du sombre au clair (sur 2–3 mm).</li>
              <li><strong>Filet blanc final :</strong> un trait ultra-fin blanc pur sur toutes les arêtes saillantes vend immédiatement l&apos;illusion métallique.</li>
            </ol>
            <div className={styles.warnBanner}>
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span><strong>Piège classique :</strong> si votre NMM ressemble à de la pierre grise ou du jaune mat, c&apos;est que vos ombres ne sont pas assez noires ou que la bande lumineuse est trop large.</span>
            </div>
          </section>
        </div>
      )}

      {/* 2. GLACIS */}
      {effectId === "glaze" && (
        <div className={styles.splitGrid}>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>
                <Droplets size={16} />
                Simulateur de Glacis (0 → 5 couches)
              </h3>
              <span className={styles.ratioBadge}>Dilution 1:4 à 1:8</span>
            </div>

            <div className={styles.effectDemoStage}>
              <svg viewBox="0 0 360 165" width="100%" style={{ maxWidth: 380 }} role="img" aria-label="Simulation de couches de glacis">
                {/* Base brutale en 2 paliers (avant glacis) */}
                <rect x="20" y="24" width="160" height="82" rx="8" fill={shadowHex} />
                <rect x="176" y="24" width="164" height="82" rx="8" fill={lightHex} />

                {/* Couches successives de glacis translucides centrées sur la jonction */}
                {Array.from({ length: glazeCoats }, (_, idx) => {
                  const spread = 34 + idx * 24;
                  return (
                    <rect
                      key={`coat-${idx}`}
                      x={180 - spread / 2}
                      y="24"
                      width={spread}
                      height="82"
                      rx="6"
                      fill={midHex}
                      opacity={0.22}
                    />
                  );
                })}

                {/* Flèche du sens du coup de pinceau */}
                <line x1="80" y1="132" x2="270" y2="132" stroke="#f4f1ea" strokeWidth="2.5" />
                <polygon points="278,132 266,125 266,139" fill="#f4f1ea" />
                <text x="180" y="152" textAnchor="middle" fill="#d6d0c5" fontSize="11">
                  Tirez toujours le pinceau vers la zone où vous voulez le plus de pigment
                </text>
              </svg>

              <label className={styles.sliderRow} style={{ width: "100%" }}>
                <span className={styles.sliderLabelRow} style={{ color: "#e5e0d5" }}>
                  <span>Nombre de passages de glacis (teinte {midHex})</span>
                  <span className={styles.monoValue} style={{ color: "#faf9f6" }}>
                    {glazeCoats} couche{glazeCoats > 1 ? "s" : ""}
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={5}
                  value={glazeCoats}
                  className={styles.rangeInput}
                  onChange={(e) => setGlazeCoats(Number(e.target.value))}
                />
              </label>
            </div>
          </section>

          <section className={styles.card}>
            <h3 className={styles.cardTitle}>Maîtriser le Glacis (Glaze)</h3>
            <p className={styles.cardHint}>
              Un glacis est un voile quasi transparent qui <strong>teinte sans couvrir</strong>.
              Il sert à fondre deux paliers ou à injecter une nuance (Hue Shifting / OSL).
            </p>
            <ol className={styles.stepList}>
              <li><strong>Consistance « eau colorée » :</strong> 1 part de peinture pour 4 à 8 parts d&apos;eau ou de médium à glacer.</li>
              <li><strong>Décharge obligatoire sur essuie-tout :</strong> touchez brièvement un papier absorbant avant de poser le pinceau sur la figurine — la surface doit juste briller légèrement, sans flaque.</li>
              <li><strong>Point d&apos;arrêt du pinceau :</strong> le pigment se dépose là où vous <em>levez</em> le pinceau. Terminez toujours votre geste dans la zone cible.</li>
              <li><strong>Patience entre couches :</strong> attendez 15–20 s que la couche soit sèche avant de repasser, sinon vous arrachez le pigment précédent.</li>
            </ol>
            <div className={styles.warnBanner}>
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span><strong>Piège classique :</strong> si la peinture coule dans les creux, votre pinceau est trop chargé (vous faites un lavis, pas un glacis).</span>
            </div>
          </section>
        </div>
      )}

      {/* 3. LAVIS */}
      {effectId === "wash" && (
        <div className={styles.splitGrid}>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>
                <Droplets size={16} />
                Simulateur de Lavis (Wash / Shade)
              </h3>
              <span className={styles.ratioBadge}>Capillarité creux</span>
            </div>

            <div className={styles.effectDemoStage}>
              <svg viewBox="0 0 360 165" width="100%" style={{ maxWidth: 380 }} role="img" aria-label="Effet du lavis sur reliefs et creux">
                {/* Plaques d'armure en relief */}
                {[0, 1, 2, 3].map((row) => (
                  <g key={`plate-${row}`}>
                    <rect
                      x="26"
                      y={20 + row * 34}
                      width="308"
                      height="26"
                      rx="6"
                      fill={activeHex}
                    />
                    {/* Légère teinte de surface */}
                    <rect
                      x="26"
                      y={20 + row * 34}
                      width="308"
                      height="26"
                      rx="6"
                      fill={shadowHex}
                      opacity={(washIntensity / 100) * 0.22}
                    />
                    {/* Accumulation dans le creux entre plaques */}
                    <rect
                      x="26"
                      y={42 + row * 34}
                      width="308"
                      height="8"
                      rx="3"
                      fill={shadowHex}
                      opacity={(washIntensity / 100) * 0.92}
                    />
                    {/* Rivets */}
                    <circle cx="46" cy={33 + row * 34} r="5" fill={activeHex} stroke={shadowHex} strokeWidth={1 + (washIntensity / 100) * 2.4} />
                    <circle cx="314" cy={33 + row * 34} r="5" fill={activeHex} stroke={shadowHex} strokeWidth={1 + (washIntensity / 100) * 2.4} />
                  </g>
                ))}
              </svg>

              <label className={styles.sliderRow} style={{ width: "100%" }}>
                <span className={styles.sliderLabelRow} style={{ color: "#e5e0d5" }}>
                  <span>Intensité du lavis ({shadowHex})</span>
                  <span className={styles.monoValue} style={{ color: "#faf9f6" }}>{washIntensity} %</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={washIntensity}
                  className={styles.rangeInput}
                  onChange={(e) => setWashIntensity(Number(e.target.value))}
                />
              </label>
            </div>
          </section>

          <section className={styles.card}>
            <h3 className={styles.cardTitle}>Maîtriser le Lavis (Wash / Shade)</h3>
            <p className={styles.cardHint}>
              Le lavis exploite la tension de surface pour glisser automatiquement dans les creux
              (cottes de mailles, rivets, plis, fourrure) et créer instantanément de la profondeur.
            </p>
            <ol className={styles.stepList}>
              <li><strong>Lavis ciblé (Pin Wash) sur armures lisses :</strong> déposez le lavis uniquement dans les rainures au pinceau fin au lieu de badigeonner toute la plaque.</li>
              <li><strong>Contrôle des flaques :</strong> rincez et essorez votre pinceau pour « aspirer » tout excès qui stagne sur une surface plate avant qu&apos;il ne sèche.</li>
              <li><strong>Lavis coloré &gt; Noir pur :</strong> utilisez un lavis brun/violet/bleu foncé assorti à votre teinte pour des ombres vivantes.</li>
              <li><strong>Reprise de base :</strong> une fois sec, repassez la couleur de base sur les zones planes pour nettoyer le rendu.</li>
            </ol>
            <div className={styles.warnBanner}>
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span><strong>Piège des auréoles (coffee staining) :</strong> ne retouchez jamais un lavis à moitié sec — laissez sécher complètement (15–20 min).</span>
            </div>
          </section>
        </div>
      )}

      {/* 4. BROSSAGE & ARÊTES */}
      {effectId === "edge" && (
        <div className={styles.splitGrid}>
          <section className={styles.card}>
            <div className={styles.cardHeader}>
              <h3 className={styles.cardTitle}>
                <Brush size={16} />
                Éclaircissement d&apos;arêtes & Brossage à sec
              </h3>
              <span className={styles.ratioBadge}>Angle 45°</span>
            </div>

            <div className={styles.effectDemoStage}>
              <svg viewBox="0 0 360 165" width="100%" style={{ maxWidth: 380 }} role="img" aria-label="Éclaircissement d'arêtes sur plaque blindée">
                <polygon points="50,34 310,34 290,136 70,136" fill={activeHex} stroke={shadowHex} strokeWidth="2" />
                {/* Arête supérieure éclaircie au plat du pinceau */}
                <polyline
                  points="70,136 50,34 310,34 290,136"
                  fill="none"
                  stroke={lightHex}
                  strokeWidth={1 + (edgeStrength / 100) * 3}
                  opacity={edgeStrength / 100}
                />
                {/* Point de lumière sur les coins */}
                <circle cx="50" cy="34" r="4" fill="#ffffff" opacity={edgeStrength / 100} />
                <circle cx="310" cy="34" r="4" fill="#ffffff" opacity={edgeStrength / 100} />
                <text
                  x="180"
                  y="90"
                  textAnchor="middle"
                  fill={contrastInkForHex(activeHex)}
                  fontSize="12"
                  fontWeight="600"
                >
                  Arêtes saillantes + Coins en point lumineux
                </text>
              </svg>

              <label className={styles.sliderRow} style={{ width: "100%" }}>
                <span className={styles.sliderLabelRow} style={{ color: "#e5e0d5" }}>
                  <span>Intensité des arêtes ({lightHex})</span>
                  <span className={styles.monoValue} style={{ color: "#faf9f6" }}>{edgeStrength} %</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={edgeStrength}
                  className={styles.rangeInput}
                  onChange={(e) => setEdgeStrength(Number(e.target.value))}
                />
              </label>
            </div>
          </section>

          <section className={styles.card}>
            <h3 className={styles.cardTitle}>Deux techniques rapides à grand impact</h3>
            <ol className={styles.stepList}>
              <li><strong>Arêtes au flanc du pinceau (Edge Highlight) :</strong> inclinez le pinceau à <strong>45°</strong> et faites glisser le côté des poils le long de l&apos;arête plutôt que la pointe — le trait reste fin et régulier.</li>
              <li><strong>Brossage à sec sur palette texturée (pas sur essuie-tout sec) :</strong> utilisez un pinceau maquillage rond légèrement humide, essuyez sur une surface texturée jusqu&apos;à ne presque plus marquer la peau, puis balayez perpendiculairement aux reliefs.</li>
              <li><strong>Double éclaircissement :</strong> posez d&apos;abord une arête moyenne (couleur d&apos;éclaircissement) puis un simple point très clair uniquement sur les coins tournés vers la lumière.</li>
            </ol>
          </section>
        </div>
      )}
    </div>
  );
}
