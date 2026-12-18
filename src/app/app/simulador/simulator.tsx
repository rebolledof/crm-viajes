"use client";

// Celular del simulador de WhatsApp (SPEC-007 parte 1). Se ve claramente como simulador: banda
// "SIMULADOR", sin logos ni colores de la marca WhatsApp. Pide el hilo cada 3 segundos mientras la
// pestaña está visible y marca leídas las respuestas que muestra.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Notice } from "@/components/ui";
import { simulatorSendAction, type SimSendState } from "../whatsapp-actions";

type Client = { contactId: string; name: string; phone: string };
type Msg = {
  id: string;
  direction: "entrante" | "saliente";
  body: string;
  kind: string;
  createdAt: string;
  deliveryStatus: string | null;
  reaction: string | null;
  attachment: { id: string; kind: string; name: string | null } | null;
  quote?: { versionId: string; filename: string } | null;
};
type Thread = { contact: { id: string; name: string; phone: string | null }; conversationId: string | null; messages: Msg[] };

const NEW = "nuevo";
const hora = new Intl.DateTimeFormat("es-CO", { timeStyle: "short", timeZone: "America/Bogota" });
const MEDIA_BODY = /^(Foto|Video|Audio|Nota de voz|Sticker|Documento: .*)$/;

function formatMb(bytes: number) {
  return `${(bytes / (1024 * 1024)).toLocaleString("es-CO", { maximumFractionDigits: 1 })} MB`;
}

export function Simulator({
  agencyName,
  clients,
  initialContactId,
  accept,
  maxBytes,
}: {
  agencyName: string;
  clients: Client[];
  initialContactId: string | null;
  accept: string;
  maxBytes: number;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string>(initialContactId ?? NEW);
  const [thread, setThread] = useState<Thread | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [text, setText] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [state, action, pending] = useActionState<SimSendState, FormData>(simulatorSendAction, {});
  const client = clients.find((c) => c.contactId === selected) ?? null;

  const load = useCallback(
    async (id: string) => {
      try {
        // Solo se marcan leídas (POST) cuando la pestaña está a la vista; si no, solo se lee (GET).
        const visible = document.visibilityState === "visible";
        const res = await fetch(`/app/simulador/hilo?c=${encodeURIComponent(id)}`, { method: visible ? "POST" : "GET", cache: "no-store" });
        const data = await res.json();
        if (!res.ok) {
          setLoadError(data.error ?? "No se pudieron cargar los mensajes. Recarga la página.");
          return;
        }
        setLoadError(null);
        setThread(data as Thread);
      } catch {
        setLoadError("Sin conexión con el CRM. Revisa tu internet; se reintenta solo.");
      }
    },
    [],
  );

  useEffect(() => {
    if (selected === NEW) return;
    const first = setTimeout(() => void load(selected), 0);
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load(selected);
    }, 3000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [selected, load]);

  // Tras enviar: limpia, pasa al cliente (si era nuevo) y trae el hilo.
  const [handled, setHandled] = useState<number | undefined>(undefined);
  if (state.at !== handled) {
    setHandled(state.at);
    if (state.contactId) {
      setText("");
      setFileName(null);
      if (selected !== state.contactId) {
        setSelected(state.contactId);
        setName("");
        setPhone("");
      }
    }
  }
  useEffect(() => {
    if (!state.contactId) return;
    if (fileRef.current) fileRef.current.value = "";
    router.refresh();
    const id = state.contactId;
    const t = setTimeout(() => void load(id), 0);
    return () => clearTimeout(t);
  }, [state.contactId, state.sentAt, router, load]);

  const count = thread?.messages.length ?? 0;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [count, selected]);

  const shown = selected === NEW ? null : thread && thread.contact.id === selected ? thread : null;
  const err = (f: string) => state.error && state.field === f;

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex w-full max-w-sm flex-col gap-1">
        <label htmlFor="sim-cliente" className="text-sm font-medium text-slate-800">Escribir como</label>
        <select
          id="sim-cliente"
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value);
            setThread(null);
          }}
          className="rounded border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900"
        >
          {clients.map((c) => (
            <option key={c.contactId} value={c.contactId}>
              {c.name} · {c.phone}
            </option>
          ))}
          <option value={NEW}>Nuevo cliente de prueba…</option>
        </select>
      </div>

      {/* El celular */}
      <section aria-label="Celular del simulador" className="flex w-full max-w-sm flex-col overflow-hidden rounded-[2rem] border-[10px] border-slate-900 bg-slate-900 shadow-xl">
        <p className="bg-amber-400 px-3 py-1 text-center text-[11px] font-bold tracking-wider text-slate-950 uppercase">Simulador · Los mensajes no salen a WhatsApp</p>
        <header className="flex items-center gap-2.5 bg-slate-800 px-3 py-2 text-white">
          <span className="flex size-8 items-center justify-center rounded-full bg-slate-600 text-sm font-bold">{agencyName.slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{agencyName}</span>
            <span className="block truncate text-xs text-slate-300">{client ? `Tú eres ${client.name}` : "Cliente nuevo"}</span>
          </span>
        </header>
        <div className="flex h-[min(26rem,calc(100dvh-20rem))] min-h-48 flex-col gap-2 overflow-y-auto bg-stone-100 px-3 py-3" aria-live="polite">
          {selected === NEW ? (
            <p className="m-auto max-w-[16rem] text-center text-sm text-slate-600">Escribe tu nombre y un teléfono inventado, y manda el primer mensaje como si fueras un cliente nuevo.</p>
          ) : !shown ? (
            <p className="m-auto text-sm text-slate-600">{loadError ?? "Cargando…"}</p>
          ) : shown.messages.length === 0 ? (
            <p className="m-auto text-sm text-slate-600">Aún no hay mensajes.</p>
          ) : (
            shown.messages.map((m) => {
              const mine = m.direction === "entrante"; // Lo que escribió el cliente (tú).
              return (
                <div key={m.id} className={`relative max-w-[85%] rounded-lg px-2.5 py-1.5 text-sm shadow-sm ${mine ? "self-end bg-sky-100" : "self-start bg-white"} ${m.reaction ? "mb-3" : ""}`}>
                  {m.quote && (
                    <a href={`/app/cotizaciones/${m.quote.versionId}/pdf?ver=1`} target="_blank" rel="noopener noreferrer" className="mb-1 flex items-center gap-2 rounded bg-white/70 p-1.5 text-xs font-medium text-slate-800">
                      <span className="rounded bg-red-100 px-1 py-0.5 text-[10px] font-bold text-red-800">PDF</span> {m.quote.filename}
                    </a>
                  )}
                  {m.attachment && (
                    <a href={`/app/adjuntos/${m.attachment.id}`} target="_blank" rel="noopener noreferrer" className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-700 underline">
                      <Icon name="paperclip" className="size-3.5" /> {m.attachment.name ?? m.attachment.kind}
                    </a>
                  )}
                  {m.kind === "plantilla" && <p className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase">Plantilla</p>}
                  {!(m.attachment && MEDIA_BODY.test(m.body)) && <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-slate-900">{m.body}</p>}
                  <p className="text-right text-[11px] text-slate-500">{hora.format(new Date(m.createdAt))}</p>
                  {m.reaction && <span className="absolute -bottom-3 left-2 rounded-full bg-white px-1 text-sm shadow">{m.reaction}</span>}
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>
        <form action={action} className="flex flex-col gap-2 bg-slate-800 p-2.5">
          {selected === NEW || !client ? (
            <div className="flex gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <label htmlFor="sim-nombre" className="text-xs text-slate-200">Tu nombre <span aria-hidden>*</span></label>
                <input id="sim-nombre" name="simName" required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={err("simName") ? true : undefined} className={`rounded px-2 py-1.5 text-sm text-slate-900 ${err("simName") ? "bg-red-50 outline-2 outline-red-500" : "bg-white"}`} />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <label htmlFor="sim-telefono" className="text-xs text-slate-200">Teléfono inventado <span aria-hidden>*</span></label>
                <input id="sim-telefono" name="simPhone" type="tel" required maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="300 555 0123" aria-invalid={err("simPhone") ? true : undefined} className={`rounded px-2 py-1.5 text-sm text-slate-900 ${err("simPhone") ? "bg-red-50 outline-2 outline-red-500" : "bg-white"}`} />
              </div>
            </div>
          ) : (
            <>
              <input type="hidden" name="simName" value={client.name} />
              <input type="hidden" name="simPhone" value={client.phone} />
            </>
          )}
          <div className="flex items-end gap-2">
            <label htmlFor="sim-archivo" title="Adjuntar foto, audio o documento" className={`flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full focus-within:outline-2 focus-within:outline-white ${err("simFile") || fileError ? "bg-red-200 text-red-900" : "bg-slate-600 text-white hover:bg-slate-500"}`}>
              <Icon name="paperclip" className="size-4" />
              <span className="sr-only">Adjuntar foto, audio o documento</span>
              <input
                ref={fileRef}
                id="sim-archivo"
                name="simFile"
                type="file"
                accept={accept}
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f && f.size > maxBytes) {
                    setFileError(`El archivo pesa ${formatMb(f.size)}; el máximo en el simulador es ${formatMb(maxBytes)}.`);
                    e.target.value = "";
                    setFileName(null);
                  } else {
                    setFileError(null);
                    setFileName(f?.name ?? null);
                  }
                }}
              />
            </label>
            <label htmlFor="sim-texto" className="sr-only">Mensaje</label>
            <textarea
              id="sim-texto"
              name="simText"
              rows={1}
              maxLength={4000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={fileName ? "Agrega un texto (opcional)" : "Escribe un mensaje"}
              aria-invalid={err("simText") ? true : undefined}
              className={`min-h-9 flex-1 resize-none rounded-2xl px-3 py-1.5 text-sm text-slate-900 ${err("simText") ? "bg-red-50 outline-2 outline-red-500" : "bg-white"}`}
            />
            <button disabled={pending} aria-label="Enviar" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-50">
              <Icon name="send" className="size-4" />
            </button>
          </div>
          {fileName && (
            <p className="flex items-center gap-1.5 text-xs text-slate-200">
              <Icon name="paperclip" className="size-3.5" /> {fileName}
              <button
                type="button"
                className="ml-auto underline"
                onClick={() => {
                  if (fileRef.current) fileRef.current.value = "";
                  setFileName(null);
                }}
              >
                Quitar
              </button>
            </p>
          )}
        </form>
      </section>

      <div className="flex w-full max-w-sm flex-col gap-2" role="status">
        {fileError && <Notice tone="error">{fileError}</Notice>}
        {state.error && <Notice tone="error">{state.error}{state.field === "simFile" ? " Vuelve a elegir el archivo." : ""}</Notice>}
        {shown?.conversationId && (
          <p className="text-center text-sm">
            <Link href={`/app/bandeja?c=${shown.conversationId}`} className="font-medium text-brand-text underline">
              Ver estos mensajes en la bandeja
            </Link>
          </p>
        )}
        <p className="text-center text-xs text-slate-600">Archivos de hasta {formatMb(maxBytes)}: fotos, audios, videos MP4, PDF, Word o Excel. Enter envía; Shift + Enter hace un salto de línea.</p>
      </div>
    </div>
  );
}
