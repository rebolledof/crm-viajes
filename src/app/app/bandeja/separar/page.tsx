import Link from "next/link";
import { ActionForm } from "@/components/form";
import { Icon } from "@/components/icons";
import { Card, Notice, PageHeader, buttonClass, secondaryButtonClass } from "@/components/ui";
import { getDb, withUser } from "@/db/client";
import { CHANNEL_LABELS, isInboxFilter } from "@/domain/inbox";
import { firstParams, isUuid } from "@/domain/params";
import { formatPhone } from "@/domain/phone";
import { can } from "@/domain/permissions";
import { AppError, ERROR_MESSAGES } from "@/server/errors";
import { separationPreview } from "@/server/identity";
import { requireActiveAgency } from "@/server/session";
import { fechaHora, type SearchParams } from "../../crm-ui";
import { separateContactAction } from "../../inbox-actions";
import { ListCheckbox } from "./extra-checkbox";

/**
 * SPEC-005 alcance 5: "No, es otra persona". Muestra qué pasa al contacto nuevo, con casillas, y
 * pide confirmación porque no se deshace con un botón. Nada se borra.
 */
export default async function SepararPage({ searchParams }: { searchParams: SearchParams }) {
  const { user, active } = await requireActiveAgency();
  const sp = firstParams(await searchParams);
  const id = sp.c && isUuid(sp.c) ? sp.c : null;
  const f = isInboxFilter(sp.f) ? sp.f : "todas";
  const back = `/app/bandeja?f=${f}${id ? `&c=${id}` : ""}`;
  const preview = id
    ? await withUser(getDb(), user, (tx) => separationPreview(tx, user.id, active.agencyId, id)).catch((e: unknown) => {
        if (e instanceof AppError && (e.code === "not_found" || e.code === "identity_not_pending")) return e.code;
        throw e;
      })
    : "not_found";

  if (typeof preview === "string" || !can(active.role, "crm.write")) {
    return (
      <div className="flex flex-col gap-3">
        <PageHeader icon="users" title="Separar en un contacto nuevo" />
        <Notice tone="error">{typeof preview === "string" ? ERROR_MESSAGES[preview] : ERROR_MESSAGES.permission_denied}</Notice>
        <Link href={back} className={secondaryButtonClass + " self-start"}>Volver a la Bandeja</Link>
      </div>
    );
  }

  const c = preview.conversation;
  const written = c.writtenName ?? "";
  const old = preview.contact.name;
  const matched = c.matchedBy === "telefono" && c.writtenPhone ? `el teléfono ${formatPhone(c.writtenPhone)}` : c.writtenEmail ? `el correo ${c.writtenEmail}` : "un dato";
  const opp = preview.opportunity;

  return (
    <div className="flex flex-col gap-3">
      <PageHeader icon="users" eyebrow={<Link href={back} className="hover:underline">← Volver a la conversación</Link>} title={`Crear el contacto de ${written}`} />
      <Notice>
        {written} escribió por {CHANNEL_LABELS[c.channel].toLowerCase()} el {fechaHora.format(c.createdAt)} con {matched}, que ya era de <b>{old}</b>. Si no es la misma persona, crea su propio contacto.
        Nada se borra: solo cambia de contacto, y en el historial de los dos queda quién lo hizo.
      </Notice>
      <ActionForm action={separateContactAction} className="flex flex-col gap-3">
        <input type="hidden" name="conversationId" value={c.id} />
        <input type="hidden" name="f" value={f} />
        <Card title={`Pasará a ${written}`} icon="users">
          <ul className="flex flex-col gap-2 text-sm text-slate-800">
            <li className="flex items-start gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2">
              <Icon name="done" className="mt-0.5 size-4 text-emerald-700" />
              <span>El nombre <b>{written}</b> y este mensaje de {CHANNEL_LABELS[c.channel].toLowerCase()}</span>
            </li>
            {[...preview.movingPhones.map((p) => `El teléfono ${formatPhone(p)}`), ...preview.movingEmails.map((e) => `El correo ${e}`)].map((t) => (
              <li key={t} className="flex items-start gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2">
                <Icon name="done" className="mt-0.5 size-4 text-emerald-700" />
                <span>{t}, que llegó en este mensaje, y el permiso de privacidad que aceptó</span>
              </li>
            ))}
            {opp && (
              <li>
                <ListCheckbox name="moveOpportunity" value="on" defaultChecked>
                  El viaje que creó este mensaje: <b>{opp.destination || "destino sin definir"}</b> · {opp.stageName}
                  {opp.openTasks > 0 ? `, con ${opp.openTasks === 1 ? "su tarea abierta" : `sus ${opp.openTasks} tareas abiertas`}` : ""}
                </ListCheckbox>
              </li>
            )}
          </ul>
          {(preview.stayingPhone || preview.stayingEmail) && (
            <p className="mt-3 text-sm text-slate-700">
              {preview.stayingPhone && <>El teléfono {formatPhone(preview.stayingPhone)} ya era de {old} y se queda con él. </>}
              {preview.stayingEmail && <>El correo {preview.stayingEmail} ya era de {old} y se queda con él. </>}
              Un teléfono o correo no puede estar en dos clientes. Si {written} te da otro, agrégalo después en su ficha.
            </p>
          )}
          {preview.movingPhones.length === 0 && preview.movingEmails.length === 0 && (
            <p role="alert" className="mt-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
              {written} quedará sin teléfono ni correo, porque escribió con los datos de {old}. Para responderle tendrás que conseguir otro dato y agregarlo en su ficha.
            </p>
          )}
        </Card>
        {preview.others.length > 0 && (
          <Card title="Otros mensajes con el mismo nombre" icon="inbox">
            <p className="mb-2 text-sm text-slate-700">Están en {old}. Márcalos solo si también son de {written}.</p>
            <ul className="flex flex-col gap-2">
              {preview.others.map((o) => (
                <li key={o.id}>
                  <ListCheckbox name="extra" value={o.id}>
                    {CHANNEL_LABELS[o.channel]} · {fechaHora.format(o.createdAt)} · escrito por {o.writtenName}
                  </ListCheckbox>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <div className="flex flex-wrap items-start gap-2">
          {/* No se deshace con un botón: se pide confirmar (lista de usabilidad). */}
          <details className="group">
            <summary className={`${buttonClass} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>Crear contacto y mover lo marcado</summary>
            <div className="mt-2 max-w-md rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <p>Se crea {written} y lo marcado pasa a su contacto. No hay botón para deshacerlo: habría que mover los datos a mano.</p>
              <button className={`${buttonClass} mt-2`}>Sí, crear y mover</button>
            </div>
          </details>
          <Link href={back} className={secondaryButtonClass}>Cancelar</Link>
        </div>
      </ActionForm>
    </div>
  );
}
