import { firstParams } from "@/domain/params";
import Link from "next/link";
import { ActionForm, Input, Select } from "@/components/form";
import { Card, Chip, Field, Notice, PageHeader, buttonClass, linkButtonClass, secondaryButtonClass } from "@/components/ui";
import { Icon } from "@/components/icons";
import { getDb, withUser } from "@/db/client";
import { can } from "@/domain/permissions";
import { TRIP_STATE_LABELS } from "@/domain/pipeline";
import { formatPhone } from "@/domain/phone";
import { whatsappAllowed } from "@/domain/whatsapp";
import { getContactDetail, whatsappDraft } from "@/server/contacts";
import { contactIdentity } from "@/server/identity";
import { requireActiveAgency } from "@/server/session";
import { activeMembers, contactChannels } from "@/server/tasks";
import { recordConsentAction, verifyContactPointAction } from "../../crm-actions";
import { Flash, NewTaskForm, TaskItem, fechaHora, loadOr404, memberName, type SearchParams } from "../../crm-ui";
import { WhatsappButton } from "../whatsapp-button";
import { contactNextUp, contactTimeline, TIMELINE_PAGE } from "@/server/timeline";
import { createQuoteAction } from "../../quote-actions";
import { NextStepStrip, Timeline } from "./next-step";
import { contactDocuments, latestWhatsAppConversation, whatsappAccount } from "@/server/whatsapp";
import { sizeLabel } from "../../bandeja/whatsapp-ui";

const CHANNEL_LABELS = { whatsapp: "WhatsApp", correo: "Correo", telefono: "Teléfono" } as const;
const DOC_KIND: Record<string, string> = { imagen: "Foto", audio: "Audio", video: "Video", documento: "Documento", sticker: "Sticker" };
const ORIGIN_LABEL: Record<string, string> = { chat: "el chat", formulario: "el formulario", whatsapp: "WhatsApp", correo: "correo" };
const fecha = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", timeZone: "America/Bogota" });
const PURPOSE_LABELS = { servicio: "Atención del viaje", promociones: "Promociones" } as const;

export default async function ContactoPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { user, active } = await requireActiveAgency();
  const { id } = await params;
  const sp = firstParams(await searchParams);
  // "Ver más" en la línea de tiempo: 50 más cada vez (alcance 13).
  const pages = Math.min(Math.max(Number.parseInt(sp.mas ?? "1", 10) || 1, 1), 20);
  const now = new Date();
  const [detail, members, draft, channels, identity, next, timeline, wa, documents, waConversation] = await loadOr404(id, () =>
    withUser(getDb(), user, (tx) =>
      Promise.all([
        getContactDetail(tx, user.id, active.agencyId, id),
        activeMembers(tx, user.id, active.agencyId),
        whatsappDraft(tx, active.agencyId, id),
        contactChannels(tx, user.id, active.agencyId, [id]),
        contactIdentity(tx, active.agencyId, id),
        contactNextUp(tx, user.id, active.agencyId, id, now),
        contactTimeline(tx, user.id, active.agencyId, id, TIMELINE_PAGE * pages),
        whatsappAccount(tx, active.agencyId),
        contactDocuments(tx, user.id, active.agencyId, id),
        latestWhatsAppConversation(tx, active.agencyId, id),
      ]),
    ),
  );
  const c = detail.contact;
  const canWrite = can(active.role, "crm.write");
  const back = `/app/contactos/${c.id}`;
  const preferredPhone = detail.phones[0];
  const openOpps = detail.opportunities.filter((o) => o.stageKind === "abierta").map((o) => ({ id: o.id, label: `${o.destination || "Sin destino"} · ${o.stageName}` }));
  const oppDestination = new Map(detail.opportunities.map((o) => [o.id, o.destination]));
  const oppLabel = new Map(detail.opportunities.map((o) => [o.id, o.destination || "Sin destino"]));
  const current = detail.opportunities.find((o) => o.stageKind === "abierta");
  // SPEC-005 (alcance 8): de dónde llegó cada dato sin verificar y por qué se unió cada mensaje.
  const origin = (conversationId: string | null) => {
    const src = conversationId ? identity.sources.get(conversationId) : undefined;
    return src ? `Llegó por ${ORIGIN_LABEL[src.channel] ?? "un mensaje"} el ${fecha.format(src.createdAt)}, escrito por ${src.writtenName}` : null;
  };
  const joinNotes: Record<string, string> = {};
  for (const [convId, src] of identity.sources) {
    if (!src.matchedBy) continue;
    const note = src.matchedBy === "telefono" && src.writtenPhone ? `Se unió por el teléfono terminado en ${src.writtenPhone.slice(-4)}` : src.writtenEmail ? `Se unió por el correo ${src.writtenEmail}` : null;
    if (note) joinNotes[convId] = note;
  }

  const taskList = (
    <Card
      id="pendientes"
      title={`Tareas abiertas (${detail.openTasks.length})`}
      icon="check"
      bodyClassName="px-4"
    >
      {detail.openTasks.length === 0 ? (
        <div className="py-4">
          <Notice>{current ? "No hay tareas abiertas. Crea la siguiente para no perder al cliente." : "No hay tareas abiertas. Crea una para no olvidar al cliente."}</Notice>
        </div>
      ) : (
        <ul>
          {detail.openTasks.map((t, i) => (
            <TaskItem
              key={t.id}
              task={t}
              now={now}
              back={back}
              role={active.role}
              members={members}
              channels={channels}
              primary={i === 0}
              fill={{ nombre: detail.contact.fullName, agencia: active.agencyName, destino: t.opportunityId ? oppDestination.get(t.opportunityId) : null }}
              extra={
                t.opportunityId ? (
                  <Link href={`/app/oportunidades/${t.opportunityId}`} className="text-brand-text hover:underline">Viaje: {oppLabel.get(t.opportunityId)}</Link>
                ) : (
                  "Sin viaje"
                )
              }
            />
          ))}
        </ul>
      )}
      {canWrite && (
        <details id="nueva-tarea" className="border-t border-slate-100 py-3" open={sp.tarea === "1" || (detail.openTasks.length === 0 && !!current)}>
          <summary className="cursor-pointer text-sm font-semibold text-brand-text">
            <Icon name="plus" className="mr-1 inline size-4 align-[-3px]" />
            Nueva tarea
          </summary>
          <div className="mt-3">
            <NewTaskForm contactId={c.id} opportunities={openOpps} members={members} userId={user.id} back={back} now={now} />
          </div>
        </details>
      )}
    </Card>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon="users"
        eyebrow={<Link href="/app/contactos" className={linkButtonClass}>Clientes</Link>}
        title={
          c.simulated ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              {c.fullName}
              <span title="Cliente de prueba del simulador de WhatsApp" className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-bold tracking-wide text-white uppercase">Simulado</span>
            </span>
          ) : (
            c.fullName
          )
        }
        actions={canWrite && <Link href={`${back}/editar`} className={secondaryButtonClass}>Editar cliente</Link>}
      >
        <p className="text-sm text-slate-600">
          Responsable: {memberName(members, c.ownerId)}
          {c.city && ` · ${c.city}`}
          {c.source && ` · Origen: ${c.source}`}
        </p>
      </PageHeader>
      <Flash sp={sp} />
      {identity.pending.length > 0 && (
        <div role="status" className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-950">
          <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
          <span>
          {identity.pending.length === 1 ? `Hay 1 mensaje a nombre de otra persona (${identity.pending[0].writtenName})` : `Hay ${identity.pending.length} mensajes a nombre de otras personas`}: confirma si es {c.fullName} o sepáralo.{" "}
          {identity.pending.length === 1 ? (
            <Link href={`/app/bandeja?f=todas&c=${identity.pending[0].id}`} className="font-medium underline">Revisarlo en la Bandeja</Link>
          ) : (
            <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
              {identity.pending.map((p) => (
                <Link key={p.id} href={`/app/bandeja?f=todas&c=${p.id}`} className="font-medium underline">Revisar el de {p.writtenName}</Link>
              ))}
            </span>
          )}
          </span>
        </div>
      )}

      <NextStepStrip name={c.fullName} main={next.main} more={next.more} me={user.id} role={active.role} members={members} back={back} canWrite={canWrite} />

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex flex-col gap-4">
          {taskList}

          <Timeline entries={timeline.entries} hasMore={timeline.hasMore} members={members} moreHref={`${back}?mas=${pages + 1}#linea-de-tiempo`} clientName={c.fullName} joinNotes={joinNotes} />
        </div>

        <div className="flex flex-col gap-4">
          <Card
            title={`Viajes (${detail.opportunities.length})`}
            icon="plane"
            actions={canWrite && <Link href={`/app/oportunidades/nueva?contactId=${c.id}`} className={linkButtonClass}>Nuevo viaje</Link>}
          >
            {detail.opportunities.length === 0 ? (
              <Notice>Este cliente no tiene viajes. Crea uno cuando te pida un viaje o una cotización.</Notice>
            ) : (
              <ul className="flex flex-col">
                {detail.opportunities.map((o) => (
                  <li key={o.id} className="flex flex-col gap-1.5 border-b border-slate-100 py-2 text-sm last:border-b-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/app/oportunidades/${o.id}`} className="font-medium text-brand-text hover:underline">{o.destination || "Sin destino"}</Link>
                      <Chip tone={o.stageKind === "ganada" ? "green" : o.stageKind === "perdida" ? "red" : "brand"}>{o.stageName}</Chip>
                    </div>
                    <span className="text-xs text-slate-600">{TRIP_STATE_LABELS[o.stageKind]} · {memberName(members, o.ownerId)}</span>
                    {o.stageKind === "abierta" && can(active.role, "quotes.write") && (
                      <form action={createQuoteAction}>
                        <input type="hidden" name="opportunityId" value={o.id} />
                        <button className={`${secondaryButtonClass} w-full justify-center sm:w-auto`}>
                          <Icon name="plus" className="size-4" /> Nueva cotización
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Datos" icon="note">
            <ul className="flex flex-col gap-1 text-sm text-slate-700">
              {detail.phones.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2">
                  <Icon name="phone" className="size-3.5 text-slate-500" />
                  {formatPhone(p.e164)}
                  {p.isPreferred && !p.unverified && " (preferido)"}
                  {p.unverified && <Unverified contactId={c.id} kind="telefono" pointId={p.id} canWrite={canWrite} origin={origin(p.sourceConversationId)} />}
                </li>
              ))}
              {detail.emails.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-2 break-all">
                  <Icon name="mail" className="size-3.5 text-slate-500" />
                  {e.email}
                  {e.isPreferred && !e.unverified && " (preferido)"}
                  {e.unverified && <Unverified contactId={c.id} kind="correo" pointId={e.id} canWrite={canWrite} origin={origin(e.sourceConversationId)} />}
                </li>
              ))}
              {identity.otherNames.length > 0 && (
                <li className="pt-1">
                  <span className="font-medium text-slate-800">Otros nombres con que escribió:</span>
                  <ul className="mt-0.5">
                    {identity.otherNames.map((o) => (
                      <li key={`${o.name}-${o.createdAt.toISOString()}`}>
                        {o.name} <span className="text-xs text-slate-500">· {o.channel === "chat" ? "chat" : o.channel === "formulario" ? "formulario" : o.channel === "whatsapp" ? "WhatsApp" : "mensaje"} del {fecha.format(o.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              )}
              {c.tags.length > 0 && <li className="flex flex-wrap gap-1 pt-1">{c.tags.map((t) => <Chip key={t}>{t}</Chip>)}</li>}
              {c.notes && <li className="whitespace-pre-line pt-1">{c.notes}</li>}
            </ul>
          </Card>

          <Card title="WhatsApp" icon="message">
            {c.simulated && (
              <p className="mb-2 text-xs text-slate-600">Cliente de prueba del simulador: sus mensajes no salieron a WhatsApp.</p>
            )}
            {/* SPEC-007 (AC-724): con WhatsApp conectado, la conversación sigue en la bandeja. */}
            {wa.mode !== "apagado" && waConversation ? (
              <Link href={`/app/bandeja?c=${waConversation}`} className="inline-flex items-center gap-1.5 rounded bg-whatsapp px-3 py-2 text-sm font-medium text-white hover:bg-whatsapp-strong">
                <Icon name="message" className="size-4" /> Abrir sus mensajes de WhatsApp
              </Link>
            ) : !preferredPhone ? (
              <Notice>Agrega un teléfono para poder escribirle.</Notice>
            ) : preferredPhone.unverified ? (
              <Notice>El teléfono llegó por el formulario web y está sin verificar. Confírmalo arriba, en Datos, para escribirle.</Notice>
            ) : !whatsappAllowed(detail.consents) ? (
              <Notice tone="error">El cliente retiró el permiso de WhatsApp para atención del viaje.</Notice>
            ) : canWrite ? (
              <WhatsappButton contactId={c.id} draft={draft} />
            ) : (
              <p className="text-sm text-slate-600">{formatPhone(preferredPhone.e164)}</p>
            )}
          </Card>
        </div>
      </div>

      <section className="flex flex-col gap-3" id="documentos">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900"><Icon name="paperclip" className="size-4 text-slate-500" />Documentos</h2>
        {documents.length === 0 ? (
          <Notice>Aún no hay documentos. Las fotos, audios y archivos que el cliente envíe por WhatsApp quedan aquí.</Notice>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-surface">
            {documents.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                <Icon name={d.kind === "imagen" ? "eye" : "file"} className="size-4 text-slate-500" />
                {d.available ? (
                  <a href={`/app/adjuntos/${d.id}`} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 basis-[60%] truncate font-medium text-brand-text hover:underline">
                    {d.fileName ?? DOC_KIND[d.kind] ?? "Archivo"}
                  </a>
                ) : (
                  <span className="min-w-0 flex-1 basis-[60%] truncate text-slate-600">{d.fileName ?? DOC_KIND[d.kind] ?? "Archivo"} (sin contenido disponible)</span>
                )}
                <span className="text-xs text-slate-600">{[DOC_KIND[d.kind], sizeLabel(d.sizeBytes), fechaHora.format(d.createdAt)].filter(Boolean).join(" · ")}</span>
                <Link href={`/app/bandeja?c=${d.conversationId}`} className="text-xs font-medium text-brand-text hover:underline">Ver mensaje</Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900"><Icon name="shield" className="size-4 text-slate-500" />Consentimientos</h2>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr><th className="px-3 py-2">Canal</th><th className="px-3 py-2">Finalidad</th><th className="px-3 py-2">Estado</th><th className="px-3 py-2">Fuente</th><th className="px-3 py-2">Fecha</th></tr>
            </thead>
            <tbody>
              {detail.consents.length === 0 && (
                <tr><td colSpan={5} className="px-3 py-2 text-slate-600">Sin registros. Se asume permiso para atender el viaje que el cliente pidió.</td></tr>
              )}
              {detail.consents.map((k) => (
                <tr key={`${k.channel}-${k.purpose}`} className="border-t border-slate-100">
                  <td className="px-3 py-2">{CHANNEL_LABELS[k.channel]}</td>
                  <td className="px-3 py-2">{PURPOSE_LABELS[k.purpose]}</td>
                  <td className="px-3 py-2">{k.status === "otorgado" ? "Otorgado" : "Retirado"}</td>
                  <td className="px-3 py-2">{k.source}</td>
                  <td className="px-3 py-2">{fechaHora.format(k.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canWrite && (
          <ActionForm action={recordConsentAction} className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-surface p-4">
            <input type="hidden" name="contactId" value={c.id} />
            <Field label="Canal">
              <Select name="channel">
                {Object.entries(CHANNEL_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Finalidad">
              <Select name="purpose">
                {Object.entries(PURPOSE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Estado">
              <Select name="status">
                <option value="otorgado">Otorgado</option>
                <option value="retirado">Retirado</option>
              </Select>
            </Field>
            <Field label="Cómo lo dijo">
              <Input name="source" required placeholder="Por WhatsApp el 19 de octubre" />
            </Field>
            <button className={buttonClass}>Registrar</button>
          </ActionForm>
        )}
      </section>

    </div>
  );
}

/**
 * Dato sin verificar (D-14): llegó por el formulario web a un contacto que ya existía, así que
 * pudo escribirlo otra persona. No se usa para escribirle hasta que un asesor lo confirma.
 */
function Unverified({ contactId, kind, pointId, canWrite, origin }: { contactId: string; kind: "telefono" | "correo"; pointId: string; canWrite: boolean; origin: string | null }) {
  return (
    <>
      <Chip tone="amber" icon="alert">Sin verificar</Chip>
      {origin && <span className="w-full text-xs text-amber-900">{origin}</span>}
      {canWrite && (
        <details className="w-full">
          <summary className="cursor-pointer text-sm font-medium text-brand-text">Confirmar este {kind === "telefono" ? "teléfono" : "correo"}</summary>
          <form action={verifyContactPointAction} className="mt-1 flex flex-col gap-2 rounded border border-line bg-surface p-3">
            <input type="hidden" name="contactId" value={contactId} />
            <input type="hidden" name="kind" value={kind} />
            <input type="hidden" name="pointId" value={pointId} />
            <p className="text-sm text-slate-700">Llegó por el formulario web y pudo escribirlo otra persona. Confírmalo solo si el cliente te dijo que es suyo.</p>
            <button className={`${buttonClass} self-start`}>Sí, es del cliente</button>
          </form>
        </details>
      )}
    </>
  );
}

