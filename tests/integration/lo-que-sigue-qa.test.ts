// QA independiente SPEC-006 parte A: casos límite fuera de las pruebas del autor.
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { withAnon, type SessionUser } from "../../src/db/client";
import { followupSteps, inboundChannels, tasks } from "../../src/db/schema";
import type { WebFormData } from "../../src/domain/inbox";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { replyConversation, updateInboxSettings } from "../../src/server/inbox";
import { submitWebForm } from "../../src/server/public-form";
import { cancelTask } from "../../src/server/tasks";
import { as, createUser, testDb } from "./helpers";

const t = testDb();
afterAll(() => t.close());
type Agency = { id: string; formKey: string; admin: SessionUser; ana: SessionUser; lect: SessionUser };
async function newAgency(name: string): Promise<Agency> {
  const admin = await createUser(t.admin, "adm");
  const ana = await createUser(t.admin, "ana.perez");
  const lect = await createUser(t.admin, "lec");
  const id = await as(t.db, admin, (tx) => createAgency(tx, `${name} ${admin.id.slice(0, 6)}`));
  for (const [u, role] of [[ana, "asesor"], [lect, "lectura"]] as const) {
    const inv = await as(t.db, admin, (tx) => createInvitation(tx, { userId: admin.id, agencyId: id, email: u.email, role, now: new Date() }));
    await as(t.db, u, (tx) => acceptInvitation(tx, inv.token));
  }
  await as(t.db, admin, (tx) => updateInboxSettings(tx, admin.id, id, { maxMinutes: 30, privacyUrl: null, formActive: true, chatActive: true }));
  const chs = await t.db.select().from(inboundChannels).where(eq(inboundChannels.agencyId, id));
  return { id, formKey: chs.find((c) => c.kind === "formulario")!.publicKey, admin, ana, lect };
}
let ip = 0;
const form = (): WebFormData => ({ name: "Laura Prueba", phone: `+57302${1000000 + Math.floor(Math.random() * 8999999)}`, email: null, destination: "Cartagena", dates: null, travelers: 2, message: "Hola" });
const submit = (a: Agency) => withAnon(t.db, (tx) => submitWebForm(tx, a.formKey, form(), `10.7.0.${++ip}`));
const SALUDO = "Saludo de recibido por WhatsApp";

describe("QA parte A", () => {
  it("una tarea cancelada no se revive al responder", async () => {
    const a = await newAgency("QA cancel");
    const conv = await submit(a);
    const [r] = await t.admin<{ opportunity_id: string }[]>`select opportunity_id from public.conversations where id = ${conv}`;
    const [s] = await t.db.select().from(tasks).where(and(eq(tasks.opportunityId, r.opportunity_id), eq(tasks.title, SALUDO)));
    await as(t.db, a.admin, (tx) => cancelTask(tx, a.admin.id, a.id, s.id, "ya hablamos"));
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, conv, { body: "Hola", via: "correo" }).catch(() => ({ link: null })));
    const [after] = await t.db.select().from(tasks).where(eq(tasks.id, s.id));
    expect(after.status).toBe("cancelada");
  });

  it("Lectura no puede responder ni por tanto completar tareas", async () => {
    const a = await newAgency("QA lectura");
    const conv = await submit(a);
    await expect(as(t.db, a.lect, (tx) => replyConversation(tx, a.lect.id, a.id, conv, { body: "x", via: "whatsapp" }))).rejects.toBeTruthy();
    const n = await t.admin`select count(*)::int c from public.tasks where agency_id = ${a.id} and status = 'completada'`;
    expect(n[0].c).toBe(0);
  });

  it("Lectura y asesor de otra agencia no cambian done_on_reply (RLS)", async () => {
    const a = await newAgency("QA rls A");
    const b = await newAgency("QA rls B");
    const [step] = await t.db.select().from(followupSteps).where(and(eq(followupSteps.agencyId, a.id), eq(followupSteps.doneOnReply, true)));
    await as(t.db, a.lect, (tx) => tx.update(followupSteps).set({ doneOnReply: false }).where(eq(followupSteps.id, step.id))).catch(() => undefined);
    await as(t.db, b.admin, (tx) => tx.update(followupSteps).set({ doneOnReply: false }).where(eq(followupSteps.id, step.id))).catch(() => undefined);
    expect((await t.db.select().from(followupSteps).where(eq(followupSteps.id, step.id)))[0].doneOnReply).toBe(true);
  });

  it("AC-605 sobre agencia existente: la función de migración enciende solo el saludo", async () => {
    const a = await newAgency("QA migra");
    await t.admin`update public.followup_steps set done_on_reply = false where agency_id = ${a.id}`;
    await t.admin`select app.seed_done_on_reply(${a.id}::uuid)`;
    const on = await t.admin<{ title: string }[]>`select title from public.followup_steps where agency_id = ${a.id} and done_on_reply`;
    expect(on.map((x) => x.title)).toEqual([SALUDO]);
  });
});
