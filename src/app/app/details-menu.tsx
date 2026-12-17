"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Un <details> que se cierra con Escape (y devuelve el foco a su botón) o al tocar fuera. Sin
 * JavaScript sigue siendo un <details> normal (SPEC-008, "Otro canal").
 */
export function DetailsMenu({ className, summary, children }: { className?: string; summary: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const close = (focus: boolean) => {
      if (!el.open) return;
      el.open = false;
      if (focus) el.querySelector("summary")?.focus();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(true);
    };
    const onDown = (e: PointerEvent) => {
      if (!el.contains(e.target as Node)) close(false);
    };
    el.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      el.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, []);
  return (
    <details ref={ref} className={className}>
      {summary}
      {children}
    </details>
  );
}
