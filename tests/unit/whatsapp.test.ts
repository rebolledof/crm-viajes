// SPEC-007 parte 1: reglas puras de WhatsApp (ventana, avisos con formato de Meta, plantillas,
// archivos y motivos de "No se entregó").
import { describe, expect, it } from "vitest";
import {
  SIM_MAX_FILE,
  deliveryErrorMessage,
  inboundValue,
  mediaTypeFor,
  renderTemplate,
  retryIsTemplate,
  simFileAllowed,
  statusValue,
  templateNameFrom,
  templateParamCount,
  templateParamProblem,
  waDigits,
  webhookBody,
  whatsappWindow,
} from "@/domain/wa-cloud";

const H = 60 * 60 * 1000;

describe("ventana de 24 horas (RF-707, AC-714, AC-715)", () => {
  const last = new Date("2026-12-04T15:00:00Z");
  it("abierta justo después del mensaje del cliente, hasta 24 horas después", () => {
    const w = whatsappWindow(last, new Date(last.getTime() + H));
    expect(w.open).toBe(true);
    expect(w.endsAt?.toISOString()).toBe("2026-12-05T15:00:00.000Z");
    expect(w.warn).toBe(false);
  });
  it("aviso ámbar cuando quedan menos de 2 horas", () => {
    expect(whatsappWindow(last, new Date(last.getTime() + 22.5 * H)).warn).toBe(true);
  });
  it("cerrada al cumplirse 24 horas y sin mensajes del cliente", () => {
    expect(whatsappWindow(last, new Date(last.getTime() + 24 * H)).open).toBe(false);
    expect(whatsappWindow(null, new Date())).toEqual({ open: false, endsAt: null, warn: false });
  });
});

describe("avisos con el formato de la Cloud API de Meta (RF-706)", () => {
  it("un mensaje de texto del simulador tiene la forma de un aviso de Meta", () => {
    const at = new Date("2026-12-04T15:00:00Z");
    const body = webhookBody(inboundValue("sim123", { id: "wamid.X", from: "573005550123", name: "Lucía", at, text: "Hola" }));
    expect(body.object).toBe("whatsapp_business_account");
    const v = body.entry[0].changes[0].value;
    expect(body.entry[0].changes[0].field).toBe("messages");
    expect(v.metadata.phone_number_id).toBe("sim123");
    expect(v.contacts?.[0].profile.name).toBe("Lucía");
    expect(v.messages?.[0]).toMatchObject({ id: "wamid.X", from: "573005550123", type: "text", text: { body: "Hola" }, timestamp: String(at.getTime() / 1000) });
  });
  it("un archivo lleva su id, tipo y nombre; el texto va como pie", () => {
    const v = inboundValue("sim123", { id: "w", from: "573005550123", name: "L", at: new Date(), media: { type: "document", id: "simmedia1", mime: "application/pdf", fileName: "pasaporte.pdf", caption: "Mi pasaporte" } });
    expect(v.messages?.[0]).toMatchObject({ type: "document", document: { id: "simmedia1", mime_type: "application/pdf", filename: "pasaporte.pdf", caption: "Mi pasaporte" } });
  });
  it("los estados (enviado, entregado, leído, fallido) van en statuses con el código de error", () => {
    const v = statusValue("sim123", [{ id: "wamid.Y", status: "failed", to: "573005550123", at: new Date(), errorCode: 131047 }]);
    expect(v.statuses?.[0]).toMatchObject({ id: "wamid.Y", status: "failed", recipient_id: "573005550123", errors: [{ code: 131047 }] });
  });
});

describe("archivos del simulador (RF-705, AC-719)", () => {
  it("tipo de WhatsApp según el MIME", () => {
    expect(mediaTypeFor("image/jpeg")).toBe("image");
    expect(mediaTypeFor("image/webp")).toBe("sticker");
    expect(mediaTypeFor("audio/ogg")).toBe("audio");
    expect(mediaTypeFor("video/mp4")).toBe("video");
    expect(mediaTypeFor("application/pdf")).toBe("document");
  });
  it("acepta solo lo que acepta WhatsApp", () => {
    expect(simFileAllowed("application/pdf")).toBe(true);
    expect(simFileAllowed("image/png; charset=binary")).toBe(true);
    expect(simFileAllowed("text/html")).toBe(false);
    expect(simFileAllowed("image/svg+xml")).toBe(false);
  });
  it("el máximo cabe en el límite de 3 MB de las acciones del servidor", () => {
    expect(SIM_MAX_FILE).toBeLessThan(3 * 1024 * 1024);
  });
  it("teléfono del cliente de prueba en dígitos, como lo manda Meta", () => {
    expect(waDigits("300 555 0123")).toBe("573005550123");
    expect(waDigits("+34 612 345 678")).toBe("34612345678");
    expect(waDigits("abc")).toBeNull();
  });
});

describe("plantillas (RF-708, AC-716, AC-717)", () => {
  it("cuenta los campos seguidos desde {{1}}", () => {
    expect(templateParamCount("Hola {{1}}, tu viaje a {{2}}. {{1}}, ¿te llamo?")).toBe(2);
    expect(templateParamCount("Sin campos")).toBe(0);
  });
  it("rechaza campos salteados, llaves mal escritas y más de 10", () => {
    expect(templateParamCount("Hola {{2}}")).toBeNull();
    expect(templateParamCount("Hola {{1}")).toBeNull();
    expect(templateParamCount("Hola {nombre}}")).toBeNull();
    expect(templateParamCount(Array.from({ length: 11 }, (_, i) => `{{${i + 1}}}`).join(" "))).toBeNull();
  });
  it("vista previa con los campos llenos; los vacíos se ven", () => {
    expect(renderTemplate("Hola {{1}}, viaje a {{2}}", ["Lucía", "Cartagena"])).toBe("Hola Lucía, viaje a Cartagena");
    expect(renderTemplate("Hola {{1}}, viaje a {{2}}", ["Lucía"])).toBe("Hola Lucía, viaje a {{2}}");
  });
  it("un campo va en una sola línea, como exige Meta", () => {
    expect(templateParamProblem("")).toBe("Llena este campo.");
    expect(templateParamProblem("Cartagena\nBarú")).toMatch(/una sola línea/);
    expect(templateParamProblem("a     b")).toMatch(/espacios/);
    expect(templateParamProblem("Cartagena")).toBeNull();
  });
  it("nombre para Meta: minúsculas, sin tildes ni espacios", () => {
    expect(templateNameFrom("Cotización lista ✈")).toBe("cotizacion_lista");
    expect(templateNameFrom("  ")).toBe("");
  });
});

describe("motivo de No se entregó (RF-713, AC-722)", () => {
  it("cada código de Meta tiene un motivo en lenguaje de la agencia", () => {
    expect(deliveryErrorMessage("131047")).toMatch(/24 horas/);
    expect(deliveryErrorMessage("131026")).toMatch(/no tiene WhatsApp/);
    expect(deliveryErrorMessage("131030")).toMatch(/número de prueba/);
    expect(deliveryErrorMessage("sin_conexion")).toMatch(/no está conectado/);
    expect(deliveryErrorMessage("999999")).toMatch(/Reintenta/);
  });
  it("con la ventana cerrada, lo que sirve es una plantilla", () => {
    expect(retryIsTemplate("131047")).toBe(true);
    expect(retryIsTemplate("131026")).toBe(false);
  });
});
