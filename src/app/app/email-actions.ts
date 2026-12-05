"use server";

// Acciones de servidor del correo con Gmail (SPEC-007 parte 2). La agencia sale de la sesión
// verificada; cada caso de uso valida permisos y la base aplica RLS.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, withUser } from "@/db/client";
import { can } from "@/domain/permissions";
import { AppError } from "@/server/errors";
import { disconnectGmail, emailDeps, setLabelOnly, syncEmail } from "@/server/email";
import { requireActiveAgency } from "@/server/session";

const CANALES = "/app/configuracion/canales";

async function attempt(fn: () => Promise<unknown>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (err) {
    if (err instanceof AppError) return err.code;
    console.error(err);
    throw err;
  }
}

/** "Desconectar Gmail" (con confirmación en la pantalla). */
export async function disconnectGmailAction(): Promise<void> {
  const { user, active } = await requireActiveAgency();
  const code = await attempt(() => withUser(getDb(), user, (tx) => disconnectGmail(tx, user.id, active.agencyId, emailDeps.config(), emailDeps.fetch)));
  revalidatePath("/app", "layout");
  redirect(code ? `${CANALES}?error=${code}#correo` : `${CANALES}?ok=gmail_desconectado#correo`);
}

/** Decisión 1: todos los correos de la bandeja de entrada o solo los de la etiqueta CRM. */
export async function setLabelOnlyAction(fd: FormData): Promise<void> {
  const { user, active } = await requireActiveAgency();
  const on = fd.get("labelOnly")?.toString() === "si";
  const code = await attempt(() => withUser(getDb(), user, (tx) => setLabelOnly(tx, user.id, active.agencyId, on)));
  redirect(code ? `${CANALES}?error=${code}#correo` : `${CANALES}?ok=gmail_etiqueta#correo`);
}

/** "Revisar ahora": trae los correos nuevos de la agencia sin esperar la revisión de cada minuto. */
export async function syncGmailNowAction(fd: FormData): Promise<void> {
  // Solo se puede pedir la revisión de la agencia activa (sale de la sesión, no del formulario).
  const { active } = await requireActiveAgency();
  const back = fd.get("back")?.toString() === "bandeja" ? "/app/bandeja" : `${CANALES}`;
  // Lectura no la pide (gasta cuota de Google; prueba independiente, H-10).
  if (!can(active.role, back === "/app/bandeja" ? "crm.write" : "inbox.manage")) redirect(`${back}?error=permission_denied`);
  const cfg = emailDeps.config();
  if (!cfg) redirect(`${back}?error=gmail_no_configurado${back === CANALES ? "#correo" : ""}`);
  const r = await syncEmail(getDb(), cfg, { agencyId: active.agencyId, fetchImpl: emailDeps.fetch });
  revalidatePath("/app", "layout");
  const q = r.errors.length ? "error=gmail_fallo_revision" : `ok=gmail_revisado&nuevos=${r.ingested}`;
  redirect(`${back}?${q}${back === CANALES ? "#correo" : ""}`);
}
