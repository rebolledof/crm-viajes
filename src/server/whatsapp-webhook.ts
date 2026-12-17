// SPEC-007 · Aviso (webhook) de la Cloud API de Meta. Solo se acepta con la firma de Meta
// (X-Hub-Signature-256, HMAC SHA-256 del cuerpo con la clave de la app) (RF-709). La base procesa
// el aviso con la misma función que usa el simulador (RF-706) y solo para números conectados.
import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { withAnon, type Db } from "@/db/client";

/** Cuerpo más grande que se acepta (Meta manda avisos pequeños). */
export const MAX_WEBHOOK_BYTES = 512 * 1024;

export function signatureFor(raw: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(raw, "utf8").digest("hex")}`;
}

/** Compara la firma en tiempo constante. Sin clave configurada no se acepta nada. */
export function validSignature(raw: string, header: string | null, secret: string | undefined): boolean {
  if (!secret || !header || !/^sha256=[0-9a-f]{64}$/.test(header)) return false;
  const expected = Buffer.from(signatureFor(raw, secret));
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Verificación inicial de Meta: responde el "challenge" solo con el token configurado. */
export function verifyChallenge(params: URLSearchParams, token: string | undefined): string | null {
  if (!token || params.get("hub.mode") !== "subscribe") return null;
  const given = params.get("hub.verify_token") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const challenge = params.get("hub.challenge") ?? "";
  return /^[A-Za-z0-9_-]{1,200}$/.test(challenge) ? challenge : null;
}

export type WebhookOutcome = { status: 200 | 400 | 401 | 413; processed: number };

/** Procesa un aviso con su firma. Un aviso válido responde 200 aunque no traiga nada nuestro. */
export async function handleWebhook(db: Db, raw: string, signature: string | null, secret: string | undefined): Promise<WebhookOutcome> {
  if (Buffer.byteLength(raw, "utf8") > MAX_WEBHOOK_BYTES) return { status: 413, processed: 0 };
  if (!validSignature(raw, signature, secret)) return { status: 401, processed: 0 };
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return { status: 400, processed: 0 };
  }
  if (!body || typeof body !== "object") return { status: 400, processed: 0 };
  const processed = await withAnon(db, async (tx) => {
    const rows = await tx.execute<{ n: number }>(sql`select app.whatsapp_webhook(${JSON.stringify(body)}::jsonb) as n`);
    return Number(rows[0]?.n ?? 0);
  });
  return { status: 200, processed };
}
