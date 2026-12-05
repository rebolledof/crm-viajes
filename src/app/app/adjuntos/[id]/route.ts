import { getDb, withUser } from "@/db/client";
import { AppError } from "@/server/errors";
import { getAppContext } from "@/server/session";
import { attachmentFile } from "@/server/whatsapp";

// Tipos que el navegador puede mostrar sin riesgo dentro del CRM. Todo lo demás se descarga.
const INLINE = new Set(["image/jpeg", "image/png", "image/webp", "audio/ogg", "audio/mpeg", "audio/mp4", "audio/aac", "audio/amr", "video/mp4", "video/3gpp", "application/pdf"]);

/** Nombre seguro para la cabecera: ASCII simple y el original codificado (RFC 6266). */
function disposition(kind: "inline" | "attachment", name: string): string {
  const ascii = name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "archivo";
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name.slice(0, 200))}`;
}

/**
 * Archivo de un mensaje de WhatsApp (SPEC-007, RF-705): solo con sesión y de la agencia activa;
 * RLS deja ver solo los de la agencia. Otro id responde 404 sin revelar si existe.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const notFound = () => new Response("No encontramos este archivo.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const { user, active } = await getAppContext();
  if (!active) return notFound();
  const { id } = await params;
  try {
    const f = await withUser(getDb(), user, (tx) => attachmentFile(tx, user.id, active.agencyId, id));
    const mime = f.mimeType.split(";")[0].trim().toLowerCase();
    const inline = INLINE.has(mime) && new URL(req.url).searchParams.get("descargar") !== "1";
    const ext = mime.split("/")[1]?.replace(/[^a-z0-9]/g, "") ?? "bin";
    return new Response(new Uint8Array(f.data), {
      headers: {
        "Content-Type": inline ? mime : "application/octet-stream",
        "Content-Disposition": disposition(inline ? "inline" : "attachment", f.fileName ?? `${f.kind}.${ext}`),
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        // El visor de PDF del navegador no abre con "sandbox"; el resto queda aislado.
        "Content-Security-Policy": mime === "application/pdf" && inline ? "default-src 'none'; object-src 'self'" : "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (err) {
    if (err instanceof AppError && (err.code === "not_found" || err.code === "permission_denied" || err.code === "invalid_input")) return notFound();
    throw err;
  }
}
