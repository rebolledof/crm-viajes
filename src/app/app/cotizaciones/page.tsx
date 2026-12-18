import Link from "next/link";
import { Icon } from "@/components/icons";
import { Chip, Notice, PageHeader, buttonClass, inputClass, linkButtonClass, secondaryButtonClass, type ChipTone } from "@/components/ui";
import { getDb, withUser } from "@/db/client";
import type { Currency } from "@/domain/money";
import { firstParams } from "@/domain/params";
import { can } from "@/domain/permissions";
import { QUOTE_TABS, QUOTE_TAB_LABELS, deliveryLine, matchesSearch, parseQuoteTab, sortRows, tiles, toRow, type QuoteRow, type QuoteTab, type Sums } from "@/domain/quote-list";
import { QUOTE_STATUS_LABELS, formatAmount, formatQuoteNumber, type QuoteDisplayStatus } from "@/domain/quotes";
import { listQuotes } from "@/server/quotes";
import { requireActiveAgency } from "@/server/session";
import { activeMembers } from "@/server/tasks";
import { Flash, fechaHora, formatDay, type SearchParams } from "../crm-ui";

const TONES: Record<QuoteDisplayStatus, ChipTone> = { borrador: "gray", enviada: "brand", sustituida: "violet", aceptada: "green", rechazada: "red", vencida: "amber" };

function sums(s: Sums): string {
  const parts = (Object.entries(s) as [Currency, string][]).map(([c, v]) => formatAmount(v, c));
  return parts.length ? parts.join(" · ") : "";
}

function shortDays(start: string | null, end: string | null): string {
  if (!start) return "fechas por definir";
  return end && end !== start ? `${formatDay(start)} al ${formatDay(end)}` : formatDay(start);
}

/** Lista "Cotizaciones" del menú (SPEC-009 alcance 2). */
export default async function CotizacionesPage({ searchParams }: { searchParams: SearchParams }) {
  const { user, active } = await requireActiveAgency();
  const sp = firstParams(await searchParams);
  const tab = parseQuoteTab(sp.ver);
  const mine = sp.de !== "todos";
  const q = sp.q?.trim().slice(0, 100) ?? "";
  const now = new Date();
  const canWrite = can(active.role, "quotes.write");
  const [{ quotes, canSeeCosts }, members] = await withUser(getDb(), user, (tx) => Promise.all([listQuotes(tx, user.id, active.agencyId, { mine }), activeMembers(tx, user.id, active.agencyId)]));
  const all = quotes.map((x) => toRow(x, now, canWrite && canSeeCosts)).filter((r): r is QuoteRow => r !== null);
  const t = tiles(all, now);
  const found = all.filter((r) => matchesSearch(r, q));
  const rows = sortRows(tab === "todas" ? found : found.filter((r) => r.tab === tab), tab);
  const who = (id: string | null) => (id ? (members.find((m) => m.userId === id)?.email.split("@")[0] ?? "—") : "Sin responsable");
  const href = (p: { ver?: QuoteTab; de?: string; q?: string }) => {
    const params = new URLSearchParams();
    const ver = p.ver ?? tab;
    const de = p.de ?? (mine ? "mias" : "todos");
    const query = p.q ?? q;
    if (ver !== "todas") params.set("ver", ver);
    if (de === "todos") params.set("de", "todos");
    if (query) params.set("q", query);
    const s = params.toString();
    return `/app/cotizaciones${s ? `?${s}` : ""}`;
  };

  const tile = (label: React.ReactNode, n: number, foot: string, to: QuoteTab, tone?: "amber") => (
    <Link
      href={href({ ver: to })}
      aria-current={tab === to ? "true" : undefined}
      className={`flex flex-col rounded border bg-surface px-4 py-3 shadow-[0_2px_2px_rgba(0,0,0,0.05)] hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand ${tab === to ? "border-brand ring-1 ring-brand" : tone === "amber" ? "border-amber-300" : "border-line"}`}
    >
      <span className={`text-xs ${tone === "amber" ? "text-amber-900" : "text-slate-600"}`}>{label}</span>
      <span className="text-2xl font-bold text-slate-900">{n}</span>
      <span className="text-xs break-words text-slate-600">{foot}</span>
    </Link>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon="file"
        title="Cotizaciones"
        actions={canWrite && (
          // En el celular va debajo, a lo ancho, para no apretar el texto (prueba independiente H-4).
          <span className="hidden sm:block">
            <Link href="/app/cotizaciones/nueva" className={buttonClass}>
              <Icon name="plus" className="size-4" /> Nueva cotización
            </Link>
          </span>
        )}
      >
        <p className="text-sm text-slate-600">{mine ? "Las cotizaciones de tus viajes y las que creaste." : "Todas las cotizaciones de la agencia, de todos los viajes."} Cada fila dice cuál es el siguiente paso.</p>
      </PageHeader>
      {canWrite && (
        <div className="sm:hidden">
          <Link href="/app/cotizaciones/nueva" className={`${buttonClass} w-full`}>
            <Icon name="plus" className="size-4" /> Nueva cotización
          </Link>
        </div>
      )}
      <Flash sp={sp} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tile("Por terminar", t.porTerminar, t.porTerminar === 1 ? "borrador sin enviar" : "borradores sin enviar", "por_terminar")}
        {tile("Esperando al cliente", t.esperando.count, sums(t.esperando.sums) ? `${sums(t.esperando.sums)} en juego` : "enviadas sin respuesta", "esperando")}
        {tile(<><Icon name="alert" className="mr-1 inline size-3 align-[-1px]" />Vencen en 2 días o menos</>, t.vencenPronto, t.vencenPronto ? "llama al cliente antes" : "ninguna por ahora", "esperando", t.vencenPronto ? "amber" : undefined)}
        {tile("Aceptadas este mes", t.aceptadasMes.count, sums(t.aceptadasMes.sums) || "todavía ninguna", "aceptadas")}
      </div>

      <section className="rounded border border-line bg-surface shadow-[0_2px_2px_rgba(0,0,0,0.05)]" aria-labelledby="lista-titulo">
        <h2 id="lista-titulo" className="sr-only">Lista de cotizaciones</h2>
        <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 lg:flex-row lg:items-center">
          <nav aria-label="Pestañas" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:flex-wrap lg:pb-0">
            {QUOTE_TABS.map((k) => (
              <Link
                key={k}
                href={href({ ver: k })}
                aria-current={tab === k ? "page" : undefined}
                className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-xs ${tab === k ? "border-brand bg-brand font-medium text-brand-contrast" : "border-slate-300 bg-surface text-slate-700 hover:bg-slate-50"}`}
              >
                {QUOTE_TAB_LABELS[k]} ({t.tabs[k]})
              </Link>
            ))}
          </nav>
          <div className="flex w-full flex-wrap items-center gap-2 lg:ml-auto lg:w-auto">
            <form role="search" className="flex min-w-48 flex-1 gap-2" action="/app/cotizaciones">
              {tab !== "todas" && <input type="hidden" name="ver" value={tab} />}
              {!mine && <input type="hidden" name="de" value="todos" />}
              <label htmlFor="q" className="sr-only">Buscar cotizaciones</label>
              <input id="q" name="q" type="search" defaultValue={q} maxLength={100} placeholder="Cliente, destino, N.º" className={`${inputClass} min-w-0 flex-1 lg:w-64`} />
              <button className={secondaryButtonClass} aria-label="Buscar"><Icon name="search" className="size-4" /></button>
            </form>
            <nav aria-label="De quién" className="flex rounded-md border border-slate-300 bg-surface p-0.5 text-sm">
              {(["mias", "todos"] as const).map((d) => (
                <Link key={d} href={href({ de: d })} aria-current={(d === "mias") === mine ? "page" : undefined} className={`rounded px-3 py-1.5 ${(d === "mias") === mine ? "bg-brand font-medium text-brand-contrast" : "text-slate-700 hover:bg-slate-100"}`}>
                  {d === "mias" ? "Mías" : "De todos"}
                </Link>
              ))}
            </nav>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-slate-700">
            <EmptyText tab={tab} q={q} mine={mine} any={all.length > 0} canWrite={canWrite} clear={href({ q: "" })} all={href({ de: "todos" })} />
          </div>
        ) : (
          <>
            {/* Escritorio: tabla. */}
            <table className="hidden w-full text-left text-sm md:table">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-2 font-medium">N.º</th>
                  <th className="px-2 py-2 font-medium">Cliente y viaje</th>
                  <th className="px-2 py-2 text-right font-medium">Total</th>
                  <th className="px-2 py-2 font-medium">Estado</th>
                  <th className="px-2 py-2 font-medium">Asesor</th>
                  <th className="px-4 py-2 font-medium">Siguiente paso</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id} className="align-middle">
                    <td className="px-4 py-3 text-slate-600 tabular-nums">{formatQuoteNumber(r.number)}</td>
                    <td className="px-2 py-3">
                      <Link href={`/app/cotizaciones/${r.main.id}`} className="font-semibold text-slate-900 hover:underline">{r.clientName}</Link>
                      <div className="text-slate-600">{tripLine(r)}</div>
                    </td>
                    <td className="px-2 py-3 text-right whitespace-nowrap tabular-nums">{total(r)}</td>
                    <td className="px-2 py-3"><StatusCell r={r} /></td>
                    <td className="px-2 py-3 text-slate-700">{who(r.ownerId)}</td>
                    <td className="px-4 py-3"><NextCell r={r} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {/* Celular: tarjetas. */}
            <ul className="divide-y divide-slate-100 md:hidden">
              {rows.map((r) => (
                <li key={r.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
                  <div className="flex items-start gap-2">
                    <Link href={`/app/cotizaciones/${r.main.id}`} className="min-w-0 flex-1 font-semibold break-words text-slate-900">{r.clientName}</Link>
                    <Chip tone={TONES[r.displayStatus]}>{QUOTE_STATUS_LABELS[r.displayStatus]} · v{r.main.version}</Chip>
                  </div>
                  <div className="text-xs text-slate-600">N.º {formatQuoteNumber(r.number)} · {tripLine(r)}</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex-1 font-semibold tabular-nums">{total(r)}</span>
                    <Link href={nextHref(r)} className={linkButtonClass}>{r.next.label} →</Link>
                  </div>
                  <div className="text-xs text-slate-600">{r.next.hint}</div>
                </li>
              ))}
            </ul>
          </>
        )}
        {quotes.length >= 1000 && <p className="px-4 py-2 text-xs text-slate-600">Se muestran las 1.000 cotizaciones más recientes. Usa la búsqueda para encontrar una anterior.</p>}
      </section>
      {!canSeeCosts && <p className="text-xs text-slate-600">Tu rol ve el total de las cotizaciones enviadas; los borradores los arman los asesores.</p>}
    </div>
  );
}

function tripLine(r: QuoteRow): string {
  const parts = [r.destination || "sin destino", shortDays(r.travelStart, r.travelEnd)];
  if (r.travelers) parts.push(`${r.travelers} ${r.travelers === 1 ? "viajero" : "viajeros"}`);
  return parts.join(" · ");
}

function total(r: QuoteRow) {
  if (r.main.saleTotal === null) return <span className="text-slate-500">{r.draft ? "en preparación" : "—"}</span>;
  if (r.draft && r.draftFacts?.items === 0) return <span className="text-slate-500">sin servicios</span>;
  return formatAmount(r.main.saleTotal, r.main.saleCurrency);
}

function StatusCell({ r }: { r: QuoteRow }) {
  const when = r.draft
    ? r.current
      ? `la v${r.current.version} sigue ${QUOTE_STATUS_LABELS[r.current.status].toLowerCase()}`
      : `guardada ${fechaHora.format(r.draft.updatedAt)}`
    : r.main.decidedAt
      ? `${QUOTE_STATUS_LABELS[r.displayStatus].toLowerCase()} ${fechaHora.format(r.main.decidedAt)}`
      : r.main.sentAt
        ? `enviada ${fechaHora.format(r.main.sentAt)}`
        : "";
  // SPEC-011: por dónde le llegó (o "la mandó el asesor").
  const how = !r.draft && r.main.delivery !== undefined ? deliveryLine(r.main.delivery) : null;
  return (
    <div className="flex flex-col items-start gap-0.5">
      <Chip tone={TONES[r.displayStatus]}>{QUOTE_STATUS_LABELS[r.displayStatus]} · v{r.main.version}</Chip>
      {when && <span className="text-xs text-slate-600">{when}</span>}
      {how && <span className={`text-xs ${r.main.delivery?.status === "fallido" ? "font-medium text-amber-800" : "text-slate-600"}`}>{how}</span>}
    </div>
  );
}

function nextHref(r: QuoteRow): string {
  return r.next.kind === "viaje" ? `/app/oportunidades/${r.opportunityId}` : r.next.kind === "responder" ? `/app/cotizaciones/${r.main.id}#respuesta` : r.next.kind === "reintentar" ? `/app/cotizaciones/${r.main.id}#envio` : `/app/cotizaciones/${r.main.id}`;
}

function NextCell({ r }: { r: QuoteRow }) {
  const urgent = r.next.kind === "responder" && r.daysToExpire !== null && r.daysToExpire <= 2;
  return (
    <div className="flex flex-col items-start gap-1">
      <Link href={nextHref(r)} className={`${secondaryButtonClass} px-3 py-1.5`}>{r.next.label} <Icon name="right" className="size-4" /></Link>
      <span className={`text-xs ${urgent ? "font-medium text-amber-900" : "text-slate-600"}`}>{urgent && <Icon name="alert" className="mr-1 inline size-3 align-[-1px]" />}{r.next.hint}</span>
    </div>
  );
}

function EmptyText({ tab, q, mine, any, canWrite, clear, all }: { tab: QuoteTab; q: string; mine: boolean; any: boolean; canWrite: boolean; clear: string; all: string }) {
  if (q)
    return (
      <p>
        No hay cotizaciones que coincidan con «{q}». Prueba con el nombre del cliente, el destino o el número. <Link href={clear} className={linkButtonClass}>Quitar la búsqueda</Link>
      </p>
    );
  if (!any)
    return (
      <div className="flex flex-col items-center gap-3">
        <p className="font-medium text-slate-800">{mine ? "No tienes cotizaciones a tu nombre." : "Todavía no hay cotizaciones."}</p>
        <p>
          {canWrite ? "Crea una con «Nueva cotización»: eliges el viaje y le agregas los servicios con su coste y su precio." : "Los asesores las crean desde un viaje."}
          {mine && <> <Link href={all} className={linkButtonClass}>Ver las de todos</Link></>}
        </p>
        {canWrite && <Link href="/app/cotizaciones/nueva" className={buttonClass}><Icon name="plus" className="size-4" /> Nueva cotización</Link>}
      </div>
    );
  return <Notice>{EMPTY_TAB[tab]}</Notice>;
}

const EMPTY_TAB: Record<QuoteTab, string> = {
  todas: "No hay cotizaciones.",
  por_terminar: "No hay borradores pendientes: todo lo que se armó ya se envió.",
  esperando: "Ninguna cotización espera respuesta del cliente.",
  aceptadas: "Todavía no hay cotizaciones aceptadas. Cuando el cliente acepte, márcalo en la cotización con «El cliente aceptó».",
  cerradas: "No hay cotizaciones rechazadas ni vencidas.",
};
