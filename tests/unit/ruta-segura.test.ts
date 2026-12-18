// Prueba independiente SPEC-010 S-1: el "back" de un formulario solo puede volver dentro de /app/.
import { describe, expect, it } from "vitest";
import { safeAppPath } from "@/domain/params";

describe("safeAppPath", () => {
  const fb = "/app/oportunidades";
  it("acepta rutas internas con parámetros", () => {
    expect(safeAppPath("/app/oportunidades?vista=lista&responsable=mias", fb)).toBe("/app/oportunidades?vista=lista&responsable=mias");
    expect(safeAppPath("/app/oportunidades/abc", fb)).toBe("/app/oportunidades/abc");
  });
  it.each(["https://evil.test/app/", "//evil.test", "/app/../etc", "/app/./x/../../y", "/app/x#ancla", "/app\\..\\x", "/app/%2e%2e/etc", "/otra", ""])("rechaza %s", (to) => {
    expect(safeAppPath(to, fb)).toBe(fb);
  });
});
