"use client";

// SPEC-007 parte 2: la bandeja se actualiza sola cada 30 s mientras está a la vista, para que
// los correos y mensajes nuevos aparezcan sin recargar. No interrumpe a quien está escribiendo.
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function AutoRefresh({ seconds = 30 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const el = document.activeElement;
      if (el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT")) return;
      if (document.querySelector("details[open], dialog[open]")) return;
      router.refresh();
    }, seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}
