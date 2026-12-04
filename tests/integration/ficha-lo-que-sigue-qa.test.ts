// QA independiente · SPEC-006 parte C · ficha del cliente: "Lo que sigue con…" y línea de tiempo (AC-620 a AC-624).
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { withAnon, type SessionUser } from "../../src/db/client";
import { inboundChannels } from "../../src/db/schema";
import type { WebFormData } from "../../src/domain/inbox";
import { addDays, colombiaToday } from "../../src/domain/quotes";
import { acceptInvitation, createAgency, createInvitation } from "../../src/server/agencies";
import { createContact } from "../../src/server/contacts";
import { updateInboxSettings } from "../../src/server/inbox";
import { createOpportunity, moveOpportunity } from "../../src/server/opportunities";
import { submitWebForm } from "../../src/server/public-form";
import { createQuote, saveDraft, sendQuoteVersion } from "../../src/server/quotes";
import { completeTask, createTask } from "../../src/server/tasks";
import { contactNextUp, contactTimeline } from "../../src/server/timeline";
import { as, createUser, testDb } from "./helpers";

const t = testDb();
afterAll(() => t.close());

type Agency = { id: string; formKey: string; admin: SessionUser; ana: SessionUser; luis: SessionUser; lectura: SessionUser };

async function newAgency(name: string): Promise<Agency> {
  const admin = await createUser(t.admin, "adm");
  const ana = await createUser(t.admin, "ana");
  const luis = await createUser(t.admin, "luis");
  const lectura = await createUser(t.admin, "lec");
  const id = await as(t.db, admin, (tx) => createAgency(tx, `${name} ${admin.id.slice(0, 6)}`));
  for (const [who, role] of [[ana, "asesor"], [luis, "asesor"], [lectura, "lectura"]] as const) {
    const inv = await as(t.db, admin, (tx) => createInvitation(tx, { userId: admin.id, agencyId: id, email: who.email, role, now: new Date() }));
    await as(t.db, who, (tx) => acceptInvitation(tx, inv.token));
  }
  await as(t.db, admin, (tx) => updateInboxSettings(tx, admin.id, id, { maxMinutes: 30, privacyUrl: null, formActive: true, chatActive: false }));
  const chs = await t.db.select().from(inboundChannels).where(eq(inboundChannels.agencyId, id));
  return { id, formKey: chs.find((c) => c.kind === "formulario")!.publicKey, admin, ana, luis, lectura };
}

let ip = 0;
const rnd = () => String(1000000 + Math.floor(Math.random() * 8999999));
const form = (over: Partial<WebFormData> = {}): WebFormData => ({ name: "Laura Ficha", phone: `+57304${rnd()}`, email: null, destination: "Cartagena", dates: null, travelers: 2, message: "Hola, quiero ir a Cartagena", ...over });
const submit = (a: Agency, d: WebFormData) => withAnon(t.db, (tx) => submitWebForm(tx, a.formKey, d, `10.8.0.${++ip}`));
const contact = (a: Agency, who: SessionUser, fullName: string) =>
  as(t.db, who, (tx) => createContact(tx, who.id, a.id, { fullName, phones: [{ raw: `+57 305 ${rnd()}` }], emails: [], ownerId: who.id }));
const inHours = (h: number) => new Date(Date.now() + h * 3600_000);
const ago = (min: number) => new Date(Date.now() - min * 60_000);


describe("QA línea de tiempo", () => {
  it("H-1: las actividades omitidas (bandeja.recibido) no deben esconder actividades más antiguas", async () => {
    const a = await newAgency("QA trunc");
    const laura = await contact(a, a.ana, "Laura Truncada");
    await t.admin`insert into public.activities (agency_id, contact_id, actor_id, kind, data, created_at) select ${a.id}, ${laura}, ${a.ana.id}, 'bandeja.recibido', '{}'::jsonb, now() - (g || ' minutes')::interval from generate_series(1, 120) g`;
    await t.admin`insert into public.activities (agency_id, contact_id, actor_id, kind, data, created_at) select ${a.id}, ${laura}, ${a.ana.id}, 'contacto.nota', '{}'::jsonb, now() - interval '1 day' - (g || ' minutes')::interval from generate_series(1, 5) g`;
    const tl = await as(t.db, a.ana, (tx) => contactTimeline(tx, a.ana.id, a.id, laura));
    expect(tl.entries.filter((e) => e.source === "actividad" && e.kind === "contacto.nota")).toHaveLength(5);
  });
});
