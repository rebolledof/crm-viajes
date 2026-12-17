import Link from "next/link";
import { Chip, type ChipTone } from "@/components/ui";
import { Icon, type IconName } from "@/components/icons";
import type { ContactChannels } from "@/domain/followups";
import { NEXT_UP_ACTION_LABELS, NEXT_UP_TAG_LABELS, moreLabel, nextUpAction, nextUpTitle, type NextUpItem, type NextUpRow, type NextUpTag } from "@/domain/next-up";
import type { Role } from "@/domain/permissions";
import { channelBlock } from "@/domain/followups";
import { TaskItem, dueLabel, fechaHora, memberName, type Member } from "./crm-ui";
import { TaskOpenButton } from "./task-open-button";

export const TAG_TONE: Record<NextUpTag, ChipTone> = { mensaje: "accent", tarea: "violet", cotizacion: "amber", viaje: "brand" };
const TAG_ICON: Record<NextUpTag, IconName> = { mensaje: "message", tarea: "check", cotizacion: "file", viaje: "plane" };

export function TagChip({ tag }: { tag: NextUpTag }) {
  return (
    <Chip tone={TAG_TONE[tag]} icon={TAG_ICON[tag]}>
      {NEXT_UP_TAG_LABELS[tag]}
    </Chip>
  );
}

/** Cuándo vence o desde cuándo espera, en palabras. */
export function whenLabel(item: NextUpItem, now: Date): string {
  switch (item.tag) {
    case "mensaje":
      if (item.overdue) return "Pasó el tiempo para responder";
      if (item.replyDueAt) return `Responde antes de ${fechaHora.format(item.replyDueAt)}`;
      return item.lastInboundAt ? `Escribió el ${fechaHora.format(item.lastInboundAt)}` : "Esperando respuesta";
    case "tarea":
      return dueLabel(item.dueAt, now);
    case "cotizacion":
      return item.daysToExpire === 0 ? "Vence hoy" : item.daysToExpire === 1 ? "Vence mañana" : `Vence en ${item.daysToExpire} días`;
    case "viaje":
      return `Sin tarea desde ${fechaHora.format(item.updatedAt)}`;
  }
}

/** A dónde lleva una cosa para verla completa. */
export function itemHref(item: NextUpItem): string {
  switch (item.tag) {
    case "mensaje":
      return `/app/bandeja?f=todas&c=${item.conversationId}`;
    case "cotizacion":
      return `/app/cotizaciones/${item.versionId}`;
    case "viaje":
      return `/app/oportunidades/${item.opportunityId}?siguiente=1#siguiente-paso`;
    case "tarea":
      return item.opportunityId ? `/app/oportunidades/${item.opportunityId}` : `/app/contactos/${item.contactId}`;
  }
}

const primaryClass = "inline-flex items-center justify-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-brand-contrast hover:bg-brand-strong";

/**
 * El botón de la acción. Mensaje, cotización y viaje llevan a su pantalla; una tarea de WhatsApp o
 * correo abre el mensaje con un clic; llamar o hacer abren la fila, donde se marca hecha.
 */
export function ActionButton({ item, channels, back, inSummary }: { item: NextUpItem; channels?: Map<string, ContactChannels>; back: string; inSummary: boolean }) {
  const action = nextUpAction(item);
  const label = NEXT_UP_ACTION_LABELS[action];
  if (item.tag === "tarea" && (action === "whatsapp" || action === "correo")) {
    const blocked = channelBlock(item.kind, channels?.get(item.contactId));
    return <TaskOpenButton taskId={item.taskId} channel={action} back={back} blocked={blocked} label={label} />;
  }
  if (item.tag === "tarea") {
    // Dentro del resumen, el "botón" abre la fila: ahí está "Marcar hecha" con el resultado.
    return inSummary ? (
      <span aria-hidden className={primaryClass}>
        {label} <Icon name="down" className="size-3.5" />
      </span>
    ) : null;
  }
  return (
    <Link href={itemHref(item)} className={primaryClass}>
      {label} <Icon name="arrow" className="size-3.5" />
    </Link>
  );
}

function taskRow(item: Extract<NextUpItem, { tag: "tarea" }>) {
  return {
    id: item.taskId,
    contactId: item.contactId,
    title: item.title,
    kind: item.kind,
    dueAt: item.dueAt,
    priority: item.priority,
    assigneeId: item.ownerId ?? "",
    templateId: item.templateId,
    message: item.message,
    editLevel: item.editLevel,
  };
}

/** Viaje y etapa, en una línea. */
export function tripLine(item: NextUpItem): string | null {
  if (!item.opportunityId) return null;
  return `${item.destination || "Destino sin definir"}${item.stageName ? ` · ${item.stageName}` : ""}`;
}

/**
 * Una fila de "Lo que sigue" (alcance 4, 6 y 8): el cliente, la etiqueta, el viaje y su etapa,
 * cuándo vence y la acción. Se abre para ver el detalle y "y N cosas más". En el celular solo la
 * primera fila trae el botón a la vista; las demás se abren al tocarlas.
 */
export function NextUpRowView({
  row,
  now,
  first,
  role,
  members,
  channels,
  back,
  me,
  agencyName,
}: {
  row: NextUpRow;
  now: Date;
  first: boolean;
  role: Role;
  members: Member[];
  channels?: Map<string, ContactChannels>;
  back: string;
  me: string;
  agencyName: string;
}) {
  const { main, more } = row;
  const trip = tripLine(main);
  const extra = moreLabel(more.length);
  const overdue = (main.tag === "tarea" && dueLabel(main.dueAt, now).startsWith("Vencida")) || (main.tag === "mensaje" && main.overdue);
  return (
    <li className="border-b border-slate-100 last:border-b-0">
      <details className="group">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-2 py-3 [&::-webkit-details-marker]:hidden">
          <Icon name="right" className="size-4 shrink-0 text-slate-400 transition-transform group-open:rotate-90" />
          <div className="min-w-0 flex-1 basis-48">
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-900">{row.contactName}</span>
              <TagChip tag={main.tag} />
            </p>
            <p className="text-sm text-slate-600">
              {main.tag === "tarea" ? main.title : nextUpTitle(main)}
              {trip && <span className="text-slate-500"> · {trip}</span>}
            </p>
            <p className={`text-xs ${overdue ? "font-semibold text-red-700" : "text-slate-600"}`}>
              {whenLabel(main, now)}
              {main.ownerId && main.ownerId !== me && <span className="font-normal text-slate-500"> · de {memberName(members, main.ownerId)}</span>}
              {main.tag === "mensaje" && !main.ownerId && <span className="font-normal text-slate-500"> · sin asignar</span>}
              {extra && <span className="font-normal text-slate-500"> · {extra}</span>}
            </p>
          </div>
          <div className={first ? "flex" : "hidden sm:flex"}>
            <ActionButton item={main} channels={channels} back={back} inSummary />
          </div>
        </summary>
        <div className="mb-3 ml-7 flex flex-col gap-2 text-sm">
          {main.tag === "tarea" ? (
            <ul>
              <TaskItem task={taskRow(main)} now={now} back={back} role={role} members={members} channels={channels} stageName={main.stageName} fill={{ nombre: main.contactName, agencia: agencyName, destino: main.destination }} />
            </ul>
          ) : (
            <>
              {main.tag === "mensaje" && main.preview && <p className="line-clamp-3 rounded bg-slate-50 px-2 py-1 text-slate-700">«{main.preview}»</p>}
              {!first && (
                <div className="sm:hidden">
                  <ActionButton item={main} channels={channels} back={back} inSummary={false} />
                </div>
              )}
            </>
          )}
          {more.length > 0 && (
            <div>
              <p className="text-xs font-semibold tracking-wide text-slate-600 uppercase">También con {row.contactName.split(" ")[0]}</p>
              <ul className="mt-1 flex flex-col gap-1">
                {more.map((m) => (
                  <li key={m.key} className="flex flex-wrap items-center gap-2">
                    <TagChip tag={m.tag} />
                    <Link href={itemHref(m)} className="text-brand-text hover:underline">{m.tag === "tarea" ? m.title : nextUpTitle(m)}</Link>
                    <span className="text-xs text-slate-600">{whenLabel(m, now)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Link href={`/app/contactos/${row.contactId}`} className="w-fit text-xs text-brand-text hover:underline">Ver la ficha de {row.contactName}</Link>
        </div>
      </details>
    </li>
  );
}
