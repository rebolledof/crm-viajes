import Link from "next/link";
import { redirect } from "next/navigation";
import { Icon } from "@/components/icons";
import { Notice, PageHeader, buttonClass, inputClass, linkButtonClass, secondaryButtonClass } from "@/components/ui";
import { PendingButton } from "@/components/unsaved-guard";
import { getDb, withUser } from "@/db/client";
import { firstParams } from "@/domain/params";
import { can } from "@/domain/permissions";
import { listOpportunities } from "@/server/opportunities";
import { quoteCountsByOpportunity } from "@/server/quotes";
import { requireActiveAgency } from "@/server/session";
import { createQuoteAction } from "../../quote-actions";
import { Flash, formatDay, type SearchParams } from "../../crm-ui";

/** "Nueva cotización" desde el menú (SPEC-009 alcance 3): se elige el viaje; toda cotización va unida a uno. */
export default async function NuevaCotizacionPage({ searchParams }: { searchParams: SearchParams }) {
  const { user, active } = await requireActiveAgency();
  if (!can(active.role, "quotes.write")) redirect("/app/cotizaciones");
  const sp = firstParams(await searchParams);
  const q = sp.q?.trim().slice(0, 100) ?? "";
  const [opps, counts] = await withUser(getDb(), user, (tx) => Promise.all([listOpportunities(tx, user.id, active.agencyId, { q }), quoteCountsByOpportunity(tx, user.id, active.agencyId)]));
  // Primero los viajes abiertos propios, luego los del equipo; los cerrados no se cotizan desde aquí.
  const open = opps.filter((o) => o.stageKind === "abierta").sort((a, b) => Number(b.ownerId === user.id) - Number(a.ownerId === user.id)).slice(0, 30);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <PageHeader icon="file" eyebrow={<Link href="/app/cotizaciones" className={linkButtonClass}>Cotizaciones</Link>} title="Nueva cotización">
        <p className="text-sm text-slate-600">Elige el viaje. La cotización toma de él el cliente, el destino, las fechas y los viajeros.</p>
      </PageHeader>
      <Flash sp={sp} />
      <section className="rounded border border-line bg-surface p-4 shadow-[0_2px_2px_rgba(0,0,0,0.05)]">
        <form role="search" className="flex gap-2">
          <label htmlFor="q" className="sr-only">Buscar el viaje</label>
          <input id="q" name="q" type="search" defaultValue={q} maxLength={100} autoFocus placeholder="Busca el cliente, el destino, el teléfono o el correo" className={`${inputClass} min-w-0 flex-1`} />
          <button className={secondaryButtonClass}><Icon name="search" className="size-4" /> Buscar</button>
        </form>
        {open.length === 0 ? (
          <div className="mt-4">
            <Notice>{q ? `No hay viajes abiertos que coincidan con «${q}». Revisa la escritura o busca por teléfono.` : "No hay viajes abiertos. Crea primero el viaje desde la ficha del cliente."}</Notice>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 rounded border border-line">
            {open.map((o) => {
              const n = counts.get(o.id) ?? 0;
              return (
                <li key={o.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold break-words text-slate-900">{o.contactName} · {o.destination || "sin destino"}</p>
                    <p className="text-xs text-slate-600">
                      {o.travelStart ? `Sale el ${formatDay(o.travelStart)}` : "Fechas por definir"}
                      {o.travelers ? ` · ${o.travelers} ${o.travelers === 1 ? "viajero" : "viajeros"}` : ""}
                      {" · "}
                      {n === 0 ? "sin cotizaciones" : n === 1 ? "ya tiene 1 cotización" : `ya tiene ${n} cotizaciones`}
                      {o.ownerId === user.id ? " · tuyo" : ""}
                    </p>
                  </div>
                  <form action={createQuoteAction}>
                    <input type="hidden" name="opportunityId" value={o.id} />
                    <input type="hidden" name="from" value="menu" />
                    <PendingButton className={buttonClass}>Cotizar este viaje</PendingButton>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-sm text-slate-600">
          ¿Es un cliente nuevo? <Link href="/app/contactos" className={linkButtonClass}>Crea primero el cliente y su viaje</Link> y vuelve. Toda cotización queda unida a un viaje para que no se pierda lo que sigue con el cliente.
        </p>
      </section>
    </div>
  );
}
