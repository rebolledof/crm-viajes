// SPEC-006 parte C · ficha del cliente: "Lo que sigue con…" y línea de tiempo (AC-620 a AC-624).
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { withAnon, type SessionUser } from "../../src/db/client";
import { inboundChannels } from "../../src/db/schema";
import type { WebFormData } from "../../src/domain/inbox";
import { addDays, colombiaToday } from "../../src/domain/quotes";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { createContact } from "../../src/server/contacts";
import { updateInboxSettings } from "../../src/server/inbox";
import { createOpportunity, moveOpportunity } from "../../src/server/opportunities";
import { submitWebForm } from "../../src/server/public-form";
import { createQuote, saveDraft, sendQuoteVersion } from "../../src/server/quotes";
import { completeTask, createTask } from "../../src/server/tasks";
import { contactNextUp, contactTimeline } from "../../src/server/timeline";
import { as, createUser, testDb } from "./helpers";

const t = testDb();
afterAll(() => t.close());

type Agency = { id: string; formKey: string; admin: SessionUser; ana: SessionUser; luis: SessionUser; lectura: SessionUser };

async function newAgency(name: string): Promise<Agency> {
  const admin = await createUser(t.admin, "adm");
  const ana = await createUser(t.admin, "ana");
  const luis = await createUser(t.admin, "luis");
  const lectura = await createUser(t.admin, "lec");
  const id = await as(t.db, admin, (tx) => createAgency(tx, `${name} ${admin.id.slice(0, 6)}`));
  for (const [who, role] of [[ana, "asesor"], [luis, "asesor"], [lectura, "lectura"]] as const) {
    const inv = await as(t.db, admin, (tx) => createInvitation(tx, { userId: admin.id, agencyId: id, email: who.email, role, now: new Date() }));
    await as(t.db, who, (tx) => acceptInvitation(tx, inv.token));
  }
  await as(t.db, admin, (tx) => updateInboxSettings(tx, admin.id, id, { maxMinutes: 30, privacyUrl: null, formActive: true, chatActive: false }));
  const chs = await t.db.select().from(inboundChannels).where(eq(inboundChannels.agencyId, id));
  return { id, formKey: chs.find((c) => c.kind === "formulario")!.publicKey, admin, ana, luis, lectura };
}

let ip = 0;
const rnd = () => String(1000000 + Math.floor(Math.random() * 8999999));
const form = (over: Partial<WebFormData> = {}): WebFormData => ({ name: "Laura Ficha", phone: `+57304${rnd()}`, email: null, destination: "Cartagena", dates: null, travelers: 2, message: "Hola, quiero ir a Cartagena", ...over });
const submit = (a: Agency, d: WebFormData) => withAnon(t.db, (tx) => submitWebForm(tx, a.formKey, d, `10.8.0.${++ip}`));
const contact = (a: Agency, who: SessionUser, fullName: string) =>
  as(t.db, who, (tx) => createContact(tx, who.id, a.id, { fullName, phones: [{ raw: `+57 305 ${rnd()}` }], emails: [], ownerId: who.id }));
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);
const ago = (min: number) => new Date(Date.now() - min * 60_000);

async function sentQuote(a: Agency, opp: string) {
  const q = await as(t.db, a.ana, (tx) => createQuote(tx, a.ana.id, a.id, { opportunityId: opp, now: new Date() }));
  await as(t.db, a.ana, (tx) =>
    saveDraft(tx, a.ana.id, a.id, q.versionId, {
      title: "Cartagena 3 noches",
      clientName: "Laura",
      destination: "Cartagena",
      travelStart: "2027-02-01",
      travelEnd: "2027-02-04",
      travelers: "2",
      saleCurrency: "COP",
      exchangeRate: "4.000",
      includes: "",
      validUntil: addDays(colombiaToday(new Date()), 10),
      showItemPrices: true,
      items: [{ description: "Hotel", supplier: "Hotel del ejemplo", quantity: "3", unit: "noche", unitPrice: "500.000", unitCost: "300.000", costCurrency: "COP" }],
    } as never),
  );
  await as(t.db, a.ana, (tx) => sendQuoteVersion(tx, a.ana.id, a.id, q.versionId));
  return q.versionId;
}

describe("Ficha del cliente: lo que sigue (SPEC-006 parte C)", () => {
  it("AC-620: con un mensaje sin responder y una llamada mañana, lo que sigue es responder el mensaje", async () => {
    const a = await newAgency("Ficha 620");
    const conv = await submit(a, form({ name: "Laura Gómez" }));
    const [c] = await t.admin<{ contact_id: string; opportunity_id: string }[]>`select contact_id, opportunity_id from public.conversations where id = ${conv}`;
    await t.admin`update public.tasks set status = 'cancelada' where contact_id = ${c.contact_id}`;
    await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: c.contact_id, opportunityId: c.opportunity_id, kind: "llamada", title: "Llamar a Laura", dueAt: inHours(24), assigneeId: a.ana.id }));
    const r = await as(t.db, a.ana, (tx) => contactNextUp(tx, a.ana.id, a.id, c.contact_id, new Date()));
    expect(r.main).toMatchObject({ tag: "mensaje", conversationId: conv });
    expect(r.more).toHaveLength(1);
    expect(r.more[0]).toMatchObject({ tag: "tarea", title: "Llamar a Laura" });
  });

  it("AC-621: con solo la llamada de Luis, la franja la muestra de Luis y Ana la puede marcar hecha", async () => {
    const a = await newAgency("Ficha 621");
    const laura = await contact(a, a.ana, "Laura Llamada");
    const task = await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: laura, kind: "llamada", title: "Llamar a Laura", dueAt: inHours(24), assigneeId: a.luis.id }));
    const r = await as(t.db, a.ana, (tx) => contactNextUp(tx, a.ana.id, a.id, laura, new Date()));
    expect(r.main).toMatchObject({ tag: "tarea", kind: "llamada", ownerId: a.luis.id });
    expect(r.more).toEqual([]);
    await as(t.db, a.ana, (tx) => completeTask(tx, a.ana.id, a.id, task, "Confirmó fechas del 20 al 24"));
    const after = await as(t.db, a.ana, (tx) => contactNextUp(tx, a.ana.id, a.id, laura, new Date()));
    expect(after.main).toBeNull();
    // Y la línea de tiempo lo cuenta con la persona que lo hizo.
    const tl = await as(t.db, a.ana, (tx) => contactTimeline(tx, a.ana.id, a.id, laura));
    const done = tl.entries.find((e) => e.source === "actividad" && e.kind === "tarea.completada");
    expect(done).toMatchObject({ tag: "tarea", actorId: a.ana.id });
  });

  it("AC-624: sin nada pendiente no hay nada que mostrar", async () => {
    const a = await newAgency("Ficha 624");
    const laura = await contact(a, a.ana, "Laura Tranquila");
    const r = await as(t.db, a.ana, (tx) => contactNextUp(tx, a.ana.id, a.id, laura, new Date()));
    expect(r).toEqual({ main: null, more: [] });
  });

  it("RF-606: muestra lo del cliente sea de quien sea, pero no lo de otros clientes", async () => {
    const a = await newAgency("Ficha 606");
    const laura = await contact(a, a.ana, "Laura Propia");
    const pedro = await contact(a, a.ana, "Pedro Ajeno");
    await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: pedro, kind: "tarea", title: "De Pedro", dueAt: inHours(-1), assigneeId: a.ana.id }));
    await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: laura, kind: "tarea", title: "De Laura, de Luis", dueAt: inHours(3), assigneeId: a.luis.id }));
    const r = await as(t.db, a.lectura, (tx) => contactNextUp(tx, a.lectura.id, a.id, laura, new Date()));
    expect(r.main).toMatchObject({ title: "De Laura, de Luis" });
    expect(r.more).toEqual([]);
  });
});

describe("Ficha del cliente: línea de tiempo (SPEC-006 parte C)", () => {
  it("AC-622: mensaje, respuesta, tarea hecha, cambio de etapa y cotización, del más reciente al más antiguo", async () => {
    const a = await newAgency("Ficha 622");
    const conv = await submit(a, form({ name: "Laura Línea" }));
    const [c] = await t.admin<{ contact_id: string; opportunity_id: string; agency_id: string }[]>`select contact_id, opportunity_id, agency_id from public.conversations where id = ${conv}`;
    await t.admin`update public.messages set created_at = ${ago(60)} where conversation_id = ${conv}`;
    await t.admin`update public.activities set created_at = ${ago(61)} where contact_id = ${c.contact_id}`;
    await t.admin`insert into public.messages (agency_id, conversation_id, direction, via, body, author_id, created_at) values (${a.id}, ${conv}, 'saliente', 'whatsapp', 'Hola Laura, te escribo con opciones', ${a.ana.id}, ${ago(50)})`;
    const task = await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: c.contact_id, kind: "llamada", title: "Llamar a Laura", dueAt: inHours(1), assigneeId: a.ana.id }));
    await as(t.db, a.ana, (tx) => completeTask(tx, a.ana.id, a.id, task, "Quiere ir en febrero"));
    await t.admin`update public.activities set created_at = ${ago(40)} where contact_id = ${c.contact_id} and kind like 'tarea.%' and created_at > ${ago(45)}`;
    const [stage] = await t.admin<{ id: string }[]>`select id from public.pipeline_stages where agency_id = ${a.id} and kind = 'abierta' order by position desc limit 1`;
    await as(t.db, a.admin, (tx) => moveOpportunity(tx, a.admin.id, a.id, c.opportunity_id, { stageId: stage.id }));
    await t.admin`update public.activities set created_at = ${ago(30)} where contact_id = ${c.contact_id} and kind like 'oportunidad.%' and created_at > ${ago(35)}`;
    const versionId = await sentQuote(a, c.opportunity_id);

    const tl = await as(t.db, a.ana, (tx) => contactTimeline(tx, a.ana.id, a.id, c.contact_id));
    const times = tl.entries.map((e) => e.at.getTime());
    expect([...times].sort((x, y) => y - x)).toEqual(times);
    expect(tl.hasMore).toBe(false);
    const tags = tl.entries.map((e) => e.tag);
    for (const tag of ["mensaje", "tarea", "viaje", "cotizacion"]) expect(tags).toContain(tag);

    const quote = tl.entries.find((e) => e.source === "cotizacion");
    expect(quote).toMatchObject({ event: "enviada", actorId: a.ana.id, href: `/app/cotizaciones/${versionId}`, saleCurrency: "COP" });
    expect(tl.entries.indexOf(quote!)).toBeLessThan(3);
    const incoming = tl.entries.find((e) => e.source === "mensaje" && e.direction === "entrante");
    const outgoing = tl.entries.find((e) => e.source === "mensaje" && e.direction === "saliente");
    expect(incoming).toMatchObject({ writtenName: "Laura Línea", conversationId: conv, href: `/app/bandeja?f=todas&c=${conv}` });
    expect(outgoing).toMatchObject({ actorId: a.ana.id, via: "whatsapp" });
    expect(tl.entries.indexOf(outgoing!)).toBeLessThan(tl.entries.indexOf(incoming!));
    // Lo que ya se ve como mensaje no se repite como actividad.
    expect(tl.entries.some((e) => e.source === "actividad" && e.kind === "bandeja.recibido")).toBe(false);
    const done = tl.entries.find((e) => e.source === "actividad" && e.kind === "tarea.completada")!;
    const moved = tl.entries.find((e) => e.source === "actividad" && e.tag === "viaje" && e.kind.startsWith("oportunidad.") && e.actorId === a.admin.id);
    expect(moved).toBeDefined();
    expect(tl.entries.indexOf(moved!)).toBeLessThan(tl.entries.indexOf(done));
    expect(tl.entries.indexOf(done)).toBeGreaterThan(tl.entries.indexOf(quote!));
  });

  it("AC-623: Lectura ve el total de venta de la cotización, sin coste ni margen", async () => {
    const a = await newAgency("Ficha 623");
    const laura = await contact(a, a.ana, "Laura Cotización");
    const opp = await as(t.db, a.ana, (tx) => createOpportunity(tx, a.ana.id, a.id, { contactId: laura, destination: "Cartagena", ownerId: a.ana.id }));
    await sentQuote(a, opp);
    const tl = await as(t.db, a.lectura, (tx) => contactTimeline(tx, a.lectura.id, a.id, laura));
    const quote = tl.entries.find((e) => e.source === "cotizacion")!;
    expect(quote).toBeDefined();
    expect(Number(quote.source === "cotizacion" && quote.saleTotal)).toBeGreaterThan(0);
    const keys = Object.keys(quote).join(" ").toLowerCase();
    expect(keys).not.toMatch(/cost|margin|margen|coste/);
    expect(JSON.stringify(tl.entries)).not.toMatch(/300\.000|300000|costTotal|margin/i);
  });

  it("RF-607: otra agencia no ve ni la franja ni la línea de tiempo del cliente", async () => {
    const a = await newAgency("Ficha 607a");
    const b = await newAgency("Ficha 607b");
    const laura = await contact(a, a.ana, "Laura Privada");
    await expect(as(t.db, b.admin, (tx) => contactTimeline(tx, b.admin.id, b.id, laura))).rejects.toMatchObject({ code: "not_found" });
    await expect(as(t.db, b.admin, (tx) => contactNextUp(tx, b.admin.id, b.id, laura, new Date()))).rejects.toMatchObject({ code: "not_found" });
    // Y con la agencia propia pero sin ser miembro, tampoco.
    await expect(as(t.db, b.admin, (tx) => contactTimeline(tx, b.admin.id, a.id, laura))).rejects.toBeTruthy();
  });

  it("Ver más: pide de a 50 y avisa si hay más", async () => {
    const a = await newAgency("Ficha más");
    const laura = await contact(a, a.ana, "Laura Muchas");
    await t.admin`insert into public.activities (agency_id, contact_id, actor_id, kind, data, created_at) select ${a.id}, ${laura}, ${a.ana.id}, 'contacto.nota', '{}'::jsonb, now() - (g || ' minutes')::interval from generate_series(1, 60) g`;
    const first = await as(t.db, a.ana, (tx) => contactTimeline(tx, a.ana.id, a.id, laura));
    expect(first.entries).toHaveLength(50);
    expect(first.hasMore).toBe(true);
    const all = await as(t.db, a.ana, (tx) => contactTimeline(tx, a.ana.id, a.id, laura, 100));
    expect(all.hasMore).toBe(false);
    expect(all.entries.length).toBeGreaterThanOrEqual(60);
  });
});
