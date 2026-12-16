"use client";

import styles from "./DifficultySlider10.module.css";

export type DifficultyTier = "easy" | "medium" | "hard";

export function clampDifficulty10(value: number): number {
  if (!Number.isFinite(value)) return 5;
  return Math.max(1, Math.min(10, Math.round(value)));
}

export function difficultyTierFromLevel10(level: number): DifficultyTier {
  const clamped = clampDifficulty10(level);
  if (clamped <= 3) return "easy";
  if (clamped <= 7) return "medium";
  return "hard";
}

export function getDifficulty10Label(level: number): string {
  const clamped = clampDifficulty10(level);
  if (clamped <= 2) return "Découverte";
  if (clamped <= 4) return "Bases";
  if (clamped <= 6) return "Maîtrise";
  if (clamped <= 8) return "Exigeant";
  return "Expert";
}

export interface DifficultySlider10Props {
  value: number;
  onChange: (next: number) => void;
  compact?: boolean;
  disabled?: boolean;
  id?: string;
  label?: string;
}

export function DifficultySlider10({
  value,
  onChange,
  compact = false,
  disabled = false,
  id,
  label = "Difficulté",
}: DifficultySlider10Props) {
  const level = clampDifficulty10(value);
  const tier = difficultyTierFromLevel10(level);
  const tierLabel = getDifficulty10Label(level);

  const badgeTierClass =
    tier === "easy"
      ? styles.badgeEasy
      : tier === "hard"
        ? styles.badgeHard
        : styles.badgeMedium;

  return (
    <div
      className={`${styles.root} ${compact ? styles.compact : ""}`}
      title={`${label} : ${level}/10 (${tierLabel})`}
    >
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="range"
        min={1}
        max={10}
        step={1}
        value={level}
        disabled={disabled}
        onChange={(e) => onChange(clampDifficulty10(Number(e.target.value)))}
        className={styles.range}
        aria-label={`${label} de 1 à 10`}
        aria-valuemin={1}
        aria-valuemax={10}
        aria-valuenow={level}
        aria-valuetext={`${level} sur 10 — ${tierLabel}`}
      />
      <span className={`${styles.badge} ${badgeTierClass} tabular-nums`}>
        {level}/10 · {tierLabel}
      </span>
    </div>
  );
}
