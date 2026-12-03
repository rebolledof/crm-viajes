// SPEC-005 · Contactos unidos por teléfono o correo: confirmar quién escribió o separarlo en un
// contacto nuevo. Las reglas y los movimientos viven en la base (app.confirm_identity y
// app.separate_contact, con sus permisos); aquí se valida la agencia y se prepara la vista previa.
import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { contactEmails, contactPhones, contacts, conversations, opportunities, pipelineStages, tasks } from "@/db/schema";
import { requirePermission } from "./agencies";
import { AppError, requireIds, rethrowBusiness } from "./errors";

async function loadConversation(tx: Tx, agencyId: string, id: string) {
  requireIds(id);
  const [c] = await tx.select().from(conversations).where(and(eq(conversations.id, id), eq(conversations.agencyId, agencyId)));
  if (!c) throw new AppError("not_found");
  return c;
}

/** "Sí, es la misma persona" (RF-502). */
export async function confirmIdentity(tx: Tx, userId: string, agencyId: string, conversationId: string): Promise<void> {
  await requirePermission(tx, userId, agencyId, "crm.write");
  await loadConversation(tx, agencyId, conversationId);
  await tx.execute(sql`select app.confirm_identity(${conversationId}::uuid)`).catch(rethrowBusiness);
}

export type SeparationPreview = Awaited<ReturnType<typeof separationPreview>>;

/** Qué pasará al contacto nuevo si se separa (alcance 5). */
export async function separationPreview(tx: Tx, userId: string, agencyId: string, conversationId: string) {
  await requirePermission(tx, userId, agencyId, "crm.read");
  const c = await loadConversation(tx, agencyId, conversationId);
  if (c.identityStatus !== "por_confirmar" || !c.writtenName) throw new AppError("identity_not_pending");
  const [contact] = await tx.select({ id: contacts.id, name: contacts.fullName }).from(contacts).where(eq(contacts.id, c.contactId));
  const [movingPhones, movingEmails] = await Promise.all([
    tx.select({ e164: contactPhones.e164 }).from(contactPhones).where(and(eq(contactPhones.contactId, c.contactId), eq(contactPhones.unverified, true), eq(contactPhones.sourceConversationId, c.id))),
    tx.select({ email: contactEmails.email }).from(contactEmails).where(and(eq(contactEmails.contactId, c.contactId), eq(contactEmails.unverified, true), eq(contactEmails.sourceConversationId, c.id))),
  ]);
  // Lo que escribió y no se mueve: ya era de ese contacto (o de otro) antes de este mensaje.
  const stayingPhone = c.writtenPhone && !movingPhones.some((p) => p.e164 === c.writtenPhone) ? c.writtenPhone : null;
  const stayingEmail = c.writtenEmail && !movingEmails.some((e) => e.email === c.writtenEmail) ? c.writtenEmail : null;
  const [own] = await tx.execute<{ id: string | null }>(sql`select app.conversation_own_opportunity(${c.id}::uuid) as id`);
  const opportunity = own?.id
    ? (
        await tx
          .select({
            id: opportunities.id,
            destination: opportunities.destination,
            stageName: pipelineStages.name,
            openTasks: sql<number>`(select count(*)::int from ${tasks} t where t.opportunity_id = ${opportunities.id} and t.status = 'abierta')`,
          })
          .from(opportunities)
          .innerJoin(pipelineStages, eq(pipelineStages.id, opportunities.stageId))
          .where(eq(opportunities.id, own.id))
      )[0] ?? null
    : null;
  // Otras conversaciones del mismo contacto que llegaron con el mismo nombre escrito (AC-505).
  const others = await tx
    .select({ id: conversations.id, channel: conversations.channel, createdAt: conversations.createdAt, writtenName: conversations.writtenName, subject: conversations.subject })
    .from(conversations)
    .where(
      and(
        eq(conversations.contactId, c.contactId),
        eq(conversations.agencyId, agencyId),
        ne(conversations.id, c.id),
        sql`${conversations.writtenName} is not null and app.names_match(${conversations.writtenName}, ${c.writtenName})`,
        sql`${conversations.identityStatus} is distinct from 'separada'`,
      ),
    )
    .orderBy(desc(conversations.createdAt))
    .limit(20);
  return {
    conversation: c,
    contact: contact!,
    movingPhones: movingPhones.map((p) => p.e164),
    movingEmails: movingEmails.map((e) => e.email),
    stayingPhone,
    stayingEmail,
    opportunity,
    others,
  };
}

/** "No, es otra persona: crear su contacto" (RF-503). Devuelve el contacto nuevo. */
export async function separateContact(
  tx: Tx,
  userId: string,
  agencyId: string,
  conversationId: string,
  input: { extraConversationIds: string[]; moveOpportunity: boolean },
): Promise<string> {
  await requirePermission(tx, userId, agencyId, "crm.write");
  requireIds(...input.extraConversationIds);
  await loadConversation(tx, agencyId, conversationId);
  const extra = [...new Set(input.extraConversationIds.filter((x) => x !== conversationId))];
  const ids = sql.join(extra.map((x) => sql`${x}::uuid`), sql`, `);
  const [row] = await tx
    .execute<{ id: string }>(sql`select app.separate_contact(${conversationId}::uuid, array[${extra.length ? ids : sql``}]::uuid[], ${input.moveOpportunity}) as id`)
    .catch(rethrowBusiness);
  return row.id;
}

/** Datos para la ficha: otros nombres y conversaciones por confirmar (alcance 8). */
export async function contactIdentity(tx: Tx, agencyId: string, contactId: string) {
  const [otherNames, pending, sources] = await Promise.all([
    tx.execute<{ name: string; created_at: Date; channel: string | null }>(sql`
      select o.name, o.created_at, c.channel::text as channel
      from public.contact_other_names o left join public.conversations c on c.id = o.conversation_id
      where o.contact_id = ${contactId} and o.agency_id = ${agencyId} order by o.created_at`),
    tx
      .select({ id: conversations.id, writtenName: conversations.writtenName })
      .from(conversations)
      .where(and(eq(conversations.contactId, contactId), eq(conversations.agencyId, agencyId), eq(conversations.identityStatus, "por_confirmar")))
      .orderBy(asc(conversations.createdAt)),
    tx
      .select({ id: conversations.id, channel: conversations.channel, createdAt: conversations.createdAt, writtenName: conversations.writtenName, matchedBy: conversations.matchedBy, writtenPhone: conversations.writtenPhone, writtenEmail: conversations.writtenEmail })
      .from(conversations)
      .where(and(eq(conversations.contactId, contactId), eq(conversations.agencyId, agencyId), sql`${conversations.writtenName} is not null`)),
  ]);
  return {
    otherNames: otherNames.map((r) => ({ name: r.name, createdAt: new Date(r.created_at), channel: r.channel })),
    pending,
    /** Conversación por id, para explicar de dónde llegó un dato sin verificar. */
    sources: new Map(sources.map((s) => [s.id, s])),
  };
}
