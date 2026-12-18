import { firstParams } from "@/domain/params";
import Link from "next/link";
import { Chip, Notice, PageHeader, inputClass, buttonClass, linkButtonClass } from "@/components/ui";
import { Icon } from "@/components/icons";
import { dueState } from "@/domain/tasks";
import { getDb, withUser } from "@/db/client";
import { TRIP_STATE_LABELS } from "@/domain/pipeline";
import { listOpportunities, listStages } from "@/server/opportunities";
import { requireActiveAgency } from "@/server/session";
import { activeMembers } from "@/server/tasks";
import { can } from "@/domain/permissions";
import { DueChip, Flash, TakeTrip, budget, fechaHora, formatDay, memberName, type Member, type SearchParams } from "../crm-ui";

export default async function OportunidadesPage({ searchParams }: { searchParams: SearchParams }) {
  const { user, active } = await requireActiveAgency();
  const sp = firstParams(await searchParams);
  // Por defecto "Míos y sin responsable": un viaje sin dueño no puede quedar escondido (SPEC-010).
  const owner = sp.responsable ?? "mias";
  const view = sp.vista === "lista" ? "lista" : "tablero";
  const q = sp.q?.trim().slice(0, 100) ?? "";
  const [stages, members] = await withUser(getDb(), user, (tx) => Promise.all([listStages(tx, user.id, active.agencyId), activeMembers(tx, user.id, active.agencyId)]));
  const unownedOnly = owner === "sin";
  const person = owner === "todas" || unownedOnly ? undefined : members.find((m) => m.userId === owner)?.userId;
  const ownerId = owner === "todas" || unownedOnly ? undefined : (person ?? user.id);
  const includeUnowned = ownerId !== undefined && !person;
  const opps = await withUser(getDb(), user, (tx) => listOpportunities(tx, user.id, active.agencyId, { ownerId, includeUnowned, unownedOnly, q }));
  const canWrite = can(active.role, "crm.write");
  const here = `/app/oportunidades?${new URLSearchParams({ vista: sp.vista === "lista" ? "lista" : "tablero", responsable: owner, ...(q ? { q } : {}) })}`;
  const stageNames = new Map(stages.map((s) => [s.id, s.name]));
  const href = (v: string) => `/app/oportunidades?${new URLSearchParams({ vista: v, responsable: owner, ...(q ? { q } : {}) })}`;
  const byStage = new Map<string, typeof opps>();
  for (const o of opps) byStage.set(o.stageId, [...(byStage.get(o.stageId) ?? []), o]);
  const activeIds = new Set(stages.map((s) => s.id));
  const orphan = opps.filter((o) => !activeIds.has(o.stageId));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon="kanban"
        title="Viajes"
        actions={
        <nav aria-label="Vista" className="flex rounded-md border border-slate-300 bg-surface p-0.5 text-sm">
          {(["tablero", "lista"] as const).map((v) => (
            <Link
              key={v}
              href={href(v)}
              aria-current={view === v ? "page" : undefined}
              className={`rounded px-3 py-1.5 ${view === v ? "bg-brand font-medium text-brand-contrast" : "text-slate-700 hover:bg-slate-100"}`}
            >
              {v === "tablero" ? "Tablero" : "Lista"}
            </Link>
          ))}
        </nav>
        }
      >
        <p className="text-sm text-slate-600">Cada columna es un paso del proceso. Los viajes avanzan de izquierda a derecha hasta cerrarse.</p>
      </PageHeader>
      <form role="search" className="flex flex-wrap items-end gap-2 text-sm">
        <input type="hidden" name="vista" value={view} />
        <div className="flex min-w-56 flex-1 flex-col gap-1">
          <label htmlFor="q" className="text-slate-700">Buscar</label>
          <input id="q" name="q" type="search" defaultValue={q} maxLength={100} placeholder="Cliente, destino, teléfono o correo" className={inputClass} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="responsable" className="text-slate-700">Responsable</label>
          <select id="responsable" name="responsable" defaultValue={owner} className={inputClass}>
            <option value="mias">Míos y sin responsable</option>
            <option value="sin">Sin responsable</option>
            <option value="todas">Todos</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>{m.email}</option>
            ))}
          </select>
        </div>
        <button className={buttonClass}>Buscar</button>
        {q && <Link href={`/app/oportunidades?${new URLSearchParams({ vista: view, responsable: owner })}`} className={`${linkButtonClass} self-center`}>Limpiar búsqueda</Link>}
      </form>
      <Flash sp={sp} />
      <p className="text-sm text-slate-600">
        Para crear un viaje abre la ficha del cliente. <Link href="/app/contactos" className={linkButtonClass}>Ir a Clientes</Link>
      </p>
      {opps.length === 0 && (
        <Notice>
          {q
            ? `No hay viajes que coincidan con «${q}». Revisa la escritura, prueba con el destino o el teléfono, o elige "Todos" en Responsable.`
            : owner === "todas"
              ? "Todavía no hay viajes. Ábrelos desde la ficha de un cliente."
              : unownedOnly
                ? "No hay viajes sin responsable. Todos tienen a alguien a cargo."
                : 'No tienes viajes a tu nombre ni hay viajes sin responsable. Elige "Todos" en Responsable para ver los del equipo.'}
        </Notice>
      )}
      {view === "lista" ? (
        opps.length > 0 && <OpportunityList opps={opps} members={members} stageNames={stageNames} take={canWrite ? here : null} />
      ) : (
      <div className="-mx-4 overflow-x-auto px-4 pb-2">
        <div className="flex items-stretch">
          {stages.map((s, i) => {
            const list = byStage.get(s.id) ?? [];
            const head = s.kind === "ganada" ? "border-t-emerald-600" : s.kind === "perdida" ? "border-t-red-600" : "border-t-brand";
            return (
              <div key={s.id} className="flex shrink-0 items-stretch">
                {i > 0 && (
                  <span aria-hidden className="flex w-5 items-start justify-center pt-3 text-slate-400">
                    <Icon name="right" className="size-4" />
                  </span>
                )}
                <section aria-label={s.name} className={`flex w-64 flex-col gap-2 rounded border border-t-[3px] border-line bg-slate-100 p-2 ${head}`}>
                  <header className="px-1">
                    <h2 className="flex items-baseline justify-between gap-2 text-sm font-semibold text-slate-900">
                      <span>{s.name}</span>
                      <span className="rounded-full bg-surface px-2 text-xs font-medium text-slate-600">{s.kind !== "abierta" ? `${TRIP_STATE_LABELS[s.kind]} · ` : ""}{list.length}</span>
                    </h2>
                    {s.goal && <p className="mt-0.5 text-xs text-slate-600"><span className="font-medium">Meta:</span> {s.goal}</p>}
                  </header>
                  {list.length === 0 && <p className="px-1 py-3 text-center text-xs text-slate-600">Sin viajes en esta etapa.</p>}
                  {list.map((o) => (
                    <OpportunityCard key={o.id} o={o} members={members} take={canWrite ? here : null} />
                  ))}
                </section>
              </div>
            );
          })}
          {orphan.length > 0 && (
            <section aria-label="Etapas desactivadas" className="ml-5 flex w-64 shrink-0 flex-col gap-2 rounded border border-line bg-slate-100 p-2">
              <h2 className="px-1 text-sm font-semibold text-slate-800">En etapas desactivadas · {orphan.length}</h2>
              {orphan.map((o) => (
                <OpportunityCard key={o.id} o={o} members={members} take={canWrite ? here : null} />
              ))}
            </section>
          )}
        </div>
      </div>
      )}
    </div>
  );
}

type Opp = Awaited<ReturnType<typeof listOpportunities>>[number];

function NextAction({ o }: { o: Opp }) {
  if (o.stageKind !== "abierta") return <span className="text-slate-500">{TRIP_STATE_LABELS[o.stageKind]}</span>;
  return o.nextActionAt ? (
    <span className="text-slate-700">{o.nextActionTitle} · {fechaHora.format(new Date(o.nextActionAt))}</span>
  ) : (
    <span className="font-semibold text-red-700">Sin siguiente paso</span>
  );
}

function OpportunityList({ opps, members, stageNames, take }: { opps: Opp[]; members: Member[]; stageNames: Map<string, string>; take: string | null }) {
  return (
    <>
      <p className="text-sm text-slate-600" role="status">{opps.length === 1 ? "1 viaje" : `${opps.length} viajes`}</p>
      <ul className="flex flex-col gap-2 md:hidden">
        {opps.map((o) => (
          <li key={o.id} className="flex flex-col rounded-md border border-slate-200 bg-surface text-sm hover:border-brand">
            <Link href={`/app/oportunidades/${o.id}`} className="flex flex-col gap-1 p-3">
              <span className="font-medium text-slate-900">{o.contactName}</span>
              <span className="text-slate-700">{o.destination || "Destino desconocido"} · {stageNames.get(o.stageId) ?? "Etapa desactivada"}</span>
              <span className="text-xs text-slate-500">{[formatDay(o.travelStart), budget(o.budgetAmount, o.budgetCurrency), o.ownerId ? memberName(members, o.ownerId) : ""].filter(Boolean).join(" · ")}</span>
              <span className="text-xs"><NextAction o={o} /></span>
            </Link>
            {!o.ownerId && <Unowned id={o.id} take={take} className="border-t border-slate-100 px-3 py-2" />}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto rounded-lg border border-slate-200 bg-surface md:block">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2">Cliente</th>
              <th className="px-3 py-2">Destino</th>
              <th className="px-3 py-2">Etapa</th>
              <th className="px-3 py-2">Viaje</th>
              <th className="px-3 py-2">Presupuesto</th>
              <th className="px-3 py-2">Responsable</th>
              <th className="px-3 py-2">Próxima acción</th>
            </tr>
          </thead>
          <tbody>
            {opps.map((o) => (
              <tr key={o.id} className="border-t border-slate-100">
                <td className="px-3 py-2">
                  <Link href={`/app/oportunidades/${o.id}`} className="font-medium text-brand-text hover:underline">{o.contactName}</Link>
                </td>
                <td className="px-3 py-2">{o.destination || "Destino desconocido"}</td>
                <td className="px-3 py-2">{stageNames.get(o.stageId) ?? "Etapa desactivada"}</td>
                <td className="px-3 py-2">{[formatDay(o.travelStart), o.travelers ? `${o.travelers} viajeros` : ""].filter(Boolean).join(" · ")}</td>
                <td className="px-3 py-2">{budget(o.budgetAmount, o.budgetCurrency)}</td>
                <td className="px-3 py-2">{o.ownerId ? memberName(members, o.ownerId) : <Unowned id={o.id} take={take} />}</td>
                <td className="px-3 py-2"><NextAction o={o} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** "Sin responsable" con su botón "Tomarlo" (SPEC-010); Lectura solo ve el aviso. */
function Unowned({ id, take, className = "" }: { id: string; take: string | null; className?: string }) {
  return (
    <span className={`flex flex-wrap items-center gap-2 text-xs font-medium text-amber-900 ${className}`}>
      <span className="inline-flex items-center gap-1"><Icon name="alert" className="size-3.5" /> Sin responsable</span>
      {take && <TakeTrip id={id} back={take} />}
    </span>
  );
}

function OpportunityCard({ o, members, take }: { o: Opp; members: Member[]; take: string | null }) {
  const now = new Date();
  const late = o.stageKind === "abierta" && (!o.nextActionAt || dueState(new Date(o.nextActionAt), now) === "vencida");
  // El botón "Tomarlo" no puede ir dentro del enlace: la tarjeta es un contenedor con el enlace y, debajo, el botón.
  return (
    <div className={`flex flex-col rounded border border-line border-l-[3px] bg-surface text-sm shadow-[0_1px_1px_rgba(0,0,0,0.05)] hover:border-brand ${late ? "border-l-red-600" : "border-l-transparent"}`}>
    <Link
      href={`/app/oportunidades/${o.id}`}
      className="flex flex-col gap-1 p-2"
    >
      <span className="font-semibold text-slate-900">{o.contactName}</span>
      <span className="text-slate-700">{o.destination || "Destino sin definir"}</span>
      <span className="text-xs text-slate-500">
        {[formatDay(o.travelStart), o.travelers ? `${o.travelers} viajeros` : "", budget(o.budgetAmount, o.budgetCurrency)].filter(Boolean).join(" · ")}
      </span>
      {o.ownerId && <span className="text-xs text-slate-500">{memberName(members, o.ownerId)}</span>}
      {o.stageKind === "abierta" &&
        (o.nextActionAt ? (
          <span className="flex flex-col items-start gap-1 border-t border-slate-100 pt-1 text-xs text-slate-700">
            <span className="max-w-full truncate">Siguiente: {o.nextActionTitle}</span>
            <DueChip dueAt={new Date(o.nextActionAt)} now={now} />
          </span>
        ) : (
          <span className="border-t border-slate-100 pt-1">
            <Chip tone="red" icon="alert">Sin siguiente paso</Chip>
          </span>
        ))}
    </Link>
    {!o.ownerId && <Unowned id={o.id} take={take} className="border-t border-slate-100 px-2 py-1.5" />}
    </div>
  );
}
