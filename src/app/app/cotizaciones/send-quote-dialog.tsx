"use client";

// SPEC-011 · Ventana "Enviar la cotización" (Cotizaciones y Bandeja): por dónde (WhatsApp o
// correo, ya elegido el canal por donde escribió el cliente), el mensaje editable, el asunto si el
// correo abre un hilo nuevo y el PDF adjunto. Un borrador se congela al enviar; una enviada se
// reenvía con el mismo PDF. "Solo congelar; lo mando yo" es el envío de antes.
import { useState } from "react";
import { ActionForm, Input, Textarea, useField } from "@/components/form";
import { CancelDialogButton, ConfirmDialog } from "@/components/confirm-dialog";
import { Icon } from "@/components/icons";
import { Field, buttonClass, secondaryButtonClass } from "@/components/ui";
import { PendingButton } from "@/components/unsaved-guard";
import { QUOTE_EMAIL_MAX, QUOTE_SUBJECT_MAX, QUOTE_VIA_LABELS, QUOTE_WHATSAPP_MAX, type QuoteVia } from "@/domain/quote-send";
import { formatAmount, formatDecimal, formatQuoteNumber } from "@/domain/quotes";
import type { QuoteChannel, QuoteSendView } from "@/server/quote-send";
import { sendQuoteAction, sendQuoteToClientAction } from "../quote-actions";

const hora = new Intl.DateTimeFormat("es-CO", { timeStyle: "short", timeZone: "America/Bogota" });
const diaHora = new Intl.DateTimeFormat("es-CO", { dateStyle: "short", timeStyle: "short", timeZone: "America/Bogota" });
const sameDay = (a: Date, b: Date) => a.toLocaleDateString("es-CO", { timeZone: "America/Bogota" }) === b.toLocaleDateString("es-CO", { timeZone: "America/Bogota" });

/** Cuándo escribió el cliente: "hace 3 h", "hoy 9:12 a. m." o la fecha. */
function wroteWhen(at: Date | null, now: Date): string | null {
  if (!at) return null;
  const min = Math.round((now.getTime() - at.getTime()) / 60_000);
  if (min < 60) return `hace ${Math.max(min, 1)} min`;
  if (min < 24 * 60) return `hace ${Math.round(min / 60)} h`;
  return `el ${diaHora.format(at)}`;
}

function opportunityLine(plan: NonNullable<QuoteSendView["plan"]>) {
  switch (plan.reason) {
    case "mueve":
      return <>El viaje pasa de «{plan.stageName}» a <strong>«{plan.target?.name}»</strong> y arrancan sus tareas automáticas.</>;
    case "ya_despues":
      return <>El viaje no cambia de etapa: sigue en «{plan.stageName}».</>;
    case "cerrada":
      return <>El viaje está cerrado («{plan.stageName}») y no cambia de etapa.</>;
    case "sin_etapa":
      return <>El viaje sigue en «{plan.stageName}»: el embudo de la agencia no tiene una etapa activa llamada «Propuesta enviada».</>;
  }
}

export type SendQuoteExtras = {
  lowMargin: boolean;
  minMarginPct: string;
  /** Versión enviada que esta reemplaza, si hay. */
  replaces: number | null;
  /** Versión que el cliente ya aceptó, si hay. */
  accepted: number | null;
};

export function SendQuoteDialog({
  view,
  extras,
  from,
  filter,
  conversationId,
  trigger,
  triggerClassName,
  openOnMount = false,
  closeHref,
}: {
  view: QuoteSendView;
  extras: SendQuoteExtras;
  from: "cotizaciones" | "bandeja";
  filter?: string;
  conversationId?: string | null;
  trigger: React.ReactNode;
  triggerClassName: string;
  openOnMount?: boolean;
  /** Al cerrar, la dirección sin el parámetro que abrió la ventana (Bandeja). */
  closeHref?: string;
}) {
  const verb = view.freeze ? "Enviar" : "Reenviar";
  return (
    <ConfirmDialog
      wide
      openOnMount={openOnMount}
      onClose={closeHref ? () => window.history.replaceState(null, "", closeHref) : undefined}
      title={`${verb} la cotización N.º ${formatQuoteNumber(view.number)} · versión ${view.version}`}
      triggerClassName={triggerClassName}
      trigger={trigger}
    >
      <ActionForm action={sendQuoteToClientAction} className="flex flex-col gap-3 text-sm">
        <input type="hidden" name="versionId" value={view.versionId} />
        <input type="hidden" name="from" value={from} />
        {filter && <input type="hidden" name="f" value={filter} />}
        {conversationId && <input type="hidden" name="conversationId" value={conversationId} />}
        <SendFields view={view} extras={extras} />
      </ActionForm>
      {view.freeze ? (
        // El envío de antes: congela, genera el PDF y el asesor lo manda por su cuenta.
        <ActionForm action={sendQuoteAction} className="border-t border-slate-100 pt-3 text-sm">
          <input type="hidden" name="versionId" value={view.versionId} />
          <p className="text-slate-600">
            {view.recommended ? "¿Prefieres mandarla tú? " : ""}
            <PendingButton className="font-medium text-brand-text underline">Solo congelar; lo mando yo</PendingButton>
            <span className="block text-xs text-slate-600">La versión se congela y descargas el PDF para mandarlo desde tu WhatsApp o tu correo.</span>
          </p>
        </ActionForm>
      ) : (
        <p className="border-t border-slate-100 pt-3 text-sm text-slate-600">
          ¿Prefieres mandarlo tú? <a href={`/app/cotizaciones/${view.versionId}/pdf`} className="font-medium text-brand-text underline">Descargar el PDF</a>
        </p>
      )}
    </ConfirmDialog>
  );
}

function SendFields({ view, extras }: { view: QuoteSendView; extras: SendQuoteExtras }) {
  const sent = useField("via", 0, view.recommended ?? "");
  const initial = view.channels.find((c) => c.via === sent.value && c.available)?.via ?? view.recommended;
  const [via, setVia] = useState<QuoteVia | null>(initial);
  const now = new Date();
  const ch = view.channels.find((c) => c.via === via) ?? null;
  const none = !view.channels.some((c) => c.available);

  return (
    <>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 font-medium text-slate-700">Por dónde</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {view.channels.map((c) => (
            <label
              key={c.via}
              className={`flex cursor-pointer gap-2 rounded border p-2.5 ${!c.available ? "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-500" : via === c.via ? "border-2 border-brand bg-brand-softer" : "border-slate-300 hover:bg-slate-50"}`}
            >
              <input type="radio" name="via" value={c.via} checked={via === c.via} disabled={!c.available} onChange={() => setVia(c.via)} className="mt-1 accent-brand" />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 font-semibold text-slate-900">
                  <Icon name={c.via === "whatsapp" ? "smartphone" : "mail"} className="size-4" /> {QUOTE_VIA_LABELS[c.via]}
                  {c.via === view.recommended && c.available && <span className="rounded-full bg-emerald-100 px-1.5 text-[11px] font-medium text-emerald-800">recomendado</span>}
                </span>
                <span className="block text-xs [overflow-wrap:anywhere] text-slate-600">{channelLine(c, now)}</span>
              </span>
            </label>
          ))}
        </div>
        {none && (
          <p className="flex gap-2 rounded bg-amber-50 p-2.5 text-amber-900" role="status">
            <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
            <span>{view.channels.every((c) => c.reasonCode === "gmail_not_connected" || c.reasonCode === "whatsapp_not_connected") ? "Esta agencia no tiene WhatsApp ni Gmail conectados." : "Por ahora no se puede mandar desde el CRM."} {view.freeze ? "Puedes congelarla y mandar tú el PDF, como antes (abajo)." : "Puedes descargar el PDF y mandarlo tú (abajo)."}</span>
          </p>
        )}
      </fieldset>

      {ch?.available && ch.via === "whatsapp" && ch.windowEndsAt && (
        <p className="flex gap-1.5 text-xs text-slate-600">
          <Icon name="clock" className="mt-0.5 size-3.5 shrink-0" />
          Puedes enviar con tu mensaje hasta las {hora.format(ch.windowEndsAt)}{sameDay(ch.windowEndsAt, now) ? "" : " de mañana"}. Después, con la plantilla «Tu cotización está lista».
        </p>
      )}
      {ch?.available && ch.via === "whatsapp" && ch.template && (
        <div className="rounded border border-amber-200 bg-amber-50 p-2.5">
          <p className="text-xs text-amber-900">Pasaron 24 horas desde el último mensaje del cliente: WhatsApp solo deja mandar una plantilla aprobada. Sale así, con el PDF:</p>
          <p className="mt-1 whitespace-pre-wrap text-slate-900">{ch.template.preview}</p>
        </div>
      )}
      {ch?.available && ch.via === "correo" && (
        ch.newThread ? (
          <Field label="Asunto">
            <Input name="subject" required maxLength={QUOTE_SUBJECT_MAX} defaultValue={view.subject} />
          </Field>
        ) : (
          <p className="text-slate-700">
            <span className="font-medium">Asunto:</span> {ch.threadSubject} <span className="text-xs text-slate-600">(en su mismo hilo)</span>
          </p>
        )
      )}
      {/* Los dos mensajes quedan montados: al cambiar de canal no se pierde lo escrito. */}
      {view.channels.map((c) =>
        c.available && !(c.via === "whatsapp" && c.template) ? (
          <div key={c.via} hidden={via !== c.via}>
            <Field label="Mensaje (puedes cambiarlo)">
              <Textarea
                name={`message.${c.via}`}
                rows={4}
                required={via === c.via}
                maxLength={c.via === "whatsapp" ? QUOTE_WHATSAPP_MAX : QUOTE_EMAIL_MAX}
                defaultValue={view.messages[c.via]}
              />
            </Field>
            {c.via === "correo" && <p className="mt-1 text-xs text-slate-600">Al final se agrega tu firma con tu nombre y el de la agencia.</p>}
          </div>
        ) : null,
      )}

      {!none && (
        <div className="flex items-center gap-2.5 rounded border border-slate-200 bg-slate-50 p-2.5">
          <span className="rounded bg-red-100 px-1.5 py-1 text-[10px] font-bold text-red-800">PDF</span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium [overflow-wrap:anywhere] text-slate-900">{view.filename}</span>
            <span className="block text-xs text-slate-600">
              {view.freeze ? "Se genera al enviar, con el logo y los colores de la agencia" : "El mismo PDF que ya se envió"}
              {view.total ? ` · total ${formatAmount(view.total, view.currency)}` : ""}
            </span>
          </span>
          <a href={`/app/cotizaciones/${view.versionId}/pdf?ver=1`} target="_blank" rel="noopener" className="shrink-0 text-xs font-medium text-brand-text underline">
            {view.freeze ? "Ver PDF de prueba" : "Ver PDF"}
          </a>
        </div>
      )}

      {view.freeze && extras.lowMargin && (
        <p className="flex gap-2 rounded bg-amber-50 p-2.5 text-amber-900" role="status">
          <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
          <span>Hay servicios o un total por debajo del margen mínimo ({formatDecimal(extras.minMarginPct)} %). Es solo un aviso: puedes enviarla igual.</span>
        </p>
      )}
      <ul className="flex list-disc flex-col gap-1 pl-5 text-slate-700">
        {view.freeze ? (
          <>
            <li>La versión {view.version} queda congelada: para un cambio crearás la versión {view.version + 1}.</li>
            {extras.accepted !== null && (
              <li className="font-medium text-amber-900">El cliente ya aceptó la versión {extras.accepted}. Esa sigue aceptada; esta se enviará como una propuesta más.</li>
            )}
            {extras.replaces !== null && <li>La versión {extras.replaces}, que ya se había enviado, pasa a «Sustituida».</li>}
            {view.plan && <li>{opportunityLine(view.plan)}</li>}
          </>
        ) : (
          <li>No se crea una versión nueva ni cambia la etapa del viaje.</li>
        )}
        {!none && <li>El mensaje queda en la Bandeja, con los mensajes del cliente y su estado (enviado, entregado o «No se entregó»).</li>}
      </ul>

      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <CancelDialogButton className={secondaryButtonClass} />
        {ch?.available && (
          <PendingButton className={buttonClass}>
            <Icon name="send" className="size-4" /> {view.freeze ? "Enviar" : "Reenviar"} por {ch.via === "whatsapp" ? "WhatsApp" : "correo"}
          </PendingButton>
        )}
      </div>
    </>
  );
}

function channelLine(c: QuoteChannel, now: Date): string {
  if (!c.available) return c.reason ?? "No disponible.";
  const when = wroteWhen(c.lastInboundAt, now);
  if (c.via === "whatsapp") return `${c.to ?? ""}${c.simulated ? " · simulador" : ""}${when ? ` · escribió por aquí ${when}` : ""}`;
  return `${c.to ?? ""} · ${c.newThread ? "hilo nuevo" : `en su hilo${when ? `, escribió ${when}` : ""}`}`;
}
