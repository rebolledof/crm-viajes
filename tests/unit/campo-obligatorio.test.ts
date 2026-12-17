// Defecto visto por Felipe (17 dic 2026): en el cotizador, Proveedor, Unidad y Coste salían con
// asterisco de obligatorio. La etiqueta usaba un "group" sin nombre y el <details className="group">
// de la fila (que tiene campos obligatorios) activaba el asterisco de todos sus campos.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Field } from "@/components/ui";

describe("Field: asterisco de obligatorio", () => {
  const html = renderToStaticMarkup(Field({ label: "Proveedor", children: createElement("input", { name: "supplier" }) }));

  it("la etiqueta forma su propio grupo con nombre", () => {
    expect(html).toMatch(/class="group\/field /);
    expect(html).not.toMatch(/class="group /);
  });

  it("el asterisco depende solo de su propio campo, no de un grupo que la contenga", () => {
    const rules = html.match(/group-has-\[:required\][^\s"]*/g) ?? [];
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) expect(r).toMatch(/^group-has-\[:required\]\/field:/);
  });
});
