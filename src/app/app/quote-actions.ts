"use server";

// Acciones de servidor del cotizador (SPEC-004 parte 2). La agencia sale de la sesión verificada;
// los permisos los revisan los casos de uso y la base (RLS y triggers).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/form";
import { getDb, withUser } from "@/db/client";
import { AppError, CODE_FIELDS, errorMessage, type ErrorCode } from "@/server/errors";
import { createNextVersion, createQuote, decideQuoteVersion, saveCatalogService, saveDraftPart, sendQuoteVersion, updateQuoteSettings, type DraftItemInput, type DraftPart } from "@/server/quotes";
import { requireActiveAgency } from "@/server/session";
import { sendQuoteToClient } from "@/server/quote-send";
import { retryWhatsAppMessage } from "@/server/inbox";
import { isUuid } from "@/domain/params";

const str = (fd: FormData, k: string) => fd.get(k)?.toString() ?? "";
const all = (fd: FormData, k: string) => fd.getAll(k).map((v) => v.toString());

type Failure = { ok: false; code: ErrorCode; field?: string };

async function run<T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | Failure> {
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, code: err.code, field: err.field ?? CODE_FIELDS[err.code] };
    console.error(err);
    throw err;
  }
}

/** Conserva todo lo escrito y señala el campo con el problema (regla de usabilidad). */
function failed(fd: FormData, f: Pick<Failure, "code" | "field">): FormState {
  const values: Record<string, string[]> = {};
  for (const [k, v] of fd.entries()) {
    if (k.startsWith("$") || typeof v !== "string") continue;
    (values[k] ??= []).push(v);
  }
  // En un servicio de la lista se dice cuál: "Servicio 2: escribe qué servicio es…".
  const n = /^[a-zA-Z]+\.(\d+)$/.exec(f.field ?? "")?.[1];
  const message = errorMessage(f.code, f.field);
  return { error: n ? `Servicio ${Number(n) + 1}: ${message.charAt(0).toLowerCase()}${message.slice(1)}` : message, field: f.field, values, at: Date.now() };
}

async function ctx() {
  const { user, active } = await requireActiveAgency();
  return { user, agencyId: active.agencyId, db: getDb() };
}

const quotePath = (versionId: string) => `/app/cotizaciones/${versionId}`;

/** "Nueva cotización" desde la ficha de la oportunidad (alcance 1). */
export async function createQuoteAction(fd: FormData): Promise<void> {
  const { user, agencyId, db } = await ctx();
  const opportunityId = str(fd, "opportunityId");
  const r = await run(() => withUser(db, user, (tx) => createQuote(tx, user.id, agencyId, { opportunityId, now: new Date() })));
  // Desde el menú (SPEC-009 alcance 3) un error vuelve a "Nueva cotización".
  if (!r.ok) redirect(str(fd, "from") === "menu" ? `/app/cotizaciones/nueva?error=${r.code}` : `/app/oportunidades/${encodeURIComponent(opportunityId)}?error=${r.code}`);
  revalidatePath(`/app/oportunidades/${opportunityId}`);
  redirect(`${quotePath(r.value.versionId)}?ok=cotizacion_creada`);
}

/** "Crear versión N" desde cualquier versión; si ya hay borrador, abre ese (AC-414). */
export async function createNextVersionAction(fd: FormData): Promise<void> {
  const { user, agencyId, db } = await ctx();
  const fromId = str(fd, "versionId");
  const r = await run(() => withUser(db, user, (tx) => createNextVersion(tx, user.id, agencyId, fromId)));
  if (!r.ok) redirect(`${quotePath(encodeURIComponent(fromId))}?error=${r.code}`);
  redirect(`${quotePath(r.value.versionId)}?ok=${r.value.created ? "version_creada" : "borrador_abierto"}`);
}

function itemsFrom(fd: FormData): DraftItemInput[] {
  const descriptions = all(fd, "description");
  const supplier = all(fd, "supplier");
  const quantity = all(fd, "quantity");
  const unit = all(fd, "unit");
  const unitPrice = all(fd, "unitPrice");
  const unitCost = all(fd, "unitCost");
  const costCurrency = all(fd, "costCurrency");
  const catalog = all(fd, "catalogServiceId");
  return descriptions.map((description, i) => ({
    description,
    supplier: supplier[i] ?? null,
    quantity: quantity[i] ?? "",
    unit: unit[i] ?? "",
    unitPrice: unitPrice[i] ?? "",
    unitCost: unitCost[i] ?? "",
    costCurrency: costCurrency[i] ?? "",
    catalogServiceId: catalog[i] || null,
  }));
}

/** Todo lo del cotizador de una sola pantalla (SPEC-009): servicios y condiciones. */
function draftFrom(fd: FormData): DraftPart {
  return {
    saleCurrency: str(fd, "saleCurrency"),
    exchangeRate: str(fd, "exchangeRate"),
    items: itemsFrom(fd),
    title: str(fd, "quoteTitle"),
    clientName: str(fd, "clientName"),
    destination: str(fd, "destination"),
    travelStart: str(fd, "travelStart"),
    travelEnd: str(fd, "travelEnd"),
    travelers: str(fd, "travelers"),
    validUntil: str(fd, "validUntil"),
    includes: str(fd, "includes"),
    excludes: str(fd, "excludes"),
    paymentTerms: str(fd, "paymentTerms"),
    cancellationPolicy: str(fd, "cancellationPolicy"),
    showItemPrices: str(fd, "showItemPrices") === "on",
  };
}

/**
 * "Guardar" o "Revisar y enviar" del cotizador (SPEC-009 alcance 4). "Revisar y enviar" guarda y
 * lleva a la vista del cliente con el envío; "Guardar" se queda.
 */
export async function saveQuoteAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, agencyId, db } = await ctx();
  const versionId = str(fd, "versionId");
  const r = await run(() => withUser(db, user, (tx) => saveDraftPart(tx, user.id, agencyId, versionId, draftFrom(fd))));
  if (!r.ok) return failed(fd, r);
  revalidatePath(quotePath(versionId));
  redirect(str(fd, "goTo") === "cliente" ? `${quotePath(versionId)}?vista=cliente` : `${quotePath(versionId)}?ok=cotizacion_guardada`);
}

export type AutosaveResult = { ok: true; savedAt: number } | { ok: false; error: string; field?: string };

/**
 * Guardado automático (SPEC-009 alcance 4, RF-905): las mismas reglas que "Guardar", sin cambiar de
 * página. Una versión enviada se rechaza en el servidor y en la base (AC-912).
 */
export async function autosaveQuoteAction(fd: FormData): Promise<AutosaveResult> {
  const { user, agencyId, db } = await ctx();
  const versionId = str(fd, "versionId");
  const r = await run(() => withUser(db, user, (tx) => saveDraftPart(tx, user.id, agencyId, versionId, draftFrom(fd))));
  if (!r.ok) {
    const f = failed(fd, r);
    return { ok: false, error: f.error ?? errorMessage(r.code, r.field), field: r.field };
  }
  return { ok: true, savedAt: Date.now() };
}

/** "Sí, enviar" en la confirmación (alcance 10). Si falta algo, dice qué y enlaza al paso. */
export async function sendQuoteAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, agencyId, db } = await ctx();
  const versionId = str(fd, "versionId");
  const r = await run(() => withUser(db, user, (tx) => sendQuoteVersion(tx, user.id, agencyId, versionId)));
  if (!r.ok) {
    // Lo que impide enviar se corrige en el cotizador (servicios, tipo de cambio o vigencia).
    return { error: errorMessage(r.code, r.field), field: r.field, at: Date.now(), ...(r.field ? { link: { href: quotePath(versionId), label: "Corregir" } } : {}) };
  }
  revalidatePath(quotePath(versionId));
  redirect(`${quotePath(versionId)}?ok=cotizacion_enviada`);
}

/**
 * SPEC-011: "Enviar por WhatsApp" o "Enviar por correo" desde Cotizaciones o la Bandeja. Un borrador
 * se congela y sale con el PDF; una enviada se reenvía. Un rechazo conserva el mensaje y el asunto.
 */
export async function sendQuoteToClientAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, agencyId, db } = await ctx();
  const versionId = str(fd, "versionId");
  const conversationId = isUuid(str(fd, "conversationId")) ? str(fd, "conversationId") : null;
  const r = await run(() =>
    withUser(db, user, (tx) =>
      sendQuoteToClient(tx, user.id, agencyId, versionId, { via: str(fd, "via"), conversationId, message: str(fd, `message.${str(fd, "via")}`), subject: str(fd, "subject") || null }, new Date()),
    ),
  );
  if (!r.ok) {
    const f = failed(fd, r);
    // El campo del mensaje depende del canal elegido.
    return f.field === "message" ? { ...f, field: `message.${str(fd, "via")}` } : f;
  }
  revalidatePath(quotePath(versionId));
  revalidatePath("/app/bandeja");
  const flag = r.value.failed ? "error=quote_delivery_failed" : "ok=cotizacion_entregada";
  if (str(fd, "from") === "bandeja") {
    const f = str(fd, "f");
    redirect(`/app/bandeja?${f ? `f=${encodeURIComponent(f)}&` : ""}c=${r.value.conversationId}&${r.value.failed ? "error=quote_delivery_failed_here" : flag}`);
  }
  redirect(`${quotePath(versionId)}?${flag}#envio`);
}

/**
 * SPEC-011: "Reintentar" desde la cotización vuelve a mandar el mismo mensaje que no se entregó (mismo
 * texto, PDF, conversación y asunto), como el botón de la Bandeja. No abre otra conversación.
 */
export async function retryQuoteDeliveryAction(fd: FormData): Promise<void> {
  const { user, agencyId, db } = await ctx();
  const versionId = str(fd, "versionId");
  const r = await run(() => withUser(db, user, (tx) => retryWhatsAppMessage(tx, user.id, agencyId, str(fd, "messageId"))));
  revalidatePath(quotePath(versionId));
  revalidatePath("/app/bandeja");
  const flag = !r.ok ? `error=${r.code}` : r.value.failed ? "error=quote_delivery_failed" : "ok=cotizacion_entregada";
  redirect(`${quotePath(versionId)}?${flag}#envio`);
}

/** "El cliente aceptó esta versión" / "El cliente la rechazó" (alcance 13). */
export async function decideQuoteAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, agencyId, db } = await ctx();
  const versionId = str(fd, "versionId");
  const decision = str(fd, "decision") === "aceptada" ? "aceptada" : "rechazada";
  const r = await run(() => withUser(db, user, (tx) => decideQuoteVersion(tx, user.id, agencyId, versionId, decision)));
  if (!r.ok) return { error: errorMessage(r.code, r.field), at: Date.now() };
  revalidatePath(quotePath(versionId));
  revalidatePath(`/app/oportunidades/${r.value.opportunityId}`);
  redirect(`${quotePath(versionId)}?ok=${decision === "aceptada" ? "cotizacion_aceptada" : "cotizacion_rechazada"}`);
}

/** Configuración › Catálogo: crear o cambiar un servicio (solo administrador). */
export async function saveCatalogAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, agencyId, db } = await ctx();
  const id = str(fd, "catalogId") || null;
  const r = await run(() =>
    withUser(db, user, (tx) =>
      saveCatalogService(tx, user.id, agencyId, id, {
        description: str(fd, "description"),
        supplier: str(fd, "supplier"),
        unit: str(fd, "unit"),
        unitCost: str(fd, "unitCost"),
        costCurrency: str(fd, "costCurrency"),
        unitPrice: str(fd, "unitPrice"),
        priceCurrency: str(fd, "priceCurrency"),
        active: id ? str(fd, "active") === "on" : true,
      }),
    ),
  );
  if (!r.ok) return failed(fd, r);
  revalidatePath("/app/configuracion/catalogo");
  redirect(`/app/configuracion/catalogo?ok=${id ? "servicio_guardado" : "servicio_creado"}#servicio-${r.value}`);
}

/** Configuración › Cotizaciones (solo administrador). */
export async function updateQuoteSettingsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, agencyId, db } = await ctx();
  const r = await run(() =>
    withUser(db, user, (tx) =>
      updateQuoteSettings(tx, user.id, agencyId, {
        minMarginPct: str(fd, "minMarginPct"),
        validityDays: str(fd, "validityDays"),
        defaultIncludes: str(fd, "defaultIncludes"),
        defaultExcludes: str(fd, "defaultExcludes"),
        defaultPaymentTerms: str(fd, "defaultPaymentTerms"),
        defaultCancellation: str(fd, "defaultCancellation"),
      }),
    ),
  );
  if (!r.ok) return failed(fd, r);
  revalidatePath("/app/configuracion/cotizaciones");
  redirect("/app/configuracion/cotizaciones?ok=ajustes");
}
