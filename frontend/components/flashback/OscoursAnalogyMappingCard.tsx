"use client";

import React from "react";
import { AlertTriangle, ArrowRight, Bookmark, Loader2, RefreshCw } from "lucide-react";
import {
  OSCOURS_UNIVERSE_OPTIONS,
  type OscoursAnalogyPair,
  type OscoursAnalogyUniverse,
} from "@/lib/flashback/oscoursApi";
import { OFFLINE_DISABLED_REASON } from "@/lib/offline-mode";
import { SmartMathContent } from "./RichMarkdownMath";
import oStyles from "./OscoursPanel.module.css";

export interface OscoursAnalogyMappingCardProps {
  analogyMap: OscoursAnalogyPair[];
  analogyLimit?: string;
  memoryHook?: string;
  simplerBusy: boolean;
  simplerCount: number;
  maxSimpler?: number;
  isOffline: boolean;
  onRequestUniverse: (universe: OscoursAnalogyUniverse | "") => void;
}

const QUICK_SWITCH_UNIVERSES = OSCOURS_UNIVERSE_OPTIONS.filter((u) =>
  ["cuisine", "jeu_video", "sport", "cinema", "bricolage"].includes(u.id),
);

export function OscoursAnalogyMappingCard({
  analogyMap,
  analogyLimit = "",
  memoryHook = "",
  simplerBusy,
  simplerCount,
  maxSimpler = 4,
  isOffline,
  onRequestUniverse,
}: OscoursAnalogyMappingCardProps) {
  const canSwitch = !simplerBusy && simplerCount < maxSimpler && !isOffline;

  return (
    <div className={oStyles.analogyAnchorStack}>
      {analogyMap.length > 0 && (
        <div className={oStyles.analogyMapBox} role="region" aria-label="Correspondance Image et Cours">
          <div className={oStyles.analogyMapHeader}>
            <span>Dans l&apos;image</span>
            <span aria-hidden="true" />
            <span>Dans ton cours</span>
          </div>
          <div className={oStyles.analogyMapRows}>
            {analogyMap.map((pair, idx) => (
              <div key={`${pair.image_part}-${idx}`} className={oStyles.analogyMapRow}>
                <span className={oStyles.analogyMapImage}>
                  <SmartMathContent text={pair.image_part} />
                </span>
                <ArrowRight size={14} className={oStyles.analogyMapArrow} aria-hidden="true" />
                <span className={oStyles.analogyMapCourse}>
                  <SmartMathContent text={pair.course_concept} />
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {memoryHook && (
        <div className={oStyles.memoryHookBox}>
          <Bookmark size={15} strokeWidth={2} aria-hidden="true" />
          <div>
            <span className={oStyles.memoryHookLabel}>Mémo mental : </span>
            <SmartMathContent text={memoryHook} />
          </div>
        </div>
      )}

      {analogyLimit && (
        <details className={oStyles.softDetails}>
          <summary className={oStyles.softDetailsSummary}>
            <AlertTriangle size={13} aria-hidden="true" />
            Attention où l&apos;image s&apos;arrête (nuance du cours)
          </summary>
          <div className={oStyles.softDetailsBody}>
            <SmartMathContent text={analogyLimit} />
          </div>
        </details>
      )}

      <div className={oStyles.universeSwitchBar}>
        <span className={oStyles.universeSwitchLabel}>
          Cette image ne te parle pas ? Essaie un autre univers :
        </span>
        <div className={oStyles.universeChipRow}>
          {QUICK_SWITCH_UNIVERSES.map((u) => (
            <button
              key={u.id}
              type="button"
              className={oStyles.universeMiniChip}
              disabled={!canSwitch}
              title={
                isOffline
                  ? OFFLINE_DISABLED_REASON
                  : simplerCount >= maxSimpler
                    ? "Tu as déjà exploré 4 univers alternatifs sur cette étape."
                    : `Réexpliquer avec l'univers ${u.label}`
              }
              onClick={() => onRequestUniverse(u.id)}
            >
              {simplerBusy ? (
                <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              ) : (
                <span aria-hidden="true">{u.emoji}</span>
              )}
              {u.label}
            </button>
          ))}
          <button
            type="button"
            className={oStyles.universeMiniChip}
            disabled={!canSwitch}
            title={isOffline ? OFFLINE_DISABLED_REASON : "Encore plus simple, autre angle"}
            onClick={() => onRequestUniverse("")}
          >
            <RefreshCw size={12} aria-hidden="true" />
            Autre angle ({simplerCount}/{maxSimpler})
          </button>
        </div>
      </div>
    </div>
  );
}
