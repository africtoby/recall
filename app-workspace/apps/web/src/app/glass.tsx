"use client";
import { useEffect } from "react";

export default function GlassLight() {
  useEffect(() => {
    const allow = matchMedia(
      "(hover:hover) and (prefers-reduced-motion:no-preference)",
    );
    let current: HTMLElement | null = null;
    let frame = 0;
    function clear() {
      cancelAnimationFrame(frame);
      current?.style.removeProperty("--light");
      current = null;
    }
    function move(event: PointerEvent) {
      if (!allow.matches || !(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLElement>(
        ".rc .primary, .flow-shell .flow-primary, .rc .examples button",
      );
      if (button !== current) clear();
      if (!button) return;
      current = button;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = button.getBoundingClientRect();
        button.style.setProperty(
          "--light",
          Math.min(
            100,
            Math.max(0, (100 * (event.clientX - rect.left)) / rect.width),
          ) + "%",
        );
      });
    }
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerleave", clear);
    allow.addEventListener("change", clear);
    return () => {
      clear();
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerleave", clear);
      allow.removeEventListener("change", clear);
    };
  }, []);
  return null;
}
