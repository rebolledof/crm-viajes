// SPEC-006 parte B (RF-603) y C (RF-606): "Lo que sigue". Reglas puras: qué grupo, qué orden y
// qué acción tiene cada cosa pendiente, y una sola fila por cliente con lo más urgente.
import { endOfLocalDay, isTaskKind, type TaskKind } from "./tasks";

export type NextUpTag = "mensaje" | "tarea" | "cotizacion" | "viaje";
export type NextUpGroup = "ahora" | "hoy" | "mas_adelante";

export const NEXT_UP_TAG_LABELS: Record<NextUpTag, string> = { mensaje: "Mensaje", tarea: "Tarea", cotizacion: "Cotización", viaje: "Viaje" };
export const NEXT_UP_GROUP_LABELS: Record<NextUpGroup, string> = { ahora: "Ahora", hoy: "Hoy", mas_adelante: "Más adelante" };
export const NEXT_UP_GROUP_HINTS: Record<NextUpGroup, string> = {
  ahora: "Clientes esperando tu respuesta.",
  hoy: "Tareas de hoy o vencidas, cotizaciones por vencer y viajes sin tarea.",
  mas_adelante: "Tus tareas de los próximos días.",
};

/** ownerId: de quién es (responsable del mensaje, de la tarea o del viaje); null = sin asignar. */
type Base = { key: string; contactId: string; contactName: string; opportunityId: string | null; destination: string | null; stageName: string | null; ownerId: string | null };

/** Un mensaje de un cliente que espera respuesta (conversación abierta mía o sin asignar). */
export type MessageItem = Base & { tag: "mensaje"; conversationId: string; replyDueAt: Date | null; lastInboundAt: Date | null; overdue: boolean; preview: string | null };
/** Una tarea mía abierta. */
export type TaskItemData = Base & {
  tag: "tarea";
  taskId: string;
  title: string;
  kind: string;
  dueAt: Date;
  priority: string;
  templateId: string | null;
  message: string | null;
  editLevel: "libre" | "ajustable" | "bloqueada" | null;
};
/** Una cotización enviada que vence pronto sin respuesta. */
export type QuoteItem = Base & { tag: "cotizacion"; versionId: string; number: number; daysToExpire: number; expiresAt: Date };
/** Un viaje mío abierto sin ninguna tarea. */
export type TripItem = Base & { tag: "viaje"; updatedAt: Date };

export type NextUpItem = MessageItem | TaskItemData | QuoteItem | TripItem;

export type NextUpAction = "responder" | "llamar" | "whatsapp" | "correo" | "hacer" | "revisar_cotizacion" | "decidir";
export const NEXT_UP_ACTION_LABELS: Record<NextUpAction, string> = {
  responder: "Responder",
  llamar: "Llamar",
  whatsapp: "Escribir por WhatsApp",
  correo: "Escribir correo",
  hacer: "Hacer",
  revisar_cotizacion: "Revisar cotización",
  decidir: "Decidir qué sigue",
};

export function nextUpAction(item: NextUpItem): NextUpAction {
  switch (item.tag) {
    case "mensaje":
      return "responder";
    case "cotizacion":
      return "revisar_cotizacion";
    case "viaje":
      return "decidir";
    case "tarea": {
      const kind: TaskKind | null = isTaskKind(item.kind) ? item.kind : null;
      return kind === "llamada" ? "llamar" : kind === "whatsapp" ? "whatsapp" : kind === "correo" ? "correo" : "hacer";
    }
  }
}

/** Grupo según el alcance 5: mensajes ahora; vencido u hoy, cotizaciones y viajes sin tarea hoy; el resto después. */
export function nextUpGroup(item: NextUpItem, now: Date): NextUpGroup {
  if (item.tag === "mensaje") return "ahora";
  if (item.tag === "tarea") return item.dueAt.getTime() < endOfLocalDay(now).getTime() ? "hoy" : "mas_adelante";
  return "hoy";
}

const GROUP_RANK: Record<NextUpGroup, number> = { ahora: 0, hoy: 1, mas_adelante: 2 };
const FAR = 8.64e15;

/** Cuándo vence: lo que vence antes va primero. Un viaje sin tarea no vence; va al final de "Hoy". */
function dueTime(item: NextUpItem): number {
  switch (item.tag) {
    case "mensaje":
      return item.replyDueAt?.getTime() ?? item.lastInboundAt?.getTime() ?? FAR;
    case "tarea":
      return item.dueAt.getTime();
    case "cotizacion":
      return item.expiresAt.getTime();
    case "viaje":
      return FAR + item.updatedAt.getTime(); // después de todo lo que vence; el más quieto primero
  }
}

/** Orden total: grupo, luego en "Ahora" primero los sin responder, luego lo que vence antes. */
export function compareNextUp(a: NextUpItem, b: NextUpItem, now: Date): number {
  const g = GROUP_RANK[nextUpGroup(a, now)] - GROUP_RANK[nextUpGroup(b, now)];
  if (g) return g;
  const o = Number(b.tag === "mensaje" && b.overdue) - Number(a.tag === "mensaje" && a.overdue);
  if (o) return o;
  return dueTime(a) - dueTime(b) || a.key.localeCompare(b.key);
}

export type NextUpRow = { contactId: string; contactName: string; group: NextUpGroup; main: NextUpItem; more: NextUpItem[] };

/** Una fila por cliente (alcance 6): la cosa más urgente y "y N cosas más". */
export function buildNextUp(items: NextUpItem[], now: Date): Record<NextUpGroup, NextUpRow[]> {
  const sorted = [...items].sort((a, b) => compareNextUp(a, b, now));
  const byContact = new Map<string, NextUpRow>();
  for (const item of sorted) {
    const row = byContact.get(item.contactId);
    if (row) row.more.push(item);
    else byContact.set(item.contactId, { contactId: item.contactId, contactName: item.contactName, group: nextUpGroup(item, now), main: item, more: [] });
  }
  const out: Record<NextUpGroup, NextUpRow[]> = { ahora: [], hoy: [], mas_adelante: [] };
  for (const row of byContact.values()) out[row.group].push(row);
  return out;
}

/** La cosa más urgente de un cliente (parte C, RF-606): misma regla que Mi día. */
export function mostUrgent(items: NextUpItem[], now: Date): NextUpItem | null {
  return [...items].sort((a, b) => compareNextUp(a, b, now))[0] ?? null;
}

export function moreLabel(n: number): string | null {
  return n <= 0 ? null : n === 1 ? "y 1 cosa más" : `y ${n} cosas más`;
}

/** Texto corto de lo que es cada cosa, para la lista de "y N cosas más". */
export function nextUpTitle(item: NextUpItem): string {
  switch (item.tag) {
    case "mensaje":
      return item.overdue ? "Mensaje sin responder" : "Mensaje esperando respuesta";
    case "tarea":
      return item.title;
    case "cotizacion":
      return `Cotización N.º ${String(item.number).padStart(4, "0")} ${item.daysToExpire === 0 ? "vence hoy" : item.daysToExpire === 1 ? "vence mañana" : `vence en ${item.daysToExpire} días`}`;
    case "viaje":
      return "Viaje sin tarea: decide qué sigue";
  }
}

/** Las cinco palabras (alcance 9) para el recuadro "¿Qué es cada cosa?". */
export const FIVE_WORDS: { word: string; meaning: string }[] = [
  { word: "Cliente", meaning: "La persona." },
  { word: "Viaje", meaning: "Lo que quiere comprar; avanza por etapas." },
  { word: "Mensaje", meaning: "Lo que escribió; se responde en la Bandeja." },
  { word: "Tarea", meaning: "Algo que tú haces en una fecha." },
  { word: "Cotización", meaning: "El precio en PDF." },
];
