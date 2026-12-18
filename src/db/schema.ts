// Tipos de Drizzle para las tablas de supabase/migrations. El SQL es la fuente de verdad;
// tests/integration/schema.test.ts comprueba que ambos coinciden.
import { boolean, customType, date, integer, jsonb, numeric, pgEnum, pgTable, primaryKey, text, time, timestamp, uuid } from "drizzle-orm/pg-core";

export const agencyRole = pgEnum("agency_role", ["admin", "asesor", "lectura"]);

export const agencies = pgTable("agencies", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const memberships = pgTable(
  "memberships",
  {
    agencyId: uuid("agency_id").notNull(),
    userId: uuid("user_id").notNull(),
    email: text("email").notNull(),
    role: agencyRole("role").notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.agencyId, t.userId] })],
);

export const invitations = pgTable("invitations", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  email: text("email").notNull(),
  role: agencyRole("role").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  invitedBy: uuid("invited_by").notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  acceptedBy: uuid("accepted_by"),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditEvents = pgTable("audit_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  actorId: uuid("actor_id"),
  action: text("action").notNull(),
  objectType: text("object_type").notNull(),
  objectId: text("object_id"),
  changes: jsonb("changes").$type<Record<string, unknown>>().notNull().default({}),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const stageKind = pgEnum("stage_kind", ["abierta", "ganada", "perdida"]);
export const lossReason = pgEnum("loss_reason", ["precio", "sin_disponibilidad", "cambio_de_planes", "sin_respuesta", "competencia", "otro"]);
export const contactChannel = pgEnum("contact_channel", ["whatsapp", "correo", "telefono"]);
export const consentPurpose = pgEnum("consent_purpose", ["servicio", "promociones"]);
export const consentStatus = pgEnum("consent_status", ["otorgado", "retirado"]);
export const taskKind = pgEnum("task_kind", ["llamada", "whatsapp", "seguimiento", "recordatorio", "correo", "reunion", "tarea"]);
export const taskStatus = pgEnum("task_status", ["abierta", "completada", "cancelada"]);
export const priority = pgEnum("priority", ["baja", "media", "alta"]);
export const currencyCode = pgEnum("currency_code", ["COP", "USD"]);
export const followupTrigger = pgEnum("followup_trigger", ["creada", "etapa", "ganada", "perdida"]);
export const editLevel = pgEnum("edit_level", ["bloqueada", "ajustable", "libre"]);
export const delayUnit = pgEnum("delay_unit", ["minutos", "horas_habiles", "dias_habiles", "dias"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const pipelineStages = pgTable("pipeline_stages", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  name: text("name").notNull(),
  position: integer("position").notNull(),
  kind: stageKind("kind").notNull(),
  active: boolean("active").notNull().default(true),
  goal: text("goal"),
  createdAt: createdAt(),
});

export const contacts = pgTable("contacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  fullName: text("full_name").notNull(),
  language: text("language"),
  city: text("city"),
  tags: text("tags").array().notNull().default([]),
  ownerId: uuid("owner_id"),
  source: text("source"),
  notes: text("notes"),
  createdBy: uuid("created_by").notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  /** SPEC-007: creado por el simulador de WhatsApp. */
  simulated: boolean("simulated").notNull().default(false),
  /** Identificador de usuario de WhatsApp (puede llegar sin teléfono). */
  waUserId: text("wa_user_id"),
});

export const contactPhones = pgTable("contact_phones", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  contactId: uuid("contact_id").notNull(),
  e164: text("e164").notNull(),
  label: text("label"),
  isPreferred: boolean("is_preferred").notNull().default(false),
  // D-14: llegó por el formulario a un contacto que ya existía; no se usa hasta que un asesor lo confirma.
  unverified: boolean("unverified").notNull().default(false),
  // SPEC-005: conversación en la que llegó este dato nuevo de un contacto que ya existía.
  sourceConversationId: uuid("source_conversation_id"),
  createdAt: createdAt(),
});

export const contactEmails = pgTable("contact_emails", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  contactId: uuid("contact_id").notNull(),
  email: text("email").notNull(),
  isPreferred: boolean("is_preferred").notNull().default(false),
  // D-14: llegó por el formulario a un contacto que ya existía; no se usa hasta que un asesor lo confirma.
  unverified: boolean("unverified").notNull().default(false),
  // SPEC-005: conversación en la que llegó este dato nuevo de un contacto que ya existía.
  sourceConversationId: uuid("source_conversation_id"),
  createdAt: createdAt(),
});

export const contactConsents = pgTable("contact_consents", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  contactId: uuid("contact_id").notNull(),
  channel: contactChannel("channel").notNull(),
  purpose: consentPurpose("purpose").notNull(),
  status: consentStatus("status").notNull(),
  source: text("source").notNull(),
  actorId: uuid("actor_id").notNull(),
  createdAt: createdAt(),
});

export const opportunities = pgTable("opportunities", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  contactId: uuid("contact_id").notNull(),
  stageId: uuid("stage_id").notNull(),
  ownerId: uuid("owner_id"),
  source: text("source"),
  destination: text("destination"),
  product: text("product"),
  travelStart: date("travel_start"),
  travelEnd: date("travel_end"),
  dateFlexibility: text("date_flexibility"),
  travelers: integer("travelers"),
  // numeric llega como texto: nunca se convierte a número de coma flotante.
  budgetAmount: numeric("budget_amount", { precision: 14, scale: 2 }),
  budgetCurrency: currencyCode("budget_currency"),
  priority: priority("priority").notNull().default("media"),
  notes: text("notes"),
  lostReason: lossReason("lost_reason"),
  lostNote: text("lost_note"),
  wonEvidence: text("won_evidence"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const tasks = pgTable("tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  contactId: uuid("contact_id").notNull(),
  opportunityId: uuid("opportunity_id"),
  kind: taskKind("kind").notNull(),
  title: text("title").notNull(),
  assigneeId: uuid("assignee_id").notNull(),
  dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
  priority: priority("priority").notNull().default("media"),
  status: taskStatus("status").notNull().default("abierta"),
  result: text("result"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdBy: uuid("created_by").notNull(),
  createdAt: createdAt(),
  // SPEC-002b: origen automático, mensaje sugerido y nivel de edición.
  templateId: uuid("template_id"),
  stepId: uuid("step_id"),
  triggerStageId: uuid("trigger_stage_id"),
  message: text("message"),
  editLevel: editLevel("edit_level"),
});

export const agencySettings = pgTable("agency_settings", {
  agencyId: uuid("agency_id").primaryKey(),
  timeZone: text("time_zone").notNull().default("America/Bogota"),
  weekdayStart: time("weekday_start").notNull(),
  weekdayEnd: time("weekday_end").notNull(),
  saturdayStart: time("saturday_start"),
  saturdayEnd: time("saturday_end"),
  allowPersonalTemplates: boolean("allow_personal_templates").notNull().default(false),
  maxUnansweredMinutes: integer("max_unanswered_minutes").notNull().default(30),
  privacyUrl: text("privacy_url"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const followupTemplates = pgTable("followup_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  name: text("name").notNull(),
  trigger: followupTrigger("trigger").notNull(),
  stageId: uuid("stage_id"),
  lossReasons: lossReason("loss_reasons").array().notNull().default([]),
  stopStageId: uuid("stop_stage_id"),
  editLevel: editLevel("edit_level").notNull().default("ajustable"),
  ownerId: uuid("owner_id"),
  active: boolean("active").notNull().default(true),
  createdBy: uuid("created_by").notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const followupSteps = pgTable("followup_steps", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  templateId: uuid("template_id").notNull(),
  position: integer("position").notNull(),
  kind: taskKind("kind").notNull(),
  title: text("title").notNull(),
  delayAmount: integer("delay_amount").notNull().default(0),
  delayUnit: delayUnit("delay_unit").notNull().default("minutos"),
  atTime: time("at_time"),
  priority: priority("priority").notNull().default("media"),
  message: text("message"),
  locked: boolean("locked").notNull().default(false),
  // SPEC-006 parte A: la tarea de este paso se marca hecha sola al responder en la Bandeja.
  doneOnReply: boolean("done_on_reply").notNull().default(false),
  createdAt: createdAt(),
});

export const activities = pgTable("activities", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  contactId: uuid("contact_id").notNull(),
  opportunityId: uuid("opportunity_id"),
  kind: text("kind").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  actorId: uuid("actor_id").notNull(),
  createdAt: createdAt(),
});

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const agencyBranding = pgTable("agency_branding", {
  agencyId: uuid("agency_id").primaryKey(),
  primaryColor: text("primary_color").notNull().default("#0F6E6E"),
  accentColor: text("accent_color").notNull().default("#F28C28"),
  logo: bytea("logo"),
  logoType: text("logo_type"),
  updatedBy: uuid("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const userPreferences = pgTable("user_preferences", {
  userId: uuid("user_id").primaryKey(),
  navLayout: text("nav_layout").notNull().default("top"),
  navCollapsed: boolean("nav_collapsed").notNull().default(false),
  theme: text("theme").notNull().default("light"),
  hideWordGuide: boolean("hide_word_guide").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// SPEC-003 · Bandeja unificada.
export const inboundKind = pgEnum("inbound_kind", ["formulario", "chat", "correo", "whatsapp"]);
export const conversationStatus = pgEnum("conversation_status", ["abierta", "pendiente", "resuelta"]);
export const messageDirection = pgEnum("message_direction", ["entrante", "saliente"]);
export const messageVia = pgEnum("message_via", ["formulario", "chat", "correo", "whatsapp"]);

export const inboundChannels = pgTable("inbound_channels", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  kind: inboundKind("kind").notNull(),
  publicKey: text("public_key").notNull(),
  active: boolean("active").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const conversations = pgTable("conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  contactId: uuid("contact_id").notNull(),
  opportunityId: uuid("opportunity_id"),
  channel: inboundKind("channel").notNull(),
  assigneeId: uuid("assignee_id"),
  status: conversationStatus("status").notNull().default("abierta"),
  subject: text("subject"),
  lastInboundAt: timestamp("last_inbound_at", { withTimezone: true }),
  lastOutboundAt: timestamp("last_outbound_at", { withTimezone: true }),
  replyDueAt: timestamp("reply_due_at", { withTimezone: true }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  // SPEC-005: lo que escribió la persona, por qué dato se unió y si hay que confirmar quién escribió.
  writtenName: text("written_name"),
  writtenPhone: text("written_phone"),
  writtenEmail: text("written_email"),
  matchedBy: text("matched_by").$type<"telefono" | "correo">(),
  identityStatus: text("identity_status").$type<"por_confirmar" | "confirmada" | "separada">(),
  identityBy: uuid("identity_by"),
  identityAt: timestamp("identity_at", { withTimezone: true }),
  separatedFrom: uuid("separated_from"),
  /** SPEC-007: conversación del simulador de WhatsApp. */
  simulated: boolean("simulated").notNull().default(false),
  waUserId: text("wa_user_id"),
  /** SPEC-007 parte 2: hilo de Gmail de la conversación. */
  emailThreadId: text("email_thread_id"),
});

export const contactOtherNames = pgTable("contact_other_names", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  contactId: uuid("contact_id").notNull(),
  name: text("name").notNull(),
  conversationId: uuid("conversation_id"),
  createdBy: uuid("created_by").notNull(),
  createdAt: createdAt(),
});

export const messages = pgTable("messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  conversationId: uuid("conversation_id").notNull(),
  direction: messageDirection("direction").notNull(),
  via: messageVia("via").notNull(),
  body: text("body").notNull(),
  authorId: uuid("author_id"),
  externalId: text("external_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  // SPEC-007: tipo de mensaje, estado del envío por WhatsApp, reacción y plantilla.
  kind: text("kind").$type<MessageKind>().notNull().default("texto"),
  deliveryStatus: text("delivery_status").$type<DeliveryStatus>(),
  deliveryError: text("delivery_error"),
  deliveryAt: timestamp("delivery_at", { withTimezone: true }),
  reaction: text("reaction"),
  templateId: uuid("template_id"),
  templateParams: jsonb("template_params").$type<string[]>(),
  // SPEC-007 parte 2: correo con Gmail.
  emailHeaderId: text("email_header_id"),
  fullBody: text("full_body"),
  sentFrom: text("sent_from").$type<"crm" | "gmail">(),
  // SPEC-011: versión de la cotización cuyo PDF llevó este mensaje.
  quoteVersionId: uuid("quote_version_id"),
});

export type MessageKind = "texto" | "imagen" | "audio" | "video" | "documento" | "sticker" | "ubicacion" | "contacto" | "plantilla" | "otro";
export type DeliveryStatus = "enviando" | "enviado" | "entregado" | "leido" | "fallido";

// SPEC-007 parte 2 · Cuenta de Gmail de la agencia. token_cipher no se lee desde la aplicación.
export const emailAccounts = pgTable("email_accounts", {
  agencyId: uuid("agency_id").primaryKey(),
  email: text("email").notNull(),
  tokenCipher: text("token_cipher"),
  status: text("status").$type<"funcionando" | "sin_conexion" | "desconectada">().notNull().default("funcionando"),
  lastError: text("last_error"),
  historyId: text("history_id"),
  labelOnly: boolean("label_only").notNull().default(false),
  crmLabelId: text("crm_label_id"),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  connectedBy: uuid("connected_by"),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// SPEC-007 · WhatsApp en la bandeja.
export const whatsappAccounts = pgTable("whatsapp_accounts", {
  agencyId: uuid("agency_id").primaryKey(),
  mode: text("mode").$type<"apagado" | "simulador" | "meta">().notNull().default("apagado"),
  simPhoneId: text("sim_phone_id").notNull(),
  metaPhoneId: text("meta_phone_id"),
  displayPhone: text("display_phone"),
  displayName: text("display_name"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
});

export const whatsappTemplates = pgTable("whatsapp_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  name: text("name").notNull(),
  category: text("category").$type<"servicio" | "promocion">().notNull(),
  language: text("language").notNull().default("es"),
  body: text("body").notNull(),
  paramCount: integer("param_count").notNull().default(0),
  status: text("status").$type<"en_revision" | "aprobada" | "rechazada">().notNull().default("en_revision"),
  rejectedReason: text("rejected_reason"),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const messageAttachments = pgTable("message_attachments", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  messageId: uuid("message_id"),
  contactId: uuid("contact_id"),
  mediaId: text("media_id").notNull(),
  kind: text("kind").$type<"imagen" | "audio" | "video" | "documento" | "sticker">().notNull(),
  mimeType: text("mime_type").notNull(),
  fileName: text("file_name"),
  sizeBytes: integer("size_bytes"),
  data: bytea("data"),
  simulated: boolean("simulated").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Visitantes del chat web (SPEC-003 parte 2): solo la huella de su llave. Nadie de la app la lee. */
export const chatVisitors = pgTable("chat_visitors", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  conversationId: uuid("conversation_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const savedReplies = pgTable("saved_replies", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  ownerId: uuid("owner_id"),
  title: text("title").notNull(),
  shortcut: text("shortcut").notNull(),
  body: text("body").notNull(),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// SPEC-004 · Cotizador.
export const quoteStatus = pgEnum("quote_status", ["borrador", "enviada", "sustituida", "aceptada", "rechazada"]);
export const quoteUnit = pgEnum("quote_unit", ["persona", "noche", "habitacion", "servicio"]);

export const quoteSettings = pgTable("quote_settings", {
  agencyId: uuid("agency_id").primaryKey(),
  minMarginPct: numeric("min_margin_pct", { precision: 5, scale: 2 }).notNull().default("10"),
  validityDays: integer("validity_days").notNull().default(5),
  defaultIncludes: text("default_includes"),
  defaultExcludes: text("default_excludes"),
  defaultPaymentTerms: text("default_payment_terms"),
  defaultCancellation: text("default_cancellation"),
  updatedBy: uuid("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const catalogServices = pgTable("catalog_services", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  description: text("description").notNull(),
  supplier: text("supplier"),
  unit: quoteUnit("unit").notNull().default("servicio"),
  unitCost: numeric("unit_cost", { precision: 16, scale: 4 }).notNull().default("0"),
  costCurrency: currencyCode("cost_currency").notNull(),
  unitPrice: numeric("unit_price", { precision: 16, scale: 4 }).notNull().default("0"),
  priceCurrency: currencyCode("price_currency").notNull(),
  active: boolean("active").notNull().default(true),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const quotes = pgTable("quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  opportunityId: uuid("opportunity_id").notNull(),
  /** Lo asigna la base (trigger); el valor que se mande se ignora. */
  number: integer("number").notNull().default(0),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const quoteVersions = pgTable("quote_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  quoteId: uuid("quote_id").notNull(),
  /** Lo asigna la base (trigger). */
  version: integer("version").notNull().default(0),
  status: quoteStatus("status").notNull().default("borrador"),
  title: text("title").notNull(),
  clientName: text("client_name").notNull(),
  destination: text("destination"),
  travelStart: date("travel_start"),
  travelEnd: date("travel_end"),
  travelers: integer("travelers"),
  saleCurrency: currencyCode("sale_currency").notNull().default("COP"),
  validUntil: date("valid_until"),
  includes: text("includes"),
  excludes: text("excludes"),
  paymentTerms: text("payment_terms"),
  cancellationPolicy: text("cancellation_policy"),
  showItemPrices: boolean("show_item_prices").notNull().default(true),
  roundingRule: text("rounding_rule").notNull().default("half_up_item_v1"),
  saleTotal: numeric("sale_total", { precision: 14, scale: 2 }),
  brand: jsonb("brand").$type<{ name: string; primary_color: string; accent_color: string }>(),
  brandLogo: bytea("brand_logo"),
  brandLogoType: text("brand_logo_type"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  sentBy: uuid("sent_by"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decidedBy: uuid("decided_by"),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Datos internos de la versión que Lectura no ve (RF-406). */
export const quoteVersionCosts = pgTable("quote_version_costs", {
  quoteVersionId: uuid("quote_version_id").primaryKey(),
  agencyId: uuid("agency_id").notNull(),
  /** Pesos colombianos por 1 dólar. */
  exchangeRate: numeric("exchange_rate", { precision: 14, scale: 4 }),
  /** Se copia de los ajustes al enviar. */
  minMarginPct: numeric("min_margin_pct", { precision: 5, scale: 2 }),
});

/** PDF de una versión enviada, generado una sola vez (SPEC-004 parte 4). */
export const quotePdfs = pgTable("quote_pdfs", {
  quoteVersionId: uuid("quote_version_id").primaryKey(),
  agencyId: uuid("agency_id").notNull(),
  pdf: bytea("pdf").notNull(),
  sha256: text("sha256").notNull(),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const quoteItems = pgTable("quote_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  agencyId: uuid("agency_id").notNull(),
  quoteVersionId: uuid("quote_version_id").notNull(),
  position: integer("position").notNull(),
  description: text("description").notNull(),
  supplier: text("supplier"),
  quantity: numeric("quantity", { precision: 10, scale: 2 }).notNull(),
  unit: quoteUnit("unit").notNull().default("servicio"),
  unitPrice: numeric("unit_price", { precision: 16, scale: 4 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 16, scale: 4 }).notNull().default("0"),
  costCurrency: currencyCode("cost_currency").notNull(),
  catalogServiceId: uuid("catalog_service_id"),
  /** Calculados por la base. */
  lineTotal: numeric("line_total", { precision: 14, scale: 2 }).notNull().default("0"),
  lineCost: numeric("line_cost", { precision: 14, scale: 2 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const schemaTables = {
  quote_settings: quoteSettings,
  catalog_services: catalogServices,
  quotes,
  quote_versions: quoteVersions,
  quote_items: quoteItems,
  quote_version_costs: quoteVersionCosts,
  quote_pdfs: quotePdfs,
  inbound_channels: inboundChannels,
  conversations,
  contact_other_names: contactOtherNames,
  messages,
  saved_replies: savedReplies,
  chat_visitors: chatVisitors,
  whatsapp_accounts: whatsappAccounts,
  whatsapp_templates: whatsappTemplates,
  message_attachments: messageAttachments,
  email_accounts: emailAccounts,
  agencies,
  memberships,
  invitations,
  audit_events: auditEvents,
  pipeline_stages: pipelineStages,
  contacts,
  contact_phones: contactPhones,
  contact_emails: contactEmails,
  contact_consents: contactConsents,
  opportunities,
  tasks,
  activities,
  agency_settings: agencySettings,
  followup_templates: followupTemplates,
  followup_steps: followupSteps,
  agency_branding: agencyBranding,
  user_preferences: userPreferences,
};
