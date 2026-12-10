"use client";

import { useReducedMotion } from "motion/react";
import { BorderBeam } from "@/components/ui/border-beam";

export interface SpatialComposerBeamProps {
  streaming: boolean;
  active: boolean;
}

/**
 * Faisceau optique orbital autour du Compositeur Cockpit.
 * Calme au repos/saisie, dynamique en flux prismatique pendant le streaming IA.
 * Se désactive intégralement si prefers-reduced-motion est activé.
 */
export function SpatialComposerBeam({ streaming, active }: SpatialComposerBeamProps) {
  const reduceMotion = useReducedMotion() ?? false;
  if (reduceMotion || (!streaming && !active)) return null;

  if (streaming) {
    return (
      <>
        <BorderBeam
          size={135}
          duration={4.2}
          borderWidth={1.6}
          colorFrom="var(--optical-beam-from, #4f46e5)"
          colorTo="var(--optical-beam-via, #0891b2)"
        />
        <BorderBeam
          size={110}
          duration={4.2}
          delay={2.1}
          borderWidth={1.4}
          colorFrom="var(--optical-beam-via, #0891b2)"
          colorTo="var(--optical-beam-to, #7c3aed)"
        />
      </>
    );
  }

  return (
    <BorderBeam
      size={96}
      duration={11}
      borderWidth={1.2}
      colorFrom="var(--optical-beam-from, #4f46e5)"
      colorTo="var(--optical-beam-via, #0891b2)"
    />
  );
}
