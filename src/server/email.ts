// SPEC-007 parte 2 · Correo con Gmail: conectar la cuenta de la agencia, revisar correos nuevos y
// responder en el mismo hilo. La revisión corre sin sesión (rol anon y funciones app.email_*); el
// envío corre con la sesión del asesor. El token de Google solo se descifra en el servidor.
import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { withAnon, type Db, type Tx } from "@/db/client";
import { emailAccounts, messages } from "@/db/schema";
import {
  attachmentKind,
  attachmentStorable,
  buildRawEmail,
  decodeBase64Url,
  emailSignature,
  gmailShouldIngest,
  parseGmailMessage,
  replySubject,
  stripQuoted,
} from "@/domain/email";
import { recordAudit, requirePermission } from "./agencies";
import { AppError, rethrowBusiness } from "./errors";
import { GmailClient, GmailError, decryptToken, encryptToken, gmailConfig, refreshAccess, revokeToken, type GmailConfig } from "./gmail-api";

type Fetch = typeof fetch;

/** Dependencias externas, reemplazables en las pruebas por un Gmail falso. */
export const emailDeps: { fetch: Fetch; config: () => GmailConfig | null } = {
  fetch: (...args) => fetch(...args),
  config: () => gmailConfig(),
};

export type EmailAccountView = {
  email: string;
  status: "funcionando" | "sin_conexion" | "desconectada";
  lastError: string | null;
  labelOnly: boolean;
  connectedAt: Date;
  lastSyncAt: Date | null;
};

/** Cuenta de Gmail de la agencia, sin el token (RLS: miembros de la agencia). */
export async function emailAccount(tx: Tx, agencyId: string): Promise<EmailAccountView | null> {
  const [a] = await tx
    .select({ email: emailAccounts.email, status: emailAccounts.status, lastError: emailAccounts.lastError, labelOnly: emailAccounts.labelOnly, connectedAt: emailAccounts.connectedAt, lastSyncAt: emailAccounts.lastSyncAt })
    .from(emailAccounts)
    .where(eq(emailAccounts.agencyId, agencyId));
  return a ?? null;
}

/** Guarda la conexión tras el permiso de Google (solo administrador). */
export async function connectGmail(tx: Tx, userId: string, agencyId: string, cfg: GmailConfig, input: { email: string; refreshToken: string; historyId: string }) {
  await requirePermission(tx, userId, agencyId, "inbox.manage");
  try {
    await tx.execute(sql`select app.email_connect(${agencyId}::uuid, ${input.email}, ${encryptToken(input.refreshToken, cfg.tokenKey)}, ${input.historyId})`);
  } catch (err) {
    rethrowBusiness(err);
  }
  await recordAudit(tx, { agencyId, actorId: userId, action: "email.connected", objectType: "agency", objectId: agencyId, changes: { email: input.email } });
}

/** "Desconectar Gmail": borra el token y le pide a Google que lo anule. */
export async function disconnectGmail(tx: Tx, userId: string, agencyId: string, cfg: GmailConfig | null, fetchImpl: Fetch = fetch) {
  await requirePermission(tx, userId, agencyId, "inbox.manage");
  const before = await emailAccount(tx, agencyId);
  if (!before) throw new AppError("not_found");
  let cipher: string | null = null;
  try {
    const rows = await tx.execute<{ email: string; token_cipher: string }>(sql`select * from app.email_send_token(${agencyId}::uuid)`);
    cipher = rows[0]?.token_cipher ?? null;
    await tx.execute(sql`select app.email_disconnect(${agencyId}::uuid)`);
  } catch (err) {
    rethrowBusiness(err);
  }
  if (cipher && cfg) {
    try {
      await revokeToken(decryptToken(cipher, cfg.tokenKey), fetchImpl);
    } catch {
      // Si no se puede anular, igual queda desconectada en el CRM.
    }
  }
  await recordAudit(tx, { agencyId, actorId: userId, action: "email.disconnected", objectType: "agency", objectId: agencyId, changes: { email: before.email } });
}

/** Decisión 1: solo correos con la etiqueta CRM. */
export async function setLabelOnly(tx: Tx, userId: string, agencyId: string, on: boolean) {
  await requirePermission(tx, userId, agencyId, "inbox.manage");
  try {
    await tx.execute(sql`select app.email_set_label_only(${agencyId}::uuid, ${on})`);
  } catch (err) {
    rethrowBusiness(err);
  }
  await recordAudit(tx, { agencyId, actorId: userId, action: "email.label_only", objectType: "agency", objectId: agencyId, changes: { labelOnly: on } });
}

// ---------------------------------------------------------------------------------------------
// Revisión de Gmail (alcance A.2, A.5, A.6, A.7).

type SyncTarget = { agency_id: string; email: string; token_cipher: string; history_id: string | null; label_only: boolean; crm_label_id: string | null; connected_at: string | Date; last_sync_at: string | Date | null };
export type SyncResult = { accounts: number; ingested: number; errors: string[] };

const MAX_PER_RUN = 200;

/**
 * Revisa Gmail de una agencia (o de todas). `minAgeMs` evita revisar si se hizo hace poco (al abrir
 * la bandeja). Los errores de una cuenta no frenan a las demás.
 */
export async function syncEmail(db: Db, cfg: GmailConfig, opts: { agencyId?: string; minAgeMs?: number; fetchImpl?: Fetch } = {}): Promise<SyncResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const targets = await withAnon(db, (tx) => tx.execute<SyncTarget>(sql`select * from app.email_sync_targets(${opts.agencyId ?? null}::uuid)`));
  const result: SyncResult = { accounts: 0, ingested: 0, errors: [] };
  for (const t of targets) {
    if (opts.minAgeMs && t.last_sync_at && Date.now() - new Date(t.last_sync_at).getTime() < opts.minAgeMs) continue;
    result.accounts++;
    try {
      result.ingested += await syncAccount(db, cfg, t, fetchImpl);
    } catch (err) {
      const code = err instanceof GmailError ? (err.code === "revoked" ? "token_revocado" : `gmail_${err.code}`) : "desconocido";
      if (!(err instanceof GmailError)) console.error(err);
      result.errors.push(code);
      await withAnon(db, (tx) => tx.execute(sql`select app.email_sync_done(${t.agency_id}::uuid, ${t.email}, null, null, ${code})`));
    }
  }
  return result;
}

async function syncAccount(db: Db, cfg: GmailConfig, t: SyncTarget, fetchImpl: Fetch): Promise<number> {
  const access = await refreshAccess(cfg, decryptToken(t.token_cipher, cfg.tokenKey), fetchImpl);
  const gmail = new GmailClient(access, fetchImpl);
  let labelId = t.crm_label_id;
  if (t.label_only && !labelId) {
    labelId = (await gmail.labels()).labels?.find((l) => l.name.trim().toLowerCase() === "crm")?.id ?? null;
  }
  // Primera revisión sin punto de lectura: empieza desde ahora (nada anterior a la conexión).
  if (!t.history_id) {
    const p = await gmail.profile();
    await withAnon(db, (tx) => tx.execute(sql`select app.email_sync_done(${t.agency_id}::uuid, ${t.email}, ${p.historyId}, ${labelId}, null)`));
    return 0;
  }
  const ids: string[] = [];
  let next = t.history_id;
  try {
    let page: string | undefined;
    // Si hay más de MAX_PER_RUN cambios, el punto de lectura avanza solo hasta el último registro
    // leído: el resto entra en la revisión siguiente (prueba independiente, H-1).
    pages: do {
      const h = await gmail.history(t.history_id, page);
      for (const item of h.history ?? []) {
        if (ids.length >= MAX_PER_RUN) {
          page = undefined;
          break pages;
        }
        for (const a of [...(item.messagesAdded ?? []), ...(item.labelsAdded ?? [])]) if (!ids.includes(a.message.id)) ids.push(a.message.id);
        if (item.id) next = item.id;
      }
      page = h.nextPageToken;
      if (!page) next = h.historyId;
    } while (page);
  } catch (err) {
    if (!(err instanceof GmailError && err.code === "history_expired")) throw err;
    // El punto de lectura venció (más de una semana sin revisar): se buscan los de los últimos días.
    next = (await gmail.profile()).historyId;
    const since = Math.floor(new Date(t.last_sync_at ?? t.connected_at).getTime() / 1000) - 3600;
    let page: string | undefined;
    do {
      const l = await gmail.listSince(since, page);
      for (const m of l.messages ?? []) if (!ids.includes(m.id)) ids.push(m.id);
      page = l.nextPageToken;
    } while (page && ids.length < 1000);
    // listSince trae lo más nuevo primero: se guardan en orden de llegada.
    ids.reverse();
  }
  let count = 0;
  for (const id of ids) {
    let full;
    try {
      full = await gmail.message(id);
    } catch (err) {
      if (err instanceof GmailError && err.code === "not_found") continue; // Borrado en Gmail.
      throw err;
    }
    const dir = gmailShouldIngest(full.labelIds, { labelOnly: t.label_only, crmLabelId: labelId });
    if (!dir) continue;
    const parsed = parseGmailMessage(full);
    if (dir !== "saliente" && parsed.automatic) continue;
    const body = stripQuoted(parsed.text);
    const payload = {
      id: parsed.id,
      threadId: parsed.threadId,
      headerId: parsed.headerId,
      from: parsed.from,
      subject: parsed.subject,
      at: parsed.at,
      body: body.slice(0, 20000),
      fullBody: body.trim() === parsed.text.trim() ? null : parsed.text.slice(0, 100000),
      outgoing: dir === "saliente",
      // Solo si es respuesta de un hilo que ya está en el CRM (H-4).
      threadOnly: dir === "hilo",
    };
    const [row] = await withAnon(db, (tx) => tx.execute<{ id: string | null }>(sql`select app.email_ingest(${t.agency_id}::uuid, ${t.email}, ${JSON.stringify(payload)}::jsonb) as id`));
    if (!row?.id) continue;
    count++;
    if (dir === "saliente") continue;
    for (const a of parsed.attachments) {
      try {
        let data: Buffer | null = null;
        if (attachmentStorable(a.mimeType, a.size)) {
          const raw = a.inlineData ?? (a.attachmentId ? (await gmail.attachment(parsed.id, a.attachmentId)).data : null);
          data = raw ? decodeBase64Url(raw) : null;
        }
        await withAnon(db, (tx) =>
          tx.execute(sql`select app.email_attachment_add(${t.agency_id}::uuid, ${row.id}::uuid, ${a.index}, ${attachmentKind(a.mimeType)}, ${a.mimeType.slice(0, 100)}, ${a.fileName}, ${a.size}, ${data})`),
        );
      } catch (err) {
        // Un adjunto que falla no frena la revisión: el correo ya quedó guardado (H-9).
        if (err instanceof GmailError && err.code === "revoked") throw err;
        console.error("adjunto de Gmail no guardado", err instanceof Error ? err.message : err);
      }
    }
  }
  await withAnon(db, (tx) => tx.execute(sql`select app.email_sync_done(${t.agency_id}::uuid, ${t.email}, ${next}, ${labelId}, null)`));
  return count;
}

// ---------------------------------------------------------------------------------------------
// Responder por Gmail (RF-703).

/** ¿La agencia responde los correos por Gmail desde el CRM? (Si no, se abre el programa de correo.) */
export async function gmailReplies(tx: Tx, agencyId: string): Promise<boolean> {
  const a = await emailAccount(tx, agencyId);
  return !!a && a.status !== "desconectada";
}

/**
 * Envía una respuesta ya guardada como mensaje "enviando" y marca el resultado. Devuelve el código
 * del motivo si no salió (queda "No se entregó" con su texto, RF-713).
 */
export async function sendGmailReply(
  tx: Tx,
  agencyId: string,
  msg: { id: string; body: string },
  conv: { id: string; subject: string | null; emailThreadId: string | null; channel: string },
  to: string,
  sign: { advisor: string; agency: string },
  cfg: GmailConfig | null,
  fetchImpl: Fetch = fetch,
  /** SPEC-011: asunto de un hilo nuevo y archivos adjuntos (el PDF de la cotización). */
  extra: { subject?: string | null; attachments?: { filename: string; mimeType: string; data: Uint8Array }[] } = {},
): Promise<string | null> {
  const fail = async (code: string) => {
    await tx.execute(sql`select app.email_outbound_result(${msg.id}::uuid, null, null, null, ${code})`);
    return code;
  };
  if (!cfg) return fail("gmail_sin_configurar");
  const rows = await tx.execute<{ email: string; token_cipher: string }>(sql`select * from app.email_send_token(${agencyId}::uuid)`);
  const acc = rows[0];
  if (!acc) return fail("gmail_sin_conexion");
  // Responde al último correo del hilo para quedar en la misma conversación de Gmail.
  const [last] = conv.emailThreadId
    ? await tx
        .select({ headerId: messages.emailHeaderId })
        .from(messages)
        .where(and(eq(messages.conversationId, conv.id), isNotNull(messages.emailHeaderId)))
        .orderBy(desc(messages.createdAt))
        .limit(1)
    : [];
  const domain = acc.email.split("@")[1] ?? "crm.local";
  const headerId = `<crm.${randomUUID()}@${domain}>`;
  const raw = buildRawEmail({
    from: acc.email,
    fromName: sign.agency,
    to,
    // Un hilo nuevo lleva su propio asunto (SPEC-011); en un hilo de Gmail, "Re: …".
    subject: !conv.emailThreadId && extra.subject ? extra.subject : conv.channel === "correo" ? replySubject(conv.subject, "Tu consulta") : `Tu consulta con ${sign.agency}`,
    body: `${msg.body}${emailSignature(sign.advisor, sign.agency)}`,
    inReplyTo: last?.headerId ?? null,
    messageId: headerId,
    attachments: extra.attachments,
  });
  let sent: { id: string; threadId: string };
  try {
    const access = await refreshAccess(cfg, decryptToken(acc.token_cipher, cfg.tokenKey), fetchImpl);
    sent = await new GmailClient(access, fetchImpl).send(raw, conv.emailThreadId);
  } catch (err) {
    if (err instanceof GmailError) return fail(err.code === "revoked" ? "gmail_sin_conexion" : err.code === "rate_limited" ? "gmail_limite" : "gmail_fallo");
    console.error(err);
    return fail("gmail_fallo");
  }
  try {
    await tx.execute(sql`select app.email_outbound_result(${msg.id}::uuid, ${sent.id}, ${sent.threadId}, ${headerId}, null)`);
  } catch (err) {
    rethrowBusiness(err);
  }
  return null;
}
