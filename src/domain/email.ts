// SPEC-007 parte 2 · Correo con Gmail: reglas puras. Leer un correo de la API de Gmail (formato
// "full"), quitar la parte citada, decidir si entra a la bandeja y armar la respuesta en el mismo
// hilo (RFC 5322) para enviarla por la API.

/** Partes del formato "full" de la API de Gmail que se usan. */
export type GmailPart = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
};
export type GmailMessage = { id: string; threadId: string; labelIds?: string[]; internalDate?: string; payload?: GmailPart };

export type ParsedAttachment = { index: number; attachmentId: string | null; inlineData: string | null; fileName: string; mimeType: string; size: number };
export type ParsedEmail = {
  id: string;
  threadId: string;
  from: { email: string; name: string | null };
  to: string[];
  subject: string | null;
  headerId: string | null;
  references: string | null;
  at: number;
  text: string;
  attachments: ParsedAttachment[];
  /** Respuesta automática, rebote o lista de correo: no entra (RF-702). */
  automatic: boolean;
};

/** Máximo que se guarda de un adjunto; uno más grande queda como "ábrelo en Gmail". */
export const EMAIL_MAX_ATTACHMENT = 10 * 1024 * 1024;

const header = (p: GmailPart | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? null;

export function decodeBase64Url(data: string): Buffer {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

/** "Lucía Gómez <lucia@ejemplo.com>" → correo y nombre. */
export function parseAddress(raw: string | null): { email: string; name: string | null } {
  if (!raw) return { email: "", name: null };
  const m = /^\s*(?:"?([^"<]*?)"?\s*)?<([^>]+)>\s*$/.exec(raw);
  const email = (m ? m[2] : raw).trim().toLowerCase();
  const name = m?.[1]?.trim().replace(/\\"/g, '"') || null;
  return { email, name: name && name.toLowerCase() !== email ? name : null };
}

function addresses(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((a) => parseAddress(a).email)
    .filter(Boolean);
}

/** Texto simple a partir de HTML (cuando el correo no trae versión de texto). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<div[^>]*class="?gmail_quote[\s\S]*$/i, "\n\n[[CITA]]")
    .replace(/<blockquote[\s\S]*$/i, "\n\n[[CITA]]")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Lo nuevo del correo, sin la parte citada de los anteriores (alcance A.3): corta en "El … escribió:",
 * "On … wrote:", "-----Mensaje original-----", "De: … Enviado:" o líneas que empiezan con ">".
 */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() === "[[CITA]]") break;
    if (/^\s*>/.test(l)) break;
    if (/^-{2,}\s*(mensaje original|original message|forwarded message|mensaje reenviado)/i.test(l.trim())) break;
    // "El jue, 4 dic 2026 a las 10:00, Lucía <…> escribió:" (a veces partido en dos líneas).
    const intro = /^(el|on)\s.{3,200}(escribió|wrote)\s*:\s*$/i;
    if (intro.test(l.trim()) || (/^(el|on)\s/i.test(l.trim()) && intro.test(`${l.trim()} ${(lines[i + 1] ?? "").trim()}`))) break;
    if (/^(de|from)\s*:\s.+/i.test(l.trim()) && /^(enviado|sent|fecha|date)\s*:/i.test((lines[i + 1] ?? "").trim())) break;
    out.push(l);
  }
  const body = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return body || text.replace(/\[\[CITA\]\]/g, "").trim();
}

/** Lee un mensaje de Gmail: remitente, asunto, texto, adjuntos y si es automático. */
export function parseGmailMessage(m: GmailMessage): ParsedEmail {
  const p = m.payload;
  let plain: string | null = null;
  let html: string | null = null;
  const attachments: ParsedAttachment[] = [];
  let reportType = false;
  const walk = (part: GmailPart | undefined) => {
    if (!part) return;
    const mime = (part.mimeType ?? "").toLowerCase();
    if (mime === "multipart/report") reportType = true;
    const disposition = (header(part, "Content-Disposition") ?? "").toLowerCase();
    if (part.filename || part.body?.attachmentId || disposition.startsWith("attachment")) {
      if (part.filename) {
        attachments.push({
          index: attachments.length,
          attachmentId: part.body?.attachmentId ?? null,
          inlineData: part.body?.attachmentId ? null : (part.body?.data ?? null),
          fileName: part.filename.slice(0, 200),
          mimeType: mime.split(";")[0] || "application/octet-stream",
          size: part.body?.size ?? 0,
        });
        return;
      }
    }
    if (mime === "text/plain" && plain === null && part.body?.data) plain = decodeBase64Url(part.body.data).toString("utf8");
    else if (mime === "text/html" && html === null && part.body?.data) html = decodeBase64Url(part.body.data).toString("utf8");
    for (const c of part.parts ?? []) walk(c);
  };
  walk(p);
  const text = (plain ?? (html ? htmlToText(html) : "")).replace(/\r\n/g, "\n").trim();
  const from = parseAddress(header(p, "From"));
  const auto = (header(p, "Auto-Submitted") ?? "no").toLowerCase();
  const precedence = (header(p, "Precedence") ?? "").toLowerCase();
  const automatic =
    reportType ||
    (auto !== "no" && auto !== "") ||
    ["bulk", "junk", "list", "auto_reply"].includes(precedence) ||
    !!header(p, "List-Id") ||
    !!header(p, "X-Autoreply") ||
    /^(mailer-daemon|postmaster|no-?reply|noreply)@/i.test(from.email);
  return {
    id: m.id,
    threadId: m.threadId,
    from,
    to: addresses(header(p, "To")),
    subject: header(p, "Subject"),
    headerId: header(p, "Message-ID") ?? header(p, "Message-Id"),
    references: header(p, "References"),
    at: Number(m.internalDate ?? Date.now()),
    text,
    attachments,
    automatic,
  };
}

/**
 * Solo la bandeja Principal (no Promociones, Social, Notificaciones, Foros ni Spam), y con la etiqueta
 * CRM si se pidió. "hilo": no entra como conversación nueva, pero sí si es la respuesta de un hilo que
 * ya está en el CRM (Gmail a veces la clasifica en otra categoría o sin la etiqueta; prueba
 * independiente, H-4).
 */
export function gmailShouldIngest(labelIds: string[] | undefined, opts: { labelOnly: boolean; crmLabelId: string | null }): "entrante" | "hilo" | "saliente" | null {
  const labels = new Set(labelIds ?? []);
  if (labels.has("SPAM") || labels.has("TRASH") || labels.has("DRAFT")) return null;
  if (labels.has("SENT")) return "saliente";
  if (!labels.has("INBOX")) return null;
  if (["CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_UPDATES", "CATEGORY_FORUMS"].some((c) => labels.has(c))) return "hilo";
  if (opts.labelOnly && (!opts.crmLabelId || !labels.has(opts.crmLabelId))) return "hilo";
  return "entrante";
}

/** Tipo de archivo del CRM según el MIME. */
export function attachmentKind(mime: string): "imagen" | "audio" | "video" | "documento" {
  if (mime.startsWith("image/")) return "imagen";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  return "documento";
}

/** Tipos que se guardan en el CRM (PDF, imágenes, Word, Excel, audio y video); el resto, "ábrelo en Gmail". */
export function attachmentStorable(mime: string, size: number): boolean {
  if (size > EMAIL_MAX_ATTACHMENT) return false;
  return /^(image\/(jpeg|png|gif|webp|heic)|application\/pdf|audio\/|video\/mp4|application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)|vnd\.ms-excel|vnd\.ms-powerpoint)|text\/(plain|csv))/.test(mime);
}

/** "Re: Viaje a Cartagena" sin repetir "Re:". */
export function replySubject(subject: string | null, fallback: string): string {
  const s = (subject ?? "").trim() || fallback;
  return /^(re|rv|fw|fwd)\s*:/i.test(s) ? s : `Re: ${s}`;
}

/** Firma de texto del asesor (decisión 4). */
export function emailSignature(advisor: string, agency: string): string {
  return `\n\n--\n${advisor} · ${agency}`;
}

/** Encabezado con tildes en UTF-8 (RFC 2047) solo cuando hace falta. */
export function encodeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

function encodeAddress(email: string, name?: string | null): string {
  if (!/^[^@\s<>,"]+@[^@\s<>,"]+$/.test(email)) throw new Error("bad_address");
  if (!name) return email;
  const clean = name.replace(/["\\]/g, "").replace(/[\r\n]+/g, " ").trim();
  const enc = encodeHeader(clean);
  // "Viajes, S.A. (Cali)" va entre comillas para no partirse en dos direcciones (H-7).
  return `${enc === clean && /[,.;:()<>@[\]]/.test(clean) ? `"${clean}"` : enc} <${email}>`;
}

/**
 * Correo listo para users.messages.send (campo raw, base64url). Con In-Reply-To y References
 * queda en el mismo hilo en Gmail y en el correo del cliente (RF-703).
 */
export function buildRawEmail(input: {
  from: string;
  fromName?: string | null;
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
  references?: string | null;
  messageId: string;
  /** SPEC-011: archivos adjuntos (el PDF de la cotización). */
  attachments?: { filename: string; mimeType: string; data: Uint8Array }[];
}): string {
  const hdr = (v: string | null | undefined) => (v ? v.replace(/[\r\n]+/g, " ").trim().slice(0, 1800) : null);
  const lines = [
    `From: ${encodeAddress(input.from, input.fromName)}`,
    `To: ${encodeAddress(input.to)}`,
    `Subject: ${encodeHeader(input.subject)}`,
    `Message-ID: ${input.messageId}`,
    input.inReplyTo ? `In-Reply-To: ${hdr(input.inReplyTo)}` : null,
    input.inReplyTo || input.references ? `References: ${hdr([input.references, input.inReplyTo].filter(Boolean).join(" "))}` : null,
    "MIME-Version: 1.0",
  ].filter((l): l is string => !!l);
  const b64 = (data: Buffer) => data.toString("base64").replace(/.{76}/g, "$&\r\n");
  const body = b64(Buffer.from(input.body.replace(/\r?\n/g, "\r\n"), "utf8"));
  const textPart = ["Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64"];
  const files = input.attachments ?? [];
  if (!files.length) return Buffer.from(`${[...lines, ...textPart].join("\r\n")}\r\n\r\n${body}`, "utf8").toString("base64url");
  // Con adjuntos: multipart/mixed con el texto primero y cada archivo en base64.
  // Ninguna línea en base64 contiene "_" ni empieza con "--": el separador no puede chocar con el contenido.
  const boundary = "=_crm_mixed_part_=";
  const parts = [
    `--${boundary}\r\n${textPart.join("\r\n")}\r\n\r\n${body}`,
    ...files.map((f) => {
      const name = attachmentName(f.filename);
      if (!/^[a-z]+\/[a-z0-9.+-]+$/i.test(f.mimeType)) throw new Error("bad_mime");
      return [
        `--${boundary}`,
        `Content-Type: ${f.mimeType}; name="${name}"`,
        `Content-Disposition: attachment; filename="${name}"`,
        "Content-Transfer-Encoding: base64",
        "",
        b64(Buffer.from(f.data)),
      ].join("\r\n");
    }),
  ];
  return Buffer.from(`${[...lines, `Content-Type: multipart/mixed; boundary="${boundary}"`].join("\r\n")}\r\n\r\n${parts.join("\r\n")}\r\n--${boundary}--\r\n`, "utf8").toString("base64url");
}

/** Nombre de archivo seguro para el encabezado: sin comillas, saltos ni rutas; tildes en RFC 2047. */
function attachmentName(filename: string): string {
  const clean = filename.replace(/[\r\n"\\/]+/g, "").trim().slice(0, 120) || "archivo";
  return encodeHeader(clean);
}
