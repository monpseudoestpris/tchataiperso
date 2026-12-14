/**
 * Système de mouvement partagé (Pop Vivant) : 3 ressorts canoniques.
 * Tous les composants animés passent par ces presets pour garder une
 * signature cinétique cohérente. Le respect de `prefers-reduced-motion`
 * est délégué à `<MotionConfig reducedMotion="user">` (voir MotionProvider).
 */
import type { Transition } from "motion/react";

/** Retour tactile immédiat (boutons, puces, pressions). */
export const SPRING_SNAPPY: Transition = { type: "spring", stiffness: 520, damping: 30, mass: 0.7 };

/** Mouvement de mise en page standard (cartes, panneaux, transitions d'étape). */
export const SPRING_SMOOTH: Transition = { type: "spring", stiffness: 300, damping: 30 };

/** Rebond expressif réservé aux moments de réussite (célébration, bonne réponse). */
export const SPRING_BOUNCY: Transition = { type: "spring", stiffness: 380, damping: 14, mass: 0.8 };

/** Échelle de pression commune pour `whileTap`. */
export const TAP_SCALE = 0.96;
