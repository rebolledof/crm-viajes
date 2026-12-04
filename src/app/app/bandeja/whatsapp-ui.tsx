// SPEC-007 · Piezas de WhatsApp y correo en la conversación de la bandeja: archivos, reacción,
// estado del envío (con el motivo cuando no se entregó) y el aviso de la ventana de 24 horas.
import { Icon } from "@/components/icons";
import { DELIVERY_LABELS, deliveryErrorMessage, retryIsTemplate, type DeliveryStatus, type WaWindow } from "@/domain/wa-cloud";
import type { AttachmentInfo } from "@/server/whatsapp";
import { fechaHora } from "../crm-ui";
import { retryWhatsAppAction } from "../whatsapp-actions";

const hora = new Intl.DateTimeFormat("es-CO", { timeStyle: "short", timeZone: "America/Bogota" });
const KIND_LABEL: Record<string, string> = { imagen: "Foto", audio: "Audio", video: "Video", documento: "Documento", sticker: "Sticker" };

export function sizeLabel(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString("es-CO", { maximumFractionDigits: 1 })} MB`;
}

/** Foto, audio, video o documento que llegó por WhatsApp. Se abre desde el CRM, con sesión. */
export function AttachmentView({ a, fromEmail = false }: { a: AttachmentInfo; fromEmail?: boolean }) {
  const url = `/app/adjuntos/${a.id}`;
  const label = a.fileName ?? KIND_LABEL[a.kind] ?? "Archivo";
  if (!a.available && fromEmail) {
    // Un adjunto de correo muy grande (o de un tipo que no se guarda) se queda en Gmail (RF-711).
    return (
      <p className="flex items-center gap-1.5 rounded border border-dashed border-slate-300 px-2 py-1.5 text-xs text-slate-600">
        <Icon name="paperclip" className="size-3.5 shrink-0" />
        <span className="[overflow-wrap:anywhere]">
          {a.sizeBytes ? `Archivo de ${sizeLabel(a.sizeBytes)}: ábrelo en Gmail` : "Archivo que no se guarda en el CRM: ábrelo en Gmail"}
          {a.fileName ? ` (${a.fileName})` : ""}.
        </span>
      </p>
    );
  }
  if (!a.available) {
    return (
      <p className="flex items-center gap-1.5 rounded border border-dashed border-slate-300 px-2 py-1.5 text-xs text-slate-600">
        <Icon name="paperclip" className="size-3.5" /> {KIND_LABEL[a.kind] ?? "Archivo"} sin contenido disponible. Pídele al cliente que lo reenvíe.
      </p>
    );
  }
  if (a.kind === "imagen" || a.kind === "sticker") {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="block">
        {/* eslint-disable-next-line @next/next/no-img-element -- archivo privado servido con sesión */}
        <img src={url} alt={a.fileName ? `Foto: ${a.fileName}` : "Foto que envió el cliente"} className="max-h-60 max-w-full rounded border border-slate-200 object-contain" loading="lazy" />
      </a>
    );
  }
  if (a.kind === "audio") return <audio controls preload="none" src={url} className="w-full max-w-xs" aria-label={`Audio: ${label}`} />;
  if (a.kind === "video") return <video controls preload="none" src={url} className="max-h-60 max-w-full rounded" aria-label={`Video: ${label}`} />;
  return (
    <a href={url} className="flex items-center gap-2 rounded border border-slate-200 bg-surface px-2.5 py-2 text-sm text-brand-text hover:bg-slate-50">
      <Icon name="file" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      <span className="text-xs text-slate-600">{sizeLabel(a.sizeBytes)}</span>
    </a>
  );
}

/** "Enviado", "Entregado", "Leído" o "No se entregó" con su motivo y qué hacer. */
export function DeliveryLine({
  status,
  error,
  at,
  retry,
}: {
  status: DeliveryStatus | null;
  error: string | null;
  at: Date | null;
  /** Para "Reintentar" o "Elegir plantilla" (AC-722); null si la persona no puede responder. */
  retry: { messageId: string; conversationId: string; filter: string; windowOpen: boolean } | null;
}) {
  if (!status) return null;
  if (status === "fallido") {
    const needsTemplate = retryIsTemplate(error) || (retry && !retry.windowOpen);
    return (
      <div role="status" className="mt-1 flex flex-col gap-1.5 rounded bg-red-50 px-2 py-1.5 text-xs text-red-900">
        <p className="flex items-start gap-1.5">
          <Icon name="alert" className="mt-0.5 size-3.5 shrink-0" />
          <span>
            <b>No se entregó.</b> {deliveryErrorMessage(error)}
          </span>
        </p>
        {retry &&
          (needsTemplate ? (
            <a href={`#plantilla-${retry.conversationId}`} className="self-start rounded border border-red-300 bg-surface px-2.5 py-1 font-medium text-red-800 hover:bg-red-100">
              Elegir plantilla
            </a>
          ) : (
            <form action={retryWhatsAppAction} className="self-start">
              <input type="hidden" name="messageId" value={retry.messageId} />
              <input type="hidden" name="conversationId" value={retry.conversationId} />
              <input type="hidden" name="f" value={retry.filter} />
              <button className="rounded border border-red-300 bg-surface px-2.5 py-1 font-medium text-red-800 hover:bg-red-100">Reintentar</button>
            </form>
          ))}
      </div>
    );
  }
  const tone = status === "leido" ? "text-sky-700" : "text-slate-600";
  return (
    <p className={`mt-0.5 flex items-center justify-end gap-1 text-xs ${tone}`}>
      {status === "enviando" ? <Icon name="clock" className="size-3.5" /> : <Ticks double={status !== "enviado"} />}
      {DELIVERY_LABELS[status]}
      {at && status !== "enviando" ? ` · ${hora.format(at)}` : ""}
    </p>
  );
}

function Ticks({ double }: { double: boolean }) {
  return (
    <svg viewBox="0 0 24 16" aria-hidden className="h-3 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m2 9 4 4 8-10" />
      {double && <path d="m10 13 8-10" />}
    </svg>
  );
}

/** Aviso de la ventana de 24 horas de WhatsApp (RF-707). */
const dia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" });

/** "de hoy", "de mañana" o la fecha, en hora de Colombia. */
function whichDay(d: Date, now: Date): string {
  const t = dia.format(d);
  if (t === dia.format(now)) return "de hoy";
  if (t === dia.format(new Date(now.getTime() + 24 * 60 * 60 * 1000))) return "de mañana";
  return `del ${fechaHora.format(d).split(",")[0]}`;
}

export function WindowBanner({ w, now }: { w: WaWindow; now: Date }) {
  if (w.open && w.endsAt) {
    return (
      <p role="status" className={`flex items-start gap-2 border-t px-4 py-2 text-xs ${w.warn ? "border-amber-200 bg-amber-50 text-amber-950" : "border-slate-100 bg-emerald-50/60 text-emerald-950"}`}>
        <Icon name="clock" className="mt-0.5 size-3.5 shrink-0" />
        <span>
          Puedes responder libremente hasta las <b>{hora.format(w.endsAt)}</b>
          {w.warn ? " (queda poco). Después solo con una plantilla aprobada, hasta que el cliente vuelva a escribir." : ` ${whichDay(w.endsAt, now)}. Después, solo con una plantilla aprobada.`}
        </span>
      </p>
    );
  }
  return (
    <p role="status" className="flex items-start gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950">
      <Icon name="lock" className="mt-0.5 size-3.5 shrink-0" />
      <span>
        <b>Pasaron 24 horas desde el último mensaje del cliente.</b> WhatsApp solo deja enviar una plantilla aprobada. Cuando el cliente responda, vuelves a escribir libremente.
      </span>
    </p>
  );
}
