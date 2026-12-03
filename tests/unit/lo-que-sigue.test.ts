// SPEC-006 parte A · Texto del resultado de una tarea hecha sola al responder.
import { describe, expect, it, vi } from "vitest";

// crm-ui es de servidor; aquí solo se prueba su texto.
vi.mock("server-only", () => ({}));
const { describeActivity } = await import("../../src/app/app/crm-ui");
import { doneOnReplyResult } from "../../src/domain/inbox";

describe("doneOnReplyResult (RF-601)", () => {
  it("dice quién respondió y por qué canal", () => {
    expect(doneOnReplyResult("Ana", "whatsapp")).toBe("Hecha sola: Ana respondió el mensaje en la Bandeja por WhatsApp");
    expect(doneOnReplyResult("Luis", "correo")).toBe("Hecha sola: Luis respondió el mensaje en la Bandeja por correo");
    expect(doneOnReplyResult("Ana", "chat")).toBe("Hecha sola: Ana respondió el mensaje en la Bandeja por el chat");
  });
  it("sin nombre usa un texto neutro", () => {
    expect(doneOnReplyResult("", "whatsapp")).toBe("Hecha sola: Alguien del equipo respondió el mensaje en la Bandeja por WhatsApp");
  });
});

describe("historial de una tarea hecha sola (AC-602)", () => {
  it("dice que se completó al responder en la Bandeja", () => {
    expect(describeActivity("tarea.completada", { titulo: "Saludo de recibido por WhatsApp", resultado: "x", al_responder: true }, [])).toBe(
      "Tarea completada al responder en la Bandeja: «Saludo de recibido por WhatsApp»",
    );
    expect(describeActivity("tarea.completada", { titulo: "Llamar", resultado: "Listo" }, [])).toBe("Tarea completada: Llamar. Resultado: Listo");
  });
});
