// SPEC-006 parte A · Texto del resultado de una tarea hecha sola al responder.
import { describe, expect, it } from "vitest";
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
