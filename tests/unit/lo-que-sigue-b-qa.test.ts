// QA independiente SPEC-006 parte B: fin del día en Colombia y orden de "Lo que sigue".
import { describe, expect, it } from "vitest";
import { buildNextUp, nextUpGroup, type MessageItem, type NextUpItem, type TaskItemData } from "@/domain/next-up";

const base = { contactId: "c1", contactName: "Ana", opportunityId: null, destination: null, stageName: null, ownerId: "u" };
const task = (key: string, dueAt: string, contactId = "c1"): TaskItemData => ({ ...base, contactId, key, tag: "tarea", taskId: key, title: key, kind: "tarea", dueAt: new Date(dueAt), priority: "media", templateId: null, message: null, editLevel: null });
const msg = (key: string, over: Partial<MessageItem> = {}): MessageItem => ({ ...base, key, tag: "mensaje", conversationId: key, replyDueAt: null, lastInboundAt: null, overdue: false, preview: null, ...over });

describe("QA B: fin del día en hora de Colombia", () => {
  // 3 dic 2026 22:00 en Bogotá = 4 dic 03:00 UTC (el servidor ya está en "mañana" en UTC).
  const now = new Date("2026-12-04T03:00:00Z");
  it("una tarea a las 23:30 de Bogotá es de Hoy; a las 00:00 de Bogotá del día siguiente es Más adelante", () => {
    expect(nextUpGroup(task("a", "2026-12-04T04:30:00Z"), now)).toBe("hoy");
    expect(nextUpGroup(task("b", "2026-12-04T05:00:00Z"), now)).toBe("mas_adelante");
  });
  it("una tarea de las 08:00 de Bogotá de hoy ya vencida sigue en Hoy", () => {
    expect(nextUpGroup(task("c", "2026-12-03T13:00:00Z"), now)).toBe("hoy");
  });
});

describe("QA B: orden y una sola fila por cliente", () => {
  const now = new Date("2026-12-03T15:00:00Z");
  it("en Ahora, los vencidos van antes aunque otro mensaje llegara antes", () => {
    const items: NextUpItem[] = [
      msg("m1", { contactId: "c1", contactName: "Uno", replyDueAt: new Date("2026-12-03T20:00:00Z"), lastInboundAt: new Date("2026-12-03T10:00:00Z") }),
      msg("m2", { contactId: "c2", contactName: "Dos", overdue: true, replyDueAt: new Date("2026-12-03T14:00:00Z"), lastInboundAt: new Date("2026-12-03T13:00:00Z") }),
    ];
    expect(buildNextUp(items, now).ahora.map((r) => r.contactName)).toEqual(["Dos", "Uno"]);
  });
  it("un cliente con tarea vencida y otra de la semana sale una vez, con la vencida, en Hoy", () => {
    const r = buildNextUp([task("t2", "2026-12-08T15:00:00Z"), task("t1", "2026-12-02T15:00:00Z")], now);
    expect(r.hoy).toHaveLength(1);
    expect(r.mas_adelante).toHaveLength(0);
    expect(r.hoy[0].main.key).toBe("t1");
    expect(r.hoy[0].more.map((m) => m.key)).toEqual(["t2"]);
  });
  it("un cliente con mensaje y tarea vencida sale solo en Ahora", () => {
    const r = buildNextUp([task("t1", "2026-12-02T15:00:00Z"), msg("m1")], now);
    expect(r.ahora).toHaveLength(1);
    expect(r.hoy).toHaveLength(0);
  });
  it("sin nada, los tres grupos quedan vacíos", () => {
    expect(buildNextUp([], now)).toEqual({ ahora: [], hoy: [], mas_adelante: [] });
  });
});
