// SPEC-004 parte 3: respuesta del cliente (alcance 13) y ofrecer marcar la oportunidad como ganada
// cuando el cliente acepta. El envío está en ../send-quote-dialog.tsx (SPEC-011).
import Link from "next/link";
import { ActionForm, Input } from "@/components/form";
import { CancelDialogButton, ConfirmDialog } from "@/components/confirm-dialog";
import { Icon } from "@/components/icons";
import { Field, buttonClass, secondaryButtonClass } from "@/components/ui";
import { PendingButton } from "@/components/unsaved-guard";
import { formatQuoteNumber } from "@/domain/quotes";
import { moveOpportunityAction } from "../../crm-actions";
import { decideQuoteAction } from "../../quote-actions";

const dangerClass = "inline-flex items-center justify-center gap-2 rounded border border-red-300 bg-surface px-4 py-2 text-sm font-medium text-red-800 hover:bg-red-50";

/** Versión enviada: marcar lo que respondió el cliente (alcance 13). */
export function ClientAnswer({ versionId, version, expired, bare }: { versionId: string; version: number; expired: boolean; bare?: boolean }) {
  const buttons = (
      <div className={`${bare ? "" : "mt-3 "}flex flex-col gap-2 sm:flex-row sm:flex-wrap`}>
        <ConfirmDialog title={`¿El cliente aceptó la versión ${version}?`} triggerClassName={buttonClass} trigger={<><Icon name="done" className="size-4" /> El cliente aceptó esta versión</>}>
          <ActionForm action={decideQuoteAction} className="flex flex-col gap-3 text-sm">
            <input type="hidden" name="versionId" value={versionId} />
            <input type="hidden" name="decision" value="aceptada" />
            <p>La versión {version} queda como <strong>Aceptada</strong>, con tu nombre y la hora en la auditoría. No se puede deshacer. Después te ofrecemos marcar el viaje como ganado.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <CancelDialogButton className={secondaryButtonClass} />
              <PendingButton className={buttonClass}>Sí, la aceptó</PendingButton>
            </div>
          </ActionForm>
        </ConfirmDialog>
        <ConfirmDialog title={`¿El cliente rechazó la versión ${version}?`} triggerClassName={dangerClass} trigger="El cliente la rechazó">
          <ActionForm action={decideQuoteAction} className="flex flex-col gap-3 text-sm">
            <input type="hidden" name="versionId" value={versionId} />
            <input type="hidden" name="decision" value="rechazada" />
            <p>La versión {version} queda como <strong>Rechazada</strong>. No se puede deshacer. Si el cliente quiere otra propuesta, crea una versión nueva.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <CancelDialogButton className={secondaryButtonClass} />
              <PendingButton className={dangerClass}>Sí, la rechazó</PendingButton>
            </div>
          </ActionForm>
        </ConfirmDialog>
      </div>
  );
  if (bare) return buttons;
  return (
    <section className="rounded border border-line bg-surface p-4 shadow-[0_2px_2px_rgba(0,0,0,0.05)]">
      <h2 className="font-semibold text-slate-900">¿Qué respondió el cliente?</h2>
      <p className="mt-1 text-sm text-slate-600">
        {expired ? "La vigencia ya pasó, pero puedes marcar la respuesta si el cliente la dio." : "Cuando el cliente te conteste, márcalo aquí para que el equipo lo vea."}
      </p>
      {buttons}
    </section>
  );
}

/** Cotización aceptada con la oportunidad abierta: ofrecer marcarla ganada (alcance 13). */
export function WinOffer({ opportunityId, wonStageId, number, version, versionId }: { opportunityId: string; wonStageId: string; number: number; version: number; versionId: string }) {
  return (
    <section id="ganada" className="rounded border-2 border-emerald-300 bg-surface p-4 shadow-[0_2px_2px_rgba(0,0,0,0.05)]">
      <h2 className="flex items-center gap-2 font-semibold text-slate-900">
        <Icon name="done" className="size-5 text-emerald-700" /> ¿Marcamos el viaje como ganado?
      </h2>
      <p className="mt-1 mb-3 text-sm text-slate-600">El cliente aceptó. Si ya cerraste la venta, escribe la evidencia (por ejemplo, el número de reserva o el abono).</p>
      <ActionForm action={moveOpportunityAction} className="flex flex-col gap-3">
        <input type="hidden" name="opportunityId" value={opportunityId} />
        <input type="hidden" name="stageId" value={wonStageId} />
        <input type="hidden" name="back" value={`/app/cotizaciones/${versionId}`} />
        <Field label="Evidencia">
          <Input name="wonEvidence" required maxLength={500} defaultValue={`Aceptó la cotización N.º ${formatQuoteNumber(number)}, versión ${version}`} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <PendingButton className={buttonClass}>Marcar ganada</PendingButton>
          <Link href={`/app/oportunidades/${opportunityId}`} className={secondaryButtonClass}>Todavía no</Link>
        </div>
      </ActionForm>
    </section>
  );
}
