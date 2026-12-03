// SPEC-005 · Contactos unidos por teléfono o correo: lo que escribió la persona, confirmar y
// separar (AC-500 a AC-511) contra PostgreSQL real.
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { withAnon, type SessionUser } from "../../src/db/client";
import { activities, auditEvents, contactConsents, contactEmails, contactOtherNames, contactPhones, contacts, conversations, inboundChannels, messages, opportunities, tasks } from "../../src/db/schema";
import type { ChatStartData } from "../../src/domain/chat";
import type { WebFormData } from "../../src/domain/inbox";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { createContact } from "../../src/server/contacts";
import { AppError, pgError } from "../../src/server/errors";
import { confirmIdentity, contactIdentity, separateContact, separationPreview } from "../../src/server/identity";
import { assignConversation, listConversations, replyConversation, updateInboxSettings } from "../../src/server/inbox";
import { startChat } from "../../src/server/public-chat";
import { submitWebForm } from "../../src/server/public-form";
import { as, createUser, testDb } from "./helpers";

const t = testDb();
afterAll(() => t.close());

type Agency = { id: string; formKey: string; chatKey: string; admin: SessionUser; ana: SessionUser; luis: SessionUser; lectura: SessionUser };

async function newAgency(name: string): Promise<Agency> {
  const admin = await createUser(t.admin, "adm");
  const ana = await createUser(t.admin, "ana.perez");
  const luis = await createUser(t.admin, "luis");
  const lectura = await createUser(t.admin, "lec");
  const id = await as(t.db, admin, (tx) => createAgency(tx, `${name} ${admin.id.slice(0, 6)}`));
  for (const [who, role] of [[ana, "asesor"], [luis, "asesor"], [lectura, "lectura"]] as const) {
    const inv = await as(t.db, admin, (tx) => createInvitation(tx, { userId: admin.id, agencyId: id, email: who.email, role, now: new Date() }));
    await as(t.db, who, (tx) => acceptInvitation(tx, inv.token));
  }
  await as(t.db, admin, (tx) => updateInboxSettings(tx, admin.id, id, { maxMinutes: 30, privacyUrl: null, formActive: true, chatActive: true }));
  const chs = await t.db.select().from(inboundChannels).where(eq(inboundChannels.agencyId, id));
  return { id, formKey: chs.find((c) => c.kind === "formulario")!.publicKey, chatKey: chs.find((c) => c.kind === "chat")!.publicKey, admin, ana, luis, lectura };
}

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => (e instanceof AppError && e.code === code) || pgError(e)?.message === code);
}

let ip = 0;
const rnd = () => String(1000000 + Math.floor(Math.random() * 8999999));
const form = (over: Partial<WebFormData> = {}): WebFormData => ({ name: "Laura Gómez", phone: `+57303${rnd()}`, email: null, destination: "Cartagena", dates: null, travelers: 2, message: "Hola", ...over });
const submit = (a: Agency, data: WebFormData) => withAnon(t.db, (tx) => submitWebForm(tx, a.formKey, data, `10.7.0.${++ip}`));
const chat = (a: Agency, over: Partial<ChatStartData>) =>
  withAnon(t.db, (tx) => startChat(tx, a.chatKey, { name: "Laura Gómez", phone: null, email: null, message: "Hola", ...over }, `10.7.1.${++ip}`));

/** Andrés Pérez con correo y teléfono verificados. */
async function andres(a: Agency) {
  const email = `andres.${rnd()}@ejemplo.com`;
  const phone = `+57300${rnd()}`;
  const id = await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "Andrés Pérez", phones: [{ raw: phone }], emails: [email], ownerId: a.ana.id }));
  return { id, email, phone };
}
const conv = async (id: string) => (await t.db.select().from(conversations).where(eq(conversations.id, id)))[0];

describe("lo que escribió la persona (RF-500, RF-501)", () => {
  it("AC-500: un nombre distinto con el correo de otro contacto queda por confirmar y la bandeja muestra lo escrito", async () => {
    const a = await newAgency("Unidos 500");
    const an = await andres(a);
    const laura = form({ email: an.email });
    const id = await submit(a, laura);
    const c = await conv(id);
    expect(c).toMatchObject({ contactId: an.id, writtenName: "Laura Gómez", writtenPhone: laura.phone, writtenEmail: an.email, matchedBy: "correo", identityStatus: "por_confirmar" });
    const [p] = await t.db.select().from(contactPhones).where(eq(contactPhones.e164, laura.phone!));
    expect(p).toMatchObject({ contactId: an.id, unverified: true, sourceConversationId: id });
    const rows = await as(t.db, a.ana, (tx) => listConversations(tx, a.ana.id, a.id, { filter: "todas", now: new Date() }));
    expect(rows.find((r) => r.id === id)).toMatchObject({ contactName: "Andrés Pérez", writtenName: "Laura Gómez", identityStatus: "por_confirmar" });
  });

  it("AC-501: el mismo nombre (sin tildes, en minúsculas o solo el nombre) se une sin aviso", async () => {
    const a = await newAgency("Unidos 501");
    const an = await andres(a);
    for (const name of ["andres perez", "Andrés", "  ANDRÉS   Pérez "]) {
      const c = await conv(await submit(a, form({ name, phone: null, email: an.email })));
      expect(c.identityStatus).toBeNull();
      expect(c.matchedBy).toBe("correo");
    }
    // Un contacto nuevo guarda lo escrito, sin unión ni aviso.
    const nuevo = await conv(await submit(a, form({ name: "Pedro Nuevo" })));
    expect(nuevo).toMatchObject({ writtenName: "Pedro Nuevo", matchedBy: null, identityStatus: null });
  });

  it("AC-510: el chat se comporta igual y dice que se unió por el teléfono", async () => {
    const a = await newAgency("Unidos 510");
    const an = await andres(a);
    const { conversationId } = await chat(a, { phone: an.phone });
    expect(await conv(conversationId)).toMatchObject({ contactId: an.id, matchedBy: "telefono", identityStatus: "por_confirmar", writtenName: "Laura Gómez" });
  });
});

describe("confirmar (RF-502, RF-504, RF-505)", () => {
  it("AC-502: Ana confirma; el nombre queda como otro nombre, el teléfono verificado y el aviso se quita", async () => {
    const a = await newAgency("Unidos 502");
    const an = await andres(a);
    const laura = form({ email: an.email });
    const id = await submit(a, laura);
    await as(t.db, a.admin, (tx) => assignConversation(tx, a.admin.id, a.id, id, a.ana.id));
    await as(t.db, a.ana, (tx) => confirmIdentity(tx, a.ana.id, a.id, id));
    expect(await conv(id)).toMatchObject({ identityStatus: "confirmada", identityBy: a.ana.id });
    expect((await t.db.select().from(contactOtherNames).where(eq(contactOtherNames.contactId, an.id))).map((o) => o.name)).toEqual(["Laura Gómez"]);
    const [p] = await t.db.select().from(contactPhones).where(eq(contactPhones.e164, laura.phone!));
    expect(p.unverified).toBe(false);
    const [act] = await t.db.select().from(activities).where(and(eq(activities.contactId, an.id), eq(activities.kind, "contacto.identidad_confirmada")));
    expect(act).toMatchObject({ actorId: a.ana.id, data: { nombre: "Laura Gómez", conversacion: id } });
    expect(await t.db.select().from(auditEvents).where(and(eq(auditEvents.objectId, id), eq(auditEvents.action, "contact.identity_confirmed")))).toHaveLength(1);
    // Confirmar dos veces avisa que ya se hizo; la próxima vez que Laura escriba no hay aviso.
    await expectCode(as(t.db, a.ana, (tx) => confirmIdentity(tx, a.ana.id, a.id, id)), "identity_not_pending");
    expect((await conv(await submit(a, form({ email: an.email, phone: null })))).identityStatus).toBeNull();
  });

  it("AC-507: Lectura y un asesor que no la atiende no pueden; sin responsable, el asesor la toma al confirmar", async () => {
    const a = await newAgency("Unidos 507");
    const an = await andres(a);
    const id = await submit(a, form({ email: an.email }));
    await as(t.db, a.admin, (tx) => assignConversation(tx, a.admin.id, a.id, id, a.ana.id));
    await expectCode(as(t.db, a.lectura, (tx) => confirmIdentity(tx, a.lectura.id, a.id, id)), "permission_denied");
    await expectCode(as(t.db, a.luis, (tx) => confirmIdentity(tx, a.luis.id, a.id, id)), "identity_not_owner");
    await expectCode(as(t.db, a.luis, (tx) => separateContact(tx, a.luis.id, a.id, id, { extraConversationIds: [], moveOpportunity: true })), "identity_not_owner");
    // Llamar directo a la base tampoco sirve.
    await expect(as(t.db, a.luis, (tx) => tx.execute(`select app.confirm_identity('${id}'::uuid)`))).rejects.toMatchObject({ cause: { message: "identity_not_owner" } });
    await expect(as(t.db, a.lectura, (tx) => tx.execute(`select app.separate_contact('${id}'::uuid, '{}'::uuid[], true)`))).rejects.toMatchObject({ cause: { message: "permission_denied" } });
    // El administrador sí puede, aunque no la atienda.
    await as(t.db, a.admin, (tx) => confirmIdentity(tx, a.admin.id, a.id, id));
    // Sin responsable: quien confirma la toma.
    const otro = await andres(a);
    const id2 = await submit(a, form({ name: "Marta Ruiz", email: otro.email, phone: null }));
    expect((await conv(id2)).assigneeId).toBeNull();
    await as(t.db, a.luis, (tx) => confirmIdentity(tx, a.luis.id, a.id, id2));
    expect((await conv(id2)).assigneeId).toBe(a.luis.id);
  });

  it("AC-508: se puede responder sin confirmar y el aviso sigue", async () => {
    const a = await newAgency("Unidos 508");
    const an = await andres(a);
    const id = await submit(a, form({ email: an.email }));
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, id, { body: "Hola", via: "correo" }));
    expect((await conv(id)).identityStatus).toBe("por_confirmar");
    expect(await t.db.select().from(messages).where(and(eq(messages.conversationId, id), eq(messages.direction, "saliente")))).toHaveLength(1);
  });
});

describe("separar (RF-503)", () => {
  it("AC-503, AC-504 y AC-506: crea a Laura, mueve conversación, viaje y tareas; el correo de Andrés se queda; nada se borra", async () => {
    const a = await newAgency("Unidos 503");
    const an = await andres(a);
    const laura = form({ email: an.email });
    const id = await submit(a, laura);
    await as(t.db, a.admin, (tx) => assignConversation(tx, a.admin.id, a.id, id, a.ana.id));
    const before = await conv(id);
    const oppId = before.opportunityId!;
    const msgs = await t.db.select().from(messages).where(eq(messages.conversationId, id));

    const preview = await as(t.db, a.ana, (tx) => separationPreview(tx, a.ana.id, a.id, id));
    expect(preview).toMatchObject({ movingPhones: [laura.phone], movingEmails: [], stayingEmail: an.email, stayingPhone: null, contact: { name: "Andrés Pérez" } });
    expect(preview.opportunity?.id).toBe(oppId);
    expect(preview.opportunity?.openTasks).toBeGreaterThan(0);

    const nuevo = await as(t.db, a.ana, (tx) => separateContact(tx, a.ana.id, a.id, id, { extraConversationIds: [], moveOpportunity: true }));
    const [c] = await t.db.select().from(contacts).where(eq(contacts.id, nuevo));
    expect(c).toMatchObject({ fullName: "Laura Gómez", agencyId: a.id, source: "Formulario web", ownerId: a.ana.id });
    expect(await conv(id)).toMatchObject({ contactId: nuevo, opportunityId: oppId, identityStatus: "separada", separatedFrom: an.id });
    const [opp] = await t.db.select().from(opportunities).where(eq(opportunities.id, oppId));
    expect(opp.contactId).toBe(nuevo);
    const ts = await t.db.select().from(tasks).where(eq(tasks.opportunityId, oppId));
    expect(ts.length).toBeGreaterThan(0);
    expect(ts.every((x) => x.contactId === nuevo)).toBe(true);
    const phones = await t.db.select().from(contactPhones).where(eq(contactPhones.contactId, nuevo));
    expect(phones).toMatchObject([{ e164: laura.phone, unverified: false, isPreferred: true }]);
    const [mail] = await t.db.select().from(contactEmails).where(eq(contactEmails.email, an.email));
    expect(mail.contactId).toBe(an.id);
    // Andrés conserva lo suyo y no se borró ningún mensaje.
    expect(await t.db.select().from(contactPhones).where(eq(contactPhones.contactId, an.id))).toHaveLength(1);
    expect(await t.db.select().from(messages).where(eq(messages.conversationId, id))).toHaveLength(msgs.length);
    // AC-504: historial en los dos.
    const [sep] = await t.db.select().from(activities).where(and(eq(activities.contactId, an.id), eq(activities.kind, "contacto.separado")));
    expect(sep).toMatchObject({ actorId: a.ana.id, data: { a: nuevo, nombre: "Laura Gómez" } });
    const [from] = await t.db.select().from(activities).where(and(eq(activities.contactId, nuevo), eq(activities.kind, "contacto.separado_de")));
    expect(from).toMatchObject({ data: { de: an.id, nombre: "Andrés Pérez" } });
    const recibido = await t.db.select().from(activities).where(and(eq(activities.kind, "bandeja.recibido"), eq(activities.contactId, nuevo)));
    expect(recibido).toHaveLength(1);
    expect(await t.db.select().from(auditEvents).where(and(eq(auditEvents.objectId, nuevo), eq(auditEvents.action, "contact.separated")))).toHaveLength(1);
    // AC-506: Laura tiene el permiso del formulario por WhatsApp y teléfono; Andrés conserva los suyos.
    const lc = await t.db.select().from(contactConsents).where(eq(contactConsents.contactId, nuevo));
    expect(lc.map((x) => x.channel).sort()).toEqual(["telefono", "whatsapp"]);
    expect(lc.every((x) => x.status === "otorgado" && x.source.startsWith("Formulario web"))).toBe(true);
    expect((await t.db.select().from(contactConsents).where(eq(contactConsents.contactId, an.id))).length).toBeGreaterThan(0);
    // Ya no se puede separar otra vez.
    await expectCode(as(t.db, a.ana, (tx) => separateContact(tx, a.ana.id, a.id, id, { extraConversationIds: [], moveOpportunity: true })), "identity_not_pending");
  });

  it("AC-505: otra conversación con el mismo nombre sale desmarcada y solo pasa si se marca", async () => {
    const a = await newAgency("Unidos 505");
    const an = await andres(a);
    const first = await submit(a, form({ email: an.email, phone: null }));
    const second = await submit(a, form({ email: an.email, phone: null }));
    const third = await submit(a, form({ email: an.email, phone: null }));
    const preview = await as(t.db, a.ana, (tx) => separationPreview(tx, a.ana.id, a.id, third));
    expect(preview.others.map((o) => o.id).sort()).toEqual([first, second].sort());
    const nuevo = await as(t.db, a.ana, (tx) => separateContact(tx, a.ana.id, a.id, third, { extraConversationIds: [first], moveOpportunity: true }));
    expect((await conv(first)).contactId).toBe(nuevo);
    expect((await conv(second)).contactId).toBe(an.id);
    expect((await conv(second)).identityStatus).toBe("por_confirmar");
    // Con un correo que ya era de Andrés, Laura queda sin datos de contacto y sin permisos inventados.
    expect(await t.db.select().from(contactConsents).where(eq(contactConsents.contactId, nuevo))).toHaveLength(0);
  });

  it("sin marcar el viaje, el viaje y sus tareas se quedan con Andrés y la conversación deja de apuntarle", async () => {
    const a = await newAgency("Unidos viaje");
    const an = await andres(a);
    const id = await submit(a, form({ email: an.email }));
    const oppId = (await conv(id)).opportunityId!;
    const nuevo = await as(t.db, a.ana, (tx) => separateContact(tx, a.ana.id, a.id, id, { extraConversationIds: [], moveOpportunity: false }));
    expect(await conv(id)).toMatchObject({ contactId: nuevo, opportunityId: null });
    expect((await t.db.select().from(opportunities).where(eq(opportunities.id, oppId)))[0].contactId).toBe(an.id);
  });
});

describe("ficha y aislamiento", () => {
  it("AC-509: la ficha sabe de dónde llegó el dato, los otros nombres y lo que falta confirmar", async () => {
    const a = await newAgency("Unidos 509");
    const an = await andres(a);
    const laura = form({ email: an.email });
    const id = await submit(a, laura);
    const info = await as(t.db, a.ana, (tx) => contactIdentity(tx, a.id, an.id));
    expect(info.pending).toEqual([{ id, writtenName: "Laura Gómez" }]);
    expect(info.sources.get(id)).toMatchObject({ channel: "formulario", writtenName: "Laura Gómez", matchedBy: "correo" });
  });

  it("AC-511: otra agencia recibe no encontrado y nada cambia", async () => {
    const a = await newAgency("Unidos A");
    const b = await newAgency("Unidos B");
    const an = await andres(a);
    const id = await submit(a, form({ email: an.email }));
    await expectCode(as(t.db, b.admin, (tx) => confirmIdentity(tx, b.admin.id, b.id, id)), "not_found");
    await expectCode(as(t.db, b.admin, (tx) => separateContact(tx, b.admin.id, b.id, id, { extraConversationIds: [], moveOpportunity: true })), "not_found");
    await expectCode(as(t.db, b.admin, (tx) => separateContact(tx, b.admin.id, a.id, id, { extraConversationIds: [], moveOpportunity: true })), "not_found");
    await expect(as(t.db, b.admin, (tx) => tx.execute(`select app.confirm_identity('${id}'::uuid)`))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/^(not_found|permission_denied)$/) } });
    expect((await conv(id)).identityStatus).toBe("por_confirmar");
    // Una conversación de otra agencia no se puede colar como "extra".
    const bConv = await submit(b, form());
    await expectCode(as(t.db, a.ana, (tx) => separateContact(tx, a.ana.id, a.id, id, { extraConversationIds: [bConv], moveOpportunity: true })), "not_found");
  });
});
