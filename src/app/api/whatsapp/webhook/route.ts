import { getDb } from "@/db/client";
import { handleWebhook, verifyChallenge } from "@/server/whatsapp-webhook";

// SPEC-007 · Dirección que Meta llama con los mensajes y estados de WhatsApp (parte 3: se conecta
// con las variables WHATSAPP_APP_SECRET y WHATSAPP_VERIFY_TOKEN de Vercel). Sin ellas no acepta nada.

/** Verificación de la suscripción en developers.facebook.com. */
export async function GET(request: Request) {
  const challenge = verifyChallenge(new URL(request.url).searchParams, process.env.WHATSAPP_VERIFY_TOKEN);
  if (!challenge) return new Response("Forbidden", { status: 403 });
  return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

export async function POST(request: Request) {
  const raw = await request.text();
  try {
    const r = await handleWebhook(getDb(), raw, request.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET);
    return new Response(null, { status: r.status });
  } catch (err) {
    // Meta reintenta si no recibe 200: el aviso no se pierde.
    console.error("whatsapp webhook", err);
    return new Response(null, { status: 500 });
  }
}
