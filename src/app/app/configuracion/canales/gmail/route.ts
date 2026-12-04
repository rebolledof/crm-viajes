import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { can } from "@/domain/permissions";
import { authUrl, gmailConfig } from "@/server/gmail-api";
import { getAppContext } from "@/server/session";
import { GMAIL_STATE_COOKIE, gmailRedirectUri } from "@/server/gmail-oauth";

/** "Conectar Gmail" (SPEC-007 parte 2): lleva al administrador a Google para dar el permiso. */
export async function GET(req: Request) {
  const back = (q: string) => Response.redirect(new URL(`/app/configuracion/canales?${q}#correo`, req.url), 303);
  const { active } = await getAppContext();
  if (!active || !can(active.role, "inbox.manage")) return back("error=permission_denied");
  const cfg = gmailConfig();
  if (!cfg) return back("error=gmail_no_configurado");
  const state = randomBytes(24).toString("base64url");
  // El estado y la agencia viajan en una cookie de 10 minutos: la vuelta de Google debe traer el mismo.
  (await cookies()).set(GMAIL_STATE_COOKIE, `${state}.${active.agencyId}`, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/gmail", maxAge: 600 });
  return Response.redirect(authUrl(cfg, gmailRedirectUri(req), state), 303);
}
