// Prueba independiente de SPEC-005 (Sonnet): hallazgos H-1 a H-4 convertidos en pruebas de regresión.
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { withAnon, type SessionUser } from "../../src/db/client";
import { contactConsents, contactEmails, contactPhones, contacts, conversations, inboundChannels } from "../../src/db/schema";
import type { WebFormData } from "../../src/domain/inbox";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { createContact } from "../../src/server/contacts";
import { confirmIdentity, separateContact } from "../../src/server/identity";
import { replyConversation, updateInboxSettings } from "../../src/server/inbox";
import { submitWebForm } from "../../src/server/public-form";
import { as, createUser, testDb } from "./helpers";

const t = testDb();
afterAll(() => t.close());

async function newAgency(name: string) {
  const admin = await createUser(t.admin, "adm");
  const ana = await createUser(t.admin, "ana");
  const lectura = await createUser(t.admin, "lec");
  const id = await as(t.db, admin, (tx) => createAgency(tx, `${name} ${admin.id.slice(0, 6)}`));
  for (const [who, role] of [[ana, "asesor"], [lectura, "lectura"]] as const) {
    const inv = await as(t.db, admin, (tx) => createInvitation(tx, { userId: admin.id, agencyId: id, email: who.email, role, now: new Date() }));
    await as(t.db, who, (tx) => acceptInvitation(tx, inv.token));
  }
  await as(t.db, admin, (tx) => updateInboxSettings(tx, admin.id, id, { maxMinutes: 30, privacyUrl: null, formActive: true, chatActive: true }));
  const chs = await t.db.select().from(inboundChannels).where(eq(inboundChannels.agencyId, id));
  return { id, formKey: chs.find((c) => c.kind === "formulario")!.publicKey, admin, ana, lectura };
}
type Ag = Awaited<ReturnType<typeof newAgency>>;
let ip = 0;
const rnd = () => String(1000000 + Math.floor(Math.random() * 8999999));
const form = (over: Partial<WebFormData> = {}): WebFormData => ({ name: "Laura Gómez", phone: `+57303${rnd()}`, email: null, destination: "Cartagena", dates: null, travelers: 2, message: "Hola", ...over });
const submit = (a: Ag, d: WebFormData) => withAnon(t.db, (tx) => submitWebForm(tx, a.formKey, d, `10.8.0.${++ip}`));
async function andres(a: Ag) {
  const email = `andres.${rnd()}@ejemplo.com`;
  const phone = `+57300${rnd()}`;
  const id = await as(t.db, a.ana, (tx) => createContact(tx, a.ana.id, a.id, { fullName: "Andrés Pérez", phones: [{ raw: phone }], emails: [email], ownerId: a.ana.id }));
  return { id, email, phone };
}
const names = async (a: string, b: string) => (await t.db.execute<{ m: boolean }>(sql`select app.names_match(${a}, ${b}) as m`))[0].m;

describe("QA SPEC-005", () => {
  it("llamar directo a la base desde Lectura falla con permission_denied", async () => {
    const a = await newAgency("QA1");
    const an = await andres(a);
    const id = await submit(a, form({ email: an.email }));
    // Con sql`` real, Lectura recibe un error de negocio concreto; con string el error es de drizzle, no de la base.
    await expect(as(t.db, a.lectura, (tx) => tx.execute(sql`select app.confirm_identity(${id}::uuid)`))).rejects.toMatchObject({ cause: { message: "permission_denied" } });
    let msg = "";
    await as(t.db, a.lectura, (tx) => tx.execute(`select app.confirm_identity('${id}'::uuid)` as never)).catch((e) => (msg = String(e?.cause?.message ?? e?.message)));
    expect(msg).toBe("permission_denied"); // falla si el error no viene de la base
  });

  it("H-2: app.conversation_own_opportunity no responde con ids de otra agencia", async () => {
    const a = await newAgency("QA2a");
    const b = await newAgency("QA2b");
    const an = await andres(a);
    const id = await submit(a, form({ email: an.email }));
    const [conv] = await t.db.select().from(conversations).where(eq(conversations.id, id));
    const r = await as(t.db, b.admin, (tx) => tx.execute<{ o: string | null }>(sql`select app.conversation_own_opportunity(${id}::uuid) as o`));
    expect(r[0].o).toBeNull(); // antes devolvía el id de la oportunidad de la agencia A
    expect(conv.opportunityId).toBeTruthy();
  });

  it("H-3: si escribió solo con el teléfono del cliente, el contacto nuevo queda sin datos ni permiso (la pantalla lo avisa)", async () => {
    const a = await newAgency("QA3");
    const an = await andres(a);
    const id = await submit(a, form({ phone: an.phone, email: null }));
    const nuevo = await as(t.db, a.ana, (tx) => separateContact(tx, a.ana.id, a.id, id, { extraConversationIds: [], moveOpportunity: true }));
    expect(await t.db.select().from(contactPhones).where(eq(contactPhones.contactId, nuevo))).toHaveLength(0);
    expect(await t.db.select().from(contactEmails).where(eq(contactEmails.contactId, nuevo))).toHaveLength(0);
    expect(await t.db.select().from(contactConsents).where(eq(contactConsents.contactId, nuevo))).toHaveLength(0);
    // Y su viaje queda sin forma de contactarla.
  });

  it("H-1: responder una conversación por confirmar nunca va a otro dato del cliente ni a uno sin verificar", async () => {
    const a = await newAgency("QA4");
    const an = await andres(a);
    // Laura escribió con un teléfono nuevo y el correo de Andrés.
    const id = await submit(a, form({ email: an.email }));
    const code = (p: Promise<unknown>) => p.then(() => "ok", (e) => String(e?.code));
    // WhatsApp: su teléfono está sin verificar (D-14) y no se usa el de Andrés.
    expect(await code(as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, id, { body: "Hola Laura", via: "whatsapp" })))).toBe("phone_unverified");
    // Correo: va al correo con que escribió, que sí estaba confirmado.
    const r = await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, id, { body: "Hola Laura", via: "correo" }));
    expect(r.link!.startsWith(`mailto:${an.email}?`)).toBe(true);
    // Si escribió solo con el correo, no se le responde por el WhatsApp de Andrés.
    const id2 = await submit(a, form({ email: an.email, phone: null }));
    expect(await code(as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, id2, { body: "Hola", via: "whatsapp" })))).toBe("identity_reply_blocked");
    // Una vez confirmada, vuelve a usar los datos verificados del cliente.
    await as(t.db, a.ana, (tx) => confirmIdentity(tx, a.ana.id, a.id, id2));
    const r2 = await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, id2, { body: "Hola", via: "whatsapp" }));
    expect(r2.link).toContain(an.phone.replace("+", ""));
  });

  it("dos separaciones a la vez crean un solo contacto", async () => {
    const a = await newAgency("QA5");
    const an = await andres(a);
    const id = await submit(a, form({ email: an.email }));
    const run = (u: SessionUser) => as(t.db, u, (tx) => separateContact(tx, u.id, a.id, id, { extraConversationIds: [], moveOpportunity: true })).then(() => "ok", (e) => String(e?.code ?? e?.cause?.message ?? e));
    const res = await Promise.all([run(a.admin), run(a.ana)]);
    expect(res.filter((x) => x === "ok")).toHaveLength(1);
    expect((await t.db.select().from(contacts).where(eq(contacts.agencyId, a.id))).filter((c) => c.fullName === "Laura Gómez")).toHaveLength(1);
  });

  it("H-4: regla de nombres en casos raros, también con letras no latinas", async () => {
    expect(await names("ÁNGEL", "Ángel Ruiz")).toBe(true); // mayúsculas con tilde (BD en C.UTF-8)
    expect(await names("ÑANDÚ", "ñandú")).toBe(true);
    expect(await names("José", "Jose")).toBe(true);
    expect(await names("María-José", "Maria Jose Ruiz")).toBe(true);
    expect(await names("Ana", "Ana María Pérez")).toBe(true); // un solo nombre coincide con cualquiera que lo contenga (por diseño)
    expect(await names("Pérez", "Laura Pérez")).toBe(true); // solo un apellido compartido: se une sin aviso
    expect(await names("...", "...")).toBe(false);
    expect(await names("", "Ana")).toBe(false);
    expect(await names("李雷", "李雷")).toBe(true); // antes los nombres no latinos quedaban siempre por confirmar
    expect(await names("Łukasz Øster", "Łukasz Øster")).toBe(true);
  });
});
