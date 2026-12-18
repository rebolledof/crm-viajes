/**
 * Next entrega un arreglo cuando un parámetro se repite en la URL (?q=a&q=b).
 * Las pantallas trabajan con un solo valor por nombre: se toma el primero.
 */
export function firstParams(raw: Record<string, string | string[] | undefined>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(raw)) out[k] = Array.isArray(v) ? v[0] : v;
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/**
 * Ruta interna a la que volver después de un formulario: solo dentro de /app/, sin "..", barras
 * invertidas ni "#" (prueba independiente SPEC-010 S-1). Si no cumple, se usa `fallback`.
 */
export function safeAppPath(to: string, fallback: string): string {
  const ok = to.startsWith("/app/") && !to.startsWith("//") && !/(^|\/)\.\.?(\/|$|\?)|\\|#|%2e%2e|%5c/i.test(to);
  return ok ? to : fallback;
}
