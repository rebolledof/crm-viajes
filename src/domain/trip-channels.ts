// SPEC-008 ① y ②: qué canal va primero en una tarea del viaje y qué va en "Otro canal".
import type { ContactChannels } from "./followups";
import { channelBlock } from "./followups";

export type TripChannel = "bandeja" | "whatsapp" | "correo" | "llamar";

/** Cómo se dice por dónde escribió el cliente ("escribió por el formulario web"). */
export const WROTE_BY: Record<string, string> = { formulario: "el formulario web", chat: "el chat web", correo: "correo", whatsapp: "WhatsApp" };

/**
 * El botón principal de una tarea en la pantalla del viaje (RF-800): si es de escribir (WhatsApp o
 * correo) y el viaje tiene conversación en la Bandeja, se responde ahí; si no, el canal de la tarea.
 * Las tareas sin canal (reunión, recordatorio…) no tienen botón de canal.
 */
export function tripPrimary(kind: string, hasInbox: boolean): TripChannel | null {
  if (kind === "whatsapp" || kind === "correo") return hasInbox ? "bandeja" : kind;
  if (kind === "llamada") return "llamar";
  return null;
}

/** Lo que va en "Otro canal": todos los canales menos el principal, en orden fijo (RF-801). */
export function tripOtherChannels(kind: string, hasInbox: boolean): TripChannel[] {
  const primary = tripPrimary(kind, hasInbox);
  if (!primary) return [];
  const all: TripChannel[] = hasInbox ? ["bandeja", "whatsapp", "correo", "llamar"] : ["whatsapp", "correo", "llamar"];
  return all.filter((c) => c !== primary);
}

/** Motivo por el que no se puede usar un canal, en palabras de la agencia, o null si se puede. */
export function tripChannelBlock(channel: TripChannel, c: ContactChannels | undefined): string | null {
  if (!c) return null;
  if (channel === "whatsapp" || channel === "correo") return channelBlock(channel, c);
  if (channel === "llamar" && !c.phone) {
    return c.phoneUnverified
      ? "El teléfono llegó por el formulario web y está sin verificar. Confírmalo en la ficha del cliente para llamar."
      : "El cliente no tiene teléfono. Agrégalo en su ficha para poder llamar.";
  }
  return null;
}

/** Enlace para llamar desde el celular o el computador. */
export function telLink(e164: string): string {
  return `tel:${e164.replace(/[^\d+]/g, "")}`;
}
