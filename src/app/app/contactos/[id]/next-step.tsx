import Link from "next/link";
import { ActionForm, Input } from "@/components/form";
import { Card, Chip, Field, buttonClass, secondaryButtonClass, type ChipTone } from "@/components/ui";
import { Icon } from "@/components/icons";
import { taskPermissions } from "@/domain/followups";
import type { Currency } from "@/domain/money";
import { NEXT_UP_ACTION_LABELS, moreLabel, nextUpAction, nextUpTitle, type NextUpItem } from "@/domain/next-up";
import type { Role } from "@/domain/permissions";
import { formatAmount, formatQuoteNumber } from "@/domain/quotes";
import { deliveryErrorMessage } from "@/domain/wa-cloud";
import { TIMELINE_FILTERS, TIMELINE_FILTER_LABELS, TIMELINE_TAG_LABELS, type TimelineEntry, type TimelineFilter, type TimelineTag } from "@/domain/timeline";
import { toBogotaInput } from "@/domain/tasks";
import { completeTaskAction } from "../../crm-actions";
import { describeActivity, fechaHora, memberName, type Member } from "../../crm-ui";
import { updateTaskAction } from "../../followup-actions";
import { TagChip, itemHref, tripLine, whenLabel } from "../../next-up-ui";

const TIMELINE_TONE: Record<TimelineTag, ChipTone> = { cliente: "gray", viaje: "brand", mensaje: "accent", tarea: "violet", cotizacion: "amber" };
const VIA = { formulario: "el formulario", chat: "el chat", correo: "correo", whatsapp: "WhatsApp" } as Record<string, string>;

/**
 * "Lo que sigue con <cliente>" (SPEC-006 alcance 12, RF-606): la cosa más urgente del cliente, sea
 * de quien sea, con "Hecho" y "Cambiar". Sin nada pendiente, "Programar una tarea".
 */
/** Abre "Nueva tarea" (está plegada) y lleva hasta ella. */
const newTaskHref = (back: string) => `${back}?tarea=1#nueva-tarea`;

export function NextStepStrip({ name, main, more, me, role, members, back, canWrite }: { name: string; main: NextUpItem | null; more: NextUpItem[]; me: string; role: Role; members: Member[]; back: string; canWrite: boolean }) {
  const first = name.split(" ")[0];
  const now = new Date();
  if (!main) {
    return (
      <section aria-label={`Lo que sigue con ${first}`} className="flex flex-wrap items-center gap-3 rounded border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
        <Icon name="done" className="size-5 text-emerald-700" />
        <p className="min-w-0 flex-1 font-semibold">Nada pendiente con {first}.</p>
        {canWrite && <a href={newTaskHref(back)} className={buttonClass}>Programar una tarea</a>}
      </section>
    );
  }
  const action = NEXT_UP_ACTION_LABELS[nextUpAction(main)];
  const title = main.tag === "tarea" ? main.title : nextUpTitle(main);
  const trip = tripLine(main);
  const owner = main.ownerId && main.ownerId !== me ? memberName(members, main.ownerId) : null;
  const perms = main.tag === "tarea" ? taskPermissions(role, main.editLevel) : null;
  const extra = moreLabel(more.length);
  return (
    <section aria-labelledby="lo-que-sigue" className="flex flex-col gap-3 rounded border border-brand/40 bg-brand-soft px-4 py-3 text-sm">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 id="lo-que-sigue" className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
            Lo que sigue con {first}: {action} <TagChip tag={main.tag} />
          </h2>
          <p className="text-slate-700">
            {title}
            {trip && <span className="text-slate-500"> · {trip}</span>}
          </p>
          <p className="text-xs text-slate-600">
            {whenLabel(main, now)}
            {owner && <> · de {owner}</>}
            {main.tag === "mensaje" && !main.ownerId && <> · sin asignar</>}
            {extra && <> · <a href="#pendientes" className="underline">{extra}</a></>}
          </p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
          {main.tag === "tarea" ? (
            perms?.complete ? null : <span className="text-xs text-slate-600">{owner ? `La hace ${owner}.` : ""}</span>
          ) : (
            <Link href={itemHref(main)} className={`${buttonClass} justify-center`}>
              {main.tag === "mensaje" ? "Ir a responder" : main.tag === "cotizacion" ? "Revisar la cotización" : "Decidir qué sigue"} <Icon name="arrow" className="size-3.5" />
            </Link>
          )}
          {canWrite && main.tag !== "tarea" && <a href={newTaskHref(back)} className={`${secondaryButtonClass} justify-center`}>Cambiar: programar una tarea</a>}
        </div>
      </div>
      {main.tag === "tarea" && (perms?.complete || perms?.adjust || canWrite) && (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start">
          {perms?.complete && (
            <details className="rounded open:border open:border-slate-200 open:bg-surface">
              <summary className={`${buttonClass} w-full cursor-pointer list-none justify-center sm:w-auto [&::-webkit-details-marker]:hidden`}>Hecho</summary>
              <ActionForm action={completeTaskAction} className="flex flex-wrap items-end gap-2 p-3">
                <input type="hidden" name="taskId" value={main.taskId} />
                <input type="hidden" name="back" value={back} />
                <Field label="¿Qué pasó?">
                  <Input name="result" required placeholder="Por ejemplo: confirmó fechas del 20 al 24" />
                </Field>
                <button className={buttonClass}>Marcar hecha</button>
              </ActionForm>
            </details>
          )}
          {perms?.adjust && (
            <details className="rounded open:border open:border-slate-200 open:bg-surface">
              <summary className={`${secondaryButtonClass} w-full cursor-pointer list-none justify-center sm:w-auto [&::-webkit-details-marker]:hidden`}>Cambiar la fecha</summary>
              <ActionForm action={updateTaskAction} className="flex flex-wrap items-end gap-2 p-3">
                <input type="hidden" name="taskId" value={main.taskId} />
                <input type="hidden" name="back" value={back} />
                <Field label="Vence (hora de Colombia)">
                  <Input name="dueAt" type="datetime-local" required defaultValue={toBogotaInput(main.dueAt)} />
                </Field>
                <button className={buttonClass}>Guardar fecha</button>
              </ActionForm>
            </details>
          )}
          {canWrite && <a href={newTaskHref(back)} className={`${secondaryButtonClass} justify-center`}>Programar otra tarea</a>}
        </div>
      )}
    </section>
  );
}

function entryText(e: TimelineEntry, members: Member[]): string {
  switch (e.source) {
    case "actividad":
      return describeActivity(e.kind, e.data, members);
    case "mensaje":
      return e.direction === "entrante"
        ? `${e.writtenName ? `${e.writtenName} escribió` : "Escribió"} por ${VIA[e.via] ?? e.via}: «${e.preview}»`
        : `Respuesta por ${VIA[e.via] ?? e.via}: «${e.preview}»`;
    case "cotizacion": {
      const n = `N.º ${formatQuoteNumber(e.number)} (versión ${e.version})`;
      const total = e.saleTotal ? ` por ${formatAmount(e.saleTotal, e.saleCurrency as Currency)}` : "";
      return e.event === "enviada" ? `Cotización ${n} enviada${total}` : e.event === "aceptada" ? `El cliente aceptó la cotización ${n}` : `El cliente rechazó la cotización ${n}`;
    }
  }
}

/** Línea de tiempo (alcance 13): lo más reciente arriba, con etiqueta, persona y hora de Colombia. */
export function Timeline({
  entries,
  hasMore,
  members,
  moreHref,
  clientName,
  joinNotes = {},
  title = "Línea de tiempo",
  empty,
  filters,
  footer,
}: {
  entries: TimelineEntry[];
  hasMore: boolean;
  members: Member[];
  moreHref: string;
  clientName: string;
  joinNotes?: Record<string, string>;
  /** SPEC-008: la del viaje lleva su propio título, texto vacío, filtros y pie. */
  title?: string;
  empty?: React.ReactNode;
  filters?: { current: TimelineFilter; href: (f: TimelineFilter) => string };
  footer?: React.ReactNode;
}) {
  return (
    <Card id="linea-de-tiempo" title={title} icon="clock">
      {filters && (
        <nav aria-label="Filtrar la línea de tiempo" className="mb-3 flex flex-wrap gap-1.5">
          {TIMELINE_FILTERS.map((f) => (
            <Link
              key={f}
              href={filters.href(f)}
              scroll={false}
              aria-current={filters.current === f ? "true" : undefined}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${filters.current === f ? "border-brand bg-brand text-brand-contrast" : "border-line bg-surface text-slate-700 hover:bg-slate-50"}`}
            >
              {TIMELINE_FILTER_LABELS[f]}
            </Link>
          ))}
        </nav>
      )}
      {entries.length === 0 ? (
        <p className="text-sm text-slate-600">{empty ?? <>Todavía no hay nada con {clientName}. Aquí aparecerá cada mensaje, tarea, cambio de etapa y cotización.</>}</p>
      ) : (
        <ol className="flex flex-col text-sm">
          {entries.map((e) => {
            const incoming = e.source === "mensaje" && e.direction === "entrante";
            const fromGmail = e.source === "mensaje" && e.sentFrom === "gmail";
            const who = incoming ? (e.writtenName ?? clientName) : fromGmail ? "Enviado desde Gmail" : e.actorId ? memberName(members, e.actorId) : null;
            // SPEC-007: un envío que no salió se dice aquí también, para que nadie crea que el cliente lo recibió.
            const failed = e.source === "mensaje" && e.direction === "saliente" && e.deliveryStatus === "fallido";
            // SPEC-005 (alcance 8): por qué se unió a este cliente cada mensaje que escribió.
            const joined = incoming ? joinNotes[e.conversationId] : undefined;
            return (
              <li key={e.key} className="flex flex-col gap-0.5 border-l-2 border-brand-line py-2 pl-3">
                <span className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <Chip tone={TIMELINE_TONE[e.tag]}>{TIMELINE_TAG_LABELS[e.tag]}</Chip>
                  {fechaHora.format(e.at)}
                  {who && <> · {who}</>}
                  {e.source === "mensaje" && e.simulated && <Chip tone="gray">Simulado</Chip>}
                </span>
                <p className="[overflow-wrap:anywhere] text-slate-800">
                  {entryText(e, members)}
                  {e.href && (
                    <>
                      {" "}
                      <Link href={e.href} className="whitespace-nowrap text-xs text-brand-text hover:underline">Ver</Link>
                    </>
                  )}
                </p>
                {failed && (
                  <p className="text-xs text-red-700">
                    <b>No se entregó.</b> {deliveryErrorMessage(e.deliveryError)}
                  </p>
                )}
                {joined && <p className="text-xs text-amber-800">{joined}</p>}
              </li>
            );
          })}
        </ol>
      )}
      {hasMore && (
        <p className="pt-2 text-sm">
          <Link href={moreHref} scroll={false} className="font-medium text-brand-text hover:underline">Ver más</Link>
        </p>
      )}
      {footer && <p className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-600">{footer}</p>}
    </Card>
  );
}
