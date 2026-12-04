// SPEC-007 · WhatsApp en la bandeja: reglas puras. El formato de los avisos (webhook) es el de la
// Cloud API de Meta, para que el simulador y el número real usen el mismo camino (RF-706).
import { normalizePhone } from "./phone";

/** Ventana para responder libremente desde el último mensaje del cliente (alcance 14). */
export const WINDOW_MS = 24 * 60 * 60 * 1000;
/** Con menos de esto, el aviso de la ventana se vuelve ámbar. */
export const WINDOW_WARN_MS = 2 * 60 * 60 * 1000;
/** Archivo más grande que acepta el simulador (límite de las acciones del servidor). */
export const SIM_MAX_FILE = 2_621_440;

export type WaWindow = { open: boolean; endsAt: Date | null; warn: boolean };

export function whatsappWindow(lastInboundAt: Date | null, now: Date): WaWindow {
  if (!lastInboundAt) return { open: false, endsAt: null, warn: false };
  const endsAt = new Date(lastInboundAt.getTime() + WINDOW_MS);
  const left = endsAt.getTime() - now.getTime();
  return { open: left > 0, endsAt, warn: left > 0 && left < WINDOW_WARN_MS };
}

// ---------------------------------------------------------------------------------------------
// Avisos con el formato de Meta.

export type WaMediaType = "image" | "audio" | "video" | "document" | "sticker";

export type WaInboundMessage = {
  id: string;
  from?: string;
  from_user_id?: string;
  timestamp: string;
  type: "text" | WaMediaType | "location" | "contacts" | "reaction" | "button" | "interactive" | string;
  text?: { body: string };
  image?: { id: string; mime_type: string; caption?: string };
  audio?: { id: string; mime_type: string; voice?: boolean };
  video?: { id: string; mime_type: string; caption?: string };
  document?: { id: string; mime_type: string; filename?: string; caption?: string };
  sticker?: { id: string; mime_type: string };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  reaction?: { message_id: string; emoji: string };
};

export type WaStatus = {
  id: string;
  status: "sent" | "delivered" | "read" | "failed";
  timestamp: string;
  recipient_id?: string;
  errors?: { code: number; title?: string }[];
};

export type WaValue = {
  messaging_product: "whatsapp";
  metadata: { display_phone_number: string; phone_number_id: string };
  contacts?: { profile: { name: string }; wa_id?: string; user_id?: string }[];
  messages?: WaInboundMessage[];
  statuses?: WaStatus[];
};

export type WaWebhookBody = {
  object: "whatsapp_business_account";
  entry: { id: string; changes: { field: "messages"; value: WaValue }[] }[];
};

/** Envuelve un "value" como lo manda Meta: un aviso con una entrada y un cambio. */
export function webhookBody(value: WaValue, accountId = "0"): WaWebhookBody {
  return { object: "whatsapp_business_account", entry: [{ id: accountId, changes: [{ field: "messages", value }] }] };
}

const unix = (d: Date) => String(Math.floor(d.getTime() / 1000));

/** Mensaje de un cliente, como lo armaría Meta. El teléfono va en dígitos, sin "+". */
export function inboundValue(
  phoneNumberId: string,
  input: { id: string; from: string; name: string; at: Date; text?: string; media?: { type: WaMediaType; id: string; mime: string; fileName?: string; caption?: string } },
): WaValue {
  const msg: WaInboundMessage = { id: input.id, from: input.from, timestamp: unix(input.at), type: input.media ? input.media.type : "text" };
  if (input.media) {
    const m = input.media;
    if (m.type === "audio") msg.audio = { id: m.id, mime_type: m.mime, voice: m.mime.startsWith("audio/ogg") };
    else if (m.type === "document") msg.document = { id: m.id, mime_type: m.mime, filename: m.fileName, caption: m.caption || undefined };
    else if (m.type === "sticker") msg.sticker = { id: m.id, mime_type: m.mime };
    else msg[m.type] = { id: m.id, mime_type: m.mime, caption: m.caption || undefined };
  } else {
    msg.text = { body: input.text ?? "" };
  }
  return {
    messaging_product: "whatsapp",
    metadata: { display_phone_number: "SIMULADOR", phone_number_id: phoneNumberId },
    contacts: [{ profile: { name: input.name }, wa_id: input.from }],
    messages: [msg],
  };
}

/** Estados de mensajes enviados (enviado, entregado, leído, no entregado), como los manda Meta. */
export function statusValue(phoneNumberId: string, statuses: { id: string; status: WaStatus["status"]; to: string; at: Date; errorCode?: number }[]): WaValue {
  return {
    messaging_product: "whatsapp",
    metadata: { display_phone_number: "SIMULADOR", phone_number_id: phoneNumberId },
    statuses: statuses.map((s) => ({
      id: s.id,
      status: s.status,
      timestamp: unix(s.at),
      recipient_id: s.to,
      ...(s.errorCode ? { errors: [{ code: s.errorCode }] } : {}),
    })),
  };
}

/** Tipo de archivo de WhatsApp según el tipo MIME. */
export function mediaTypeFor(mime: string): WaMediaType {
  if (mime.startsWith("image/webp")) return "sticker";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  return "document";
}

/** Tipos de archivo que acepta el simulador (los mismos que acepta WhatsApp). */
export const SIM_ACCEPT = "image/jpeg,image/png,image/webp,audio/ogg,audio/mpeg,audio/mp4,audio/aac,video/mp4,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function simFileAllowed(mime: string): boolean {
  return SIM_ACCEPT.split(",").includes(mime.split(";")[0].trim());
}

/** Teléfono del cliente de prueba en dígitos (como lo manda Meta) o null si no es válido. */
export function waDigits(raw: string): string | null {
  const e164 = normalizePhone(raw);
  return e164 ? e164.slice(1) : null;
}

// ---------------------------------------------------------------------------------------------
// Plantillas (alcance 16).

export type TemplateCategory = "servicio" | "promocion";
export const TEMPLATE_CATEGORY_LABELS: Record<TemplateCategory, string> = { servicio: "Servicio", promocion: "Promoción" };
export const TEMPLATE_STATUS_LABELS = { en_revision: "En revisión", aprobada: "Aprobada", rechazada: "Rechazada" } as const;

/**
 * Cuántos campos tiene el texto ({{1}}, {{2}}…). Meta exige que vayan seguidos desde 1. Devuelve
 * null si están salteados, pasan de 10 o hay llaves mal escritas.
 */
export function templateParamCount(body: string): number | null {
  const found = [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  const stripped = body.replace(/\{\{\s*\d+\s*\}\}/g, "");
  if (/\{\{|\}\}/.test(stripped)) return null;
  const distinct = [...new Set(found)].sort((a, b) => a - b);
  if (distinct.length > 10) return null;
  if (distinct.some((n, i) => n !== i + 1)) return null;
  return distinct.length;
}

/** Texto de la plantilla con sus campos llenos, como lo verá el cliente. */
export function renderTemplate(body: string, params: string[]): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (all, n: string) => {
    const v = params[Number(n) - 1];
    return v === undefined || v === "" ? all : v;
  });
}

/** Un campo de plantilla: Meta no acepta saltos de línea, tabulaciones ni más de 4 espacios seguidos. */
export function templateParamProblem(value: string): string | null {
  const v = value.trim();
  if (!v) return "Llena este campo.";
  if (v.length > 200) return "Máximo 200 caracteres.";
  if (/[\n\r\t]/.test(v)) return "Sin saltos de línea: escríbelo en una sola línea.";
  if (/ {5,}/.test(v)) return "Quita los espacios seguidos.";
  return null;
}

/** Nombre para Meta a partir del título: minúsculas, sin tildes, con guion bajo. */
export function templateNameFrom(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

/** Plantillas de ejemplo que se crean al encender WhatsApp. */
export const SAMPLE_TEMPLATES: { name: string; category: TemplateCategory; body: string }[] = [
  { name: "cotizacion_lista", category: "servicio", body: "Hola {{1}}, tu cotización para {{2}} está lista. ¿Te la explico por aquí o prefieres una llamada?" },
  { name: "seguimiento_consulta", category: "servicio", body: "Hola {{1}}, te escribo de {{2}} para saber si sigues pensando en tu viaje. Cuéntame si te ayudo con algo." },
  { name: "recordatorio_pago", category: "servicio", body: "Hola {{1}}, te recordamos que el pago de tu viaje a {{2}} vence el {{3}}. Si ya lo hiciste, ignora este mensaje." },
];

// ---------------------------------------------------------------------------------------------
// Estado del envío (alcance 17).

export type DeliveryStatus = "enviando" | "enviado" | "entregado" | "leido" | "fallido";

export const DELIVERY_LABELS: Record<DeliveryStatus, string> = {
  enviando: "Enviando…",
  enviado: "Enviado",
  entregado: "Entregado",
  leido: "Leído",
  fallido: "No se entregó",
};

/** Motivo de "No se entregó" en lenguaje de la agencia, según el código de error de Meta. */
export function deliveryErrorMessage(code: string | null): string {
  switch (code) {
    case "131047":
    case "ventana_cerrada":
      return "Pasaron 24 horas desde el último mensaje del cliente: usa una plantilla.";
    case "131026":
      return "El número no tiene WhatsApp o no pudo recibir el mensaje.";
    case "131050":
      return "El cliente pidió no recibir mensajes de promoción de la agencia.";
    case "131049":
      return "WhatsApp no lo entregó para no saturar al cliente. Intenta más tarde o con una plantilla de servicio.";
    case "131021":
      return "No se puede enviar un mensaje al mismo número de la agencia.";
    case "131030":
      return "Con el número de prueba de Meta solo puedes escribir a los 5 teléfonos registrados en la app.";
    case "132000":
    case "132001":
    case "132012":
      return "La plantilla no coincide con la aprobada en Meta. Revísala en Configuración › Plantillas de WhatsApp.";
    case "130429":
    case "131056":
      return "Se enviaron demasiados mensajes seguidos. Espera unos minutos y reintenta.";
    case "gmail_sin_conexion":
      return "Se perdió la conexión con Gmail. El administrador debe volver a conectarla en Configuración › Canales; después pulsa Reintentar.";
    case "gmail_sin_configurar":
      return "Falta configurar la app de Google del CRM. Avísale al administrador.";
    case "gmail_limite":
      return "Gmail frenó los envíos por un momento. Espera unos minutos y reintenta.";
    case "gmail_fallo":
      return "Gmail no aceptó el correo. Reintenta y, si se repite, avísale al administrador.";
    case "sin_conexion":
      return "WhatsApp no está conectado. Pide al administrador que lo revise en Configuración › Canales.";
    default:
      return "WhatsApp no lo pudo entregar. Reintenta y, si se repite, avísale al administrador.";
  }
}

/** ¿Tiene sentido reintentar el mismo texto? Si la ventana se cerró, lo que sirve es una plantilla. */
export function retryIsTemplate(code: string | null): boolean {
  return code === "131047" || code === "ventana_cerrada";
}
