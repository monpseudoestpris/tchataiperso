"use client";

import { useRef, type ComponentType } from "react";
import {
  ArrowUpRight,
  Brain,
  LayoutGrid,
  Sparkles,
  Terminal,
  TrendingUp,
} from "lucide-react";
import { BlurFade } from "@/components/ui/blur-fade";
import { MagicCard } from "@/components/ui/magic-card";
import { FluidHoverHighlight } from "@/components/fluid-hover-highlight";
import { useFluidHover } from "@/hooks/use-fluid-hover";
import { KeyCaps } from "@/lib/key-cap";
import { ALL_USER_MODULE_IDS, isModuleEnabled } from "@/lib/user-modules";
import styles from "./spatial-welcome-stage.module.css";

export interface WelcomeSuggestionItem {
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
  title: string;
  description: string;
  prompt: string;
}

export interface SpatialWelcomeStageProps {
  brandMark: React.ReactNode;
  suggestions: readonly WelcomeSuggestionItem[];
  working: boolean;
  currentModelName?: string;
  autoMemoryActive: boolean;
  onSelectSuggestion: (item: WelcomeSuggestionItem, index: number) => void;
  onOpenCommandPalette: () => void;
  onOpenFinance: () => void;
  onOpenBrain: () => void;
  onOpenCode: () => void;
  onOpenTools: () => void;
  disabledModules?: readonly string[];
}

const CARD_OPTICAL_ACCENTS = [
  { from: "var(--chroma-indigo, #4f46e5)", to: "var(--chroma-cyan, #0891b2)" },
  { from: "var(--chroma-emerald, #059669)", to: "var(--chroma-cyan, #0891b2)" },
  { from: "var(--chroma-amber, #d97706)", to: "var(--chroma-rose, #e11d48)" },
  { from: "var(--chroma-violet, #7c3aed)", to: "var(--chroma-rose, #e11d48)" },
] as const;

export function SpatialWelcomeStage({
  brandMark,
  suggestions,
  working,
  currentModelName,
  autoMemoryActive,
  onSelectSuggestion,
  onOpenCommandPalette,
  onOpenFinance,
  onOpenBrain,
  onOpenCode,
  onOpenTools,
  disabledModules = [],
}: SpatialWelcomeStageProps) {
  const dockRef = useRef<HTMLDivElement>(null);
  const studioDockHover = useFluidHover(dockRef, { axis: "x", gapClick: false });

  const activeModulesCount = Math.max(
    0,
    ALL_USER_MODULE_IDS.filter((id) => isModuleEnabled(disabledModules, id)).length,
  );
  const studioShortcuts = [
    ...(isModuleEnabled(disabledModules, "finance")
      ? [
          {
            id: "finance",
            label: "Finances & Marchés",
            icon: TrendingUp,
            onClick: onOpenFinance,
          },
        ]
      : []),
    ...(isModuleEnabled(disabledModules, "notes")
      ? [
          {
            id: "brain",
            label: "Deuxième Cerveau",
            icon: Brain,
            onClick: onOpenBrain,
          },
        ]
      : []),
    ...(isModuleEnabled(disabledModules, "code")
      ? [
          {
            id: "code",
            label: "Studio Code",
            icon: Terminal,
            onClick: onOpenCode,
          },
        ]
      : []),
    {
      id: "tools",
      label: `${activeModulesCount} Studio${activeModulesCount > 1 ? "s" : ""} IA`,
      icon: LayoutGrid,
      onClick: onOpenTools,
    },
  ];

  return (
    <section className={styles.stage} aria-label="Accueil monClair">
      <BlurFade delay={0.02} duration={0.34} offset={8} className={styles.headerBlock}>
        <div className={styles.emblemHalo} aria-hidden="true">
          <div className={styles.emblemCore}>{brandMark}</div>
        </div>
        <h1 className={styles.title}>
          Qu’avez-vous en tête <span className={styles.titleAccent}>aujourd’hui ?</span>
        </h1>
        <p className={styles.subtitle}>
          Un espace de travail spatial pour penser, analyser, coder et créer avec vos modèles IA.
        </p>
      </BlurFade>

      <BlurFade delay={0.08} duration={0.38} offset={10} className={styles.bentoWrap}>
        <div className={styles.bentoGrid}>
          {suggestions.map((item, index) => {
            const Icon = item.icon;
            const optical = CARD_OPTICAL_ACCENTS[index % CARD_OPTICAL_ACCENTS.length];
            const isPrimary = index === 0;
            return (
              <MagicCard
                key={item.title}
                className={isPrimary ? `${styles.magicCard} ${styles.magicCardLead}` : styles.magicCard}
                gradientSize={240}
                gradientOpacity={0.22}
                gradientColor="var(--accent-primary)"
                gradientFrom={optical.from}
                gradientTo={optical.to}
              >
                <button
                  type="button"
                  className={styles.cardButton}
                  disabled={working}
                  onClick={() => onSelectSuggestion(item, index)}
                >
                  <div className={styles.cardTop}>
                    <span
                      className={styles.cardIcon}
                      style={{
                        color: optical.from,
                      }}
                    >
                      <Icon size={18} strokeWidth={1.7} />
                    </span>
                    <ArrowUpRight size={15} className={styles.cardArrow} aria-hidden="true" />
                  </div>
                  <div className={styles.cardBody}>
                    <strong className={styles.cardTitle}>{item.title}</strong>
                    <span className={styles.cardDesc}>{item.description}</span>
                  </div>
                </button>
              </MagicCard>
            );
          })}
        </div>
      </BlurFade>

      <BlurFade delay={0.14} duration={0.36} offset={8} className={styles.dockWrap}>
        <div
          ref={dockRef}
          {...studioDockHover.handlers}
          className={styles.studioDock}
          role="toolbar"
          aria-label="Accès rapide aux studios IA"
        >
          <FluidHoverHighlight
            hover={studioDockHover}
            className={styles.dockHighlight}
          />
          {studioShortcuts.map((shortcut, index) => {
            const ShortcutIcon = shortcut.icon;
            return (
              <button
                key={shortcut.id}
                ref={(el) => studioDockHover.registerItem(index, el)}
                type="button"
                className={styles.dockItem}
                onClick={shortcut.onClick}
              >
                <ShortcutIcon size={14} aria-hidden="true" />
                <span>{shortcut.label}</span>
              </button>
            );
          })}
        </div>

        <div className={styles.telemetryStrip}>
          <span className={styles.telemetryPill}>
            <Sparkles size={12} aria-hidden="true" />
            <span>{currentModelName || "Modèle IA prêt"}</span>
          </span>
          <span className={styles.telemetryDivider} aria-hidden="true" />
          <span className={styles.telemetryPill}>
            <Brain size={12} aria-hidden="true" />
            <span>
              {autoMemoryActive
                ? "Mémoire continue active"
                : "Mémoire manuelle uniquement"}
            </span>
          </span>
          <span className={styles.telemetryDivider} aria-hidden="true" />
          <button
            type="button"
            className={styles.telemetryCommandBtn}
            onClick={onOpenCommandPalette}
          >
            <span>Palette globale</span>
            <KeyCaps keys={["⌘", "K"]} />
          </button>
        </div>
      </BlurFade>
    </section>
  );
}
