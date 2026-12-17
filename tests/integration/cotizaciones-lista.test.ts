// SPEC-009 · Lista "Cotizaciones" del menú contra PostgreSQL real: una fila por cotización, pestañas,
// cajas, Mías, totales solo para quien ve costes, aislamiento entre agencias y guardado automático.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SessionUser } from "../../src/db/client";
import { addDays, colombiaToday } from "../../src/domain/quotes";
import { matchesSearch, tiles, toRow, type QuoteRow } from "../../src/domain/quote-list";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { createContact } from "../../src/server/contacts";
import { AppError } from "../../src/server/errors";
import { createOpportunity } from "../../src/server/opportunities";
import { createNextVersion, createQuote, decideQuoteVersion, listQuotes, quoteCountsByOpportunity, saveDraft, saveDraftPart, sendQuoteVersion, type DraftInput } from "../../src/server/quotes";
import { as, createUser, testDb } from "./helpers";

const t = testDb();
let adminA: SessionUser, asesorA: SessionUser, otroA: SessionUser, lecturaA: SessionUser, adminB: SessionUser;
let agencyA: string, agencyB: string, oppA: string, oppOtro: string, oppB: string;
const today = () => colombiaToday(new Date());

async function join(by: SessionUser, agencyId: string, who: SessionUser, role: "admin" | "asesor" | "lectura") {
  const inv = await as(t.db, by, (tx) => createInvitation(tx, { userId: by.id, agencyId, email: who.email, role, now: new Date() }));
  await as(t.db, who, (tx) => acceptInvitation(tx, inv.token));
}

const draft = (over: Partial<DraftInput> = {}): DraftInput => ({
  title: "Cartagena, 4 noches",
  clientName: "Laura Pineda",
  destination: "Cartagena",
  saleCurrency: "COP",
  validUntil: addDays(today(), 5),
  showItemPrices: true,
  items: [{ description: "Hotel", quantity: "4", unit: "noche", unitPrice: "750.000", unitCost: "600.000", costCurrency: "COP" }],
  ...over,
});

async function make(user: SessionUser, opp: string, d: DraftInput | null, agencyId = agencyA) {
  const q = await as(t.db, user, (tx) => createQuote(tx, user.id, agencyId, { opportunityId: opp, now: new Date() }));
  if (d) await as(t.db, user, (tx) => saveDraft(tx, user.id, agencyId, q.versionId, d));
  return q;
}
const send = (user: SessionUser, versionId: string) => as(t.db, user, (tx) => sendQuoteVersion(tx, user.id, agencyA, versionId));

async function rows(user: SessionUser, mine: boolean, now = new Date(), canWrite = true): Promise<QuoteRow[]> {
  const r = await as(t.db, user, (tx) => listQuotes(tx, user.id, user === adminB ? agencyB : agencyA, { mine }));
  return r.quotes.map((x) => toRow(x, now, canWrite && r.canSeeCosts)).filter((x): x is QuoteRow => x !== null);
}

let sinServicios: number, sinVigencia: number, lista: number, conV2: number, esperando: number, venceManana: number, aceptada: number, rechazada: number, delOtro: number;

beforeAll(async () => {
  adminA = await createUser(t.admin, "admin-lista-a");
  asesorA = await createUser(t.admin, "asesor-lista-a");
  otroA = await createUser(t.admin, "otro-lista-a");
  lecturaA = await createUser(t.admin, "lectura-lista-a");
  adminB = await createUser(t.admin, "admin-lista-b");
  agencyA = await as(t.db, adminA, (tx) => createAgency(tx, "Andes Lista"));
  agencyB = await as(t.db, adminB, (tx) => createAgency(tx, "Caribe Lista"));
  await join(adminA, agencyA, asesorA, "asesor");
  await join(adminA, agencyA, otroA, "asesor");
  await join(adminA, agencyA, lecturaA, "lectura");
  const c = await as(t.db, asesorA, (tx) => createContact(tx, asesorA.id, agencyA, { fullName: "Laura Pineda", phones: [], emails: [] }));
  oppA = await as(t.db, asesorA, (tx) => createOpportunity(tx, asesorA.id, agencyA, { contactId: c, destination: "Cartagena", travelers: 2 }));
  const c2 = await as(t.db, otroA, (tx) => createContact(tx, otroA.id, agencyA, { fullName: "Carlos Ruíz", phones: [], emails: [] }));
  oppOtro = await as(t.db, otroA, (tx) => createOpportunity(tx, otroA.id, agencyA, { contactId: c2, destination: "San Andrés" }));
  const cB = await as(t.db, adminB, (tx) => createContact(tx, adminB.id, agencyB, { fullName: "Persona B", phones: [], emails: [] }));
  oppB = await as(t.db, adminB, (tx) => createOpportunity(tx, adminB.id, agencyB, { contactId: cB, destination: "Cartagena" }));

  sinServicios = (await make(asesorA, oppA, null)).number;
  sinVigencia = (await make(asesorA, oppA, draft({ validUntil: null }))).number;
  lista = (await make(asesorA, oppA, draft())).number;
  const v1 = await make(asesorA, oppA, draft());
  conV2 = v1.number;
  await send(asesorA, v1.versionId);
  await as(t.db, asesorA, (tx) => createNextVersion(tx, asesorA.id, agencyA, v1.versionId));
  const e = await make(asesorA, oppA, draft({ validUntil: addDays(today(), 5) }));
  esperando = e.number;
  await send(asesorA, e.versionId);
  const m = await make(asesorA, oppA, draft({ validUntil: addDays(today(), 1), items: [{ description: "Vuelo", quantity: "2", unit: "persona", unitPrice: "1.000.000", unitCost: "900.000", costCurrency: "COP" }] }));
  venceManana = m.number;
  await send(asesorA, m.versionId);
  const a = await make(asesorA, oppA, draft());
  aceptada = a.number;
  await send(asesorA, a.versionId);
  await as(t.db, asesorA, (tx) => decideQuoteVersion(tx, asesorA.id, agencyA, a.versionId, "aceptada"));
  const r = await make(asesorA, oppA, draft());
  rechazada = r.number;
  await send(asesorA, r.versionId);
  await as(t.db, asesorA, (tx) => decideQuoteVersion(tx, asesorA.id, agencyA, r.versionId, "rechazada"));
  delOtro = (await make(otroA, oppOtro, draft({ clientName: "Carlos Ruíz", destination: "San Andrés" }))).number;
  await make(adminB, oppB, draft(), agencyB);
});

afterAll(() => t.close());

const byNumber = (rs: QuoteRow[], n: number) => rs.find((r) => r.number === n)!;

describe("lista de cotizaciones (SPEC-009)", () => {
  it("AC-901: una sola fila por cotización; con v2 en borrador va a Por terminar y no a Esperando", async () => {
    const rs = await rows(asesorA, false);
    expect(rs.filter((r) => r.number === conV2)).toHaveLength(1);
    const r = byNumber(rs, conV2);
    expect(r.tab).toBe("por_terminar");
    expect(r.main.version).toBe(2);
    expect(r.current?.version).toBe(1);
    expect(r.current?.status).toBe("enviada");
  });

  it("AC-902: cada una en su pestaña y las cajas cuentan esperando y aceptadas del mes", async () => {
    const rs = await rows(asesorA, false);
    expect(byNumber(rs, esperando).tab).toBe("esperando");
    expect(byNumber(rs, aceptada).tab).toBe("aceptadas");
    expect(byNumber(rs, rechazada).tab).toBe("cerradas");
    const t1 = tiles(rs, new Date());
    expect(t1.esperando.count).toBe(2);
    expect(t1.esperando.sums.COP).toBe("5000000");
    expect(t1.aceptadasMes).toEqual({ count: 1, sums: { COP: "3000000" } });
    // Pasados 10 días, la que esperaba ya venció y pasa a Rechazadas o vencidas.
    const later = await rows(asesorA, false, new Date(Date.now() + 10 * 86_400_000));
    expect(byNumber(later, esperando).displayStatus).toBe("vencida");
    expect(byNumber(later, esperando).tab).toBe("cerradas");
  });

  it("AC-903: la que vence mañana cuenta en la caja y dice «vence mañana» con Registrar respuesta", async () => {
    const rs = await rows(asesorA, false);
    const r = byNumber(rs, venceManana);
    expect(r.next).toMatchObject({ kind: "responder", label: "Registrar respuesta", hint: "vence mañana" });
    expect(tiles(rs, new Date()).vencenPronto).toBe(1);
  });

  it("AC-906: siguiente paso de los borradores según lo que falta", async () => {
    const rs = await rows(asesorA, false);
    expect(byNumber(rs, sinServicios).next).toMatchObject({ kind: "agregar", hint: "Falta: servicios" });
    expect(byNumber(rs, sinVigencia).next).toMatchObject({ kind: "terminar", hint: "Falta: vigencia" });
    expect(byNumber(rs, lista).next).toMatchObject({ kind: "terminar", hint: "Lista para enviar" });
    expect(byNumber(rs, lista).main.saleTotal).toBe("3000000.00");
  });

  it("AC-905: Mías solo trae viajes míos o cotizaciones que creé; la búsqueda ignora tildes y busca por número", async () => {
    const mine = await rows(asesorA, true);
    expect(mine.some((r) => r.number === delOtro)).toBe(false);
    expect(mine.some((r) => r.number === lista)).toBe(true);
    const all = await rows(asesorA, false);
    const carlos = byNumber(all, delOtro);
    expect(matchesSearch(carlos, "ruiz")).toBe(true);
    expect(matchesSearch(carlos, "san andres")).toBe(true);
    expect(matchesSearch(byNumber(all, lista), "carta")).toBe(true);
    expect(matchesSearch(carlos, "carta")).toBe(false);
    expect(matchesSearch(byNumber(all, lista), String(lista).padStart(4, "0"))).toBe(true);
  });

  it("AC-904: Lectura ve la lista sin totales de borradores ni lo que les falta; las enviadas sí con total", async () => {
    const r = await as(t.db, lecturaA, (tx) => listQuotes(tx, lecturaA.id, agencyA, { mine: false }));
    expect(r.canSeeCosts).toBe(false);
    const rs = r.quotes.map((x) => toRow(x, new Date(), false)).filter((x): x is QuoteRow => x !== null);
    expect(byNumber(rs, lista).main.saleTotal).toBeNull();
    expect(byNumber(rs, lista).next).toMatchObject({ kind: "ver_borrador", hint: "En preparación" });
    expect(byNumber(rs, esperando).main.saleTotal).toBe("3000000.00");
  });

  it("AC-904: la agencia B nunca ve cotizaciones de la A", async () => {
    const rs = await rows(adminB, false);
    expect(rs).toHaveLength(1);
    const counts = await as(t.db, adminB, (tx) => quoteCountsByOpportunity(tx, adminB.id, agencyB));
    expect([...counts.keys()]).toEqual([oppB]);
  });

  it("AC-907: crear desde el menú con un viaje propio toma sus datos; Lectura no puede crear", async () => {
    const q = await as(t.db, asesorA, (tx) => createQuote(tx, asesorA.id, agencyA, { opportunityId: oppA, now: new Date() }));
    const [v] = await t.admin`select client_name, destination, status, version from quote_versions where id = ${q.versionId}`;
    expect(v).toMatchObject({ client_name: "Laura Pineda", destination: "Cartagena", status: "borrador", version: 1 });
    const counts = await as(t.db, asesorA, (tx) => quoteCountsByOpportunity(tx, asesorA.id, agencyA));
    expect(counts.get(oppA)).toBeGreaterThan(1);
    await expect(as(t.db, lecturaA, (tx) => createQuote(tx, lecturaA.id, agencyA, { opportunityId: oppA, now: new Date() }))).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "permission_denied");
  });

  it("AC-907: crear desde el menú con un viaje de otra agencia da «no encontrado»", async () => {
    await expect(as(t.db, asesorA, (tx) => createQuote(tx, asesorA.id, agencyA, { opportunityId: oppB, now: new Date() }))).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "not_found");
  });

  it("AC-912: el guardado automático de una versión enviada se rechaza y no la cambia", async () => {
    const q = await make(asesorA, oppA, draft());
    await send(asesorA, q.versionId);
    await expect(as(t.db, asesorA, (tx) => saveDraftPart(tx, asesorA.id, agencyA, q.versionId, draft({ title: "Cambiado" })))).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "quote_version_locked");
    const [row] = await t.admin`select title from quote_versions where id = ${q.versionId}`;
    expect(row.title).toBe("Cartagena, 4 noches");
  });
});
