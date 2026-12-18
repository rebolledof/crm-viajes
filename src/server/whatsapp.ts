// SPEC-007 parte 1 · WhatsApp en la bandeja: modo de la agencia, plantillas, simulador, envío de
// respuestas y archivos. Todo corre dentro de withUser (RLS de la agencia); la entrada de mensajes
// pasa por las funciones app.whatsapp_* de la base, con el mismo formato que los avisos de Meta.
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { contactPhones, contacts, conversations, messageAttachments, messages, whatsappAccounts, whatsappTemplates } from "@/db/schema";
import {
  SAMPLE_TEMPLATES,
  SIM_MAX_FILE,
  inboundValue,
  mediaTypeFor,
  renderTemplate,
  simFileAllowed,
  statusValue,
  templateNameFrom,
  templateParamCount,
  templateParamProblem,
  waDigits,
  webhookBody,
  whatsappWindow,
  type TemplateCategory,
  type WaValue,
} from "@/domain/wa-cloud";
import { recordAudit, requirePermission } from "./agencies";
import { AppError, fieldError, pgError, requireIds, rethrowBusiness } from "./errors";

export type WhatsAppMode = "apagado" | "simulador" | "meta";
export type WhatsAppAccount = { mode: WhatsAppMode; simPhoneId: string | null; displayPhone: string | null; displayName: string | null };

/** Modo de WhatsApp de la agencia. Sin fila, está apagado. */
export async function whatsappAccount(tx: Tx, agencyId: string): Promise<WhatsAppAccount> {
  const [row] = await tx.select().from(whatsappAccounts).where(eq(whatsappAccounts.agencyId, agencyId));
  return row
    ? { mode: row.mode, simPhoneId: row.simPhoneId, displayPhone: row.displayPhone, displayName: row.displayName }
    : { mode: "apagado", simPhoneId: null, displayPhone: null, displayName: null };
}

/**
 * Apagar o encender el simulador (Configuración › Canales, solo el administrador). Conectar con
 * Meta llega en la parte 3. Al encenderlo por primera vez se crean 3 plantillas de ejemplo.
 */
export async function setWhatsAppMode(tx: Tx, userId: string, agencyId: string, mode: WhatsAppMode): Promise<void> {
  await requirePermission(tx, userId, agencyId, "inbox.manage");
  if (mode !== "apagado" && mode !== "simulador") throw new AppError("invalid_input");
  const before = await whatsappAccount(tx, agencyId);
  if (before.mode === mode) return;
  try {
    await tx.execute(sql`select app.whatsapp_set_mode(${agencyId}::uuid, ${mode})`);
    if (mode === "simulador") {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(whatsappTemplates).where(eq(whatsappTemplates.agencyId, agencyId));
      if (n === 0) {
        await tx.insert(whatsappTemplates).values(
          SAMPLE_TEMPLATES.map((t) => ({ agencyId, name: t.name, category: t.category, body: t.body, paramCount: templateParamCount(t.body) ?? 0, createdBy: userId })),
        );
      }
    }
  } catch (err) {
    rethrowBusiness(err);
  }
  await recordAudit(tx, { agencyId, actorId: userId, action: "whatsapp.mode", objectType: "agency", objectId: agencyId, changes: { from: before.mode, to: mode } });
}

// ---------------------------------------------------------------------------------------------
// Plantillas (alcance 16).

export async function listTemplates(tx: Tx, userId: string, agencyId: string) {
  await requirePermission(tx, userId, agencyId, "crm.read");
  return tx.select().from(whatsappTemplates).where(eq(whatsappTemplates.agencyId, agencyId)).orderBy(asc(whatsappTemplates.name));
}

export type TemplateInput = { title: string; category: string; body: string };

function prepareTemplate(input: TemplateInput) {
  const name = templateNameFrom(input.title);
  if (!name) throw fieldError("invalid_input", "templateTitle");
  if (input.category !== "servicio" && input.category !== "promocion") throw fieldError("invalid_input", "category");
  const body = input.body.trim();
  if (!body || body.length > 1024) throw fieldError("invalid_input", "templateBody");
  const paramCount = templateParamCount(body);
  if (paramCount === null) throw new AppError("template_body", undefined, "templateBody");
  return { name, category: input.category as TemplateCategory, body, paramCount };
}

export async function createTemplate(tx: Tx, userId: string, agencyId: string, input: TemplateInput): Promise<string> {
  await requirePermission(tx, userId, agencyId, "inbox.manage");
  const v = prepareTemplate(input);
  try {
    const [row] = await tx.insert(whatsappTemplates).values({ agencyId, ...v, createdBy: userId }).returning({ id: whatsappTemplates.id });
    await recordAudit(tx, { agencyId, actorId: userId, action: "whatsapp_template.created", objectType: "whatsapp_template", objectId: row.id, changes: { name: v.name } });
    return row.id;
  } catch (err) {
    if (pgError(err)?.code === "23505") throw new AppError("template_name_taken");
    rethrowBusiness(err);
  }
}

async function ownTemplate(tx: Tx, agencyId: string, id: string) {
  requireIds(id);
  const [t] = await tx.select().from(whatsappTemplates).where(and(eq(whatsappTemplates.id, id), eq(whatsappTemplates.agencyId, agencyId)));
  if (!t) throw new AppError("not_found");
  return t;
}

export async function updateTemplate(tx: Tx, userId: string, agencyId: string, id: string, input: Omit<TemplateInput, "title">): Promise<void> {
  await requirePermission(tx, userId, agencyId, "inbox.manage");
  const t = await ownTemplate(tx, agencyId, id);
  const v = prepareTemplate({ ...input, title: t.name });
  try {
    await tx.update(whatsappTemplates).set({ body: v.body, category: v.category, paramCount: v.paramCount }).where(eq(whatsappTemplates.id, id));
  } catch (err) {
    rethrowBusiness(err);
  }
  await recordAudit(tx, { agencyId, actorId: userId, action: "whatsapp_template.updated", objectType: "whatsapp_template", objectId: id, changes: { name: t.name } });
}

export async function deleteTemplate(tx: Tx, userId: string, agencyId: string, id: string): Promise<void> {
  await requirePermission(tx, userId, agencyId, "inbox.manage");
  const t = await ownTemplate(tx, agencyId, id);
  await tx.delete(whatsappTemplates).where(eq(whatsappTemplates.id, id));
  await recordAudit(tx, { agencyId, actorId: userId, action: "whatsapp_template.deleted", objectType: "whatsapp_template", objectId: id, changes: { name: t.name } });
}

/** Solo en el simulador: aprobar o rechazar a mano, para ensayar los dos casos. */
export async function reviewTemplate(tx: Tx, userId: string, agencyId: string, id: string, decision: "aprobada" | "rechazada", reason: string): Promise<void> {
  await requirePermission(tx, userId, agencyId, "inbox.manage");
  if ((await whatsappAccount(tx, agencyId)).mode !== "simulador") throw new AppError("simulator_off");
  const t = await ownTemplate(tx, agencyId, id);
  const why = reason.trim();
  if (decision === "rechazada" && (!why || why.length > 300)) throw fieldError("invalid_input", "rejectedReason");
  try {
    await tx.update(whatsappTemplates).set({ status: decision, rejectedReason: decision === "rechazada" ? why : null }).where(eq(whatsappTemplates.id, id));
  } catch (err) {
    rethrowBusiness(err);
  }
  await recordAudit(tx, { agencyId, actorId: userId, action: "whatsapp_template.reviewed", objectType: "whatsapp_template", objectId: id, changes: { name: t.name, status: decision } });
}

// ---------------------------------------------------------------------------------------------
// Responder por WhatsApp desde la bandeja (RF-707, RF-708).

export type WaSendInput = { body: string } | { templateId: string; params: string[] };

/**
 * Inserta la respuesta en la conversación de WhatsApp y la entrega. La base rechaza el texto libre
 * pasadas 24 horas y una plantilla no aprobada. En el simulador, la entrega y sus estados
 * (enviado y entregado) pasan por el mismo procesador de avisos que usará Meta.
 */
export async function sendWhatsApp(
  tx: Tx,
  userId: string,
  agencyId: string,
  conv: { id: string; writtenPhone: string | null; waUserId: string | null },
  input: WaSendInput,
  /** SPEC-011: el mensaje lleva el PDF de esta versión de la cotización. */
  opts: { quoteVersionId?: string | null } = {},
): Promise<{ messageId: string; body: string; failed: string | null }> {
  const account = await whatsappAccount(tx, agencyId);
  let body: string;
  let templateId: string | null = null;
  let params: string[] | null = null;
  if ("templateId" in input) {
    requireIds(input.templateId);
    const t = await ownTemplate(tx, agencyId, input.templateId).catch(() => {
      throw new AppError("template_not_approved");
    });
    if (t.status !== "aprobada") throw new AppError("template_not_approved");
    params = input.params.slice(0, t.paramCount).map((p) => p.trim());
    if (params.length !== t.paramCount) throw new AppError("template_params");
    params.forEach((p, i) => {
      if (templateParamProblem(p)) throw new AppError("template_params", undefined, `param.${i + 1}`);
    });
    body = renderTemplate(t.body, params);
    templateId = t.id;
  } else {
    body = input.body.trim();
  }
  let messageId: string;
  try {
    const [row] = await tx
      .insert(messages)
      .values({ agencyId, conversationId: conv.id, direction: "saliente", via: "whatsapp", body, authorId: userId, templateId, templateParams: params, quoteVersionId: opts.quoteVersionId ?? null })
      .returning({ id: messages.id });
    messageId = row.id;
  } catch (err) {
    rethrowBusiness(err);
  }
  const to = conv.writtenPhone?.replace(/^\+/, "") ?? conv.waUserId ?? "";
  if (account.mode === "simulador" && account.simPhoneId) {
    const wamid = `wamid.SIM${randomBytes(18).toString("hex")}`;
    await tx.execute(sql`select app.whatsapp_outbound_accepted(${messageId}::uuid, ${wamid})`);
    const now = new Date();
    await ingestSimulated(tx, agencyId, statusValue(account.simPhoneId, [
      { id: wamid, status: "sent", to, at: now },
      { id: wamid, status: "delivered", to, at: now },
    ]));
  } else {
    // Conectar con Meta llega en la parte 3: mientras tanto queda "No se entregó", sin perderse.
    await tx.execute(sql`select app.whatsapp_outbound_failed(${messageId}::uuid, 'sin_conexion')`);
    return { messageId, body, failed: "sin_conexion" };
  }
  return { messageId, body, failed: null };
}

// ---------------------------------------------------------------------------------------------
// Simulador (alcance 8 a 11).

async function ingestSimulated(tx: Tx, agencyId: string, value: WaValue): Promise<void> {
  try {
    await tx.execute(sql`select app.whatsapp_simulate(${agencyId}::uuid, ${JSON.stringify(webhookBody(value))}::jsonb)`);
  } catch (err) {
    rethrowBusiness(err);
  }
}

async function requireSimulator(tx: Tx, userId: string, agencyId: string) {
  await requirePermission(tx, userId, agencyId, "crm.write");
  const account = await whatsappAccount(tx, agencyId);
  if (account.mode !== "simulador" || !account.simPhoneId) throw new AppError("simulator_off");
  return account.simPhoneId;
}

export type SimClient = { contactId: string; name: string; phone: string; conversationId: string | null; lastAt: Date | null };

/** Clientes de prueba del simulador: los contactos simulados con teléfono. */
export async function simulatorClients(tx: Tx, userId: string, agencyId: string): Promise<SimClient[]> {
  await requireSimulator(tx, userId, agencyId);
  const rows = await tx
    .select({
      contactId: contacts.id,
      name: contacts.fullName,
      phone: contactPhones.e164,
      conversationId: sql<string | null>`(select c.id from public.conversations c where c.contact_id = ${contacts.id} and c.channel = 'whatsapp' order by c.created_at desc limit 1)`,
      lastAt: sql<string | null>`(select max(m.created_at) from public.messages m join public.conversations c on c.id = m.conversation_id where c.contact_id = ${contacts.id} and c.channel = 'whatsapp')`,
    })
    .from(contacts)
    .innerJoin(contactPhones, eq(contactPhones.contactId, contacts.id))
    .where(and(eq(contacts.agencyId, agencyId), eq(contacts.simulated, true)))
    .orderBy(desc(contacts.updatedAt))
    .limit(50);
  const seen = new Set<string>();
  return rows
    .filter((r) => (seen.has(r.contactId) ? false : (seen.add(r.contactId), true)))
    .map((r) => ({ ...r, lastAt: r.lastAt ? new Date(r.lastAt) : null }))
    .sort((a, b) => (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0));
}

export type SimSendInput = { name: string; phone: string; text: string; file?: { name: string; type: string; bytes: Buffer } | null };

/** Escribe como el cliente de prueba: el mensaje entra a la bandeja como de WhatsApp (AC-710). */
export async function simulatorSend(tx: Tx, userId: string, agencyId: string, input: SimSendInput): Promise<{ contactId: string; conversationId: string }> {
  const simPhoneId = await requireSimulator(tx, userId, agencyId);
  const name = input.name.trim();
  if (!name || name.length > 160) throw fieldError("invalid_input", "simName");
  const from = waDigits(input.phone);
  if (!from) throw fieldError("invalid_input", "simPhone");
  const text = input.text.trim();
  if (text.length > 4000 || (!text && !input.file)) throw fieldError("invalid_input", "simText");
  let media: Parameters<typeof inboundValue>[1]["media"];
  if (input.file) {
    const mime = input.file.type.split(";")[0].trim().toLowerCase();
    if (!simFileAllowed(mime)) throw new AppError("file_type");
    if (input.file.bytes.length === 0 || input.file.bytes.length > SIM_MAX_FILE) throw new AppError("file_too_big");
    const type = mediaTypeFor(mime);
    const kind = { image: "imagen", audio: "audio", video: "video", document: "documento", sticker: "sticker" }[type];
    let mediaId: string;
    try {
      const rows = await tx.execute<{ id: string }>(
        sql`select app.whatsapp_sim_upload(${agencyId}::uuid, ${kind}, ${mime}, ${input.file.name.slice(0, 200)}, ${input.file.bytes}::bytea) as id`,
      );
      mediaId = rows[0].id;
    } catch (err) {
      rethrowBusiness(err);
    }
    media = { type, id: mediaId, mime, fileName: input.file.name.slice(0, 200), caption: text || undefined };
  }
  const id = `wamid.SIMIN${randomBytes(18).toString("hex")}`;
  await ingestSimulated(tx, agencyId, inboundValue(simPhoneId, { id, from, name, at: new Date(), text: media ? undefined : text, media }));
  const [row] = await tx
    .select({ conversationId: messages.conversationId, contactId: conversations.contactId })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(eq(messages.agencyId, agencyId), eq(messages.externalId, id)));
  if (!row) throw new AppError("not_found");
  return row;
}

/**
 * Lo que ve el celular del simulador. Las respuestas del asesor que el celular ya mostró se marcan
 * leídas, con un aviso de estado como los de Meta.
 */
export async function simulatorThread(tx: Tx, userId: string, agencyId: string, contactId: string, markRead: boolean) {
  const simPhoneId = await requireSimulator(tx, userId, agencyId);
  requireIds(contactId);
  const [c] = await tx
    .select({ id: contacts.id, name: contacts.fullName })
    .from(contacts)
    .where(and(eq(contacts.id, contactId), eq(contacts.agencyId, agencyId), eq(contacts.simulated, true)));
  if (!c) throw new AppError("not_found");
  const [phone] = await tx.select({ e164: contactPhones.e164 }).from(contactPhones).where(eq(contactPhones.contactId, contactId)).orderBy(asc(contactPhones.createdAt)).limit(1);
  const rows = await tx
    .select({
      id: messages.id,
      direction: messages.direction,
      body: messages.body,
      kind: messages.kind,
      createdAt: messages.createdAt,
      deliveryStatus: messages.deliveryStatus,
      externalId: messages.externalId,
      reaction: messages.reaction,
      attachmentId: sql<string | null>`(select a.id from public.message_attachments a where a.message_id = ${messages.id} limit 1)`,
      attachmentKind: sql<string | null>`(select a.kind from public.message_attachments a where a.message_id = ${messages.id} limit 1)`,
      attachmentName: sql<string | null>`(select a.file_name from public.message_attachments a where a.message_id = ${messages.id} limit 1)`,
      conversationId: messages.conversationId,
      quoteVersionId: messages.quoteVersionId,
      quoteNumber: sql<number | null>`(select q.number from public.quote_versions v join public.quotes q on q.id = v.quote_id where v.id = ${messages.quoteVersionId})`,
      quoteVersion: sql<number | null>`(select v.version from public.quote_versions v where v.id = ${messages.quoteVersionId})`,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(eq(conversations.contactId, contactId), eq(conversations.agencyId, agencyId), sql`${conversations.channel} = 'whatsapp'`, eq(messages.via, "whatsapp")))
    .orderBy(asc(messages.createdAt), asc(messages.id))
    .limit(300);
  const unread = rows.filter((m) => m.direction === "saliente" && m.externalId && (m.deliveryStatus === "enviado" || m.deliveryStatus === "entregado"));
  if (markRead && unread.length) {
    const to = phone?.e164.replace(/^\+/, "") ?? "";
    await ingestSimulated(tx, agencyId, statusValue(simPhoneId, unread.map((m) => ({ id: m.externalId!, status: "read" as const, to, at: new Date() }))));
    for (const m of unread) m.deliveryStatus = "leido";
  }
  return {
    contact: { id: c.id, name: c.name, phone: phone?.e164 ?? null },
    conversationId: rows.at(-1)?.conversationId ?? null,
    messages: rows.map((m) => ({
      id: m.id,
      direction: m.direction,
      body: m.body,
      kind: m.kind,
      createdAt: m.createdAt.toISOString(),
      deliveryStatus: m.deliveryStatus,
      reaction: m.reaction,
      attachment: m.attachmentId ? { id: m.attachmentId, kind: m.attachmentKind ?? "documento", name: m.attachmentName } : null,
      // SPEC-011: el PDF de la cotización que mandó la agencia (el cliente lo ve como documento).
      quote: m.quoteVersionId ? { versionId: m.quoteVersionId, filename: `Cotizacion-${String(m.quoteNumber ?? 0).padStart(4, "0")}-v${m.quoteVersion ?? 1}.pdf` } : null,
    })),
  };
}

/** "Simular que pasaron 24 horas" (AC-718): solo el administrador y solo en conversaciones simuladas. */
export async function simulateWindowEnd(tx: Tx, userId: string, agencyId: string, conversationId: string): Promise<void> {
  await requirePermission(tx, userId, agencyId, "inbox.manage");
  requireIds(conversationId);
  try {
    await tx.execute(sql`select app.whatsapp_sim_shift(${conversationId}::uuid)`);
  } catch (err) {
    rethrowBusiness(err);
  }
}

/** "Borrar datos del simulador" (AC-723). */
export async function purgeSimulated(tx: Tx, userId: string, agencyId: string): Promise<{ deleted: number; kept: number }> {
  await requirePermission(tx, userId, agencyId, "inbox.manage");
  try {
    const rows = await tx.execute<{ deleted_contacts: number; kept_contacts: number }>(sql`select * from app.whatsapp_sim_purge(${agencyId}::uuid)`);
    const r = { deleted: Number(rows[0]?.deleted_contacts ?? 0), kept: Number(rows[0]?.kept_contacts ?? 0) };
    await recordAudit(tx, { agencyId, actorId: userId, action: "whatsapp.simulator_purged", objectType: "agency", objectId: agencyId, changes: r });
    return r;
  } catch (err) {
    rethrowBusiness(err);
  }
}

// ---------------------------------------------------------------------------------------------
// Archivos (RF-705).

export type AttachmentInfo = { id: string; messageId: string | null; kind: string; mimeType: string; fileName: string | null; sizeBytes: number | null; available: boolean; createdAt: Date };

const attachmentInfo = {
  id: messageAttachments.id,
  messageId: messageAttachments.messageId,
  kind: messageAttachments.kind,
  mimeType: messageAttachments.mimeType,
  fileName: messageAttachments.fileName,
  sizeBytes: messageAttachments.sizeBytes,
  available: sql<boolean>`${messageAttachments.data} is not null`,
  createdAt: messageAttachments.createdAt,
};

/** Archivos de unos mensajes (para pintarlos en la conversación). */
export async function attachmentsFor(tx: Tx, agencyId: string, messageIds: string[]): Promise<AttachmentInfo[]> {
  if (!messageIds.length) return [];
  return tx.select(attachmentInfo).from(messageAttachments).where(and(eq(messageAttachments.agencyId, agencyId), inArray(messageAttachments.messageId, messageIds)));
}

/** "Documentos" de la ficha del cliente. */
export async function contactDocuments(tx: Tx, userId: string, agencyId: string, contactId: string) {
  await requirePermission(tx, userId, agencyId, "crm.read");
  requireIds(contactId);
  return tx
    .select({ ...attachmentInfo, conversationId: messages.conversationId })
    .from(messageAttachments)
    .innerJoin(messages, eq(messages.id, messageAttachments.messageId))
    .where(and(eq(messageAttachments.agencyId, agencyId), eq(messageAttachments.contactId, contactId), isNotNull(messageAttachments.messageId)))
    .orderBy(desc(messageAttachments.createdAt))
    .limit(100);
}

/** Un archivo para descargarlo o verlo. RLS ya deja solo los de la agencia de la persona. */
export async function attachmentFile(tx: Tx, userId: string, agencyId: string, id: string) {
  await requirePermission(tx, userId, agencyId, "crm.read");
  requireIds(id);
  const [row] = await tx
    .select({ data: messageAttachments.data, mimeType: messageAttachments.mimeType, fileName: messageAttachments.fileName, kind: messageAttachments.kind })
    .from(messageAttachments)
    .where(and(eq(messageAttachments.id, id), eq(messageAttachments.agencyId, agencyId), isNotNull(messageAttachments.messageId)));
  if (!row || !row.data) throw new AppError("not_found");
  return row as typeof row & { data: Buffer };
}

/** Última conversación de WhatsApp del cliente, para el botón "WhatsApp" de la ficha (AC-724). */
export async function latestWhatsAppConversation(tx: Tx, agencyId: string, contactId: string): Promise<string | null> {
  requireIds(contactId);
  const [row] = await tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.agencyId, agencyId), eq(conversations.contactId, contactId), sql`${conversations.channel} = 'whatsapp'`))
    .orderBy(desc(conversations.createdAt))
    .limit(1);
  return row?.id ?? null;
}

/** Estado de la ventana de 24 horas de una conversación de WhatsApp, para la pantalla. */
export function conversationWindow(c: { channel: string; lastInboundAt: Date | null }, now: Date) {
  return c.channel === "whatsapp" ? whatsappWindow(c.lastInboundAt, now) : null;
}
