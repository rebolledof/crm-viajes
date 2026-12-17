// SPEC-008 · pantalla del viaje: canales del cliente y "Lo que ha pasado en este viaje" (AC-800 a AC-809).
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { withAnon, type SessionUser } from "../../src/db/client";
import { inboundChannels } from "../../src/db/schema";
import type { WebFormData } from "../../src/domain/inbox";
import { addDays, colombiaToday } from "../../src/domain/quotes";
import { tripPrimary } from "../../src/domain/trip-channels";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { createContact, openEmail, recordConsent } from "../../src/server/contacts";
import { updateInboxSettings } from "../../src/server/inbox";
import { createOpportunity, moveOpportunity } from "../../src/server/opportunities";
import { submitWebForm } from "../../src/server/public-form";
import { createQuote, saveDraft, sendQuoteVersion } from "../../src/server/quotes";
import { completeTask, createTask, openTaskLink } from "../../src/server/tasks";
import { tripTimeline } from "../../src/server/timeline";
import { doneOnReplyTaskIds, tripChannels } from "../../src/server/trip-channels";
import { as, createUser, testDb } from "./helpers";

const t = testDb();
afterAll(() => t.close());

type Agency = { id: string; formKey: string; admin: SessionUser; ana: SessionUser; lectura: SessionUser };

async function newAgency(name: string): Promise<Agency> {
  const admin = await createUser(t.admin, "adm");
  const ana = await createUser(t.admin, "ana");
  const lectura = await createUser(t.admin, "lec");
  const id = await as(t.db, admin, (tx) => createAgency(tx, `${name} ${admin.id.slice(0, 6)}`));
  for (const [who, role] of [[ana, "asesor"], [lectura, "lectura"]] as const) {
    const inv = await as(t.db, admin, (tx) => createInvitation(tx, { userId: admin.id, agencyId: id, email: who.email, role, now: new Date() }));
    await as(t.db, who, (tx) => acceptInvitation(tx, inv.token));
  }
  await as(t.db, admin, (tx) => updateInboxSettings(tx, admin.id, id, { maxMinutes: 30, privacyUrl: null, formActive: true, chatActive: false }));
  const chs = await t.db.select().from(inboundChannels).where(eq(inboundChannels.agencyId, id));
  return { id, formKey: chs.find((c) => c.kind === "formulario")!.publicKey, admin, ana, lectura };
}

let ip = 0;
const rnd = () => String(1000000 + Math.floor(Math.random() * 8999999));
const form = (over: Partial<WebFormData> = {}): WebFormData => ({ name: "Laura Viaje", phone: `+57304${rnd()}`, email: null, destination: "Cartagena", dates: null, travelers: 2, message: "Hola, quiero ir a Cartagena", ...over });
const submit = (a: Agency, d: WebFormData) => withAnon(t.db, (tx) => submitWebForm(tx, a.formKey, d, `10.9.0.${++ip}`));
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);
const ago = (min: number) => new Date(Date.now() - min * 60_000);

/** Cliente con teléfono y correo verificados (los escribió el asesor) y un viaje. */
async function lauraWithTrip(a: Agency, name = "Laura Gómez", destination = "Cartagena") {
  const contactId = await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: name, phones: [{ raw: `+57 305 ${rnd()}` }], emails: [`laura.${rnd()}@ejemplo.test`], ownerId: a.ana.id }));
  const opp = await as(t.db, a.ana, (tx) => createOpportunity(tx, a.ana.id, a.id, { contactId, destination, ownerId: a.ana.id }));
  return { contactId, opp };
}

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

describe("Viaje: el canal del cliente primero y \"Otro canal\" (SPEC-008 ①)", () => {
  it("AC-800: un viaje del formulario tiene su conversación y el saludo se marca hecho al responder", async () => {
    const a = await newAgency("Viaje 800");
    const conv = await submit(a, form({ name: "Laura Formulario" }));
    const [c] = await t.admin<{ opportunity_id: string }[]>`select opportunity_id from public.conversations where id = ${conv}`;
    const r = await as(t.db, a.ana, (tx) => tripChannels(tx, a.ana.id, a.id, c.opportunity_id));
    expect(r.inbox).toMatchObject({ conversationId: conv, channel: "formulario", messages: 1 });
    expect(r.inbox!.firstInboundAt).toBeInstanceOf(Date);
    const [saludo] = await t.admin<{ id: string; kind: string }[]>`select id, kind from public.tasks where opportunity_id = ${c.opportunity_id} and title = 'Saludo de recibido por WhatsApp'`;
    expect(tripPrimary(saludo.kind, !!r.inbox)).toBe("bandeja");
    const done = await as(t.db, a.ana, (tx) => doneOnReplyTaskIds(tx, a.id, [saludo.id]));
    expect(done.has(saludo.id)).toBe(true);
    // El teléfono del formulario de un cliente nuevo se puede usar: WhatsApp y llamar quedan en "Otro canal".
    expect(r.phone).toMatch(/^\+57304/);
  });

  it("AC-801: un viaje creado a mano no tiene conversación; el principal es el canal de la tarea", async () => {
    const a = await newAgency("Viaje 801");
    const { opp } = await lauraWithTrip(a);
    const r = await as(t.db, a.ana, (tx) => tripChannels(tx, a.ana.id, a.id, opp));
    expect(r.inbox).toBeNull();
    expect(r.phone).toMatch(/^\+57305/);
    expect(r.email).toMatch(/@ejemplo\.test$/);
    expect(tripPrimary("whatsapp", !!r.inbox)).toBe("whatsapp");
  });

  it("AC-802: una tarea de WhatsApp se puede abrir por correo, con su mensaje, y queda en el viaje", async () => {
    const a = await newAgency("Viaje 802");
    const { contactId, opp } = await lauraWithTrip(a);
    const task = await as(t.db, a.ana, (tx) =>
      createTask(tx, a.ana.id, a.id, { contactId, opportunityId: opp, kind: "whatsapp", title: "Saludar", dueAt: inHours(1), assigneeId: a.ana.id }),
    );
    // El mensaje sugerido viene de la plantilla de tareas automáticas.
    await t.admin`update public.tasks set message = 'Hola {nombre}, sobre tu viaje a {destino}' where id = ${task}`;
    const r = await as(t.db, a.ana, (tx) => openTaskLink(tx, a.ana.id, a.id, task, "correo"));
    expect(r.channel).toBe("correo");
    expect(r.link).toMatch(/^mailto:laura\.\d+@ejemplo\.test\?subject=/);
    expect(decodeURIComponent(r.link)).toContain("Hola Laura, sobre tu viaje a Cartagena");
    const [act] = await t.admin<{ kind: string; opportunity_id: string }[]>`select kind, opportunity_id from public.activities where contact_id = ${contactId} and kind = 'correo.abierto'`;
    expect(act).toMatchObject({ kind: "correo.abierto", opportunity_id: opp });
    // Y una llamada se puede abrir por WhatsApp; la tarea sigue abierta.
    const call = await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId, opportunityId: opp, kind: "llamada", title: "Llamar", dueAt: inHours(2), assigneeId: a.ana.id }));
    const w = await as(t.db, a.ana, (tx) => openTaskLink(tx, a.ana.id, a.id, call, "whatsapp"));
    expect(w.link).toMatch(/^https:\/\/wa\.me\/57305\d+\?text=/);
    const [still] = await t.admin<{ status: string }[]>`select status from public.tasks where id = ${call}`;
    expect(still.status).toBe("abierta");
  });

  it("AC-803: si el cliente retiró el permiso de correo, el servidor no lo abre", async () => {
    const a = await newAgency("Viaje 803");
    const { contactId, opp } = await lauraWithTrip(a);
    await as(t.db, a.ana, (tx) => recordConsent(tx, a.ana.id, a.id, contactId, { channel: "correo", purpose: "servicio", status: "retirado", source: "Lo pidió por teléfono" }));
    const task = await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId, opportunityId: opp, kind: "whatsapp", title: "Saludar", dueAt: inHours(1), assigneeId: a.ana.id }));
    await expect(as(t.db, a.ana, (tx) => openTaskLink(tx, a.ana.id, a.id, task, "correo"))).rejects.toMatchObject({ code: "email_blocked" });
    await expect(as(t.db, a.ana, (tx) => openEmail(tx, a.ana.id, a.id, contactId, { message: "Hola", opportunityId: opp }))).rejects.toMatchObject({ code: "email_blocked" });
    const r = await as(t.db, a.ana, (tx) => tripChannels(tx, a.ana.id, a.id, opp));
    expect(r.channels.emailAllowed).toBe(false);
  });

  it("AC-804: Lectura y otra agencia no pueden abrir la tarea por otro canal", async () => {
    const a = await newAgency("Viaje 804a");
    const b = await newAgency("Viaje 804b");
    const { contactId, opp } = await lauraWithTrip(a);
    const task = await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId, opportunityId: opp, kind: "whatsapp", title: "Saludar", dueAt: inHours(1), assigneeId: a.ana.id }));
    await expect(as(t.db, a.lectura, (tx) => openTaskLink(tx, a.lectura.id, a.id, task, "correo"))).rejects.toMatchObject({ code: "permission_denied" });
    await expect(as(t.db, b.admin, (tx) => openTaskLink(tx, b.admin.id, b.id, task, "correo"))).rejects.toMatchObject({ code: "not_found" });
    await expect(as(t.db, b.admin, (tx) => tripChannels(tx, b.admin.id, b.id, opp))).rejects.toMatchObject({ code: "not_found" });
    await expect(as(t.db, b.admin, (tx) => openEmail(tx, b.admin.id, b.id, contactId, { message: "Hola", opportunityId: opp }))).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("Otro canal: prueba independiente (SPEC-008, H-5 y H-6)", () => {
  it("con el teléfono sin verificar o el permiso de WhatsApp retirado, el servidor no abre WhatsApp", async () => {
    const a = await newAgency("Viaje H6a");
    const { contactId, opp } = await lauraWithTrip(a);
    const task = await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId, opportunityId: opp, kind: "correo", title: "Escribir", dueAt: inHours(1), assigneeId: a.ana.id }));
    await t.admin`update public.contact_phones set unverified = true where contact_id = ${contactId}`;
    await expect(as(t.db, a.ana, (tx) => openTaskLink(tx, a.ana.id, a.id, task, "whatsapp"))).rejects.toMatchObject({ code: "phone_unverified" });
    await t.admin`update public.contact_phones set unverified = false where contact_id = ${contactId}`;
    await as(t.db, a.ana, (tx) => recordConsent(tx, a.ana.id, a.id, contactId, { channel: "whatsapp", purpose: "servicio", status: "retirado", source: "Lo pidió" }));
    await expect(as(t.db, a.ana, (tx) => openTaskLink(tx, a.ana.id, a.id, task, "whatsapp"))).rejects.toMatchObject({ code: "whatsapp_blocked" });
    await t.admin`update public.contact_emails set unverified = true where contact_id = ${contactId}`;
    await expect(as(t.db, a.ana, (tx) => openTaskLink(tx, a.ana.id, a.id, task, "correo"))).rejects.toMatchObject({ code: "email_unverified" });
  });

  it("una tarea cerrada o sin canal no se abre por otro canal", async () => {
    const a = await newAgency("Viaje H6b");
    const { contactId, opp } = await lauraWithTrip(a);
    const meeting = await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId, opportunityId: opp, kind: "reunion", title: "Reunión", dueAt: inHours(1), assigneeId: a.ana.id }));
    await expect(as(t.db, a.ana, (tx) => openTaskLink(tx, a.ana.id, a.id, meeting, "correo"))).rejects.toMatchObject({ code: "invalid_input" });
    const done = await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId, opportunityId: opp, kind: "whatsapp", title: "Hecha", dueAt: inHours(1), assigneeId: a.ana.id }));
    await as(t.db, a.ana, (tx) => completeTask(tx, a.ana.id, a.id, done, "Listo"));
    await expect(as(t.db, a.ana, (tx) => openTaskLink(tx, a.ana.id, a.id, done, "correo"))).rejects.toMatchObject({ code: "not_found" });
  });

  it("Lectura no abre el correo desde el recuadro; un mensaje vacío marca el campo", async () => {
    const a = await newAgency("Viaje H6c");
    const { contactId, opp } = await lauraWithTrip(a);
    await expect(as(t.db, a.lectura, (tx) => openEmail(tx, a.lectura.id, a.id, contactId, { message: "Hola", opportunityId: opp }))).rejects.toMatchObject({ code: "permission_denied" });
    await expect(as(t.db, a.ana, (tx) => openEmail(tx, a.ana.id, a.id, contactId, { message: "   ", opportunityId: opp }))).rejects.toMatchObject({ code: "invalid_input", field: "emailMessage" });
    // Sin viaje, el asunto queda sin destino.
    const link = await as(t.db, a.ana, (tx) => openEmail(tx, a.ana.id, a.id, contactId, { message: "Hola" }));
    expect(decodeURIComponent(link)).toContain("subject=Tu viaje con Viaje H6c");
  });
});

describe("Viaje: recuadro \"Escribir a…\" (SPEC-008 ②)", () => {
  it("AC-805: con teléfono verificado y correo sin verificar, ofrece WhatsApp y llamar, y explica el correo", async () => {
    const a = await newAgency("Viaje 805");
    const { contactId, opp } = await lauraWithTrip(a);
    await t.admin`update public.contact_emails set unverified = true where contact_id = ${contactId}`;
    const r = await as(t.db, a.ana, (tx) => tripChannels(tx, a.ana.id, a.id, opp));
    expect(r.phone).toMatch(/^\+57305/);
    expect(r.email).toBeNull();
    expect(r.channels).toMatchObject({ phone: true, email: false, emailUnverified: true });
  });

  it("AC-806: escribir por correo desde el recuadro abre el correo con el asunto del viaje y queda en el viaje", async () => {
    const a = await newAgency("Viaje 806");
    const { contactId, opp } = await lauraWithTrip(a);
    const link = await as(t.db, a.ana, (tx) => openEmail(tx, a.ana.id, a.id, contactId, { message: "Hola Laura, ¿cómo vas?", opportunityId: opp }));
    expect(decodeURIComponent(link)).toContain("subject=Tu viaje a Cartagena con Viaje 806");
    expect(decodeURIComponent(link)).toContain("body=Hola Laura, ¿cómo vas?");
    const tl = await as(t.db, a.ana, (tx) => tripTimeline(tx, a.ana.id, a.id, opp));
    expect(tl.entries.find((e) => e.source === "actividad" && e.kind === "correo.abierto")).toMatchObject({ actorId: a.ana.id });
    await expect(as(t.db, a.ana, (tx) => openEmail(tx, a.ana.id, a.id, contactId, { message: "   ", opportunityId: opp }))).rejects.toMatchObject({ code: "invalid_input" });
    // Un viaje de otro cliente no se puede usar para el asunto.
    const other = await lauraWithTrip(a, "Pedro Otro", "Lima");
    await expect(as(t.db, a.ana, (tx) => openEmail(tx, a.ana.id, a.id, contactId, { message: "Hola", opportunityId: other.opp }))).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("Viaje: lo que ha pasado en este viaje (SPEC-008 ③)", () => {
  it("AC-807: solo lo de ese viaje, del más reciente al más antiguo", async () => {
    const a = await newAgency("Viaje 807");
    const conv = await submit(a, form({ name: "Laura Dos Viajes" }));
    const [c] = await t.admin<{ contact_id: string; opportunity_id: string }[]>`select contact_id, opportunity_id from public.conversations where id = ${conv}`;
    const first = c.opportunity_id;
    const second = await as(t.db, a.ana, (tx) => createOpportunity(tx, a.ana.id, a.id, { contactId: c.contact_id, destination: "Lima", ownerId: a.ana.id }));
    // Segundo viaje: su mensaje, su tarea hecha y su cotización.
    await t.admin`insert into public.conversations (agency_id, contact_id, opportunity_id, channel) values (${a.id}, ${c.contact_id}, ${second}, 'chat')`;
    const [conv2] = await t.admin<{ id: string }[]>`select id from public.conversations where opportunity_id = ${second}`;
    await t.admin`insert into public.messages (agency_id, conversation_id, direction, via, body) values (${a.id}, ${conv2.id}, 'entrante', 'chat', 'Y Lima en mayo')`;
    const t2 = await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: c.contact_id, opportunityId: second, kind: "llamada", title: "Llamar por Lima", dueAt: inHours(1), assigneeId: a.ana.id }));
    await as(t.db, a.ana, (tx) => completeTask(tx, a.ana.id, a.id, t2, "Lima en mayo"));
    await sentQuote(a, second);
    // Primer viaje: respuesta, tarea hecha, cambio de etapa y cotización.
    await t.admin`update public.messages set created_at = ${ago(60)} where conversation_id = ${conv}`;
    await t.admin`insert into public.messages (agency_id, conversation_id, direction, via, body, author_id, created_at) values (${a.id}, ${conv}, 'saliente', 'correo', 'Hola Laura', ${a.ana.id}, ${ago(50)})`;
    const t1 = await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: c.contact_id, opportunityId: first, kind: "llamada", title: "Llamar por Cartagena", dueAt: inHours(1), assigneeId: a.ana.id }));
    await as(t.db, a.ana, (tx) => completeTask(tx, a.ana.id, a.id, t1, "Cartagena en enero"));
    const [stage] = await t.admin<{ id: string }[]>`select id from public.pipeline_stages where agency_id = ${a.id} and kind = 'abierta' order by position desc limit 1`;
    await as(t.db, a.admin, (tx) => moveOpportunity(tx, a.admin.id, a.id, first, { stageId: stage.id }));
    await sentQuote(a, first);

    const tl = await as(t.db, a.ana, (tx) => tripTimeline(tx, a.ana.id, a.id, first));
    const times = tl.entries.map((e) => e.at.getTime());
    expect([...times].sort((x, y) => y - x)).toEqual(times);
    for (const tag of ["mensaje", "tarea", "viaje", "cotizacion"]) expect(tl.entries.map((e) => e.tag)).toContain(tag);
    const text = JSON.stringify(tl.entries);
    expect(text).not.toContain("Y Lima en mayo");
    expect(text).not.toContain("Llamar por Lima");
    expect(text).toContain("Hola Laura");
    // Las actividades son de ese viaje y las cotizaciones también.
    const [{ n }] = await t.admin<{ n: number }[]>`select count(*)::int n from public.quotes where opportunity_id = ${first}`;
    expect(tl.entries.filter((e) => e.source === "cotizacion")).toHaveLength(n);
    for (const e of tl.entries) if (e.source === "actividad") expect(e.href === null || !e.href.includes(second)).toBe(true);
  });

  it("AC-808: Lectura ve el total de venta y no el coste; otra agencia no ve el viaje", async () => {
    const a = await newAgency("Viaje 808a");
    const b = await newAgency("Viaje 808b");
    const { opp } = await lauraWithTrip(a);
    await sentQuote(a, opp);
    const tl = await as(t.db, a.lectura, (tx) => tripTimeline(tx, a.lectura.id, a.id, opp));
    const quote = tl.entries.find((e) => e.source === "cotizacion")!;
    expect(Number(quote.source === "cotizacion" && quote.saleTotal)).toBeGreaterThan(0);
    expect(JSON.stringify(tl.entries)).not.toMatch(/300\.000|300000|costTotal|margin/i);
    await expect(as(t.db, b.admin, (tx) => tripTimeline(tx, b.admin.id, b.id, opp))).rejects.toMatchObject({ code: "not_found" });
    await expect(as(t.db, b.admin, (tx) => tripTimeline(tx, b.admin.id, a.id, opp))).rejects.toBeTruthy();
  });

  it("AC-809: el filtro se aplica en la consulta: 60 tareas no esconden el único mensaje", async () => {
    const a = await newAgency("Viaje 809");
    const conv = await submit(a, form({ name: "Laura Filtro" }));
    const [c] = await t.admin<{ contact_id: string; opportunity_id: string }[]>`select contact_id, opportunity_id from public.conversations where id = ${conv}`;
    await t.admin`update public.messages set created_at = ${ago(500)} where conversation_id = ${conv}`;
    await t.admin`insert into public.activities (agency_id, contact_id, opportunity_id, actor_id, kind, data, created_at) select ${a.id}, ${c.contact_id}, ${c.opportunity_id}, ${a.ana.id}, 'tarea.creada', '{}'::jsonb, now() - (g || ' minutes')::interval from generate_series(1, 60) g`;
    const all = await as(t.db, a.ana, (tx) => tripTimeline(tx, a.ana.id, a.id, c.opportunity_id));
    expect(all.hasMore).toBe(true);
    expect(all.entries.some((e) => e.source === "mensaje")).toBe(false);
    const msgs = await as(t.db, a.ana, (tx) => tripTimeline(tx, a.ana.id, a.id, c.opportunity_id, 50, "mensaje"));
    expect(msgs.hasMore).toBe(false);
    expect(msgs.entries.length).toBeGreaterThanOrEqual(1);
    expect(msgs.entries.every((e) => e.tag === "mensaje")).toBe(true);
    const tasksOnly = await as(t.db, a.ana, (tx) => tripTimeline(tx, a.ana.id, a.id, c.opportunity_id, 50, "tarea"));
    expect(tasksOnly.entries.every((e) => e.tag === "tarea")).toBe(true);
    expect(tasksOnly.hasMore).toBe(true);
    const [stage] = await t.admin<{ id: string }[]>`select id from public.pipeline_stages where agency_id = ${a.id} and kind = 'abierta' order by position desc limit 1`;
    await as(t.db, a.admin, (tx) => moveOpportunity(tx, a.admin.id, a.id, c.opportunity_id, { stageId: stage.id }));
    const trip = await as(t.db, a.ana, (tx) => tripTimeline(tx, a.ana.id, a.id, c.opportunity_id, 50, "viaje"));
    expect(trip.entries.every((e) => e.tag === "viaje")).toBe(true);
    expect(trip.entries.length).toBeGreaterThanOrEqual(1);
  });
});
