import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { contacts, conversations, opportunities, pipelineStages, quoteVersions, quotes, tasks } from "@/db/schema";
import { buildNextUp, type NextUpItem } from "@/domain/next-up";
import { addDays, colombiaToday, daysToExpire } from "@/domain/quotes";
import { requirePermission } from "./agencies";
import { EXPIRING_SOON_DAYS } from "./quotes";

/**
 * Lo pendiente de una persona (Mi día, RF-603) o de un cliente (ficha, RF-606). Siempre de la
 * agencia de la sesión; RLS vuelve a filtrar.
 */
type Scope = { mine: string } | { contactId: string };

/** Fin del día de una fecha de Colombia (YYYY-MM-DD), para ordenar una cotización que vence ese día. */
function endOfColombiaDate(iso: string): Date {
  return new Date(`${iso}T23:59:59-05:00`);
}

export async function collectNextUp(tx: Tx, agencyId: string, scope: Scope, now: Date, opts: { messages: boolean }): Promise<NextUpItem[]> {
  const mine = "mine" in scope ? scope.mine : null;
  const contactId = "contactId" in scope ? scope.contactId : null;
  const items: NextUpItem[] = [];

  if (opts.messages) {
    const convs = await tx
      .select({
        id: conversations.id,
        contactId: conversations.contactId,
        contactName: contacts.fullName,
        opportunityId: conversations.opportunityId,
        destination: opportunities.destination,
        stageName: pipelineStages.name,
        replyDueAt: conversations.replyDueAt,
        lastInboundAt: conversations.lastInboundAt,
        assigneeId: conversations.assigneeId,
        preview: sql<string | null>`(select left(m.body, 140) from public.messages m where m.conversation_id = ${conversations.id} and m.direction = 'entrante' order by m.created_at desc limit 1)`,
      })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .leftJoin(opportunities, eq(opportunities.id, conversations.opportunityId))
      .leftJoin(pipelineStages, eq(pipelineStages.id, opportunities.stageId))
      .where(
        and(
          eq(conversations.agencyId, agencyId),
          eq(conversations.status, "abierta"),
          mine ? or(eq(conversations.assigneeId, mine), isNull(conversations.assigneeId)) : eq(conversations.contactId, contactId!),
        ),
      )
      .limit(200);
    for (const c of convs) {
      items.push({
        tag: "mensaje",
        key: `m-${c.id}`,
        contactId: c.contactId,
        contactName: c.contactName,
        opportunityId: c.opportunityId,
        destination: c.destination,
        stageName: c.stageName,
        ownerId: c.assigneeId,
        conversationId: c.id,
        replyDueAt: c.replyDueAt,
        lastInboundAt: c.lastInboundAt,
        overdue: !!c.replyDueAt && c.replyDueAt.getTime() < now.getTime(),
        preview: c.preview,
      });
    }
  }

  const openTasks = await tx
    .select({ task: tasks, contactName: contacts.fullName, destination: opportunities.destination, stageName: pipelineStages.name })
    .from(tasks)
    .innerJoin(contacts, eq(contacts.id, tasks.contactId))
    .leftJoin(opportunities, eq(opportunities.id, tasks.opportunityId))
    .leftJoin(pipelineStages, eq(pipelineStages.id, opportunities.stageId))
    .where(and(eq(tasks.agencyId, agencyId), eq(tasks.status, "abierta"), mine ? eq(tasks.assigneeId, mine) : eq(tasks.contactId, contactId!)))
    .orderBy(asc(tasks.dueAt))
    .limit(300);
  for (const t of openTasks) {
    items.push({
      tag: "tarea",
      key: `t-${t.task.id}`,
      contactId: t.task.contactId,
      contactName: t.contactName,
      opportunityId: t.task.opportunityId,
      destination: t.destination,
      stageName: t.stageName,
      ownerId: t.task.assigneeId,
      taskId: t.task.id,
      title: t.task.title,
      kind: t.task.kind,
      dueAt: t.task.dueAt,
      priority: t.task.priority,
      templateId: t.task.templateId,
      message: t.task.message,
      editLevel: t.task.editLevel,
    });
  }

  const today = colombiaToday(now);
  const quoteRows = await tx
    .select({
      versionId: quoteVersions.id,
      number: quotes.number,
      validUntil: quoteVersions.validUntil,
      opportunityId: opportunities.id,
      contactId: opportunities.contactId,
      contactName: contacts.fullName,
      destination: opportunities.destination,
      stageName: pipelineStages.name,
      ownerId: opportunities.ownerId,
    })
    .from(quoteVersions)
    .innerJoin(quotes, eq(quotes.id, quoteVersions.quoteId))
    .innerJoin(opportunities, eq(opportunities.id, quotes.opportunityId))
    .innerJoin(contacts, eq(contacts.id, opportunities.contactId))
    .innerJoin(pipelineStages, eq(pipelineStages.id, opportunities.stageId))
    .where(
      and(
        eq(quoteVersions.agencyId, agencyId),
        eq(quoteVersions.status, "enviada"),
        // Un viaje ganado o perdido ya no espera respuesta de su cotización (H-1 de la prueba independiente).
        eq(pipelineStages.kind, "abierta"),
        sql`${quoteVersions.validUntil} between ${today}::date and ${addDays(today, EXPIRING_SOON_DAYS)}::date`,
        mine ? sql`(${opportunities.ownerId} = ${mine} or ${quoteVersions.sentBy} = ${mine})` : eq(opportunities.contactId, contactId!),
      ),
    )
    .limit(100);
  for (const q of quoteRows) {
    if (!q.validUntil) continue;
    items.push({
      tag: "cotizacion",
      key: `q-${q.versionId}`,
      contactId: q.contactId,
      contactName: q.contactName,
      opportunityId: q.opportunityId,
      destination: q.destination,
      stageName: q.stageName,
      ownerId: q.ownerId,
      versionId: q.versionId,
      number: q.number,
      daysToExpire: daysToExpire("enviada", q.validUntil, today) ?? 0,
      expiresAt: endOfColombiaDate(q.validUntil),
    });
  }

  const trips = await tx
    .select({ id: opportunities.id, contactId: opportunities.contactId, contactName: contacts.fullName, destination: opportunities.destination, stageName: pipelineStages.name, updatedAt: opportunities.updatedAt, ownerId: opportunities.ownerId })
    .from(opportunities)
    .innerJoin(contacts, eq(contacts.id, opportunities.contactId))
    .innerJoin(pipelineStages, eq(pipelineStages.id, opportunities.stageId))
    .leftJoin(tasks, and(eq(tasks.opportunityId, opportunities.id), eq(tasks.status, "abierta")))
    .where(and(eq(opportunities.agencyId, agencyId), mine ? eq(opportunities.ownerId, mine) : eq(opportunities.contactId, contactId!), eq(pipelineStages.kind, "abierta"), isNull(tasks.id)))
    .limit(200);
  for (const o of trips) {
    items.push({
      tag: "viaje",
      key: `v-${o.id}`,
      contactId: o.contactId,
      contactName: o.contactName,
      opportunityId: o.id,
      destination: o.destination,
      stageName: o.stageName,
      ownerId: o.ownerId,
      updatedAt: o.updatedAt,
    });
  }
  return items;
}

/** Mi día "Lo que sigue" (RF-603): solo lo que le toca a la persona. Lectura no responde mensajes. */
export async function myNextUp(tx: Tx, userId: string, agencyId: string, now: Date) {
  const role = await requirePermission(tx, userId, agencyId, "crm.read");
  const items = await collectNextUp(tx, agencyId, { mine: userId }, now, { messages: role !== "lectura" });
  return { groups: buildNextUp(items, now), total: items.length };
}
