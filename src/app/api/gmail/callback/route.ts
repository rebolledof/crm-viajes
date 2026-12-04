import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getDb, withUser } from "@/db/client";
import { can } from "@/domain/permissions";
import { connectGmail } from "@/server/email";
import { AppError } from "@/server/errors";
import { GmailClient, GmailError, exchangeCode, gmailConfig } from "@/server/gmail-api";
import { GMAIL_STATE_COOKIE, gmailRedirectUri } from "@/server/gmail-oauth";
import { getAppContext } from "@/server/session";

/**
 * Google vuelve aquí con el permiso (SPEC-007 parte 2). Se comprueba que el estado sea el de la
 * cookie, que la persona siga siendo administradora de esa agencia y que Google dio los dos permisos
 * (leer y enviar). El token se guarda cifrado; nunca llega al navegador (RF-711).
 */
export async function GET(req: Request) {
  const back = (q: string) => Response.redirect(new URL(`/app/configuracion/canales?${q}#correo`, req.url), 303);
  const url = new URL(req.url);
  const jar = await cookies();
  const saved = jar.get(GMAIL_STATE_COOKIE)?.value ?? "";
  jar.delete({ name: GMAIL_STATE_COOKIE, path: "/api/gmail" });
  const [state, agencyId] = saved.split(".");
  const got = url.searchParams.get("state") ?? "";
  if (!state || !agencyId || got.length !== state.length || !timingSafeEqual(Buffer.from(got), Buffer.from(state))) return back("error=gmail_vencido");
  if (url.searchParams.get("error")) return back("error=gmail_cancelado");
  const code = url.searchParams.get("code");
  if (!code) return back("error=gmail_cancelado");

  const { user, active } = await getAppContext();
  if (!active || active.agencyId !== agencyId || !can(active.role, "inbox.manage")) return back("error=permission_denied");
  const cfg = gmailConfig();
  if (!cfg) return back("error=gmail_no_configurado");
  try {
    const t = await exchangeCode(cfg, code, gmailRedirectUri(req));
    if (!t.scopesOk) return back("error=gmail_permisos");
    if (!t.refreshToken) return back("error=gmail_fallo_conexion");
    const profile = await new GmailClient(t.accessToken).profile();
    await withUser(getDb(), user, (tx) => connectGmail(tx, user.id, agencyId, cfg, { email: profile.emailAddress, refreshToken: t.refreshToken!, historyId: profile.historyId }));
    return back("ok=gmail_conectado");
  } catch (err) {
    if (err instanceof AppError && err.code === "permission_denied") return back("error=permission_denied");
    if (err instanceof GmailError) return back(err.code === "revoked" ? "error=gmail_otra_cuenta" : "error=gmail_fallo_conexion");
    console.error(err);
    return back("error=gmail_fallo_conexion");
  }
}
