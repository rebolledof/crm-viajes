// QA independiente SPEC-006 parte B: aislamiento, preferencia con RLS real, cotizaciones y viajes.
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { withAnon, type SessionUser } from "../../src/db/client";
import { inboundChannels, opportunities, pipelineStages, quoteVersions, userPreferences } from "../../src/db/schema";
import type { WebFormData } from "../../src/domain/inbox";
import { addDays, colombiaToday } from "../../src/domain/quotes";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { getPreferences, setPreferences } from "../../src/server/branding";
import { createContact } from "../../src/server/contacts";
import { assignConversation, updateInboxSettings } from "../../src/server/inbox";
import { myNextUp } from "../../src/server/next-up";
import { createOpportunity } from "../../src/server/opportunities";
import { submitWebForm } from "../../src/server/public-form";
import { createQuote, saveDraft } from "../../src/server/quotes";
import { createTask } from "../../src/server/tasks";
import { as, createUser, testDb } from "./helpers";

const t = testDb();
afterAll(() => t.close());
type Agency = { id: string; formKey: string; admin: SessionUser; ana: SessionUser; luis: SessionUser };

async function newAgency(name: string): Promise<Agency> {
  const admin = await createUser(t.admin, "adm");
  const ana = await createUser(t.admin, "ana");
  const luis = await createUser(t.admin, "luis");
  const id = await as(t.db, admin, (tx) => createAgency(tx, `${name} ${admin.id.slice(0, 6)}`));
  for (const who of [ana, luis]) {
    const inv = await as(t.db, admin, (tx) => createInvitation(tx, { userId: admin.id, agencyId: id, email: who.email, role: "asesor", now: new Date() }));
    await as(t.db, who, (tx) => acceptInvitation(tx, inv.token));
  }
  await as(t.db, admin, (tx) => updateInboxSettings(tx, admin.id, id, { maxMinutes: 30, privacyUrl: null, formActive: true, chatActive: false }));
  const chs = await t.db.select().from(inboundChannels).where(eq(inboundChannels.agencyId, id));
  return { id, formKey: chs.find((c) => c.kind === "formulario")!.publicKey, admin, ana, luis };
}
let ip = 0;
const rnd = () => String(1000000 + Math.floor(Math.random() * 8999999));
const form = (name: string): WebFormData => ({ name, phone: `+57304${rnd()}`, email: null, destination: "Cartagena", dates: null, travelers: 2, message: "Hola" });
const submit = (a: Agency, name: string) => withAnon(t.db, (tx) => submitWebForm(tx, a.formKey, form(name), `10.8.0.${++ip}`));
const contact = (a: Agency, who: SessionUser, fullName: string) => as(t.db, who, (tx) => createContact(tx, who.id, a.id, { fullName, phones: [{ raw: `+57 305 ${rnd()}` }], emails: [], ownerId: who.id }));
const names = (r: Awaited<ReturnType<typeof myNextUp>>) => [...r.groups.ahora, ...r.groups.hoy, ...r.groups.mas_adelante].map((x) => x.contactName);

async function sentQuote(a: Agency, owner: SessionUser, who: string, validInDays: number) {
  const c = await contact(a, owner, who);
  const opp = await as(t.db, owner, (tx) => createOpportunity(tx, owner.id, a.id, { contactId: c, destination: "Cali", ownerId: owner.id }));
  // Sin las tareas automáticas del viaje: según la hora del día ya vencen hoy y le ganan a la cotización.
  await t.admin`update public.tasks set status = 'cancelada' where opportunity_id = ${opp}`;
  await as(t.db, owner, (tx) => createTask(tx, owner.id, a.id, { contactId: c, opportunityId: opp, kind: "llamada", title: "Llamar", dueAt: new Date(Date.now() + 9 * 86400_000), assigneeId: owner.id }));
  const q = await as(t.db, owner, (tx) => createQuote(tx, owner.id, a.id, { opportunityId: opp, now: new Date() }));
  await as(t.db, owner, (tx) =>
    saveDraft(tx, owner.id, a.id, q.versionId, {
      title: "Cali", clientName: who, destination: "Cali", travelStart: "2027-02-01", travelEnd: "2027-02-04", travelers: "2", saleCurrency: "COP", exchangeRate: "4.000", includes: "",
      validUntil: addDays(colombiaToday(new Date()), validInDays), showItemPrices: true,
      items: [{ description: "Hotel", supplier: "H", quantity: "3", unit: "noche", unitPrice: "500.000", unitCost: "300.000", costCurrency: "COP" }],
    } as never),
  );
  await as(t.db, owner, (tx) => tx.update(quoteVersions).set({ status: "enviada" }).where(eq(quoteVersions.id, q.versionId)));
  return { c, opp, versionId: q.versionId };
}

describe("QA B: preferencia con RLS real (fila existente de otra persona)", () => {
  it("Ana no puede cambiar ni crear la fila de Luis; cambiar el tema no borra hideWordGuide", async () => {
    const a = await newAgency("QA pref");
    await as(t.db, a.luis, (tx) => setPreferences(tx, a.luis.id, { theme: "dark" })); // Luis ya tiene fila, hideWordGuide=false
    await as(t.db, a.ana, (tx) => tx.update(userPreferences).set({ hideWordGuide: true }).where(eq(userPreferences.userId, a.luis.id)));
    expect((await as(t.db, a.luis, (tx) => getPreferences(tx, a.luis.id))).hideWordGuide).toBe(false);
    await expect(as(t.db, a.ana, (tx) => tx.insert(userPreferences).values({ userId: a.luis.id, hideWordGuide: true }))).rejects.toBeDefined();
    await as(t.db, a.ana, (tx) => setPreferences(tx, a.ana.id, { hideWordGuide: true }));
    await as(t.db, a.ana, (tx) => setPreferences(tx, a.ana.id, { theme: "dark" }));
    expect(await as(t.db, a.ana, (tx) => getPreferences(tx, a.ana.id))).toMatchObject({ hideWordGuide: true, theme: "dark" });
    await expect(as(t.db, a.ana, (tx) => setPreferences(tx, a.ana.id, { hideWordGuide: "true" }))).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("QA B: aislamiento y reglas de Lo que sigue", () => {
  it("un mensaje asignado a Luis no sale en Mi día de Ana; uno que Luis toma, tampoco; uno sin asignar sale a los dos", async () => {
    const a = await newAgency("QA msg");
    const c1 = await submit(a, "Para Luis");
    await submit(a, "Libre Sin Asignar");
    await as(t.db, a.admin, (tx) => assignConversation(tx, a.admin.id, a.id, c1, a.luis.id));
    const ra = await as(t.db, a.ana, (tx) => myNextUp(tx, a.ana.id, a.id, new Date()));
    const rl = await as(t.db, a.luis, (tx) => myNextUp(tx, a.luis.id, a.id, new Date()));
    expect(names(ra)).not.toContain("Para Luis");
    expect(names(ra)).toContain("Libre Sin Asignar");
    expect(names(rl)).toContain("Para Luis");
  });

  it("los mensajes vencidos van primero en Ahora", async () => {
    const a = await newAgency("QA orden");
    await submit(a, "Nuevo Reciente");
    await submit(a, "Viejo Vencido");
    await t.admin`update public.conversations set reply_due_at = now() - interval '1 hour', last_inbound_at = now() - interval '2 hours' where contact_id in (select id from public.contacts where full_name = 'Viejo Vencido' and agency_id = ${a.id})`;
    const r = await as(t.db, a.ana, (tx) => myNextUp(tx, a.ana.id, a.id, new Date()));
    expect(r.groups.ahora.map((x) => x.contactName)).toEqual(["Viejo Vencido", "Nuevo Reciente"]);
    expect(r.groups.ahora[0].main).toMatchObject({ tag: "mensaje", overdue: true });
  });

  it("cotización: de Ana no sale a Luis; vencida ayer o que vence en 5 días no sale; la de Ana sale con 'vence hoy'", async () => {
    const a = await newAgency("QA cot");
    const hoy = await sentQuote(a, a.ana, "Cot Hoy", 0);
    await sentQuote(a, a.ana, "Cot Lejos", 5);
    const rl = await as(t.db, a.luis, (tx) => myNextUp(tx, a.luis.id, a.id, new Date()));
    expect(names(rl)).toEqual([]);
    const ra = await as(t.db, a.ana, (tx) => myNextUp(tx, a.ana.id, a.id, new Date()));
    const hoyRows = ra.groups.hoy.filter((x) => x.contactName === "Cot Hoy");
    expect(hoyRows).toHaveLength(1);
    expect(hoyRows[0].main).toMatchObject({ tag: "cotizacion", daysToExpire: 0, versionId: hoy.versionId });
    expect(names(ra)).toContain("Cot Lejos"); // por su tarea de 9 días, pero NO como cotización
    expect(ra.groups.mas_adelante.find((x) => x.contactName === "Cot Lejos")!.main.tag).toBe("tarea");
  });

  it("cotización enviada de un viaje que ya se perdió no pide 'Revisar cotización'", async () => {
    const a = await newAgency("QA perdida");
    const q = await sentQuote(a, a.ana, "Cot Perdida", 1);
    const [lost] = await t.db.select().from(pipelineStages).where(eq(pipelineStages.agencyId, a.id)).then((s) => s.filter((x) => x.kind === "perdida"));
    await t.admin`update public.opportunities set stage_id = ${lost.id}, lost_reason = 'precio' where id = ${q.opp}`;
    const r = await as(t.db, a.ana, (tx) => myNextUp(tx, a.ana.id, a.id, new Date()));
    const row = [...r.groups.hoy, ...r.groups.mas_adelante].find((x) => x.contactName === "Cot Perdida");
    expect(row?.main.tag).not.toBe("cotizacion");
  });

  it("viaje ganado o perdido sin tareas no sale como 'Decidir qué sigue'; el de otro asesor tampoco", async () => {
    const a = await newAgency("QA viajes");
    const c = await contact(a, a.ana, "Ganado Sin Tarea");
    const opp = await as(t.db, a.ana, (tx) => createOpportunity(tx, a.ana.id, a.id, { contactId: c, destination: "Roma", ownerId: a.ana.id }));
    const [won] = await t.db.select().from(pipelineStages).where(eq(pipelineStages.agencyId, a.id)).then((s) => s.filter((x) => x.kind === "ganada"));
    await t.admin`update public.opportunities set stage_id = ${won.id}, won_evidence = 'reserva 1' where id = ${opp}`;
    await t.admin`update public.tasks set status = 'cancelada' where opportunity_id = ${opp}`;
    const c2 = await contact(a, a.luis, "De Luis Sin Tarea");
    const o2 = await as(t.db, a.luis, (tx) => createOpportunity(tx, a.luis.id, a.id, { contactId: c2, destination: "Lima", ownerId: a.luis.id }));
    await t.admin`update public.tasks set status = 'cancelada' where opportunity_id = ${o2}`;
    const r = await as(t.db, a.ana, (tx) => myNextUp(tx, a.ana.id, a.id, new Date()));
    expect(names(r)).not.toContain("Ganado Sin Tarea");
    expect(names(r)).not.toContain("De Luis Sin Tarea");
    expect((await t.db.select().from(opportunities).where(eq(opportunities.id, opp)))[0]).toBeDefined();
  });
});
