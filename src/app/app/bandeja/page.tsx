import Link from "next/link";
import { after } from "next/server";
import { Card, Chip, Notice, PageHeader, inputClass, linkButtonClass, secondaryButtonClass, type ChipTone } from "@/components/ui";
import { Icon, type IconName } from "@/components/icons";
import { getDb, withUser } from "@/db/client";
import {
  CHANNEL_LABELS,
  INBOX_FILTERS,
  STATUS_LABELS,
  STEP_LABELS,
  VIA_LABELS,
  conversationActions,
  conversationGuide,
  conversationStep,
  displayName,
  isInboxFilter,
  isUnanswered,
  waitLabel,
  type ConversationStep,
  type InboundKind,
  type InboxFilter,
} from "@/domain/inbox";
import { firstParams, isUuid } from "@/domain/params";
import { formatPhone } from "@/domain/phone";
import { can } from "@/domain/permissions";
import { AppError } from "@/server/errors";
import { getConversation, inboxCounts, listConversations, listSavedReplies, memberEmails } from "@/server/inbox";
import { requireActiveAgency } from "@/server/session";
import { activeMembers } from "@/server/tasks";
import { Flash, describeActivity, fechaHora, type SearchParams } from "../crm-ui";
import {
  assignConversationAction,
  createConversationOpportunityAction,
  confirmIdentityAction,
  linkConversationOpportunityAction,
  resolveConversationAction,
  takeConversationAction,
} from "../inbox-actions";
import { simulateWindowEndAction } from "../whatsapp-actions";
import { Composer } from "./composer";
import { AttachmentView, DeliveryLine, WindowBanner } from "./whatsapp-ui";
import { conversationWindow, listTemplates, whatsappAccount } from "@/server/whatsapp";
import { emailAccount, emailDeps, syncEmail } from "@/server/email";
import { AutoRefresh } from "./auto-refresh";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { buttonClass } from "@/components/ui";
import { formatAmount, formatQuoteNumber } from "@/domain/quotes";
import type { Currency } from "@/domain/money";
import { contactQuotesForSend, quoteCardsFor, quoteSendOptions, type PickerQuote, type QuoteSendView } from "@/server/quote-send";
import { getQuoteScreen } from "@/server/quotes";
import { SendQuoteDialog, type SendQuoteExtras } from "../cotizaciones/send-quote-dialog";

const CHANNEL_ICON: Record<InboundKind, IconName> = { formulario: "form", chat: "message", correo: "mail", whatsapp: "smartphone" };
const CHANNEL_TONE: Record<InboundKind, string> = {
  formulario: "bg-violet-50 text-violet-800",
  chat: "bg-sky-50 text-sky-800",
  correo: "bg-amber-50 text-amber-900",
  whatsapp: "bg-emerald-50 text-emerald-800",
};
const STEP_ICON: Record<ConversationStep, IconName> = { tomar: "hand", responder: "send", esperando: "clock", crear_oportunidad: "plus", resuelta: "done" };

const EMPTY: Record<InboxFilter, string> = {
  sin_responder: "No hay mensajes sin responder. ¡Vas al día! Los nuevos aparecen aquí cuando pasan el tiempo máximo sin respuesta.",
  mias: "No tienes mensajes abiertos. Toma uno de \"Sin asignar\" para empezar.",
  sin_asignar: "No hay mensajes esperando responsable.",
  todas: "Aún no llegan mensajes. Comparte el enlace del formulario web de la agencia (Configuración › Canales de entrada) para recibir consultas aquí.",
  resueltas: "Todavía no hay mensajes resueltos.",
};

/**
 * Bandeja (SPEC-003): lista de conversaciones a la izquierda, la conversación en el centro y
 * "Qué hacer ahora" a la derecha. En el celular se ve la lista o la conversación.
 */
export default async function BandejaPage({ searchParams }: { searchParams: SearchParams }) {
  const { user, active } = await requireActiveAgency();
  const sp = firstParams(await searchParams);
  const now = new Date();
  const db = getDb();
  const [counts0] = await withUser(db, user, (tx) => Promise.all([inboxCounts(tx, user.id, active.agencyId, now)]));
  // Por defecto: lo urgente si hay; si no, las mías (o todas para quien no tiene).
  const filter: InboxFilter = isInboxFilter(sp.f) ? sp.f : counts0.unansweredMine > 0 ? "sin_responder" : counts0.mine > 0 ? "mias" : "todas";
  const q = sp.q?.trim().slice(0, 100) ?? "";
  const selectedId = sp.c && isUuid(sp.c) ? sp.c : null;

  // SPEC-007 parte 2: al abrir la bandeja se revisa Gmail después de responder (si no se hizo hace 30 s).
  const gmailCfg = emailDeps.config();
  if (gmailCfg) after(() => syncEmail(getDb(), gmailCfg, { agencyId: active.agencyId, minAgeMs: 30_000, fetchImpl: emailDeps.fetch }).then(() => undefined, (e) => console.error(e)));
  const [rows, members, replies, detail, wa, templates, mail] = await withUser(db, user, async (tx) => {
    const d = selectedId
      ? await getConversation(tx, user.id, active.agencyId, selectedId).catch((e: unknown) => {
          if (e instanceof AppError && e.code === "not_found") return null;
          throw e;
        })
      : null;
    return Promise.all([
      listConversations(tx, user.id, active.agencyId, { filter, q, now }),
      activeMembers(tx, user.id, active.agencyId),
      listSavedReplies(tx, user.id, active.agencyId),
      Promise.resolve(d),
      whatsappAccount(tx, active.agencyId),
      d?.conversation.channel === "whatsapp" ? listTemplates(tx, user.id, active.agencyId) : Promise.resolve([]),
      emailAccount(tx, active.agencyId),
    ]);
  });
  // SPEC-011: cotizaciones que se pueden mandar desde esta conversación y la ventana de envío.
  const canSendQuotes = !!detail && can(active.role, "quotes.write") && can(active.role, "crm.write");
  const [quotePicker, quoteCards, sendQuote] = await withUser(db, user, async (tx) => {
    if (!detail) return [[], new Map(), null] as const;
    const cards = await quoteCardsFor(tx, active.agencyId, detail.messages.flatMap((m) => (m.quoteVersionId ? [m.quoteVersionId] : [])));
    if (!canSendQuotes) return [[], cards, null] as const;
    const picker = await contactQuotesForSend(tx, user.id, active.agencyId, detail.conversation.contactId, now);
    const chosen = sp.cotizacion && isUuid(sp.cotizacion) ? picker.find((p) => p.versionId === sp.cotizacion && p.missing.length === 0) : undefined;
    if (!chosen) return [picker, cards, null] as const;
    const view = await quoteSendOptions(tx, user.id, active.agencyId, chosen.versionId, { conversationId: detail.conversation.id, now });
    const screen = await getQuoteScreen(tx, user.id, active.agencyId, chosen.versionId, now);
    const extras: SendQuoteExtras = {
      lowMargin: screen.canSeeCosts && (screen.lowMarginTotal || screen.items.some((i) => i.lowMargin)),
      minMarginPct: screen.canSeeCosts ? screen.minMarginPct : "0",
      replaces: screen.versions.find((x) => x.status === "enviada" && x.id !== chosen.versionId)?.version ?? null,
      accepted: screen.versions.find((x) => x.status === "aceptada" && x.id !== chosen.versionId)?.version ?? null,
    };
    return [picker, cards, { view, extras }] as const;
  });
  const names = await withUser(db, user, (tx) =>
    memberEmails(tx, active.agencyId, [...rows.map((r) => r.assigneeId), detail?.conversation.assigneeId ?? null, ...(detail?.messages.map((m) => m.authorId) ?? []), ...(detail?.events.map((e) => e.actorId) ?? [])]),
  );
  const who = (id: string | null) => (id ? displayName(names.get(id) ?? "Persona retirada") : "Sin asignar");
  const isAdmin = can(active.role, "inbox.manage");
  const href = (over: { f?: string; c?: string | null }) => {
    const p = new URLSearchParams();
    p.set("f", over.f ?? filter);
    if (q) p.set("q", q);
    const c = over.c === undefined ? selectedId : over.c;
    if (c) p.set("c", c);
    return `/app/bandeja?${p.toString()}`;
  };
  const tabCount: Partial<Record<InboxFilter, number>> = { sin_responder: counts0.unansweredTeam, mias: counts0.mine, sin_asignar: counts0.unassigned };
  const others = counts0.byAssignee.filter((b) => b.assigneeId && b.assigneeId !== user.id);

  return (
    <div className="flex flex-col gap-3">
      <PageHeader
        icon="inbox"
        eyebrow={wa.mode === "apagado" ? "Formulario web, chat y correo en un solo lugar" : "Formulario web, chat, WhatsApp y correo en un solo lugar"}
        title="Bandeja"
        actions={
          <>
            {wa.mode === "simulador" && can(active.role, "crm.write") && (
              <Link href="/app/simulador" className={secondaryButtonClass}>
                <Icon name="smartphone" className="size-4" /> Abrir simulador de WhatsApp
              </Link>
            )}
            <Link href="/app/bandeja/respuestas" className={secondaryButtonClass}>
              <Icon name="zap" className="size-4" /> Respuestas guardadas
            </Link>
            {isAdmin && (
              <Link href="/app/configuracion/canales" className={linkButtonClass}>
                Canales de entrada
              </Link>
            )}
          </>
        }
      />
      <Flash sp={sp} />
      <AutoRefresh />
      {isAdmin && counts0.unansweredTeam > 0 && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-900">
          <Icon name="alert" className="size-5" />
          <span className="min-w-0 flex-1">
            <b>{counts0.unansweredTeam === 1 ? "1 mensaje del equipo sin responder" : `${counts0.unansweredTeam} mensajes del equipo sin responder`}</b> (pasaron el tiempo máximo en horario laboral)
            {counts0.byAssignee.length > 0 && ": "}
            {counts0.byAssignee.map((b) => `${b.n} ${b.assigneeId ? `de ${who(b.assigneeId)}` : "sin asignar"}`).join(", ")}.
          </span>
          {filter !== "sin_responder" && (
            <Link href={href({ f: "sin_responder", c: null })} className="rounded border border-red-300 bg-surface px-3 py-1.5 font-medium text-red-800 hover:bg-red-100">
              Ver sin responder
            </Link>
          )}
        </div>
      )}
      {!isAdmin && others.length === 0 && counts0.unansweredMine > 0 && filter !== "sin_responder" && (
        <Notice tone="error">
          Tienes {counts0.unansweredMine === 1 ? "1 mensaje" : `${counts0.unansweredMine} mensajes`} sin responder. <Link href={href({ f: "sin_responder", c: null })} className="font-medium underline">Respóndelos primero</Link>.
        </Notice>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-3 lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)_300px]">
        {/* Lista */}
        <Card title="Mensajes" icon="inbox" bodyClassName="" className={detail ? "hidden lg:block" : ""}>
          <nav aria-label="Filtros de la bandeja" className="flex flex-wrap gap-1 border-b border-slate-100 px-3 py-2">
            {INBOX_FILTERS.map((f) => (
              <Link
                key={f.key}
                href={href({ f: f.key, c: null })}
                aria-current={f.key === filter ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-sm ${f.key === filter ? "bg-brand-soft font-semibold text-brand-text" : "text-slate-700 hover:bg-slate-50"}`}
              >
                {f.label}
                {tabCount[f.key] ? (
                  <span className={`rounded-full px-1.5 text-[11px] leading-[18px] font-bold ${f.key === "sin_responder" ? "bg-red-600 text-white" : "bg-slate-200 text-slate-800"}`}>{tabCount[f.key]}</span>
                ) : null}
              </Link>
            ))}
          </nav>
          <form role="search" action="/app/bandeja" className="flex items-center gap-2 border-b border-slate-100 px-3 py-2">
            <input type="hidden" name="f" value={filter} />
            <label htmlFor="buscar-bandeja" className="sr-only">Buscar en la bandeja</label>
            <input id="buscar-bandeja" name="q" type="search" defaultValue={q} maxLength={100} placeholder="Nombre, teléfono o correo" className={`${inputClass} w-full py-1.5`} />
            <button className="rounded border border-slate-300 px-2.5 py-1.5 text-sm text-brand-text hover:bg-slate-50" aria-label="Buscar">
              <Icon name="search" className="size-4" />
            </button>
          </form>
          {rows.length === 0 ? (
            <div className="p-3">
              <Notice>{q ? `No hay mensajes que coincidan con “${q}” en este filtro.` : EMPTY[filter]}</Notice>
            </div>
          ) : (
            <ul>
              {rows.map((r) => {
                const late = isUnanswered(r, now);
                const step = conversationStep(r);
                const sel = r.id === selectedId;
                // SPEC-005: si hay que confirmar quién escribió, se ve el nombre que escribió la persona.
                const pending = r.identityStatus === "por_confirmar" && !!r.writtenName;
                return (
                  <li key={r.id}>
                    <Link
                      href={href({ c: r.id })}
                      aria-current={sel ? "true" : undefined}
                      className={`flex gap-2.5 border-b border-slate-100 px-3 py-2.5 hover:bg-slate-50 ${sel ? "bg-brand-softer shadow-[inset_3px_0_0_var(--brand)]" : ""}`}
                    >
                      <ChannelBadge kind={r.channel} />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate font-semibold text-slate-900">{pending ? r.writtenName : r.contactName}</span>
                          <span className={`text-xs whitespace-nowrap ${late ? "font-semibold text-red-700" : "text-slate-600"}`}>{waitLabel(r.lastInboundAt ?? r.updatedAt, now)}</span>
                        </span>
                        {r.simulated && <SimulatedBadge />}
                        {pending && (
                          <span className="inline-flex items-center gap-1 self-start rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">
                            <Icon name="alert" className="size-3.5" /> ¿Es {r.contactName}? Confírmalo
                          </span>
                        )}
                        <span className="truncate text-xs text-slate-600">{r.preview ?? r.subject ?? ""}</span>
                        <span className="flex flex-wrap items-center gap-1.5">
                          <StatusChip status={r.status} late={late} />
                          <span className="text-xs text-slate-600">{who(r.assigneeId)}</span>
                          <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-brand-text">
                            <Icon name={STEP_ICON[step]} className="size-3.5" />
                            {STEP_LABELS[step]}
                          </span>
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {/* Conversación */}
        {detail ? (
          <Conversation detail={detail} role={active.role} me={user.id} filter={filter} who={who} members={members} replies={replies.map((r) => ({ id: r.id, title: r.title, shortcut: r.shortcut, body: r.body, personal: !!r.ownerId }))} agencyName={active.agencyName} myName={displayName(user.email)} now={now} backHref={href({ c: null })} justSeparated={sp.ok === "separado"} templates={templates.filter((t) => t.status === "aprobada").map((t) => ({ id: t.id, name: t.name, body: t.body, paramCount: t.paramCount, category: t.category }))} gmail={mail && mail.status !== "desconectada" ? { email: mail.email, ok: mail.status === "funcionando" } : null} quotePicker={[...quotePicker]} quoteCards={quoteCards} sendQuote={sendQuote} pickHref={(versionId) => `${href({})}&cotizacion=${versionId}`} />
        ) : (
          <Card className="hidden lg:block xl:col-span-2" bodyClassName="flex flex-col items-center gap-2 px-6 py-16 text-center text-sm text-slate-600">
            <Icon name="inbox" className="size-10 text-slate-400" />
            <p className="font-semibold text-slate-800">Elige un mensaje de la lista</p>
            <p>Empieza por las que están en rojo: llevan más tiempo esperando.</p>
          </Card>
        )}
      </div>
    </div>
  );
}

function ChannelBadge({ kind }: { kind: InboundKind }) {
  return (
    <span title={CHANNEL_LABELS[kind]} className={`flex size-8 shrink-0 items-center justify-center rounded-full ${CHANNEL_TONE[kind]}`}>
      <Icon name={CHANNEL_ICON[kind]} className="size-4" />
      <span className="sr-only">{CHANNEL_LABELS[kind]}</span>
    </span>
  );
}

function SimulatedBadge() {
  return (
    <span title="Llegó desde el simulador: no salió a WhatsApp real" className="inline-flex items-center gap-1 self-start rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-bold tracking-wide text-white uppercase">
      <Icon name="smartphone" className="size-3" /> Simulado
    </span>
  );
}

function StatusChip({ status, late }: { status: "abierta" | "pendiente" | "resuelta"; late: boolean }) {
  if (late) return <Chip tone="red" icon="alert">Sin responder</Chip>;
  const tone: Record<typeof status, ChipTone> = { abierta: "amber", pendiente: "gray", resuelta: "green" };
  return <Chip tone={tone[status]}>{STATUS_LABELS[status]}</Chip>;
}

type Detail = NonNullable<Awaited<ReturnType<typeof getConversation>>>;

/** SPEC-011: la cotización que llevó este mensaje, con su PDF. */
function QuoteCard({ versionId, card }: { versionId: string; card?: { number: number; version: number; total: string | null; currency: Currency } }) {
  return (
    <div className="mt-1.5 flex items-center gap-2.5 rounded border border-brand/30 bg-surface p-2">
      <a href={`/app/cotizaciones/${versionId}/pdf?ver=1`} target="_blank" rel="noopener" className="rounded bg-red-100 px-1.5 py-1 text-[10px] font-bold text-red-800" aria-label="Abrir el PDF">PDF</a>
      <span className="min-w-0 flex-1">
        <span className="block font-medium text-slate-900">{card ? `Cotización N.º ${formatQuoteNumber(card.number)} · v${card.version}` : "Cotización"}</span>
        {card?.total && <span className="block text-xs text-slate-600">{formatAmount(card.total, card.currency)}</span>}
      </span>
      <Link href={`/app/cotizaciones/${versionId}`} className="shrink-0 text-xs font-medium text-brand-text underline">Abrir cotización</Link>
    </div>
  );
}

/** SPEC-011 (alcance 10): "Enviar cotización" con las cotizaciones de los viajes del cliente. */
function QuotePicker({ quotes, name, pickHref }: { quotes: PickerQuote[]; name: string; pickHref: (versionId: string) => string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-4 pt-3 text-sm">
      <ConfirmDialog
        wide
        title={`Enviar una cotización a ${name}`}
        triggerClassName="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-surface px-3 py-1.5 font-medium text-brand-text hover:bg-slate-50"
        trigger={<><Icon name="file" className="size-4" /> Enviar cotización</>}
      >
        <p className="text-sm text-slate-600">Elige cuál. Antes de enviar ves el canal, el mensaje y el PDF.</p>
        <ul className="divide-y divide-slate-100 rounded border border-slate-200 text-sm">
          {quotes.map((q) => (
            <li key={q.versionId} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-slate-900">
                  N.º {formatQuoteNumber(q.number)} · {q.place} <span className="font-normal text-slate-600">· v{q.version} {q.status === "borrador" ? "borrador" : q.status === "aceptada" ? "aceptada" : "enviada"}</span>
                </span>
                <span className="block text-xs text-slate-600">
                  {q.total ? formatAmount(q.total, q.currency) : "Sin servicios"}
                  {q.status === "borrador" ? (q.missing.length ? ` · Falta: ${q.missing.join(", ")}` : " · Lista para enviar") : q.sentAt ? ` · enviada ${fechaHora.format(q.sentAt)}` : ""}
                </span>
              </span>
              {q.status === "borrador" && q.missing.length ? (
                <Link href={`/app/cotizaciones/${q.versionId}`} className="text-sm font-medium text-brand-text underline">Terminarla</Link>
              ) : (
                <Link href={pickHref(q.versionId)} className={q.status === "borrador" ? buttonClass : secondaryButtonClass}>
                  {q.status === "borrador" ? "Enviar" : "Reenviar"}
                </Link>
              )}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
      <span className="text-xs text-slate-600">Manda el PDF con un mensaje y queda aquí, con los demás mensajes.</span>
    </div>
  );
}

function Conversation({
  detail,
  role,
  me,
  filter,
  who,
  members,
  replies,
  agencyName,
  myName,
  now,
  backHref,
  justSeparated,
  templates,
  gmail,
  quotePicker,
  quoteCards,
  sendQuote,
  pickHref,
}: {
  detail: Detail;
  role: "admin" | "asesor" | "lectura";
  me: string;
  filter: InboxFilter;
  who: (id: string | null) => string;
  members: { userId: string; email: string; role: string }[];
  replies: { id: string; title: string; shortcut: string; body: string; personal: boolean }[];
  agencyName: string;
  myName: string;
  now: Date;
  backHref: string;
  justSeparated: boolean;
  templates: { id: string; name: string; body: string; paramCount: number; category: "servicio" | "promocion" }[];
  /** SPEC-007 parte 2: la cuenta de Gmail conectada (las respuestas por correo salen desde el CRM). */
  gmail: { email: string; ok: boolean } | null;
  /** SPEC-011: cotizaciones del cliente para "Enviar cotización" y la ventana abierta, si se eligió una. */
  quotePicker: PickerQuote[];
  quoteCards: Map<string, { number: number; version: number; total: string | null; currency: Currency; status: string }>;
  sendQuote: { view: QuoteSendView; extras: SendQuoteExtras } | null;
  pickHref: (versionId: string) => string;
}) {
  const c = detail.conversation;
  const acts = conversationActions(role, me, c);
  const late = isUnanswered(c, now);
  const guide = conversationGuide({ ...c, openTasks: detail.openTasks }, me);
  // Mensajes y eventos (tomó, resolvió…) en un solo hilo por hora.
  const thread = [
    ...detail.messages.map((m) => ({ type: "m" as const, at: m.createdAt, m })),
    ...detail.events.filter((e) => e.kind !== "bandeja.respuesta" && e.kind !== "bandeja.recibido").map((e) => ({ type: "e" as const, at: e.createdAt, e })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const isChat = c.channel === "chat";
  const isWa = c.channel === "whatsapp";
  const waWindow = conversationWindow(c, now);
  const files = new Map<string, typeof detail.attachments>();
  for (const a of detail.attachments) if (a.messageId) files.set(a.messageId, [...(files.get(a.messageId) ?? []), a]);
  const isMail = c.channel === "correo";
  const emailChannel = {
    via: "correo" as const,
    label: "Enviar por correo",
    // Un correo que llegó por Gmail se responde a quien escribió (RF-703).
    blocked: isMail && c.writtenEmail ? (!detail.emailAllowed ? "El cliente retiró el permiso de correo." : null) : !detail.email ? "El cliente no dejó correo." : detail.emailUnverified ? "El correo llegó por el formulario o el chat y está sin verificar; confírmalo en la ficha del cliente." : !detail.emailAllowed ? "El cliente retiró el permiso de correo." : null,
  };
  const channels = isWa
    ? // SPEC-007: WhatsApp se responde por WhatsApp, directo desde el CRM, a quien escribió.
      [{ via: "whatsapp" as const, label: "Enviar por WhatsApp", blocked: !detail.whatsappAllowed ? "El cliente retiró el permiso de WhatsApp." : null }]
    : isMail
      ? [emailChannel, { via: "whatsapp" as const, label: "Enviar por WhatsApp", blocked: !detail.phone ? "El cliente no dejó teléfono." : detail.phoneUnverified ? "El teléfono está sin verificar; confírmalo en la ficha del cliente." : !detail.whatsappAllowed ? "El cliente retiró el permiso de WhatsApp." : null }]
    : [
    // El chat se responde en el chat; WhatsApp y correo quedan como alternativa si dejó esos datos.
    ...(isChat ? [{ via: "chat" as const, label: "Enviar por chat", blocked: null }] : []),
    { via: "whatsapp" as const, label: "Enviar por WhatsApp", blocked: !detail.phone ? "El cliente no dejó teléfono." : detail.phoneUnverified ? "El teléfono llegó por el formulario o el chat y está sin verificar; confírmalo en la ficha del cliente." : !detail.whatsappAllowed ? "El cliente retiró el permiso de WhatsApp." : null },
    emailChannel,
  ];
  const hidden = (
    <>
      <input type="hidden" name="conversationId" value={c.id} />
      <input type="hidden" name="f" value={filter} />
    </>
  );

  return (
    <>
      <section aria-label={`Mensaje de ${detail.contactName}`} className="flex min-w-0 flex-col rounded border border-line bg-surface shadow-[0_2px_2px_rgba(0,0,0,0.05)]">
        <header className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5">
          <Link href={backHref} className="inline-flex items-center gap-1 text-sm text-brand-text lg:hidden">
            <Icon name="left" className="size-4" /> Lista
          </Link>
          <ChannelBadge kind={c.channel} />
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 font-semibold text-slate-900">
              <span className="truncate">{detail.contactName}</span>
              {c.simulated && <SimulatedBadge />}
            </h2>
            <p className="truncate text-xs text-slate-600">
              {CHANNEL_LABELS[c.channel]}
              {isWa && c.writtenPhone ? ` · escribió desde ${formatPhone(c.writtenPhone)}` : ""}
              {isMail && c.subject ? ` · «${c.subject}»` : ""}
              {isWa ? "" : detail.phone ? ` · ${formatPhone(detail.phone)}${detail.phoneUnverified ? " (sin verificar)" : ""}` : ""}
              {!isWa && detail.email ? ` · ${detail.email}${detail.emailUnverified ? " (sin verificar)" : ""}` : ""}
            </p>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2">
            {late ? <Chip tone="red" icon="alert">Sin responder · {waitLabel(c.lastInboundAt ?? c.createdAt, now)}</Chip> : <StatusChip status={c.status} late={false} />}
            <span className="text-xs text-slate-600">Responsable: <b className="text-slate-800">{who(c.assigneeId)}</b></span>
            {acts.take && (
              <form action={takeConversationAction}>
                {hidden}
                <button className="inline-flex items-center gap-1.5 rounded bg-brand px-3 py-1.5 text-sm font-medium text-brand-contrast hover:bg-brand-strong">
                  <Icon name="hand" className="size-4" /> Tomar
                </button>
              </form>
            )}
            {acts.resolve && (
              // Pide confirmación: la conversación sale de las listas de trabajo (prueba independiente, H-6).
              <details className="relative">
                <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded border border-slate-300 bg-surface px-3 py-1.5 text-sm font-medium text-brand-text hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
                  <Icon name="check" className="size-4" /> Resolver
                </summary>
                {c.opportunityId ? (
                  <form action={resolveConversationAction} className="absolute right-0 z-10 mt-1 w-64 rounded border border-line bg-surface p-3 text-sm shadow-lg">
                    {hidden}
                    <p className="text-slate-700">Sale de Míos y de Sin asignar. Si el cliente vuelve a escribir, se reabre solo.</p>
                    <button className="mt-2 rounded bg-brand px-3 py-1.5 font-medium text-brand-contrast hover:bg-brand-strong">Sí, resolver</button>
                  </form>
                ) : (
                  // Sin oportunidad: antes de cerrar, una pregunta para no perder una venta (AC-284).
                  <div className="absolute right-0 z-10 mt-1 w-72 rounded border border-line bg-surface p-3 text-sm shadow-lg">
                    <p className="font-semibold text-slate-900">¿Era una consulta de viaje?</p>
                    <p className="mt-1 text-slate-700">Si lo era, crea el viaje para seguirlo en el embudo. Si no (un proveedor, un cliente con viaje en curso), resuélvelo.</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <form action={createConversationOpportunityAction}>
                        {hidden}
                        <button className="rounded bg-brand px-3 py-1.5 font-medium text-brand-contrast hover:bg-brand-strong">Sí, crear viaje</button>
                      </form>
                      <form action={resolveConversationAction}>
                        {hidden}
                        <button className="rounded border border-slate-300 bg-surface px-3 py-1.5 font-medium text-brand-text hover:bg-slate-50">No, resolver</button>
                      </form>
                    </div>
                  </div>
                )}
              </details>
            )}
          </div>
        </header>
        {acts.reassign && (
          <form action={assignConversationAction} className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2 text-sm">
            {hidden}
            <label htmlFor={`asignar-${c.id}`} className="text-slate-700">Asignar a</label>
            <select key={c.assigneeId ?? "cola"} id={`asignar-${c.id}`} name="assigneeId" defaultValue={c.assigneeId ?? ""} className="rounded border border-slate-300 bg-surface px-2 py-1 text-slate-900">
              <option value="">Sin asignar (cola)</option>
              {members.filter((m) => m.role !== "lectura").map((m) => (
                <option key={m.userId} value={m.userId}>{m.email}</option>
              ))}
            </select>
            <button className="rounded border border-slate-300 bg-surface px-3 py-1 font-medium text-brand-text hover:bg-slate-100">Cambiar</button>
          </form>
        )}
        <Identity detail={detail} canAct={acts.identity} filter={filter} justSeparated={justSeparated} />
        <ol className="flex flex-col gap-3 bg-canvas px-4 py-4" aria-label="Mensajes">
          {thread.map((item) =>
            item.type === "m" ? (
              <li key={item.m.id} className={`relative max-w-[85%] rounded-lg px-3 py-2 text-sm leading-relaxed ${item.m.direction === "entrante" ? "self-start border border-slate-200 bg-surface" : "self-end bg-brand-soft"} ${item.m.reaction ? "mb-3" : ""}`}>
                {files.get(item.m.id)?.map((a) => (
                  <div key={a.id} className="mb-1.5">
                    <AttachmentView a={a} fromEmail={item.m.via === "correo"} />
                  </div>
                ))}
                {item.m.kind === "plantilla" && <p className="mb-0.5 text-[11px] font-semibold tracking-wide text-slate-600 uppercase">Plantilla</p>}
                {/* Un archivo sin texto ya se ve arriba: no se repite su nombre como texto. */}
                {!(files.has(item.m.id) && /^(Foto|Video|Audio|Nota de voz|Sticker|Documento: .*)$/.test(item.m.body)) && (
                  <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-slate-900">{item.m.body}</p>
                )}
                {item.m.quoteVersionId && <QuoteCard versionId={item.m.quoteVersionId} card={quoteCards.get(item.m.quoteVersionId)} />}
                {item.m.fullBody && (
                  // El correo se muestra sin lo citado de correos anteriores; aquí se ve completo.
                  <details className="mt-1 text-xs">
                    <summary className="cursor-pointer text-brand-text">Ver correo completo</summary>
                    <p className="mt-1 max-h-80 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] border-l-2 border-slate-200 pl-2 text-slate-700">{item.m.fullBody}</p>
                  </details>
                )}
                <p className="mt-1 text-xs text-slate-600">
                  {item.m.direction === "entrante" ? (c.writtenName ?? detail.contactName).split(" ")[0] : item.m.sentFrom === "gmail" ? "Enviado desde Gmail" : who(item.m.authorId)} · {fechaHora.format(item.m.createdAt)} · {VIA_LABELS[item.m.via]}
                  {item.m.direction === "saliente" && item.m.via !== "chat" && !isWa && !item.m.deliveryStatus && !item.m.sentFrom ? " (enviado desde su app)" : ""}
                </p>
                {item.m.direction === "saliente" && !isWa && item.m.via === "correo" && item.m.deliveryStatus && (
                  <DeliveryLine status={item.m.deliveryStatus} error={item.m.deliveryError} at={item.m.deliveryAt} retry={acts.reply ? { messageId: item.m.id, conversationId: c.id, filter, windowOpen: true } : null} />
                )}
                {item.m.direction === "saliente" && isWa && <DeliveryLine status={item.m.deliveryStatus} error={item.m.deliveryError} at={item.m.deliveryAt} retry={acts.reply ? { messageId: item.m.id, conversationId: c.id, filter, windowOpen: !!waWindow?.open } : null} />}
                {item.m.reaction && (
                  <span aria-label={`Reaccionó con ${item.m.reaction}`} className="absolute -bottom-3 left-2 rounded-full border border-slate-200 bg-surface px-1.5 text-sm shadow-sm">
                    {item.m.reaction}
                  </span>
                )}
              </li>
            ) : (
              <li key={item.e.id} className="self-center rounded-full bg-slate-100 px-3 py-0.5 text-xs text-slate-700">
                {who(item.e.actorId)}: {describeActivity(item.e.kind, item.e.data, members).toLowerCase()} · {fechaHora.format(item.e.createdAt)}
              </li>
            ),
          )}
        </ol>
        {waWindow && <WindowBanner w={waWindow} now={now} />}
        {isWa && c.simulated && role === "admin" && waWindow?.open && (
          <form action={simulateWindowEndAction} className="flex flex-wrap items-center gap-2 border-t border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-700">
            {hidden}
            <span className="flex-1">Para ensayar las plantillas sin esperar un día:</span>
            <button className="rounded border border-slate-300 bg-surface px-2.5 py-1 font-medium text-brand-text hover:bg-slate-100">Simular que pasaron 24 horas</button>
          </form>
        )}
        {acts.reply && quotePicker.length > 0 && (
          <QuotePicker quotes={quotePicker} name={(c.writtenName ?? detail.contactName).split(" ")[0]} pickHref={pickHref} />
        )}
        {acts.reply && sendQuote && (
          <SendQuoteDialog
            view={sendQuote.view}
            extras={sendQuote.extras}
            from="bandeja"
            filter={filter}
            conversationId={c.id}
            openOnMount
            closeHref={pickHref("").replace(/&cotizacion=$/, "")}
            triggerClassName="sr-only"
            trigger="Enviar la cotización elegida"
          />
        )}
        {acts.reply ? (
          <Composer
            key={`${c.id}-${waWindow?.open ?? ""}`}
            conversationId={c.id}
            filter={filter}
            replies={replies}
            values={{ nombre: detail.contactName, asesor: myName, agencia: agencyName }}
            channels={channels}
            whatsapp={waWindow ? { windowOpen: waWindow.open, templates, simulated: c.simulated, adminHref: role === "admin" ? "/app/configuracion/plantillas-whatsapp" : null } : undefined}
            gmailDirect={!!gmail}
            opportunityHref={c.opportunityId ? `/app/oportunidades/${c.opportunityId}?siguiente=1#siguiente-paso` : undefined}
            hint={
              c.status === "resuelta"
                ? "Este mensaje está resuelto. Si respondes, vuelve a Pendiente, esperando al cliente."
                : isWa
                  ? c.simulated
                    ? "Mensaje del simulador: tu respuesta aparece en el celular del simulador, no sale a WhatsApp."
                    : "Tu respuesta sale por el WhatsApp de la agencia y queda aquí con su estado (enviado, entregado, leído)."
                  : isChat
                  ? "Tu respuesta aparece en la ventana del chat del cliente, con tu nombre de pila."
                  : gmail
                    ? gmail.ok
                      ? `Por correo, la respuesta sale desde ${gmail.email} con tu firma${isMail ? ", en el mismo hilo de Gmail" : ""}. Por WhatsApp se abre tu app con el texto.`
                      : role === "admin"
                        ? "Se perdió la conexión con Gmail: las respuestas por correo quedan como «No se entregó» hasta que vuelvas a conectar en Configuración › Canales."
                        : "Se perdió la conexión con Gmail: las respuestas por correo quedan como «No se entregó». Pide al administrador que vuelva a conectar Gmail."
                    : isMail
                      ? "Por correo se abre tu programa de correo con el texto y aquí queda registrado."
                      : "El formulario se responde por WhatsApp o correo: se abre tu app con el texto y aquí queda registrado."
            }
          />
        ) : (
          <p className="border-t border-slate-100 px-4 py-3 text-sm text-slate-600">Tu rol es de solo lectura: puedes ver el mensaje, pero no responder.</p>
        )}
      </section>

      <div className="flex flex-col gap-3 lg:col-start-2 xl:col-start-auto">
        <Card title="Qué hacer ahora" icon="star">
          <ol className="flex flex-col">
            {guide.map((s, i) => (
              <li key={s.key} className="flex flex-col items-stretch">
                <div aria-current={s.state === "actual" ? "step" : undefined} className={`flex gap-2.5 rounded border px-3 py-2 ${s.state === "actual" ? "border-brand bg-brand-softer" : "border-slate-200"}`}>
                  <span className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${s.state === "hecho" ? "bg-emerald-600 text-white" : s.state === "actual" ? "bg-brand text-brand-contrast" : "bg-slate-200 text-slate-700"}`}>
                    {s.state === "hecho" ? <Icon name="done" className="size-3.5" /> : i + 1}
                  </span>
                  <div className="min-w-0 text-sm">
                    <p className="font-semibold text-slate-900">{s.title}</p>
                    <p className="text-xs text-slate-600">{s.detail}</p>
                    {s.key === "siguiente" && s.state !== "hecho" && detail.opportunity && (
                      <Link href={`/app/oportunidades/${detail.opportunity.id}#nueva-tarea`} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-text hover:underline">
                        Definir paso <Icon name="arrow" className="size-3.5" />
                      </Link>
                    )}
                    {s.key === "oportunidad" && s.state !== "hecho" && acts.reply && (
                      <div className="mt-1.5 flex flex-col gap-1.5">
                        <form action={createConversationOpportunityAction}>
                          {hidden}
                          <button className="inline-flex items-center gap-1 rounded bg-brand px-2.5 py-1 text-xs font-semibold text-brand-contrast hover:bg-brand-strong">
                            <Icon name="plus" className="size-3.5" /> Crear viaje
                          </button>
                        </form>
                        {detail.linkableOpportunities.length > 0 && (
                          <form action={linkConversationOpportunityAction} className="flex flex-wrap items-center gap-1.5">
                            {hidden}
                            <label htmlFor={`vincular-${c.id}`} className="sr-only">Viaje para vincular</label>
                            <select id={`vincular-${c.id}`} name="opportunityId" required className="max-w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900">
                              {detail.linkableOpportunities.map((o) => (
                                <option key={o.id} value={o.id}>{(o.destination || "Destino sin definir") + " · " + o.stageName}</option>
                              ))}
                            </select>
                            <button className="rounded border border-slate-300 bg-surface px-2.5 py-1 text-xs font-semibold text-brand-text hover:bg-slate-50">Vincular</button>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                {i < guide.length - 1 && (
                  <span aria-hidden className="flex justify-center py-0.5 text-slate-400">
                    <Icon name="down" className="size-4" />
                  </span>
                )}
              </li>
            ))}
          </ol>
        </Card>
        <Card title="Cliente" icon="users">
          <div className="flex flex-col gap-1.5 text-sm">
            <Link href={`/app/contactos/${c.contactId}`} className="font-semibold text-brand-text hover:underline">{detail.contactName}</Link>
            {detail.opportunity ? (
              <p className="text-slate-700">
                Viaje:{" "}
                <Link href={`/app/oportunidades/${detail.opportunity.id}`} className="text-brand-text hover:underline">
                  {detail.opportunity.destination || "Destino sin definir"}
                </Link>{" "}
                · {detail.opportunity.stageName}
              </p>
            ) : (
              <p className="text-slate-600">Sin viaje vinculado.</p>
            )}
            {detail.otherConversations.length > 0 && (
              <div className="text-slate-700">
                Otros mensajes:
                <ul className="mt-1 flex flex-col gap-0.5">
                  {detail.otherConversations.map((o) => (
                    <li key={o.id}>
                      <Link href={`/app/bandeja?c=${o.id}`} className="text-xs text-brand-text hover:underline">
                        {CHANNEL_LABELS[o.channel]} · {fechaHora.format(o.createdAt)} · {STATUS_LABELS[o.status]}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}

/** SPEC-005: aviso "¿Es la misma persona?" con la comparación, o el resultado de separar. */
function Identity({ detail, canAct, filter, justSeparated }: { detail: Detail; canAct: boolean; filter: InboxFilter; justSeparated: boolean }) {
  const c = detail.conversation;
  if (c.identityStatus === "separada" && justSeparated && detail.separatedFrom) {
    return (
      <div role="status" className="flex flex-col gap-1 border-b border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
        <p className="font-semibold">Listo: se creó el cliente {detail.contactName}.</p>
        <p>
          Pasaron a su nombre este mensaje{detail.opportunity ? `, el viaje ${detail.opportunity.destination ? `a ${detail.opportunity.destination}` : "que creó"} y sus tareas` : ""} y los datos nuevos que dejó.{" "}
          {detail.separatedFrom.name} conserva sus datos y el resto de su historial.
        </p>
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <Link href={`/app/contactos/${c.contactId}`} className="font-medium underline">Ver a {detail.contactName}</Link>
          <Link href={`/app/contactos/${detail.separatedFrom.id}`} className="font-medium underline">Ver a {detail.separatedFrom.name}</Link>
        </p>
      </div>
    );
  }
  if (c.identityStatus !== "por_confirmar" || !c.writtenName) return null;
  const matchPhone = c.matchedBy === "telefono" ? c.writtenPhone : null;
  const matchEmail = c.matchedBy === "correo" ? c.writtenEmail : null;
  const mark = (v: string, on: boolean) => (on ? <mark className="rounded bg-amber-200 px-1 font-semibold text-amber-950">{v}</mark> : v);
  const comparison = (
    <div className="grid gap-2 sm:grid-cols-2">
      <div className="rounded border border-amber-200 bg-surface p-3">
        <p className="text-xs font-semibold tracking-wide text-slate-600 uppercase">Lo que escribió</p>
        <p className="font-semibold text-slate-900">{c.writtenName}</p>
        {c.writtenPhone && <p>{mark(formatPhone(c.writtenPhone), c.writtenPhone === matchPhone)}</p>}
        {c.writtenEmail && <p className="[overflow-wrap:anywhere]">{mark(c.writtenEmail, c.writtenEmail === matchEmail)}</p>}
        <p className="text-xs text-slate-600">{CHANNEL_LABELS[c.channel]} · {fechaHora.format(c.createdAt)}</p>
      </div>
      <div className="rounded border border-slate-200 bg-surface p-3">
        <p className="text-xs font-semibold tracking-wide text-slate-600 uppercase">El cliente que ya existe</p>
        <Link href={`/app/contactos/${c.contactId}`} className="font-semibold text-brand-text hover:underline">{detail.contactName}</Link>
        {detail.phones.filter((p) => p.sourceConversationId !== c.id).map((p) => <p key={p.e164}>{mark(formatPhone(p.e164), p.e164 === matchPhone)}</p>)}
        {detail.emails.filter((e) => e.sourceConversationId !== c.id).map((e) => <p key={e.email} className="[overflow-wrap:anywhere]">{mark(e.email, e.email === matchEmail)}</p>)}
      </div>
    </div>
  );
  return (
    <section aria-label="¿Es la misma persona?" className="flex flex-col gap-2 border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      <p className="flex items-start gap-2">
        <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
        <span>
          <b>¿{c.writtenName} es {detail.contactName}?</b> Escribió con {matchPhone ? `el teléfono ${formatPhone(matchPhone)}` : `el correo ${matchEmail}`}, que ya es de {detail.contactName}. Confírmalo. Mientras tanto, la respuesta solo puede ir al teléfono o correo con que escribió {c.writtenName}, si ya estaba confirmado.
        </span>
      </p>
      <div className="hidden lg:block">{comparison}</div>
      <details className="lg:hidden">
        <summary className="cursor-pointer font-medium text-amber-900 underline">Ver la comparación</summary>
        <div className="mt-2">{comparison}</div>
      </details>
      {canAct ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <form action={confirmIdentityAction} className="contents">
            <input type="hidden" name="conversationId" value={c.id} />
            <input type="hidden" name="f" value={filter} />
            <button className="w-full rounded bg-brand px-3 py-2 font-medium text-brand-contrast hover:bg-brand-strong sm:w-auto">Sí, es la misma persona</button>
          </form>
          <Link href={`/app/bandeja/separar?c=${c.id}&f=${filter}`} className="w-full rounded border border-slate-300 bg-surface px-3 py-2 text-center font-medium text-brand-text hover:bg-slate-50 sm:w-auto">
            No, es otra persona: crear su cliente
          </Link>
        </div>
      ) : (
        <p className="text-xs">Solo quien atiende este mensaje o un administrador puede confirmarlo.</p>
      )}
    </section>
  );
}
