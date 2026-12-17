// SPEC-008 ①: en la pantalla del viaje, el botón principal de una tarea es el canal por donde
// escribió el cliente (la Bandeja), y "Otro canal" ofrece los demás. Sin JavaScript también funciona:
// "Otro canal" es un <details> y cada canal es un formulario o un enlace.
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import type { ContactChannels } from "@/domain/followups";
import { telLink, tripChannelBlock, tripOtherChannels, tripPrimary, type TripChannel } from "@/domain/trip-channels";
import { DetailsMenu } from "./details-menu";
import { TaskOpenButton } from "./task-open-button";

/** Lo que la pantalla del viaje sabe de los canales del cliente. */
export type TripTaskContext = {
  /** Conversación del viaje en la Bandeja, o null si el cliente no ha escrito por ahí. */
  inbox: { href: string; wrote: string } | null;
  /** Tareas que se marcan hechas solas al responder en la Bandeja. */
  doneOnReply: Set<string>;
  phone: string | null;
  email: string | null;
  channels: ContactChannels | undefined;
};

const CHANNEL_ICON: Record<TripChannel, IconName> = { bandeja: "inbox", whatsapp: "message", correo: "mail", llamar: "phone" };
const CHANNEL_NAME: Record<TripChannel, string> = { bandeja: "Responder en la Bandeja", whatsapp: "WhatsApp", correo: "Correo", llamar: "Llamar" };

export function TripTaskActions({ task, trip, back, primary }: { task: { id: string; kind: string }; trip: TripTaskContext; back: string; primary?: boolean }) {
  const main = tripPrimary(task.kind, !!trip.inbox);
  if (!main) return null;
  const others = tripOtherChannels(task.kind, !!trip.inbox);
  const filled = primary ? "bg-brand text-brand-contrast hover:bg-brand-strong" : "border border-line bg-surface text-slate-800 hover:bg-slate-50";
  return (
    <div className="flex flex-wrap items-start gap-2">
      {main === "bandeja" && trip.inbox && (
        <Link href={trip.inbox.href} className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${filled}`}>
          Responder en la Bandeja
          <Icon name="arrow" className="size-4" />
        </Link>
      )}
      {(main === "whatsapp" || main === "correo") && (
        <TaskOpenButton taskId={task.id} channel={main} back={back} blocked={tripChannelBlock(main, trip.channels)} compact primary={primary} />
      )}
      {main === "llamar" && <CallLink phone={trip.phone} block={tripChannelBlock("llamar", trip.channels)} primary={primary} />}
      <OtherChannels taskId={task.id} channels={others} trip={trip} back={back} />
    </div>
  );
}

/** Texto bajo la tarea: por dónde escribió el cliente y si la tarea se cierra sola al responder. */
export function TripTaskHint({ task, trip }: { task: { id: string; kind: string }; trip: TripTaskContext }) {
  if (!trip.inbox || tripPrimary(task.kind, true) !== "bandeja") return null;
  return (
    <p className="ml-11 text-xs text-slate-600">
      {trip.inbox.wrote}
      {trip.doneOnReply.has(task.id) && " Al responder en la Bandeja, esta tarea se marca hecha sola."}
    </p>
  );
}

function CallLink({ phone, block, primary }: { phone: string | null; block: string | null; primary?: boolean }) {
  if (block || !phone) return <p className="text-xs text-amber-800">{block ?? "El cliente no tiene teléfono. Agrégalo en su ficha para poder llamar."}</p>;
  const tone = primary ? "bg-brand text-brand-contrast hover:bg-brand-strong" : "border border-line bg-surface text-slate-800 hover:bg-slate-50";
  return (
    <a href={telLink(phone)} className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${tone}`}>
      <Icon name="phone" className="size-4" />
      Llamar
    </a>
  );
}

function OtherChannels({ taskId, channels, trip, back }: { taskId: string; channels: TripChannel[]; trip: TripTaskContext; back: string }) {
  if (channels.length === 0) return null;
  return (
    <DetailsMenu
      className="group relative"
      summary={
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-md border border-line bg-surface px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
        Otro canal
        <Icon name="down" className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      }
    >
      <ul className="z-10 mt-2 flex w-72 max-w-[calc(100vw-3rem)] flex-col rounded-md border border-line bg-surface shadow-lg sm:absolute sm:right-0">
        {channels.map((ch) => {
          const block = ch === "bandeja" ? null : tripChannelBlock(ch, trip.channels);
          const detail = ch === "bandeja" ? trip.inbox?.wrote : ch === "correo" ? trip.email : ch === "llamar" || ch === "whatsapp" ? trip.phone : null;
          return (
            <li key={ch} className="flex flex-col gap-1.5 border-b border-slate-100 px-3 py-2.5 last:border-b-0">
              <span className="flex items-center gap-2 text-sm font-medium text-slate-900">
                <Icon name={CHANNEL_ICON[ch]} className="size-4 text-slate-500" />
                {CHANNEL_NAME[ch]}
              </span>
              {detail && !block && <span className="text-xs text-slate-500 [overflow-wrap:anywhere]">{detail}</span>}
              {ch === "bandeja" && trip.inbox && (
                <Link href={trip.inbox.href} className="w-fit rounded-md border border-line px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50">Abrir en la Bandeja</Link>
              )}
              {(ch === "whatsapp" || ch === "correo") && (
                <TaskOpenButton taskId={taskId} channel={ch} back={back} blocked={block} compact primary={false} via label={ch === "whatsapp" ? "Abrir WhatsApp con el mensaje" : "Abrir correo con el mensaje"} />
              )}
              {ch === "llamar" && <CallLink phone={trip.phone} block={block} />}
            </li>
          );
        })}
      </ul>
    </DetailsMenu>
  );
}
