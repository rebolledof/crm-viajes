// SPEC-011 · Enviar la cotización al cliente desde el CRM (Cotizaciones y Bandeja): elegir el canal,
// congelar la versión si es un borrador y mandar el PDF con un mensaje por WhatsApp o Gmail. El
// mensaje queda en la conversación de la Bandeja con su estado.
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { contactPhones, contacts, conversations, messages, opportunities, quoteItems, quoteVersionCosts, quoteVersions, quotes, whatsappTemplates } from "@/db/schema";
import { formatPhone } from "@/domain/phone";
import {
  QUOTE_TEMPLATE_NAME,
  quoteEmailSubject,
  quoteMessage,
  quoteMessageProblem,
  quoteTemplateParams,
  recommendedVia,
  type QuoteVia,
} from "@/domain/quote-send";
import { colombiaToday, sumAmounts } from "@/domain/quotes";
import { renderTemplate } from "@/domain/wa-cloud";
import type { Currency } from "@/domain/money";
import { recordAudit, requirePermission } from "./agencies";
import { currentConsents } from "./contacts";
import { emailAccount } from "./email";
import { AppError, errorMessage, fieldError, requireIds, rethrowBusiness, type ErrorCode } from "./errors";
import { replyConversation, replyEmailFor } from "./inbox";
import { getSendPlan, sendQuoteVersion } from "./quotes";
import { conversationWindow, whatsappAccount } from "./whatsapp";

export type QuoteChannel = {
  via: QuoteVia;
  available: boolean;
  /** Por qué no se puede usar, en palabras de la agencia. */
  reason: string | null;
  reasonCode: ErrorCode | null;
  /** Teléfono o correo que recibe la cotización. */
  to: string | null;
  /** Conversación de la Bandeja donde queda el mensaje (null: correo en una conversación nueva). */
  conversationId: string | null;
  /** Cuándo escribió el cliente por última vez por este canal. */
  lastInboundAt: Date | null;
  /** Correo: abre un hilo nuevo (con asunto) en lugar de responder en el hilo del cliente. */
  newThread: boolean;
  /** Correo en el hilo del cliente: "Re: …". */
  threadSubject: string | null;
  /** WhatsApp pasadas 24 horas: sale con la plantilla «cotizacion_lista». */
  template: { id: string; preview: string; params: string[] } | null;
  /** WhatsApp: hasta cuándo se puede mandar texto libre. */
  windowEndsAt: Date | null;
  simulated: boolean;
};

export type QuoteSendView = {
  versionId: string;
  number: number;
  version: number;
  status: "borrador" | "enviada" | "aceptada";
  /** Un borrador se congela al enviar; una enviada se reenvía con el mismo PDF. */
  freeze: boolean;
  clientName: string;
  total: string | null;
  currency: Currency;
  filename: string;
  channels: QuoteChannel[];
  recommended: QuoteVia | null;
  messages: Record<QuoteVia, string>;
  subject: string;
  plan: Awaited<ReturnType<typeof getSendPlan>> | null;
};

type ConvRow = {
  id: string;
  channel: string;
  opportunityId: string | null;
  emailThreadId: string | null;
  writtenEmail: string | null;
  writtenPhone: string | null;
  identityStatus: string | null;
  lastInboundAt: Date | null;
  createdAt: Date;
  simulated: boolean;
  subject: string | null;
  contactId: string;
};

const unavailable = (via: QuoteVia, code: ErrorCode, extra: Partial<QuoteChannel> = {}): QuoteChannel => ({
  via,
  available: false,
  reason: errorMessage(code),
  reasonCode: code,
  to: null,
  conversationId: null,
  lastInboundAt: null,
  newThread: false,
  threadSubject: null,
  template: null,
  windowEndsAt: null,
  simulated: false,
  ...extra,
});

/** La versión con su viaje y su cliente; solo borradores, enviadas y aceptadas se pueden mandar. */
async function loadVersion(tx: Tx, agencyId: string, versionId: string) {
  requireIds(versionId);
  const [row] = await tx
    .select({
      id: quoteVersions.id,
      status: quoteVersions.status,
      version: quoteVersions.version,
      number: quotes.number,
      title: quoteVersions.title,
      clientName: quoteVersions.clientName,
      destination: quoteVersions.destination,
      validUntil: quoteVersions.validUntil,
      saleTotal: quoteVersions.saleTotal,
      saleCurrency: quoteVersions.saleCurrency,
      opportunityId: quotes.opportunityId,
      contactId: opportunities.contactId,
      contactName: contacts.fullName,
    })
    .from(quoteVersions)
    .innerJoin(quotes, eq(quotes.id, quoteVersions.quoteId))
    .innerJoin(opportunities, eq(opportunities.id, quotes.opportunityId))
    .innerJoin(contacts, eq(contacts.id, opportunities.contactId))
    .where(and(eq(quoteVersions.id, versionId), eq(quoteVersions.agencyId, agencyId)));
  if (!row) throw new AppError("not_found");
  if (row.status !== "borrador" && row.status !== "enviada" && row.status !== "aceptada") throw new AppError("quote_not_sendable");
  return row as typeof row & { status: "borrador" | "enviada" | "aceptada" };
}

/**
 * Qué canales hay para mandar esta versión y cuál se recomienda (alcance 2). Desde la Bandeja se
 * pasa la conversación abierta: manda la del canal de esa conversación.
 */
async function verifiedPhone(tx: Tx, contactId: string, e164: string | null): Promise<boolean> {
  if (!e164) return false;
  const [row] = await tx.select({ id: contactPhones.id }).from(contactPhones).where(and(eq(contactPhones.contactId, contactId), eq(contactPhones.e164, e164), eq(contactPhones.unverified, false)));
  return !!row;
}

export async function quoteSendOptions(tx: Tx, userId: string, agencyId: string, versionId: string, opts: { conversationId?: string | null; now: Date }): Promise<QuoteSendView> {
  await requirePermission(tx, userId, agencyId, "quotes.write");
  await requirePermission(tx, userId, agencyId, "crm.write");
  const v = await loadVersion(tx, agencyId, versionId);
  const convs: ConvRow[] = await tx
    .select({
      id: conversations.id,
      channel: conversations.channel,
      opportunityId: conversations.opportunityId,
      emailThreadId: conversations.emailThreadId,
      writtenEmail: conversations.writtenEmail,
      writtenPhone: conversations.writtenPhone,
      identityStatus: conversations.identityStatus,
      lastInboundAt: conversations.lastInboundAt,
      createdAt: conversations.createdAt,
      simulated: conversations.simulated,
      subject: conversations.subject,
      contactId: conversations.contactId,
    })
    .from(conversations)
    .where(and(eq(conversations.agencyId, agencyId), eq(conversations.contactId, v.contactId)))
    // Primero las del viaje de la cotización; luego la más reciente.
    .orderBy(desc(sql`${conversations.opportunityId} is not distinct from ${v.opportunityId}`), desc(sql`coalesce(${conversations.lastInboundAt}, ${conversations.createdAt})`), asc(conversations.id));
  let given: ConvRow | null = null;
  if (opts.conversationId) {
    requireIds(opts.conversationId);
    given = convs.find((c) => c.id === opts.conversationId) ?? null;
    if (!given) throw new AppError("not_found");
  }
  const [wa, mail, consents] = await Promise.all([whatsappAccount(tx, agencyId), emailAccount(tx, agencyId), currentConsents(tx, v.contactId)]);
  const withdrawn = (ch: string) => consents.some((x) => x.channel === ch && x.purpose === "servicio" && x.status === "retirado");

  // WhatsApp: solo en una conversación de WhatsApp del cliente (hoy, la del simulador).
  const waConv = given?.channel === "whatsapp" ? given : (convs.find((c) => c.channel === "whatsapp") ?? null);
  let whatsapp: QuoteChannel;
  if (!waConv) whatsapp = unavailable("whatsapp", wa.mode === "apagado" ? "whatsapp_not_connected" : "quote_no_whatsapp_conversation");
  else if (wa.mode === "apagado") whatsapp = unavailable("whatsapp", "whatsapp_not_connected", { conversationId: waConv.id, lastInboundAt: waConv.lastInboundAt });
  else if (wa.mode !== "simulador" || !waConv.simulated) whatsapp = unavailable("whatsapp", "quote_whatsapp_unavailable", { conversationId: waConv.id, lastInboundAt: waConv.lastInboundAt });
  else if (withdrawn("whatsapp")) whatsapp = unavailable("whatsapp", "whatsapp_blocked", { conversationId: waConv.id, lastInboundAt: waConv.lastInboundAt });
  // La cotización lleva datos del cliente: no sale a un número que aún no se confirmó que sea suyo (AC-1108).
  else if (waConv.identityStatus === "por_confirmar") whatsapp = unavailable("whatsapp", "quote_identity_unconfirmed", { conversationId: waConv.id, lastInboundAt: waConv.lastInboundAt });
  else if (!(await verifiedPhone(tx, v.contactId, waConv.writtenPhone))) whatsapp = unavailable("whatsapp", "phone_unverified", { conversationId: waConv.id, lastInboundAt: waConv.lastInboundAt });
  else {
    const w = conversationWindow(waConv, opts.now);
    let template: QuoteChannel["template"] = null;
    let problem: ErrorCode | null = null;
    if (!w?.open) {
      const [t] = await tx
        .select({ id: whatsappTemplates.id, body: whatsappTemplates.body, status: whatsappTemplates.status, paramCount: whatsappTemplates.paramCount })
        .from(whatsappTemplates)
        .where(and(eq(whatsappTemplates.agencyId, agencyId), eq(whatsappTemplates.name, QUOTE_TEMPLATE_NAME)));
      if (!t || t.status !== "aprobada" || t.paramCount !== 2) problem = "quote_template_missing";
      else {
        const params = quoteTemplateParams(v.contactName, v.destination);
        template = { id: t.id, preview: renderTemplate(t.body, params), params };
      }
    }
    const common = {
      to: waConv.writtenPhone ? formatPhone(waConv.writtenPhone) : "su WhatsApp",
      conversationId: waConv.id,
      lastInboundAt: waConv.lastInboundAt,
      windowEndsAt: w?.open ? w.endsAt : null,
      simulated: waConv.simulated,
    };
    whatsapp = problem
      ? unavailable("whatsapp", problem, common)
      : { via: "whatsapp", available: true, reason: null, reasonCode: null, newThread: false, threadSubject: null, template, ...common };
  }

  // Correo: con Gmail conectado. En el hilo del cliente si escribió por correo; si no, hilo nuevo.
  // Una conversación de chat o formulario no lleva correos: se usa el hilo de correo del cliente o, si
  // un envío anterior abrió uno nuevo que no salió, esa misma conversación (no se abre otra).
  const mailConv =
    given?.channel === "correo"
      ? given
      : (convs.find((c) => c.channel === "correo" && c.emailThreadId) ?? convs.find((c) => c.channel === "correo" && c.opportunityId === v.opportunityId) ?? null);
  let correo: QuoteChannel;
  if (!mail || mail.status === "desconectada") correo = unavailable("correo", "gmail_not_connected");
  else if (withdrawn("correo")) correo = unavailable("correo", "email_blocked");
  else if (mailConv?.identityStatus === "por_confirmar") correo = unavailable("correo", "quote_identity_unconfirmed", { conversationId: mailConv.id });
  else {
    let to: string | null = null;
    let problem: ErrorCode | null = null;
    try {
      to = mailConv ? await replyEmailFor(tx, agencyId, mailConv) : await replyEmailFor(tx, agencyId, { contactId: v.contactId, channel: "nuevo", writtenEmail: null, identityStatus: null });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      problem = err.code;
    }
    const inThread = !!mailConv?.emailThreadId;
    const common = {
      to,
      conversationId: mailConv?.id ?? null,
      lastInboundAt: mailConv?.channel === "correo" ? mailConv.lastInboundAt : null,
      newThread: !inThread,
      threadSubject: inThread ? (mailConv?.subject ? (/^(re|rv|fw|fwd)\s*:/i.test(mailConv.subject) ? mailConv.subject : `Re: ${mailConv.subject}`) : "Re: Tu consulta") : null,
      simulated: false,
    };
    correo = problem
      ? unavailable("correo", problem, common)
      : { via: "correo", available: true, reason: null, reasonCode: null, template: null, windowEndsAt: null, ...common };
  }

  // Total: el congelado si ya se envió; el del borrador, sumando sus servicios.
  let total = v.saleTotal;
  if (!total) {
    const items = await tx.select({ lineTotal: quoteItems.lineTotal }).from(quoteItems).where(and(eq(quoteItems.quoteVersionId, v.id), eq(quoteItems.agencyId, agencyId)));
    total = items.length ? sumAmounts(items.map((i) => i.lineTotal)) : null;
  }
  const top = given ?? convs[0] ?? null;
  const base = { clientName: v.contactName, number: v.number, destination: v.destination, title: v.title, total, currency: v.saleCurrency as Currency, validUntil: v.validUntil };
  return {
    versionId: v.id,
    number: v.number,
    version: v.version,
    status: v.status,
    freeze: v.status === "borrador",
    clientName: v.contactName,
    total,
    currency: v.saleCurrency as Currency,
    filename: `Cotizacion-${String(v.number).padStart(4, "0")}-v${v.version}.pdf`,
    channels: [whatsapp, correo],
    recommended: recommendedVia(top?.channel ?? null, { whatsapp: whatsapp.available, correo: correo.available }),
    messages: { whatsapp: quoteMessage({ ...base, via: "whatsapp" }), correo: quoteMessage({ ...base, via: "correo" }) },
    subject: quoteEmailSubject(v.number, v.destination || v.title),
    plan: v.status === "borrador" ? await getSendPlan(tx, userId, agencyId, v.id) : null,
  };
}

export type QuoteSendResult = { conversationId: string; via: QuoteVia; failed: string | null; froze: boolean; movedTo: string | null };

/**
 * "Enviar por WhatsApp" o "Enviar por correo" (alcance 1, RF-1100 a RF-1104): un borrador se
 * congela (con su PDF y el cambio de etapa) y sale el mensaje con el PDF; una enviada o aceptada
 * se reenvía con el mismo PDF sin cambiar nada más. Si el mensaje no sale, la versión igual queda
 * enviada y el mensaje "No se entregó" para reintentar (decisión 1).
 */
export async function sendQuoteToClient(
  tx: Tx,
  userId: string,
  agencyId: string,
  versionId: string,
  input: { via: string; conversationId?: string | null; message: string; subject?: string | null },
  now: Date,
): Promise<QuoteSendResult> {
  if (input.via !== "whatsapp" && input.via !== "correo") throw new AppError("invalid_input");
  const via: QuoteVia = input.via;
  const view = await quoteSendOptions(tx, userId, agencyId, versionId, { conversationId: input.conversationId ?? null, now });
  const ch = view.channels.find((c) => c.via === via)!;
  if (!ch.available) throw new AppError(ch.reasonCode ?? "quote_channel_unavailable");
  const problem = quoteMessageProblem(via, input.message, input.subject ?? null, via === "correo" && ch.newThread, !!ch.template);
  if (problem) throw fieldError(problem, problem === "quote_subject_required" ? "subject" : "message");
  if (!view.freeze) {
    const [v] = await tx.select({ status: quoteVersions.status, validUntil: quoteVersions.validUntil }).from(quoteVersions).where(eq(quoteVersions.id, versionId));
    if (v?.status === "enviada" && v.validUntil && v.validUntil < colombiaToday(now)) throw new AppError("quote_expired_resend");
  }
  let movedTo: string | null = null;
  if (view.freeze) ({ movedTo } = await sendQuoteVersion(tx, userId, agencyId, versionId));

  let conversationId = ch.conversationId;
  const subject = via === "correo" && ch.newThread ? (input.subject ?? "").trim().slice(0, 200) : null;
  if (!conversationId) {
    // Cliente que nunca escribió por correo (decisión 3): la cotización abre un hilo nuevo.
    const [opp] = await tx.select({ id: quotes.opportunityId }).from(quoteVersions).innerJoin(quotes, eq(quotes.id, quoteVersions.quoteId)).where(eq(quoteVersions.id, versionId));
    try {
      const rows = await tx.execute<{ id: string }>(sql`select app.quote_email_conversation(${opp.id}::uuid, ${ch.to}, ${subject}) as id`);
      conversationId = rows[0].id;
    } catch (err) {
      rethrowBusiness(err);
    }
  }
  const r = await replyConversation(tx, userId, agencyId, conversationId, {
    body: ch.template ? ch.template.preview : input.message.trim(),
    via,
    template: ch.template ? { id: ch.template.id, params: ch.template.params } : undefined,
    quoteVersionId: versionId,
    subject,
  });
  await recordAudit(tx, {
    agencyId,
    actorId: userId,
    action: "quote.delivered",
    objectType: "quote_version",
    objectId: versionId,
    changes: { numero: view.number, version: view.version, via, reenvio: !view.freeze, conversacion: conversationId, no_entregado: r.failed ?? null },
  });
  return { conversationId, via, failed: r.failed ?? null, froze: view.freeze, movedTo };
}

/** Último envío de una versión por el CRM, para la pantalla de la cotización (todos los roles). */
export async function getQuoteDelivery(tx: Tx, userId: string, agencyId: string, versionId: string) {
  await requirePermission(tx, userId, agencyId, "crm.read");
  requireIds(versionId);
  return (await quoteDeliveries(tx, agencyId, [versionId])).get(versionId) ?? null;
}

/** Último envío de cada versión por el CRM (canal, estado y conversación), para Cotizaciones. */
export async function quoteDeliveries(tx: Tx, agencyId: string, versionIds: string[]) {
  if (!versionIds.length) return new Map<string, { messageId: string; via: QuoteVia; status: string | null; error: string | null; at: Date; conversationId: string; to: string | null }>();
  const rows = await tx
    .selectDistinctOn([messages.quoteVersionId], {
      versionId: messages.quoteVersionId,
      messageId: messages.id,
      via: messages.via,
      status: messages.deliveryStatus,
      error: messages.deliveryError,
      at: messages.createdAt,
      conversationId: messages.conversationId,
      phone: conversations.writtenPhone,
      email: conversations.writtenEmail,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(eq(messages.agencyId, agencyId), sql`${messages.quoteVersionId} in (${sql.join(versionIds.map((id) => sql`${id}::uuid`), sql`, `)})`))
    .orderBy(messages.quoteVersionId, desc(messages.createdAt), desc(messages.id));
  return new Map(
    rows.map((r) => [
      r.versionId!,
      { messageId: r.messageId, via: r.via as QuoteVia, status: r.status, error: r.error, at: r.at, conversationId: r.conversationId, to: r.via === "whatsapp" ? (r.phone ? formatPhone(r.phone) : null) : (r.email ?? null) },
    ]),
  );
}

export type PickerQuote = {
  versionId: string;
  number: number;
  version: number;
  status: "borrador" | "enviada" | "aceptada";
  place: string;
  total: string | null;
  currency: Currency;
  sentAt: Date | null;
  /** Borrador: lo que le falta para enviarse (vacío = listo). */
  missing: string[];
};

/**
 * Bandeja (alcance 10): las cotizaciones de los viajes del cliente que se pueden mandar: borradores
 * (listos o con lo que les falta) y la última versión enviada vigente o aceptada de cada una.
 */
export async function contactQuotesForSend(tx: Tx, userId: string, agencyId: string, contactId: string, now: Date): Promise<PickerQuote[]> {
  await requirePermission(tx, userId, agencyId, "quotes.write");
  requireIds(contactId);
  const today = colombiaToday(now);
  const rows = await tx
    .select({
      versionId: quoteVersions.id,
      quoteId: quotes.id,
      number: quotes.number,
      version: quoteVersions.version,
      status: quoteVersions.status,
      destination: quoteVersions.destination,
      title: quoteVersions.title,
      saleTotal: quoteVersions.saleTotal,
      saleCurrency: quoteVersions.saleCurrency,
      validUntil: quoteVersions.validUntil,
      sentAt: quoteVersions.sentAt,
      rate: quoteVersionCosts.exchangeRate,
    })
    .from(quoteVersions)
    .innerJoin(quotes, eq(quotes.id, quoteVersions.quoteId))
    .innerJoin(opportunities, eq(opportunities.id, quotes.opportunityId))
    .leftJoin(quoteVersionCosts, eq(quoteVersionCosts.quoteVersionId, quoteVersions.id))
    .where(and(eq(quoteVersions.agencyId, agencyId), eq(opportunities.contactId, contactId), inArray(quoteVersions.status, ["borrador", "enviada", "aceptada"])))
    .orderBy(desc(quotes.number), desc(quoteVersions.version));
  const draftIds = rows.filter((r) => r.status === "borrador").map((r) => r.versionId);
  const items = draftIds.length
    ? await tx
        .select({ versionId: quoteItems.quoteVersionId, lineTotal: quoteItems.lineTotal, costCurrency: quoteItems.costCurrency })
        .from(quoteItems)
        .where(and(eq(quoteItems.agencyId, agencyId), inArray(quoteItems.quoteVersionId, draftIds)))
    : [];
  const out: PickerQuote[] = [];
  const seenSent = new Set<string>();
  for (const r of rows) {
    const base = { versionId: r.versionId, number: r.number, version: r.version, place: r.destination || r.title, currency: r.saleCurrency as Currency, sentAt: r.sentAt };
    if (r.status === "borrador") {
      const mine = items.filter((i) => i.versionId === r.versionId);
      const missing: string[] = [];
      if (!mine.length) missing.push("servicios");
      if (!r.validUntil || r.validUntil < today) missing.push("vigencia");
      if (mine.some((i) => i.costCurrency !== r.saleCurrency) && !r.rate) missing.push("tipo de cambio");
      out.push({ ...base, status: "borrador", total: mine.length ? sumAmounts(mine.map((i) => i.lineTotal)) : null, missing });
    } else if (!seenSent.has(r.quoteId)) {
      // Solo la última enviada o aceptada de cada cotización, y una enviada vencida no se reenvía.
      seenSent.add(r.quoteId);
      if (r.status === "enviada" && r.validUntil && r.validUntil < today) continue;
      out.push({ ...base, status: r.status as "enviada" | "aceptada", total: r.saleTotal, missing: [] });
    }
  }
  return out;
}

/** Tarjeta de la cotización en los mensajes que llevaron su PDF (Bandeja). */
export async function quoteCardsFor(tx: Tx, agencyId: string, versionIds: string[]) {
  const ids = [...new Set(versionIds)];
  if (!ids.length) return new Map<string, { number: number; version: number; total: string | null; currency: Currency; status: string }>();
  const rows = await tx
    .select({ id: quoteVersions.id, number: quotes.number, version: quoteVersions.version, total: quoteVersions.saleTotal, currency: quoteVersions.saleCurrency, status: quoteVersions.status })
    .from(quoteVersions)
    .innerJoin(quotes, eq(quotes.id, quoteVersions.quoteId))
    .where(and(eq(quoteVersions.agencyId, agencyId), inArray(quoteVersions.id, ids)));
  return new Map(rows.map((r) => [r.id, { number: r.number, version: r.version, total: r.total, currency: r.currency as Currency, status: r.status as string }]));
}
