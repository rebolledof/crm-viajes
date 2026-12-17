"use client";

// Cotizador en una sola pantalla (SPEC-009 alcance 4): servicios en filas cortas, condiciones
// resumidas y un resumen fijo con "Revisar y enviar". Los totales se calculan en el navegador con
// las reglas del dominio mientras se escribe; al guardar, la base los vuelve a calcular y lo
// guardado es lo que vale. Lo escrito se guarda solo unos segundos después de dejar de escribir.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActionForm, Input, Select, Textarea, useFormState } from "@/components/form";
import { Icon } from "@/components/icons";
import { Field, buttonClass, inputClass, secondaryButtonClass } from "@/components/ui";
import { CURRENCIES, type Currency } from "@/domain/money";
import {
  QUOTE_UNITS,
  QUOTE_UNIT_LABELS,
  belowMinMargin,
  formatAmount,
  formatDecimal,
  formatPercent,
  indicators,
  lineTotals,
  needsExchangeRate,
  parseExchangeRate,
  parseQuantity,
  parseUnitAmount,
  sumAmounts,
  unitLabel,
  type QuoteUnit,
} from "@/domain/quotes";
import { autosaveQuoteAction, saveQuoteAction } from "../../quote-actions";

export const EDITOR_FORM_ID = "cotizacion";

export type EditorItem = {
  description: string;
  supplier: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  unitCost: string;
  costCurrency: string;
  catalogServiceId: string;
};

export type CatalogOption = {
  id: string;
  description: string;
  supplier: string | null;
  unit: QuoteUnit;
  unitCost: string;
  costCurrency: Currency;
  unitPrice: string;
  priceCurrency: Currency;
};

export type EditorConditions = {
  quoteTitle: string;
  clientName: string;
  destination: string;
  travelers: string;
  travelStart: string;
  travelEnd: string;
  validUntil: string;
  includes: string;
  excludes: string;
  paymentTerms: string;
  cancellationPolicy: string;
  showItemPrices: boolean;
};

type Props = {
  versionId: string;
  saleCurrency: Currency;
  exchangeRate: string | null;
  items: EditorItem[];
  minMarginPct: string;
  catalog: CatalogOption[];
  conditions: EditorConditions;
  /** Hoy en Colombia (YYYY-MM-DD), para la vigencia. */
  today: string;
  validityDays: number;
};

export function QuoteEditor(props: Props) {
  return (
    <ActionForm id={EDITOR_FORM_ID} action={saveQuoteAction} className="flex flex-col gap-4">
      <EditorFields {...props} />
    </ActionForm>
  );
}

type Row = EditorItem & { key: number; open: boolean };

let nextKey = 1;
const blank = (currency: string): Row => ({ key: nextKey++, open: true, description: "", supplier: "", quantity: "1", unit: "servicio", unitPrice: "", unitCost: "", costCurrency: currency, catalogServiceId: "" });

/** Índice del servicio con el problema que devolvió el servidor ("unitPrice.2" → 2). */
function fieldIndex(field: string | undefined): number | null {
  const m = /^[a-zA-Z]+\.(\d+)$/.exec(field ?? "");
  return m ? Number(m[1]) : null;
}

/** Lo que el servidor devolvió en un rechazo, o lo guardado. */
function initialRows(values: Record<string, string[]> | undefined, saved: EditorItem[], errorAt: number | null): Row[] {
  if (!values) return saved.map((i, n) => ({ ...i, key: nextKey++, open: n === errorAt }));
  const d = values.description ?? [];
  const g = (k: string, i: number) => values[k]?.[i] ?? "";
  return d.map((description, i) => ({
    key: nextKey++,
    open: i === errorAt,
    description,
    supplier: g("supplier", i),
    quantity: g("quantity", i),
    unit: g("unit", i),
    unitPrice: g("unitPrice", i),
    unitCost: g("unitCost", i),
    costCurrency: g("costCurrency", i),
    catalogServiceId: g("catalogServiceId", i),
  }));
}

const CONDITION_FIELDS = ["quoteTitle", "clientName", "destination", "travelers", "travelStart", "travelEnd", "validUntil", "includes", "excludes", "paymentTerms", "cancellationPolicy"] as const;

function longDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  return new Intl.DateTimeFormat("es-CO", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}

/** 2027-01-20 → 20/01/2027. */
function dmy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** "la venta del servicio 2" o "el título de la cotización", para el aviso del guardado automático. */
function describeField(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): string {
  const label = el.closest("label")?.querySelector("span")?.textContent?.replace(/^\d+\.\s*/, "").trim().toLowerCase() || "un campo";
  const row = el.closest("[data-servicio]");
  if (!row) return `«${label}»`;
  const n = Array.from(document.querySelectorAll("[data-servicio]")).indexOf(row) + 1;
  return `«${label}» del servicio ${n}`;
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

function short(text: string, max = 90): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

type SaveStatus = { kind: "idle" } | { kind: "pending" } | { kind: "saving" } | { kind: "saved"; at: number } | { kind: "invalid"; what: string } | { kind: "error"; message: string };

const hora = new Intl.DateTimeFormat("es-CO", { hour: "numeric", minute: "2-digit", timeZone: "America/Bogota" });

const INVALID_CLASSES = ["border-red-500", "bg-red-50"];

/** Campo del formulario por su nombre de error ("unitPrice.2" o "validUntil"). */
function findField(form: HTMLFormElement, field: string): Element | null {
  const [name, idx] = field.split(".");
  return form.querySelectorAll(`[name="${CSS.escape(name)}"]`)[Number(idx ?? 0)] ?? null;
}

/** Espera antes de guardar solo: lo suficiente para no guardar a cada letra. */
const AUTOSAVE_MS = 2000;

function EditorFields({ versionId, saleCurrency: savedCurrency, exchangeRate: savedRate, items, minMarginPct, catalog, conditions, today, validityDays }: Props) {
  const state = useFormState();
  const errorAt = fieldIndex(state.field);
  const [currency, setCurrency] = useState<Currency>(() => {
    const sent = state.values?.saleCurrency?.[0];
    return sent === "USD" || sent === "COP" ? sent : savedCurrency;
  });
  const [rate, setRate] = useState(state.values?.exchangeRate?.[0] ?? (savedRate ? formatDecimal(savedRate) : ""));
  const [rows, setRows] = useState<Row[]>(() => initialRows(state.values, items, errorAt));
  const [cond, setCond] = useState<EditorConditions>(() => {
    if (!state.values) return conditions;
    const v = state.values;
    const out = { ...conditions, showItemPrices: (v.showItemPrices?.[0] ?? "") === "on" };
    for (const k of CONDITION_FIELDS) out[k] = v[k]?.[0] ?? "";
    return out;
  });
  const [pick, setPick] = useState("");
  const [notice, setNotice] = useState("");
  // Quitar no pregunta (se guarda solo), pero se puede deshacer (prueba independiente H-5).
  const [removed, setRemoved] = useState<{ row: Row; index: number } | null>(null);
  const [save, setSave] = useState<SaveStatus>({ kind: "idle" });

  const parsedRate = rate.trim() ? parseExchangeRate(rate) : null;
  const needsRate = needsExchangeRate(rows.map((r) => ({ costCurrency: r.costCurrency as Currency })), currency);

  const calc = useMemo(() => {
    const lines = rows.map((r) => {
      const quantity = parseQuantity(r.quantity);
      const price = parseUnitAmount(r.unitPrice);
      const cost = r.unitCost.trim() ? parseUnitAmount(r.unitCost) : "0";
      const costCurrency = (r.costCurrency === "USD" || r.costCurrency === "COP" ? r.costCurrency : currency) as Currency;
      if (quantity === null || price === null || cost === null) return { ok: false as const, quantity, price, cost, costCurrency };
      const t = lineTotals({ quantity, unitPrice: price, unitCost: cost, costCurrency }, currency, parsedRate);
      const ind = t.cost === null ? null : indicators(t.sale, t.cost);
      return { ok: true as const, quantity, price, cost, costCurrency, sale: t.sale, lineCost: t.cost, ind, low: t.cost !== null && belowMinMargin(t.sale, t.cost, minMarginPct) };
    });
    const valid = lines.filter((l) => l.ok);
    const sale = sumAmounts(valid.map((l) => (l.ok ? l.sale : "0")));
    const missing = valid.some((l) => l.ok && l.lineCost === null);
    const cost = sumAmounts(valid.map((l) => (l.ok ? (l.lineCost ?? "0") : "0")));
    const totals = indicators(sale, cost);
    const low = valid.filter((l) => l.ok && l.low);
    return { lines, sale, cost, totals, missing, low, lowTotal: !missing && valid.length > 0 && belowMinMargin(sale, cost, minMarginPct), incomplete: valid.length < lines.length };
  }, [rows, currency, parsedRate, minMarginPct]);

  // --- Guardado automático (RF-905) -----------------------------------------------------------
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const edits = useRef(0);
  const saving = useRef(false);
  const again = useRef(false);
  const formEl = () => document.getElementById(EDITOR_FORM_ID) as HTMLFormElement | null;
  // El campo que impidió el guardado automático se resalta como con "Guardar" (prueba independiente H-1).
  const marked = useRef<Element | null>(null);
  const mark = useCallback((el: Element | null) => {
    if (marked.current && marked.current !== el) {
      marked.current.removeAttribute("aria-invalid");
      marked.current.classList.remove(...INVALID_CLASSES);
    }
    if (el) {
      el.setAttribute("aria-invalid", "true");
      el.classList.add(...INVALID_CLASSES);
    }
    marked.current = el;
  }, []);

  const runSave = useCallback(async () => {
    const form = formEl();
    if (!form) return;
    if (form.getAttribute("aria-busy") === "true") return; // ya se está guardando con un botón
    if (saving.current) {
      again.current = true;
      return;
    }
    // Lo que el navegador ya sabe que está mal no se manda: se avisa sin mover el foco. La vigencia
    // solo hace falta para enviar, así que su ausencia no impide guardar.
    const blocking = Array.from(form.elements).find(
      (el): el is HTMLInputElement => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
        ? !el.validity.valid && !(el.name === "validUntil" && el.validity.valueMissing)
        : false,
    );
    if (blocking) {
      mark(blocking);
      setSave({ kind: "invalid", what: describeField(blocking) });
      return;
    }
    mark(null);
    saving.current = true;
    const seen = edits.current;
    setSave({ kind: "saving" });
    try {
      const r = await autosaveQuoteAction(new FormData(form));
      if (r.ok) {
        setSave({ kind: "saved", at: r.savedAt });
        // Sin cambios nuevos desde que se mandó: salir ya no pierde nada.
        if (edits.current === seen) document.dispatchEvent(new Event("cotizacion-guardada"));
      } else {
        mark(r.field ? findField(form, r.field) : null);
        setSave({ kind: "error", message: r.error });
      }
    } catch {
      setSave({ kind: "error", message: "No pudimos guardar: revisa tu conexión. Lo escrito sigue aquí; pulsa «Guardar» para intentarlo de nuevo." });
    } finally {
      saving.current = false;
      if (again.current) {
        again.current = false;
        void runSave();
      }
    }
  }, [mark]);

  const schedule = useCallback(() => {
    edits.current += 1;
    setSave((s) => (s.kind === "saving" ? s : { kind: "pending" }));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void runSave(), AUTOSAVE_MS);
  }, [runSave]);

  useEffect(() => {
    const form = formEl();
    if (!form) return;
    // Fuera del evento: cambiar el estado mientras el navegador despacha "input" haría que React
    // vuelva a pintar antes de su propio onChange y devolviera el campo controlado a su valor viejo.
    const onEdit = () => setTimeout(schedule, 0);
    // Un campo obligatorio vacío dentro de una fila cerrada: se abre para que se vea (teclado y lectores).
    // Solo el primero de cada intento: abrir otro cerraría el que el navegador quiere enfocar.
    let opened = false;
    const onInvalid = (e: Event) => {
      if (opened) return;
      opened = true;
      setTimeout(() => (opened = false), 0);
      const d = e.target instanceof Element ? e.target.closest("details") : null;
      if (d && !d.open) d.open = true;
    };
    const onSubmit = () => {
      if (timer.current) clearTimeout(timer.current);
    };
    form.addEventListener("input", onEdit);
    form.addEventListener("change", onEdit);
    form.addEventListener("invalid", onInvalid, true);
    form.addEventListener("submit", onSubmit);
    return () => {
      form.removeEventListener("input", onEdit);
      form.removeEventListener("change", onEdit);
      form.removeEventListener("invalid", onInvalid, true);
      form.removeEventListener("submit", onSubmit);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [schedule]);

  // Agregar, quitar o mover servicios no dispara "input": se guarda igual.
  const firstRender = useRef(true);
  const rowsShape = rows.map((r) => r.key).join(",");
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    schedule();
  }, [rowsShape, schedule]);

  // --- Servicios ------------------------------------------------------------------------------
  // Abrir un servicio cierra los demás: así se ve un solo formulario a la vez.
  const setOpen = (key: number, open: boolean) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, open } : open ? { ...r, open: false } : r)));
  // React no se entera cuando el navegador abre un <details> por su cuenta (clic o campo inválido);
  // si dos clics llegan seguidos, la página podía quedar con dos abiertos. Se iguala tras cada cambio.
  const openShape = rows.map((r) => (r.open ? 1 : 0)).join("");
  useEffect(() => {
    document.querySelectorAll<HTMLDetailsElement>("[data-servicio]").forEach((d, n) => {
      const want = openShape[n] === "1";
      if (d.open !== want) d.open = want;
    });
  }, [openShape, rowsShape]);
  const update = (key: number, patch: Partial<EditorItem>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const move = (index: number, delta: number) =>
    setRows((rs) => {
      const to = index + delta;
      if (to < 0 || to >= rs.length) return rs;
      const copy = rs.slice();
      [copy[index], copy[to]] = [copy[to], copy[index]];
      return copy;
    });
  // El foco sigue en el botón que se pulsó; si quedó desactivado (primera o última fila), pasa al otro.
  const moveKeepingFocus = (index: number, delta: number) => {
    move(index, delta);
    requestAnimationFrame(() => {
      const row = document.querySelectorAll("[data-servicio]")[index + delta];
      const want = row?.querySelector<HTMLButtonElement>(`[data-mover="${delta < 0 ? "up" : "down"}"]`);
      const other = row?.querySelector<HTMLButtonElement>(`[data-mover="${delta < 0 ? "down" : "up"}"]`);
      (want && !want.disabled ? want : other)?.focus();
    });
  };
  const focusRow = (index: number) =>
    requestAnimationFrame(() => {
      const list = document.querySelectorAll<HTMLElement>("[data-servicio] > summary");
      (list[Math.min(index, list.length - 1)] ?? document.getElementById("agregar-servicio"))?.focus();
    });
  const remove = (key: number, label: string, index: number) => {
    const row = rows.find((r) => r.key === key);
    setRows((rs) => rs.filter((r) => r.key !== key));
    if (row) setRemoved({ row: { ...row, open: false }, index });
    focusRow(index);
    setNotice(`Quitaste «${label || "servicio sin descripción"}».`);
  };
  const undo = () => {
    if (!removed) return;
    setRows((rs) => {
      const copy = rs.slice();
      copy.splice(Math.min(removed.index, copy.length), 0, { ...removed.row, key: nextKey++ });
      return copy;
    });
    setNotice(`Volviste a poner «${removed.row.description || "el servicio"}».`);
    setRemoved(null);
    focusRow(removed.index);
  };
  const duplicate = (index: number) => {
    setRows((rs) => {
      const copy = rs.slice();
      copy.splice(index + 1, 0, { ...rs[index], key: nextKey++, open: true });
      return copy.map((r, n) => (n === index + 1 ? r : { ...r, open: false }));
    });
    // La fila original se cierra: el foco va a la descripción de la copia (prueba independiente S-2).
    requestAnimationFrame(() => document.querySelectorAll<HTMLInputElement>('[data-servicio] input[name="description"]')[index + 1]?.focus());
    setNotice(`Duplicaste el servicio ${index + 1}. La copia quedó abierta debajo para que la cambies.`);
  };
  const addBlank = () => {
    setRows((rs) => [...rs.map((r) => ({ ...r, open: false })), blank(currency)]);
    setNotice("");
    setRemoved(null);
    requestAnimationFrame(() => {
      const inputs = document.querySelectorAll<HTMLInputElement>('[data-servicio] input[name="description"]');
      inputs[inputs.length - 1]?.focus();
    });
  };
  const addFromCatalog = () => {
    const c = catalog.find((x) => x.id === pick);
    if (!c) return;
    // Se copia (RF-412): cambiar el catálogo después no cambia esta cotización.
    const open = c.priceCurrency !== currency;
    setRows((rs) => [
      ...(open ? rs.map((r) => ({ ...r, open: false })) : rs),
      {
        key: nextKey++,
        open,
        description: c.description,
        supplier: c.supplier ?? "",
        quantity: "1",
        unit: c.unit,
        unitPrice: c.priceCurrency === currency ? formatDecimal(c.unitPrice) : "",
        unitCost: formatDecimal(c.unitCost),
        costCurrency: c.costCurrency,
        catalogServiceId: c.id,
      },
    ]);
    setNotice(c.priceCurrency === currency ? `Agregaste «${c.description}» del catálogo. Toca la fila para cambiar la cantidad.` : `Agregaste «${c.description}». Su precio de referencia está en ${c.priceCurrency}: escribe la venta en ${currency}.`);
    setPick("");
  };

  // --- Antes de enviar ------------------------------------------------------------------------
  const checks: { ok: boolean; text: string }[] = [
    {
      ok: rows.length > 0 && !calc.incomplete,
      text: rows.length === 0 ? "Agrega al menos un servicio" : calc.incomplete ? "Hay servicios sin cantidad o sin venta" : `${rows.length} ${rows.length === 1 ? "servicio" : "servicios"} con precio`,
    },
    ...(needsRate ? [{ ok: !!parsedRate, text: parsedRate ? "Tipo de cambio escrito" : "Falta el tipo de cambio" }] : []),
    {
      ok: !!cond.validUntil && cond.validUntil >= today,
      text: !cond.validUntil ? "Falta la fecha de vigencia" : cond.validUntil < today ? "La vigencia ya pasó: cámbiala" : `Vigencia hasta el ${longDate(cond.validUntil).replace(/^\w+ /, "")}`,
    },
  ];
  const setC = <K extends keyof EditorConditions>(k: K, v: EditorConditions[K]) => setCond((c) => ({ ...c, [k]: v }));

  const saveLine = (
    <p className="text-xs text-slate-600" role="status" aria-live="polite">
      {save.kind === "saving" && "Guardando…"}
      {save.kind === "pending" && "Cambios sin guardar · se guardan solos en unos segundos"}
      {save.kind === "saved" && <><Icon name="done" className="mr-1 inline size-3.5 align-[-2px] text-emerald-700" />Guardado a las {hora.format(save.at)}</>}
      {save.kind === "invalid" && <span className="text-amber-900">Sin guardar: revisa {save.what}. Lo demás sigue escrito.</span>}
      {save.kind === "error" && <span className="text-red-800">{save.message}</span>}
      {save.kind === "idle" && "Lo que escribas se guarda solo."}
    </p>
  );

  return (
    <>
      <input type="hidden" name="versionId" value={versionId} />

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_330px]">
        <div className="flex min-w-0 flex-col gap-4">
          {/* Servicios */}
          <section className="rounded border border-line bg-surface shadow-[0_2px_2px_rgba(0,0,0,0.05)]" aria-labelledby="servicios-titulo">
            <header className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
              <h2 id="servicios-titulo" className="flex items-center gap-2 font-semibold text-slate-900">
                <Icon name="plane" className="size-4 text-slate-500" /> Servicios <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{rows.length}</span>
              </h2>
              <label className="ml-auto flex items-center gap-2 text-sm text-slate-700">
                Moneda de venta
                <Select name="saleCurrency" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} className="w-24">
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </Select>
              </label>
            </header>

            {(needsRate || rate.trim()) && (
              <div className="flex flex-col gap-1 border-b border-slate-100 bg-amber-50/40 px-4 py-3">
                <label className="flex flex-wrap items-center gap-2 text-sm text-slate-800">
                  <Icon name="lock" className="size-4 text-slate-500" />
                  <span className="font-medium after:ml-0.5 after:text-red-700 after:content-['*']">Tipo de cambio: 1 USD =</span>
                  <Input name="exchangeRate" value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" placeholder="4.000" className="w-32 text-right" aria-describedby="tc-ayuda" />
                  <span>COP</span>
                </label>
                <p id="tc-ayuda" className="text-xs text-slate-600">
                  {rate.trim() && !parsedRate
                    ? "No entendemos ese número. Escríbelo como 4.000 o 4.000,50."
                    : parsedRate
                      ? `Se usará 1 USD = ${formatDecimal(parsedRate)} COP para convertir los costes en otra moneda. El cliente no lo ve.`
                      : "Algún coste está en otra moneda: escribe cuántos pesos vale 1 dólar. Sin esto no podrás enviar la cotización."}
                </p>
              </div>
            )}

            {rows.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-slate-600">
                <p className="font-medium text-slate-800">Esta cotización todavía no tiene servicios.</p>
                <p className="mt-1">Agrega el hotel, el vuelo, los traslados o lo que incluya el viaje con «Agregar servicio»{catalog.length ? " o elígelos del catálogo" : ""}.</p>
              </div>
            ) : (
              <>
                <div aria-hidden className="hidden grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,0.8fr)_1.5rem] gap-2 border-b border-slate-200 px-4 py-2 text-xs font-medium uppercase text-slate-600 md:grid">
                  <span>Servicio y proveedor</span>
                  <span>Cantidad</span>
                  <span className="text-right"><Icon name="lock" className="mr-0.5 inline size-3 align-[-1px]" />Coste unidad</span>
                  <span className="text-right">Venta unidad</span>
                  <span className="text-right">Total venta</span>
                  <span className="text-right"><Icon name="lock" className="mr-0.5 inline size-3 align-[-1px]" />Margen</span>
                  <span />
                </div>
                <ol className="flex flex-col divide-y divide-slate-100">
                  {rows.map((r, i) => {
                    const l = calc.lines[i];
                    const unit = (QUOTE_UNITS as readonly string[]).includes(r.unit) ? (r.unit as QuoteUnit) : "servicio";
                    const qtyText = l.quantity ? unitLabel(unit, l.quantity, formatDecimal) : "—";
                    const costText = l.cost !== null && r.unitCost.trim() ? `${formatDecimal(l.cost)}${l.costCurrency !== currency ? ` ${l.costCurrency}` : ""}` : "—";
                    const margin = l.ok && l.ind ? formatPercent(l.ind.margin) : "—";
                    const hasPrice = l.price !== null && r.unitPrice.trim() !== "";
                    const name = r.description.trim() || "Servicio nuevo";
                    return (
                      <li key={r.key}>
                        {/* Solo un servicio abierto a la vez: abrir uno cierra los demás (pedido de Felipe, 17 dic). */}
                        <details
                          data-servicio
                          open={r.open}
                          onToggle={(e) => {
                            const o = e.currentTarget.open;
                            if (o !== r.open) setOpen(r.key, o);
                          }}
                          className="group open:relative open:z-[1] open:-my-px open:rounded open:border open:border-brand open:bg-surface open:shadow-[0_6px_18px_rgba(15,23,42,0.12)] sm:open:mx-2 sm:open:my-2"
                        >
                          <summary className="cursor-pointer list-none px-4 py-2.5 hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand group-open:rounded-t group-open:border-b group-open:border-brand-soft group-open:bg-brand-softer group-open:hover:bg-brand-softer [&::-webkit-details-marker]:hidden" aria-label={`Servicio ${i + 1}: ${r.description || "nuevo, sin descripción"}. ${r.open ? "Toca para cerrarlo." : "Toca para cambiarlo."}`}>
                            {/* Abierto: una cabecera corta; los datos ya están en el formulario de abajo. */}
                            <span className="hidden items-center gap-2 text-sm group-open:flex">
                              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-semibold text-brand-contrast">{i + 1}</span>
                              <span className="min-w-0 flex-1 truncate font-semibold text-slate-900">{name}</span>
                              <span className="shrink-0 tabular-nums text-slate-800">{l.ok ? formatAmount(l.sale!, currency) : ""}</span>
                              <Icon name="up" className="size-4 shrink-0 text-slate-500" />
                            </span>
                            <span className="group-open:hidden">
                              {/* Escritorio: una fila como hoja de cálculo. */}
                              <span className="hidden grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,0.8fr)_1.5rem] items-center gap-2 text-sm md:grid">
                                <span className="min-w-0">
                                  <span className={`block truncate font-medium ${r.description.trim() ? "text-slate-900" : "italic text-slate-500"}`}>{name}</span>
                                  {r.supplier && <span className="block truncate text-xs text-slate-600">{r.supplier}</span>}
                                </span>
                                <span className="text-slate-800">{qtyText}</span>
                                <span className="text-right tabular-nums text-slate-600">{costText}</span>
                                <span className="text-right tabular-nums text-slate-800">{hasPrice ? formatDecimal(l.price!) : <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900">sin precio</span>}</span>
                                <span className="text-right font-semibold tabular-nums text-slate-900">{l.ok ? formatDecimal(l.sale!) : "—"}</span>
                                <span className="text-right tabular-nums">
                                  {l.ok && l.low ? (
                                    <span title={`Bajo el margen mínimo (${formatDecimal(minMarginPct)} %)`} className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-900"><Icon name="alert" className="size-3" />{margin}</span>
                                  ) : (
                                    <span className="text-slate-700">{l.ok && l.lineCost === null ? "—" : margin}</span>
                                  )}
                                </span>
                                <Icon name="down" className="size-4 text-slate-500" />
                              </span>
                              {/* Celular: tarjeta. */}
                              <span className="flex flex-col gap-1 text-sm md:hidden">
                                <span className="flex items-start gap-2">
                                  <span className={`min-w-0 flex-1 font-semibold break-words ${r.description.trim() ? "text-slate-900" : "italic text-slate-500"}`}>{name}</span>
                                  <span className="shrink-0 font-semibold tabular-nums">{l.ok ? formatDecimal(l.sale!) : ""}</span>
                                  <Icon name="down" className="mt-0.5 size-4 shrink-0 text-slate-500" />
                                </span>
                                <span className="text-slate-600">
                                  {qtyText}
                                  {hasPrice ? ` × ${formatDecimal(l.price!)}` : " · sin precio"}
                                  {r.supplier ? ` · ${r.supplier}` : ""}
                                </span>
                                {l.ok && l.ind && (
                                  <span className={`text-xs ${l.low ? "font-medium text-amber-900" : "text-slate-600"}`}>
                                    <Icon name={l.low ? "alert" : "lock"} className="mr-1 inline size-3 align-[-1px]" />
                                    margen {margin}
                                    {l.low ? ` (mínimo ${formatDecimal(minMarginPct)} %)` : ""}
                                  </span>
                                )}
                              </span>
                            </span>
                          </summary>
                          <ServiceFields
                            r={r}
                            i={i}
                            total={rows.length}
                            currency={currency}
                            line={l}
                            minMarginPct={minMarginPct}
                            onChange={(patch) => update(r.key, patch)}
                            onUp={() => moveKeepingFocus(i, -1)}
                            onDown={() => moveKeepingFocus(i, 1)}
                            onDuplicate={() => duplicate(i)}
                            onRemove={() => remove(r.key, r.description, i)}
                            onDone={() => {
                              setOpen(r.key, false);
                              focusRow(i);
                            }}
                            canDuplicate={rows.length < 60}
                          />
                        </details>
                      </li>
                    );
                  })}
                </ol>
              </>
            )}

            <footer className="flex flex-wrap items-center gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-3">
              <button type="button" id="agregar-servicio" onClick={addBlank} className={secondaryButtonClass} disabled={rows.length >= 60}>
                <Icon name="plus" className="size-4" /> Agregar servicio
              </button>
              {catalog.length > 0 && (
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <select aria-label="Servicio del catálogo" value={pick} onChange={(e) => setPick(e.target.value)} className={`${inputClass} min-w-0 max-w-64`}>
                    <option value="">Elegir del catálogo…</option>
                    {catalog.map((c) => (
                      <option key={c.id} value={c.id}>{c.description}{c.supplier ? ` · ${c.supplier}` : ""}</option>
                    ))}
                  </select>
                  <button type="button" onClick={addFromCatalog} disabled={!pick || rows.length >= 60} className={secondaryButtonClass}>
                    <Icon name="book" className="size-4" /> Agregar
                  </button>
                </span>
              )}
              <span className="ml-auto flex items-center gap-1 text-xs text-slate-600">
                <Icon name="lock" className="size-3.5" /> Coste y margen solo los ve la agencia
              </span>
              {notice && (
                <p role="status" className="flex w-full flex-wrap items-center gap-2 text-sm text-slate-700">
                  {notice}
                  {removed && notice.startsWith("Quitaste") && (
                    <button type="button" onClick={undo} className="min-h-11 rounded px-2 font-medium text-brand-text underline sm:min-h-0">Deshacer</button>
                  )}
                </p>
              )}
            </footer>
          </section>

          {/* Condiciones */}
          <section className="rounded border border-line bg-surface shadow-[0_2px_2px_rgba(0,0,0,0.05)]" aria-labelledby="condiciones-titulo">
            <header className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
              <h2 id="condiciones-titulo" className="flex items-center gap-2 font-semibold text-slate-900"><Icon name="note" className="size-4 text-slate-500" /> Condiciones</h2>
              <span className="text-xs text-slate-600 sm:ml-auto">Vienen de los textos de la agencia; lo que cambies vale solo para esta cotización.</span>
            </header>
            <div className="divide-y divide-slate-100">
              <Condition
                title="Válida hasta"
                summary={cond.validUntil ? `${longDate(cond.validUntil)}${cond.validUntil >= today ? ` (${daysBetween(today, cond.validUntil) === validityDays ? `${validityDays} días, lo usual de la agencia` : `en ${daysBetween(today, cond.validUntil)} días`})` : " · ya pasó"}` : "Falta la fecha"}
                warn={!cond.validUntil || cond.validUntil < today}
                open={state.field === "validUntil"}
              >
                <Field label="Válida hasta">
                  <Input name="validUntil" type="date" min={today} value={cond.validUntil} onChange={(e) => setC("validUntil", e.target.value)} required className="max-w-48" />
                </Field>
              </Condition>
              <Condition title="Incluye" summary={short(cond.includes) || "Nada escrito"} open={state.field === "includes"}>
                <Field label="Incluye">
                  <Textarea name="includes" value={cond.includes} onChange={(e) => setC("includes", e.target.value)} rows={3} maxLength={4000} placeholder="Alojamiento con desayuno, traslados, seguro de viaje…" />
                </Field>
              </Condition>
              <Condition title="No incluye" summary={short(cond.excludes) || "Nada escrito"} open={state.field === "excludes"}>
                <Field label="No incluye">
                  <Textarea name="excludes" value={cond.excludes} onChange={(e) => setC("excludes", e.target.value)} rows={3} maxLength={4000} placeholder="Gastos personales, propinas…" />
                </Field>
              </Condition>
              <Condition title="Forma de pago y cancelación" summary={short([cond.paymentTerms, cond.cancellationPolicy].filter(Boolean).join(" · ")) || "Nada escrito"} open={state.field === "paymentTerms" || state.field === "cancellationPolicy"}>
                <div className="flex flex-col gap-3">
                  <Field label="Forma de pago">
                    <Textarea name="paymentTerms" value={cond.paymentTerms} onChange={(e) => setC("paymentTerms", e.target.value)} rows={2} maxLength={4000} placeholder="50 % para reservar y el saldo 15 días antes del viaje." />
                  </Field>
                  <Field label="Política de cancelación">
                    <Textarea name="cancellationPolicy" value={cond.cancellationPolicy} onChange={(e) => setC("cancellationPolicy", e.target.value)} rows={2} maxLength={4000} />
                  </Field>
                </div>
              </Condition>
              <Condition
                title="Título, cliente, fechas y viajeros"
                summary={[cond.quoteTitle || "sin título", cond.clientName || "sin cliente", cond.travelStart ? `${dmy(cond.travelStart)}${cond.travelEnd ? ` al ${dmy(cond.travelEnd)}` : ""}` : "fechas por definir", cond.travelers ? `${cond.travelers} ${cond.travelers === "1" ? "viajero" : "viajeros"}` : ""].filter(Boolean).join(" · ")}
                warn={!cond.quoteTitle.trim() || !cond.clientName.trim()}
                open={["quoteTitle", "clientName", "destination", "travelers", "travelStart", "travelEnd"].includes(state.field ?? "")}
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Título de la cotización">
                    <Input name="quoteTitle" value={cond.quoteTitle} onChange={(e) => setC("quoteTitle", e.target.value)} required maxLength={160} placeholder="Cartagena, 4 noches para 2 adultos" />
                  </Field>
                  <Field label="Cliente (como sale en la cotización)">
                    <Input name="clientName" value={cond.clientName} onChange={(e) => setC("clientName", e.target.value)} required maxLength={160} />
                  </Field>
                  <Field label="Destino">
                    <Input name="destination" value={cond.destination} onChange={(e) => setC("destination", e.target.value)} maxLength={160} />
                  </Field>
                  <Field label="Viajeros">
                    <Input name="travelers" type="number" min={1} max={999} value={cond.travelers} onChange={(e) => setC("travelers", e.target.value)} />
                  </Field>
                  <Field label="Salida">
                    <Input name="travelStart" type="date" value={cond.travelStart} onChange={(e) => setC("travelStart", e.target.value)} />
                  </Field>
                  <Field label="Regreso">
                    <Input name="travelEnd" type="date" min={cond.travelStart || undefined} value={cond.travelEnd} onChange={(e) => setC("travelEnd", e.target.value)} />
                  </Field>
                </div>
              </Condition>
              <Condition title="Qué ve el cliente" summary={cond.showItemPrices ? "El precio de cada servicio y el total" : "Solo el total (los servicios sin precio)"}>
                <label className="flex items-start gap-2 text-sm text-slate-800">
                  <input type="checkbox" name="showItemPrices" checked={cond.showItemPrices} onChange={(e) => setC("showItemPrices", e.target.checked)} className="mt-0.5 size-4 accent-[var(--brand)]" />
                  <span>Mostrar al cliente el precio de cada servicio (si lo desmarcas, solo ve el total)</span>
                </label>
              </Condition>
            </div>
            <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-600">Los textos por defecto los define el administrador en Configuración › Ajustes de cotizaciones.</p>
          </section>
        </div>

        {/* Resumen fijo (en el celular va al final y el total queda abajo). */}
        <aside className="flex flex-col gap-4 lg:sticky lg:top-4" aria-labelledby="resumen-titulo">
          <section className="rounded border border-line bg-surface shadow-[0_2px_2px_rgba(0,0,0,0.05)]">
            <h2 id="resumen-titulo" className="border-b border-slate-100 px-4 py-2.5 font-semibold text-slate-900">Resumen</h2>
            <div className="flex flex-col gap-3 p-4">
              <div>
                <p className="text-xs text-slate-600">Total para el cliente</p>
                <p className="text-2xl font-bold text-slate-900 tabular-nums" aria-live="polite">{formatAmount(calc.sale, currency)}</p>
                {calc.incomplete && <p className="text-xs text-slate-600">Hay servicios sin cantidad o venta que todavía no suman.</p>}
              </div>
              <dl className="rounded bg-amber-50/70 px-3 py-1 text-sm">
                <div className="flex justify-between gap-2 border-b border-amber-100 py-1.5"><dt className="flex items-center gap-1"><Icon name="lock" className="size-3.5" /> Coste</dt><dd className="tabular-nums">{calc.missing ? "falta el tipo de cambio" : formatAmount(calc.cost, currency)}</dd></div>
                <div className="flex justify-between gap-2 py-1.5 font-semibold"><dt className="flex items-center gap-1"><Icon name="lock" className="size-3.5" /> Utilidad</dt><dd className="tabular-nums">{calc.missing ? "—" : `${formatAmount(calc.totals.profit, currency)} · ${formatPercent(calc.totals.margin)}`}</dd></div>
                {(calc.low.length > 0 || calc.lowTotal) && (
                  <p className="flex gap-1.5 border-t border-amber-100 py-1.5 text-xs text-amber-900" role="status">
                    <Icon name="alert" className="mt-0.5 size-3.5 shrink-0" />
                    <span>
                      {calc.low.length > 0 ? `${calc.low.length === 1 ? "1 servicio está" : `${calc.low.length} servicios están`} bajo` : "El total está bajo"} el margen mínimo ({formatDecimal(minMarginPct)} %). Puedes enviar igual.
                    </span>
                  </p>
                )}
              </dl>
              <div>
                <p className="text-sm font-semibold text-slate-900">Antes de enviar</p>
                <ul className="mt-1 flex flex-col gap-1 text-sm">
                  {checks.map((c) => (
                    <li key={c.text} className={`flex gap-1.5 ${c.ok ? "text-emerald-800" : "text-red-800"}`}>
                      <Icon name={c.ok ? "done" : "alert"} className="mt-0.5 size-4 shrink-0" />
                      {c.text}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-col gap-2">
                {/* En el celular esta acción vive en la barra fija de abajo (prueba independiente H-6). */}
                <div className="hidden lg:contents">
                  <button type="submit" name="goTo" value="cliente" className={`${buttonClass} py-2.5`}>Revisar y enviar <Icon name="right" className="size-4" /></button>
                </div>
                <button type="submit" name="goTo" value="editar" className={secondaryButtonClass}>Guardar</button>
              </div>
              <a href={`/app/cotizaciones/${versionId}/pdf?ver=1`} target="_blank" rel="noopener" className="text-sm font-medium text-brand-text underline-offset-2 hover:underline">
                <Icon name="eye" className="mr-1 inline size-4 align-[-3px]" />Ver el PDF de prueba (con lo último guardado)
              </a>
              {saveLine}
              <p className="text-xs text-slate-600">«Revisar y enviar» guarda y te muestra la cotización como la verá el cliente. Ahí la envías: se congela, se genera el PDF y el viaje pasa a «Propuesta enviada». Te pedimos confirmar antes.</p>
            </div>
          </section>
        </aside>
      </div>

      {/* Celular: total y acción principal siempre a la vista (alcance 5). */}
      <div className="sticky bottom-0 z-10 -mx-4 flex items-center gap-3 border-t border-line bg-surface px-4 py-3 shadow-[0_-4px_10px_rgba(0,0,0,0.06)] lg:hidden">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-slate-600">Total cliente</p>
          <p className="truncate font-bold tabular-nums">{formatAmount(calc.sale, currency)}</p>
        </div>
        <button type="submit" name="goTo" value="cliente" className={`${buttonClass} px-3`}>Revisar y enviar <Icon name="right" className="size-4" /></button>
      </div>
    </>
  );
}

type Line = { ok: boolean; quantity: string | null; price: string | null; cost: string | null; costCurrency: Currency; sale?: string; lineCost?: string | null; ind?: ReturnType<typeof indicators> | null; low?: boolean };

function ServiceFields({ r, i, total, currency, line: l, minMarginPct, onChange, onUp, onDown, onDuplicate, onRemove, onDone, canDuplicate }: { r: Row; i: number; total: number; currency: Currency; line: Line; minMarginPct: string; onChange: (p: Partial<EditorItem>) => void; onUp: () => void; onDown: () => void; onDuplicate: () => void; onRemove: () => void; onDone: () => void; canDuplicate: boolean }) {
  // Todos los campos con la misma altura: antes las listas se veían más bajas que las cajas de texto.
  const h = "h-10";
  return (
    <div className="flex flex-col gap-4 px-4 pb-4 pt-4" role="group" aria-label={`Servicio ${i + 1}`}>
      <input type="hidden" name="catalogServiceId" value={r.catalogServiceId} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Field label="Descripción">
          <Input name="description" index={i} value={r.description} onChange={(e) => onChange({ description: e.target.value })} required maxLength={300} placeholder="Ej.: Hotel Praga, 4 noches con desayuno" className={h} />
        </Field>
        <Field label="Proveedor (opcional)">
          <Input name="supplier" index={i} value={r.supplier} onChange={(e) => onChange({ supplier: e.target.value })} maxLength={160} placeholder="Hotel, aerolínea u operador" className={h} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[5rem_8.5rem_minmax(0,1fr)_minmax(0,1fr)]">
        <Field label="Cantidad">
          <Input name="quantity" index={i} value={r.quantity} onChange={(e) => onChange({ quantity: e.target.value })} required inputMode="decimal" className={`${h} text-right`} />
        </Field>
        <Field label="Unidad">
          <select name="unit" value={r.unit} onChange={(e) => onChange({ unit: e.target.value })} className={`${inputClass} ${h} py-0`}>
            {QUOTE_UNITS.map((u) => (
              <option key={u} value={u}>{QUOTE_UNIT_LABELS[u]}</option>
            ))}
          </select>
        </Field>
        <div className="col-span-2 sm:col-span-1">
          <Field label="Coste por unidad">
            {/* Caja y moneda pegadas: se leen como un solo dato. */}
            <span className="flex">
              <Input name="unitCost" index={i} value={r.unitCost} onChange={(e) => onChange({ unitCost: e.target.value })} inputMode="decimal" placeholder="0" aria-describedby={`coste-ayuda-${r.key}`} className={`${h} min-w-0 flex-1 rounded-r-none text-right`} />
              {/* Ancho suficiente para leer "USD" y "COP" completos (antes se veía "USL"). */}
              <select name="costCurrency" aria-label="Moneda del coste" value={r.costCurrency} onChange={(e) => onChange({ costCurrency: e.target.value })} className={`${inputClass} ${h} -ml-px w-24 shrink-0 rounded-l-none bg-slate-50 py-0 pl-2.5 pr-1`}>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </span>
          </Field>
          <p id={`coste-ayuda-${r.key}`} className="mt-1 flex items-center gap-1 text-xs text-slate-500"><Icon name="lock" className="size-3" /> Solo lo ve la agencia</p>
        </div>
        <div className="col-span-2 sm:col-span-1">
          <Field label="Venta por unidad">
            <span className="relative block">
              <Input name="unitPrice" index={i} value={r.unitPrice} onChange={(e) => onChange({ unitPrice: e.target.value })} required inputMode="decimal" placeholder="0" className={`${h} w-full pr-14 text-right font-semibold`} />
              <span aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs font-medium text-slate-500">{currency}</span>
            </span>
          </Field>
          <p className="mt-1 text-xs text-slate-500">Lo que paga el cliente, en {currency}</p>
        </div>
      </div>

      {/* Resultado del servicio: total para el cliente y, aparte, lo que gana la agencia. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
        {l.ok && l.sale !== undefined && l.quantity && l.price ? (
          <>
            <span className="text-slate-700">
              {formatDecimal(l.quantity)} × {formatDecimal(l.price)} = <strong className="text-base text-slate-900 tabular-nums">{formatAmount(l.sale, currency)}</strong>
            </span>
            {l.ind ? (
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium sm:ml-auto ${l.low ? "bg-amber-100 text-amber-900" : "bg-emerald-50 text-emerald-900"}`}>
                <Icon name={l.low ? "alert" : "lock"} className="size-3" />
                Utilidad {formatAmount(l.ind.profit, currency)} · margen {formatPercent(l.ind.margin)}
                {l.low ? ` (mínimo ${formatDecimal(minMarginPct)} %)` : ""}
              </span>
            ) : l.costCurrency !== currency ? (
              <span className="text-xs text-slate-600 sm:ml-auto">Falta el tipo de cambio para calcular la utilidad</span>
            ) : null}
          </>
        ) : (
          <span className="text-slate-600">Escribe la cantidad y la venta para ver el total de este servicio.</span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1 text-sm">
        <Action onClick={onUp} disabled={i === 0} icon="up" mover="up">Subir</Action>
        <Action onClick={onDown} disabled={i === total - 1} icon="down" mover="down">Bajar</Action>
        <Action onClick={onDuplicate} disabled={!canDuplicate} icon="plus">Duplicar</Action>
        <Action onClick={onRemove} icon="trash" danger>Quitar</Action>
        <button type="button" onClick={onDone} className={`${secondaryButtonClass} ml-auto`}>
          <Icon name="done" className="size-4" /> Listo
        </button>
      </div>
    </div>
  );
}

function Action({ onClick, disabled, icon, danger, mover, children }: { onClick: () => void; disabled?: boolean; icon: "up" | "down" | "plus" | "trash"; danger?: boolean; mover?: "up" | "down"; children: ReactNode }) {
  return (
    <button type="button" data-mover={mover} onClick={onClick} disabled={disabled} className={`inline-flex min-h-11 items-center gap-1 rounded px-2 py-1 disabled:opacity-30 sm:min-h-9 ${danger ? "text-red-700 hover:bg-red-50" : "text-slate-700 hover:bg-slate-100"}`}>
      <Icon name={icon} className="size-4" /> {children}
    </button>
  );
}

function Condition({ title, summary, warn, open, children }: { title: string; summary: string; warn?: boolean; open?: boolean; children: ReactNode }) {
  return (
    <details className="group" open={open || undefined}>
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-2.5 hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-slate-900">{title}</span>
          <span className={`block truncate text-sm ${warn ? "text-red-800" : "text-slate-600"}`}>{summary}</span>
        </span>
        <span className="text-sm font-medium text-brand-text group-open:hidden">Cambiar</span>
        <span className="hidden text-sm font-medium text-brand-text group-open:inline">Cerrar</span>
      </summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}
