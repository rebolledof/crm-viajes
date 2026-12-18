// SPEC-009 · Reglas puras de la lista de cotizaciones.
import { describe, expect, it } from "vitest";
import { fold, matchesSearch, missingForDraft, parseQuoteTab, sortRows, tiles, toRow, type ListQuote, type ListVersion } from "../../src/domain/quote-list";

const now = new Date("2026-12-16T20:00:00Z"); // 16 dic, 3 p. m. en Colombia
const v = (over: Partial<ListVersion>): ListVersion => ({ id: "v", version: 1, status: "borrador", validUntil: "2026-12-20", saleCurrency: "COP", saleTotal: "100", sentAt: null, decidedAt: null, updatedAt: new Date("2026-12-15T12:00:00Z"), ...over });
const q = (versions: ListVersion[], over: Partial<ListQuote> = {}): ListQuote => ({ id: "q", number: 14, clientName: "Laura Gómez", destination: "Cartagena", travelStart: null, travelEnd: null, travelers: 2, opportunityId: "o", ownerId: null, versions, draftFacts: { items: 1, needsRate: false }, ...over });

describe("toRow (RF-901, RF-902)", () => {
  it("borrador sin servicios → Agregar servicios", () => {
    const r = toRow(q([v({})], { draftFacts: { items: 0, needsRate: false } }), now, true)!;
    expect(r.next).toEqual({ kind: "agregar", label: "Agregar servicios", hint: "Falta: servicios" });
  });
  it("borrador con vigencia vencida y tipo de cambio pendiente", () => {
    const r = toRow(q([v({ validUntil: "2026-12-01" })], { draftFacts: { items: 2, needsRate: true } }), now, true)!;
    expect(r.next.hint).toBe("Falta: vigencia, tipo de cambio");
  });
  it("sin permiso de escribir, el borrador se ve «En preparación»", () => {
    expect(toRow(q([v({})]), now, false)!.next.kind).toBe("ver_borrador");
  });
  it("enviada que vence hoy", () => {
    const r = toRow(q([v({ status: "enviada", validUntil: "2026-12-16" })], { draftFacts: null }), now, true)!;
    expect(r.tab).toBe("esperando");
    expect(r.next.hint).toBe("vence hoy");
    expect(r.daysToExpire).toBe(0);
  });
  it("enviada vencida → Rechazadas o vencidas", () => {
    const r = toRow(q([v({ status: "enviada", validUntil: "2026-12-10" })], { draftFacts: null }), now, true)!;
    expect(r.displayStatus).toBe("vencida");
    expect(r.tab).toBe("cerradas");
  });
  it("sin versiones no hay fila", () => {
    expect(toRow(q([]), now, true)).toBeNull();
  });
});

describe("tiles (RF-903)", () => {
  it("vencen pronto cuenta la enviada aunque tenga borrador; aceptadas solo del mes de Colombia", () => {
    const rows = [
      toRow(q([v({ version: 1, status: "enviada", validUntil: "2026-12-18", saleTotal: "50" }), v({ id: "b", version: 2 })]), now, true)!,
      toRow(q([v({ status: "aceptada", decidedAt: new Date("2026-12-01T04:00:00Z"), saleTotal: "70" })], { draftFacts: null }), now, true)!, // 30 nov en Colombia
      toRow(q([v({ status: "aceptada", decidedAt: new Date("2026-12-02T12:00:00Z"), saleTotal: "30", saleCurrency: "USD" })], { draftFacts: null }), now, true)!,
    ];
    const t = tiles(rows, now);
    expect(t.vencenPronto).toBe(1);
    expect(t.porTerminar).toBe(1);
    expect(t.esperando.count).toBe(0);
    expect(t.aceptadasMes).toEqual({ count: 1, sums: { USD: "30" } });
    expect(t.tabs).toEqual({ todas: 3, por_terminar: 1, esperando: 0, aceptadas: 2, cerradas: 0 });
  });
});

describe("búsqueda y orden", () => {
  it("sin tildes, mayúsculas y por número con o sin ceros", () => {
    expect(fold("Gómez")).toBe("gomez");
    expect(matchesSearch({ number: 14, clientName: "Laura Gómez", destination: "Cartagena" }, "GOMEZ")).toBe(true);
    expect(matchesSearch({ number: 14, clientName: "Laura", destination: null }, "0014")).toBe(true);
    expect(matchesSearch({ number: 14, clientName: "Laura", destination: null }, "N.º 14")).toBe(true);
    expect(matchesSearch({ number: 140, clientName: "Laura", destination: null }, "14")).toBe(false);
  });
  it("esperando: primero la que vence antes", () => {
    const a = toRow(q([v({ status: "enviada", validUntil: "2026-12-25" })], { number: 1, draftFacts: null }), now, true)!;
    const b = toRow(q([v({ status: "enviada", validUntil: "2026-12-17" })], { number: 2, draftFacts: null }), now, true)!;
    expect(sortRows([a, b], "esperando").map((r) => r.number)).toEqual([2, 1]);
  });
  it("pestaña desconocida → Todas; missingForDraft sin nada pendiente", () => {
    expect(parseQuoteTab("x")).toBe("todas");
    expect(missingForDraft(v({}), { items: 3, needsRate: false }, "2026-12-16")).toEqual([]);
  });
});

describe("SPEC-011: entrega fallida (prueba independiente H-8)", () => {
  it("una enviada cuyo mensaje no se entregó tiene como siguiente paso reintentar el envío", () => {
    const sent = v({ status: "enviada", sentAt: now, delivery: { via: "correo", status: "fallido" } });
    expect(toRow(q([sent]), now, true)!.next).toEqual({ kind: "reintentar", label: "Reintentar el envío", hint: "El correo no se entregó" });
    expect(toRow(q([sent]), now, false)!.next.kind).toBe("responder");
    expect(toRow(q([{ ...sent, delivery: { via: "whatsapp", status: "entregado" } }]), now, true)!.next.kind).toBe("responder");
  });
});
