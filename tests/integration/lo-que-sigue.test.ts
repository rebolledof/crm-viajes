// SPEC-006 parte A · El saludo automático se marca hecho al responder en la Bandeja (AC-600 a AC-605).
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { withAnon, type SessionUser } from "../../src/db/client";
import { activities, auditEvents, followupSteps, followupTemplates, inboundChannels, tasks } from "../../src/db/schema";
import type { ChatStartData } from "../../src/domain/chat";
import type { WebFormData } from "../../src/domain/inbox";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { AppError } from "../../src/server/errors";
import { updateStep } from "../../src/server/followups";
import { createConversationOpportunity, replyConversation, updateInboxSettings } from "../../src/server/inbox";
import { createOpportunity } from "../../src/server/opportunities";
import { startChat } from "../../src/server/public-chat";
import { submitWebForm } from "../../src/server/public-form";
import { cancelTask, createTask } from "../../src/server/tasks";
import { as, createUser, testDb } from "./helpers";

const t = testDb();
afterAll(() => t.close());

type Agency = { id: string; formKey: string; chatKey: string; admin: SessionUser; ana: SessionUser };

async function newAgency(name: string): Promise<Agency> {
  const admin = await createUser(t.admin, "adm");
  const ana = await createUser(t.admin, "ana.perez");
  const id = await as(t.db, admin, (tx) => createAgency(tx, `${name} ${admin.id.slice(0, 6)}`));
  const inv = await as(t.db, admin, (tx) => createInvitation(tx, { userId: admin.id, agencyId: id, email: ana.email, role: "asesor", now: new Date() }));
  await as(t.db, ana, (tx) => acceptInvitation(tx, inv.token));
  await as(t.db, admin, (tx) => updateInboxSettings(tx, admin.id, id, { maxMinutes: 30, privacyUrl: null, formActive: true, chatActive: true }));
  const chs = await t.db.select().from(inboundChannels).where(eq(inboundChannels.agencyId, id));
  return { id, formKey: chs.find((c) => c.kind === "formulario")!.publicKey, chatKey: chs.find((c) => c.kind === "chat")!.publicKey, admin, ana };
}

let ip = 0;
const phone = () => `+57302${String(1000000 + Math.floor(Math.random() * 8999999))}`;
const form = (over: Partial<WebFormData> = {}): WebFormData => ({ name: "Laura Prueba", phone: phone(), email: null, destination: "Cartagena", dates: null, travelers: 2, message: "Hola", ...over });
const submit = (a: Agency, data: WebFormData) => withAnon(t.db, (tx) => submitWebForm(tx, a.formKey, data, `10.6.0.${++ip}`));
const chat = (over: Partial<ChatStartData> = {}): ChatStartData => ({ name: "Laura Chat", phone: phone(), email: null, message: "Hola", ...over });

const SALUDO = "Saludo de recibido por WhatsApp";
async function oppTasks(oppId: string) {
  return t.db.select().from(tasks).where(eq(tasks.opportunityId, oppId));
}
async function convOpp(convId: string) {
  const [r] = await t.admin<{ opportunity_id: string; contact_id: string }[]>`select opportunity_id, contact_id from public.conversations where id = ${convId}`;
  return r;
}

describe("saludo hecho al responder (SPEC-006 parte A)", () => {
  it("AC-605: la agencia nueva trae la opción encendida solo en el saludo de la plantilla de oportunidad nueva", async () => {
    const a = await newAgency("Saludo semilla");
    const on = await t.db
      .select({ title: followupSteps.title, tpl: followupTemplates.name })
      .from(followupSteps)
      .innerJoin(followupTemplates, eq(followupTemplates.id, followupSteps.templateId))
      .where(and(eq(followupSteps.agencyId, a.id), eq(followupSteps.doneOnReply, true)));
    expect(on).toEqual([{ title: SALUDO, tpl: "Oportunidad nueva: contacto rápido" }]);
  });

  it("AC-600 y AC-602: responder por WhatsApp completa el saludo, deja la llamada abierta y queda en historial y auditoría", async () => {
    const a = await newAgency("Saludo responder");
    const convId = await submit(a, form());
    const { opportunity_id: oppId, contact_id: contactId } = await convOpp(convId);
    expect((await oppTasks(oppId)).find((x) => x.title === SALUDO)?.status).toBe("abierta");
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, convId, { body: "Hola Laura", via: "whatsapp" }));
    const ts = await oppTasks(oppId);
    const saludo = ts.find((x) => x.title === SALUDO)!;
    expect(saludo.status).toBe("completada");
    expect(saludo.result).toBe("Hecha sola: Ana respondió el mensaje en la Bandeja por WhatsApp");
    expect(saludo.completedAt).not.toBeNull();
    expect(ts.filter((x) => x.title !== SALUDO).every((x) => x.status === "abierta")).toBe(true);
    const acts = await t.db.select().from(activities).where(and(eq(activities.contactId, contactId), eq(activities.kind, "tarea.completada")));
    expect(acts).toHaveLength(1);
    expect(acts[0]).toMatchObject({ actorId: a.ana.id, data: { titulo: SALUDO, al_responder: true } });
    const audit = await t.db.select().from(auditEvents).where(and(eq(auditEvents.objectId, saludo.id), eq(auditEvents.action, "task.completed")));
    expect(audit.map((e) => e.actorId)).toEqual([a.ana.id]);
    // Responder otra vez no vuelve a tocar nada.
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, convId, { body: "¿Sigues ahí?", via: "whatsapp" }));
    expect((await t.db.select().from(activities).where(and(eq(activities.contactId, contactId), eq(activities.kind, "tarea.completada")))).length).toBe(1);
  });

  it("AC-601: no toca tareas manuales ni el saludo de otra oportunidad del mismo contacto", async () => {
    const a = await newAgency("Saludo otras");
    const data = form();
    const conv1 = await submit(a, data);
    const { contact_id: contactId, opportunity_id: opp1 } = await convOpp(conv1);
    const opp2 = await as(t.db, a.admin, (tx) => createOpportunity(tx, a.admin.id, a.id, { contactId, ownerId: a.ana.id, source: "Formulario web" }));
    const manual = await as(t.db, a.ana, (tx) => createTask(tx, a.ana.id, a.id, { contactId, opportunityId: opp1, kind: "llamada", title: "Llamar a Laura", dueAt: new Date(Date.now() + 3600_000) }));
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, conv1, { body: "Hola", via: "whatsapp" }));
    const [m] = await t.db.select().from(tasks).where(eq(tasks.id, manual));
    expect(m.status).toBe("abierta");
    expect((await oppTasks(opp2)).find((x) => x.title === SALUDO)?.status).toBe("abierta");
    expect((await oppTasks(opp1)).find((x) => x.title === SALUDO)?.status).toBe("completada");
  });

  it("AC-603: un chat sin oportunidad no completa nada; con la oportunidad creada, sí", async () => {
    const a = await newAgency("Saludo chat");
    const { conversationId } = await withAnon(t.db, (tx) => startChat(tx, a.chatKey, chat(), `10.6.1.${++ip}`));
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, conversationId, { body: "Hola", via: "chat" }));
    const oppId = await as(t.db, a.ana, (tx) => createConversationOpportunity(tx, a.ana.id, a.id, conversationId));
    expect((await oppTasks(oppId)).find((x) => x.title === SALUDO)?.status).toBe("abierta");
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, conversationId, { body: "Te ayudo con el viaje", via: "chat" }));
    const s = (await oppTasks(oppId)).find((x) => x.title === SALUDO)!;
    expect(s.status).toBe("completada");
    expect(s.result).toBe("Hecha sola: Ana respondió el mensaje en la Bandeja por el chat");
  });

  it("AC-604: el administrador apaga la opción y el saludo sigue abierto; el asesor no puede cambiarla", async () => {
    const a = await newAgency("Saludo apagar");
    const [step] = await t.db.select().from(followupSteps).where(and(eq(followupSteps.agencyId, a.id), eq(followupSteps.doneOnReply, true)));
    const input = { kind: step.kind, title: step.title, delayAmount: step.delayAmount, delayUnit: step.delayUnit, atTime: step.atTime, priority: step.priority, message: step.message, locked: step.locked, doneOnReply: true };
    await expect(as(t.db, a.ana, (tx) => updateStep(tx, a.ana.id, a.id, step.id, { ...input, doneOnReply: false }))).rejects.toBeInstanceOf(AppError);
    await as(t.db, a.ana, (tx) => tx.update(followupSteps).set({ doneOnReply: false }).where(eq(followupSteps.id, step.id)));
    expect((await t.db.select().from(followupSteps).where(eq(followupSteps.id, step.id)))[0].doneOnReply).toBe(true);
    await as(t.db, a.admin, (tx) => updateStep(tx, a.admin.id, a.id, step.id, { ...input, doneOnReply: false }));
    const convId = await submit(a, form());
    const { opportunity_id: oppId } = await convOpp(convId);
    await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, convId, { body: "Hola", via: "whatsapp" }));
    expect((await oppTasks(oppId)).find((x) => x.title === SALUDO)?.status).toBe("abierta");
  });

  it("parte A punto 3 (prueba independiente H-3): avisa qué tarea se cerró y si el viaje quedó sin tareas", async () => {
    const a = await newAgency("Saludo aviso");
    const convId = await submit(a, form());
    const { opportunity_id: oppId } = await convOpp(convId);
    for (const x of (await oppTasks(oppId)).filter((x) => x.title !== SALUDO)) {
      await as(t.db, a.admin, (tx) => cancelTask(tx, a.admin.id, a.id, x.id, "Prueba"));
    }
    const r = await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, convId, { body: "Hola", via: "whatsapp" }));
    expect(r.doneTasks).toEqual([SALUDO]);
    expect(r.needsNextStep).toBe(true);
    const again = await as(t.db, a.ana, (tx) => replyConversation(tx, a.ana.id, a.id, convId, { body: "Hola otra vez", via: "whatsapp" }));
    expect(again).toMatchObject({ doneTasks: [], needsNextStep: false });
  });
});
