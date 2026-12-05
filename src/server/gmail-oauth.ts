// Vuelta de Google al conectar Gmail (SPEC-007 parte 2).
export const GMAIL_STATE_COOKIE = "crm_gmail_estado";

/** Dirección de vuelta registrada en la app de Google: la misma dirección por la que se entró. */
export function gmailRedirectUri(req: Request): string {
  return new URL("/api/gmail/callback", req.url).toString();
}
