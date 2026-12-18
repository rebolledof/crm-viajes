/**
 * Plantillas de seguimiento (SPEC-002b). La base de datos crea y cancela las tareas; este módulo
 * da los textos de la interfaz, el permiso de edición por nivel y el relleno de mensajes.
 */
import type { Role } from "./permissions";

export const FOLLOWUP_TRIGGERS = ["creada", "etapa", "ganada", "perdida"] as const;
export type FollowupTrigger = (typeof FOLLOWUP_TRIGGERS)[number];
export const TRIGGER_LABELS: Record<FollowupTrigger, string> = {
  creada: "Se crea un viaje",
  etapa: "El viaje entra en una etapa",
  ganada: "El viaje se gana",
  perdida: "El viaje se pierde",
};

export const EDIT_LEVELS = ["bloqueada", "ajustable", "libre"] as const;
export type EditLevel = (typeof EDIT_LEVELS)[number];
export const EDIT_LEVEL_LABELS: Record<EditLevel, string> = {
  bloqueada: "Bloqueada: el asesor solo la completa",
  ajustable: "Ajustable: el asesor mueve la fecha, la prioridad y el mensaje",
  libre: "Libre: además reasigna y cancela",
};
export const EDIT_LEVEL_SHORT: Record<EditLevel, string> = { bloqueada: "Bloqueada", ajustable: "Ajustable", libre: "Libre" };

export const DELAY_UNITS = ["minutos", "horas_habiles", "dias_habiles", "dias"] as const;
export type DelayUnit = (typeof DELAY_UNITS)[number];
export const DELAY_UNIT_LABELS: Record<DelayUnit, string> = {
  minutos: "minutos",
  horas_habiles: "horas hábiles",
  dias_habiles: "días hábiles",
  dias: "días calendario",
};

const isOneOf =
  <T extends string>(list: readonly T[]) =>
  (v: unknown): v is T =>
    typeof v === "string" && (list as readonly string[]).includes(v);
export const isFollowupTrigger = isOneOf(FOLLOWUP_TRIGGERS);
export const isEditLevel = isOneOf(EDIT_LEVELS);
export const isDelayUnit = isOneOf(DELAY_UNITS);

const SINGULAR: Record<DelayUnit, string> = { minutos: "minuto", horas_habiles: "hora hábil", dias_habiles: "día hábil", dias: "día calendario" };

/** "Al momento", "15 minutos después", "1 día hábil después, a las 10:00", "El mismo día hábil". */
export function describeDelay(amount: number, unit: DelayUnit, atTime?: string | null): string {
  const at = atTime ? `, a las ${atTime.slice(0, 5)}` : "";
  if (amount === 0) {
    if (unit === "dias_habiles") return `El mismo día hábil${at}`;
    if (unit === "dias") return `El mismo día${at}`;
    return "Al momento";
  }
  return `${amount} ${amount === 1 ? SINGULAR[unit] : DELAY_UNIT_LABELS[unit]} después${at}`;
}

export type TaskPermissions = { complete: boolean; adjust: boolean; reassign: boolean; cancel: boolean };

/**
 * Qué puede hacer cada rol con una tarea según su nivel (RF-226). Las tareas creadas a mano no
 * tienen nivel y se comportan como libres. El administrador puede todo; lectura, nada.
 */
export function taskPermissions(role: Role | null | undefined, level: EditLevel | null | undefined): TaskPermissions {
  if (role === "admin") return { complete: true, adjust: true, reassign: true, cancel: true };
  if (role !== "asesor") return { complete: false, adjust: false, reassign: false, cancel: false };
  const l = level ?? "libre";
  return { complete: true, adjust: l !== "bloqueada", reassign: l === "libre", cancel: l === "libre" };
}

/**
 * Rellena {nombre}, {agencia} y {destino} de un mensaje sugerido (también lo que se ve en la tarea,
 * defecto E-01). Del nombre usa solo el primero. Si falta un dato, quita la preposición que lo
 * precede ("a {destino}", "de {agencia}") para que la frase siga siendo natural. Un nombre sin letras
 * (por ejemplo, un teléfono) cuenta como faltante: "Hola, …" en vez de "Hola +57…".
 */
export function fillMessage(template: string, values: { nombre: string; agencia: string; destino?: string | null }): string {
  const first = values.nombre.trim().split(/\s+/)[0] ?? "";
  const vars: Record<string, string> = {
    nombre: /\p{L}/u.test(first) ? first : "",
    agencia: values.agencia.trim(),
    destino: values.destino?.trim() ?? "",
  };
  // Una sola pasada: un dato que trae llaves (un nombre de agencia raro) no se vuelve a reemplazar.
  const text = template.replace(/(\s+(?:a|para|de|en|con)\s+)?\{(nombre|agencia|destino)\}/g, (_m, prep: string | undefined, key: string) =>
    vars[key] ? `${prep ?? ""}${vars[key]}` : "",
  );
  return text
    .replace(/[ \t]+([.,?!:;])/g, "$1")
    .replace(/,([.!?])/g, "$1")
    // Un dato que termina en punto ("EE. UU.", "Co.") seguido del punto de la plantilla: uno solo (H-1).
    .replace(/(?<!\.)\.\.(?!\.)/g, ".")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/ {2,}/g, " ")
    .trim();
}

/** Enlace mailto con asunto y cuerpo; lo abre el programa de correo del asesor. */
export function mailtoLink(email: string, subject: string, body: string): string {
  // El destinatario va codificado: un "?" o "&" en el correo no puede agregar copias ni cambiar el texto.
  return `mailto:${encodeURIComponent(email).replaceAll("%40", "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** Valida "HH:MM" de un <input type="time">. */
export function parseTime(value: string): string | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return m ? `${m[1]}:${m[2]}` : null;
}

/** Qué tiene el contacto para que un botón de WhatsApp o correo funcione (informe de QA, 2 nov 2026). */
export type ContactChannels = {
  phone: boolean;
  whatsappAllowed: boolean;
  email: boolean;
  emailAllowed: boolean;
  /** Tiene un teléfono o correo, pero solo sin verificar (D-14). */
  phoneUnverified?: boolean;
  emailUnverified?: boolean;
};

/**
 * Motivo por el que no se puede abrir el canal de la tarea, en palabras de la agencia, o null si se
 * puede. El servidor vuelve a comprobarlo al abrir (openTaskLink).
 */
export function channelBlock(kind: string, c: ContactChannels | undefined): string | null {
  if (!c) return null;
  if (kind === "whatsapp") {
    if (!c.whatsappAllowed) return "El cliente retiró el permiso para recibir WhatsApp. Usa otro canal y registra el resultado, o actualiza el permiso en su ficha si lo volvió a dar.";
    if (!c.phone && c.phoneUnverified) return "El teléfono llegó por el formulario web y está sin verificar. Confírmalo en la ficha del cliente para escribirle.";
    if (!c.phone) return "El cliente no tiene teléfono. Agrégalo en su ficha para escribirle por WhatsApp.";
  }
  if (kind === "correo") {
    if (!c.emailAllowed) return "El cliente retiró el permiso para recibir correos. Usa otro canal y registra el resultado, o actualiza el permiso en su ficha si lo volvió a dar.";
    if (!c.email && c.emailUnverified) return "El correo llegó por el formulario web y está sin verificar. Confírmalo en la ficha del cliente para escribirle.";
    if (!c.email) return "El cliente no tiene correo. Agrégalo en su ficha para escribirle.";
  }
  return null;
}
