// SPEC-006 parte C (alcance 13, RF-607): la línea de tiempo del cliente. Reglas puras: qué
// etiqueta lleva cada cosa, a dónde lleva y cómo se ordena.

export type TimelineTag = "cliente" | "viaje" | "mensaje" | "tarea" | "cotizacion";
export const TIMELINE_TAG_LABELS: Record<TimelineTag, string> = { cliente: "Cliente", viaje: "Viaje", mensaje: "Mensaje", tarea: "Tarea", cotizacion: "Cotización" };

export type TimelineEntry =
  | { source: "actividad"; key: string; at: Date; actorId: string | null; tag: TimelineTag; href: string | null; kind: string; data: Record<string, unknown> }
  | { source: "mensaje"; key: string; at: Date; actorId: string | null; tag: "mensaje"; href: string; direction: "entrante" | "saliente"; via: string; preview: string; writtenName: string | null; conversationId: string;
      /** SPEC-007: tipo de mensaje, estado del envío, si salió desde Gmail y si la conversación es del simulador. */
      kind: string; deliveryStatus: string | null; deliveryError: string | null; sentFrom: string | null; simulated: boolean }
  | {
      source: "cotizacion";
      key: string;
      at: Date;
      actorId: string | null;
      tag: "cotizacion";
      href: string;
      event: "enviada" | "aceptada" | "rechazada";
      number: number;
      version: number;
      saleTotal: string | null;
      saleCurrency: string;
    };

/** Las actividades que ya se ven como mensaje no se repiten. */
export const TIMELINE_SKIPPED_KINDS = new Set(["bandeja.recibido", "bandeja.respuesta"]);

export function activityTag(kind: string): TimelineTag {
  if (kind.startsWith("tarea.") || kind.startsWith("seguimiento.")) return "tarea";
  if (kind.startsWith("cotizacion.")) return "cotizacion";
  if (kind.startsWith("oportunidad.") || kind === "bandeja.oportunidad") return "viaje";
  if (kind.startsWith("bandeja.")) return "mensaje";
  return "cliente";
}

/** A dónde lleva una actividad para verla completa. */
export function activityHref(kind: string, data: Record<string, unknown>, opportunityId: string | null): string | null {
  const conv = typeof data.conversacion === "string" ? data.conversacion : null;
  if (kind.startsWith("bandeja.") && conv) return `/app/bandeja?f=todas&c=${conv}`;
  if (opportunityId) return `/app/oportunidades/${opportunityId}`;
  return null;
}

/** Lo más reciente arriba; con la misma hora, un orden estable. */
export function mergeTimeline(lists: TimelineEntry[][], limit: number): { entries: TimelineEntry[]; hasMore: boolean } {
  const all = lists.flat().sort((a, b) => b.at.getTime() - a.at.getTime() || a.key.localeCompare(b.key));
  return { entries: all.slice(0, limit), hasMore: all.length > limit };
}

// SPEC-008 (alcance 10, RF-805): filtros de la línea de tiempo del viaje.
export const TIMELINE_FILTERS = ["todo", "mensaje", "tarea", "viaje", "cotizacion"] as const;
export type TimelineFilter = (typeof TIMELINE_FILTERS)[number];
export const TIMELINE_FILTER_LABELS: Record<TimelineFilter, string> = { todo: "Todo", mensaje: "Mensajes", tarea: "Tareas", viaje: "Viaje", cotizacion: "Cotizaciones" };

export function parseTimelineFilter(value: unknown): TimelineFilter {
  return typeof value === "string" && (TIMELINE_FILTERS as readonly string[]).includes(value) ? (value as TimelineFilter) : "todo";
}

/** Qué fuentes entran con cada filtro (las actividades se filtran aparte, por su etiqueta). */
export function timelineSources(filter: TimelineFilter): { messages: boolean; quotes: boolean } {
  return { messages: filter === "todo" || filter === "mensaje", quotes: filter === "todo" || filter === "cotizacion" };
}

/**
 * Las actividades de cada etiqueta, por prefijo del tipo, con la misma regla que `activityTag`.
 * La consulta las usa para filtrar en la base (RF-805): así el límite cuenta solo lo filtrado.
 */
export const TIMELINE_TAG_KINDS: Record<Exclude<TimelineTag, "cliente">, { prefix: string[]; exact: string[]; not: string[] }> = {
  tarea: { prefix: ["tarea.", "seguimiento."], exact: [], not: [] },
  cotizacion: { prefix: ["cotizacion."], exact: [], not: [] },
  viaje: { prefix: ["oportunidad."], exact: ["bandeja.oportunidad"], not: [] },
  mensaje: { prefix: ["bandeja."], exact: [], not: ["bandeja.oportunidad"] },
};

const FILE_KINDS: Record<string, string> = { imagen: "una foto", audio: "un audio", video: "un video", documento: "un documento", sticker: "un sticker", ubicacion: "una ubicación", contacto: "los datos de una persona" };

/** Lo que se muestra de un mensaje: su texto o, si es un archivo sin texto, qué se envió. */
export function messagePreview(kind: string, body: string): string {
  const text = body.length > 160 ? `${body.slice(0, 157)}…` : body;
  if (text.trim()) return text;
  return FILE_KINDS[kind] ? `(${FILE_KINDS[kind]})` : "(mensaje sin texto)";
}
