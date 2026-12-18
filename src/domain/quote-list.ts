// SPEC-009 · Lista de cotizaciones: reglas puras (pestañas, cajas, siguiente paso y búsqueda).
import { sumAmounts, colombiaToday, daysToExpire, displayStatus, type QuoteDisplayStatus, type QuoteStatus } from "./quotes";
import type { Currency } from "./money";

export const QUOTE_TABS = ["todas", "por_terminar", "esperando", "aceptadas", "cerradas"] as const;
export type QuoteTab = (typeof QUOTE_TABS)[number];
export const QUOTE_TAB_LABELS: Record<QuoteTab, string> = {
  todas: "Todas",
  por_terminar: "Por terminar",
  esperando: "Esperando al cliente",
  aceptadas: "Aceptadas",
  cerradas: "Rechazadas o vencidas",
};
export function parseQuoteTab(raw: string | undefined): QuoteTab {
  return (QUOTE_TABS as readonly string[]).includes(raw ?? "") ? (raw as QuoteTab) : "todas";
}

/** Vencen pronto: las mismas reglas de Mi día (hoy o en los próximos 2 días). */
export const SOON_DAYS = 2;

export type ListVersion = {
  id: string;
  version: number;
  status: QuoteStatus;
  validUntil: string | null;
  saleCurrency: Currency;
  /** Total congelado al enviar; en un borrador, la suma de sus servicios si el rol ve costes. */
  saleTotal: string | null;
  sentAt: Date | null;
  decidedAt: Date | null;
  updatedAt: Date;
  /** SPEC-011: último envío desde el CRM (canal y estado); null si la mandó el asesor por su cuenta. */
  delivery?: { via: "whatsapp" | "correo"; status: string | null } | null;
};

/** "por WhatsApp · Entregado", "por correo · No se entregó" o "la mandó el asesor" (SPEC-011 alcance 13). */
export function deliveryLine(d: ListVersion["delivery"]): string {
  if (!d) return "la mandó el asesor";
  const status = { enviando: "enviando", enviado: "enviado", entregado: "entregado", leido: "leído", fallido: "no se entregó" }[d.status ?? "enviado"] ?? "enviado";
  return `por ${d.via === "whatsapp" ? "WhatsApp" : "correo"} · ${status}`;
}

/** Lo que falta en un borrador (solo se sabe si el rol ve costes). */
export type DraftFacts = { items: number; needsRate: boolean };

export type ListQuote = {
  id: string;
  number: number;
  clientName: string;
  destination: string | null;
  travelStart: string | null;
  travelEnd: string | null;
  travelers: number | null;
  opportunityId: string;
  ownerId: string | null;
  versions: ListVersion[];
  draftFacts: DraftFacts | null;
};

export type NextStep =
  | { kind: "agregar"; label: "Agregar servicios"; hint: string }
  | { kind: "terminar"; label: "Terminar y enviar"; hint: string }
  | { kind: "ver_borrador"; label: "Ver"; hint: string }
  | { kind: "responder"; label: "Registrar respuesta"; hint: string }
  | { kind: "reintentar"; label: "Reintentar el envío"; hint: string }
  | { kind: "viaje"; label: "Ver el viaje"; hint: string }
  | { kind: "ver"; label: "Ver"; hint: string };

export type QuoteRow = ListQuote & {
  /** Versión principal (RF-901): el borrador abierto, o la última no borrador. */
  main: ListVersion;
  draft: ListVersion | null;
  /** Última versión no borrador (la que vio el cliente). */
  current: ListVersion | null;
  displayStatus: QuoteDisplayStatus;
  tab: Exclude<QuoteTab, "todas">;
  /** Días para que venza la última enviada (0 = hoy), o null. */
  daysToExpire: number | null;
  next: NextStep;
  lastActivity: Date;
};

function expiryText(days: number): string {
  return days === 0 ? "vence hoy" : days === 1 ? "vence mañana" : `vence en ${days} días`;
}

/** Lo que falta para enviar un borrador, en palabras de la agencia (AC-906). */
export function missingForDraft(draft: ListVersion, facts: DraftFacts, today: string): string[] {
  const out: string[] = [];
  if (facts.items === 0) out.push("servicios");
  if (!draft.validUntil || draft.validUntil < today) out.push("vigencia");
  if (facts.needsRate) out.push("tipo de cambio");
  return out;
}

/** Fila de la lista: versión principal, pestaña y siguiente paso (RF-901, RF-902; AC-901, AC-906). */
export function toRow(q: ListQuote, now: Date, canWrite: boolean): QuoteRow | null {
  const sorted = [...q.versions].sort((a, b) => b.version - a.version);
  const draft = sorted.find((v) => v.status === "borrador") ?? null;
  const current = sorted.find((v) => v.status !== "borrador") ?? null;
  const main = draft ?? current;
  if (!main) return null;
  const today = colombiaToday(now);
  const shown = displayStatus(main.status, main.validUntil, today);
  const currentShown = current ? displayStatus(current.status, current.validUntil, today) : null;
  const days = current ? daysToExpire(current.status, current.validUntil, today) : null;
  const tab: QuoteRow["tab"] = draft ? "por_terminar" : currentShown === "enviada" ? "esperando" : currentShown === "aceptada" ? "aceptadas" : "cerradas";
  let next: NextStep;
  if (draft) {
    if (!canWrite || !q.draftFacts) next = { kind: "ver_borrador", label: "Ver", hint: "En preparación" };
    else {
      const missing = missingForDraft(draft, q.draftFacts, today);
      next =
        q.draftFacts.items === 0
          ? { kind: "agregar", label: "Agregar servicios", hint: `Falta: ${missing.join(", ")}` }
          : { kind: "terminar", label: "Terminar y enviar", hint: missing.length ? `Falta: ${missing.join(", ")}` : "Lista para enviar" };
    }
  } else if (currentShown === "enviada" && canWrite && current?.delivery?.status === "fallido") {
    // SPEC-011: el mensaje con el PDF no le llegó al cliente; lo primero es reintentarlo.
    next = { kind: "reintentar", label: "Reintentar el envío", hint: `El ${current.delivery.via === "whatsapp" ? "WhatsApp" : "correo"} no se entregó` };
  } else if (currentShown === "enviada") {
    next = { kind: "responder", label: "Registrar respuesta", hint: days === null ? "Sin fecha de vencimiento" : expiryText(days) };
  } else if (currentShown === "aceptada") {
    next = { kind: "viaje", label: "Ver el viaje", hint: "El cliente aceptó" };
  } else {
    next = { kind: "ver", label: "Ver", hint: currentShown === "vencida" ? "Venció sin respuesta: llama al cliente o crea una versión nueva" : "El cliente la rechazó" };
  }
  const lastActivity = new Date(Math.max(...q.versions.map((v) => Math.max(v.updatedAt.getTime(), v.sentAt?.getTime() ?? 0, v.decidedAt?.getTime() ?? 0))));
  return { ...q, main, draft, current, displayStatus: shown, tab, daysToExpire: days, next, lastActivity };
}

/** Suma por moneda: "41.300.000 COP · 1.200 USD" la arma la pantalla. */
export type Sums = Partial<Record<Currency, string>>;

function addSum(sums: Sums, currency: Currency, amount: string | null): void {
  if (amount === null) return;
  sums[currency] = sumAmounts([sums[currency] ?? "0", amount]);
}

export type QuoteTiles = {
  porTerminar: number;
  esperando: { count: number; sums: Sums };
  vencenPronto: number;
  aceptadasMes: { count: number; sums: Sums };
  tabs: Record<QuoteTab, number>;
};

/** Cajas y números de las pestañas (alcance 2; RF-902, RF-903). */
export function tiles(rows: QuoteRow[], now: Date): QuoteTiles {
  const month = colombiaToday(now).slice(0, 7);
  const out: QuoteTiles = {
    porTerminar: 0,
    esperando: { count: 0, sums: {} },
    vencenPronto: 0,
    aceptadasMes: { count: 0, sums: {} },
    tabs: { todas: rows.length, por_terminar: 0, esperando: 0, aceptadas: 0, cerradas: 0 },
  };
  for (const r of rows) {
    out.tabs[r.tab] += 1;
    if (r.tab === "por_terminar") out.porTerminar += 1;
    if (r.tab === "esperando" && r.current) {
      out.esperando.count += 1;
      addSum(out.esperando.sums, r.current.saleCurrency, r.current.saleTotal);
    }
    if (r.daysToExpire !== null && r.daysToExpire <= SOON_DAYS) out.vencenPronto += 1;
    if (r.current?.status === "aceptada" && r.current.decidedAt && colombiaToday(r.current.decidedAt).slice(0, 7) === month) {
      out.aceptadasMes.count += 1;
      addSum(out.aceptadasMes.sums, r.current.saleCurrency, r.current.saleTotal);
    }
  }
  return out;
}

/** Texto sin tildes ni mayúsculas para buscar ("Cartagena" ≈ "carta"). */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Búsqueda por cliente, destino o número (AC-905). */
export function matchesSearch(r: Pick<ListQuote, "number" | "clientName" | "destination">, term: string): boolean {
  const t = fold(term.trim());
  if (!t) return true;
  const digits = t.replace(/^n\.?\s*º?\s*/, "").replace(/^0+/, "");
  if (/^\d+$/.test(digits) && String(r.number) === digits) return true;
  return fold(r.clientName).includes(t) || fold(r.destination ?? "").includes(t);
}

/** Orden de cada pestaña: lo más urgente o lo más reciente primero. */
export function sortRows(rows: QuoteRow[], tab: QuoteTab): QuoteRow[] {
  const copy = [...rows];
  if (tab === "esperando") return copy.sort((a, b) => (a.daysToExpire ?? 9999) - (b.daysToExpire ?? 9999) || b.number - a.number);
  return copy.sort((a, b) => b.lastActivity.getTime() - a.lastActivity.getTime() || b.number - a.number);
}
