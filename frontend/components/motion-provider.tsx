"use client";

import type { ReactNode } from "react";
import { MotionConfig } from "motion/react";

/** Global reduced-motion policy for all Motion and @fluid components. */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
