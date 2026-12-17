// SPEC-002 · Contactos, duplicados, consentimiento, historial y botón de WhatsApp.
// Todo se ejecuta dentro de withUser: RLS limita a la agencia y aquí se validan permisos y reglas.
import { and, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { activities, agencies, contactConsents, contactEmails, contactPhones, contacts, opportunities, pipelineStages, tasks } from "@/db/schema";
import { fillMessage, mailtoLink } from "@/domain/followups";
import { normalizeEmail } from "@/domain/invitations";
import { normalizePhone } from "@/domain/phone";
import { DEFAULT_WHATSAPP_TEMPLATE, fillWhatsappTemplate, whatsappAllowed, whatsappLink } from "@/domain/whatsapp";
import { recordAudit, requirePermission } from "./agencies";
import { AppError, fieldError, pgError, requireIds, rethrowBusiness } from "./errors";

export type Channel = "whatsapp" | "correo" | "telefono";
export type Purpose = "servicio" | "promociones";

export type ContactInput = {
  fullName: string;
  phones: { raw: string; label?: string | null }[];
  emails: string[];
  language?: string | null;
  city?: string | null;
  tags?: string[];
  ownerId?: string | null;
  source?: string | null;
  notes?: string | null;
};

const blank = (v: string | null | undefined) => (v?.trim() ? v.trim() : null);
// Dentro de un select, Drizzle escribe las columnas sin tabla; en subconsultas hay que calificarlas.
const CONTACT_ID = sql.raw('"contacts"."id"');

/** Valida y normaliza; el primer teléfono y el primer correo quedan como preferidos. */
export function prepareContact(input: ContactInput) {
  const fullName = input.fullName.trim();
  if (!fullName || fullName.length > 160) throw fieldError("invalid_input", "fullName");
  const phones: { e164: string; label: string | null }[] = [];
  for (const [i, p] of input.phones.entries()) {
    if (!p.raw.trim()) continue;
    const e164 = normalizePhone(p.raw);
    if (!e164) throw fieldError("invalid_phone", `phone.${i}`);
    if (!phones.some((x) => x.e164 === e164)) phones.push({ e164, label: blank(p.label) });
  }
  const emails: string[] = [];
  for (const [i, raw] of input.emails.entries()) {
    if (!raw.trim()) continue;
    const email = normalizeEmail(raw);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw fieldError("invalid_input", `email.${i}`);
    if (!emails.includes(email)) emails.push(email);
  }
  const language = blank(input.language)?.toLowerCase() ?? null;
  if (language && !/^[a-z]{2}$/.test(language)) throw fieldError("invalid_input", "language");
  const tags = [...new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20);
  return {
    fullName,
    phones,
    emails,
    language,
    city: blank(input.city),
    tags,
    ownerId: input.ownerId ?? null,
    source: blank(input.source),
    notes: blank(input.notes),
  };
}

/** Contacto de la agencia que ya usa alguno de esos teléfonos o correos (RF-204). */
export async function findDuplicate(tx: Tx, agencyId: string, phones: string[], emails: string[], exceptId?: string): Promise<string | null> {
  if (phones.length) {
    const [p] = await tx
      .select({ id: contactPhones.contactId })
      .from(contactPhones)
      .where(and(eq(contactPhones.agencyId, agencyId), inArray(contactPhones.e164, phones), exceptId ? ne(contactPhones.contactId, exceptId) : undefined))
      .limit(1);
    if (p) return p.id;
  }
  if (emails.length) {
    const [e] = await tx
      .select({ id: contactEmails.contactId })
      .from(contactEmails)
      .where(and(eq(contactEmails.agencyId, agencyId), inArray(contactEmails.email, emails), exceptId ? ne(contactEmails.contactId, exceptId) : undefined))
      .limit(1);
    if (e) return e.id;
  }
  return null;
}

async function writeIdentifiers(tx: Tx, agencyId: string, contactId: string, data: ReturnType<typeof prepareContact>) {
  // Lo que estaba sin verificar sigue así al guardar la ficha: se confirma con su botón (D-14).
  const [oldPhones, oldEmails] = await Promise.all([
    tx.select({ v: contactPhones.e164 }).from(contactPhones).where(and(eq(contactPhones.contactId, contactId), eq(contactPhones.agencyId, agencyId), eq(contactPhones.unverified, true))),
    tx.select({ v: contactEmails.email }).from(contactEmails).where(and(eq(contactEmails.contactId, contactId), eq(contactEmails.agencyId, agencyId), eq(contactEmails.unverified, true))),
  ]);
  const unverifiedPhones = new Set(oldPhones.map((r) => r.v));
  const unverifiedEmails = new Set(oldEmails.map((r) => r.v));
  // El preferido es el primero verificado: uno sin verificar no lo es hasta confirmarlo.
  const firstVerifiedPhone = data.phones.find((p) => !unverifiedPhones.has(p.e164))?.e164;
  const firstVerifiedEmail = data.emails.find((e) => !unverifiedEmails.has(e));
  await tx.delete(contactPhones).where(and(eq(contactPhones.contactId, contactId), eq(contactPhones.agencyId, agencyId)));
  await tx.delete(contactEmails).where(and(eq(contactEmails.contactId, contactId), eq(contactEmails.agencyId, agencyId)));
  try {
    if (data.phones.length) {
      await tx.insert(contactPhones).values(data.phones.map((p) => ({ agencyId, contactId, e164: p.e164, label: p.label, isPreferred: p.e164 === firstVerifiedPhone, unverified: unverifiedPhones.has(p.e164) })));
    }
    if (data.emails.length) {
      await tx.insert(contactEmails).values(data.emails.map((email) => ({ agencyId, contactId, email, isPreferred: email === firstVerifiedEmail, unverified: unverifiedEmails.has(email) })));
    }
  } catch (err) {
    // Otro asesor guardó el mismo dato al mismo tiempo: la restricción única decide.
    if (pgError(err)?.code === "23505") throw new AppError("duplicate_contact");
    throw err;
  }
}

export async function createContact(tx: Tx, userId: string, agencyId: string, input: ContactInput): Promise<string> {
  await requirePermission(tx, userId, agencyId, "crm.write");
  requireIds(input.ownerId);
  const data = prepareContact(input);
  const dup = await findDuplicate(tx, agencyId, data.phones.map((p) => p.e164), data.emails);
  if (dup) throw new AppError("duplicate_contact", dup);
  try {
    const [row] = await tx
      .insert(contacts)
      .values({ agencyId, fullName: data.fullName, language: data.language, city: data.city, tags: data.tags, ownerId: data.ownerId ?? userId, source: data.source, notes: data.notes, createdBy: userId })
      .returning({ id: contacts.id });
    await writeIdentifiers(tx, agencyId, row.id, data);
    await logActivity(tx, { agencyId, contactId: row.id, actorId: userId, kind: "contacto.creado", data: { nombre: data.fullName } });
    await recordAudit(tx, { agencyId, actorId: userId, action: "contact.created", objectType: "contact", objectId: row.id, changes: { fullName: data.fullName } });
    return row.id;
  } catch (err) {
    if (err instanceof AppError) throw err;
    rethrowBusiness(err);
  }
}

export async function updateContact(tx: Tx, userId: string, agencyId: string, contactId: string, input: ContactInput): Promise<void> {
  await requirePermission(tx, userId, agencyId, "crm.write");
  requireIds(contactId, input.ownerId);
  const data = prepareContact(input);
  const dup = await findDuplicate(tx, agencyId, data.phones.map((p) => p.e164), data.emails, contactId);
  if (dup) throw new AppError("duplicate_contact", dup);
  const [before] = await tx.select({ ownerId: contacts.ownerId }).from(contacts).where(and(eq(contacts.id, contactId), eq(contacts.agencyId, agencyId)));
  if (!before) throw new AppError("not_found");
  try {
    await tx
      .update(contacts)
      .set({ fullName: data.fullName, language: data.language, city: data.city, tags: data.tags, ownerId: data.ownerId, source: data.source, notes: data.notes })
      .where(and(eq(contacts.id, contactId), eq(contacts.agencyId, agencyId)));
  } catch (err) {
    rethrowBusiness(err);
  }
  await writeIdentifiers(tx, agencyId, contactId, data);
  if (before.ownerId !== data.ownerId) {
    await logActivity(tx, { agencyId, contactId, actorId: userId, kind: "contacto.responsable", data: { de: before.ownerId, a: data.ownerId } });
  }
  await recordAudit(tx, { agencyId, actorId: userId, action: "contact.updated", objectType: "contact", objectId: contactId, changes: { fullName: data.fullName, ownerId: data.ownerId } });
}

export async function listContacts(tx: Tx, userId: string, agencyId: string, q = "", limit = 100) {
  await requirePermission(tx, userId, agencyId, "crm.read");
  const term = q.trim();
  const phone = term ? normalizePhone(term) : null;
  // Parte del número ("4567"): se busca por los dígitos dentro del teléfono guardado.
  const digits = /^[\d\s()+.-]+$/.test(term) ? term.replace(/\D/g, "") : "";
  const search = term
    ? or(
        ilike(contacts.fullName, `%${term.replace(/[%_\\]/g, "\\$&")}%`),
        sql`exists (select 1 from ${contactEmails} e where e.contact_id = ${contacts.id} and e.email like ${`%${term.toLowerCase().replace(/[%_\\]/g, "\\$&")}%`})`,
        phone ? sql`exists (select 1 from ${contactPhones} p where p.contact_id = ${contacts.id} and p.e164 = ${phone})` : undefined,
        digits.length >= 4 ? sql`exists (select 1 from ${contactPhones} p where p.contact_id = ${contacts.id} and p.e164 like ${`%${digits}%`})` : undefined,
      )
    : undefined;
  return tx
    .select({
      id: contacts.id,
      fullName: contacts.fullName,
      ownerId: contacts.ownerId,
      tags: contacts.tags,
      createdAt: contacts.createdAt,
      phone: sql<string | null>`(select p.e164 from ${contactPhones} p where p.contact_id = ${CONTACT_ID} and p.is_preferred and not p.unverified limit 1)`,
      email: sql<string | null>`(select e.email from ${contactEmails} e where e.contact_id = ${CONTACT_ID} and e.is_preferred and not e.unverified limit 1)`,
      openOpportunities: sql<number>`(select count(*)::int from ${opportunities} o join ${pipelineStages} s on s.id = o.stage_id where o.contact_id = ${CONTACT_ID} and s.kind = 'abierta')`,
      // Siguiente paso: la tarea abierta que vence primero (SPEC-002c, columna "Siguiente paso").
      nextTask: sql<{ title: string; kind: string; due_at: string } | null>`(select json_build_object('title', t.title, 'kind', t.kind, 'due_at', t.due_at) from ${tasks} t where t.contact_id = ${CONTACT_ID} and t.status = 'abierta' order by t.due_at limit 1)`,
      stageName: sql<string | null>`(select s.name from ${opportunities} o join ${pipelineStages} s on s.id = o.stage_id where o.contact_id = ${CONTACT_ID} and s.kind = 'abierta' order by o.updated_at desc limit 1)`,
    })
    .from(contacts)
    .where(and(eq(contacts.agencyId, agencyId), search))
    .orderBy(desc(contacts.createdAt))
    .limit(limit);
}

/** Último registro por canal y finalidad: ese es el consentimiento vigente. */
export async function currentConsents(tx: Tx, contactId: string) {
  const rows = await tx
    .selectDistinctOn([contactConsents.channel, contactConsents.purpose], {
      channel: contactConsents.channel,
      purpose: contactConsents.purpose,
      status: contactConsents.status,
      source: contactConsents.source,
      createdAt: contactConsents.createdAt,
    })
    .from(contactConsents)
    .where(eq(contactConsents.contactId, contactId))
    .orderBy(contactConsents.channel, contactConsents.purpose, desc(contactConsents.createdAt), desc(contactConsents.id));
  return rows;
}

export async function getContactDetail(tx: Tx, userId: string, agencyId: string, contactId: string) {
  await requirePermission(tx, userId, agencyId, "crm.read");
  requireIds(contactId);
  const [contact] = await tx.select().from(contacts).where(and(eq(contacts.id, contactId), eq(contacts.agencyId, agencyId)));
  if (!contact) throw new AppError("not_found");
  const [phones, emails, consents, opps, openTasks, history] = await Promise.all([
    tx.select().from(contactPhones).where(eq(contactPhones.contactId, contactId)).orderBy(contactPhones.unverified, desc(contactPhones.isPreferred), contactPhones.createdAt),
    tx.select().from(contactEmails).where(eq(contactEmails.contactId, contactId)).orderBy(contactEmails.unverified, desc(contactEmails.isPreferred), contactEmails.createdAt),
    currentConsents(tx, contactId),
    tx
      .select({ id: opportunities.id, destination: opportunities.destination, stageId: opportunities.stageId, stageName: pipelineStages.name, stageKind: pipelineStages.kind, ownerId: opportunities.ownerId, updatedAt: opportunities.updatedAt })
      .from(opportunities)
      .innerJoin(pipelineStages, eq(pipelineStages.id, opportunities.stageId))
      .where(eq(opportunities.contactId, contactId))
      .orderBy(desc(opportunities.updatedAt)),
    tx.select().from(tasks).where(and(eq(tasks.contactId, contactId), eq(tasks.status, "abierta"))).orderBy(tasks.dueAt),
    tx.select().from(activities).where(eq(activities.contactId, contactId)).orderBy(desc(activities.createdAt)).limit(100),
  ]);
  return { contact, phones, emails, consents, opportunities: opps, openTasks, history };
}

export async function recordConsent(
  tx: Tx,
  userId: string,
  agencyId: string,
  contactId: string,
  input: { channel: Channel; purpose: Purpose; status: "otorgado" | "retirado"; source: string },
): Promise<void> {
  await requirePermission(tx, userId, agencyId, "crm.write");
  requireIds(contactId);
  const source = input.source.trim();
  if (!source) throw fieldError("invalid_input", "source");
  const [c] = await tx.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.id, contactId), eq(contacts.agencyId, agencyId)));
  if (!c) throw new AppError("not_found");
  await tx.insert(contactConsents).values({ agencyId, contactId, channel: input.channel, purpose: input.purpose, status: input.status, source, actorId: userId });
  await logActivity(tx, { agencyId, contactId, actorId: userId, kind: "consentimiento.cambiado", data: { ...input, source } });
  await recordAudit(tx, { agencyId, actorId: userId, action: "consent.recorded", objectType: "contact", objectId: contactId, changes: { ...input, source } });
}

/** Mensaje prellenado para el botón de WhatsApp de la ficha. */
export async function whatsappDraft(tx: Tx, agencyId: string, contactId: string, opportunityId?: string | null) {
  requireIds(contactId, opportunityId);
  const [c] = await tx.select({ fullName: contacts.fullName }).from(contacts).where(and(eq(contacts.id, contactId), eq(contacts.agencyId, agencyId)));
  if (!c) throw new AppError("not_found");
  const [a] = await tx.select({ name: agencies.name }).from(agencies).where(eq(agencies.id, agencyId));
  let destination: string | null = null;
  if (opportunityId) {
    const [o] = await tx.select({ destination: opportunities.destination }).from(opportunities).where(and(eq(opportunities.id, opportunityId), eq(opportunities.contactId, contactId)));
    destination = o?.destination ?? null;
  }
  return fillWhatsappTemplate(DEFAULT_WHATSAPP_TEMPLATE, { nombre: c.fullName, agencia: a?.name ?? "", destino: destination });
}

/** Registra que el asesor abrió WhatsApp y devuelve el enlace (RF-212, RF-213). No envía nada. */
export async function openWhatsapp(
  tx: Tx,
  userId: string,
  agencyId: string,
  contactId: string,
  input: { message: string; opportunityId?: string | null },
): Promise<string> {
  await requirePermission(tx, userId, agencyId, "crm.write");
  const message = input.message.trim();
  requireIds(contactId, input.opportunityId);
  if (!message || message.length > 2000) throw new AppError("invalid_input");
  const [c] = await tx.select({ id: contacts.id, simulated: contacts.simulated }).from(contacts).where(and(eq(contacts.id, contactId), eq(contacts.agencyId, agencyId)));
  if (!c) throw new AppError("not_found");
  // SPEC-007: el teléfono de un cliente del simulador es inventado; se le responde en la Bandeja.
  if (c.simulated) throw new AppError("simulated_contact");
  const phone = { e164: await sendablePhone(tx, agencyId, contactId) };
  if (!whatsappAllowed(await currentConsents(tx, contactId))) throw new AppError("whatsapp_blocked");
  if (input.opportunityId) {
    const [o] = await tx.select({ id: opportunities.id }).from(opportunities).where(and(eq(opportunities.id, input.opportunityId), eq(opportunities.contactId, contactId), eq(opportunities.agencyId, agencyId)));
    if (!o) throw new AppError("not_found");
  }
  await logActivity(tx, { agencyId, contactId, opportunityId: input.opportunityId ?? null, actorId: userId, kind: "whatsapp.abierto", data: { telefono: phone.e164, mensaje: message } });
  await recordAudit(tx, { agencyId, actorId: userId, action: "whatsapp.opened", objectType: "contact", objectId: contactId, changes: { phone: phone.e164 } });
  return whatsappLink(phone.e164, message);
}

/**
 * Abre el correo del asesor con el mensaje, desde el recuadro "Escribir a…" del viaje (SPEC-008
 * RF-803). Mismas reglas que la tarea por correo: correo verificado y permiso de correo vigente.
 * Queda en el historial del cliente y del viaje. No envía nada.
 */
export async function openEmail(
  tx: Tx,
  userId: string,
  agencyId: string,
  contactId: string,
  input: { message: string; opportunityId?: string | null },
): Promise<string> {
  await requirePermission(tx, userId, agencyId, "crm.write");
  const message = input.message.trim();
  requireIds(contactId, input.opportunityId);
  if (!message || message.length > 2000) throw fieldError("invalid_input", "emailMessage");
  const [c] = await tx.select({ fullName: contacts.fullName, simulated: contacts.simulated }).from(contacts).where(and(eq(contacts.id, contactId), eq(contacts.agencyId, agencyId)));
  if (!c) throw new AppError("not_found");
  if (c.simulated) throw new AppError("simulated_contact");
  let destination: string | null = null;
  if (input.opportunityId) {
    const [o] = await tx.select({ destination: opportunities.destination }).from(opportunities).where(and(eq(opportunities.id, input.opportunityId), eq(opportunities.contactId, contactId), eq(opportunities.agencyId, agencyId)));
    if (!o) throw new AppError("not_found");
    destination = o.destination;
  }
  const email = await sendableEmail(tx, agencyId, contactId);
  if ((await currentConsents(tx, contactId)).some((x) => x.channel === "correo" && x.purpose === "servicio" && x.status === "retirado")) throw new AppError("email_blocked");
  const [a] = await tx.select({ name: agencies.name }).from(agencies).where(eq(agencies.id, agencyId));
  const subject = fillMessage("Tu viaje a {destino} con {agencia}", { nombre: c.fullName, agencia: a?.name ?? "", destino: destination });
  await logActivity(tx, { agencyId, contactId, opportunityId: input.opportunityId ?? null, actorId: userId, kind: "correo.abierto", data: { correo: email, asunto: subject, mensaje: message } });
  return mailtoLink(email, subject, message);
}

export async function logActivity(
  tx: Tx,
  a: { agencyId: string; contactId: string; opportunityId?: string | null; actorId: string; kind: string; data?: Record<string, unknown> },
): Promise<void> {
  await tx.insert(activities).values({ agencyId: a.agencyId, contactId: a.contactId, opportunityId: a.opportunityId ?? null, actorId: a.actorId, kind: a.kind, data: a.data ?? {} });
}

/**
 * Teléfono para escribirle al contacto: el preferido entre los verificados. Uno que llegó por el
 * formulario a un contacto existente no se usa hasta confirmarlo (D-14).
 */
export async function sendablePhone(tx: Tx, agencyId: string, contactId: string): Promise<string> {
  const rows = await tx
    .select({ e164: contactPhones.e164, unverified: contactPhones.unverified })
    .from(contactPhones)
    .where(and(eq(contactPhones.contactId, contactId), eq(contactPhones.agencyId, agencyId)))
    .orderBy(contactPhones.unverified, desc(contactPhones.isPreferred), contactPhones.createdAt);
  if (rows.length === 0) throw new AppError("no_phone");
  if (rows[0].unverified) throw new AppError("phone_unverified");
  return rows[0].e164;
}

/** Correo para escribirle al contacto, con la misma regla que el teléfono. */
export async function sendableEmail(tx: Tx, agencyId: string, contactId: string): Promise<string> {
  const rows = await tx
    .select({ email: contactEmails.email, unverified: contactEmails.unverified })
    .from(contactEmails)
    .where(and(eq(contactEmails.contactId, contactId), eq(contactEmails.agencyId, agencyId)))
    .orderBy(contactEmails.unverified, desc(contactEmails.isPreferred), contactEmails.createdAt);
  if (rows.length === 0) throw new AppError("no_email");
  if (rows[0].unverified) throw new AppError("email_unverified");
  return rows[0].email;
}

/** Un asesor confirma un teléfono o correo sin verificar (D-14). Queda en el historial. */
export async function verifyContactPoint(tx: Tx, userId: string, agencyId: string, input: { kind: "telefono" | "correo"; id: string }): Promise<string> {
  await requirePermission(tx, userId, agencyId, "crm.write");
  requireIds(input.id);
  const table = input.kind === "telefono" ? contactPhones : input.kind === "correo" ? contactEmails : null;
  if (!table) throw new AppError("invalid_input");
  const [row] = await tx
    .update(table)
    .set({ unverified: false })
    .where(and(eq(table.id, input.id), eq(table.agencyId, agencyId), eq(table.unverified, true)))
    .returning({ contactId: table.contactId });
  if (!row) {
    const [exists] = await tx.select({ contactId: table.contactId }).from(table).where(and(eq(table.id, input.id), eq(table.agencyId, agencyId)));
    if (!exists) throw new AppError("not_found");
    return exists.contactId;
  }
  // Si el contacto no tenía otro preferido de ese tipo, este pasa a serlo.
  const [preferred] = await tx.select({ id: table.id }).from(table).where(and(eq(table.contactId, row.contactId), eq(table.isPreferred, true)));
  if (!preferred) await tx.update(table).set({ isPreferred: true }).where(eq(table.id, input.id));
  await logActivity(tx, { agencyId, contactId: row.contactId, actorId: userId, kind: "contacto.verificado", data: { dato: input.kind } });
  return row.contactId;
}

