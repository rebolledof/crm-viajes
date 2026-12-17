// SPEC-008 ②: "Escribir a <cliente>", una fila por canal con el dato o el motivo por el que no se puede.
import Link from "next/link";
import { Card } from "@/components/ui";
import { Icon, type IconName } from "@/components/icons";
import { telLink, tripChannelBlock } from "@/domain/trip-channels";
import { EmailButton } from "../../contactos/email-button";
import { WhatsappButton } from "../../contactos/whatsapp-button";
import type { TripTaskContext } from "../../trip-task-actions";

function Row({ icon, name, detail, children }: { icon: IconName; name: string; detail?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-2 border-b border-slate-100 py-3 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">
          <Icon name={icon} className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-slate-900">{name}</p>
          {detail && <div className="text-sm text-slate-600 [overflow-wrap:anywhere]">{detail}</div>}
        </div>
      </div>
      {children && <div className="ml-11">{children}</div>}
    </li>
  );
}

const pill = "inline-flex w-fit items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium";

export function WriteToCard({ clientName, contactId, opportunityId, trip, inboxCount, draft }: { clientName: string; contactId: string; opportunityId: string; trip: TripTaskContext; inboxCount: number; draft: string }) {
  const wa = tripChannelBlock("whatsapp", trip.channels);
  const mail = tripChannelBlock("correo", trip.channels);
  const call = tripChannelBlock("llamar", trip.channels);
  const firstName = clientName.trim().split(/\s+/)[0] || clientName;
  const fix = <Link href={`/app/contactos/${contactId}`} className="font-medium text-brand-text underline">Ir a su ficha</Link>;
  return (
    <Card title={`Escribir a ${firstName}`} icon="message">
      <ul className="flex flex-col text-sm">
        <Row
          icon="inbox"
          name="Bandeja"
          detail={trip.inbox ? <>{trip.inbox.wrote} · {inboxCount === 1 ? "1 mensaje" : `${inboxCount} mensajes`}</> : `${firstName} no ha escrito por WhatsApp, correo, el formulario ni el chat sobre este viaje. Cuando escriba, aparece aquí.`}
        >
          {trip.inbox && (
            <Link href={trip.inbox.href} className={`${pill} bg-brand text-brand-contrast hover:bg-brand-strong`}>
              Abrir en la Bandeja
              <Icon name="arrow" className="size-4" />
            </Link>
          )}
        </Row>
        <Row icon="message" name="WhatsApp" detail={wa ? <span className="text-amber-800">{wa} {fix}</span> : trip.phone}>
          {!wa && (
            <details>
              <summary className={`${pill} cursor-pointer list-none bg-whatsapp text-white hover:bg-whatsapp-strong [&::-webkit-details-marker]:hidden`}>Escribir por WhatsApp</summary>
              <div className="mt-2">
                <WhatsappButton contactId={contactId} opportunityId={opportunityId} draft={draft} />
              </div>
            </details>
          )}
        </Row>
        <Row icon="mail" name="Correo" detail={mail ? <span className="text-amber-800">{mail} {fix}</span> : trip.email}>
          {!mail && (
            <details>
              <summary className={`${pill} cursor-pointer list-none border border-line bg-surface text-slate-800 hover:bg-slate-50 [&::-webkit-details-marker]:hidden`}>Escribir correo</summary>
              <div className="mt-2">
                <EmailButton contactId={contactId} opportunityId={opportunityId} draft={draft} />
              </div>
            </details>
          )}
        </Row>
        <Row icon="phone" name="Llamar" detail={call ? <span className="text-amber-800">{call} {fix}</span> : trip.phone}>
          {!call && trip.phone && (
            <a href={telLink(trip.phone)} className={`${pill} border border-line bg-surface text-slate-800 hover:bg-slate-50`}>
              <Icon name="phone" className="size-4" />
              Llamar
            </a>
          )}
        </Row>
      </ul>
    </Card>
  );
}
