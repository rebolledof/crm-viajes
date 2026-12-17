// SPEC-007 parte 1 · WhatsApp en la bandeja contra PostgreSQL real: simulador, mismo procesador que
// el aviso de Meta, ventana de 24 horas, plantillas, estados del envío, archivos, borrar simulados,
// permisos y aislamiento entre agencias.
import { and, eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { type SessionUser } from "../../src/db/client";
import { contactPhones, contacts, conversations, messageAttachments, messages, whatsappTemplates } from "../../src/db/schema";
import { inboundValue, statusValue, webhookBody } from "../../src/domain/wa-cloud";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { createContact, openEmail, openWhatsapp } from "../../src/server/contacts";
import { createTask, openTaskLink } from "../../src/server/tasks";
import { contactTimeline, tripTimeline } from "../../src/server/timeline";
import { AppError, pgError } from "../../src/server/errors";
import { createConversationOpportunity, getConversation, listConversations, replyConversation, resolveConversation, retryWhatsAppMessage } from "../../src/server/inbox";
import {
  latestWhatsAppConversation,
  attachmentFile,
  contactDocuments,
  createTemplate,
  listTemplates,
  purgeSimulated,
  reviewTemplate,
  setWhatsAppMode,
  simulateWindowEnd,
  simulatorClients,
  simulatorSend,
  simulatorThread,
  updateTemplate,
  whatsappAccount,
} from "../../src/server/whatsapp";
import { handleWebhook, signatureFor } from "../../src/server/whatsapp-webhook";
import { createOpportunity } from "../../src/server/opportunities";
import { createQuote } from "../../src/server/quotes";
import { as, createUser, testDb } from "./helpers";

const t = testDb();
afterAll(() => t.close());

type Agency = { id: string; admin: SessionUser; ana: SessionUser; luis: SessionUser; lectura: SessionUser; simPhoneId: string };

async function newAgency(name: string, simulator = true): Promise<Agency> {
  const admin = await createUser(t.admin, "adm");
  const ana = await createUser(t.admin, "ana.perez");
  const luis = await createUser(t.admin, "luis");
  const lectura = await createUser(t.admin, "lec");
  const id = await as(t.db, admin, (tx) => createAgency(tx, `${name} ${admin.id.slice(0, 6)}`));
  for (const [who, role] of [[ana, "asesor"], [luis, "asesor"], [lectura, "lectura"]] as const) {
    const inv = await as(t.db, admin, (tx) => createInvitation(tx, { userId: admin.id, agencyId: id, email: who.email, role, now: new Date() }));
    await as(t.db, who, (tx) => acceptInvitation(tx, inv.token));
  }
  if (simulator) await as(t.db, admin, (tx) => setWhatsAppMode(tx, admin.id, id, "simulador"));
  const acc = await as(t.db, admin, (tx) => whatsappAccount(tx, id));
  return { id, admin, ana, luis, lectura, simPhoneId: acc.simPhoneId ?? "" };
}

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

async function expectDb(p: Promise<unknown>, text: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => {
    const pg = pgError(e);
    return pg?.message === text || pg?.code === text || (pg?.message ?? "").includes(text);
  });
}

let seq = 0;
const fakePhone = () => `300555${String(1000 + (++seq % 9000)).padStart(4, "0")}`;
const sim = (a: Agency, who: SessionUser, over: { name?: string; phone?: string; text?: string; file?: { name: string; type: string; bytes: Buffer } | null } = {}) =>
  as(t.db, who, (tx) => simulatorSend(tx, who.id, a.id, { name: over.name ?? "Carlos Ruiz", phone: over.phone ?? fakePhone(), text: over.text ?? "Hola, precios para San Andrés", file: over.file ?? null }));
const conv = async (id: string) => (await t.db.select().from(conversations).where(eq(conversations.id, id)))[0];
const msgs = (convId: string) => t.db.select().from(messages).where(eq(messages.conversationId, convId)).orderBy(messages.createdAt, messages.id);

const SECRET = "secreto-de-prueba";
async function metaPost(body: unknown) {
  const raw = JSON.stringify(body);
  return handleWebhook(t.db, raw, signatureFor(raw, SECRET), SECRET);
}
/** Conecta una agencia a un número de Meta (lo hará la parte 3 desde la configuración). */
async function connectMeta(a: Agency, phoneId: string) {
  await t.admin`insert into public.whatsapp_accounts (agency_id, mode, meta_phone_id) values (${a.id}, 'meta', ${phoneId})
    on conflict (agency_id) do update set mode = 'meta', meta_phone_id = ${phoneId}`;
}

describe("simulador de WhatsApp (AC-710, AC-711, AC-713)", () => {
  it("AC-710: un mensaje del simulador entra como WhatsApp simulado, con cliente nuevo y en Sin asignar", async () => {
    const a = await newAgency("WA 710");
    const r = await sim(a, a.ana, { name: "Carlos Ruiz", phone: "300 555 0123" });
    const c = await conv(r.conversationId);
    expect(c).toMatchObject({ channel: "whatsapp", simulated: true, assigneeId: null, status: "abierta", writtenPhone: "+573005550123" });
    const [ct] = await t.db.select().from(contacts).where(eq(contacts.id, r.contactId));
    expect(ct).toMatchObject({ fullName: "Carlos Ruiz", simulated: true, source: "WhatsApp" });
    const [ph] = await t.db.select().from(contactPhones).where(eq(contactPhones.contactId, r.contactId));
    expect(ph).toMatchObject({ e164: "+573005550123", unverified: false, isPreferred: true });
    expect((await msgs(r.conversationId)).map((m) => [m.direction, m.via, m.body])).toEqual([["entrante", "whatsapp", "Hola, precios para San Andrés"]]);
    const list = await as(t.db, a.ana, (tx) => listConversations(tx, a.ana.id, a.id, { filter: "sin_asignar", now: new Date() }));
    expect(list.map((x) => x.id)).toContain(r.conversationId);
    // El mismo cliente escribe otra vez: misma conversación (una por cliente).
    const r2 = await sim(a, a.ana, { name: "Carlos Ruiz", phone: "300 555 0123", text: "¿Siguen ahí?" });
    expect(r2.conversationId).toBe(r.conversationId);
    expect(await msgs(r.conversationId)).toHaveLength(2);
  });

  it("AC-711: el mismo mensaje como aviso real de Meta (firma válida) deja lo mismo en la base, sin la marca Simulado", async () => {
    const a = await newAgency("WA 711", false);
    await connectMeta(a, "1098765432101");
    const value = inboundValue("1098765432101", { id: "wamid.REAL711", from: "573005550711", name: "Carlos Ruiz", at: new Date(), text: "Hola, precios para San Andrés" });
    const res = await metaPost(webhookBody(value, "WABA1"));
    expect(res).toEqual({ status: 200, processed: 1 });
    const [m] = await t.db.select().from(messages).where(eq(messages.externalId, "wamid.REAL711"));
    const c = await conv(m.conversationId);
    expect(c).toMatchObject({ channel: "whatsapp", simulated: false, assigneeId: null, status: "abierta", writtenPhone: "+573005550711", agencyId: a.id });
    expect(m).toMatchObject({ direction: "entrante", via: "whatsapp", body: "Hola, precios para San Andrés", kind: "texto" });
    const [ct] = await t.db.select().from(contacts).where(eq(contacts.id, c.contactId));
    expect(ct).toMatchObject({ fullName: "Carlos Ruiz", simulated: false, source: "WhatsApp" });
  });

  it("un aviso de Meta que llega con retraso conserva la hora en que escribió el cliente (y la ventana cuenta desde ahí)", async () => {
    const a = await newAgency("WA tarde", false);
    await connectMeta(a, "1098765432444");
    const at = new Date(Date.now() - 3 * 60 * 60 * 1000);
    at.setMilliseconds(0);
    await metaPost(webhookBody(inboundValue("1098765432444", { id: "wamid.TARDE", from: "573005550444", name: "Rosa", at, text: "Hola" })));
    const [m] = await t.db.select().from(messages).where(eq(messages.externalId, "wamid.TARDE"));
    expect(m.createdAt.toISOString()).toBe(at.toISOString());
    expect((await conv(m.conversationId)).lastInboundAt?.toISOString()).toBe(at.toISOString());
  });

  it("AC-712: un aviso repetido con el mismo identificador no duplica el mensaje", async () => {
    const a = await newAgency("WA 712", false);
    await connectMeta(a, "1098765432712");
    const body = webhookBody(inboundValue("1098765432712", { id: "wamid.DUP712", from: "573005550712", name: "Lu", at: new Date(), text: "Hola" }));
    await metaPost(body);
    await metaPost(body);
    const rows = await t.db.select().from(messages).where(and(eq(messages.agencyId, a.id), eq(messages.externalId, "wamid.DUP712")));
    expect(rows).toHaveLength(1);
  });

  it("AC-713: sin teléfono y con identificador de usuario de WhatsApp, dos mensajes quedan en el mismo cliente y conversación", async () => {
    const a = await newAgency("WA 713", false);
    await connectMeta(a, "1098765432713");
    const v = (id: string, text: string) => ({
      messaging_product: "whatsapp",
      metadata: { display_phone_number: "57300", phone_number_id: "1098765432713" },
      contacts: [{ profile: { name: "Usuaria Sin Número" }, user_id: "CO.123456789012345" }],
      messages: [{ id, from_user_id: "CO.123456789012345", timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
    });
    await metaPost({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value: v("wamid.U1", "Hola") }] }] });
    await metaPost({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value: v("wamid.U2", "¿Me ayudan?") }] }] });
    const rows = await t.db.select({ conversationId: messages.conversationId }).from(messages).where(and(eq(messages.agencyId, a.id), sql`${messages.externalId} in ('wamid.U1', 'wamid.U2')`));
    expect(rows).toHaveLength(2);
    expect(rows[0].conversationId).toBe(rows[1].conversationId);
    const c = await conv(rows[0].conversationId);
    const [ct] = await t.db.select().from(contacts).where(eq(contacts.id, c.contactId));
    expect(ct).toMatchObject({ fullName: "Usuaria Sin Número", waUserId: "CO.123456789012345" });
    expect(await t.db.select().from(contactPhones).where(eq(contactPhones.contactId, c.contactId))).toHaveLength(0);
  });

  it("simulados y reales no se mezclan: el simulador rechaza el teléfono de un cliente real", async () => {
    const a = await newAgency("WA mezcla");
    await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "María Real", phones: [{ raw: "300 555 0999" }], emails: [] }));
    await expectCode(sim(a, a.ana, { phone: "300 555 0999" }), "sim_phone_taken");
  });

  it("un número real que alguien usó en el simulador: el mensaje real crea su cliente real y le quita el número al simulado", async () => {
    const a = await newAgency("WA real gana");
    const s = await sim(a, a.ana, { phone: "300 555 0888", name: "Prueba" });
    await t.admin`update public.whatsapp_accounts set mode = 'meta', meta_phone_id = '1098765432888' where agency_id = ${a.id}`;
    await metaPost(webhookBody(inboundValue("1098765432888", { id: "wamid.R888", from: "573005550888", name: "Cliente Real", at: new Date(), text: "Hola" })));
    const [m] = await t.db.select().from(messages).where(eq(messages.externalId, "wamid.R888"));
    const c = await conv(m.conversationId);
    expect(c.contactId).not.toBe(s.contactId);
    expect(c.simulated).toBe(false);
    expect(await t.db.select().from(contactPhones).where(eq(contactPhones.contactId, s.contactId))).toHaveLength(0);
  });

  it("SPEC-005: un cliente que ya existía y escribe con otro nombre de WhatsApp queda por confirmar", async () => {
    const a = await newAgency("WA identidad", false);
    await connectMeta(a, "1098765432555");
    await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "Andrés Pérez", phones: [{ raw: "300 555 0555" }], emails: [] }));
    await metaPost(webhookBody(inboundValue("1098765432555", { id: "wamid.ID1", from: "573005550555", name: "Laura Gómez", at: new Date(), text: "Hola" })));
    const [m] = await t.db.select().from(messages).where(eq(messages.externalId, "wamid.ID1"));
    expect(await conv(m.conversationId)).toMatchObject({ identityStatus: "por_confirmar", writtenName: "Laura Gómez", matchedBy: "telefono" });
    // Se puede responder igual, y la respuesta va a quien escribió (el número de WhatsApp).
    await t.admin`update public.whatsapp_accounts set mode = 'simulador' where agency_id = ${a.id}`;
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, m.conversationId, { body: "Hola Laura", via: "whatsapp" }));
  });
});

describe("responder por WhatsApp: ventana de 24 horas, plantillas y estados (AC-714 a AC-718, AC-722)", () => {
  it("AC-714: dentro de las 24 horas la respuesta sale y el simulador la ve enviada, entregada y leída", async () => {
    const a = await newAgency("WA 714");
    const r = await sim(a, a.ana);
    const res = await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "Hola Carlos, con gusto", via: "whatsapp" }));
    expect(res.link).toBeNull();
    const out = (await msgs(r.conversationId)).find((m) => m.direction === "saliente")!;
    expect(out).toMatchObject({ via: "whatsapp", kind: "texto", deliveryStatus: "entregado", authorId: a.ana.id });
    expect(out.externalId).toMatch(/^wamid\.SIM/);
    expect(await conv(r.conversationId)).toMatchObject({ status: "pendiente", assigneeId: a.ana.id });
    const thread = await as(t.db, a.ana, (tx) => simulatorThread(tx, a.ana.id, a.id, r.contactId, true));
    expect(thread.messages.at(-1)).toMatchObject({ direction: "saliente", body: "Hola Carlos, con gusto", deliveryStatus: "leido" });
    const [after] = await t.db.select().from(messages).where(eq(messages.id, out.id));
    expect(after.deliveryStatus).toBe("leido");
  });

  it("los estados solo avanzan: un 'entregado' tardío no deshace el 'leído'", async () => {
    const a = await newAgency("WA estados");
    const r = await sim(a, a.ana);
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "Hola", via: "whatsapp" }));
    await as(t.db, a.ana, (tx) => simulatorThread(tx, a.ana.id, a.id, r.contactId, true));
    const out = (await msgs(r.conversationId)).find((m) => m.direction === "saliente")!;
    await as(t.db, a.ana, (tx) => tx.execute(sql`select app.whatsapp_simulate(${a.id}::uuid, ${JSON.stringify(webhookBody(statusValue(a.simPhoneId, [{ id: out.externalId!, status: "delivered", to: "57300", at: new Date() }])))}::jsonb)`));
    expect((await t.db.select().from(messages).where(eq(messages.id, out.id)))[0].deliveryStatus).toBe("leido");
  });

  it("AC-715: pasadas 24 horas no hay texto libre; el servidor y la base lo rechazan", async () => {
    const a = await newAgency("WA 715");
    const r = await sim(a, a.ana);
    await as(t.db, a.admin, (tx) => simulateWindowEnd(tx, a.admin.id, a.id, r.conversationId));
    await expectCode(as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "Hola", via: "whatsapp" })), "whatsapp_window_closed");
    // Directo a la base, con el rol de la aplicación, también se rechaza.
    await expectDb(
      as(t.db, a.ana, (tx) => tx.insert(messages).values({ agencyId: a.id, conversationId: r.conversationId, direction: "saliente", via: "whatsapp", body: "Hola", authorId: a.ana.id })),
      "whatsapp_window_closed",
    );
    expect((await msgs(r.conversationId)).filter((m) => m.direction === "saliente")).toHaveLength(0);
  });

  it("AC-716: plantilla aprobada con sus campos llenos se envía con el texto que verá el cliente; con un campo vacío no", async () => {
    const a = await newAgency("WA 716");
    const r = await sim(a, a.ana);
    await as(t.db, a.admin, (tx) => simulateWindowEnd(tx, a.admin.id, a.id, r.conversationId));
    const tpl = await as(t.db, a.admin, (tx) => createTemplate(tx, a.admin.id, a.id, { title: "Cotización lista 716", category: "servicio", body: "Hola {{1}}, tu cotización para {{2}} está lista" }));
    await expectCode(
      as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "", via: "whatsapp", template: { id: tpl, params: ["Carlos", " "] } })),
      "template_params",
    );
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "", via: "whatsapp", template: { id: tpl, params: ["Carlos", "San Andrés"] } }));
    const out = (await msgs(r.conversationId)).filter((m) => m.direction === "saliente");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "plantilla", body: "Hola Carlos, tu cotización para San Andrés está lista", templateId: tpl, templateParams: ["Carlos", "San Andrés"], deliveryStatus: "entregado" });
  });

  it("AC-717: una plantilla rechazada o en revisión no se puede enviar", async () => {
    const a = await newAgency("WA 717");
    const r = await sim(a, a.ana);
    const tpl = await as(t.db, a.admin, (tx) => createTemplate(tx, a.admin.id, a.id, { title: "Promo 717", category: "promocion", body: "Hola {{1}}, tenemos ofertas" }));
    await as(t.db, a.admin, (tx) => reviewTemplate(tx, a.admin.id, a.id, tpl, "rechazada", "Parece promoción sin permiso del cliente"));
    const [row] = await t.db.select().from(whatsappTemplates).where(eq(whatsappTemplates.id, tpl));
    expect(row).toMatchObject({ status: "rechazada", rejectedReason: "Parece promoción sin permiso del cliente" });
    await expectCode(as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "", via: "whatsapp", template: { id: tpl, params: ["Carlos"] } })), "template_not_approved");
    await t.admin`update public.whatsapp_templates set status = 'en_revision' where id = ${tpl}`;
    await expectDb(
      as(t.db, a.ana, (tx) =>
        tx.insert(messages).values({ agencyId: a.id, conversationId: r.conversationId, direction: "saliente", via: "whatsapp", body: "x", authorId: a.ana.id, templateId: tpl, templateParams: ["Carlos"] }),
      ),
      "template_not_approved",
    );
    // Editar el texto en el simulador la deja aprobada otra vez.
    await as(t.db, a.admin, (tx) => updateTemplate(tx, a.admin.id, a.id, tpl, { category: "servicio", body: "Hola {{1}}, ¿seguimos con tu viaje?" }));
    expect((await t.db.select().from(whatsappTemplates).where(eq(whatsappTemplates.id, tpl)))[0].status).toBe("aprobada");
  });

  it("al encender el simulador se crean 3 plantillas aprobadas de ejemplo; una plantilla con campos salteados se rechaza", async () => {
    const a = await newAgency("WA plantillas");
    const list = await as(t.db, a.ana, (tx) => listTemplates(tx, a.ana.id, a.id));
    expect(list.map((x) => [x.name, x.status, x.paramCount])).toEqual([
      ["cotizacion_lista", "aprobada", 2],
      ["recordatorio_pago", "aprobada", 3],
      ["seguimiento_consulta", "aprobada", 2],
    ]);
    await expectCode(as(t.db, a.admin, (tx) => createTemplate(tx, a.admin.id, a.id, { title: "Mala", category: "servicio", body: "Hola {{1}} y {{3}}" })), "template_body");
    await expectCode(as(t.db, a.admin, (tx) => createTemplate(tx, a.admin.id, a.id, { title: "Cotización lista", category: "servicio", body: "Hola" })), "template_name_taken");
  });

  it("AC-718: 'Simular que pasaron 24 horas' es solo del administrador y solo en conversaciones simuladas", async () => {
    const a = await newAgency("WA 718");
    const r = await sim(a, a.ana);
    await expectCode(as(t.db, a.ana, (tx) => simulateWindowEnd(tx, a.ana.id, a.id, r.conversationId)), "permission_denied");
    await expectDb(as(t.db, a.ana, (tx) => tx.execute(sql`select app.whatsapp_sim_shift(${r.conversationId}::uuid)`)), "permission_denied");
    const before = await conv(r.conversationId);
    await as(t.db, a.admin, (tx) => simulateWindowEnd(tx, a.admin.id, a.id, r.conversationId));
    const after = await conv(r.conversationId);
    expect(before.lastInboundAt!.getTime() - after.lastInboundAt!.getTime()).toBe((24 * 60 + 1) * 60 * 1000);
    // En una conversación real no existe.
    const b = await newAgency("WA 718 real", false);
    await connectMeta(b, "1098765432718");
    await metaPost(webhookBody(inboundValue("1098765432718", { id: "wamid.R718", from: "573005550718", name: "Real", at: new Date(), text: "Hola" })));
    const [m] = await t.db.select().from(messages).where(eq(messages.externalId, "wamid.R718"));
    await expectCode(as(t.db, b.admin, (tx) => simulateWindowEnd(tx, b.admin.id, b.id, m.conversationId)), "invalid_input");
  });

  it("AC-722: Meta reporta que no se entregó: queda 'fallido' con su código", async () => {
    const a = await newAgency("WA 722");
    const r = await sim(a, a.ana);
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "Hola", via: "whatsapp" }));
    const out = (await msgs(r.conversationId)).find((m) => m.direction === "saliente")!;
    await as(t.db, a.ana, (tx) => tx.execute(sql`select app.whatsapp_simulate(${a.id}::uuid, ${JSON.stringify(webhookBody(statusValue(a.simPhoneId, [{ id: out.externalId!, status: "failed", to: "57300", at: new Date(), errorCode: 131026 }])))}::jsonb)`));
    expect((await t.db.select().from(messages).where(eq(messages.id, out.id)))[0]).toMatchObject({ deliveryStatus: "fallido", deliveryError: "131026" });
  });

  it("sin WhatsApp conectado, la respuesta queda 'No se entregó' (sin conexión) y no se pierde", async () => {
    const a = await newAgency("WA sin conexión");
    const r = await sim(a, a.ana);
    await as(t.db, a.admin, (tx) => setWhatsAppMode(tx, a.admin.id, a.id, "apagado"));
    const res = await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "Hola", via: "whatsapp" }));
    // H-1 de la prueba independiente: la pantalla se entera de que no salió.
    expect(res.failed).toBe("sin_conexion");
    const out = (await msgs(r.conversationId)).find((m) => m.direction === "saliente")!;
    expect(out).toMatchObject({ body: "Hola", deliveryStatus: "fallido", deliveryError: "sin_conexion" });
  });

  it("AC-722: 'Reintentar' envía otra vez el mismo texto como mensaje nuevo; pasadas 24 horas pide plantilla", async () => {
    const a = await newAgency("WA reintento");
    const r = await sim(a, a.ana);
    await as(t.db, a.admin, (tx) => setWhatsAppMode(tx, a.admin.id, a.id, "apagado"));
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "Te paso precios", via: "whatsapp" }));
    const failed = (await msgs(r.conversationId)).find((m) => m.deliveryStatus === "fallido")!;
    await as(t.db, a.admin, (tx) => setWhatsAppMode(tx, a.admin.id, a.id, "simulador"));
    const again = await as(t.db, a.ana, (tx) => retryWhatsAppMessage(tx, a.ana.id, a.id, failed.id));
    expect(again.failed).toBeNull();
    const out = (await msgs(r.conversationId)).filter((m) => m.direction === "saliente");
    expect(out.map((m) => [m.body, m.deliveryStatus])).toEqual([["Te paso precios", "fallido"], ["Te paso precios", "entregado"]]);
    // Un mensaje entregado no se reintenta; Lectura no reintenta.
    await expectCode(as(t.db, a.ana, (tx) => retryWhatsAppMessage(tx, a.ana.id, a.id, out[1].id)), "not_found");
    await expectCode(as(t.db, a.lectura, (tx) => retryWhatsAppMessage(tx, a.lectura.id, a.id, failed.id)), "permission_denied");
    // Pasadas 24 horas, el texto libre ya no sale: hay que elegir plantilla.
    await as(t.db, a.admin, (tx) => simulateWindowEnd(tx, a.admin.id, a.id, r.conversationId));
    await expectCode(as(t.db, a.ana, (tx) => retryWhatsAppMessage(tx, a.ana.id, a.id, failed.id)), "whatsapp_window_closed");
  });

  it("AC-724: el botón WhatsApp de la ficha abre la conversación de WhatsApp del cliente (si tiene)", async () => {
    const a = await newAgency("WA ficha");
    const r = await sim(a, a.ana);
    expect(await as(t.db, a.ana, (tx) => latestWhatsAppConversation(tx, a.id, r.contactId))).toBe(r.conversationId);
    const other = await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "Sin WhatsApp", phones: [{ raw: "300 555 0777" }], emails: [] }));
    expect(await as(t.db, a.ana, (tx) => latestWhatsAppConversation(tx, a.id, other))).toBeNull();
    const b = await newAgency("WA ficha B");
    expect(await as(t.db, b.admin, (tx) => latestWhatsAppConversation(tx, b.id, r.contactId))).toBeNull();
  });

  it("un WhatsApp que no se entregó sale así en la línea de tiempo del viaje y de la ficha, marcado Simulado", async () => {
    const a = await newAgency("WA línea");
    const r = await sim(a, a.ana);
    const opp = await as(t.db, a.ana, (tx) => createConversationOpportunity(tx, a.ana.id, a.id, r.conversationId));
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "Te paso precios", via: "whatsapp" }));
    const out = (await msgs(r.conversationId)).find((m) => m.direction === "saliente")!;
    await as(t.db, a.ana, (tx) => tx.execute(sql`select app.whatsapp_simulate(${a.id}::uuid, ${JSON.stringify(webhookBody(statusValue(a.simPhoneId, [{ id: out.externalId!, status: "failed", to: "57300", at: new Date(), errorCode: 131026 }])))}::jsonb)`));
    for (const tl of [
      await as(t.db, a.ana, (tx) => tripTimeline(tx, a.ana.id, a.id, opp)),
      await as(t.db, a.ana, (tx) => contactTimeline(tx, a.ana.id, a.id, r.contactId)),
    ]) {
      const sent = tl.entries.find((e) => e.source === "mensaje" && e.direction === "saliente");
      expect(sent).toMatchObject({ deliveryStatus: "fallido", deliveryError: "131026", simulated: true, preview: "Te paso precios" });
    }
  });

  it("a un cliente del simulador no se le abre wa.me ni el correo desde el viaje o una tarea: se le escribe en la Bandeja", async () => {
    const a = await newAgency("WA sin wa.me");
    const r = await sim(a, a.ana);
    const opp = await as(t.db, a.ana, (tx) => createConversationOpportunity(tx, a.ana.id, a.id, r.conversationId));
    await expectCode(as(t.db, a.ana, (tx) => openWhatsapp(tx, a.ana.id, a.id, r.contactId, { message: "Hola", opportunityId: opp })), "simulated_contact");
    await expectCode(as(t.db, a.ana, (tx) => openEmail(tx, a.ana.id, a.id, r.contactId, { message: "Hola", opportunityId: opp })), "simulated_contact");
    const task = await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId: r.contactId, opportunityId: opp, kind: "whatsapp", title: "Saludar", dueAt: new Date(Date.now() + 3600_000), assigneeId: a.ana.id }));
    await expectCode(as(t.db, a.ana, (tx) => openTaskLink(tx, a.ana.id, a.id, task)), "simulated_contact");
    await expectCode(as(t.db, a.ana, (tx) => openTaskLink(tx, a.ana.id, a.id, task, "correo")), "simulated_contact");
  });

  it("una conversación de WhatsApp se responde solo por WhatsApp, y una del formulario sigue abriendo wa.me", async () => {
    const a = await newAgency("WA solo whatsapp");
    const r = await sim(a, a.ana);
    await expectCode(as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "Hola", via: "correo" })), "invalid_input");
    await expectCode(as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "Hola", via: "chat" })), "invalid_input");
  });

  it("un cliente que vuelve a escribir reabre la conversación resuelta y la ventana se abre otra vez", async () => {
    const a = await newAgency("WA reabre");
    const r = await sim(a, a.ana, { phone: "300 555 0444" });
    await as(t.db, a.admin, (tx) => simulateWindowEnd(tx, a.admin.id, a.id, r.conversationId));
    await as(t.db, a.ana, (tx) => resolveConversation(tx, a.ana.id, a.id, r.conversationId));
    await sim(a, a.ana, { phone: "300 555 0444", text: "Hola de nuevo" });
    expect((await conv(r.conversationId)).status).toBe("abierta");
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, r.conversationId, { body: "¡Hola!", via: "whatsapp" }));
  });

  it("crear viaje desde una conversación de WhatsApp lo deja con origen WhatsApp", async () => {
    const a = await newAgency("WA viaje");
    const r = await sim(a, a.ana);
    const opp = await as(t.db, a.ana, (tx) => createConversationOpportunity(tx, a.ana.id, a.id, r.conversationId));
    const [o] = await t.admin<{ source: string }[]>`select source from public.opportunities where id = ${opp}`;
    expect(o.source).toBe("WhatsApp");
  });
});

describe("archivos (AC-719, RF-705)", () => {
  it("AC-719: una nota de voz y una foto se guardan y se ven en la conversación y en Documentos; la agencia B no las abre", async () => {
    const a = await newAgency("WA 719");
    const phone = fakePhone();
    const voice = await sim(a, a.ana, { phone, text: "", file: { name: "nota.ogg", type: "audio/ogg; codecs=opus", bytes: Buffer.from("OggS fake voice") } });
    await sim(a, a.ana, { phone, text: "Así es el hotel", file: { name: "hotel.jpg", type: "image/jpeg", bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0]) } });
    const ms = await msgs(voice.conversationId);
    expect(ms.map((m) => [m.kind, m.body])).toEqual([
      ["audio", "Nota de voz"],
      ["imagen", "Así es el hotel"],
    ]);
    const docs = await as(t.db, a.ana, (tx) => contactDocuments(tx, a.ana.id, a.id, voice.contactId));
    expect(docs.map((d) => [d.kind, d.fileName, d.available])).toEqual(
      expect.arrayContaining([
        ["audio", "nota.ogg", true],
        ["imagen", "hotel.jpg", true],
      ]),
    );
    const file = await as(t.db, a.lectura, (tx) => attachmentFile(tx, a.lectura.id, a.id, docs[0].id));
    expect(file.data.length).toBeGreaterThan(0);
    const b = await newAgency("WA 719 B");
    await expectCode(as(t.db, b.admin, (tx) => attachmentFile(tx, b.admin.id, a.id, docs[0].id)), "not_found");
    await expectCode(as(t.db, b.admin, (tx) => attachmentFile(tx, b.admin.id, b.id, docs[0].id)), "not_found");
    // Directo a la tabla, la agencia B no ve nada de A.
    const seen = await as(t.db, b.admin, (tx) => tx.select().from(messageAttachments).where(eq(messageAttachments.agencyId, a.id)));
    expect(seen).toHaveLength(0);
  });

  it("el simulador rechaza archivos de otro tipo o de más de 2,5 MB", async () => {
    const a = await newAgency("WA archivos");
    await expectCode(sim(a, a.ana, { file: { name: "x.exe", type: "application/x-msdownload", bytes: Buffer.from("MZ") } }), "file_type");
    await expectCode(sim(a, a.ana, { file: { name: "grande.pdf", type: "application/pdf", bytes: Buffer.alloc(2_700_000) } }), "file_too_big");
  });

  it("un archivo de Meta queda pendiente de descargar (sin datos) y no se puede abrir todavía", async () => {
    const a = await newAgency("WA media meta", false);
    await connectMeta(a, "1098765432999");
    await metaPost(
      webhookBody(inboundValue("1098765432999", { id: "wamid.IMG", from: "573005550999", name: "Ana", at: new Date(), media: { type: "image", id: "MEDIA123", mime: "image/jpeg", caption: "Mi pasaporte" } })),
    );
    const [m] = await t.db.select().from(messages).where(eq(messages.externalId, "wamid.IMG"));
    expect(m).toMatchObject({ kind: "imagen", body: "Mi pasaporte" });
    const [att] = await t.db.select().from(messageAttachments).where(eq(messageAttachments.messageId, m.id));
    expect(att).toMatchObject({ mediaId: "MEDIA123", data: null, simulated: false });
  });
});

describe("aviso de Meta (AC-720, AC-721)", () => {
  it("AC-720: sin firma, con firma de otra clave o con el cuerpo alterado se rechaza y no se crea nada", async () => {
    const a = await newAgency("WA 720", false);
    await connectMeta(a, "1098765432720");
    const raw = JSON.stringify(webhookBody(inboundValue("1098765432720", { id: "wamid.F720", from: "573005550720", name: "X", at: new Date(), text: "Hola" })));
    expect((await handleWebhook(t.db, raw, null, SECRET)).status).toBe(401);
    expect((await handleWebhook(t.db, raw, signatureFor(raw, "otra-clave"), SECRET)).status).toBe(401);
    expect((await handleWebhook(t.db, raw.replace("Hola", "Hackeado"), signatureFor(raw, SECRET), SECRET)).status).toBe(401);
    expect((await handleWebhook(t.db, raw, signatureFor(raw, SECRET), undefined)).status).toBe(401);
    expect(await t.db.select().from(messages).where(eq(messages.externalId, "wamid.F720"))).toHaveLength(0);
  });

  it("AC-721: un número que no es de ninguna agencia (o una agencia en simulador) se descarta", async () => {
    const a = await newAgency("WA 721");
    const res = await metaPost(webhookBody(inboundValue("999999999721", { id: "wamid.N721", from: "573005550721", name: "X", at: new Date(), text: "Hola" })));
    expect(res).toEqual({ status: 200, processed: 0 });
    // El identificador del simulador tampoco entra como aviso real de Meta.
    const res2 = await metaPost(webhookBody(inboundValue(a.simPhoneId, { id: "wamid.S721", from: "573005550722", name: "X", at: new Date(), text: "Hola" })));
    expect(res2.processed).toBe(0);
    expect(await t.db.select().from(messages).where(sql`${messages.externalId} in ('wamid.N721', 'wamid.S721')`)).toHaveLength(0);
  });

  it("el rol anon solo puede llamar al aviso, no al procesador ni al simulador", async () => {
    await expectDb(t.db.transaction(async (tx) => {
      await tx.execute(sql`set local role anon`);
      await tx.execute(sql`select app.whatsapp_ingest('{}'::jsonb, true)`);
    }), "permission denied");
    await expectDb(t.db.transaction(async (tx) => {
      await tx.execute(sql`set local role anon`);
      await tx.execute(sql`select app.whatsapp_simulate(gen_random_uuid(), '{}'::jsonb)`);
    }), "permission denied");
  });
});

describe("permisos, borrar simulados y aislamiento (AC-723, AC-725, AC-726)", () => {
  it("AC-725: un asesor no cambia el modo, ni crea plantillas, ni borra simulados; Lectura no responde ni usa el simulador", async () => {
    const a = await newAgency("WA 725");
    await expectCode(as(t.db, a.ana, (tx) => setWhatsAppMode(tx, a.ana.id, a.id, "apagado")), "permission_denied");
    await expectDb(as(t.db, a.ana, (tx) => tx.execute(sql`select app.whatsapp_set_mode(${a.id}::uuid, 'apagado')`)), "permission_denied");
    await expectCode(as(t.db, a.ana, (tx) => createTemplate(tx, a.ana.id, a.id, { title: "Mía", category: "servicio", body: "Hola" })), "permission_denied");
    await expectDb(
      as(t.db, a.ana, (tx) => tx.insert(whatsappTemplates).values({ agencyId: a.id, name: "mia", category: "servicio", body: "Hola", createdBy: a.ana.id })),
      "row-level security",
    );
    await expectCode(as(t.db, a.ana, (tx) => purgeSimulated(tx, a.ana.id, a.id)), "permission_denied");
    await expectDb(as(t.db, a.ana, (tx) => tx.execute(sql`select * from app.whatsapp_sim_purge(${a.id}::uuid)`)), "permission_denied");
    const r = await sim(a, a.ana);
    await expectCode(as(t.db, a.lectura, (tx) => replyConversation(tx, a.lectura.id, a.id, r.conversationId, { body: "Hola", via: "whatsapp" })), "permission_denied");
    await expectCode(sim(a, a.lectura), "permission_denied");
    await expectDb(
      as(t.db, a.lectura, (tx) => tx.execute(sql`select app.whatsapp_simulate(${a.id}::uuid, ${JSON.stringify(webhookBody(inboundValue(a.simPhoneId, { id: "wamid.L", from: "573005550100", name: "X", at: new Date(), text: "x" })))}::jsonb)`)),
      "permission_denied",
    );
    // Un asesor no puede marcar como leído o entregado algo a mano: no tiene permiso de escribir mensajes.
    await expectDb(as(t.db, a.ana, (tx) => tx.update(messages).set({ deliveryStatus: "leido" }).where(eq(messages.conversationId, r.conversationId))), "permission denied");
  });

  it("con el simulador apagado no entra nada simulado", async () => {
    const a = await newAgency("WA apagado", false);
    await expectCode(sim(a, a.ana), "simulator_off");
    await expectCode(as(t.db, a.ana, (tx) => simulatorClients(tx, a.ana.id, a.id)), "simulator_off");
  });

  it("AC-723: borrar datos del simulador quita solo lo simulado (con sus viajes y tareas) y deja lo real", async () => {
    const a = await newAgency("WA 723");
    const real = await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "Cliente Real", phones: [{ raw: "300 555 0723" }], emails: [] }));
    const s1 = await sim(a, a.ana);
    const s2 = await sim(a, a.ana);
    await as(t.db, a.ana, (tx) => createConversationOpportunity(tx, a.ana.id, a.id, s1.conversationId));
    // Un cliente simulado con cotización se deja: una cotización no se borra.
    const s3 = await sim(a, a.ana);
    const opp3 = await as(t.db, a.ana, (tx) => createOpportunity(tx, a.ana.id, a.id, { contactId: s3.contactId, ownerId: a.ana.id }));
    await as(t.db, a.ana, (tx) => createQuote(tx, a.ana.id, a.id, { opportunityId: opp3, now: new Date() }));
    const r = await as(t.db, a.admin, (tx) => purgeSimulated(tx, a.admin.id, a.id));
    expect(r).toEqual({ deleted: 2, kept: 1 });
    const left = await t.db.select({ id: contacts.id }).from(contacts).where(eq(contacts.agencyId, a.id));
    expect(left.map((x) => x.id).sort()).toEqual([real, s3.contactId].sort());
    expect(await t.db.select().from(conversations).where(sql`${conversations.id} in (${s1.conversationId}, ${s2.conversationId}, ${s3.conversationId})`)).toHaveLength(0);
  });

  it("AC-726: la agencia B no ve conversaciones, plantillas ni la cuenta de WhatsApp de A, ni puede usar su simulador", async () => {
    const a = await newAgency("WA 726 A");
    const b = await newAgency("WA 726 B");
    const r = await sim(a, a.ana);
    const seenConv = await as(t.db, b.ana, (tx) => tx.select().from(conversations).where(eq(conversations.agencyId, a.id)));
    expect(seenConv).toHaveLength(0);
    const seenTpl = await as(t.db, b.ana, (tx) => tx.select().from(whatsappTemplates).where(eq(whatsappTemplates.agencyId, a.id)));
    expect(seenTpl).toHaveLength(0);
    await expectCode(as(t.db, b.ana, (tx) => getConversation(tx, b.ana.id, b.id, r.conversationId)), "not_found");
    await expectCode(as(t.db, b.ana, (tx) => simulatorSend(tx, b.ana.id, a.id, { name: "X", phone: fakePhone(), text: "x" })), "not_found");
    // Un aviso del simulador de B con el número del simulador de A se rechaza.
    await expectDb(
      as(t.db, b.ana, (tx) => tx.execute(sql`select app.whatsapp_simulate(${b.id}::uuid, ${JSON.stringify(webhookBody(inboundValue(a.simPhoneId, { id: "wamid.X726", from: "573005550726", name: "X", at: new Date(), text: "x" })))}::jsonb)`)),
      "invalid_input",
    );
    await expectCode(as(t.db, b.ana, (tx) => simulatorThread(tx, b.ana.id, b.id, r.contactId, true)), "not_found");
  });
});
