// CI del PR #16 (17 dic 2026): "vista previa marcada BORRADOR" falló una vez y pasó en local. Causa:
// pdfText cortaba con /\r?\n endstream/ y, si el último byte del stream comprimido era "\r" (0x0D),
// se lo comía; el stream quedaba truncado, no se descomprimía y no salía ningún texto.
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { pdfText } from "../pdf-helpers";

describe("pdfText", () => {
  it("lee un stream comprimido que termina en el byte \\r", () => {
    let body: Buffer | null = null;
    let text = "";
    for (let i = 0; i < 5_000 && !body; i++) {
      text = `BORRADOR ${"a".repeat(i)}`;
      const z = deflateSync(Buffer.from(`<${Buffer.from(text, "latin1").toString("hex")}> Tj`, "latin1"));
      if (z[z.length - 1] === 0x0d) body = z;
    }
    expect(body).not.toBeNull();
    const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nstream\n", "latin1"), body!, Buffer.from("\nendstream\nendobj\n", "latin1")]);
    expect(pdfText(pdf)).toEqual([text]);
  });
});
