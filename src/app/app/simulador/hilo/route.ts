import { getDb, withUser } from "@/db/client";
import { AppError, ERROR_MESSAGES } from "@/server/errors";
import { getAppContext } from "@/server/session";
import { simulatorThread } from "@/server/whatsapp";

/**
 * Lo que ve el celular del simulador (SPEC-007, AC-711): los mensajes del cliente de prueba y las
 * respuestas del equipo. Con ?leer=1 marca leídas las respuestas que el celular ya mostró.
 */
export async function GET(req: Request) {
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  const { user, active } = await getAppContext();
  if (!active) return json({ error: "Inicia sesión de nuevo." }, 401);
  const url = new URL(req.url);
  const contactId = url.searchParams.get("c") ?? "";
  try {
    const thread = await withUser(getDb(), user, (tx) => simulatorThread(tx, user.id, active.agencyId, contactId, url.searchParams.get("leer") === "1"));
    return json(thread);
  } catch (err) {
    if (err instanceof AppError) {
      const status = err.code === "not_found" ? 404 : err.code === "permission_denied" ? 403 : 409;
      return json({ error: err.code === "not_found" ? "Ese cliente de prueba ya no existe." : ERROR_MESSAGES[err.code] }, status);
    }
    throw err;
  }
}
