import { and, desc, eq, inArray, isNotNull, like, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { activities, contacts, conversations, messages, opportunities, quoteVersions, quotes } from "@/db/schema";
import { buildNextUp } from "@/domain/next-up";
import { TIMELINE_SKIPPED_KINDS, TIMELINE_TAG_KINDS, activityHref, activityTag, mergeTimeline, messagePreview, timelineSources, type TimelineEntry, type TimelineFilter } from "@/domain/timeline";
import { requirePermission } from "./agencies";
import { requireIds, AppError } from "./errors";
import { collectNextUp } from "./next-up";

export const TIMELINE_PAGE = 50;

async function requireContact(tx: Tx, agencyId: string, contactId: string) {
  requireIds(contactId);
  const [c] = await tx.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.id, contactId), eq(contacts.agencyId, agencyId)));
  if (!c) throw new AppError("not_found");
}

/**
 * "Lo que sigue con <cliente>" (RF-606): lo más urgente del cliente con la regla de Mi día, sea de
 * quien sea. También cuántas cosas más tiene pendientes.
 */
export async function contactNextUp(tx: Tx, userId: string, agencyId: string, contactId: string, now: Date) {
  await requirePermission(tx, userId, agencyId, "crm.read");
  await requireContact(tx, agencyId, contactId);
  const items = await collectNextUp(tx, agencyId, { contactId }, now, { messages: true });
  // Todo es del mismo cliente: queda una sola fila, con lo más urgente y lo demás.
  const groups = buildNextUp(items, now);
  const row = [...groups.ahora, ...groups.hoy, ...groups.mas_adelante][0] ?? null;
  return { main: row?.main ?? null, more: row?.more ?? [] };
}

/**
 * Línea de tiempo del cliente (RF-607): mensajes que escribió y respuestas, tareas, cambios de sus
 * viajes y cotizaciones enviadas o decididas. Solo del cliente y de la agencia de la sesión; de las
 * cotizaciones solo el total de venta (Lectura no ve costes ni márgenes).
 */
export async function contactTimeline(tx: Tx, userId: string, agencyId: string, contactId: string, limit = TIMELINE_PAGE) {
  await requirePermission(tx, userId, agencyId, "crm.read");
  await requireContact(tx, agencyId, contactId);
  return timelineQuery(tx, agencyId, { contactId }, limit, "todo");
}

/**
 * "Lo que ha pasado en este viaje" (SPEC-008 RF-804, RF-805): lo mismo que la línea de tiempo del
 * cliente, solo de ese viaje, con el filtro aplicado en la consulta. Un viaje de otra agencia da
 * `not_found`.
 */
export async function tripTimeline(tx: Tx, userId: string, agencyId: string, opportunityId: string, limit = TIMELINE_PAGE, filter: TimelineFilter = "todo") {
  await requirePermission(tx, userId, agencyId, "crm.read");
  requireIds(opportunityId);
  const [o] = await tx.select({ id: opportunities.id }).from(opportunities).where(and(eq(opportunities.id, opportunityId), eq(opportunities.agencyId, agencyId)));
  if (!o) throw new AppError("not_found");
  return timelineQuery(tx, agencyId, { opportunityId }, limit, filter);
}

/** Condición SQL de las actividades de una etiqueta (TIMELINE_TAG_KINDS; "cliente" es lo demás). */
function activityTagCondition(filter: TimelineFilter): SQL | undefined {
  if (filter === "todo") return undefined;
  const one = (tag: keyof typeof TIMELINE_TAG_KINDS) => {
    const k = TIMELINE_TAG_KINDS[tag];
    const any = or(...k.prefix.map((p) => like(activities.kind, `${p}%`)), ...(k.exact.length ? [inArray(activities.kind, k.exact)] : []));
    return k.not.length ? and(any, notInArray(activities.kind, k.not)) : any;
  };
  return one(filter);
}

async function timelineQuery(tx: Tx, agencyId: string, scope: { contactId: string } | { opportunityId: string }, limit: number, filter: TimelineFilter) {
  const take = Math.min(Math.max(limit, 1), 1000) + 1;
  const sources = timelineSources(filter);

  const actScope = "contactId" in scope ? eq(activities.contactId, scope.contactId) : eq(activities.opportunityId, scope.opportunityId);
  const acts = await tx
    .select()
    .from(activities)
    .where(and(actScope, eq(activities.agencyId, agencyId), notInArray(activities.kind, [...TIMELINE_SKIPPED_KINDS]), activityTagCondition(filter)))
    .orderBy(desc(activities.createdAt))
    .limit(take);
  const fromActivities: TimelineEntry[] = acts.map((a) => ({ source: "actividad", key: `a-${a.id}`, at: a.createdAt, actorId: a.actorId, tag: activityTag(a.kind), href: activityHref(a.kind, a.data, a.opportunityId), kind: a.kind, data: a.data }));

  const convScope = "contactId" in scope ? eq(conversations.contactId, scope.contactId) : eq(conversations.opportunityId, scope.opportunityId);
  const msgs = !sources.messages
    ? []
    : await tx
        .select({ id: messages.id, at: messages.createdAt, direction: messages.direction, via: messages.via, body: messages.body, authorId: messages.authorId, conversationId: messages.conversationId, writtenName: conversations.writtenName, kind: messages.kind, deliveryStatus: messages.deliveryStatus, deliveryError: messages.deliveryError, sentFrom: messages.sentFrom, simulated: conversations.simulated })
        .from(messages)
        .innerJoin(conversations, eq(conversations.id, messages.conversationId))
        .where(and(convScope, eq(messages.agencyId, agencyId)))
        .orderBy(desc(messages.createdAt))
        .limit(take);
  const fromMessages: TimelineEntry[] = msgs.map((m) => ({
    source: "mensaje",
    key: `m-${m.id}`,
    at: m.at,
    actorId: m.authorId,
    tag: "mensaje",
    href: `/app/bandeja?f=todas&c=${m.conversationId}`,
    direction: m.direction,
    via: m.via,
    preview: messagePreview(m.kind, m.body),
    writtenName: m.writtenName,
    conversationId: m.conversationId,
    kind: m.kind,
    deliveryStatus: m.deliveryStatus,
    deliveryError: m.deliveryError,
    sentFrom: m.sentFrom,
    simulated: m.simulated,
  }));

  const quoteScope = "contactId" in scope ? eq(opportunities.contactId, scope.contactId) : eq(opportunities.id, scope.opportunityId);
  const versions = !sources.quotes
    ? []
    : await tx
        .select({ id: quoteVersions.id, number: quotes.number, version: quoteVersions.version, status: quoteVersions.status, sentAt: quoteVersions.sentAt, sentBy: quoteVersions.sentBy, decidedAt: quoteVersions.decidedAt, decidedBy: quoteVersions.decidedBy, saleTotal: quoteVersions.saleTotal, saleCurrency: quoteVersions.saleCurrency })
        .from(quoteVersions)
        .innerJoin(quotes, eq(quotes.id, quoteVersions.quoteId))
        .innerJoin(opportunities, eq(opportunities.id, quotes.opportunityId))
        .where(and(quoteScope, eq(quoteVersions.agencyId, agencyId), or(isNotNull(quoteVersions.sentAt), inArray(quoteVersions.status, ["aceptada", "rechazada"]))))
        // Lo último que pasó con cada versión (enviada o decidida) decide qué entra en el límite.
        .orderBy(desc(sql`greatest(${quoteVersions.sentAt}, ${quoteVersions.decidedAt})`))
        .limit(take);
  const fromQuotes: TimelineEntry[] = [];
  for (const v of versions) {
    const base = { source: "cotizacion" as const, tag: "cotizacion" as const, href: `/app/cotizaciones/${v.id}`, number: v.number, version: v.version, saleTotal: v.saleTotal, saleCurrency: v.saleCurrency };
    if (v.sentAt) fromQuotes.push({ ...base, key: `q-${v.id}-enviada`, at: v.sentAt, actorId: v.sentBy, event: "enviada" });
    if (v.decidedAt && (v.status === "aceptada" || v.status === "rechazada")) fromQuotes.push({ ...base, key: `q-${v.id}-${v.status}`, at: v.decidedAt, actorId: v.decidedBy, event: v.status });
  }

  return mergeTimeline([fromActivities, fromMessages, fromQuotes], take - 1);
}
