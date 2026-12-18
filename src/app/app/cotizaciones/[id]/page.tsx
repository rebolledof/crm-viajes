import Link from "next/link";
import { Icon } from "@/components/icons";
import { Card, Chip, Notice, PageHeader, buttonClass, linkButtonClass, secondaryButtonClass, type ChipTone } from "@/components/ui";
import { getDb, withUser } from "@/db/client";
import type { Currency } from "@/domain/money";
import { firstParams } from "@/domain/params";
import { can } from "@/domain/permissions";
import {
  QUOTE_STATUS_LABELS,
  unitLabel,
  colombiaToday,
  formatAmount,
  formatDecimal,
  formatPercent,
  formatQuoteNumber,
  sendProblems,
  type QuoteDisplayStatus,
} from "@/domain/quotes";
import { errorMessage } from "@/server/errors";
import { getQuoteScreen, getQuoteSettings, getSendPlan, listCatalog } from "@/server/quotes";
import { listStages } from "@/server/opportunities";
import { activeMembers } from "@/server/tasks";
import { requireActiveAgency } from "@/server/session";
import { Flash, fecha, fechaHora, formatDay, loadOr404, type SearchParams } from "../../crm-ui";
import { ExternalSubmit, PendingButton, UnsavedGuard } from "@/components/unsaved-guard";
import { createNextVersionAction, retryQuoteDeliveryAction } from "../../quote-actions";
import { EDITOR_FORM_ID, QuoteEditor, type CatalogOption } from "./editor";
import { ClientAnswer, WinOffer } from "./send-panel";
import { SendQuoteDialog, type SendQuoteExtras } from "../send-quote-dialog";
import { DELIVERY_LABELS, deliveryErrorMessage, type DeliveryStatus } from "@/domain/wa-cloud";
import { getQuoteDelivery, quoteSendOptions, type QuoteSendView } from "@/server/quote-send";

const STATUS_TONES: Record<QuoteDisplayStatus, ChipTone> = {
  borrador: "gray",
  enviada: "brand",
  sustituida: "violet",
  aceptada: "green",
  rechazada: "red",
  vencida: "amber",
};

type Screen = Awaited<ReturnType<typeof getQuoteScreen>>;

/** Cotización (SPEC-004 parte 2): borrador en 3 pasos, o la versión tal como quedó. */
export default async function CotizacionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { user, active } = await requireActiveAgency();
  const { id } = await params;
  const sp = firstParams(await searchParams);
  const now = new Date();
  const q = await loadOr404(id, () => withUser(getDb(), user, (tx) => getQuoteScreen(tx, user.id, active.agencyId, id, now)));
  const v = q.version;
  const editable = v.status === "borrador" && can(active.role, "quotes.write") && q.canSeeCosts;
  // SPEC-009: un borrador se arma en una sola pantalla; "Así la verá el cliente" muestra la vista
  // del cliente con el envío. Los enlaces viejos ?paso=3 llevan a esa vista.
  const clientView = !editable || sp.vista === "cliente" || sp.paso === "3";
  const catalog: CatalogOption[] =
    editable && !clientView
      ? (await withUser(getDb(), user, (tx) => listCatalog(tx, user.id, active.agencyId))).map((c) => ({
          id: c.id,
          description: c.description,
          supplier: c.supplier,
          unit: c.unit,
          unitCost: c.unitCost,
          costCurrency: c.costCurrency,
          unitPrice: c.unitPrice,
          priceCurrency: c.priceCurrency,
        }))
      : [];
  const validityDays = editable && !clientView ? (await withUser(getDb(), user, (tx) => getQuoteSettings(tx, user.id, active.agencyId))).validityDays : 0;
  const draft = q.versions.find((x) => x.status === "borrador");
  const nextNumber = (q.versions[0]?.version ?? v.version) + 1;
  const canWrite = can(active.role, "quotes.write");
  const members = await withUser(getDb(), user, (tx) => activeMembers(tx, user.id, active.agencyId));
  const plan = editable && clientView ? await withUser(getDb(), user, (tx) => getSendPlan(tx, user.id, active.agencyId, v.id)) : null;
  // SPEC-011: por dónde se puede mandar (borrador en la vista del cliente, o enviada para reenviar).
  const sendable = canWrite && can(active.role, "crm.write") && ((editable && clientView) || ((v.status === "enviada" && q.status !== "vencida") || v.status === "aceptada"));
  const sendView = sendable ? await withUser(getDb(), user, (tx) => quoteSendOptions(tx, user.id, active.agencyId, v.id, { now })) : null;
  const delivery = v.status !== "borrador" ? await withUser(getDb(), user, (tx) => getQuoteDelivery(tx, user.id, active.agencyId, v.id)) : null;
  const extras: SendQuoteExtras = {
    lowMargin: q.canSeeCosts && (q.lowMarginTotal || q.items.some((i) => i.lowMargin)),
    minMarginPct: q.canSeeCosts ? q.minMarginPct : "0",
    replaces: q.versions.find((x) => x.status === "enviada" && x.id !== v.id)?.version ?? null,
    accepted: q.versions.find((x) => x.status === "aceptada" && x.id !== v.id)?.version ?? null,
  };
  // Aceptada con la oportunidad abierta: se ofrece marcarla ganada (alcance 13).
  const wonStage =
    v.status === "aceptada" && q.opportunity.stageKind === "abierta" && can(active.role, "crm.write")
      ? (await withUser(getDb(), user, (tx) => listStages(tx, user.id, active.agencyId))).find((st) => st.kind === "ganada" && st.active)
      : undefined;
  const who = (id: string | null) => (id ? (members.find((m) => m.userId === id)?.email ?? "alguien que ya no está en la agencia") : "");

  return (
    <div className="flex flex-col gap-4 pb-4">
      <PageHeader
        icon="file"
        eyebrow={
          <>
            <Link href="/app/cotizaciones" className={linkButtonClass}>Cotizaciones</Link> / N.º {formatQuoteNumber(q.number)} · Viaje{" "}
            <Link href={`/app/oportunidades/${q.opportunity.id}`} className={linkButtonClass}>{q.opportunity.destination || "sin destino"}</Link>
            {" · "}
            <Link href={`/app/contactos/${q.opportunity.contactId}`} className={linkButtonClass}>{q.opportunity.contactName}</Link>
          </>
        }
        title={v.title}
        actions={
          <>
            {v.status !== "borrador" && (
              <a href={`/app/cotizaciones/${v.id}/pdf`} className={secondaryButtonClass}>
                <Icon name="file" className="size-4" /> Descargar PDF
              </a>
            )}
            {!editable && canWrite && v.status !== "borrador" && (
              draft ? (
                <Link href={`/app/cotizaciones/${draft.id}`} className={buttonClass}>Abrir el borrador (versión {draft.version})</Link>
              ) : (
                <form action={createNextVersionAction}>
                  <input type="hidden" name="versionId" value={v.id} />
                  <PendingButton className={buttonClass}><Icon name="plus" className="size-4" /> Crear versión {nextNumber}</PendingButton>
                </form>
              )
            )}
          </>
        }
      >
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <Chip tone={STATUS_TONES[q.status]}>{QUOTE_STATUS_LABELS[q.status]} · versión {v.version}</Chip>
          {v.sentAt ? (
            <span>
              Enviada {fechaHora.format(v.sentAt)} por {who(v.sentBy)}
              {v.decidedAt && ` · ${v.status === "aceptada" ? "aceptada" : "rechazada"} ${fechaHora.format(v.decidedAt)} por ${who(v.decidedBy)}`}
            </span>
          ) : (
            <span>Guardada {fechaHora.format(v.updatedAt)}</span>
          )}
        </p>
      </PageHeader>
      <Flash sp={sp} />
      {sp.ok === "cotizacion_enviada" && (
        <div className="flex flex-col gap-3 rounded border border-line bg-surface px-4 py-3 text-sm shadow-[0_2px_2px_rgba(0,0,0,0.05)] sm:flex-row sm:items-center">
          {/* En el celular van uno debajo del otro: con flex-1 el texto se encogía a una columna y desbordaba (prueba de Felipe F-02). */}
          <a href={`/app/cotizaciones/${v.id}/pdf`} className={`${buttonClass} w-full shrink-0 sm:w-auto`}>
            <Icon name="file" className="size-4" /> Descargar el PDF para el cliente
          </a>
          <span className="min-w-0 break-words text-slate-700 sm:flex-1">
            El viaje está en «{q.opportunity.stageName}». <Link href={`/app/oportunidades/${q.opportunity.id}`} className="font-medium underline">Ver el viaje</Link>
          </span>
        </div>
      )}
      {wonStage && <WinOffer opportunityId={q.opportunity.id} wonStageId={wonStage.id} number={q.number} version={v.version} versionId={v.id} />}

      <QuotePath status={q.status} editing={editable && !clientView} draft={v.status === "borrador"} />
      {editable && <ModeSwitch clientView={clientView} versionId={v.id} />}
      {editable && !clientView && <UnsavedGuard formId={EDITOR_FORM_ID} />}
      {!editable && q.versions.length > 1 && <VersionList q={q} />}

      {editable && !clientView && (
        <QuoteEditor
          versionId={v.id}
          saleCurrency={v.saleCurrency as Currency}
          exchangeRate={q.exchangeRate}
          minMarginPct={q.minMarginPct}
          catalog={catalog}
          today={colombiaToday(now)}
          validityDays={validityDays}
          conditions={{
            quoteTitle: v.title,
            clientName: v.clientName,
            destination: v.destination ?? "",
            travelers: v.travelers == null ? "" : String(v.travelers),
            travelStart: v.travelStart ?? "",
            travelEnd: v.travelEnd ?? "",
            validUntil: v.validUntil ?? "",
            includes: v.includes ?? "",
            excludes: v.excludes ?? "",
            paymentTerms: v.paymentTerms ?? "",
            cancellationPolicy: v.cancellationPolicy ?? "",
            showItemPrices: v.showItemPrices,
          }}
          items={q.items.map((i) => ({
            description: i.description,
            supplier: i.supplier ?? "",
            quantity: formatDecimal(i.quantity),
            unit: i.unit,
            unitPrice: formatDecimal(i.unitPrice),
            unitCost: formatDecimal(i.unitCost),
            costCurrency: i.costCurrency,
            catalogServiceId: i.catalogServiceId ?? "",
          }))}
        />
      )}
      {clientView && <Review q={q} editable={editable} now={now} plan={plan} canAnswer={canWrite} sendView={sendView} extras={extras} delivery={delivery} />}
    </div>
  );
}

function VersionList({ q }: { q: Screen }) {
  return (
    <Card title="Versiones" icon="list" bodyClassName="px-4 py-2">
      <ul className="divide-y divide-slate-100 text-sm">
        {q.versions.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-2 py-2">
            {x.id === q.version.id ? <strong>Versión {x.version}</strong> : <Link href={`/app/cotizaciones/${x.id}`} className={linkButtonClass}>Versión {x.version}</Link>}
            <Chip tone={STATUS_TONES[x.displayStatus]}>{QUOTE_STATUS_LABELS[x.displayStatus]}</Chip>
            {x.saleTotal && <span className="text-slate-700">{formatAmount(x.saleTotal, x.saleCurrency as Currency)}</span>}
            {x.sentAt && <span className="text-slate-600">enviada {fechaHora.format(x.sentAt)}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

type Delivery = Awaited<ReturnType<typeof getQuoteDelivery>>;

function Review({
  q,
  editable,
  now,
  plan,
  canAnswer,
  sendView,
  extras,
  delivery,
}: {
  q: Screen;
  editable: boolean;
  now: Date;
  plan: Awaited<ReturnType<typeof getSendPlan>> | null;
  canAnswer: boolean;
  sendView: QuoteSendView | null;
  extras: SendQuoteExtras;
  delivery: Delivery;
}) {
  const v = q.version;
  const currency = v.saleCurrency as Currency;
  const total = v.saleTotal ?? q.saleTotal;
  const problems = editable
    ? sendProblems({ saleCurrency: currency, exchangeRate: q.canSeeCosts ? q.exchangeRate : null, validUntil: v.validUntil, items: q.canSeeCosts ? q.items.map((i) => ({ costCurrency: i.costCurrency as Currency })) : [] }, colombiaToday(now))
    : [];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <section id="cliente" aria-labelledby="vista-cliente" className="rounded border border-line bg-surface shadow-[0_2px_2px_rgba(0,0,0,0.05)]">
        <header className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5">
          <Icon name="eye" className="size-4 text-slate-500" />
          <h2 id="vista-cliente" className="font-semibold text-slate-900">Así la verá el cliente</h2>
          <span className="ml-auto text-xs text-slate-600">Sin costes, utilidad, margen ni tipo de cambio</span>
        </header>
        <div className="flex flex-col gap-4 p-4 text-sm text-slate-800">
          <div>
            <p className="text-lg font-bold text-slate-900">{v.title}</p>
            <p>Para {v.clientName}{v.destination ? ` · ${v.destination}` : ""}</p>
            <p className="text-slate-600">
              {v.travelStart ? `Del ${formatDay(v.travelStart)}${v.travelEnd ? ` al ${formatDay(v.travelEnd)}` : ""}` : "Fechas por definir"}
              {v.travelers ? ` · ${v.travelers} ${v.travelers === 1 ? "viajero" : "viajeros"}` : ""}
              {v.validUntil ? ` · Válida hasta el ${fecha.format(new Date(`${v.validUntil}T00:00:00Z`))}` : ""}
            </p>
          </div>
          {q.items.length === 0 ? (
            <Notice>Todavía no hay servicios. {editable && <Link href={`/app/cotizaciones/${v.id}`} className="font-medium underline">Agrégalos</Link>}</Notice>
          ) : (
            <table className="w-full text-left">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-600">
                <tr>
                  <th className="py-2 font-medium">Servicio</th>
                  <th className="py-2 text-right font-medium">Cantidad</th>
                  {v.showItemPrices && <th className="py-2 text-right font-medium">Valor</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {q.items.map((i) => (
                  <tr key={i.id}>
                    <td className="py-2 pr-2">{i.description}</td>
                    <td className="py-2 text-right whitespace-nowrap">{unitLabel(i.unit, i.quantity, formatDecimal)}</td>
                    {v.showItemPrices && <td className="py-2 text-right whitespace-nowrap">{formatAmount(i.lineTotal, currency)}</td>}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 font-bold text-slate-900">
                  <td className="py-2" colSpan={v.showItemPrices ? 2 : 1}>Total</td>
                  <td className="py-2 text-right whitespace-nowrap">{formatAmount(total, currency)}</td>
                </tr>
              </tfoot>
            </table>
          )}
          {(
            [
              ["Incluye", v.includes],
              ["No incluye", v.excludes],
              ["Forma de pago", v.paymentTerms],
              ["Política de cancelación", v.cancellationPolicy],
            ] as const
          ).map(([label, text]) =>
            text ? (
              <div key={label}>
                <h3 className="font-semibold text-slate-900">{label}</h3>
                <p className="whitespace-pre-line">{text}</p>
              </div>
            ) : null,
          )}
          {v.status === "borrador" ? (
            <p className="text-xs text-slate-600">
              <a href={`/app/cotizaciones/${v.id}/pdf?ver=1`} target="_blank" rel="noopener" className="font-medium text-brand-text underline">Ver el PDF de prueba</a>{" "}
              (sale marcado «BORRADOR»). El PDF definitivo se genera al enviar, con el logo y los colores de la agencia de ese momento.
            </p>
          ) : (
            <p className="text-xs text-slate-600">
              El PDF se generó al enviar y no cambia aunque la agencia cambie su logo o sus datos. <a href={`/app/cotizaciones/${v.id}/pdf?ver=1`} target="_blank" rel="noopener" className="font-medium text-brand-text underline">Abrirlo</a>
            </p>
          )}
        </div>
      </section>

      <aside className="flex flex-col gap-4">
        {q.canSeeCosts && (
          <section className="rounded border border-line bg-surface shadow-[0_2px_2px_rgba(0,0,0,0.05)]">
            <h2 className="flex items-center gap-2 border-b-2 border-amber-200 px-4 py-2.5 font-semibold text-slate-900">
              <Icon name="lock" className="size-4" /> Solo para la agencia
            </h2>
            <dl className="divide-y divide-slate-100 px-4 text-sm">
              <div className="flex justify-between py-2"><dt>Coste total</dt><dd>{q.missingRate ? "falta el tipo de cambio" : formatAmount(q.totals.cost, currency)}</dd></div>
              <div className="flex justify-between py-2"><dt>Venta total</dt><dd>{formatAmount(q.totals.sale, currency)}</dd></div>
              <div className="flex justify-between py-2 font-semibold"><dt>Utilidad</dt><dd>{q.missingRate ? "—" : formatAmount(q.totals.profit, currency)}</dd></div>
              <div className="flex justify-between py-2"><dt>Margen sobre venta</dt><dd>{q.missingRate ? "—" : formatPercent(q.totals.margin)}</dd></div>
              <div className="flex justify-between py-2"><dt>Recargo sobre coste</dt><dd>{q.missingRate ? "—" : formatPercent(q.totals.markup)}</dd></div>
              {q.exchangeRate && <div className="flex justify-between py-2"><dt>Tipo de cambio</dt><dd>1 USD = {formatDecimal(q.exchangeRate)} COP</dd></div>}
            </dl>
            {(q.lowMarginTotal || q.items.some((i) => i.lowMargin)) && (
              <p className="m-3 flex gap-2 rounded bg-amber-50 p-3 text-sm text-amber-900" role="status">
                <Icon name="alert" className="mt-0.5 size-4" />
                <span>Hay servicios o un total por debajo del margen mínimo de la agencia ({formatDecimal(q.minMarginPct)} %). Es un aviso: se puede enviar igual.</span>
              </p>
            )}
          </section>
        )}
        {editable && (
          <section className="rounded border border-line bg-surface p-4 shadow-[0_2px_2px_rgba(0,0,0,0.05)]">
            <h2 className="font-semibold text-slate-900">Antes de enviar</h2>
            {problems.length ? (
              <ul className="mt-2 flex flex-col gap-2 text-sm">
                {problems.map((p) => (
                  <li key={p.code} className="flex gap-2 text-red-900">
                    <Icon name="alert" className="mt-0.5 size-4" />
                    <span>
                      {errorMessage(p.code, p.field)}{" "}
                      <Link href={`/app/cotizaciones/${v.id}`} className="font-medium underline">Corregir</Link>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 flex gap-2 text-sm text-emerald-900"><Icon name="done" className="mt-0.5 size-4" /> Está lista: tiene servicios, vigencia y tipo de cambio si hace falta.</p>
            )}
            {plan &&
              (problems.length ? (
                <p className="mt-3 text-sm text-slate-700">
                  Corrige lo de arriba y aparecerá el botón <strong>Enviar al cliente</strong>.
                </p>
              ) : (
                sendView && (
                  <div className="mt-3">
                    <SendQuoteDialog
                      view={sendView}
                      extras={extras}
                      from="cotizaciones"
                      triggerClassName={`${buttonClass} w-full sm:w-auto`}
                      trigger={<><Icon name="arrow" className="size-4" /> Enviar al cliente</>}
                    />
                    <p className="mt-2 text-xs text-slate-600">
                      {sendView.recommended
                        ? `Sale por ${sendView.recommended === "whatsapp" ? "WhatsApp" : "correo"} con el PDF y queda en la Bandeja. Puedes cambiar el canal y el mensaje antes de enviar.`
                        : "Esta cotización no se puede mandar desde el CRM por ahora: al pulsar verás por qué y podrás congelarla para mandarla tú."}
                    </p>
                  </div>
                )
              ))}
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={`/app/cotizaciones/${v.id}`} className={secondaryButtonClass}><Icon name="left" className="size-4" /> Seguir editando</Link>
              <Link href={`/app/oportunidades/${q.opportunity.id}`} className={secondaryButtonClass}>Volver al viaje</Link>
            </div>
          </section>
        )}
        {v.status !== "borrador" && v.status !== "sustituida" && <DeliveryCard q={q} delivery={delivery} sendView={sendView} extras={extras} />}
        {canAnswer && v.status === "enviada" && <div id="respuesta" className="scroll-mt-4"><ClientAnswer versionId={v.id} version={v.version} expired={q.status === "vencida"} /></div>}
        {!editable && v.status === "borrador" && <Notice>Esta versión está en borrador. {q.canSeeCosts ? "Solo administradores y asesores pueden cambiarla." : "Solo administradores y asesores pueden cambiarla y ver sus costes."}</Notice>}
      </aside>
    </div>
  );
}

const quien = new Intl.DateTimeFormat("es-CO", { dateStyle: "short", timeStyle: "short", timeZone: "America/Bogota" });

/**
 * SPEC-011 (alcance 12): por dónde y cuándo le llegó la cotización al cliente, con "Ver en la
 * Bandeja" y "Reenviar"; si no se entregó, el aviso en ámbar con "Reintentar".
 */
function DeliveryCard({ q, delivery, sendView, extras }: { q: Screen; delivery: Delivery; sendView: QuoteSendView | null; extras: SendQuoteExtras }) {
  const failed = delivery?.status === "fallido";
  const name = q.opportunity.contactName.split(" ")[0];
  return (
    <section id="envio" className={`scroll-mt-4 rounded border bg-surface p-4 shadow-[0_2px_2px_rgba(0,0,0,0.05)] ${failed ? "border-amber-300" : "border-line"}`}>
      <h2 className="font-semibold text-slate-900">{failed ? "El mensaje no se entregó" : "Enviada al cliente"}</h2>
      {delivery ? (
        failed ? (
          <p className="mt-2 flex gap-2 rounded bg-amber-50 p-2.5 text-sm text-amber-900" role="status">
            <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
            <span>
              La versión {q.version.version} quedó <strong>enviada</strong>, pero el {delivery.via === "whatsapp" ? "WhatsApp" : "correo"} no le llegó a {name}: {deliveryErrorMessage(delivery.error)}
            </span>
          </p>
        ) : (
          <p className="mt-2 flex gap-2 text-sm text-emerald-900">
            <Icon name="done" className="mt-0.5 size-4 shrink-0" />
            <span>
              Por <strong>{delivery.via === "whatsapp" ? "WhatsApp" : "correo"}</strong> a {name}
              {delivery.to ? ` (${delivery.to})` : ""} el {quien.format(delivery.at)}
              <span className="block text-xs text-slate-600">{DELIVERY_LABELS[(delivery.status ?? "enviado") as DeliveryStatus]} · con el PDF y el mensaje</span>
            </span>
          </p>
        )
      ) : (
        <p className="mt-2 text-sm text-slate-700">No se mandó desde el CRM: la descargó el asesor para mandarla por su cuenta.</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {delivery && (
          <Link href={`/app/bandeja?f=todas&c=${delivery.conversationId}`} className={secondaryButtonClass}>
            <Icon name="message" className="size-4" /> Ver en la Bandeja
          </Link>
        )}
        {sendView && failed && delivery && (
          // Reintenta el mismo mensaje (texto, PDF, conversación y asunto), como en la Bandeja.
          <form action={retryQuoteDeliveryAction}>
            <input type="hidden" name="versionId" value={q.version.id} />
            <input type="hidden" name="messageId" value={delivery.messageId} />
            <PendingButton className={buttonClass}>
              <Icon name="repeat" className="size-4" /> Reintentar
            </PendingButton>
          </form>
        )}
        {sendView && (
          <SendQuoteDialog
            view={sendView}
            extras={extras}
            from="cotizaciones"
            triggerClassName={secondaryButtonClass}
            trigger={<><Icon name={failed ? "send" : "repeat"} className="size-4" /> {failed ? "Cambiar canal o mensaje" : delivery ? "Reenviar" : "Enviar desde el CRM"}</>}
          />
        )}
      </div>
      {sendView && delivery && !failed && <p className="mt-2 text-xs text-slate-600">Reenviar manda el mismo PDF; no crea una versión nueva ni cambia la etapa.</p>}
    </section>
  );
}

/** Camino de la cotización (SPEC-009): 1 Armar → 2 Enviar → 3 Respuesta del cliente. */
function QuotePath({ status, editing, draft }: { status: QuoteDisplayStatus; editing: boolean; draft: boolean }) {
  if (status === "sustituida") return null;
  const current = draft ? (editing ? 0 : 1) : status === "enviada" || status === "vencida" ? 2 : 3;
  const steps = ["Armar", "Enviar", status === "aceptada" ? "El cliente aceptó" : status === "rechazada" ? "El cliente la rechazó" : "Respuesta del cliente"];
  return (
    <nav aria-label="Camino de la cotización">
      <ol className="flex flex-wrap items-center text-xs sm:text-sm">
        {steps.map((label, i) => {
          const done = i < current;
          const now = i === current;
          return (
            <li
              key={label}
              aria-current={now ? "step" : undefined}
              className={`-mr-1 py-1.5 pr-4 pl-5 [clip-path:polygon(0_0,calc(100%-10px)_0,100%_50%,calc(100%-10px)_100%,0_100%,10px_50%)] first:pl-3 first:[clip-path:polygon(0_0,calc(100%-10px)_0,100%_50%,calc(100%-10px)_100%,0_100%)] ${now ? "bg-brand font-semibold text-brand-contrast" : done ? "bg-brand-soft text-brand-text" : "bg-slate-200 text-slate-700"}`}
            >
              {done && <Icon name="done" className="mr-1 inline size-3.5 align-[-2px]" />}
              {i + 1} {label}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** "Editar" o "Así la verá el cliente" (SPEC-009). Pasar a la vista del cliente guarda primero. */
function ModeSwitch({ clientView, versionId }: { clientView: boolean; versionId: string }) {
  const base = "inline-flex items-center gap-1.5 px-3 py-1.5 text-sm";
  const on = `${base} bg-brand font-medium text-brand-contrast`;
  const off = `${base} text-slate-700 hover:bg-slate-100`;
  return (
    <div role="group" aria-label="Modo" className="flex w-full overflow-hidden rounded-md border border-slate-300 bg-surface sm:w-auto sm:self-start">
      {clientView ? (
        <>
          <Link href={`/app/cotizaciones/${versionId}`} className={`${off} flex-1 justify-center sm:flex-none`}><Icon name="note" className="size-4" /> Editar</Link>
          <span aria-current="page" className={`${on} flex-1 justify-center sm:flex-none`}><Icon name="eye" className="size-4" /> Así la verá el cliente</span>
        </>
      ) : (
        <>
          <span aria-current="page" className={`${on} flex-1 justify-center sm:flex-none`}><Icon name="note" className="size-4" /> Editar</span>
          <ExternalSubmit formId={EDITOR_FORM_ID} value="cliente" className={`${off} flex-1 justify-center sm:flex-none`}><Icon name="eye" className="size-4" /> Así la verá el cliente</ExternalSubmit>
        </>
      )}
    </div>
  );
}
