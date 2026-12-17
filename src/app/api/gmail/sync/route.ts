import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/db/client";
import { syncEmail } from "@/server/email";
import { gmailConfig } from "@/server/gmail-api";

/**
 * Revisión de Gmail cada minuto (Vercel Cron, SPEC-007 parte 2). Vercel manda
 * "Authorization: Bearer <CRON_SECRET>"; sin ese secreto no hace nada.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const got = req.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  if (secret.length < 16 || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) {
    return new Response("No autorizado", { status: 401 });
  }
  const cfg = gmailConfig();
  if (!cfg) return Response.json({ accounts: 0, ingested: 0, errors: ["gmail_no_configurado"] });
  const r = await syncEmail(getDb(), cfg);
  return Response.json(r, { headers: { "Cache-Control": "no-store" } });
}
