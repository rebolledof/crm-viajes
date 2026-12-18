// SPEC-011 · Enviar la cotización al cliente desde el CRM, contra PostgreSQL real, el simulador de
// WhatsApp y un Gmail falso: canal recomendado, congelar + mandar el PDF, plantilla pasadas 24 horas,
// hilo nuevo de correo, fallos y reintento, reenvío, permisos, aislamiento y reglas de la base
// (AC-1100 a AC-1109).
import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { SessionUser } from "../../src/db/client";
import { auditEvents, conversations, messages, opportunities, pipelineStages, quotePdfs, quoteVersions, whatsappTemplates } from "../../src/db/schema";
import { addDays, colombiaToday } from "../../src/domain/quotes";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { createContact, recordConsent } from "../../src/server/contacts";
import { connectGmail, emailDeps, syncEmail } from "../../src/server/email";
import { AppError, pgError } from "../../src/server/errors";
import type { GmailConfig } from "../../src/server/gmail-api";
import { createConversationOpportunity, retryWhatsAppMessage } from "../../src/server/inbox";
import { createOpportunity } from "../../src/server/opportunities";
import { contactQuotesForSend, getQuoteDelivery, quoteSendOptions, sendQuoteToClient } from "../../src/server/quote-send";
import { createNextVersion, createQuote, listQuotes, saveDraft, type DraftInput } from "../../src/server/quotes";
import { reviewTemplate, setWhatsAppMode, simulateWindowEnd, simulatorSend, simulatorThread } from "../../src/server/whatsapp";
import { FakeGoogle, type FakeMailbox } from "./fake-gmail";
import { as, createUser, testDb } from "./helpers";
import { withAnon } from "../../src/db/client";
import { inboundChannels } from "../../src/db/schema";
import { submitWebForm } from "../../src/server/public-form";

const t = testDb();
afterAll(() => t.close());

const cfg: GmailConfig = { clientId: "cliente-prueba", clientSecret: "secreto-prueba", tokenKey: "clave-de-cifrado-de-prueba-0123456789" };
let google = new FakeGoogle();
beforeEach(() => {
  google = new FakeGoogle();
  emailDeps.fetch = google.fetch;
  emailDeps.config = () => cfg;
});

type Agency = { id: string; admin: SessionUser; ana: SessionUser; lectura: SessionUser; box: FakeMailbox };

async function newAgency(name: string, opts: { gmail?: boolean; simulator?: boolean } = {}): Promise<Agency> {
  const admin = await createUser(t.admin, "adm");
  const ana = await createUser(t.admin, "ana.perez");
  const lectura = await createUser(t.admin, "lec");
  const id = await as(t.db, admin, (tx) => createAgency(tx, `${name} ${admin.id.slice(0, 6)}`));
  for (const [who, role] of [[ana, "asesor"], [lectura, "lectura"]] as const) {
    const inv = await as(t.db, admin, (tx) => createInvitation(tx, { userId: admin.id, agencyId: id, email: who.email, role, now: new Date() }));
    await as(t.db, who, (tx) => acceptInvitation(tx, inv.token));
  }
  const box = google.box(`agencia.${id.slice(0, 8)}@gmail.com`);
  if (opts.gmail ?? true) {
    await as(t.db, admin, (tx) => connectGmail(tx, admin.id, id, cfg, { email: box.email, refreshToken: box.refreshToken, historyId: String(box.historyId) }));
  }
  if (opts.simulator ?? true) await as(t.db, admin, (tx) => setWhatsAppMode(tx, admin.id, id, "simulador"));
  return { id, admin, ana, lectura, box };
}

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}
async function expectDb(p: Promise<unknown>, text: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => {
    const pg = pgError(e);
    return pg?.message === text || (pg?.message ?? "").includes(text);
  });
}

const draft = (over: Partial<DraftInput> = {}): DraftInput => ({
  title: "Cartagena, 7 noches para 2 adultos",
  clientName: "Laura Gómez",
  destination: "Cartagena",
  travelers: "2",
  saleCurrency: "COP",
  validUntil: addDays(colombiaToday(new Date()), 5),
  showItemPrices: true,
  items: [
    { description: "Hotel 7 noches", quantity: "7", unit: "noche", unitPrice: "750.000", unitCost: "600.000", costCurrency: "COP" },
    { description: "Vuelo ida y regreso", quantity: "2", unit: "persona", unitPrice: "1.350.000", unitCost: "1.200.000", costCurrency: "COP" },
  ],
  ...over,
});

async function newDraft(a: Agency, opportunityId: string, over: Partial<DraftInput> = {}) {
  const q = await as(t.db, a.ana, (tx) => createQuote(tx, a.ana.id, a.id, { opportunityId, now: new Date() }));
  await as(t.db, a.ana, (tx) => saveDraft(tx, a.ana.id, a.id, q.versionId, draft(over)));
  return q;
}

let seq = 0;
const phone = () => `300556${String(1000 + (++seq % 9000)).padStart(4, "0")}`;

/** Cliente que escribe por el simulador de WhatsApp y su viaje creado desde la conversación. */
async function waClient(a: Agency) {
  const r = await as(t.db, a.ana, (tx) => simulatorSend(tx, a.ana.id, a.id, { name: "Laura Gómez", phone: phone(), text: "Hola, ¿ya tienes los precios para Cartagena?", file: null }));
  const opportunityId = await as(t.db, a.ana, (tx) => createConversationOpportunity(tx, a.ana.id, a.id, r.conversationId));
  return { ...r, opportunityId };
}

/** Cliente que escribe por correo (Gmail) y su viaje creado desde la conversación. */
async function mailClient(a: Agency) {
  const email = `lucia.${++seq}@ejemplo.com`;
  a.box.deliver({ from: `Lucía Gómez <${email}>`, subject: "Viaje a San Andrés", text: "Hola, somos 4 en febrero." });
  await syncEmail(t.db, cfg, { agencyId: a.id, fetchImpl: google.fetch });
  const [c] = await t.db.select().from(conversations).where(and(eq(conversations.agencyId, a.id), eq(conversations.writtenEmail, email)));
  const opportunityId = await as(t.db, a.ana, (tx) => createConversationOpportunity(tx, a.ana.id, a.id, c.id));
  return { conversationId: c.id, contactId: c.contactId, opportunityId, email };
}

const options = (a: Agency, versionId: string, conversationId?: string, who = a.ana) =>
  as(t.db, who, (tx) => quoteSendOptions(tx, who.id, a.id, versionId, { conversationId, now: new Date() }));
const send = (a: Agency, versionId: string, input: { via: string; conversationId?: string | null; message?: string; subject?: string | null }, who = a.ana) =>
  as(t.db, who, (tx) => sendQuoteToClient(tx, who.id, a.id, versionId, { message: "Hola, te envío la cotización.", ...input }, new Date()));
const version = async (id: string) => (await t.db.select().from(quoteVersions).where(eq(quoteVersions.id, id)))[0];
const msgs = (convId: string) => t.db.select().from(messages).where(eq(messages.conversationId, convId)).orderBy(messages.createdAt, messages.id);
const pdfSha = async (versionId: string) => (await t.db.select({ sha: quotePdfs.sha256 }).from(quotePdfs).where(eq(quotePdfs.quoteVersionId, versionId)))[0]?.sha;

/** El PDF adjunto de un correo enviado (MIME multipart), decodificado. */
function attachedPdf(rawText: string): { name: string; bytes: Buffer } | null {
  const m = /Content-Disposition: attachment; filename="([^"]+)"\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/.exec(rawText);
  return m ? { name: m[1], bytes: Buffer.from(m[2].replace(/\r\n/g, ""), "base64") } : null;
}

describe("enviar por WhatsApp (AC-1100, AC-1102)", () => {
  it("AC-1100: un borrador listo se congela y sale con el PDF por la conversación de WhatsApp (simulador)", async () => {
    const a = await newAgency("Envío WA");
    const c = await waClient(a);
    const q = await newDraft(a, c.opportunityId);
    const view = await options(a, q.versionId);
    expect(view.recommended).toBe("whatsapp");
    expect(view.freeze).toBe(true);
    const wa = view.channels.find((x) => x.via === "whatsapp")!;
    expect(wa).toMatchObject({ available: true, conversationId: c.conversationId, template: null, simulated: true });
    expect(wa.windowEndsAt).not.toBeNull();
    // El cliente del simulador no dejó correo.
    expect(view.channels.find((x) => x.via === "correo")).toMatchObject({ available: false, reasonCode: "no_email" });
    expect(view.messages.whatsapp).toContain("Hola Laura, te envío la cotización N.º");
    expect(view.messages.whatsapp).toContain("Total 7.950.000 COP");

    const r = await send(a, q.versionId, { via: "whatsapp", message: "Hola Laura, aquí va tu cotización." });
    expect(r).toMatchObject({ conversationId: c.conversationId, via: "whatsapp", failed: null, froze: true, movedTo: "Propuesta enviada" });
    expect((await version(q.versionId)).status).toBe("enviada");
    expect(await pdfSha(q.versionId)).toMatch(/^[0-9a-f]{64}$/);
    const last = (await msgs(c.conversationId)).at(-1)!;
    expect(last).toMatchObject({ direction: "saliente", via: "whatsapp", body: "Hola Laura, aquí va tu cotización.", quoteVersionId: q.versionId, deliveryStatus: "entregado", authorId: a.ana.id });
    // El celular del simulador muestra el PDF.
    const thread = await as(t.db, a.ana, (tx) => simulatorThread(tx, a.ana.id, a.id, c.contactId, false));
    expect(thread.messages.at(-1)!.quote).toMatchObject({ versionId: q.versionId, filename: expect.stringMatching(/^Cotizacion-\d{4}-v1\.pdf$/) });
    // El viaje avanzó y Cotizaciones sabe por dónde salió.
    const [opp] = await t.db.select({ stage: pipelineStages.name }).from(opportunities).innerJoin(pipelineStages, eq(pipelineStages.id, opportunities.stageId)).where(eq(opportunities.id, c.opportunityId));
    expect(opp.stage).toBe("Propuesta enviada");
    expect(await as(t.db, a.lectura, (tx) => getQuoteDelivery(tx, a.lectura.id, a.id, q.versionId))).toMatchObject({ via: "whatsapp", status: "entregado", conversationId: c.conversationId });
    const list = await as(t.db, a.ana, (tx) => listQuotes(tx, a.ana.id, a.id, { mine: false }));
    expect(list.quotes.find((x) => x.id === q.quoteId)!.versions[0].delivery).toEqual({ via: "whatsapp", status: "entregado" });
    // Queda en la auditoría.
    const [ev] = await t.db.select().from(auditEvents).where(and(eq(auditEvents.agencyId, a.id), eq(auditEvents.action, "quote.delivered")));
    expect(ev.changes).toMatchObject({ via: "whatsapp", reenvio: false, no_entregado: null });
  });

  it("AC-1102: pasadas 24 horas sale con la plantilla «cotizacion_lista»; sin ella aprobada, WhatsApp no está disponible", async () => {
    const a = await newAgency("Envío WA 24 h");
    const c = await waClient(a);
    await as(t.db, a.admin, (tx) => simulateWindowEnd(tx, a.admin.id, a.id, c.conversationId));
    const q = await newDraft(a, c.opportunityId);
    const wa = (await options(a, q.versionId)).channels.find((x) => x.via === "whatsapp")!;
    expect(wa.available).toBe(true);
    expect(wa.template?.preview).toBe("Hola Laura, tu cotización para Cartagena está lista. ¿Te la explico por aquí o prefieres una llamada?");
    // El texto escrito no cuenta: sale la plantilla con el PDF.
    await send(a, q.versionId, { via: "whatsapp", message: "" });
    const last = (await msgs(c.conversationId)).at(-1)!;
    expect(last).toMatchObject({ kind: "plantilla", body: wa.template!.preview, quoteVersionId: q.versionId, deliveryStatus: "entregado" });

    // Sin la plantilla aprobada: WhatsApp se apaga con el motivo y el servidor lo rechaza.
    const [tpl] = await t.db.select().from(whatsappTemplates).where(and(eq(whatsappTemplates.agencyId, a.id), eq(whatsappTemplates.name, "cotizacion_lista")));
    await as(t.db, a.admin, (tx) => reviewTemplate(tx, a.admin.id, a.id, tpl.id, "rechazada", "Prueba"));
    const v2 = await as(t.db, a.ana, (tx) => createNextVersion(tx, a.ana.id, a.id, q.versionId));
    const view = await options(a, v2.versionId);
    expect(view.channels.find((x) => x.via === "whatsapp")).toMatchObject({ available: false, reasonCode: "quote_template_missing" });
    expect(view.recommended).toBeNull();
    await expectCode(send(a, v2.versionId, { via: "whatsapp" }), "quote_template_missing");
    expect((await version(v2.versionId)).status).toBe("borrador");
  });

  it("un mensaje vacío o de más de 1.000 caracteres se rechaza y la versión sigue en borrador", async () => {
    const a = await newAgency("Envío WA texto");
    const c = await waClient(a);
    const q = await newDraft(a, c.opportunityId);
    await expect(send(a, q.versionId, { via: "whatsapp", message: "   " })).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "quote_message_required" && e.field === "message");
    await expectCode(send(a, q.versionId, { via: "whatsapp", message: "x".repeat(1001) }), "quote_message_too_long");
    expect((await version(q.versionId)).status).toBe("borrador");
  });
});

describe("enviar por correo (AC-1101, AC-1103)", () => {
  it("AC-1101: si escribió por correo, sale en su mismo hilo con el PDF adjunto", async () => {
    const a = await newAgency("Envío correo");
    const c = await mailClient(a);
    const q = await newDraft(a, c.opportunityId, { destination: "San Andrés" });
    const view = await options(a, q.versionId);
    expect(view.recommended).toBe("correo");
    const mail = view.channels.find((x) => x.via === "correo")!;
    expect(mail).toMatchObject({ available: true, to: c.email, conversationId: c.conversationId, newThread: false, threadSubject: "Re: Viaje a San Andrés" });
    // No ha escrito por WhatsApp.
    expect(view.channels.find((x) => x.via === "whatsapp")).toMatchObject({ available: false, reasonCode: "quote_no_whatsapp_conversation" });

    const r = await send(a, q.versionId, { via: "correo", message: "Hola Lucía, te envío la cotización." });
    expect(r).toMatchObject({ conversationId: c.conversationId, via: "correo", failed: null });
    const sent = a.box.sent.at(-1)!;
    const [conv] = await t.db.select().from(conversations).where(eq(conversations.id, c.conversationId));
    expect(sent.threadId).toBe(conv.emailThreadId);
    expect(sent.text).toContain(`Subject: =?UTF-8?B?${Buffer.from("Re: Viaje a San Andrés").toString("base64")}?=`);
    expect(sent.text).toContain("Content-Type: multipart/mixed");
    const pdf = attachedPdf(sent.text)!;
    expect(pdf.name).toMatch(/^Cotizacion-\d{4}-v1\.pdf$/);
    expect(pdf.bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(createHash("sha256").update(pdf.bytes).digest("hex")).toBe(await pdfSha(q.versionId));
    const last = (await msgs(c.conversationId)).at(-1)!;
    expect(last).toMatchObject({ via: "correo", deliveryStatus: "enviado", quoteVersionId: q.versionId, sentFrom: "crm" });
  });

  it("AC-1103: un viaje creado a mano abre un hilo nuevo con asunto y queda en la Bandeja", async () => {
    const a = await newAgency("Envío correo nuevo", { simulator: false });
    const contactId = await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "Marta Ríos", phones: [{ raw: "+57 301 555 0001" }], emails: ["marta@ejemplo.com"] }));
    const opportunityId = await as(t.db, a.ana, (tx) => createOpportunity(tx, a.ana.id, a.id, { contactId, destination: "Punta Cana" }));
    const q = await newDraft(a, opportunityId, { destination: "Punta Cana", clientName: "Marta Ríos" });
    const view = await options(a, q.versionId);
    expect(view.recommended).toBe("correo");
    expect(view.channels.find((x) => x.via === "correo")).toMatchObject({ available: true, newThread: true, conversationId: null, to: "marta@ejemplo.com" });
    expect(view.channels.find((x) => x.via === "whatsapp")).toMatchObject({ available: false, reasonCode: "whatsapp_not_connected" });
    expect(view.subject).toMatch(/^Cotización N\.º \d{4} · Punta Cana$/);
    // Sin asunto no sale (y no congela).
    await expect(send(a, q.versionId, { via: "correo", subject: "  " })).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "quote_subject_required" && e.field === "subject");
    expect((await version(q.versionId)).status).toBe("borrador");

    const r = await send(a, q.versionId, { via: "correo", subject: view.subject });
    const [conv] = await t.db.select().from(conversations).where(eq(conversations.id, r.conversationId));
    expect(conv).toMatchObject({ channel: "correo", contactId, opportunityId, subject: view.subject, writtenEmail: "marta@ejemplo.com", assigneeId: a.ana.id, status: "pendiente" });
    expect(conv.emailThreadId).toBeTruthy();
    const sent = a.box.sent.at(-1)!;
    expect(sent.threadId).toBeNull();
    expect(sent.text).toContain(`Subject: =?UTF-8?B?${Buffer.from(view.subject).toString("base64")}?=`);
    expect(attachedPdf(sent.text)).not.toBeNull();
  });

  it("desde la Bandeja en una conversación de WhatsApp, el correo va al hilo del cliente si existe", async () => {
    const a = await newAgency("Envío desde bandeja");
    const c = await mailClient(a);
    const wa = await as(t.db, a.ana, (tx) => simulatorSend(tx, a.ana.id, a.id, { name: "Lucía Gómez", phone: phone(), text: "Hola", file: null }));
    // El simulador crea su propio cliente; esa conversación es de otra persona.
    const q = await newDraft(a, c.opportunityId);
    await expectCode(options(a, q.versionId, wa.conversationId), "not_found");
    await expectCode(send(a, q.versionId, { via: "correo", conversationId: wa.conversationId }), "not_found");
  });
});

describe("si no se puede mandar (AC-1104, AC-1105, AC-1108)", () => {
  it("AC-1104: sin Gmail ni WhatsApp, ningún canal y el servidor rechaza", async () => {
    const a = await newAgency("Sin canales", { gmail: false, simulator: false });
    const contactId = await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "Pedro Paz", phones: [{ raw: "+57 301 555 0002" }], emails: ["pedro@ejemplo.com"] }));
    const opportunityId = await as(t.db, a.ana, (tx) => createOpportunity(tx, a.ana.id, a.id, { contactId, destination: "Lima" }));
    const q = await newDraft(a, opportunityId);
    const view = await options(a, q.versionId);
    expect(view.recommended).toBeNull();
    expect(view.channels.map((x) => [x.via, x.available, x.reasonCode])).toEqual([
      ["whatsapp", false, "whatsapp_not_connected"],
      ["correo", false, "gmail_not_connected"],
    ]);
    await expectCode(send(a, q.versionId, { via: "correo", subject: "Hola" }), "gmail_not_connected");
    await expectCode(send(a, q.versionId, { via: "chat" }), "invalid_input");
    expect((await version(q.versionId)).status).toBe("borrador");
  });

  it("AC-1105: si Gmail perdió la conexión, la versión queda enviada y el correo «No se entregó»; Reintentar lo manda con el PDF", async () => {
    const a = await newAgency("Envío falla");
    const contactId = await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "Sara Mejía", phones: [], emails: ["sara@ejemplo.com"] }));
    const opportunityId = await as(t.db, a.ana, (tx) => createOpportunity(tx, a.ana.id, a.id, { contactId, destination: "Madrid" }));
    const q = await newDraft(a, opportunityId, { destination: "Madrid" });
    a.box.revoked = true;
    const r = await send(a, q.versionId, { via: "correo", subject: "Cotización Madrid" });
    expect(r.failed).toBe("gmail_sin_conexion");
    expect((await version(q.versionId)).status).toBe("enviada");
    const [failed] = await msgs(r.conversationId);
    expect(failed).toMatchObject({ deliveryStatus: "fallido", deliveryError: "gmail_sin_conexion", quoteVersionId: q.versionId });
    expect(await as(t.db, a.ana, (tx) => getQuoteDelivery(tx, a.ana.id, a.id, q.versionId))).toMatchObject({ status: "fallido", error: "gmail_sin_conexion" });

    // El administrador vuelve a conectar y el asesor reintenta: sale con el PDF y su asunto.
    a.box.revoked = false;
    await as(t.db, a.admin, (tx) => connectGmail(tx, a.admin.id, a.id, cfg, { email: a.box.email, refreshToken: a.box.refreshToken, historyId: String(a.box.historyId) }));
    const retry = await as(t.db, a.ana, (tx) => retryWhatsAppMessage(tx, a.ana.id, a.id, failed.id));
    expect(retry.failed ?? null).toBeNull();
    const sent = a.box.sent.at(-1)!;
    expect(sent.text).toContain("Subject: =?UTF-8?B?");
    expect(attachedPdf(sent.text)).not.toBeNull();
    const last = (await msgs(r.conversationId)).at(-1)!;
    expect(last).toMatchObject({ deliveryStatus: "enviado", quoteVersionId: q.versionId });
  });

  it("AC-1108: con el permiso de WhatsApp retirado, WhatsApp se apaga y el servidor lo rechaza", async () => {
    const a = await newAgency("Envío permiso");
    const c = await waClient(a);
    await as(t.db, a.ana, (tx) => recordConsent(tx, a.ana.id, a.id, c.contactId, { channel: "whatsapp", purpose: "servicio", status: "retirado", source: "Pidió no más WhatsApp" }));
    const q = await newDraft(a, c.opportunityId);
    expect((await options(a, q.versionId)).channels.find((x) => x.via === "whatsapp")).toMatchObject({ available: false, reasonCode: "whatsapp_blocked" });
    await expectCode(send(a, q.versionId, { via: "whatsapp" }), "whatsapp_blocked");
    expect((await version(q.versionId)).status).toBe("borrador");
  });

  it("prueba independiente H-1 y H-2: tras un hilo nuevo que no salió, volver a mandar usa la misma conversación y Reintentar conserva el asunto escrito", async () => {
    const a = await newAgency("Envío reintento");
    const contactId = await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "Rosa Vélez", phones: [], emails: ["rosa@ejemplo.com"] }));
    const opportunityId = await as(t.db, a.ana, (tx) => createOpportunity(tx, a.ana.id, a.id, { contactId, destination: "Quito" }));
    const q = await newDraft(a, opportunityId, { destination: "Quito" });
    a.box.revoked = true;
    const first = await send(a, q.versionId, { via: "correo", subject: "Tu viaje a Quito, Rosa" });
    expect(first.failed).toBe("gmail_sin_conexion");
    // "Cambiar canal o mensaje": la ventana ofrece la misma conversación, no abre otra.
    expect((await options(a, q.versionId)).channels.find((x) => x.via === "correo")).toMatchObject({ available: true, conversationId: first.conversationId, newThread: true });
    const second = await send(a, q.versionId, { via: "correo", subject: "Tu viaje a Quito, Rosa" });
    expect(second.conversationId).toBe(first.conversationId);
    const convs = await t.db.select().from(conversations).where(and(eq(conversations.agencyId, a.id), eq(conversations.contactId, contactId)));
    expect(convs).toHaveLength(1);
    // Reintentar el mensaje que falló sale con el asunto que escribió el asesor.
    a.box.revoked = false;
    await as(t.db, a.admin, (tx) => connectGmail(tx, a.admin.id, a.id, cfg, { email: a.box.email, refreshToken: a.box.refreshToken, historyId: String(a.box.historyId) }));
    const [failedMsg] = await msgs(first.conversationId);
    const retry = await as(t.db, a.ana, (tx) => retryWhatsAppMessage(tx, a.ana.id, a.id, failedMsg.id));
    expect(retry.failed ?? null).toBeNull();
    expect(a.box.sent.at(-1)!.text).toContain("Subject: Tu viaje a Quito, Rosa\r\n");
  });

  it("prueba independiente H-3: desde una conversación del formulario web, el correo no se guarda en ella", async () => {
    const a = await newAgency("Envío formulario");
    const [ch] = await t.db.select().from(inboundChannels).where(and(eq(inboundChannels.agencyId, a.id), eq(inboundChannels.kind, "formulario")));
    const email = `form.${++seq}@ejemplo.com`;
    await withAnon(t.db, (tx) => submitWebForm(tx, ch.publicKey, { name: "Elena Ríos", phone: null, email, destination: "Cusco", dates: null, travelers: 2, message: "Hola" }, "10.9.0.1"));
    const [formConv] = await t.db.select().from(conversations).where(and(eq(conversations.agencyId, a.id), eq(conversations.writtenEmail, email)));
    expect(formConv.channel).toBe("formulario");
    const q = await newDraft(a, formConv.opportunityId!, { destination: "Cusco" });
    const view = await options(a, q.versionId, formConv.id);
    const mail = view.channels.find((x) => x.via === "correo")!;
    expect(mail).toMatchObject({ available: true, newThread: true, conversationId: null });
    const r = await send(a, q.versionId, { via: "correo", conversationId: formConv.id, subject: "Cusco" });
    expect(r.conversationId).not.toBe(formConv.id);
    const [c] = await t.db.select().from(conversations).where(eq(conversations.id, r.conversationId));
    expect(c.channel).toBe("correo");
  });

  it("AC-1108: a un WhatsApp cuyo dueño está por confirmar no sale la cotización", async () => {
    const a = await newAgency("Envío por confirmar");
    const c = await waClient(a);
    const q = await newDraft(a, c.opportunityId);
    await t.admin`update public.conversations set identity_status = 'por_confirmar' where id = ${c.conversationId}`;
    expect((await options(a, q.versionId)).channels.find((x) => x.via === "whatsapp")).toMatchObject({ available: false, reasonCode: "quote_identity_unconfirmed" });
    await expectCode(send(a, q.versionId, { via: "whatsapp" }), "quote_identity_unconfirmed");
    await t.admin`update public.conversations set identity_status = null where id = ${c.conversationId}`;
    await t.admin`update public.contact_phones set unverified = true where contact_id = ${c.contactId}`;
    expect((await options(a, q.versionId)).channels.find((x) => x.via === "whatsapp")).toMatchObject({ available: false, reasonCode: "phone_unverified" });
    expect((await version(q.versionId)).status).toBe("borrador");
  });

  it("AC-1104 y prueba independiente H-5: con WhatsApp apagado y una conversación vieja, el motivo es que no está conectado", async () => {
    const a = await newAgency("Envío apagado");
    const c = await waClient(a);
    await as(t.db, a.admin, (tx) => setWhatsAppMode(tx, a.admin.id, a.id, "apagado"));
    const q = await newDraft(a, c.opportunityId);
    expect((await options(a, q.versionId)).channels.find((x) => x.via === "whatsapp")).toMatchObject({ available: false, reasonCode: "whatsapp_not_connected" });
  });
});

describe("Bandeja y reenvío (AC-1106, AC-1107)", () => {
  it("AC-1106: la lista de la Bandeja muestra borradores (listos o con lo que falta) y la última enviada", async () => {
    const a = await newAgency("Envío lista");
    const c = await waClient(a);
    const sentQ = await newDraft(a, c.opportunityId);
    await send(a, sentQ.versionId, { via: "whatsapp" });
    const v2 = await as(t.db, a.ana, (tx) => createNextVersion(tx, a.ana.id, a.id, sentQ.versionId));
    const other = await as(t.db, a.ana, (tx) => createQuote(tx, a.ana.id, a.id, { opportunityId: c.opportunityId, now: new Date() }));
    const list = await as(t.db, a.ana, (tx) => contactQuotesForSend(tx, a.ana.id, a.id, c.contactId, new Date()));
    expect(list.find((x) => x.versionId === v2.versionId)).toMatchObject({ status: "borrador", missing: [] });
    expect(list.find((x) => x.versionId === sentQ.versionId)).toMatchObject({ status: "enviada", missing: [] });
    expect(list.find((x) => x.versionId === other.versionId)).toMatchObject({ status: "borrador", missing: ["servicios"] });

    // Enviar el borrador v2 desde la conversación: la v1 pasa a sustituida.
    const r = await send(a, v2.versionId, { via: "whatsapp", conversationId: c.conversationId });
    expect(r.froze).toBe(true);
    expect((await version(sentQ.versionId)).status).toBe("sustituida");
    // Un borrador incompleto no se envía.
    await expectCode(send(a, other.versionId, { via: "whatsapp" }), "quote_no_items");
  });

  it("AC-1107: reenviar una enviada manda el mismo PDF, sin versión nueva ni cambio de etapa", async () => {
    const a = await newAgency("Reenvío");
    const c = await mailClient(a);
    const q = await newDraft(a, c.opportunityId);
    await send(a, q.versionId, { via: "correo" });
    const sha = await pdfSha(q.versionId);
    const before = await t.db.select({ stage: opportunities.stageId }).from(opportunities).where(eq(opportunities.id, c.opportunityId));
    const view = await options(a, q.versionId);
    expect(view).toMatchObject({ freeze: false, status: "enviada", plan: null });
    const r = await send(a, q.versionId, { via: "correo", message: "Te la reenvío." });
    expect(r).toMatchObject({ froze: false, movedTo: null, failed: null });
    expect(createHash("sha256").update(attachedPdf(a.box.sent.at(-1)!.text)!.bytes).digest("hex")).toBe(sha);
    expect((await version(q.versionId)).status).toBe("enviada");
    expect(await t.db.select({ stage: opportunities.stageId }).from(opportunities).where(eq(opportunities.id, c.opportunityId))).toEqual(before);
    const count = await t.db.select({ n: sql<number>`count(*)::int` }).from(quoteVersions).where(eq(quoteVersions.quoteId, q.quoteId));
    expect(count[0].n).toBe(1);
    const [ev] = await t.db.select().from(auditEvents).where(and(eq(auditEvents.agencyId, a.id), eq(auditEvents.action, "quote.delivered"))).orderBy(desc(auditEvents.createdAt)).limit(1);
    expect(ev.changes).toMatchObject({ reenvio: true, via: "correo" });
  });

  it("una enviada vencida no se reenvía; una sustituida o rechazada no se manda", async () => {
    const a = await newAgency("Reenvío vencida");
    const c = await mailClient(a);
    const q = await newDraft(a, c.opportunityId);
    await send(a, q.versionId, { via: "correo" });
    // Se simula el paso del tiempo (la versión enviada no se puede cambiar desde la aplicación).
    await t.admin.begin(async (s) => {
      await s`set local session_replication_role = replica`;
      await s`update public.quote_versions set valid_until = current_date - 2 where id = ${q.versionId}`;
    });
    await expectCode(send(a, q.versionId, { via: "correo" }), "quote_expired_resend");
    expect((await as(t.db, a.ana, (tx) => contactQuotesForSend(tx, a.ana.id, a.id, c.contactId, new Date()))).some((x) => x.versionId === q.versionId)).toBe(false);
    await t.admin.begin(async (s) => {
      await s`set local session_replication_role = replica`;
      await s`update public.quote_versions set status = 'rechazada' where id = ${q.versionId}`;
    });
    await expectCode(options(a, q.versionId), "quote_not_sendable");
  });
});

describe("permisos, aislamiento y reglas de la base (AC-1109)", () => {
  it("AC-1109: Lectura no envía; otra agencia ve «no encontrado»", async () => {
    const a = await newAgency("Permisos A");
    const b = await newAgency("Permisos B");
    const c = await waClient(a);
    const q = await newDraft(a, c.opportunityId);
    await expectCode(options(a, q.versionId, undefined, a.lectura), "permission_denied");
    await expectCode(send(a, q.versionId, { via: "whatsapp" }, a.lectura), "permission_denied");
    await expectCode(as(t.db, a.lectura, (tx) => contactQuotesForSend(tx, a.lectura.id, a.id, c.contactId, new Date())), "permission_denied");
    await expectCode(as(t.db, b.ana, (tx) => quoteSendOptions(tx, b.ana.id, b.id, q.versionId, { now: new Date() })), "not_found");
    await expectCode(as(t.db, b.ana, (tx) => sendQuoteToClient(tx, b.ana.id, b.id, q.versionId, { via: "whatsapp", message: "x" }, new Date())), "not_found");
    expect(await as(t.db, b.ana, (tx) => getQuoteDelivery(tx, b.ana.id, b.id, q.versionId))).toBeNull();
    expect((await version(q.versionId)).status).toBe("borrador");
  });

  it("la base no deja unir un mensaje a un borrador, a otro cliente ni a un mensaje entrante", async () => {
    const a = await newAgency("Reglas base");
    const c = await waClient(a);
    const other = await waClient(a);
    const q = await newDraft(a, c.opportunityId);
    // Borrador: todavía no tiene PDF.
    await expectDb(as(t.db, a.ana, (tx) => tx.insert(messages).values({ agencyId: a.id, conversationId: c.conversationId, direction: "saliente", via: "whatsapp", body: "x", authorId: a.ana.id, quoteVersionId: q.versionId })), "quote_not_sendable");
    await send(a, q.versionId, { via: "whatsapp" });
    // Conversación de otro cliente.
    await expectDb(as(t.db, a.ana, (tx) => tx.insert(messages).values({ agencyId: a.id, conversationId: other.conversationId, direction: "saliente", via: "whatsapp", body: "x", authorId: a.ana.id, quoteVersionId: q.versionId })), "quote_not_sendable");
    // Por chat no.
    await expectDb(as(t.db, a.ana, (tx) => tx.insert(messages).values({ agencyId: a.id, conversationId: c.conversationId, direction: "saliente", via: "chat", body: "x", authorId: a.ana.id, quoteVersionId: q.versionId })), "invalid_input");
    // Abrir un hilo de correo: solo asesor o administrador y con un correo confirmado del cliente.
    await expectDb(as(t.db, a.lectura, (tx) => tx.execute(sql`select app.quote_email_conversation(${c.opportunityId}::uuid, 'x@ejemplo.com', 'Hola')`)), "not_found");
    await expectDb(as(t.db, a.ana, (tx) => tx.execute(sql`select app.quote_email_conversation(${c.opportunityId}::uuid, 'no-es-suyo@ejemplo.com', 'Hola')`)), "email_unverified");
  });
});
