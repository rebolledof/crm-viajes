import Link from "next/link";
import { ActionForm, Input, Select, Textarea } from "@/components/form";
import { Card, Chip, Field, Notice, PageHeader, buttonClass, linkButtonClass, secondaryButtonClass, type ChipTone } from "@/components/ui";
import { getDb, withUser } from "@/db/client";
import { firstParams } from "@/domain/params";
import { can } from "@/domain/permissions";
import { TEMPLATE_CATEGORY_LABELS, TEMPLATE_STATUS_LABELS } from "@/domain/wa-cloud";
import { requireActiveAgency } from "@/server/session";
import { listTemplates, whatsappAccount } from "@/server/whatsapp";
import { Flash, type SearchParams } from "../../crm-ui";
import { createTemplateAction, deleteTemplateAction, reviewTemplateAction, updateTemplateAction } from "../../whatsapp-actions";

const STATUS_TONE: Record<keyof typeof TEMPLATE_STATUS_LABELS, ChipTone> = { en_revision: "amber", aprobada: "green", rechazada: "red" };

/**
 * Plantillas de WhatsApp (SPEC-007, alcance 16): los mensajes que se pueden enviar pasadas 24 horas
 * desde el último mensaje del cliente. En el simulador se aprueban solas y el administrador puede
 * simular la revisión de Meta; con el número de Meta, Meta las revisa (parte 3).
 */
export default async function PlantillasWhatsAppPage({ searchParams }: { searchParams: SearchParams }) {
  const { user, active } = await requireActiveAgency();
  const sp = firstParams(await searchParams);
  const isAdmin = can(active.role, "inbox.manage");
  const [templates, wa] = await withUser(getDb(), user, (tx) => Promise.all([listTemplates(tx, user.id, active.agencyId), whatsappAccount(tx, active.agencyId)]));
  const sim = wa.mode === "simulador";

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon="smartphone"
        eyebrow={isAdmin ? <Link href="/app/configuracion/canales#whatsapp" className={linkButtonClass}>Canales de entrada</Link> : <Link href="/app/bandeja" className={linkButtonClass}>Bandeja</Link>}
        title="Plantillas de WhatsApp"
      >
        <p className="text-sm text-slate-600">
          Pasadas 24 horas desde el último mensaje del cliente, WhatsApp solo deja escribirle con una plantilla aprobada. Los campos van como <code className="rounded bg-slate-100 px-1">{"{{1}}"}</code>, <code className="rounded bg-slate-100 px-1">{"{{2}}"}</code>… y se llenan al enviarla desde la bandeja.
        </p>
      </PageHeader>
      <Flash sp={sp} />
      {sim && <Notice>Con el simulador, las plantillas nuevas quedan aprobadas al instante. Para ensayar una rechazada, usa «Simular la revisión de Meta» en cada plantilla.</Notice>}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card title={`Plantillas (${templates.length})`} icon="list" bodyClassName="px-4">
          {templates.length === 0 ? (
            <div className="py-3">
              <Notice>{isAdmin ? "No hay plantillas. Crea la primera con el formulario; al encender el simulador se crean tres de ejemplo." : "El administrador aún no ha creado plantillas."}</Notice>
            </div>
          ) : (
            <ul>
              {templates.map((t) => (
                <li key={t.id} id={`plantilla-${t.id}`} className="scroll-mt-20 border-b border-slate-100 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="font-semibold text-slate-900">{t.name}</code>
                    <Chip tone={STATUS_TONE[t.status]}>{TEMPLATE_STATUS_LABELS[t.status]}</Chip>
                    <span className="text-xs text-slate-600">{TEMPLATE_CATEGORY_LABELS[t.category]} · {t.paramCount === 0 ? "sin campos" : t.paramCount === 1 ? "1 campo" : `${t.paramCount} campos`}</span>
                  </div>
                  <p className="mt-1 text-sm whitespace-pre-wrap [overflow-wrap:anywhere] text-slate-700">{t.body}</p>
                  {t.status === "rechazada" && t.rejectedReason && (
                    <p className="mt-1 text-sm text-red-800">
                      <b>Motivo del rechazo:</b> {t.rejectedReason}
                    </p>
                  )}
                  {isAdmin && (
                    <div className="mt-2 flex flex-col gap-2">
                      <details>
                        <summary className="cursor-pointer text-sm font-medium text-brand-text">Editar</summary>
                        <ActionForm action={updateTemplateAction} className="mt-2 flex flex-col gap-3">
                          <input type="hidden" name="templateId" value={t.id} />
                          <Field label="Tipo">
                            <Select name="category" defaultValue={t.category} required>
                              <option value="servicio">Servicio (sobre un viaje o consulta del cliente)</option>
                              <option value="promocion">Promoción (ofertas; el cliente puede bloquearlas)</option>
                            </Select>
                          </Field>
                          <Field label="Texto">
                            <Textarea name="templateBody" defaultValue={t.body} required maxLength={1024} rows={4} />
                          </Field>
                          {!sim && <p className="text-xs text-slate-600">Al guardar, vuelve a revisión.</p>}
                          <div>
                            <button className={buttonClass}>Guardar cambios</button>
                          </div>
                        </ActionForm>
                      </details>
                      {sim && (
                        <details>
                          <summary className="cursor-pointer text-sm font-medium text-brand-text">Simular la revisión de Meta</summary>
                          <div className="mt-2 flex flex-col gap-2">
                            <ActionForm action={reviewTemplateAction}>
                              <input type="hidden" name="templateId" value={t.id} />
                              <input type="hidden" name="decision" value="aprobada" />
                              <button className={secondaryButtonClass}>Aprobar</button>
                            </ActionForm>
                            <ActionForm action={reviewTemplateAction} className="flex flex-col gap-2">
                              <input type="hidden" name="templateId" value={t.id} />
                              <input type="hidden" name="decision" value="rechazada" />
                              <Field label="Motivo del rechazo">
                                <Input name="rejectedReason" required maxLength={300} placeholder="Ej.: El texto parece promoción, no servicio" />
                              </Field>
                              <div>
                                <button className={secondaryButtonClass}>Rechazar</button>
                              </div>
                            </ActionForm>
                          </div>
                        </details>
                      )}
                      <details>
                        <summary className="cursor-pointer text-sm text-red-700">Borrar esta plantilla</summary>
                        <form action={deleteTemplateAction} className="mt-1">
                          <input type="hidden" name="templateId" value={t.id} />
                          <p className="text-sm text-slate-700">No se puede deshacer. Los mensajes ya enviados con ella no cambian.</p>
                          <button className="mt-1 rounded border border-red-300 px-3 py-1 text-sm font-medium text-red-700 hover:bg-red-50">Sí, borrar</button>
                        </form>
                      </details>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        {isAdmin && (
          <Card title="Nueva plantilla" icon="plus">
            <ActionForm action={createTemplateAction} className="flex flex-col gap-3">
              <Field label="Nombre (en minúsculas, sin espacios: se ajusta solo)">
                <Input name="templateTitle" required maxLength={60} placeholder="Ej.: cotizacion_lista" />
              </Field>
              <Field label="Tipo">
                <Select name="category" defaultValue="servicio" required>
                  <option value="servicio">Servicio (sobre un viaje o consulta del cliente)</option>
                  <option value="promocion">Promoción (ofertas; el cliente puede bloquearlas)</option>
                </Select>
              </Field>
              <Field label="Texto">
                <Textarea name="templateBody" required maxLength={1024} rows={5} placeholder="Hola {{1}}, tu cotización para {{2}} está lista. ¿Te la explico?" />
              </Field>
              <p className="text-xs text-slate-600">Hasta 10 campos, numerados seguidos desde {"{{1}}"}. {sim ? "Con el simulador queda aprobada al instante." : "Meta la revisa antes de poder usarla."}</p>
              <button className={buttonClass}>Crear plantilla</button>
            </ActionForm>
          </Card>
        )}
      </div>
    </div>
  );
}
