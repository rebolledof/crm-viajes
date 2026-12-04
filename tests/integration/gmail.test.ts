// SPEC-007 parte 2 · Correo con Gmail contra PostgreSQL real y un Gmail falso: conectar, revisar,
// filtrar, responder en el mismo hilo, respuestas escritas en Gmail, adjuntos, conexión perdida,
// etiqueta CRM, permisos, aislamiento y token cifrado (AC-700 a AC-709, AC-725 a AC-727).
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { withAnon, type SessionUser } from "../../src/db/client";
import { contacts, conversations, emailAccounts, messageAttachments, messages } from "../../src/db/schema";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { createContact } from "../../src/server/contacts";
import { connectGmail, disconnectGmail, emailAccount, emailDeps, gmailReplies, setLabelOnly, syncEmail } from "../../src/server/email";
import { AppError, pgError } from "../../src/server/errors";
import { encryptToken, type GmailConfig } from "../../src/server/gmail-api";
import { createConversationOpportunity, getConversation, listConversations, replyConversation, retryWhatsAppMessage } from "../../src/server/inbox";
import { attachmentFile, contactDocuments } from "../../src/server/whatsapp";
import { FakeGoogle, type FakeMailbox } from "./fake-gmail";
import { as, createUser, testDb } from "./helpers";

const t = testDb();
afterAll(() => t.close());

const cfg: GmailConfig = { clientId: "cliente-prueba", clientSecret: "secreto-prueba", tokenKey: "clave-de-cifrado-de-prueba-0123456789" };
let google = new FakeGoogle();
beforeEach(() => {
  google = new FakeGoogle();
  emailDeps.fetch = google.fetch;
  emailDeps.config = () => cfg;
});

type Agency = { id: string; admin: SessionUser; ana: SessionUser; lectura: SessionUser; box: FakeMailbox };

async function newAgency(name: string, connect = true): Promise<Agency> {
  const admin = await createUser(t.admin, "adm");
  const ana = await createUser(t.admin, "ana.perez");
  const lectura = await createUser(t.admin, "lec");
  const id = await as(t.db, admin, (tx) => createAgency(tx, `${name} ${admin.id.slice(0, 6)}`));
  for (const [who, role] of [[ana, "asesor"], [lectura, "lectura"]] as const) {
    const inv = await as(t.db, admin, (tx) => createInvitation(tx, { userId: admin.id, agencyId: id, email: who.email, role, now: new Date() }));
    await as(t.db, who, (tx) => acceptInvitation(tx, inv.token));
  }
  const box = google.box(`agencia.${id.slice(0, 8)}@gmail.com`);
  const a = { id, admin, ana, lectura, box };
  if (connect) await connect_(a);
  return a;
}

async function connect_(a: Agency) {
  await as(t.db, a.admin, (tx) => connectGmail(tx, a.admin.id, a.id, cfg, { email: a.box.email, refreshToken: a.box.refreshToken, historyId: String(a.box.historyId) }));
}

const sync = (a: Agency) => syncEmail(t.db, cfg, { agencyId: a.id, fetchImpl: google.fetch });
const convsOf = (a: Agency) => t.db.select().from(conversations).where(and(eq(conversations.agencyId, a.id), eq(conversations.channel, "correo")));
const msgs = (convId: string) => t.db.select().from(messages).where(eq(messages.conversationId, convId)).orderBy(messages.createdAt, messages.id);
const conv = async (id: string) => (await t.db.select().from(conversations).where(eq(conversations.id, id)))[0];

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

const lucia = "Lucía Gómez <lucia@ejemplo.com>";

describe("recibir correos (AC-700 a AC-702)", () => {
  it("AC-700: un correo nuevo crea el cliente y la conversación con su asunto, sin la parte citada", async () => {
    const a = await newAgency("Correo recibe");
    a.box.deliver({ from: lucia, subject: "Viaje a Cartagena", text: "Hola, somos 4 adultos en enero.\n\nEl jue, 4 dic 2026 a las 9:00, Agencia <x@gmail.com> escribió:\n> Hola" });
    const r = await sync(a);
    expect(r).toMatchObject({ accounts: 1, ingested: 1, errors: [] });
    const [c] = await convsOf(a);
    expect(c).toMatchObject({ subject: "Viaje a Cartagena", writtenEmail: "lucia@ejemplo.com", writtenName: "Lucía Gómez", status: "abierta" });
    const [contact] = await t.db.select().from(contacts).where(eq(contacts.id, c.contactId));
    expect(contact).toMatchObject({ fullName: "Lucía Gómez", source: "Correo" });
    const [m] = await msgs(c.id);
    expect(m).toMatchObject({ direction: "entrante", via: "correo", body: "Hola, somos 4 adultos en enero." });
    expect(m.fullBody).toContain("escribió:");
    // Aparece en la bandeja del equipo, con su asunto.
    const rows = await as(t.db, a.admin, (tx) => listConversations(tx, a.admin.id, a.id, { filter: "todas", q: "", now: new Date() }));
    expect(rows.some((r) => r.id === c.id)).toBe(true);
  });

  it("AC-702: revisar dos veces no repite el mensaje", async () => {
    const a = await newAgency("Correo doble");
    a.box.deliver({ from: lucia, subject: "Hola", text: "Una vez" });
    await sync(a);
    // Se fuerza a leer otra vez desde el principio.
    await t.admin`update public.email_accounts set history_id = '1' where agency_id = ${a.id}`;
    await sync(a);
    const [c] = await convsOf(a);
    expect(await msgs(c.id)).toHaveLength(1);
  });

  it("AC-701: Promociones, un correo de ayer, un rebote, un aviso automático y el spam no entran", async () => {
    const a = await newAgency("Correo filtros");
    a.box.deliver({ from: "Ofertas <ofertas@aerolinea.com>", text: "50% off", labels: ["INBOX", "CATEGORY_PROMOTIONS"] });
    a.box.deliver({ from: lucia, text: "De ayer", at: Date.now() - 24 * 3600_000 });
    a.box.deliver({ from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", text: "No se entregó" });
    a.box.deliver({ from: lucia, text: "Estoy de vacaciones", headers: { "Auto-Submitted": "auto-replied" } });
    a.box.deliver({ from: "x@spam.com", text: "Gana", labels: ["SPAM"] });
    const r = await sync(a);
    expect(r.ingested).toBe(0);
    expect(await convsOf(a)).toHaveLength(0);
  });

  it("la primera revisión de una cuenta sin punto de lectura empieza desde ahora", async () => {
    const a = await newAgency("Correo primera");
    a.box.deliver({ from: lucia, text: "Antes" });
    await t.admin`update public.email_accounts set history_id = null where agency_id = ${a.id}`;
    expect((await sync(a)).ingested).toBe(0);
    a.box.deliver({ from: lucia, text: "Después" });
    expect((await sync(a)).ingested).toBe(1);
  });

  it("si el punto de lectura venció, busca los correos desde la última revisión", async () => {
    const a = await newAgency("Correo vencido");
    await sync(a);
    a.box.historyExpired = true;
    a.box.deliver({ from: lucia, text: "Sigo interesada" });
    expect((await sync(a)).ingested).toBe(1);
  });

  it("H-1: con más de 200 correos nuevos, el resto entra en la revisión siguiente", async () => {
    const a = await newAgency("Correo muchos");
    for (let i = 0; i < 250; i++) a.box.deliver({ from: `Cliente ${i} <c${i}@ejemplo.com>`, subject: `Consulta ${i}`, text: "Hola" });
    expect((await sync(a)).ingested).toBe(200);
    expect((await sync(a)).ingested).toBe(50);
    expect(await convsOf(a)).toHaveLength(250);
  });

  it("H-1: si el punto de lectura venció, pagina la búsqueda (más de 100 correos)", async () => {
    const a = await newAgency("Correo vencido muchos");
    await sync(a);
    a.box.historyExpired = true;
    for (let i = 0; i < 130; i++) a.box.deliver({ from: `Cliente ${i} <v${i}@ejemplo.com>`, text: "Hola" });
    expect((await sync(a)).ingested).toBe(130);
  });

  it("H-2: dos revisiones a la vez no fallan ni repiten mensajes", async () => {
    const a = await newAgency("Correo a la vez");
    for (let i = 0; i < 5; i++) a.box.deliver({ from: `Cliente ${i} <p${i}@ejemplo.com>`, text: "Hola" });
    const [r1, r2] = await Promise.all([sync(a), sync(a)]);
    expect([...r1.errors, ...r2.errors]).toEqual([]);
    expect(r1.ingested + r2.ingested).toBe(5);
    expect(await convsOf(a)).toHaveLength(5);
  });

  it("H-4: la respuesta de un hilo del CRM entra aunque Gmail la ponga en otra categoría; un correo nuevo ahí no", async () => {
    const a = await newAgency("Correo categoría");
    const first = a.box.deliver({ from: lucia, subject: "Viaje", text: "Hola" });
    await sync(a);
    a.box.deliver({ from: lucia, text: "Te mando los datos", threadId: a.box.threadOf(first), labels: ["INBOX", "CATEGORY_UPDATES"] });
    a.box.deliver({ from: "Otro <otro@ejemplo.com>", text: "Promo", labels: ["INBOX", "CATEGORY_UPDATES"] });
    expect((await sync(a)).ingested).toBe(1);
    const [c] = await convsOf(a);
    expect((await msgs(c.id)).at(-1)?.body).toBe("Te mando los datos");
  });

  it("al abrir la bandeja no se revisa si se hizo hace menos de 30 segundos", async () => {
    const a = await newAgency("Correo reciente");
    await sync(a);
    const before = google.calls;
    const r = await syncEmail(t.db, cfg, { agencyId: a.id, minAgeMs: 30_000, fetchImpl: google.fetch });
    expect(r.accounts).toBe(0);
    expect(google.calls).toBe(before);
  });
});

describe("responder en el mismo hilo (AC-703 a AC-705)", () => {
  it("AC-703, AC-704, AC-705: Ana responde, Lucía contesta, Felipe responde desde Gmail", async () => {
    const a = await newAgency("Correo responde");
    const first = a.box.deliver({ from: lucia, subject: "Viaje a Cartagena", text: "Hola" });
    await sync(a);
    const [c] = await convsOf(a);
    expect(await as(t.db, a.ana, (tx) => gmailReplies(tx, a.id))).toBe(true);

    const r = await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, c.id, { body: "Hola Lucía, con gusto", via: "correo" }));
    expect(r).toMatchObject({ link: null, failed: null });
    expect(a.box.sent).toHaveLength(1);
    const sent = a.box.sent[0];
    expect(sent.threadId).toBe(a.box.threadOf(first));
    expect(sent.text).toContain(`In-Reply-To: ${a.box.headerOf(first)}`);
    expect(sent.text).toContain("Subject: Re: Viaje a Cartagena");
    expect(sent.text).toContain("To: lucia@ejemplo.com");
    expect(sent.text).toContain(`From: `);
    const bodyText = Buffer.from(sent.text.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString("utf8");
    expect(bodyText).toMatch(/^Hola Lucía, con gusto\r\n\r\n--\r\n.+ · Correo responde/);
    let all = await msgs(c.id);
    expect(all[1]).toMatchObject({ direction: "saliente", via: "correo", authorId: a.ana.id, deliveryStatus: "enviado", sentFrom: "crm", body: "Hola Lucía, con gusto" });
    expect(all[1].externalId).toBeTruthy();
    expect((await conv(c.id)).status).toBe("pendiente");
    expect((await conv(c.id)).assigneeId).toBe(a.ana.id);

    // La revisión siguiente ve en Gmail el correo que envió el CRM: no lo repite.
    expect((await sync(a)).ingested).toBe(0);

    // AC-704: Lucía responde en el mismo hilo.
    a.box.deliver({ from: lucia, subject: "Re: Viaje a Cartagena", text: "¡Perfecto!\n\nEl jue… Agencia escribió:\n> Hola Lucía", threadId: a.box.threadOf(first) });
    await sync(a);
    expect(await convsOf(a)).toHaveLength(1);
    expect((await conv(c.id)).status).toBe("abierta");

    // AC-705: alguien responde el hilo desde la app de Gmail.
    a.box.deliver({ from: `Agencia <${a.box.email}>`, subject: "Re: Viaje a Cartagena", text: "Te llamo en 5 minutos", threadId: a.box.threadOf(first), labels: ["SENT"] });
    await sync(a);
    all = await msgs(c.id);
    expect(all.at(-1)).toMatchObject({ direction: "saliente", sentFrom: "gmail", body: "Te llamo en 5 minutos", authorId: null });
    expect((await conv(c.id)).status).toBe("pendiente");
    const d = await as(t.db, a.ana, (tx) => getConversation(tx, a.ana.id, a.id, c.id));
    expect(d.messages.at(-1)?.sentFrom).toBe("gmail");
  });

  it("H-2: si la revisión trae el correo que envió el CRM antes de confirmar el envío, no queda repetido", async () => {
    const a = await newAgency("Correo carrera envío");
    a.box.deliver({ from: lucia, subject: "Viaje", text: "Hola" });
    await sync(a);
    const [c] = await convsOf(a);
    // Mientras Google acepta el envío, otra revisión ve en Gmail la copia enviada.
    const real = emailDeps.fetch;
    let other: Promise<unknown> | null = null;
    emailDeps.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await real(input, init);
      if (String(input).includes("/messages/send")) {
        const sent = (await res.clone().json()) as { id: string };
        const box = a.box;
        // Simula que el CRM no puso su propio Message-ID (Gmail a veces lo cambia).
        box.messages.get(sent.id)!.payload!.headers = [{ name: "From", value: box.email }, { name: "Message-ID", value: `<${sent.id}@mail.gmail.com>` }];
        other = sync(a);
        await new Promise((r) => setTimeout(r, 200));
      }
      return res;
    }) as typeof fetch;
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, c.id, { body: "Hola Lucía", via: "correo" }));
    expect(await other).toMatchObject({ errors: [] });
    const all = await msgs(c.id);
    expect(all.filter((m) => m.direction === "saliente")).toHaveLength(1);
    expect(all.at(-1)).toMatchObject({ authorId: a.ana.id, deliveryStatus: "enviado", sentFrom: "crm" });
  });

  it("un correo enviado desde Gmail en un hilo que no está en el CRM no entra", async () => {
    const a = await newAgency("Correo enviado suelto");
    a.box.deliver({ from: a.box.email, text: "Correo personal", labels: ["SENT"] });
    expect((await sync(a)).ingested).toBe(0);
  });

  it("un mensaje del formulario se responde por Gmail y la conversación queda atada al hilo", async () => {
    const a = await newAgency("Correo desde formulario");
    const contactId = await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "Tomás", phones: [], emails: ["tomas@example.com"] }));
    const [c] = await t.admin<{ id: string }[]>`insert into public.conversations (agency_id, contact_id, channel, subject) values (${a.id}, ${contactId}, 'formulario', 'Formulario web') returning id`;
    await t.admin`insert into public.messages (agency_id, conversation_id, direction, via, body) values (${a.id}, ${c.id}, 'entrante', 'formulario', 'Quiero ir a Cusco')`;
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, c.id, { body: "Hola Tomás", via: "correo" }));
    expect(a.box.sent[0].text).toContain("To: tomas@example.com");
    const tc = await conv(c.id);
    expect(tc.emailThreadId).toBeTruthy();
    // Su respuesta por correo entra en la misma conversación.
    a.box.deliver({ from: "Tomás <tomas@example.com>", text: "Gracias", threadId: tc.emailThreadId! });
    await sync(a);
    expect((await msgs(c.id)).at(-1)).toMatchObject({ direction: "entrante", via: "correo", body: "Gracias" });
  });

  it("sin Gmail conectado, responder por correo sigue abriendo el programa de correo", async () => {
    const a = await newAgency("Correo sin Gmail", false);
    const contactId = await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "Tomás", phones: [], emails: ["tomas2@example.com"] }));
    const [c] = await t.admin<{ id: string }[]>`insert into public.conversations (agency_id, contact_id, channel, subject) values (${a.id}, ${contactId}, 'formulario', 'Formulario web') returning id`;
    const r = await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, c.id, { body: "Hola", via: "correo" }));
    expect(r.link).toMatch(/^mailto:/);
    expect(a.box.sent).toHaveLength(0);
  });
});

describe("adjuntos (AC-706)", () => {
  it("el PDF se guarda y se ve en Documentos; la foto de 15 MB queda en Gmail; otra agencia no lo abre", async () => {
    const a = await newAgency("Correo adjuntos");
    const b = await newAgency("Correo adjuntos B");
    const pdf = Buffer.from("%PDF-1.4 pasaporte");
    a.box.deliver({
      from: lucia,
      text: "Adjunto pasaporte y foto",
      attachments: [
        { name: "pasaporte.pdf", mime: "application/pdf", size: 2_000_000, data: pdf },
        { name: "foto.jpg", mime: "image/jpeg", size: 15 * 1024 * 1024 },
      ],
    });
    await sync(a);
    const [c] = await convsOf(a);
    const files = await t.db.select().from(messageAttachments).where(eq(messageAttachments.agencyId, a.id)).orderBy(messageAttachments.fileName);
    expect(files.map((f) => [f.fileName, f.kind, f.sizeBytes, f.data ? "guardado" : "en Gmail"])).toEqual([
      ["foto.jpg", "imagen", 15 * 1024 * 1024, "en Gmail"],
      ["pasaporte.pdf", "documento", 2_000_000, "guardado"],
    ]);
    const pdfRow = files.find((f) => f.fileName === "pasaporte.pdf")!;
    const docs = await as(t.db, a.ana, (tx) => contactDocuments(tx, a.ana.id, a.id, c.contactId));
    expect(docs.map((d) => d.fileName)).toContain("pasaporte.pdf");
    const file = await as(t.db, a.ana, (tx) => attachmentFile(tx, a.ana.id, a.id, pdfRow.id));
    expect(Buffer.from(file.data).toString()).toBe(pdf.toString());
    await expectCode(as(t.db, b.ana, (tx) => attachmentFile(tx, b.ana.id, b.id, pdfRow.id)), "not_found");
    await expectCode(as(t.db, b.ana, (tx) => attachmentFile(tx, b.ana.id, a.id, pdfRow.id)), "not_found");
    const d = await as(t.db, a.ana, (tx) => getConversation(tx, a.ana.id, a.id, c.id));
    expect(d.attachments.map((x) => [x.fileName, x.available]).sort()).toEqual([
      ["foto.jpg", false],
      ["pasaporte.pdf", true],
    ]);
  });
});

describe("misma persona (AC-707)", () => {
  it("un correo de un cliente existente firmado con otro nombre queda «¿Es la misma persona?»", async () => {
    const a = await newAgency("Correo identidad");
    const andres = await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "Andrés Pérez", phones: [], emails: ["andres@ejemplo.com"] }));
    a.box.deliver({ from: "Laura Gómez <andres@ejemplo.com>", text: "Hola" });
    a.box.deliver({ from: "Andrés Pérez <andres@ejemplo.com>", subject: "Otro tema", text: "Hola de nuevo" });
    await sync(a);
    const cs = await convsOf(a);
    expect(cs.every((c) => c.contactId === andres)).toBe(true);
    expect(cs.find((c) => c.writtenName === "Laura Gómez")).toMatchObject({ matchedBy: "correo", identityStatus: "por_confirmar" });
    expect(cs.find((c) => c.writtenName === "Andrés Pérez")?.identityStatus).not.toBe("por_confirmar");
  });
});

describe("conexión perdida (AC-708) y reintento", () => {
  it("si se quitó el permiso, la cuenta queda sin conexión y la respuesta «No se entregó» con su texto", async () => {
    const a = await newAgency("Correo revocado");
    a.box.deliver({ from: lucia, text: "Hola" });
    await sync(a);
    const [c] = await convsOf(a);
    a.box.revoked = true;
    const r = await sync(a);
    expect(r.errors).toEqual(["token_revocado"]);
    expect(await as(t.db, a.admin, (tx) => emailAccount(tx, a.id))).toMatchObject({ status: "sin_conexion", lastError: "token_revocado" });
    // Ya no se intenta revisar una cuenta sin conexión.
    expect((await sync(a)).accounts).toBe(0);

    const reply = await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, c.id, { body: "¿Sigues interesada?", via: "correo" }));
    expect(reply.failed).toBe("gmail_sin_conexion");
    const failed = (await msgs(c.id)).at(-1)!;
    expect(failed).toMatchObject({ deliveryStatus: "fallido", deliveryError: "gmail_sin_conexion", body: "¿Sigues interesada?" });

    // El administrador vuelve a conectar (la misma cuenta conserva su punto de lectura) y se reintenta.
    a.box.revoked = false;
    await connect_(a);
    expect(await as(t.db, a.admin, (tx) => emailAccount(tx, a.id))).toMatchObject({ status: "funcionando", lastError: null });
    const retry = await as(t.db, a.ana, (tx) => retryWhatsAppMessage(tx, a.ana.id, a.id, failed.id));
    expect(retry.failed).toBeNull();
    expect(a.box.sent.at(-1)?.text).toContain("To: lucia@ejemplo.com");
    expect((await msgs(c.id)).at(-1)).toMatchObject({ deliveryStatus: "enviado", body: "¿Sigues interesada?" });
  });

  it("H-3: una respuesta que no salió no marca hechas las tareas del viaje", async () => {
    const a = await newAgency("Correo tarea");
    a.box.deliver({ from: lucia, text: "Hola" });
    await sync(a);
    const [c] = await convsOf(a);
    const opportunityId = await as(t.db, a.ana, (tx) => createConversationOpportunity(tx, a.ana.id, a.id, c.id));
    const openSaludo = () =>
      t.admin<{ n: number }[]>`select count(*)::int as n from public.tasks k join public.followup_steps s on s.id = k.step_id
        where k.opportunity_id = ${opportunityId} and k.status = 'abierta' and s.done_on_reply`.then((r) => r[0].n);
    const before = await openSaludo();
    expect(before).toBeGreaterThan(0);
    a.box.revoked = true;
    const r = await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, c.id, { body: "Hola", via: "correo" }));
    expect(r).toMatchObject({ failed: "gmail_sin_conexion", doneTasks: [] });
    expect(await openSaludo()).toBe(before);
  });

  it("si Google no acepta el envío por un fallo pasajero, la cuenta sigue funcionando", async () => {
    const a = await newAgency("Correo fallo pasajero");
    a.box.deliver({ from: lucia, text: "Hola" });
    await sync(a);
    const [c] = await convsOf(a);
    const real = emailDeps.fetch;
    emailDeps.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes("/messages/send") ? new Response("{}", { status: 500 }) : real(input, init)) as typeof fetch;
    const r = await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, c.id, { body: "Hola", via: "correo" }));
    expect(r.failed).toBe("gmail_fallo");
    expect((await as(t.db, a.admin, (tx) => emailAccount(tx, a.id)))?.status).toBe("funcionando");
  });
});

describe("solo con la etiqueta CRM (AC-709)", () => {
  it("un correo sin la etiqueta no entra; al ponérsela, entra en la siguiente revisión", async () => {
    const a = await newAgency("Correo etiqueta");
    await as(t.db, a.admin, (tx) => setLabelOnly(tx, a.admin.id, a.id, true));
    const id = a.box.deliver({ from: lucia, text: "Hola" });
    expect((await sync(a)).ingested).toBe(0);
    a.box.addLabel(id, "Label_7");
    expect((await sync(a)).ingested).toBe(1);
    expect(await as(t.db, a.admin, (tx) => emailAccount(tx, a.id))).toMatchObject({ labelOnly: true });
  });
});

describe("desconectar", () => {
  it("borra el token, le pide a Google anularlo y deja los correos que ya llegaron", async () => {
    const a = await newAgency("Correo desconecta");
    a.box.deliver({ from: lucia, text: "Hola" });
    await sync(a);
    await as(t.db, a.admin, (tx) => disconnectGmail(tx, a.admin.id, a.id, cfg, google.fetch));
    expect(google.revokedTokens).toEqual([a.box.refreshToken]);
    const [row] = await t.admin<{ token_cipher: string | null; status: string }[]>`select token_cipher, status from public.email_accounts where agency_id = ${a.id}`;
    expect(row).toEqual({ token_cipher: null, status: "desconectada" });
    expect(await convsOf(a)).toHaveLength(1);
    expect(await as(t.db, a.ana, (tx) => gmailReplies(tx, a.id))).toBe(false);
    expect((await sync(a)).accounts).toBe(0);
  });
});

describe("permisos, aislamiento y token (AC-725 a AC-727)", () => {
  it("AC-725: un asesor no conecta, no desconecta ni cambia la etiqueta; Lectura no responde", async () => {
    const a = await newAgency("Correo permisos");
    await expectCode(as(t.db, a.ana, (tx) => connectGmail(tx, a.ana.id, a.id, cfg, { email: "otra@gmail.com", refreshToken: "rt.x", historyId: "1" })), "permission_denied");
    await expectCode(as(t.db, a.ana, (tx) => disconnectGmail(tx, a.ana.id, a.id, cfg, google.fetch)), "permission_denied");
    await expectCode(as(t.db, a.ana, (tx) => setLabelOnly(tx, a.ana.id, a.id, true)), "permission_denied");
    // También llamando directo a la base.
    await expect(as(t.db, a.ana, (tx) => tx.execute(sql`select app.email_connect(${a.id}::uuid, 'x@gmail.com', 'v1.a.b.c', '1')`))).rejects.toSatisfy((e: unknown) => pgError(e)?.message === "permission_denied");
    await expect(as(t.db, a.lectura, (tx) => tx.execute(sql`select * from app.email_send_token(${a.id}::uuid)`))).rejects.toSatisfy((e: unknown) => pgError(e)?.message === "permission_denied");
    a.box.deliver({ from: lucia, text: "Hola" });
    await sync(a);
    const [c] = await convsOf(a);
    await expectCode(as(t.db, a.lectura, (tx) => replyConversation(tx, a.lectura.id, a.id, c.id, { body: "x", via: "correo" })), "permission_denied");
  });

  it("AC-726: otra agencia no ve la cuenta conectada ni sus conversaciones", async () => {
    const a = await newAgency("Correo aislado A");
    const b = await newAgency("Correo aislado B", false);
    a.box.deliver({ from: lucia, text: "Hola" });
    await sync(a);
    expect(await as(t.db, b.ana, (tx) => tx.select({ email: emailAccounts.email }).from(emailAccounts))).toEqual([]);
    expect(await as(t.db, b.ana, (tx) => emailAccount(tx, a.id))).toBeNull();
    const [c] = await convsOf(a);
    expect(await as(t.db, b.ana, (tx) => tx.select().from(conversations).where(eq(conversations.id, c.id)))).toEqual([]);
    await expect(as(t.db, b.admin, (tx) => tx.execute(sql`select * from app.email_send_token(${a.id}::uuid)`))).rejects.toSatisfy((e: unknown) => pgError(e)?.message === "permission_denied");
    await expect(as(t.db, b.admin, (tx) => tx.execute(sql`select app.email_disconnect(${a.id}::uuid)`))).rejects.toSatisfy((e: unknown) => pgError(e)?.message === "permission_denied");
    // El resultado de un envío solo vale sobre un mensaje propio "enviando".
    const [m] = await msgs(c.id);
    await expect(as(t.db, b.ana, (tx) => tx.execute(sql`select app.email_outbound_result(${m.id}::uuid, 'abc', 'abc', null, null)`))).rejects.toSatisfy((e: unknown) => pgError(e)?.message === "not_found");
  });

  it("AC-727: el token no se puede leer con sesión y en la base está cifrado", async () => {
    const a = await newAgency("Correo token");
    await expect(as(t.db, a.admin, (tx) => tx.execute(sql`select token_cipher from public.email_accounts`))).rejects.toSatisfy((e: unknown) => pgError(e)?.code === "42501");
    await expect(withAnon(t.db, (tx) => tx.execute(sql`select * from public.email_accounts`))).rejects.toSatisfy((e: unknown) => pgError(e)?.code === "42501");
    const [row] = await t.admin<{ token_cipher: string }[]>`select token_cipher from public.email_accounts where agency_id = ${a.id}`;
    expect(row.token_cipher).not.toContain(a.box.refreshToken);
    expect(row.token_cipher).not.toContain(a.box.email);
    expect(row.token_cipher.startsWith("v1.")).toBe(true);
    // Lo que ve la pantalla no trae el token.
    expect(Object.keys((await as(t.db, a.admin, (tx) => emailAccount(tx, a.id)))!)).not.toContain("tokenCipher");
    // Un cifrado con otra clave no sirve: la cuenta queda sin conexión en vez de fallar en silencio.
    await t.admin`update public.email_accounts set token_cipher = ${encryptToken(a.box.refreshToken, "otra-clave-otra-clave-otra-clave-1234")} where agency_id = ${a.id}`;
    expect((await sync(a)).errors).toEqual(["token_revocado"]);
  });

  it("la revisión sin sesión no acepta correos de una cuenta que no es la conectada", async () => {
    const a = await newAgency("Correo cuenta ajena");
    const payload = JSON.stringify({ id: "abc123", threadId: "thr123", from: { email: "x@y.co", name: "X" }, subject: "s", at: Date.now(), body: "hola", outgoing: false });
    const [r] = await withAnon(t.db, (tx) => tx.execute<{ id: string | null }>(sql`select app.email_ingest(${a.id}::uuid, 'otra@gmail.com', ${payload}::jsonb) as id`));
    expect(r.id).toBeNull();
    await expect(withAnon(t.db, (tx) => tx.execute(sql`select app.email_connect(${a.id}::uuid, 'x@gmail.com', 'c', '1')`))).rejects.toSatisfy((e: unknown) => pgError(e)?.code === "42501");
  });
});

describe("revisión cada minuto (/api/gmail/sync)", () => {
  it("sin el CRON_SECRET correcto responde 401 y no revisa nada", async () => {
    const { GET } = await import("../../src/app/api/gmail/sync/route");
    const before = google.calls;
    const call = (auth?: string) => GET(new Request("http://localhost/api/gmail/sync", { headers: auth ? { authorization: auth } : {} }));
    const saved = process.env.CRON_SECRET;
    try {
      process.env.CRON_SECRET = "secreto-de-cron-de-prueba";
      expect((await call()).status).toBe(401);
      expect((await call("Bearer otro-secreto-de-cron-xx")).status).toBe(401);
      process.env.CRON_SECRET = "corto";
      expect((await call("Bearer corto")).status).toBe(401);
    } finally {
      process.env.CRON_SECRET = saved;
    }
    expect(google.calls).toBe(before);
  });
});
