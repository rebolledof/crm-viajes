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

// SPEC-006 parte B · reglas puras de "Lo que sigue".
import { buildNextUp, moreLabel, mostUrgent, nextUpAction, nextUpGroup, type NextUpItem } from "../../src/domain/next-up";

describe("Lo que sigue: grupos, orden y acción (RF-603)", () => {
  const now = new Date("2026-12-03T15:00:00Z"); // 10:00 en Colombia
  const base = { opportunityId: null, destination: null, stageName: null, ownerId: "u1" };
  const msg = (contactId: string, overdue: boolean, replyDueAt: string): NextUpItem => ({ ...base, tag: "mensaje", key: `m-${contactId}-${replyDueAt}`, contactId, contactName: contactId, conversationId: "c", replyDueAt: new Date(replyDueAt), lastInboundAt: null, overdue, preview: null });
  const task = (contactId: string, kind: string, dueAt: string): NextUpItem => ({ ...base, tag: "tarea", key: `t-${contactId}-${dueAt}`, contactId, contactName: contactId, taskId: "t", title: "x", kind, dueAt: new Date(dueAt), priority: "media", templateId: null, message: null, editLevel: null });
  const quote = (contactId: string, expiresAt: string): NextUpItem => ({ ...base, tag: "cotizacion", key: `q-${contactId}`, contactId, contactName: contactId, versionId: "v", number: 7, daysToExpire: 1, expiresAt: new Date(expiresAt) });
  const trip = (contactId: string): NextUpItem => ({ ...base, tag: "viaje", key: `v-${contactId}`, contactId, contactName: contactId, opportunityId: "o", updatedAt: new Date("2026-11-01T00:00:00Z") });

  it("la acción depende de lo que es", () => {
    expect(nextUpAction(msg("a", false, "2026-12-03T16:00:00Z"))).toBe("responder");
    expect(nextUpAction(task("a", "llamada", "2026-12-03T16:00:00Z"))).toBe("llamar");
    expect(nextUpAction(task("a", "whatsapp", "2026-12-03T16:00:00Z"))).toBe("whatsapp");
    expect(nextUpAction(task("a", "correo", "2026-12-03T16:00:00Z"))).toBe("correo");
    expect(nextUpAction(task("a", "reunion", "2026-12-03T16:00:00Z"))).toBe("hacer");
    expect(nextUpAction(quote("a", "2026-12-04T23:59:00-05:00"))).toBe("revisar_cotizacion");
    expect(nextUpAction(trip("a"))).toBe("decidir");
  });

  it("grupos: mensajes ahora; hoy o vencido, cotización y viaje sin tarea hoy; después, más adelante", () => {
    expect(nextUpGroup(msg("a", false, "2026-12-05T16:00:00Z"), now)).toBe("ahora");
    expect(nextUpGroup(task("a", "tarea", "2026-12-01T16:00:00Z"), now)).toBe("hoy");
    expect(nextUpGroup(task("a", "tarea", "2026-12-04T04:00:00Z"), now)).toBe("hoy"); // 11 p. m. en Colombia
    expect(nextUpGroup(task("a", "tarea", "2026-12-04T06:00:00Z"), now)).toBe("mas_adelante");
    expect(nextUpGroup(quote("a", "2026-12-04T23:59:00-05:00"), now)).toBe("hoy");
    expect(nextUpGroup(trip("a"), now)).toBe("hoy");
  });

  it("una fila por cliente con lo más urgente; en Ahora primero los sin responder; viaje sin tarea al final de Hoy", () => {
    const g = buildNextUp(
      [
        trip("pedro"),
        task("laura", "llamada", "2026-12-03T16:00:00Z"),
        msg("ana", false, "2026-12-03T15:10:00Z"),
        msg("laura", true, "2026-12-03T15:30:00Z"),
        quote("marta", "2026-12-04T23:59:00-05:00"),
        task("pedro2", "tarea", "2026-12-02T16:00:00Z"),
      ],
      now,
    );
    expect(g.ahora.map((r) => [r.contactId, r.more.length])).toEqual([
      ["laura", 1],
      ["ana", 0],
    ]);
    expect(g.hoy.map((r) => r.contactId)).toEqual(["pedro2", "marta", "pedro"]);
    expect(g.mas_adelante).toEqual([]);
  });

  it("mostUrgent y el texto de cosas de más", () => {
    expect(mostUrgent([], now)).toBeNull();
    expect(mostUrgent([task("l", "tarea", "2026-12-05T16:00:00Z"), msg("l", false, "2026-12-03T15:10:00Z")], now)?.tag).toBe("mensaje");
    expect(moreLabel(0)).toBeNull();
    expect(moreLabel(1)).toBe("y 1 cosa más");
    expect(moreLabel(3)).toBe("y 3 cosas más");
  });
});
