"use client";

import React from "react";
import { getThemeDefinition, type ThemeId } from "@/lib/flashback/themes";
import styles from "./ThemeAmbientBackdrop.module.css";

interface GoldMoteSpec {
  id: string;
  left: string;
  bottom: string;
  size: number;
  duration: string;
  delay: string;
}

const GOLD_MOTES: readonly GoldMoteSpec[] = [
  { id: "m1", left: "8%", bottom: "12%", size: 4, duration: "8.5s", delay: "0s" },
  { id: "m2", left: "17%", bottom: "34%", size: 3, duration: "10.2s", delay: "1.4s" },
  { id: "m3", left: "26%", bottom: "18%", size: 5, duration: "9.4s", delay: "2.8s" },
  { id: "m4", left: "36%", bottom: "45%", size: 3, duration: "11s", delay: "0.7s" },
  { id: "m5", left: "47%", bottom: "22%", size: 4, duration: "8.8s", delay: "3.5s" },
  { id: "m6", left: "58%", bottom: "30%", size: 5, duration: "9.8s", delay: "1.9s" },
  { id: "m7", left: "67%", bottom: "14%", size: 3, duration: "10.6s", delay: "4.1s" },
  { id: "m8", left: "76%", bottom: "40%", size: 4, duration: "9.1s", delay: "2.2s" },
  { id: "m9", left: "85%", bottom: "20%", size: 5, duration: "8.4s", delay: "0.9s" },
  { id: "m10", left: "92%", bottom: "36%", size: 3, duration: "11.4s", delay: "3.1s" },
];

export function ThemeAmbientBackdrop({ themeId }: { themeId: ThemeId }) {
  const theme = getThemeDefinition(themeId);

  return (
    <div className={styles.backdrop} aria-hidden="true">
      <div className={styles.gridOverlay} />
      <div className={`${styles.orb} ${styles.orbPrimary}`} />
      <div className={`${styles.orb} ${styles.orbSecondary}`} />
      <div className={`${styles.orb} ${styles.orbTertiary}`} />

      {theme.hasGoldMotes &&
        GOLD_MOTES.map((mote) => (
          <span
            key={mote.id}
            className={styles.goldMote}
            style={
              {
                left: mote.left,
                bottom: mote.bottom,
                width: `${mote.size}px`,
                height: `${mote.size}px`,
                "--mote-dur": mote.duration,
                "--mote-delay": mote.delay,
              } as React.CSSProperties
            }
          />
        ))}
    </div>
  );
}
