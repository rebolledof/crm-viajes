// SPEC-011 · Enviar la cotización al cliente desde el CRM: reglas puras (mensaje sugerido, asunto,
// canal recomendado y límites del texto).
import type { Currency } from "./money";
import { formatAmount, formatQuoteNumber } from "./quotes";

export type QuoteVia = "whatsapp" | "correo";
export const QUOTE_VIA_LABELS: Record<QuoteVia, string> = { whatsapp: "WhatsApp", correo: "Correo" };

/** WhatsApp deja hasta 1.024 caracteres junto a un documento; se deja margen. */
export const QUOTE_WHATSAPP_MAX = 1000;
/** Un correo, igual que una respuesta de la Bandeja. */
export const QUOTE_EMAIL_MAX = 4000;
export const QUOTE_SUBJECT_MAX = 200;
/** Plantilla de WhatsApp para mandar la cotización pasadas 24 horas ({{1}} nombre, {{2}} destino). */
export const QUOTE_TEMPLATE_NAME = "cotizacion_lista";

/** Nombre de pila para el saludo: la primera palabra del nombre (sin tratamientos comunes). */
export function firstName(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter((w) => !/^(sr|sra|srta|don|doña|dr|dra)\.?$/i.test(w));
  return words[0] ?? "";
}

/** Fecha YYYY-MM-DD como 23/12/2026. */
function dayMonthYear(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

/** "Cotización N.º 0014 · Cartagena" (asunto de un correo que abre un hilo nuevo). */
export function quoteEmailSubject(number: number, place: string | null): string {
  const p = (place ?? "").trim();
  return `Cotización N.º ${formatQuoteNumber(number)}${p ? ` · ${p}` : ""}`.slice(0, QUOTE_SUBJECT_MAX);
}

/** Mensaje corto que acompaña el PDF; el asesor lo puede cambiar antes de enviar. */
export function quoteMessage(q: {
  clientName: string;
  number: number;
  destination: string | null;
  title: string;
  total: string | null;
  currency: Currency;
  validUntil: string | null;
  via: QuoteVia;
}): string {
  const name = firstName(q.clientName);
  const place = (q.destination ?? "").trim();
  const what = place ? ` para ${place}` : q.title.trim() ? ` «${q.title.trim()}»` : "";
  const parts = [`Hola${name ? ` ${name}` : ""}, te envío la cotización N.º ${formatQuoteNumber(q.number)}${what}.`];
  if (q.total) parts.push(`Total ${formatAmount(q.total, q.currency)}${q.validUntil ? `, válida hasta el ${dayMonthYear(q.validUntil)}` : ""}.`);
  else if (q.validUntil) parts.push(`Es válida hasta el ${dayMonthYear(q.validUntil)}.`);
  parts.push(q.via === "whatsapp" ? "Cualquier duda me escribes por aquí." : "Cualquier duda me respondes este correo.");
  return parts.join(" ");
}

/** Campos de la plantilla «cotizacion_lista»: nombre y destino (o "tu viaje"). */
export function quoteTemplateParams(clientName: string, destination: string | null): [string, string] {
  return [firstName(clientName) || "hola", (destination ?? "").trim() || "tu viaje"];
}

/**
 * Canal recomendado (alcance 4): el de la conversación más reciente del cliente sobre el viaje. Si
 * escribió por el chat o el formulario (que no llevan archivos), WhatsApp si se puede y si no correo.
 * Si el recomendado no está disponible, el otro; si ninguno, null.
 */
export function recommendedVia(lastChannel: string | null, available: Record<QuoteVia, boolean>): QuoteVia | null {
  const first: QuoteVia = lastChannel === "correo" ? "correo" : "whatsapp";
  const order: QuoteVia[] = lastChannel === null ? ["correo", "whatsapp"] : [first, first === "whatsapp" ? "correo" : "whatsapp"];
  return order.find((v) => available[v]) ?? null;
}

/** Revisa el texto del mensaje y el asunto: devuelve el código del problema o null. */
export function quoteMessageProblem(via: QuoteVia, message: string, subject: string | null, needsSubject: boolean, template: boolean): "quote_message_required" | "quote_message_too_long" | "quote_subject_required" | null {
  const m = message.trim();
  if (!template && !m) return "quote_message_required";
  if (!template && m.length > (via === "whatsapp" ? QUOTE_WHATSAPP_MAX : QUOTE_EMAIL_MAX)) return "quote_message_too_long";
  if (needsSubject && !(subject ?? "").trim()) return "quote_subject_required";
  return null;
}
