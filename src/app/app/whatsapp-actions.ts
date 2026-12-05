"use server";

// Acciones de servidor de WhatsApp (SPEC-007 parte 1): modo de la agencia, simulador, plantillas
// y "Simular que pasaron 24 horas". La agencia sale de la sesión verificada; cada caso de uso
// valida permisos y la base aplica RLS.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/form";
import { getDb, withUser } from "@/db/client";
import { isInboxFilter } from "@/domain/inbox";
import { AppError, CODE_FIELDS, errorMessage, type ErrorCode } from "@/server/errors";
import { requireActiveAgency } from "@/server/session";
import { retryWhatsAppMessage } from "@/server/inbox";
import {
  createTemplate,
  deleteTemplate,
  purgeSimulated,
  reviewTemplate,
  setWhatsAppMode,
  simulateWindowEnd,
  simulatorSend,
  updateTemplate,
  type WhatsAppMode,
} from "@/server/whatsapp";

const str = (fd: FormData, k: string) => fd.get(k)?.toString() ?? "";

type Failure = { ok: false; code: ErrorCode; field?: string };

async function run<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | Failure> {
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, code: err.code, field: err.field ?? CODE_FIELDS[err.code] };
    console.error(err);
    throw err;
  }
}

function failed(fd: FormData, f: Failure): FormState {
  const values: Record<string, string[]> = {};
  for (const [k, v] of fd.entries()) {
    if (k.startsWith("$") || typeof v !== "string") continue;
    (values[k] ??= []).push(v);
  }
  return { error: errorMessage(f.code, f.field), field: f.field, values, at: Date.now() };
}

async function ctx() {
  const { user, active } = await requireActiveAgency();
  return { user, agencyId: active.agencyId, db: getDb() };
}

const CANALES = "/app/configuracion/canales";
const PLANTILLAS = "/app/configuracion/plantillas-whatsapp";

/** Configuración › Canales › WhatsApp: apagado o simulador (Meta llega en la parte 3). */
export async function setWhatsAppModeAction(fd: FormData): Promise<void> {
  const { user, agencyId, db } = await ctx();
  const raw = str(fd, "mode");
  const mode: WhatsAppMode = raw === "simulador" ? "simulador" : "apagado";
  const r = await run(() => withUser(db, user, (tx) => setWhatsAppMode(tx, user.id, agencyId, mode)));
  revalidatePath("/app", "layout");
  redirect(r.ok ? `${CANALES}?ok=${mode === "simulador" ? "simulador_encendido" : "whatsapp_apagado"}#whatsapp` : `${CANALES}?error=${r.code}#whatsapp`);
}

/** "Borrar datos del simulador" (AC-723). */
export async function purgeSimulatedAction(): Promise<void> {
  const { user, agencyId, db } = await ctx();
  const r = await run(() => withUser(db, user, (tx) => purgeSimulated(tx, user.id, agencyId)));
  revalidatePath("/app", "layout");
  if (!r.ok) redirect(`${CANALES}?error=${r.code}#whatsapp`);
  redirect(`${CANALES}?ok=simulador_borrado&borrados=${r.value.deleted}&conservados=${r.value.kept}#whatsapp`);
}

/** "Simular que pasaron 24 horas" en una conversación del simulador (AC-718, solo admin). */
export async function simulateWindowEndAction(fd: FormData): Promise<void> {
  const { user, agencyId, db } = await ctx();
  const id = str(fd, "conversationId");
  const f = str(fd, "f");
  const r = await run(() => withUser(db, user, (tx) => simulateWindowEnd(tx, user.id, agencyId, id)));
  revalidatePath("/app", "layout");
  const p = new URLSearchParams();
  if (isInboxFilter(f)) p.set("f", f);
  p.set("c", id);
  if (r.ok) p.set("ok", "ventana_simulada");
  else p.set("error", r.code);
  redirect(`/app/bandeja?${p.toString()}`);
}

/** "Reintentar" un mensaje de WhatsApp que no se entregó (AC-722). */
export async function retryWhatsAppAction(fd: FormData): Promise<void> {
  const { user, agencyId, db } = await ctx();
  const id = str(fd, "conversationId");
  const f = str(fd, "f");
  const r = await run(() => withUser(db, user, (tx) => retryWhatsAppMessage(tx, user.id, agencyId, str(fd, "messageId"))));
  revalidatePath("/app", "layout");
  const p = new URLSearchParams();
  if (isInboxFilter(f)) p.set("f", f);
  p.set("c", id);
  if (!r.ok) p.set("error", r.code);
  else if (r.value.failed) p.set("error", "whatsapp_not_connected");
  else p.set("ok", "reintento_enviado");
  redirect(`/app/bandeja?${p.toString()}`);
}

// ---------------------------------------------------------------------------------------------
// Plantillas.

function templateInput(fd: FormData) {
  return { title: str(fd, "templateTitle"), category: str(fd, "category"), body: str(fd, "templateBody") };
}

export async function createTemplateAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, agencyId, db } = await ctx();
  const r = await run(() => withUser(db, user, (tx) => createTemplate(tx, user.id, agencyId, templateInput(fd))));
  if (!r.ok) return failed(fd, r);
  revalidatePath(PLANTILLAS);
  redirect(`${PLANTILLAS}?ok=plantilla_creada#plantilla-${r.value}`);
}

export async function updateTemplateAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, agencyId, db } = await ctx();
  const id = str(fd, "templateId");
  const r = await run(() => withUser(db, user, (tx) => updateTemplate(tx, user.id, agencyId, id, templateInput(fd))));
  if (!r.ok) return failed(fd, r);
  revalidatePath(PLANTILLAS);
  redirect(`${PLANTILLAS}?ok=plantilla_guardada#plantilla-${id}`);
}

export async function deleteTemplateAction(fd: FormData): Promise<void> {
  const { user, agencyId, db } = await ctx();
  const r = await run(() => withUser(db, user, (tx) => deleteTemplate(tx, user.id, agencyId, str(fd, "templateId"))));
  revalidatePath(PLANTILLAS);
  redirect(r.ok ? `${PLANTILLAS}?ok=plantilla_borrada` : `${PLANTILLAS}?error=${r.code}`);
}

export async function reviewTemplateAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, agencyId, db } = await ctx();
  const id = str(fd, "templateId");
  const decision = str(fd, "decision") === "rechazada" ? "rechazada" : "aprobada";
  const r = await run(() => withUser(db, user, (tx) => reviewTemplate(tx, user.id, agencyId, id, decision, str(fd, "rejectedReason"))));
  if (!r.ok) return failed(fd, r);
  revalidatePath(PLANTILLAS);
  redirect(`${PLANTILLAS}?ok=${decision === "aprobada" ? "plantilla_aprobada" : "plantilla_rechazada"}#plantilla-${id}`);
}

// ---------------------------------------------------------------------------------------------
// Simulador: escribir como el cliente de prueba.

export type SimSendState = { error?: string; field?: string; contactId?: string; sentAt?: number; at?: number };

export async function simulatorSendAction(_prev: SimSendState, fd: FormData): Promise<SimSendState> {
  const { user, agencyId, db } = await ctx();
  const file = fd.get("simFile");
  const upload = file instanceof File && file.size > 0 ? file : null;
  const input = {
    name: str(fd, "simName"),
    phone: str(fd, "simPhone"),
    text: str(fd, "simText"),
    file: upload ? { name: upload.name, type: upload.type || "application/octet-stream", bytes: Buffer.from(await upload.arrayBuffer()) } : null,
  };
  const r = await run(() => withUser(db, user, (tx) => simulatorSend(tx, user.id, agencyId, input)));
  if (!r.ok) return { error: errorMessage(r.code, r.field), field: r.field, at: Date.now() };
  revalidatePath("/app", "layout");
  return { contactId: r.value.contactId, sentAt: Date.now(), at: Date.now() };
}
