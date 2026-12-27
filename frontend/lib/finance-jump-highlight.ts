/**
 * Défilement doux et surbrillance temporaire vers une section ou métrique ciblée
 * depuis l'Omnisearch (Ctrl+K) ou le filtre rapide de la Fiche Valeur.
 */
export function scrollAndHighlightElement(
  elementId: string,
  options?: { delayMs?: number; highlightMs?: number },
): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const cleanId = elementId.trim();
  if (!cleanId) return;

  const delayMs = options?.delayMs ?? 90;
  const highlightMs = options?.highlightMs ?? 1900;

  const run = () => {
    const el = document.getElementById(cleanId);
    if (!el) return;
    const prefersReduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({
      behavior: prefersReduced ? "auto" : "smooth",
      block: "center",
    });
    el.setAttribute("data-finance-jump-highlight", "true");
    window.setTimeout(() => {
      el.removeAttribute("data-finance-jump-highlight");
    }, highlightMs);
  };

  window.requestAnimationFrame(() => {
    if (delayMs > 0) {
      window.setTimeout(run, delayMs);
    } else {
      run();
    }
  });
}
