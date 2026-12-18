import { fillMessage } from "./followups";
/** Botón de WhatsApp (SPEC-002 RF-212). Solo abre la app; quien envía es el asesor. */
export const DEFAULT_WHATSAPP_TEMPLATE = "Hola {nombre}, te escribo de {agencia} por tu viaje a {destino}.";

/**
 * Borrador del botón de WhatsApp: sin destino quita "por tu viaje a {destino}" entero; lo demás sigue
 * la misma regla que el mensaje de las tareas (fillMessage, prueba independiente del E-01, H-2).
 */
export function fillWhatsappTemplate(
  template: string,
  values: { nombre: string; agencia: string; destino?: string | null },
): string {
  const text = values.destino?.trim() ? template : template.replace(/ por tu viaje a \{destino\}/g, "");
  return fillMessage(text, values);
}

/** Enlace oficial de clic para chatear: https://wa.me/<número sin +>?text=<mensaje>. */
export function whatsappLink(e164: string, message: string): string {
  const digits = e164.replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export type ConsentRecord = { channel: string; purpose: string; status: "otorgado" | "retirado" };

/**
 * El último registro de cada canal y finalidad manda. Si retiró WhatsApp para servicio, no se ofrece
 * el botón. "Sin registrar" sí lo permite: es respuesta a una consulta del propio cliente.
 */
export function whatsappAllowed(latest: ConsentRecord[]): boolean {
  return !latest.some((c) => c.channel === "whatsapp" && c.purpose === "servicio" && c.status === "retirado");
}
