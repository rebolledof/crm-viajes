"use client";

// Caja de respuesta de la bandeja (SPEC-003, alcance 9 y 11): escribir "/" muestra las respuestas
// guardadas; al elegir una se reemplazan {nombre}, {asesor} y {agencia} y se puede editar antes de
// enviar. Enviar registra la respuesta y abre WhatsApp o el correo con el texto; por chat, el
// mensaje aparece en la ventana del cliente (parte 2).
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Notice } from "@/components/ui";
import { fillSavedReply, matchReplies, typedShortcut } from "@/domain/inbox";
import { TEMPLATE_CATEGORY_LABELS, renderTemplate } from "@/domain/wa-cloud";
import { replyAction, type ReplyState } from "../inbox-actions";

export type ComposerReply = { id: string; title: string; shortcut: string; body: string; personal: boolean };

type Channel = { via: "whatsapp" | "correo" | "chat"; label: string; blocked: string | null };
const VIA_NAME = { whatsapp: "WhatsApp", correo: "Correo", chat: "Chat" } as const;

export type ComposerTemplate = { id: string; name: string; body: string; paramCount: number; category: "servicio" | "promocion" };
/** SPEC-007: conversación de WhatsApp. Pasadas 24 horas solo se puede enviar una plantilla aprobada. */
type WhatsAppProps = { windowOpen: boolean; templates: ComposerTemplate[]; simulated: boolean; adminHref: string | null };

export function Composer({
  conversationId,
  filter,
  replies,
  values,
  channels,
  hint,
  opportunityHref,
  whatsapp,
  gmailDirect = false,
}: {
  conversationId: string;
  filter: string;
  replies: ComposerReply[];
  values: { nombre: string; asesor: string; agencia: string };
  channels: Channel[];
  hint: string;
  /** Viaje de la conversación, para el aviso de programar el siguiente paso (SPEC-006 parte A). */
  opportunityHref?: string;
  whatsapp?: WhatsAppProps;
  /** SPEC-007 parte 2: el correo sale desde el CRM por Gmail (no se abre el programa de correo). */
  gmailDirect?: boolean;
}) {
  const [state, action, pending] = useActionState<ReplyState, FormData>(replyAction, {});
  const [text, setText] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);
  // Plantilla: obligatoria con la ventana cerrada; con la ventana abierta, opcional.
  const [useTpl, setUseTpl] = useState(!!whatsapp && !whatsapp.windowOpen);
  const [tplId, setTplId] = useState(whatsapp?.templates[0]?.id ?? "");
  const [params, setParams] = useState<string[]>([]);

  // Tras cada envío: si salió bien, la caja queda vacía; si falló, conserva lo escrito.
  const [handled, setHandled] = useState<number | undefined>(undefined);
  if (state.at !== handled) {
    setHandled(state.at);
    if (state.sent) {
      setText("");
      setParams([]);
    }
    else if (state.error && state.body !== undefined) setText(state.body);
  }
  // Abre WhatsApp en otra pestaña o el programa de correo con el texto.
  useEffect(() => {
    if (!state.link) return;
    if (state.via === "whatsapp") window.open(state.link, "_blank", "noopener,noreferrer");
    else window.location.href = state.link;
  }, [state.link, state.via, state.at]);

  const query = typedShortcut(text);
  const options = useMemo(() => (query !== null ? matchReplies(replies, query) : showAll ? replies : []), [query, replies, showAll]);
  const open = options.length > 0;

  function insert(r: ComposerReply) {
    setText(fillSavedReply(r.body, values));
    setShowAll(false);
    setActive(0);
    requestAnimationFrame(() => box.current?.focus());
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (!open) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % options.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i - 1 + options.length) % options.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      insert(options[Math.min(active, options.length - 1)]);
    } else if (e.key === "Escape") {
      setShowAll(false);
      setText((t) => (typedShortcut(t) !== null ? "" : t));
    }
  }

  const usable = channels.filter((c) => !c.blocked);
  const tpl = whatsapp?.templates.find((t) => t.id === tplId) ?? null;
  // El servidor dice qué campo de la plantilla falló (param.N) o "params" si faltan varios.
  const tplError = state.error && (state.field === "params" || state.field === "templateId" || state.field?.startsWith("param.")) ? state.field ?? null : null;
  const listId = `respuestas-${conversationId}`;

  return (
    <form action={action} className="relative flex flex-col gap-2 border-t border-slate-100 p-3">
      <input type="hidden" name="conversationId" value={conversationId} />
      <input type="hidden" name="f" value={filter} />
      {open && (
        <div id={listId} role="listbox" aria-label="Respuestas guardadas" className="absolute right-3 bottom-full left-3 z-10 mb-1 max-h-72 overflow-y-auto rounded border border-line bg-surface shadow-lg">
          <p className="px-3 py-1.5 text-xs text-slate-600">Respuestas guardadas · flechas para elegir, Enter para insertar</p>
          {options.map((r, i) => (
            <button
              key={r.id}
              type="button"
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(r)}
              className={`flex w-full flex-col gap-0.5 border-t border-slate-100 px-3 py-2 text-left text-sm ${i === active ? "bg-brand-softer" : "hover:bg-slate-50"}`}
            >
              <span className="flex items-center gap-2">
                <span className="font-semibold text-slate-900">{r.title}</span>
                <code className="rounded bg-slate-100 px-1.5 text-xs text-slate-700">/{r.shortcut}</code>
                {r.personal && <span className="text-xs text-slate-600">personal</span>}
              </span>
              <span className="line-clamp-2 text-xs text-slate-600">{r.body}</span>
            </button>
          ))}
        </div>
      )}
      {whatsapp && <input type="hidden" name="direct" value="1" />}
      {useTpl && whatsapp ? (
        <TemplatePicker
          conversationId={conversationId}
          templates={whatsapp.templates}
          tplId={tplId}
          setTplId={(id) => {
            setTplId(id);
            setParams([]);
          }}
          params={params}
          setParams={setParams}
          invalidField={tplError}
          adminHref={whatsapp.adminHref}
        />
      ) : (
      <>
      <label htmlFor={`caja-${conversationId}`} className="sr-only">Tu respuesta</label>
      <textarea
        ref={box}
        id={`caja-${conversationId}`}
        name="body"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        rows={4}
        maxLength={4000}
        required
        aria-invalid={state.error && state.field === "body" ? true : undefined}
        aria-controls={open ? listId : undefined}
        placeholder="Escribe tu respuesta o / para usar una respuesta guardada"
        className={`rounded border px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:outline-2 focus:outline-brand ${state.error && state.field === "body" ? "border-red-500 bg-red-50" : "border-slate-300 bg-surface"}`}
      />
      </>
      )}
      {state.error && <Notice tone="error">{state.error}</Notice>}
      {state.sent && state.direct && state.failedReason && (
        <Notice tone="error">Quedó registrada, pero no se entregó: {state.failedReason}</Notice>
      )}
      {state.sent && state.direct && !state.failedReason && (
        <Notice tone="ok">
          {state.via === "correo"
            ? "Enviado por correo desde el Gmail de la agencia, con tu firma."
            : `${whatsapp?.simulated ? "Enviado al celular del simulador." : "Enviado por WhatsApp."} Debajo del mensaje ves si se entregó y si lo leyó.`}
        </Notice>
      )}
      {state.sent && state.via === "chat" && (
        <Notice tone="ok">Enviado. El cliente lo ve en la ventana del chat; el mensaje queda en Pendiente.</Notice>
      )}
      {state.link && (
        <Notice tone="ok">
          Respuesta registrada.{" "}
          <a href={state.link} target={state.via === "whatsapp" ? "_blank" : undefined} rel="noopener noreferrer" className="font-medium underline">
            Si no se abrió {state.via === "whatsapp" ? "WhatsApp" : "el correo"}, toca aquí
          </a>
          .
        </Notice>
      )}
      {state.sent && state.doneTasks && state.doneTasks.length > 0 && (
        <Notice tone="ok">
          {state.doneTasks.length === 1 ? `La tarea «${state.doneTasks[0]}» se marcó hecha sola.` : `Se marcaron hechas solas: ${state.doneTasks.map((t) => `«${t}»`).join(", ")}.`}
          {state.needsNextStep && opportunityHref && (
            <>
              {" "}Este viaje quedó sin tareas:{" "}
              <a href={opportunityHref} className="font-medium underline">programa el siguiente paso</a>.
            </>
          )}
        </Notice>
      )}
      <p className="text-xs text-slate-600">{hint}</p>
      <div className="flex flex-wrap items-center gap-2">
        {!useTpl && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            aria-expanded={showAll}
            className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-surface px-3 py-1.5 text-sm font-medium text-brand-text hover:bg-slate-50"
          >
            <Icon name="zap" className="size-4" /> Respuestas guardadas
          </button>
        )}
        {whatsapp?.windowOpen && whatsapp.templates.length > 0 && (
          <button type="button" onClick={() => setUseTpl((v) => !v)} className="text-sm font-medium text-brand-text underline">
            {useTpl ? "Escribir texto libre" : "Usar una plantilla"}
          </button>
        )}
        <span className="flex-1" />
        {(useTpl && !tpl ? [] : usable).map((c, i) => (
          <button
            key={c.via}
            name="via"
            value={c.via}
            disabled={pending}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${
              i === 0
                ? c.via === "whatsapp"
                  ? "bg-whatsapp text-white hover:bg-whatsapp-strong"
                  : "bg-brand text-brand-contrast hover:bg-brand-strong"
                : "border border-slate-300 bg-surface text-slate-800 hover:bg-slate-50"
            }`}
          >
            <Icon name={c.via === "whatsapp" ? "message" : c.via === "chat" ? "send" : "mail"} className="size-4" />
            {pending ? (c.via === "chat" || whatsapp || (c.via === "correo" && gmailDirect) ? "Enviando…" : "Registrando…") : useTpl ? "Enviar plantilla por WhatsApp" : c.label}
          </button>
        ))}
      </div>
      {/* Lo que no se puede usar se explica en vez de mostrar un botón apagado. */}
      {channels.some((c) => c.blocked) && (
        <p className={`text-xs ${usable.length === 0 ? "text-amber-800" : "text-slate-600"}`}>
          {channels
            .filter((c) => c.blocked)
            .map((c) => `${VIA_NAME[c.via]}: ${c.blocked}`)
            .join(" ")}
          {usable.length === 0 && " Agrega un teléfono o correo en la ficha del cliente para poder responder."}
        </p>
      )}
    </form>
  );
}

/** Elegir una plantilla aprobada y llenar sus campos, con la vista previa de lo que recibirá el cliente. */
function TemplatePicker({
  conversationId,
  templates,
  tplId,
  setTplId,
  params,
  setParams,
  invalidField,
  adminHref,
}: {
  conversationId: string;
  templates: ComposerTemplate[];
  tplId: string;
  setTplId: (id: string) => void;
  params: string[];
  setParams: (p: string[]) => void;
  invalidField: string | null;
  adminHref: string | null;
}) {
  const tpl = templates.find((t) => t.id === tplId) ?? null;
  if (templates.length === 0) {
    return (
      <p role="status" className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
        No hay plantillas aprobadas para responder.{" "}
        {adminHref ? (
          <a href={adminHref} className="font-medium underline">Crea una en Plantillas de WhatsApp</a>
        ) : (
          "Pídele al administrador que cree una en Configuración › Plantillas de WhatsApp."
        )}
      </p>
    );
  }
  const preview = tpl ? renderTemplate(tpl.body, Array.from({ length: tpl.paramCount }, (_, i) => params[i]?.trim() || `[campo ${i + 1}]`)) : "";
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={`plantilla-${conversationId}`} className="text-sm font-medium text-slate-800">
        Plantilla <span className="text-red-700" aria-hidden>*</span>
      </label>
      <select
        id={`plantilla-${conversationId}`}
        name="templateId"
        value={tplId}
        required
        onChange={(e) => setTplId(e.target.value)}
        aria-invalid={invalidField === "templateId" ? true : undefined}
        className={`rounded border px-3 py-2 text-sm text-slate-900 ${invalidField === "templateId" ? "border-red-500 bg-red-50" : "border-slate-300 bg-surface"}`}
      >
        {templates.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name} · {TEMPLATE_CATEGORY_LABELS[t.category]}
          </option>
        ))}
      </select>
      {tpl &&
        Array.from({ length: tpl.paramCount }, (_, i) => {
          const bad = invalidField === `param.${i + 1}` || (invalidField === "params" && !params[i]?.trim());
          return (
            <div key={`${tpl.id}-${i}`} className="flex flex-col gap-1">
              <label htmlFor={`param-${conversationId}-${i + 1}`} className="text-xs font-medium text-slate-700">
                Campo {`{{${i + 1}}}`} <span className="text-red-700" aria-hidden>*</span>
              </label>
              <input
                id={`param-${conversationId}-${i + 1}`}
                name={`param.${i + 1}`}
                value={params[i] ?? ""}
                required
                maxLength={200}
                onChange={(e) => {
                  const next = [...params];
                  next[i] = e.target.value;
                  setParams(next);
                }}
                aria-invalid={bad ? true : undefined}
                className={`rounded border px-3 py-1.5 text-sm text-slate-900 ${bad ? "border-red-500 bg-red-50" : "border-slate-300 bg-surface"}`}
              />
            </div>
          );
        })}
      {tpl && (
        <div className="rounded border border-slate-200 bg-canvas p-2.5">
          <p className="text-[11px] font-semibold tracking-wide text-slate-600 uppercase">Así lo recibe el cliente</p>
          <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere] text-sm text-slate-900">{preview}</p>
        </div>
      )}
    </div>
  );
}
