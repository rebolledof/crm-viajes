// SPEC-006 parte B · Mi día "Lo que sigue" (AC-610 a AC-613 y AC-615).
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { withAnon, type SessionUser } from "../../src/db/client";
import { inboundChannels, quoteVersions, tasks, userPreferences } from "../../src/db/schema";
import type { WebFormData } from "../../src/domain/inbox";
import { addDays, colombiaToday } from "../../src/domain/quotes";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { getPreferences, setPreferences } from "../../src/server/branding";
import { createContact } from "../../src/server/contacts";
import { updateInboxSettings } from "../../src/server/inbox";
import { myNextUp } from "../../src/server/next-up";
import { createOpportunity } from "../../src/server/opportunities";
import { submitWebForm } from "../../src/server/public-form";
import { createQuote, saveDraft } from "../../src/server/quotes";
import { createTask } from "../../src/server/tasks";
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
const form = (over: Partial<WebFormData> = {}): WebFormData => ({ name: "Laura Mi Día", phone: `+57304${rnd()}`, email: null, destination: "Cartagena", dates: null, travelers: 2, message: "Hola", ...over });
const submit = (a: Agency, d: WebFormData) => withAnon(t.db, (tx) => submitWebForm(tx, a.formKey, d, `10.9.0.${++ip}`));
const contact = (a: Agency, who: SessionUser, fullName: string) =>
  as(t.db, who, (tx) => createContact(tx, who.id, a.id, { fullName, phones: [{ raw: `+57 305 ${rnd()}` }], emails: [], ownerId: who.id }));
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);

/** Las filas de un grupo, como [cliente, etiqueta, cosas de más]. */
function view(groups: Awaited<ReturnType<typeof myNextUp>>["groups"], g: keyof typeof groups) {
  return groups[g].map((r) => [r.contactName, r.main.tag, r.more.length]);
}

describe("Mi día: Lo que sigue (SPEC-006 parte B)", () => {
  it("AC-610: un mensaje y una tarea del mismo cliente salen en una sola fila, en Ahora", async () => {
    const a = await newAgency("Mi día 610");
    const conv = await submit(a, form({ name: "Laura Gómez" }));
    const [c] = await t.admin<{ contact_id: string; opportunity_id: string }[]>`select contact_id, opportunity_id from public.conversations where id = ${conv}`;
    // El formulario asigna el viaje al administrador; la tarea de hoy es de Ana.
    await t.admin`update public.tasks set status = 'cancelada' where contact_id = ${c.contact_id}`;
    await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: c.contact_id, opportunityId: c.opportunity_id, kind: "llamada", title: "Llamar a Laura", dueAt: inHours(0.5), assigneeId: a.ana.id }));
    const pedro = await contact(a, a.ana, "Pedro Ruiz");
    await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: pedro, kind: "tarea", title: "Enviar cotización a Pedro", dueAt: inHours(0.25), assigneeId: a.ana.id }));
    const r = await as(t.db, a.ana, (tx) => myNextUp(tx, a.ana.id, a.id, new Date()));
    expect(view(r.groups, "ahora")).toEqual([["Laura Gómez", "mensaje", 1]]);
    expect(r.groups.ahora[0].more[0]).toMatchObject({ tag: "tarea", title: "Llamar a Laura" });
    expect(view(r.groups, "hoy")).toEqual([["Pedro Ruiz", "tarea", 0]]);
    // Laura no sale dos veces.
    const all = [...r.groups.ahora, ...r.groups.hoy, ...r.groups.mas_adelante].map((x) => x.contactName);
    expect(all.filter((n) => n === "Laura Gómez")).toHaveLength(1);
  });

  it("AC-611: una cotización enviada que vence mañana sale en Hoy con la etiqueta Cotización", async () => {
    const a = await newAgency("Mi día 611");
    const marta = await contact(a, a.ana, "Marta Cotiza");
    const opp = await as(t.db, a.ana, (tx) => createOpportunity(tx, a.ana.id, a.id, { contactId: marta, destination: "San Andrés", ownerId: a.ana.id }));
    // Sin las tareas automáticas del viaje: según la hora del día ya vencen hoy y, como vencen antes, le ganan a la cotización.
    await t.admin`update public.tasks set status = 'cancelada' where opportunity_id = ${opp}`;
    // Con una tarea para la próxima semana, para que el viaje no salga como "sin tarea".
    await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: marta, opportunityId: opp, kind: "llamada", title: "Llamar a Marta", dueAt: inHours(24 * 7), assigneeId: a.ana.id }));
    const q = await as(t.db, a.ana, (tx) => createQuote(tx, a.ana.id, a.id, { opportunityId: opp, now: new Date() }));
    await as(t.db, a.ana, (tx) =>
      saveDraft(tx, a.ana.id, a.id, q.versionId, {
        title: "San Andrés 3 noches",
        clientName: "Marta Cotiza",
        destination: "San Andrés",
        travelStart: "2027-02-01",
        travelEnd: "2027-02-04",
        travelers: "2",
        saleCurrency: "COP",
        exchangeRate: "4.000",
        includes: "",
        validUntil: addDays(colombiaToday(new Date()), 1),
        showItemPrices: true,
        items: [{ description: "Hotel", supplier: "Hotel del ejemplo", quantity: "3", unit: "noche", unitPrice: "500.000", unitCost: "300.000", costCurrency: "COP" }],
      } as never),
    );
    await as(t.db, a.ana, (tx) => tx.update(quoteVersions).set({ status: "enviada" }).where(eq(quoteVersions.id, q.versionId)));
    const r = await as(t.db, a.ana, (tx) => myNextUp(tx, a.ana.id, a.id, new Date()));
    // Su llamada de la próxima semana queda en "y N cosas más".
    expect(view(r.groups, "hoy").map((x) => x.slice(0, 2))).toEqual([["Marta Cotiza", "cotizacion"]]);
    expect(r.groups.hoy[0].more.some((m) => m.tag === "tarea" && m.title === "Llamar a Marta")).toBe(true);
    expect(r.groups.hoy[0].main).toMatchObject({ tag: "cotizacion", daysToExpire: 1, versionId: q.versionId });
  });

  it("AC-612: un viaje abierto sin tareas sale en Hoy para decidir qué sigue", async () => {
    const a = await newAgency("Mi día 612");
    const pedro = await contact(a, a.ana, "Pedro Viaje");
    const opp = await as(t.db, a.ana, (tx) => createOpportunity(tx, a.ana.id, a.id, { contactId: pedro, destination: "Medellín", ownerId: a.ana.id }));
    await t.admin`update public.tasks set status = 'cancelada' where opportunity_id = ${opp}`;
    const r = await as(t.db, a.ana, (tx) => myNextUp(tx, a.ana.id, a.id, new Date()));
    expect(view(r.groups, "hoy")).toEqual([["Pedro Viaje", "viaje", 0]]);
    expect(r.groups.hoy[0].main.opportunityId).toBe(opp);
  });

  it("orden: dentro de Hoy, lo vencido antes; Más adelante trae las tareas de los próximos días", async () => {
    const a = await newAgency("Mi día orden");
    const uno = await contact(a, a.ana, "Uno Hoy");
    const dos = await contact(a, a.ana, "Dos Vencida");
    const tres = await contact(a, a.ana, "Tres Semana");
    const task = (c: string, title: string, dueAt: Date) => as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: c, kind: "whatsapp", title, dueAt, assigneeId: a.ana.id }));
    await task(uno, "Escribir a Uno", inHours(0.2));
    await task(dos, "Escribir a Dos", inHours(0.1));
    await t.admin`update public.tasks set due_at = now() - interval '2 days' where title = 'Escribir a Dos'`;
    await task(tres, "Escribir a Tres", inHours(24 * 5));
    const r = await as(t.db, a.ana, (tx) => myNextUp(tx, a.ana.id, a.id, new Date()));
    expect(view(r.groups, "hoy")).toEqual([
      ["Dos Vencida", "tarea", 0],
      ["Uno Hoy", "tarea", 0],
    ]);
    expect(view(r.groups, "mas_adelante")).toEqual([["Tres Semana", "tarea", 0]]);
  });

  it("AC-613: otra agencia no ve nada; Luis no ve las tareas de Ana; Lectura no ve mensajes", async () => {
    const a = await newAgency("Mi día 613 A");
    const b = await newAgency("Mi día 613 B");
    await submit(a, form({ name: "Sofía Mensaje" }));
    const laura = await contact(a, a.ana, "Laura de Ana");
    await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: laura, kind: "llamada", title: "Llamar a Laura", dueAt: inHours(1), assigneeId: a.ana.id }));
    const names = (r: Awaited<ReturnType<typeof myNextUp>>) => [...r.groups.ahora, ...r.groups.hoy, ...r.groups.mas_adelante].map((x) => x.contactName);
    const rb = await as(t.db, b.admin, (tx) => myNextUp(tx, b.admin.id, b.id, new Date()));
    expect(rb.total).toBe(0);
    // Pedir la agencia A desde B: no la encuentra.
    await expect(as(t.db, b.admin, (tx) => myNextUp(tx, b.admin.id, a.id, new Date()))).rejects.toMatchObject({ code: "not_found" });
    const rl = await as(t.db, a.luis, (tx) => myNextUp(tx, a.luis.id, a.id, new Date()));
    expect(names(rl)).not.toContain("Laura de Ana");
    // El mensaje sin asignar sí le toca a Luis.
    expect(names(rl)).toContain("Sofía Mensaje");
    const rr = await as(t.db, a.lectura, (tx) => myNextUp(tx, a.lectura.id, a.id, new Date()));
    expect(names(rr)).not.toContain("Sofía Mensaje");
  });

  it("AC-615: ocultar «¿Qué es cada cosa?» se guarda por persona", async () => {
    const a = await newAgency("Mi día 615");
    expect((await as(t.db, a.ana, (tx) => getPreferences(tx, a.ana.id))).hideWordGuide).toBe(false);
    await as(t.db, a.ana, (tx) => setPreferences(tx, a.ana.id, { hideWordGuide: true }));
    expect((await as(t.db, a.ana, (tx) => getPreferences(tx, a.ana.id))).hideWordGuide).toBe(true);
    expect((await as(t.db, a.luis, (tx) => getPreferences(tx, a.luis.id))).hideWordGuide).toBe(false);
    // Ana no puede cambiar la fila de Luis (RLS).
    await as(t.db, a.ana, (tx) => tx.update(userPreferences).set({ hideWordGuide: true }).where(eq(userPreferences.userId, a.luis.id)));
    expect((await t.db.select().from(userPreferences).where(eq(userPreferences.userId, a.luis.id)))[0]?.hideWordGuide ?? false).toBe(false);
    // Se vuelve a abrir con el enlace.
    await as(t.db, a.ana, (tx) => setPreferences(tx, a.ana.id, { hideWordGuide: false }));
    expect((await as(t.db, a.ana, (tx) => getPreferences(tx, a.ana.id))).hideWordGuide).toBe(false);
    expect(await t.db.select().from(tasks).where(eq(tasks.agencyId, a.id))).toBeDefined();
  });
});
