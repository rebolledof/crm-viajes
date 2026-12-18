import { firstParams } from "@/domain/params";
import Link from "next/link";
import { Card, Notice, PageHeader, linkButtonClass, secondaryButtonClass } from "@/components/ui";
import { Icon } from "@/components/icons";
import { stagePath } from "@/domain/guide";
import { getDb, withUser } from "@/db/client";
import { LOSS_REASON_LABELS, TRIP_STATE_LABELS } from "@/domain/pipeline";
import { can } from "@/domain/permissions";
import { PRIORITY_LABELS } from "@/domain/tasks";
import { parseTimelineFilter, type TimelineFilter } from "@/domain/timeline";
import { WROTE_BY } from "@/domain/trip-channels";
import { whatsappDraft } from "@/server/contacts";
import { getOpportunity, listStages } from "@/server/opportunities";
import { requireActiveAgency } from "@/server/session";
import { activeMembers } from "@/server/tasks";
import { TIMELINE_PAGE, tripTimeline } from "@/server/timeline";
import { doneOnReplyTaskIds, tripChannels } from "@/server/trip-channels";
import { Flash, NewTaskForm, TakeTrip, TaskItem, budget, fechaHora, formatDay, loadOr404, memberName, type SearchParams } from "../../crm-ui";
import { Timeline } from "../../contactos/[id]/next-step";
import type { TripTaskContext } from "../../trip-task-actions";
import { WriteToCard } from "./write-to-card";
import { MoveForm } from "../move-form";
import { StagePath } from "../../stage-path";
import { listOpportunityQuotes } from "@/server/quotes";
import { QuotesCard } from "./quotes-card";

const UNKNOWN = "Desconocido";

export default async function OportunidadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { user, active } = await requireActiveAgency();
  const { id } = await params;
  const sp = firstParams(await searchParams);
  const [data, stages, members] = await loadOr404(id, () =>
    withUser(getDb(), user, (tx) => Promise.all([getOpportunity(tx, user.id, active.agencyId, id), listStages(tx, user.id, active.agencyId), activeMembers(tx, user.id, active.agencyId)])),
  );
  const o = data.opp;
  // SPEC-008 ③: filtro y "Ver más" de la línea de tiempo del viaje.
  const filter = parseTimelineFilter(sp.ver);
  const pages = Math.min(Math.max(Number.parseInt(sp.mas ?? "1", 10) || 1, 1), 20);
  const [draft, reach, quotesList, timeline, doneOnReply] = await withUser(getDb(), user, (tx) =>
    Promise.all([
      whatsappDraft(tx, active.agencyId, o.contactId, o.id),
      tripChannels(tx, user.id, active.agencyId, o.id),
      listOpportunityQuotes(tx, user.id, active.agencyId, o.id, new Date()),
      tripTimeline(tx, user.id, active.agencyId, o.id, TIMELINE_PAGE * pages, filter),
      doneOnReplyTaskIds(tx, active.agencyId, data.openTasks.map((t) => t.id)),
    ]),
  );
  const channels = new Map([[o.contactId, reach.channels]]);
  const firstName = data.contactName.trim().split(/\s+/)[0] || data.contactName;
  // SPEC-008 ①: la conversación del viaje en la Bandeja y por dónde escribió el cliente.
  const trip: TripTaskContext = {
    inbox: reach.inbox
      ? {
          href: `/app/bandeja?f=todas&c=${reach.inbox.conversationId}`,
          // "p. m." ya termina en punto: no se agrega otro.
          wrote: `${firstName} escribió por ${WROTE_BY[reach.inbox.channel] ?? reach.inbox.channel}${reach.inbox.firstInboundAt ? ` el ${fechaHora.format(reach.inbox.firstInboundAt)}` : ""}`.replace(/\.?$/, "."),
        }
      : null,
    doneOnReply,
    phone: reach.phone,
    email: reach.email,
    channels: reach.channels,
  };
  const timelineHref = (f: TimelineFilter, more = 1) => {
    const q = new URLSearchParams();
    if (f !== "todo") q.set("ver", f);
    if (more > 1) q.set("mas", String(more));
    const qs = q.toString();
    return `${back}${qs ? `?${qs}` : ""}#linea-de-tiempo`;
  };
  const canWrite = can(active.role, "crm.write");
  const now = new Date();
  const back = `/app/oportunidades/${o.id}`;
  const rows: [string, string][] = [
    ["Destino", o.destination || UNKNOWN],
    ["Producto", o.product || UNKNOWN],
    ["Fechas", o.travelStart ? `${formatDay(o.travelStart)}${o.travelEnd ? ` al ${formatDay(o.travelEnd)}` : ""}` : UNKNOWN],
    ["Flexibilidad", o.dateFlexibility || UNKNOWN],
    ["Viajeros", o.travelers ? String(o.travelers) : UNKNOWN],
    ["Presupuesto", budget(o.budgetAmount, o.budgetCurrency) || UNKNOWN],
    ["Prioridad", PRIORITY_LABELS[o.priority]],
    ["Responsable", memberName(members, o.ownerId)],
    ["Origen", o.source || UNKNOWN],
  ];

  const path = stagePath(stages.map((s) => ({ id: s.id, name: s.name, kind: s.kind })), { stageId: o.stageId, kind: data.stageKind });
  const goal = stages.find((s) => s.id === o.stageId)?.goal;
  const open = data.stageKind === "abierta";
  const [next, ...rest] = data.openTasks;
  // Lo que ve el asesor en el mensaje sugerido de cada tarea, ya con los datos (defecto E-01).
  const fill = { nombre: data.contactName, agencia: active.agencyName, destino: o.destination };
  const askNext = open && !next && sp.siguiente === "1";

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon="plane"
        eyebrow={
          <>
            <Link href="/app/oportunidades" className={linkButtonClass}>Viajes</Link>
            {" / "}
            <Link href={`/app/contactos/${o.contactId}`} className={linkButtonClass}>{data.contactName}</Link>
          </>
        }
        title={o.destination || "Destino sin definir"}
        actions={canWrite && <Link href={`${back}/editar`} className={secondaryButtonClass}>Editar datos</Link>}
      >
        <p className="text-sm text-slate-600">
          {TRIP_STATE_LABELS[data.stageKind]} · {memberName(members, o.ownerId)}
          {o.closedAt && ` · cerrada el ${fechaHora.format(o.closedAt)}`}
        </p>

      </PageHeader>
      <Flash sp={sp} />
      {!o.ownerId && canWrite && (
        <div className="flex flex-col gap-2 rounded border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 sm:flex-row sm:items-center">
          <span className="min-w-0 sm:flex-1">
            <Icon name="alert" className="mr-1 inline size-4 align-[-3px]" />
            Nadie está a cargo de este viaje. Si lo tomas, queda a tu nombre y aparece en tus viajes.
          </span>
          <TakeTrip id={o.id} back={back} size="md" />
        </div>
      )}

      <Card bodyClassName="p-4 flex flex-col gap-3">
        <StagePath items={path} />
        <p className="text-sm text-slate-700">
          <Icon name="flag" className="mr-1 inline size-4 align-[-3px] text-accent-text" />
          Etapa actual: <strong>{data.stageName}</strong>
          {open && path.findIndex((p) => p.state === "actual") >= 0 && ` (paso ${path.findIndex((p) => p.state === "actual") + 1} de ${path.length})`}
          {goal ? <> · Meta: {goal}</> : open ? " · Cuando cumplas lo de esta etapa, pásala a la siguiente." : ""}
        </p>
      </Card>
      {data.stageKind === "perdida" && o.lostReason && (
        <Notice>Motivo de pérdida: {LOSS_REASON_LABELS[o.lostReason]}{o.lostNote && `. ${o.lostNote}`}</Notice>
      )}
      {data.stageKind === "ganada" && o.wonEvidence && <Notice tone="ok">Evidencia: {o.wonEvidence}</Notice>}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex flex-col gap-4">
          {askNext && canWrite && (
            <section id="siguiente-paso" className="rounded border-2 border-accent bg-surface p-4 shadow-[0_2px_2px_rgba(0,0,0,0.05)]">
              <h2 className="flex items-center gap-2 font-semibold text-slate-900">
                <Icon name="arrow" className="size-5 text-accent-text" />
                ¿Cuál es el siguiente paso con {data.contactName}?
              </h2>
              <p className="mt-1 mb-3 text-sm text-slate-600">Terminaste la última tarea de este viaje. Programa lo que sigue para que no se quede sin tarea.</p>
              <NewTaskForm contactId={o.contactId} opportunityId={o.id} members={members} userId={user.id} back={back} now={now} />
              <p className="mt-3 text-sm text-slate-600">
                ¿Todavía no sabes qué sigue?{" "}
                <Link href={back} className={linkButtonClass}>Lo defino después</Link>
                {" "}y el viaje saldrá en Mi día como «Viaje sin tarea» para que no se olvide.
              </p>
            </section>
          )}

          {!askNext && (
          <Card title="Qué hacer ahora" icon="check" bodyClassName="px-4">
            {next ? (
              <ul>
                <TaskItem task={next} now={now} back={back} role={active.role} members={members} channels={channels} fill={fill} trip={trip} primary />
              </ul>
            ) : (
              <div className="py-4">
                {open ? (
                  <Notice tone="error">Este viaje no tiene siguiente paso. {canWrite ? "Crea una tarea abajo para no perder al cliente." : "Pídele al responsable que programe una tarea."}</Notice>
                ) : (
                  <Notice>El viaje está cerrado y no tiene tareas abiertas.</Notice>
                )}
              </div>
            )}
          </Card>
          )}

          <QuotesCard opportunityId={o.id} quotes={quotesList} canCreate={can(active.role, "quotes.write")} members={members} />

          {rest.length > 0 && (
            <Card title={`Después (${rest.length})`} icon="list" bodyClassName="px-4">
              <ul>
                {rest.map((t) => (
                  <TaskItem key={t.id} task={t} now={now} back={back} role={active.role} members={members} channels={channels} fill={fill} trip={trip} />
                ))}
              </ul>
            </Card>
          )}

          {canWrite && !askNext && (
            <details id="nueva-tarea" className="rounded border border-line bg-surface p-4" open={!next && open}>
              <summary className="cursor-pointer text-sm font-semibold text-brand-text">
                <Icon name="plus" className="mr-1 inline size-4 align-[-3px]" />
                Nueva tarea
              </summary>
              <div className="mt-3">
                <NewTaskForm contactId={o.contactId} opportunityId={o.id} members={members} userId={user.id} back={back} now={now} />
              </div>
            </details>
          )}

          <Timeline
            entries={timeline.entries}
            hasMore={timeline.hasMore}
            members={members}
            moreHref={timelineHref(filter, pages + 1)}
            clientName={data.contactName}
            title="Lo que ha pasado en este viaje"
            filters={{ current: filter, href: (f) => timelineHref(f) }}
            empty={
              filter === "todo"
                ? "Todavía no hay nada en este viaje. Aquí aparecerá cada mensaje, tarea, cambio de etapa y cotización."
                : "No hay nada de este tipo en el viaje. Toca «Todo» para ver lo demás."
            }
            footer={
              <>
                Solo lo de este viaje. Todo lo de {data.contactName} (otros viajes y mensajes sin viaje) está en{" "}
                <Link href={`/app/contactos/${o.contactId}#linea-de-tiempo`} className="font-medium text-brand-text underline">su ficha</Link>.
              </>
            }
          />
        </div>

        <div className="flex flex-col gap-4">
          {canWrite && (
            <Card title="Cambiar etapa" icon="kanban">
              <MoveForm opportunityId={o.id} currentStageId={o.stageId} currentKind={data.stageKind} stages={stages.map((s) => ({ id: s.id, name: s.name, kind: s.kind }))} back={back} />
            </Card>
          )}

          <Card title="Datos del viaje" icon="note">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              {rows.map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-slate-500">{k}</dt>
                  <dd className={`break-words ${v === UNKNOWN ? "italic text-slate-500" : "text-slate-900"}`}>{v}</dd>
                </div>
              ))}
            </dl>
            {o.notes && <p className="mt-3 whitespace-pre-line text-sm text-slate-700">{o.notes}</p>}
          </Card>

          {canWrite && <WriteToCard clientName={data.contactName} contactId={o.contactId} opportunityId={o.id} trip={trip} inboxCount={reach.inbox?.messages ?? 0} draft={draft} />}
        </div>
      </div>
    </div>
  );
}
