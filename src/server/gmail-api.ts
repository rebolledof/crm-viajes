// SPEC-007 parte 2 · Cliente mínimo de Google OAuth y de la API de Gmail (sin librerías: fetch).
// Todo recibe `fetchImpl` para poder probarlo con un Gmail falso; nada de esto llega al navegador.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { GmailMessage } from "@/domain/email";

export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send"];
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export type GmailConfig = { clientId: string; clientSecret: string; tokenKey: string };

/** Configuración de la app de Google (variables de entorno). null si falta algo. */
export function gmailConfig(env: Record<string, string | undefined> = process.env): GmailConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  const tokenKey = env.GMAIL_TOKEN_KEY?.trim();
  if (!clientId || !clientSecret || !tokenKey || tokenKey.length < 32) return null;
  return { clientId, clientSecret, tokenKey };
}

/** Error de Google: `revoked` cuando el permiso se quitó o venció (hay que volver a conectar). */
export class GmailError extends Error {
  constructor(
    public readonly code: "revoked" | "config" | "history_expired" | "not_found" | "rate_limited" | "failed",
    public readonly status = 0,
  ) {
    super(`gmail_${code}`);
  }
}

// --- Cifrado del token (RF-711): AES-256-GCM con una clave derivada de GMAIL_TOKEN_KEY. ---

const keyFrom = (secret: string) => createHash("sha256").update(secret, "utf8").digest();

export function encryptToken(token: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const data = Buffer.concat([c.update(token, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function decryptToken(cipher: string, secret: string): string {
  const [v, iv, tag, data] = cipher.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new GmailError("revoked");
  try {
    const d = createDecipheriv("aes-256-gcm", keyFrom(secret), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch {
    // Otra clave (GMAIL_TOKEN_KEY cambió): hay que volver a conectar.
    throw new GmailError("revoked");
  }
}

// --- OAuth ---

export function authUrl(cfg: GmailConfig, redirectUri: string, state: string): string {
  const p = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${AUTH_URL}?${p.toString()}`;
}

type Fetch = typeof fetch;

async function tokenRequest(fetchImpl: Fetch, body: Record<string, string>) {
  const res = await fetchImpl(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; scope?: string; error?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    // Solo el código y la descripción de Google (nunca tokens ni secretos), para diagnosticar en los registros.
    console.warn("gmail token", res.status, data.error ?? "", data.error_description ?? "");
    // Solo "invalid_grant" es un permiso quitado o vencido; un ID, secreto o dirección de vuelta
    // equivocados son de configuración (prueba independiente, H-5).
    if (data.error === "invalid_grant") throw new GmailError("revoked", res.status);
    if (data.error === "invalid_client" || data.error === "unauthorized_client" || data.error === "redirect_uri_mismatch") throw new GmailError("config", res.status);
    throw new GmailError("failed", res.status);
  }
  return data;
}

export async function exchangeCode(cfg: GmailConfig, code: string, redirectUri: string, fetchImpl: Fetch = fetch) {
  const t = await tokenRequest(fetchImpl, { code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" });
  const granted = (t.scope ?? "").split(" ");
  return { accessToken: t.access_token!, refreshToken: t.refresh_token ?? null, scopesOk: GMAIL_SCOPES.every((s) => granted.includes(s)) };
}

export async function refreshAccess(cfg: GmailConfig, refreshToken: string, fetchImpl: Fetch = fetch): Promise<string> {
  const t = await tokenRequest(fetchImpl, { refresh_token: refreshToken, client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "refresh_token" });
  return t.access_token!;
}

export async function revokeToken(token: string, fetchImpl: Fetch = fetch): Promise<void> {
  await fetchImpl(`${REVOKE_URL}?token=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => undefined);
}

// --- API de Gmail ---

export class GmailClient {
  constructor(
    private readonly accessToken: string,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  private async call<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchImpl(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${this.accessToken}`, "Content-Type": "application/json", ...(init?.headers ?? {}) } });
    if (res.status === 401) throw new GmailError("revoked", 401);
    if (res.status === 403) {
      // 403: cuota, permisos que faltan o la API de Gmail sin activar (H-5).
      const err = (await res.json().catch(() => ({}))) as { error?: { status?: string; message?: string; errors?: { reason?: string }[] } };
      const reason = `${err.error?.status ?? ""} ${err.error?.errors?.map((e) => e.reason).join(" ") ?? ""} ${err.error?.message ?? ""}`;
      console.warn("gmail api 403", path.split("?")[0], reason.slice(0, 300));
      if (/RESOURCE_EXHAUSTED|rateLimit|userRateLimit|quota/i.test(reason)) throw new GmailError("rate_limited", 403);
      if (/insufficient|scope/i.test(reason)) throw new GmailError("revoked", 403);
      throw new GmailError("config", 403);
    }
    if (res.status === 404) throw new GmailError(path.startsWith("/history") ? "history_expired" : "not_found", 404);
    if (res.status === 429) throw new GmailError("rate_limited", 429);
    if (!res.ok) throw new GmailError("failed", res.status);
    return (await res.json()) as T;
  }

  profile() {
    return this.call<{ emailAddress: string; historyId: string }>("/profile");
  }

  labels() {
    return this.call<{ labels?: { id: string; name: string }[] }>("/labels");
  }

  /** Cambios desde un punto de lectura: mensajes nuevos y etiquetas agregadas (AC-709). */
  history(startHistoryId: string, pageToken?: string) {
    const p = new URLSearchParams({ startHistoryId, maxResults: "100" });
    p.append("historyTypes", "messageAdded");
    p.append("historyTypes", "labelAdded");
    if (pageToken) p.set("pageToken", pageToken);
    return this.call<{
      history?: { id?: string; messagesAdded?: { message: { id: string; threadId: string; labelIds?: string[] } }[]; labelsAdded?: { message: { id: string; threadId: string; labelIds?: string[] } }[] }[];
      historyId: string;
      nextPageToken?: string;
    }>(`/history?${p.toString()}`);
  }

  /** Mensajes desde una fecha (cuando el punto de lectura ya venció). */
  listSince(afterSeconds: number, pageToken?: string) {
    const p = new URLSearchParams({ q: `after:${afterSeconds}`, maxResults: "100" });
    if (pageToken) p.set("pageToken", pageToken);
    return this.call<{ messages?: { id: string; threadId: string }[]; nextPageToken?: string }>(`/messages?${p.toString()}`);
  }

  message(id: string) {
    return this.call<GmailMessage>(`/messages/${encodeURIComponent(id)}?format=full`);
  }

  attachment(messageId: string, attachmentId: string) {
    return this.call<{ data: string; size: number }>(`/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
  }

  send(raw: string, threadId: string | null) {
    return this.call<{ id: string; threadId: string }>("/messages/send", { method: "POST", body: JSON.stringify(threadId ? { raw, threadId } : { raw }) });
  }
}
