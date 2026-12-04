import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ActionForm, Input } from "@/components/form";
import { CancelDialogButton, ConfirmDialog } from "@/components/confirm-dialog";
import { Icon } from "@/components/icons";
import { Card, Field, Notice, PageHeader, buttonClass, linkButtonClass, secondaryButtonClass } from "@/components/ui";
import { getDb, withUser } from "@/db/client";
import { chatSnippet } from "@/domain/chat";
import { embedSnippet } from "@/domain/inbox";
import { firstParams } from "@/domain/params";
import { can } from "@/domain/permissions";
import { getInboxSettings } from "@/server/inbox";
import { whatsappAccount } from "@/server/whatsapp";
import { requireActiveAgency } from "@/server/session";
import { Flash, type SearchParams } from "../../crm-ui";
import { updateInboxSettingsAction } from "../../inbox-actions";
import { purgeSimulatedAction, setWhatsAppModeAction } from "../../whatsapp-actions";
import { ActiveCheckbox } from "./active-checkbox";
import { CopyField } from "./copy-field";

/** Configuración › Canales de entrada (SPEC-003, alcance 13). Solo administradores. */
export default async function CanalesPage({ searchParams }: { searchParams: SearchParams }) {
  const { user, active } = await requireActiveAgency();
  if (!can(active.role, "inbox.manage")) redirect("/app?error=permission_denied");
  const sp = firstParams(await searchParams);
  const [s, wa] = await withUser(getDb(), user, (tx) => Promise.all([getInboxSettings(tx, user.id, active.agencyId), whatsappAccount(tx, active.agencyId)]));
  const h = await headers();
  // El enlace usa la dirección por la que se abrió esta página (también sirve en la vista previa).
  const origin = h.get("host") ? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}` : (process.env.NEXT_PUBLIC_SITE_URL ?? "");
  const formUrl = s.form ? `${origin}/f/${s.form.publicKey}` : null;
  const chatScript = s.chat ? `${origin}/c/${s.chat.publicKey}/burbuja.js` : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon="inbox" eyebrow={<Link href="/app/bandeja" className={linkButtonClass}>Bandeja</Link>} title="Canales de entrada">
        <p className="text-sm text-slate-600">Por dónde llegan los mensajes a la bandeja de {active.agencyName} y cuánto pueden esperar una respuesta.</p>
      </PageHeader>
      <Flash sp={sp} />

      <ActionForm action={updateInboxSettingsAction} className="flex flex-col gap-4">
        <Card title="1. Formulario web" icon="form">
          <div className="flex flex-col gap-3">
            <p className="text-sm text-slate-700">
              Cada envío crea el cliente (o usa el que ya existe con ese teléfono o correo), un viaje en la primera etapa del embudo con sus tareas automáticas, y un mensaje en la bandeja.
            </p>
            <ActiveCheckbox saved={s.form?.active ?? false} />
            {formUrl && (
              <>
                <CopyField id="enlace-formulario" label="Enlace del formulario (para botones, redes o la firma del correo)" value={formUrl} />
                <CopyField id="codigo-formulario" label="Código para ponerlo dentro de la web de la agencia" value={embedSnippet(formUrl)} multiline />
                <p className="text-sm">
                  <a href={formUrl} target="_blank" rel="noopener noreferrer" className={linkButtonClass}>Abrir el formulario en otra pestaña</a>
                </p>
              </>
            )}
          </div>
        </Card>

        <Card title="2. Chat web" icon="message">
          <div className="flex flex-col gap-3">
            <p className="text-sm text-slate-700">
              Una burbuja en la web de la agencia. El visitante deja su nombre y su teléfono o correo, y conversa con el equipo; lo que respondes en la bandeja le aparece en la misma ventana. El chat no crea viaje: lo creas tú desde el mensaje si es una consulta de viaje.
            </p>
            <ActiveCheckbox saved={s.chat?.active ?? false} name="chatActive" label="Recibir mensajes por el chat" />
            {!s.chat?.active && <p className="text-sm text-slate-600">El chat está apagado: la burbuja avisa que no está recibiendo mensajes. Pruébalo primero y enciéndelo cuando estés listo.</p>}
            {chatScript && (
              <>
                <CopyField id="codigo-chat" label="Código para pegar en la web de la agencia, antes de </body>" value={chatSnippet(chatScript)} multiline />
                <p className="text-sm">
                  <Link href="/app/configuracion/canales/prueba-chat" className={linkButtonClass}>Probar el chat en una página de ejemplo</Link>
                </p>
              </>
            )}
          </div>
        </Card>

        <Card title="3. Aviso de privacidad" icon="shield">
          <div className="flex flex-col gap-2">
            <Field label="Enlace al aviso de privacidad de la agencia">
              <Input name="privacyUrl" type="url" defaultValue={s.privacyUrl ?? ""} maxLength={500} placeholder="https://www.tuagencia.com/privacidad" />
            </Field>
            {!s.privacyUrl && <Notice>Mientras no pongas el enlace, el formulario y el chat muestran un texto de ejemplo marcado como borrador. Antes de recibir clientes reales, publica el aviso de la agencia y pega aquí su enlace.</Notice>}
          </div>
        </Card>

        <Card title="4. Tiempo máximo sin respuesta" icon="clock">
          <div className="flex flex-col gap-2">
            <Field label="Minutos (en horario laboral)">
              <Input name="maxMinutes" type="number" min={5} max={1440} step={1} required defaultValue={s.maxMinutes} className="max-w-32" />
            </Field>
            <p className="text-sm text-slate-600">
              Si un cliente espera más que esto, su mensaje sale en rojo como <b>sin responder</b> y tú ves la alerta. El reloj solo corre dentro del horario de la agencia (<Link href="/app/seguimientos" className={linkButtonClass}>Tareas automáticas › Horario</Link>). Aplica a los mensajes que lleguen desde ahora.
            </p>
          </div>
        </Card>

        <Card title="Próximamente" icon="message">
          <p className="text-sm text-slate-600">El correo de la agencia (Gmail) llega en la siguiente entrega. Instagram y Messenger, más adelante.</p>
        </Card>

        <div>
          <button className={buttonClass}>Guardar</button>
        </div>
      </ActionForm>

      <Card title="WhatsApp" icon="smartphone" id="whatsapp">
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-slate-700">
            Los mensajes de WhatsApp llegan a la bandeja y se responden desde aquí, con su estado (enviado, entregado, leído). Pasadas 24 horas desde el último mensaje del cliente, WhatsApp solo deja enviar plantillas aprobadas.
          </p>
          {sp.ok === "simulador_borrado" && (
            <Notice tone="ok">
              Se borraron {sp.borrados ?? "0"} clientes de prueba con sus mensajes y archivos.
              {sp.conservados && sp.conservados !== "0" ? ` Se conservaron ${sp.conservados} porque tienen una cotización (las cotizaciones no se borran); siguen marcados como simulados.` : ""}
            </Notice>
          )}
          <form action={setWhatsAppModeAction} className="flex flex-col gap-2">
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-medium text-slate-800">¿Cómo funciona WhatsApp en esta agencia?</legend>
              <label className="flex items-start gap-2">
                <input type="radio" name="mode" value="apagado" defaultChecked={wa.mode === "apagado"} className="mt-1" />
                <span><b>Apagado.</b> No llegan mensajes de WhatsApp. Los que ya llegaron siguen en la bandeja.</span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" name="mode" value="simulador" defaultChecked={wa.mode === "simulador"} className="mt-1" />
                <span>
                  <b>Simulador.</b> Para el demo y las pruebas: un celular de prueba dentro del CRM. Cualquier asesor lo puede usar; nada sale a WhatsApp y los clientes de prueba quedan marcados «Simulado».
                </span>
              </label>
              <label className="flex items-start gap-2 text-slate-500">
                <input type="radio" name="mode" value="meta" disabled defaultChecked={wa.mode === "meta"} className="mt-1" />
                <span><b>Número de WhatsApp (Meta).</b> Llega en la siguiente entrega, con una guía paso a paso para conectar el número de prueba de Meta.</span>
              </label>
            </fieldset>
            <div>
              <button className={buttonClass}>Guardar modo de WhatsApp</button>
            </div>
          </form>
          {wa.mode === "simulador" && (
            <p className="flex flex-wrap gap-x-4 gap-y-1">
              <Link href="/app/simulador" className={linkButtonClass}>
                Abrir el simulador
              </Link>
              <Link href="/app/configuracion/plantillas-whatsapp" className={linkButtonClass}>
                Plantillas de WhatsApp
              </Link>
            </p>
          )}
          {wa.mode !== "simulador" && (
            <p>
              <Link href="/app/configuracion/plantillas-whatsapp" className={linkButtonClass}>
                Plantillas de WhatsApp
              </Link>
            </p>
          )}
          <div className="border-t border-slate-100 pt-3">
            <p className="text-slate-700">Antes de empezar con clientes reales, borra lo que se probó en el simulador.</p>
            <div className="mt-2">
              <ConfirmDialog title="¿Borrar los datos del simulador?" triggerClassName={secondaryButtonClass} trigger={<><Icon name="trash" className="size-4" /> Borrar datos del simulador</>}>
                <p className="text-sm text-slate-700">
                  Se borran los clientes de prueba del simulador con sus mensajes, archivos, viajes y tareas. No toca a ningún cliente real. Si un cliente de prueba tiene una cotización, se conserva (las cotizaciones no se borran) y sigue marcado como simulado.
                </p>
                <p className="text-sm font-medium text-slate-900">No se puede deshacer.</p>
                <form action={purgeSimulatedAction} className="flex flex-wrap justify-end gap-2">
                  <CancelDialogButton className={secondaryButtonClass} />
                  <button className="inline-flex items-center gap-1.5 rounded bg-red-700 px-3 py-2 text-sm font-medium text-white hover:bg-red-800">Sí, borrar</button>
                </form>
              </ConfirmDialog>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}
