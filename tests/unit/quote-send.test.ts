// SPEC-011 · Reglas puras del envío de la cotización: mensaje sugerido, asunto, canal recomendado,
// límites del texto, campos de la plantilla, correo con el PDF adjunto y la línea de la lista.
import { describe, expect, it } from "vitest";
import { describeAudit } from "@/domain/audit";
import { buildRawEmail, decodeBase64Url } from "@/domain/email";
import { deliveryLine } from "@/domain/quote-list";
import { firstName, quoteEmailSubject, quoteMessage, quoteMessageProblem, quoteTemplateParams, recommendedVia } from "@/domain/quote-send";

const base = { clientName: "Laura Gómez", number: 14, destination: "Cartagena", title: "Cartagena, 7 noches", total: "8270000", currency: "COP" as const, validUntil: "2026-12-23" };

describe("mensaje y asunto (alcance 1)", () => {
  it("saluda por el nombre de pila con número, destino, total y vigencia", () => {
    expect(quoteMessage({ ...base, via: "whatsapp" })).toBe(
      "Hola Laura, te envío la cotización N.º 0014 para Cartagena. Total 8.270.000 COP, válida hasta el 23/12/2026. Cualquier duda me escribes por aquí.",
    );
    expect(quoteMessage({ ...base, via: "correo" })).toMatch(/Cualquier duda me respondes este correo\.$/);
  });

  it("sin destino usa el título; sin total, solo la vigencia; sin nombre, «Hola»", () => {
    expect(quoteMessage({ ...base, destination: null, total: null, via: "whatsapp" })).toBe(
      "Hola Laura, te envío la cotización N.º 0014 «Cartagena, 7 noches». Es válida hasta el 23/12/2026. Cualquier duda me escribes por aquí.",
    );
    expect(quoteMessage({ ...base, clientName: " ", via: "whatsapp" })).toMatch(/^Hola, te envío/);
    expect(quoteMessage({ ...base, currency: "USD", total: "1500.5", via: "whatsapp" })).toContain("Total 1.500,50 USD");
  });

  it("nombre de pila sin tratamientos", () => {
    expect(firstName("Sra. Marta Ríos")).toBe("Marta");
    expect(firstName("don Pedro")).toBe("Pedro");
    expect(firstName("")).toBe("");
  });

  it("asunto de un hilo nuevo", () => {
    expect(quoteEmailSubject(14, "Cartagena")).toBe("Cotización N.º 0014 · Cartagena");
    expect(quoteEmailSubject(3, null)).toBe("Cotización N.º 0003");
    expect(quoteEmailSubject(3, "x".repeat(300))).toHaveLength(200);
  });

  it("campos de la plantilla «cotizacion_lista»", () => {
    expect(quoteTemplateParams("Laura Gómez", "Cartagena")).toEqual(["Laura", "Cartagena"]);
    expect(quoteTemplateParams("", " ")).toEqual(["hola", "tu viaje"]);
  });
});

describe("canal recomendado (alcance 2, regla 4)", () => {
  const both = { whatsapp: true, correo: true };
  it("el de la última conversación; chat y formulario prefieren WhatsApp", () => {
    expect(recommendedVia("whatsapp", both)).toBe("whatsapp");
    expect(recommendedVia("correo", both)).toBe("correo");
    expect(recommendedVia("chat", both)).toBe("whatsapp");
    expect(recommendedVia("formulario", { whatsapp: false, correo: true })).toBe("correo");
  });
  it("si nunca escribió, correo (decisión 3); si el recomendado no se puede, el otro; si ninguno, null", () => {
    expect(recommendedVia(null, both)).toBe("correo");
    expect(recommendedVia("whatsapp", { whatsapp: false, correo: true })).toBe("correo");
    expect(recommendedVia("correo", { whatsapp: false, correo: false })).toBeNull();
  });
});

describe("límites del texto", () => {
  it("pide mensaje (salvo con plantilla) y asunto en un hilo nuevo; WhatsApp hasta 1.000", () => {
    expect(quoteMessageProblem("whatsapp", " ", null, false, false)).toBe("quote_message_required");
    expect(quoteMessageProblem("whatsapp", " ", null, false, true)).toBeNull();
    expect(quoteMessageProblem("whatsapp", "x".repeat(1001), null, false, false)).toBe("quote_message_too_long");
    expect(quoteMessageProblem("correo", "x".repeat(1001), "Asunto", true, false)).toBeNull();
    expect(quoteMessageProblem("correo", "x".repeat(4001), "Asunto", true, false)).toBe("quote_message_too_long");
    expect(quoteMessageProblem("correo", "Hola", " ", true, false)).toBe("quote_subject_required");
    expect(quoteMessageProblem("correo", "Hola", null, false, false)).toBeNull();
  });
});

describe("correo con el PDF adjunto", () => {
  const pdf = new Uint8Array(Buffer.from("%PDF-1.7 contenido de prueba con tildes ñ"));
  const raw = (over: Partial<Parameters<typeof buildRawEmail>[0]> = {}) =>
    decodeBase64Url(buildRawEmail({ from: "agencia@gmail.com", to: "lucia@ejemplo.com", subject: "Cotización N.º 0014", body: "Hola Lucía", messageId: "<m@x>", attachments: [{ filename: "Cotizacion-0014-v1.pdf", mimeType: "application/pdf", data: pdf }], ...over })).toString("utf8");

  it("arma un multipart/mixed con el texto y el archivo en base64", () => {
    const text = raw();
    expect(text).toContain('Content-Type: multipart/mixed; boundary="=_crm_mixed_part_="');
    expect(text).toContain('Content-Type: application/pdf; name="Cotizacion-0014-v1.pdf"');
    expect(text).toContain('Content-Disposition: attachment; filename="Cotizacion-0014-v1.pdf"');
    const body = /filename="Cotizacion-0014-v1.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n([^-]+)\r\n--=_crm_mixed_part_=--/.exec(text)![1];
    expect(Buffer.from(body.replace(/\r\n/g, ""), "base64").equals(Buffer.from(pdf))).toBe(true);
    const textPart = /Content-Type: text\/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([^-]+)\r\n--/.exec(text)![1];
    expect(Buffer.from(textPart.replace(/\r\n/g, ""), "base64").toString("utf8")).toBe("Hola Lucía");
  });

  it("un nombre con comillas o saltos no rompe el encabezado; un tipo raro se rechaza", () => {
    expect(raw({ attachments: [{ filename: 'a"b\r\nX-Inyectado: 1.pdf', mimeType: "application/pdf", data: pdf }] })).not.toMatch(/^X-Inyectado/m);
    expect(raw({ attachments: [{ filename: "Cotización.pdf", mimeType: "application/pdf", data: pdf }] })).toContain(`filename="=?UTF-8?B?${Buffer.from("Cotización.pdf").toString("base64")}?="`);
    expect(() => raw({ attachments: [{ filename: "a.pdf", mimeType: "application/pdf\r\nX: 1", data: pdf }] })).toThrow();
  });

  it("sin adjuntos sigue siendo texto plano", () => {
    expect(raw({ attachments: [] })).toContain("Content-Type: text/plain; charset=UTF-8");
    expect(raw({ attachments: [] })).not.toContain("multipart");
  });
});

describe("lista y auditoría", () => {
  it("por dónde salió cada versión (alcance 13)", () => {
    expect(deliveryLine({ via: "whatsapp", status: "entregado" })).toBe("por WhatsApp · entregado");
    expect(deliveryLine({ via: "correo", status: "fallido" })).toBe("por correo · no se entregó");
    expect(deliveryLine(null)).toBe("la mandó el asesor");
  });

  it("describe el envío y el reenvío", () => {
    const ev = (changes: Record<string, unknown>) => ({ action: "quote.delivered", objectType: "quote_version", objectId: null, changes, actorId: null, createdAt: new Date(), reason: null }) as unknown as Parameters<typeof describeAudit>[0];
    expect(describeAudit(ev({ numero: 14, version: 2, via: "whatsapp", reenvio: false, no_entregado: null }), {}).text).toBe("Mandó al cliente la versión 2 de la cotización N.º 0014 por WhatsApp");
    expect(describeAudit(ev({ numero: 14, version: 2, via: "correo", reenvio: true, no_entregado: "gmail_fallo" }), {}).text).toBe("Reenvió al cliente la versión 2 de la cotización N.º 0014 por correo");
  });
});
