import { isUuid } from "@/domain/params";

/** Errores de negocio estables (briefing 15.3). El mensaje es para la persona usuaria. */
export const ERROR_MESSAGES = {
  permission_denied: "No tienes permiso para hacer esto.",
  not_found: "No encontramos lo que buscas.",
  invalid_input: "Revisa los datos del formulario.",
  conversation_has_opportunity: "Este mensaje ya tiene un viaje. Ábrelo desde la tarjeta \"Qué hacer ahora\".",
  assignee_read_only: "Esa persona tiene rol de solo lectura y no puede responder. Asigna el mensaje a un asesor o administrador.",
  invitation_invalid: "La invitación no es válida: venció, ya se usó, fue revocada o es para otro correo.",
  slug_taken: "Ya existe una agencia con ese nombre. Prueba con otro.",
  not_authenticated: "Tu sesión terminó. Vuelve a iniciar sesión.",
  access_revoked: "Tu acceso a la agencia fue retirado. Pide al administrador una invitación nueva para volver a entrar.",
  duplicate_contact: "Ya existe un cliente con ese teléfono o correo en tu agencia.",
  invalid_phone: "El teléfono no es válido. Escríbelo con indicativo si no es de Colombia.",
  invalid_amount: "El presupuesto no es válido para esa moneda.",
  lost_reason_required: "Para marcarla perdida elige un motivo.",
  lost_note_required: "Con el motivo \"Otro\" escribe una nota.",
  won_evidence_required: "Para marcarla ganada escribe la evidencia (por ejemplo, número de reserva).",
  result_required: "Para completar la tarea escribe el resultado.",
  not_active_member: "Esa persona no es miembro activo de la agencia.",
  last_stage_of_kind: "Debe quedar al menos una etapa activa de cada tipo (abierta, ganada y perdida).",
  stage_inactive: "Esa etapa está desactivada.",
  already_owned: "Otra persona ya tomó este viaje. Si debe quedar a tu nombre, pídeselo o cámbialo en «Editar datos».",
  stage_name_taken: "Ya existe una etapa con ese nombre.",
  simulated_contact: "Es un cliente de prueba del simulador de WhatsApp: escríbele desde su mensaje en la Bandeja.",
  whatsapp_blocked: "El cliente retiró el permiso para escribirle por WhatsApp. Usa otro canal o, si lo volvió a dar, actualiza el permiso en su ficha.",
  no_phone: "El cliente no tiene teléfono.",
  identity_reply_blocked:
    "Esta persona no escribió con ese medio. Mientras no confirmes quién es, la respuesta solo puede ir al teléfono o correo con que escribió. Confirma si es la misma persona o crea su cliente, y luego responde.",
  phone_unverified: "El teléfono llegó por el formulario web y está sin verificar. Confírmalo en la ficha del cliente para usarlo.",
  email_unverified: "El correo llegó por el formulario web y está sin verificar. Confírmalo en la ficha del cliente para usarlo.",
  reopen_reason_required: "Para reabrir un viaje cerrado escribe el motivo.",
  task_locked: "Esta tarea automática no permite ese cambio. Pídeselo a un administrador.",
  personal_templates_off: "El administrador no ha habilitado las plantillas personales.",
  stage_required: "Elige la etapa que dispara la plantilla.",
  no_email: "El cliente no tiene correo.",
  email_blocked: "El cliente retiró el permiso para escribirle por correo. Usa otro canal o, si lo volvió a dar, actualiza el permiso en su ficha.",
  task_contact_mismatch: "Ese viaje es de otro cliente. Elige uno del mismo cliente o ninguno.",
  invalid_color: "El color debe ir como #RRGGBB, por ejemplo #0F6E6E.",
  logo_too_big: "El logo pesa más de 512 KB. Usa una imagen más liviana.",
  logo_type: "El logo debe ser una imagen PNG, WebP o JPG.",
  channel_closed: "Este formulario no está recibiendo mensajes por ahora. Escríbenos por otro medio.",
  rate_limited: "Recibimos muchos envíos seguidos. Espera unos minutos y vuelve a intentarlo.",
  shortcut_taken: "Ya existe una respuesta guardada con ese atajo. Usa otro.",
  quote_version_locked: "Esta versión ya se envió y no se puede cambiar. Crea una versión nueva para hacer el cambio.",
  invalid_quote_transition: "Ese cambio de estado no es posible para esta versión.",
  quote_no_items: "Agrega al menos un servicio antes de enviar la cotización.",
  exchange_rate_required: "Escribe el tipo de cambio que usaste (por ejemplo 4.000 pesos por dólar).",
  valid_until_required: "Escribe hasta qué fecha es válida la cotización.",
  valid_until_past: "La fecha de validez ya pasó. Elige hoy o una fecha posterior.",
  amount_too_large: "El importe es demasiado grande (máximo 999.999.999.999). Revisa la cantidad, el precio y el tipo de cambio.",
  quote_last_version: "No se puede borrar la única versión de una cotización.",
  quote_already_sent: "Esta versión ya se envió, quizá otra persona lo hizo hace un momento. Recarga la página para verla; para un cambio, crea una versión nueva.",
  quote_already_decided: "Alguien ya marcó la respuesta del cliente en esta versión. Recarga la página para ver cómo quedó.",
  quote_already_accepted: "Otra versión de esta cotización ya está aceptada. Solo una versión puede quedar aceptada.",
  pdf_failed: "No pudimos generar el PDF de la cotización. No se guardó ningún cambio: inténtalo de nuevo y, si se repite, avísanos.",
  identity_not_owner: "Solo quien atiende este mensaje o un administrador puede hacerlo.",
  identity_not_pending: "Alguien ya confirmó o separó este mensaje. Recarga la página para ver cómo quedó.",
  whatsapp_window_closed: "Pasaron 24 horas desde el último mensaje del cliente. Usa una plantilla aprobada.",
  template_not_approved: "Esa plantilla no está aprobada. Elige una aprobada en la lista.",
  template_params: "Llena todos los campos de la plantilla, cada uno en una sola línea.",
  template_name_taken: "Ya existe una plantilla con ese nombre. Usa otro.",
  template_body: "Revisa el texto: los campos van como {{1}}, {{2}}… seguidos y sin saltar números (máximo 10).",
  simulator_off: "El simulador de WhatsApp está apagado. El administrador lo enciende en Configuración › Canales.",
  sim_phone_taken: "Ese teléfono es de un cliente real de la agencia. En el simulador usa un número inventado, por ejemplo 300 555 0123.",
  file_too_big: "El archivo pesa más de 2,5 MB. En el simulador usa uno más liviano.",
  file_type: "Ese tipo de archivo no se puede enviar por WhatsApp. Usa una foto (JPG o PNG), un audio, un video MP4, un PDF, Word o Excel.",
  whatsapp_not_connected: "WhatsApp no está conectado en esta agencia. El administrador lo enciende en Configuración › Canales.",
  gmail_no_configurado: "Falta configurar la app de Google del CRM (ID y secreto de cliente en Vercel). Sigue la guía de Gmail y vuelve a intentarlo.",
  gmail_cancelado: "No se conectó Gmail porque no se aceptó el permiso en Google. Pulsa «Conectar Gmail» otra vez y acepta leer y enviar correos.",
  gmail_permisos: "Google no dio todos los permisos. Vuelve a conectar y deja marcadas las casillas de leer y enviar correos.",
  gmail_otra_cuenta: "Esa cuenta de Google no es la de la app del CRM. En modo personal solo se puede conectar la cuenta que creó la app.",
  gmail_vencido: "El intento de conexión venció o se hizo en otra pestaña. Pulsa «Conectar Gmail» otra vez desde Canales.",
  gmail_config: "Google rechazó la configuración de la app del CRM. Revisa en Vercel el ID y el secreto de cliente, y en Google que la dirección de vuelta sea la de la guía; luego vuelve a conectar.",
  gmail_fallo_revision: "No se pudo revisar Gmail ahora. Si la tarjeta de Correo dice que se perdió la conexión, vuelve a conectar; si no, inténtalo en un minuto.",
  gmail_fallo_conexion: "Google no respondió bien al conectar. Espera un momento y vuelve a intentarlo.",
  quote_draft_exists: "Otra persona acaba de crear la versión nueva de esta cotización. Recarga la página para abrirla.",
  // SPEC-011: enviar la cotización desde el CRM.
  quote_not_sendable: "Esa versión no se puede mandar: solo se envían versiones ya enviadas o aceptadas, al cliente de su viaje.",
  quote_channel_unavailable: "Ese canal no está disponible para mandar la cotización. Elige otro o usa «Solo congelar; lo mando yo».",
  gmail_not_connected: "Esta agencia no tiene Gmail conectado. Un administrador lo conecta en Configuración › Canales; mientras tanto, usa «Solo congelar; lo mando yo».",
  quote_expired_resend: "Esta versión ya venció. Para mandarla otra vez, crea una versión nueva con otra vigencia.",
  quote_template_missing: "Pasaron 24 horas desde el último mensaje del cliente y la plantilla «cotizacion_lista» no está aprobada. Un administrador la aprueba en Plantillas de WhatsApp; mientras tanto, usa el correo o «Solo congelar; lo mando yo».",
  quote_whatsapp_unavailable: "WhatsApp todavía no está conectado para este cliente (falta el número de Meta). Usa el correo o «Solo congelar; lo mando yo».",
  quote_delivery_failed: "La cotización quedó enviada (congelada y con su PDF), pero el mensaje no se entregó. Abajo ves el motivo y «Reintentar».",
  quote_identity_unconfirmed: "Primero confirma en la Bandeja que quien escribió es este cliente: la cotización lleva sus datos.",
  quote_delivery_failed_here: "La cotización quedó enviada (congelada y con su PDF), pero el mensaje no se entregó. El motivo está debajo del mensaje; pulsa «Reintentar».",
  quote_no_whatsapp_conversation: "El cliente no ha escrito por WhatsApp. Mándala por correo o usa «Solo congelar; lo mando yo».",
  quote_message_required: "Escribe el mensaje que acompaña la cotización.",
  quote_message_too_long: "El mensaje es muy largo: hasta 1.000 caracteres por WhatsApp y 4.000 por correo. Acórtalo.",
  quote_subject_required: "Escribe el asunto del correo.",
} as const;

export type ErrorCode = keyof typeof ERROR_MESSAGES;

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    /** Dato extra para la interfaz, por ejemplo el contacto que ya existe. */
    public readonly detail?: string,
    /** Campo del formulario que causó el error, por ejemplo "phone.1" (nombre e índice). */
    public readonly field?: string,
  ) {
    super(code);
    this.name = "AppError";
  }
}

/** Un identificador malformado (formulario alterado, URL editada) es "no encontrado", no un error interno. */
export function requireIds(...ids: (string | null | undefined)[]): void {
  for (const id of ids) if (id != null && !isUuid(id)) throw new AppError("not_found");
}

/** Error de validación ligado a un campo, para resaltarlo en el formulario. */
export function fieldError(code: ErrorCode, field: string): AppError {
  return new AppError(code, undefined, field);
}

/** Mensajes más precisos cuando se sabe qué campo falló. */
const FIELD_MESSAGES: Record<string, string> = {
  "invalid_input:fullName": "Escribe el nombre (máximo 160 caracteres).",
  "invalid_input:email": "Ese correo no tiene un formato válido.",
  "invalid_input:language": "El idioma va con 2 letras, por ejemplo es o en.",
  "invalid_input:travelStart": "Revisa la fecha de ida.",
  "invalid_input:travelEnd": "La fecha de regreso no puede ser anterior a la de ida.",
  "invalid_input:travelers": "Los viajeros deben ser un número entre 1 y 999.",
  "invalid_input:title": "Escribe qué hay que hacer (máximo 200 caracteres).",
  "invalid_input:dueAt": "Elige la fecha y hora de vencimiento.",
  "invalid_input:source": "Escribe cómo dio o retiró el permiso el cliente.",
  "invalid_input:reason": "Escribe el motivo.",
  "invalid_input:name": "Escribe un nombre de 1 a 60 caracteres.",
  "invalid_input:templateName": "Escribe un nombre de 1 a 80 caracteres.",
  "invalid_input:delayAmount": "La espera debe ser un número entero: hasta 525600 minutos, 2000 horas hábiles, 500 días hábiles o 730 días.",
  "invalid_input:atTime": "La hora fija solo aplica a días hábiles o calendario y va como 09:00.",
  "invalid_input:message": "El mensaje tiene como máximo 1000 caracteres.",
  "invalid_input:emailMessage": "Escribe el mensaje del correo (máximo 2000 caracteres).",
  "invalid_input:weekdayEnd": "La hora de cierre debe ser posterior a la de apertura.",
  "invalid_input:saturdayEnd": "El sábado necesita apertura y cierre, y el cierre va después.",
  "invalid_input:goal": "La meta de la etapa tiene como máximo 120 caracteres.",
  "invalid_input:body": "Escribe el mensaje (máximo 4000 caracteres).",
  "invalid_input:replyBody": "Escribe el texto de la respuesta (máximo 2000 caracteres).",
  "invalid_input:replyTitle": "Escribe un título de 1 a 80 caracteres.",
  "invalid_input:shortcut": "El atajo va sin espacios: letras, números, guion o guion bajo (máximo 30), por ejemplo saludo.",
  "invalid_input:maxMinutes": "El tiempo máximo va en minutos, de 5 a 1440 (24 horas).",
  "invalid_input:privacyUrl": "El enlace del aviso de privacidad debe empezar por https://",
  "invalid_input:quoteTitle": "Escribe un título de 1 a 160 caracteres, por ejemplo Cartagena, 4 noches.",
  "invalid_input:clientName": "Escribe el nombre del cliente (máximo 160 caracteres).",
  "invalid_input:destination": "El destino tiene como máximo 160 caracteres.",
  "invalid_input:validUntil": "Elige la fecha hasta la que vale la cotización.",
  "invalid_input:exchangeRate": "Escribe el tipo de cambio en pesos por dólar, mayor que cero, por ejemplo 4.000.",
  "invalid_input:saleCurrency": "Elige COP o USD.",
  "invalid_input:includes": "Cada texto de condiciones tiene como máximo 4000 caracteres.",
  "invalid_input:excludes": "Cada texto de condiciones tiene como máximo 4000 caracteres.",
  "invalid_input:paymentTerms": "Cada texto de condiciones tiene como máximo 4000 caracteres.",
  "invalid_input:cancellationPolicy": "Cada texto de condiciones tiene como máximo 4000 caracteres.",
  "invalid_input:items": "La cotización admite hasta 60 servicios.",
  "invalid_input:description": "Escribe qué servicio es (máximo 300 caracteres).",
  "invalid_input:supplier": "El proveedor tiene como máximo 160 caracteres.",
  "invalid_input:quantity": "La cantidad debe ser mayor que cero, hasta 9.999 y con máximo 2 decimales.",
  "invalid_input:unit": "Elige la unidad: persona, noche, habitación o servicio.",
  "invalid_input:unitPrice": "Escribe el precio de venta, por ejemplo 1.250.000 (máximo 4 decimales).",
  "invalid_input:unitCost": "Escribe el coste, por ejemplo 1.000.000 (máximo 4 decimales). Si no tiene coste, escribe 0.",
  "invalid_input:costCurrency": "Elige la moneda del coste: COP o USD.",
  "invalid_input:priceCurrency": "Elige la moneda de la venta: COP o USD.",
  "invalid_input:minMarginPct": "Escribe el margen mínimo en porcentaje, de 0 a 90, por ejemplo 10.",
  "invalid_input:validityDays": "Escribe cuántos días vale una cotización, de 1 a 90, por ejemplo 5.",
  "invalid_input:defaultIncludes": "Cada texto tiene como máximo 4000 caracteres.",
  "invalid_input:defaultExcludes": "Cada texto tiene como máximo 4000 caracteres.",
  "invalid_input:defaultPaymentTerms": "Cada texto tiene como máximo 4000 caracteres.",
  "invalid_input:simName": "Escribe el nombre del cliente de prueba (máximo 160 caracteres).",
  "invalid_input:simPhone": "Escribe un teléfono válido, por ejemplo 300 555 0123.",
  "invalid_input:simText": "Escribe el mensaje o adjunta un archivo (máximo 4000 caracteres).",
  "invalid_input:templateTitle": "Escribe el nombre de la plantilla con letras o números (máximo 60).",
  "invalid_input:templateBody": "Escribe el texto de la plantilla (máximo 1024 caracteres).",
  "invalid_input:rejectedReason": "Escribe el motivo del rechazo (máximo 300 caracteres).",
  "invalid_input:defaultCancellation": "Cada texto tiene como máximo 4000 caracteres.",
};

export function errorMessage(code: ErrorCode, field?: string): string {
  const base = field?.split(".")[0];
  return (base && FIELD_MESSAGES[`${code}:${base}`]) || ERROR_MESSAGES[code];
}

/** Campo al que pertenece cada error que siempre viene del mismo campo. */
export const CODE_FIELDS: Partial<Record<ErrorCode, string>> = {
  invalid_amount: "budgetAmount",
  lost_reason_required: "lostReason",
  lost_note_required: "lostNote",
  won_evidence_required: "wonEvidence",
  reopen_reason_required: "reason",
  result_required: "result",
  stage_name_taken: "name",
  stage_required: "stageId",
  task_contact_mismatch: "opportunityId",
  logo_too_big: "logo",
  logo_type: "logo",
  shortcut_taken: "shortcut",
  quote_no_items: "items",
  exchange_rate_required: "exchangeRate",
  valid_until_required: "validUntil",
  valid_until_past: "validUntil",
  template_params: "params",
  template_name_taken: "templateTitle",
  template_body: "templateBody",
  sim_phone_taken: "simPhone",
  file_too_big: "simFile",
  file_type: "simFile",
  quote_message_required: "message",
  quote_message_too_long: "message",
  quote_subject_required: "subject",
};

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && value in ERROR_MESSAGES;
}

/** Error de PostgreSQL dentro de los envoltorios de Drizzle. */
export function pgError(err: unknown): { code?: string; message?: string; constraint_name?: string } | undefined {
  let e: unknown = err;
  for (let i = 0; i < 3 && e; i++) {
    if (typeof e === "object" && e && "code" in e && typeof (e as { code: unknown }).code === "string" && /^[0-9A-Z]{5}$/.test((e as { code: string }).code)) {
      return e as { code?: string; message?: string; constraint_name?: string };
    }
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Las reglas de los triggers lanzan P0001 con un código de negocio como mensaje. */
export function rethrowBusiness(err: unknown): never {
  const pg = pgError(err);
  if (pg?.code === "P0001" && isErrorCode(pg.message)) throw new AppError(pg.message);
  if (pg?.code === "42501") throw new AppError("permission_denied");
  if (pg?.code === "22003") throw new AppError("amount_too_large");
  throw err;
}
