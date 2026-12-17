// SPEC-008 ① y ②: por dónde se le puede escribir al cliente de un viaje.
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { conversations, followupSteps, messages, opportunities, tasks } from "@/db/schema";
import { requirePermission } from "./agencies";
import { AppError, requireIds } from "./errors";
import { sendableEmail, sendablePhone } from "./contacts";
import { contactChannels } from "./tasks";

export type TripInbox = { conversationId: string; channel: (typeof conversations.$inferSelect)["channel"]; messages: number; firstInboundAt: Date | null; status: string };

/**
 * La conversación de la Bandeja del viaje (la de mensaje más reciente), el teléfono y el correo que
 * se pueden usar (verificados) y los permisos del cliente (contactChannels). Solo de la agencia de
 * la sesión: un viaje de otra da `not_found`.
 */
export async function tripChannels(tx: Tx, userId: string, agencyId: string, opportunityId: string) {
  await requirePermission(tx, userId, agencyId, "crm.read");
  requireIds(opportunityId);
  const [o] = await tx.select({ contactId: opportunities.contactId }).from(opportunities).where(and(eq(opportunities.id, opportunityId), eq(opportunities.agencyId, agencyId)));
  if (!o) throw new AppError("not_found");
  const [conv] = await tx
    .select({ conversationId: conversations.id, channel: conversations.channel, status: conversations.status })
    .from(conversations)
    .where(and(eq(conversations.opportunityId, opportunityId), eq(conversations.agencyId, agencyId)))
    .orderBy(desc(sql`coalesce(${conversations.lastInboundAt}, ${conversations.createdAt})`), desc(conversations.id))
    .limit(1);
  let inbox: TripInbox | null = null;
  if (conv) {
    const [m] = await tx
      .select({ n: sql<number>`count(*)::int`, first: sql<string | null>`min(${messages.createdAt}) filter (where ${messages.direction} = 'entrante')` })
      .from(messages)
      .where(and(eq(messages.conversationId, conv.conversationId), eq(messages.agencyId, agencyId)));
    inbox = { ...conv, messages: m?.n ?? 0, firstInboundAt: m?.first ? new Date(m.first) : null };
  }
  const usable = async (f: () => Promise<string>) => {
    try {
      return await f();
    } catch (e) {
      if (e instanceof AppError) return null;
      throw e;
    }
  };
  const [phone, email, channels] = await Promise.all([
    usable(() => sendablePhone(tx, agencyId, o.contactId)),
    usable(() => sendableEmail(tx, agencyId, o.contactId)),
    contactChannels(tx, userId, agencyId, [o.contactId]),
  ]);
  return { contactId: o.contactId, inbox, phone, email, channels: channels.get(o.contactId)! };
}

/** De estas tareas, cuáles se marcan hechas solas al responder en la Bandeja (SPEC-006 parte A). */
export async function doneOnReplyTaskIds(tx: Tx, agencyId: string, taskIds: string[]): Promise<Set<string>> {
  if (taskIds.length === 0) return new Set();
  requireIds(...taskIds);
  const rows = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .innerJoin(followupSteps, eq(followupSteps.id, tasks.stepId))
    .where(and(eq(tasks.agencyId, agencyId), inArray(tasks.id, taskIds), eq(followupSteps.doneOnReply, true)));
  return new Set(rows.map((r) => r.id));
}
