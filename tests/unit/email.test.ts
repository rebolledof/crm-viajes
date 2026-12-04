// SPEC-007 parte 2: reglas puras del correo con Gmail (leer, quitar lo citado, filtrar, responder
// en el mismo hilo) y el cifrado del token de Google.
import { describe, expect, it } from "vitest";
import {
  EMAIL_MAX_ATTACHMENT,
  attachmentKind,
  attachmentStorable,
  buildRawEmail,
  decodeBase64Url,
  emailSignature,
  encodeHeader,
  gmailShouldIngest,
  htmlToText,
  parseAddress,
  parseGmailMessage,
  replySubject,
  stripQuoted,
  type GmailMessage,
  type GmailPart,
} from "@/domain/email";
import { GmailClient, GmailError, authUrl, decryptToken, encryptToken, exchangeCode, gmailConfig } from "@/server/gmail-api";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

function gmailMsg(over: { headers?: Record<string, string>; text?: string; html?: string; parts?: GmailPart[]; mime?: string; labels?: string[] } = {}): GmailMessage {
  const headers = Object.entries({ From: "Lucía Gómez <Lucia@Ejemplo.com>", To: "agencia@gmail.com", Subject: "Viaje a Cartagena", "Message-ID": "<abc@mail.gmail.com>", ...over.headers }).map(([name, value]) => ({ name, value }));
  const parts = over.parts ?? [
    ...(over.text !== undefined ? [{ mimeType: "text/plain", body: { data: b64(over.text) } }] : []),
    ...(over.html !== undefined ? [{ mimeType: "text/html", body: { data: b64(over.html) } }] : []),
  ];
  return { id: "m1", threadId: "t1", labelIds: over.labels ?? ["INBOX"], internalDate: "1765000000000", payload: { mimeType: over.mime ?? "multipart/alternative", headers, parts } };
}

describe("leer un correo de Gmail (RF-700)", () => {
  it("remitente, asunto, identificador y texto", () => {
    const p = parseGmailMessage(gmailMsg({ text: "Hola, quiero ir a Cartagena\r\n" }));
    expect(p.from).toEqual({ email: "lucia@ejemplo.com", name: "Lucía Gómez" });
    expect(p.subject).toBe("Viaje a Cartagena");
    expect(p.headerId).toBe("<abc@mail.gmail.com>");
    expect(p.text).toBe("Hola, quiero ir a Cartagena");
    expect(p.automatic).toBe(false);
  });
  it("sin versión de texto usa el HTML y corta la cita de Gmail", () => {
    const p = parseGmailMessage(gmailMsg({ html: "<p>Hola&nbsp;Ana</p><div>Somos 4</div><div class=\"gmail_quote\">El lun… escribió: viejo</div>" }));
    expect(stripQuoted(p.text)).toBe("Hola Ana\nSomos 4");
  });
  it("adjuntos con su tamaño (los grandes quedan en Gmail)", () => {
    const p = parseGmailMessage(
      gmailMsg({
        mime: "multipart/mixed",
        parts: [
          { mimeType: "text/plain", body: { data: b64("Adjunto el pasaporte") } },
          { mimeType: "application/pdf", filename: "pasaporte.pdf", body: { attachmentId: "A1", size: 2_000_000 } },
          { mimeType: "image/jpeg", filename: "foto.jpg", body: { attachmentId: "A2", size: 15 * 1024 * 1024 } },
        ],
      }),
    );
    expect(p.attachments.map((a) => [a.fileName, a.attachmentId, a.size])).toEqual([
      ["pasaporte.pdf", "A1", 2_000_000],
      ["foto.jpg", "A2", 15 * 1024 * 1024],
    ]);
    expect(attachmentStorable("application/pdf", 2_000_000)).toBe(true);
    expect(attachmentStorable("image/jpeg", 15 * 1024 * 1024)).toBe(false);
    expect(attachmentStorable("application/x-msdownload", 1000)).toBe(false);
    expect(attachmentStorable("image/svg+xml", 1000)).toBe(false);
    expect(EMAIL_MAX_ATTACHMENT).toBe(10 * 1024 * 1024);
    expect(attachmentKind("image/png")).toBe("imagen");
    expect(attachmentKind("application/pdf")).toBe("documento");
  });
  it.each([
    [{ "Auto-Submitted": "auto-replied" }],
    [{ Precedence: "bulk" }],
    [{ "List-Id": "<ofertas.aerolinea.com>" }],
    [{ From: "MAILER-DAEMON@googlemail.com" }],
    [{ From: "No Responder <noreply@banco.com>" }],
  ])("automáticos, rebotes y listas no entran (AC-701): %o", (h) => {
    expect(parseGmailMessage(gmailMsg({ text: "x", headers: h })).automatic).toBe(true);
  });
  it("un rebote multipart/report es automático", () => {
    expect(parseGmailMessage(gmailMsg({ mime: "multipart/report", parts: [{ mimeType: "text/plain", body: { data: b64("No se entregó") } }] })).automatic).toBe(true);
  });
  it("direcciones", () => {
    expect(parseAddress('"Pérez, Juan" <JUAN@x.co>')).toEqual({ email: "juan@x.co", name: "Pérez, Juan" });
    expect(parseAddress("juan@x.co")).toEqual({ email: "juan@x.co", name: null });
    expect(parseAddress(null)).toEqual({ email: "", name: null });
  });
});

describe("quitar la parte citada (alcance A.3)", () => {
  it.each([
    ["Perfecto, gracias\n\nEl jue, 4 dic 2026 a las 10:00, Ana <a@x.co> escribió:\n> hola", "Perfecto, gracias"],
    ["Ok\nEl jue, 4 dic 2026 a las 10:00, Ana Pérez\n<a@x.co> escribió:\n> hola", "Ok"],
    ["Sounds good\n\nOn Thu, Dec 4, 2026 at 10:00 AM Ana <a@x.co> wrote:\n> hi", "Sounds good"],
    ["Va\n\n-----Mensaje original-----\nDe: Ana", "Va"],
    ["Listo\n\nDe: Ana <a@x.co>\nEnviado: jueves\nPara: yo", "Listo"],
    ["Sí\n> cita", "Sí"],
  ])("%j", (input, out) => {
    expect(stripQuoted(input)).toBe(out);
  });
  it("si todo es cita, se queda el texto completo", () => {
    expect(stripQuoted("> solo cita")).toBe("> solo cita");
  });
  it("no corta un párrafo que empieza con «El» sin «escribió:»", () => {
    expect(stripQuoted("El hotel me gustó\nEl vuelo no")).toBe("El hotel me gustó\nEl vuelo no");
  });
  it("HTML a texto", () => {
    expect(htmlToText("<style>x{}</style><b>Hola</b><br>mundo &amp; más<blockquote>viejo</blockquote>")).toBe("Hola\nmundo & más\n\n[[CITA]]");
  });
});

describe("qué correos entran (RF-702, decisión 1)", () => {
  const all = { labelOnly: false, crmLabelId: null };
  it("bandeja Principal sí; Promociones, Social, Notificaciones, Spam no", () => {
    expect(gmailShouldIngest(["INBOX", "CATEGORY_PERSONAL", "UNREAD"], all)).toBe("entrante");
    expect(gmailShouldIngest(["INBOX"], all)).toBe("entrante");
    // En otra categoría solo entra si responde un hilo que ya está en el CRM (H-4).
    for (const c of ["CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_UPDATES", "CATEGORY_FORUMS"]) expect(gmailShouldIngest(["INBOX", c], all)).toBe("hilo");
    expect(gmailShouldIngest(["SPAM"], all)).toBeNull();
    expect(gmailShouldIngest(["ARCHIVED"], all)).toBeNull();
  });
  it("lo enviado desde Gmail se marca saliente (RF-704)", () => {
    expect(gmailShouldIngest(["SENT"], all)).toBe("saliente");
    expect(gmailShouldIngest(["SENT", "DRAFT"], all)).toBeNull();
  });
  it("solo con la etiqueta CRM (AC-709)", () => {
    const only = { labelOnly: true, crmLabelId: "Label_7" };
    expect(gmailShouldIngest(["INBOX"], only)).toBe("hilo");
    expect(gmailShouldIngest(["INBOX", "Label_7"], only)).toBe("entrante");
    expect(gmailShouldIngest(["INBOX", "Label_7"], { labelOnly: true, crmLabelId: null })).toBe("hilo");
  });
});

describe("responder en el mismo hilo (RF-703)", () => {
  it("asunto Re: sin repetir y firma asesor · agencia", () => {
    expect(replySubject("Viaje a Cartagena", "x")).toBe("Re: Viaje a Cartagena");
    expect(replySubject("RE: Viaje", "x")).toBe("RE: Viaje");
    expect(replySubject(null, "Tu consulta")).toBe("Re: Tu consulta");
    expect(emailSignature("Ana", "Viajes Sol")).toBe("\n\n--\nAna · Viajes Sol");
  });
  it("correo con In-Reply-To y References, tildes codificadas y sin inyección de encabezados", () => {
    const raw = buildRawEmail({
      from: "agencia@gmail.com",
      fromName: "Viajes Peñón",
      to: "lucia@ejemplo.com",
      subject: "Re: Viaje a Cartagena\r\nBcc: otro@x.co",
      body: "Hola Lucía\nCon gusto",
      inReplyTo: "<abc@mail.gmail.com>",
      messageId: "<crm.1@gmail.com>",
    });
    const text = decodeBase64Url(raw).toString("utf8");
    const [head, body] = text.split("\r\n\r\n");
    expect(head).toContain("From: =?UTF-8?B?");
    expect(head).toContain("To: lucia@ejemplo.com");
    expect(head).toContain("In-Reply-To: <abc@mail.gmail.com>");
    expect(head).toContain("References: <abc@mail.gmail.com>");
    expect(head).toContain("Message-ID: <crm.1@gmail.com>");
    expect(head.split("\r\n").some((l) => l.startsWith("Bcc:"))).toBe(false);
    expect(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8")).toBe("Hola Lucía\r\nCon gusto");
  });
  it("un nombre con comas o paréntesis va entre comillas (H-7)", () => {
    const head = decodeBase64Url(buildRawEmail({ from: "a@x.co", fromName: "Viajes, S.A. (Cali)", to: "b@x.co", subject: "s", body: "b", messageId: "<m@x>" })).toString("utf8");
    expect(head).toContain('From: "Viajes, S.A. (Cali)" <a@x.co>');
  });
  it("rechaza un destinatario con caracteres raros", () => {
    expect(() => buildRawEmail({ from: "a@x.co", to: "b@x.co>, c@y.co", subject: "s", body: "b", messageId: "<m@x>" })).toThrow();
  });
  it("encabezados ASCII sin codificar", () => {
    expect(encodeHeader("Hola")).toBe("Hola");
    expect(encodeHeader("Sí")).toMatch(/^=\?UTF-8\?B\?/);
  });
});

describe("token de Google y API (RF-711, AC-727)", () => {
  const key = "k".repeat(40);
  it("cifrado AES-GCM: no contiene el token y otra clave no lo abre", () => {
    const c = encryptToken("1//refresh-secreto", key);
    expect(c).not.toContain("refresh-secreto");
    expect(c.startsWith("v1.")).toBe(true);
    expect(encryptToken("1//refresh-secreto", key)).not.toBe(c);
    expect(decryptToken(c, key)).toBe("1//refresh-secreto");
    expect(() => decryptToken(c, "otra".repeat(10))).toThrow(GmailError);
  });
  it("configuración incompleta o clave corta = sin configurar", () => {
    expect(gmailConfig({ GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b", GMAIL_TOKEN_KEY: "corta" })).toBeNull();
    expect(gmailConfig({ GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b", GMAIL_TOKEN_KEY: key })).toEqual({ clientId: "a", clientSecret: "b", tokenKey: key });
  });
  it("pide acceso sin conexión, leer y enviar", () => {
    const u = new URL(authUrl({ clientId: "cid", clientSecret: "s", tokenKey: key }, "https://crm.x/api/gmail/callback", "st"));
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("prompt")).toBe("consent");
    expect(u.searchParams.get("scope")).toContain("gmail.readonly");
    expect(u.searchParams.get("scope")).toContain("gmail.send");
    expect(u.searchParams.get("state")).toBe("st");
  });
  it("detecta permisos incompletos", async () => {
    const f = (async () => new Response(JSON.stringify({ access_token: "a", refresh_token: "r", scope: "https://www.googleapis.com/auth/gmail.readonly" }))) as typeof fetch;
    expect((await exchangeCode({ clientId: "c", clientSecret: "s", tokenKey: key }, "code", "u", f)).scopesOk).toBe(false);
  });
  it("traduce las respuestas de Google", async () => {
    const reply = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
    await expect(new GmailClient("a", reply(401)).profile()).rejects.toMatchObject({ code: "revoked" });
    await expect(new GmailClient("a", reply(404)).history("1")).rejects.toMatchObject({ code: "history_expired" });
    await expect(new GmailClient("a", reply(404)).message("x")).rejects.toMatchObject({ code: "not_found" });
    await expect(new GmailClient("a", reply(429)).profile()).rejects.toMatchObject({ code: "rate_limited" });
    await expect(new GmailClient("a", reply(403, { error: { status: "RESOURCE_EXHAUSTED" } })).profile()).rejects.toMatchObject({ code: "rate_limited" });
    await expect(new GmailClient("a", reply(500)).profile()).rejects.toMatchObject({ code: "failed" });
    // H-5: la API sin activar no es "permiso quitado"; permisos que faltan sí.
    await expect(new GmailClient("a", reply(403, { error: { status: "PERMISSION_DENIED", message: "Gmail API has not been used in project" } })).profile()).rejects.toMatchObject({ code: "config" });
    await expect(new GmailClient("a", reply(403, { error: { status: "PERMISSION_DENIED", message: "Request had insufficient authentication scopes." } })).profile()).rejects.toMatchObject({ code: "revoked" });
  });
  it("un ID, secreto o dirección de vuelta equivocados son de configuración, no permiso quitado (H-5)", async () => {
    const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
    const c = { clientId: "c", clientSecret: "s", tokenKey: key };
    await expect(exchangeCode(c, "x", "u", reply(401, { error: "invalid_client" }))).rejects.toMatchObject({ code: "config" });
    await expect(exchangeCode(c, "x", "u", reply(400, { error: "redirect_uri_mismatch" }))).rejects.toMatchObject({ code: "config" });
    await expect(exchangeCode(c, "x", "u", reply(400, { error: "invalid_grant" }))).rejects.toMatchObject({ code: "revoked" });
  });
});
