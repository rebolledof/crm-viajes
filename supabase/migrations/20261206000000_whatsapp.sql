-- SPEC-007 parte 1 (aprobada por Felipe el 4 dic 2026): WhatsApp en la bandeja, con simulador.
-- Los mensajes de WhatsApp entran por una sola función (app.whatsapp_ingest) que recibe el objeto
-- "value" del aviso (webhook) de la Cloud API de Meta, con su mismo formato. El simulador arma ese
-- mismo objeto; el aviso real de Meta llega por app.whatsapp_webhook (rol anon, firma verificada
-- en el servidor). Así, al conectar el número real solo cambia la fuente.
--
-- Migración solo aditiva: valor nuevo de un enum, columnas y tablas nuevas, una restricción que se
-- amplía (mensajes entrantes por WhatsApp) y messages_rules/messages_apply con el mismo cuerpo más
-- unas líneas. Nada usa el valor nuevo 'whatsapp' de inbound_kind fuera de funciones plpgsql,
-- porque PostgreSQL no deja usarlo en la misma transacción en que se crea.

alter type public.inbound_kind add value if not exists 'whatsapp';

-- Un mensaje entrante ahora también puede venir por WhatsApp.
alter table public.messages drop constraint messages_check1;
alter table public.messages add constraint messages_inbound_via
  check (direction = 'saliente' or via in ('formulario', 'chat', 'correo', 'whatsapp'));

alter table public.messages
  -- Qué es el mensaje: texto, foto, nota de voz… (alcance 13) o una plantilla (alcance 16).
  add column kind text not null default 'texto'
    check (kind in ('texto', 'imagen', 'audio', 'video', 'documento', 'sticker', 'ubicacion', 'contacto', 'plantilla', 'otro')),
  -- Estado del envío por WhatsApp (alcance 17). Solo en respuestas de una conversación de WhatsApp.
  add column delivery_status text check (delivery_status is null or delivery_status in ('enviando', 'enviado', 'entregado', 'leido', 'fallido')),
  add column delivery_error text check (delivery_error is null or delivery_error ~ '^[a-z0-9_]{1,40}$'),
  add column delivery_at timestamptz,
  -- Reacción del cliente con un emoji sobre este mensaje.
  add column reaction text check (reaction is null or length(reaction) between 1 and 16),
  add column template_id uuid,
  add column template_params jsonb;
create unique index messages_agency_id_idx on public.messages (agency_id, id);

-- Cliente y conversación creados por el simulador (RF-710): nunca se mezclan con los reales.
alter table public.contacts
  add column simulated boolean not null default false,
  -- Identificador de usuario de WhatsApp (puede llegar sin teléfono, ver la spec).
  add column wa_user_id text check (wa_user_id is null or wa_user_id ~ '^[A-Za-z0-9._-]{1,80}$');
create unique index contacts_wa_user_idx on public.contacts (agency_id, wa_user_id) where wa_user_id is not null;

alter table public.conversations
  add column simulated boolean not null default false,
  add column wa_user_id text check (wa_user_id is null or wa_user_id ~ '^[A-Za-z0-9._-]{1,80}$');

-- Cuenta de WhatsApp de cada agencia: apagado, simulador o conectada a Meta (parte 3).
create table public.whatsapp_accounts (
  agency_id uuid primary key references public.agencies (id) on delete cascade,
  mode text not null default 'apagado' check (mode in ('apagado', 'simulador', 'meta')),
  -- Identificador del "número" del simulador: va en metadata.phone_number_id de sus avisos.
  sim_phone_id text not null unique default 'sim' || replace(gen_random_uuid()::text, '-', '') check (sim_phone_id ~ '^sim[0-9a-f]{32}$'),
  -- Identificador del número en Meta (parte 3).
  meta_phone_id text unique check (meta_phone_id is null or meta_phone_id ~ '^[0-9]{5,30}$'),
  display_phone text check (display_phone is null or length(display_phone) <= 30),
  display_name text check (display_name is null or length(btrim(display_name)) between 1 and 80),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id)
);
alter table public.whatsapp_accounts enable row level security;
create policy wa_accounts_select on public.whatsapp_accounts for select to authenticated using (app.is_member(agency_id));
revoke all on public.whatsapp_accounts from anon, authenticated;
grant select on public.whatsapp_accounts to authenticated;

-- Apagar o encender el simulador: solo el administrador. Conectar con Meta llega en la parte 3.
create function app.whatsapp_set_mode(p_agency uuid, p_mode text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.has_role(p_agency, array['admin']::public.agency_role[]) then
    raise exception 'permission_denied' using errcode = 'P0001';
  end if;
  if p_mode not in ('apagado', 'simulador') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  insert into public.whatsapp_accounts (agency_id, mode, updated_by) values (p_agency, p_mode, auth.uid())
  on conflict (agency_id) do update set mode = excluded.mode, updated_by = excluded.updated_by, updated_at = now();
end;
$$;

-- Plantillas de WhatsApp (alcance 16).
create table public.whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  -- Nombre como lo pide Meta: minúsculas, números y guion bajo.
  name text not null check (name ~ '^[a-z0-9_]{1,60}$'),
  category text not null check (category in ('servicio', 'promocion')),
  language text not null default 'es' check (language ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  body text not null check (length(btrim(body)) between 1 and 1024),
  param_count integer not null default 0 check (param_count between 0 and 10),
  status text not null default 'en_revision' check (status in ('en_revision', 'aprobada', 'rechazada')),
  rejected_reason text check (rejected_reason is null or length(btrim(rejected_reason)) between 1 and 300),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (agency_id, name),
  unique (agency_id, id)
);
alter table public.whatsapp_templates enable row level security;
create policy wa_templates_select on public.whatsapp_templates for select to authenticated using (app.is_member(agency_id));
create policy wa_templates_insert on public.whatsapp_templates for insert to authenticated
  with check (app.has_role(agency_id, array['admin']::public.agency_role[]) and created_by = auth.uid());
create policy wa_templates_update on public.whatsapp_templates for update to authenticated
  using (app.has_role(agency_id, array['admin']::public.agency_role[]))
  with check (app.has_role(agency_id, array['admin']::public.agency_role[]));
create policy wa_templates_delete on public.whatsapp_templates for delete to authenticated
  using (app.has_role(agency_id, array['admin']::public.agency_role[]));
revoke all on public.whatsapp_templates from anon, authenticated;
grant select, insert, delete on public.whatsapp_templates to authenticated;
grant update (body, category, param_count, status, rejected_reason, updated_at) on public.whatsapp_templates to authenticated;

-- En el simulador las plantillas se aprueban o rechazan a mano; conectada a Meta, solo Meta las
-- revisa (parte 3) y un cambio de texto vuelve a revisión.
create function app.whatsapp_templates_rules() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_mode text;
begin
  select mode into v_mode from public.whatsapp_accounts where agency_id = new.agency_id;
  if tg_op = 'INSERT' then
    new.status := case when coalesce(v_mode, 'apagado') = 'meta' then 'en_revision' else 'aprobada' end;
    new.rejected_reason := null;
  elsif new.body is distinct from old.body or new.category is distinct from old.category then
    new.status := case when coalesce(v_mode, 'apagado') = 'meta' then 'en_revision' else 'aprobada' end;
    new.rejected_reason := null;
  elsif new.status is distinct from old.status and coalesce(v_mode, 'apagado') = 'meta' and current_user = 'authenticated' then
    raise exception 'permission_denied' using errcode = 'P0001';
  end if;
  if new.status <> 'rechazada' then
    new.rejected_reason := null;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger whatsapp_templates_rules before insert or update on public.whatsapp_templates
  for each row execute function app.whatsapp_templates_rules();

-- Fotos, notas de voz, videos y documentos que manda el cliente (alcance 13). Se guardan en la base
-- (como el logo y el PDF de la cotización) y solo los ve alguien con sesión en la agencia (RF-705).
create table public.message_attachments (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  message_id uuid,
  contact_id uuid,
  -- Identificador del archivo en WhatsApp (o en el simulador). No se repite por agencia.
  media_id text not null check (media_id ~ '^[A-Za-z0-9._:-]{1,120}$'),
  kind text not null check (kind in ('imagen', 'audio', 'video', 'documento', 'sticker')),
  mime_type text not null check (mime_type ~ '^[a-z]+/[A-Za-z0-9.+-]+(; ?[a-z]+=[A-Za-z0-9.-]+)?$' and length(mime_type) <= 100),
  file_name text check (file_name is null or length(btrim(file_name)) between 1 and 200),
  size_bytes integer check (size_bytes is null or size_bytes between 0 and 10485760),
  -- Vacío mientras no se descarga (Meta, parte 3) o si pasa de 10 MB.
  data bytea check (data is null or octet_length(data) <= 10485760),
  simulated boolean not null default false,
  created_at timestamptz not null default now(),
  unique (agency_id, media_id),
  foreign key (agency_id, message_id) references public.messages (agency_id, id) on delete cascade,
  foreign key (agency_id, contact_id) references public.contacts (agency_id, id) on delete cascade
);
create index message_attachments_message_idx on public.message_attachments (message_id);
create index message_attachments_contact_idx on public.message_attachments (contact_id, created_at desc);
alter table public.message_attachments enable row level security;
create policy attachments_select on public.message_attachments for select to authenticated
  using (app.is_member(agency_id) and message_id is not null);
revoke all on public.message_attachments from anon, authenticated;
grant select on public.message_attachments to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Reglas de los mensajes. Mismo cuerpo de 20261105000000_bandeja.sql más la hora de WhatsApp.

create or replace function app.messages_rules() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_channel public.inbound_kind;
begin
  select channel into v_channel from public.conversations where id = new.conversation_id and agency_id = new.agency_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if new.direction = 'saliente' and new.via = 'chat' and v_channel <> 'chat' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- SPEC-007: un mensaje de WhatsApp conserva la hora en que lo escribió el cliente (la ventana
  -- de 24 horas cuenta desde ahí), si es de los últimos 7 días. Todo lo demás, la hora de ahora.
  if not (new.direction = 'entrante' and new.via = 'whatsapp' and new.created_at is not null
          and new.created_at between now() - interval '7 days' and now()) then
    new.created_at := now();
  end if;
  return new;
end;
$$;

-- Estado de la conversación según el último mensaje (RF-264). Igual que antes, pero un mensaje de
-- WhatsApp que llega tarde no hace retroceder la hora del último mensaje del cliente.
create or replace function app.messages_apply() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_conv public.conversations%rowtype;
  v_minutes integer;
  v_last timestamptz;
begin
  select * into v_conv from public.conversations where id = new.conversation_id for update;
  if new.direction = 'entrante' then
    v_last := greatest(coalesce(v_conv.last_inbound_at, new.created_at), new.created_at);
    if v_conv.status <> 'abierta' or v_conv.reply_due_at is null then
      select coalesce((select max_unanswered_minutes from public.agency_settings where agency_id = new.agency_id), 30) into v_minutes;
      update public.conversations
      set status = 'abierta', resolved_at = null, last_inbound_at = v_last, updated_at = now(),
          reply_due_at = app.business_deadline(new.created_at, v_minutes, new.agency_id)
      where id = new.conversation_id;
    else
      update public.conversations set last_inbound_at = v_last, updated_at = now() where id = new.conversation_id;
    end if;
  else
    update public.conversations
    set status = 'pendiente', reply_due_at = null, resolved_at = null, last_outbound_at = new.created_at, updated_at = now()
    where id = new.conversation_id;
  end if;
  return null;
end;
$$;

-- Respuesta por WhatsApp desde el CRM (RF-707, RF-708): pasadas 24 horas desde el último mensaje
-- del cliente solo se acepta una plantilla aprobada. El estado del envío lo pone la base, nunca el
-- navegador. Corre después de messages_rules (orden alfabético).
create function app.messages_whatsapp_rules() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_conv public.conversations%rowtype;
  v_tpl public.whatsapp_templates%rowtype;
begin
  if new.direction <> 'saliente' then
    new.delivery_status := null;
    new.delivery_error := null;
    if new.kind = 'plantilla' then
      new.kind := 'otro';
    end if;
    return new;
  end if;
  select * into v_conv from public.conversations where id = new.conversation_id and agency_id = new.agency_id;
  if new.via <> 'whatsapp' or v_conv.channel::text <> 'whatsapp' then
    -- Respuestas de siempre (chat, correo o WhatsApp desde la app del asesor): sin estado de envío.
    new.delivery_status := null;
    new.delivery_error := null;
    new.template_id := null;
    new.template_params := null;
    new.kind := 'texto';
    return new;
  end if;
  new.delivery_status := 'enviando';
  new.delivery_error := null;
  new.delivery_at := now();
  new.reaction := null;
  if new.template_id is not null then
    select * into v_tpl from public.whatsapp_templates where id = new.template_id and agency_id = new.agency_id;
    if not found or v_tpl.status <> 'aprobada' then
      raise exception 'template_not_approved' using errcode = 'P0001';
    end if;
    if jsonb_typeof(coalesce(new.template_params, '[]'::jsonb)) <> 'array'
       or jsonb_array_length(coalesce(new.template_params, '[]'::jsonb)) <> v_tpl.param_count then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    new.kind := 'plantilla';
  else
    new.template_params := null;
    new.kind := 'texto';
    if v_conv.last_inbound_at is null or v_conv.last_inbound_at <= now() - interval '24 hours' then
      raise exception 'whatsapp_window_closed' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
create trigger messages_whatsapp_rules before insert on public.messages
  for each row execute function app.messages_whatsapp_rules();

-- ---------------------------------------------------------------------------------------------
-- Entrada de WhatsApp: una sola función para el simulador y para Meta (RF-700, RF-701, RF-706).

-- Texto del mensaje que se guarda en la bandeja según su tipo (alcance 13).
create function app.whatsapp_body(p_msg jsonb) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  t text := coalesce(p_msg ->> 'type', '');
  m jsonb := p_msg -> (p_msg ->> 'type');
  v text;
begin
  v := case t
    when 'text' then p_msg -> 'text' ->> 'body'
    when 'image' then coalesce(nullif(btrim(m ->> 'caption'), ''), 'Foto')
    when 'video' then coalesce(nullif(btrim(m ->> 'caption'), ''), 'Video')
    when 'audio' then case when (m ->> 'voice')::boolean then 'Nota de voz' else 'Audio' end
    when 'document' then coalesce(nullif(btrim(m ->> 'caption'), ''), 'Documento: ' || coalesce(m ->> 'filename', 'sin nombre'))
    when 'sticker' then 'Sticker'
    when 'location' then 'El cliente compartió una ubicación: '
      || coalesce(nullif(concat_ws(', ', m ->> 'name', m ->> 'address'), '') || ' ', '')
      || '(' || coalesce(m ->> 'latitude', '?') || ', ' || coalesce(m ->> 'longitude', '?') || ')'
    when 'contacts' then 'El cliente compartió un contacto: '
      || coalesce(p_msg -> 'contacts' -> 0 -> 'name' ->> 'formatted_name', 'sin nombre')
      || coalesce(' · ' || (p_msg -> 'contacts' -> 0 -> 'phones' -> 0 ->> 'phone'), '')
    when 'button' then p_msg -> 'button' ->> 'text'
    when 'interactive' then coalesce(m -> 'button_reply' ->> 'title', m -> 'list_reply' ->> 'title')
    else null
  end;
  v := nullif(btrim(coalesce(v, '')), '');
  if v is null then
    v := 'El cliente envió un tipo de mensaje que el CRM todavía no muestra (' || coalesce(nullif(t, ''), 'desconocido') || ').';
  end if;
  return left(v, 4000);
end;
$$;

create function app.whatsapp_kind(p_type text) returns text
language sql immutable set search_path = ''
as $$
  select case p_type when 'text' then 'texto' when 'image' then 'imagen' when 'audio' then 'audio'
    when 'video' then 'video' when 'document' then 'documento' when 'sticker' then 'sticker'
    when 'location' then 'ubicacion' when 'contacts' then 'contacto' when 'button' then 'texto'
    when 'interactive' then 'texto' else 'otro' end;
$$;

-- Procesa un "value" del aviso de WhatsApp. p_sim dice de dónde viene: true solo desde
-- app.whatsapp_simulate. La agencia sale del número que recibió (metadata.phone_number_id), nunca
-- de otro dato del mensaje; un número que no es de ninguna agencia se descarta (AC-721).
create function app.whatsapp_ingest(p_value jsonb, p_sim boolean) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_acc public.whatsapp_accounts%rowtype;
  v_phone_id text := p_value -> 'metadata' ->> 'phone_number_id';
  v_actor uuid;
  v_msg jsonb;
  v_st jsonb;
  v_wamid text;
  v_from text;
  v_user text;
  v_e164 text;
  v_name text;
  v_ts timestamptz;
  v_contact uuid;
  v_existing boolean;
  v_by_phone boolean;
  v_conv uuid;
  v_owner uuid;
  v_new_conv boolean;
  v_type text;
  v_media jsonb;
  v_msg_id uuid;
  v_status text;
  v_rank_new integer;
  v_count integer := 0;
begin
  if v_phone_id is null then
    return 0;
  end if;
  if p_sim then
    select * into v_acc from public.whatsapp_accounts where sim_phone_id = v_phone_id and mode = 'simulador';
  else
    select * into v_acc from public.whatsapp_accounts where meta_phone_id = v_phone_id and mode = 'meta';
  end if;
  if not found then
    return 0;
  end if;
  v_actor := app.inbound_actor(v_acc.agency_id);
  if v_actor is null then
    return 0;
  end if;

  for v_msg in select * from jsonb_array_elements(coalesce(p_value -> 'messages', '[]'::jsonb)) loop
    v_wamid := v_msg ->> 'id';
    v_type := coalesce(v_msg ->> 'type', '');
    if v_wamid is null or length(v_wamid) not between 1 and 300 then
      continue;
    end if;
    -- Un aviso repetido no duplica nada (AC-712).
    if exists (select 1 from public.messages where agency_id = v_acc.agency_id and external_id = v_wamid) then
      continue;
    end if;
    -- La hora de WhatsApp viene en segundos: si es de hace un momento se usa la de ahora (que tiene
    -- fracciones), para que dos mensajes del mismo segundo queden en el orden en que llegaron.
    v_ts := case when coalesce(v_msg ->> 'timestamp', '') ~ '^[0-9]{1,12}$' then to_timestamp((v_msg ->> 'timestamp')::bigint) end;
    if v_ts is null or v_ts > now() - interval '5 seconds' then
      v_ts := now();
    end if;

    -- Reacción: se pone sobre el mensaje al que reacciona; no es un mensaje nuevo.
    if v_type = 'reaction' then
      update public.messages set reaction = nullif(left(v_msg -> 'reaction' ->> 'emoji', 16), '')
      where agency_id = v_acc.agency_id and external_id = v_msg -> 'reaction' ->> 'message_id';
      continue;
    end if;

    v_from := v_msg ->> 'from';
    v_user := v_msg ->> 'from_user_id';
    if v_user is not null and v_user !~ '^[A-Za-z0-9._-]{1,80}$' then
      v_user := null;
    end if;
    v_e164 := case when v_from ~ '^[1-9][0-9]{6,14}$' then '+' || v_from end;
    if v_e164 is null and v_user is null then
      continue;
    end if;
    select nullif(btrim(left(c -> 'profile' ->> 'name', 160)), '') into v_name
    from jsonb_array_elements(coalesce(p_value -> 'contacts', '[]'::jsonb)) c
    where (v_from is not null and c ->> 'wa_id' = v_from) or (v_user is not null and c ->> 'user_id' = v_user)
    limit 1;

    -- Cliente: por el identificador de WhatsApp y si no, por teléfono. Simulados y reales no se
    -- mezclan nunca (RF-710).
    v_contact := null;
    v_by_phone := false;
    if v_user is not null then
      select id into v_contact from public.contacts
      where agency_id = v_acc.agency_id and wa_user_id = v_user and simulated = p_sim;
    end if;
    if v_contact is null and v_e164 is not null then
      select p.contact_id into v_contact from public.contact_phones p
      join public.contacts c on c.id = p.contact_id
      where p.agency_id = v_acc.agency_id and p.e164 = v_e164 and c.simulated = p_sim;
      v_by_phone := v_contact is not null;
      if v_contact is null then
        if p_sim then
          if exists (select 1 from public.contact_phones where agency_id = v_acc.agency_id and e164 = v_e164) then
            raise exception 'sim_phone_taken' using errcode = 'P0001';
          end if;
        else
          -- Un número real que alguien usó en el simulador: el dato inventado se le quita al
          -- cliente simulado y queda para el real.
          delete from public.contact_phones p using public.contacts c
          where p.contact_id = c.id and p.agency_id = v_acc.agency_id and p.e164 = v_e164 and c.simulated;
        end if;
      end if;
    end if;
    v_existing := v_contact is not null;
    if v_contact is null then
      insert into public.contacts (agency_id, full_name, source, created_by, simulated, wa_user_id)
      values (v_acc.agency_id, coalesce(v_name, 'Cliente de WhatsApp'), 'WhatsApp', v_actor, p_sim, v_user)
      returning id into v_contact;
    elsif v_user is not null then
      update public.contacts set wa_user_id = v_user where id = v_contact and wa_user_id is null
        and not exists (select 1 from public.contacts o where o.agency_id = v_acc.agency_id and o.wa_user_id = v_user);
    end if;
    if v_e164 is not null then
      -- Escribió desde ese número: para un cliente nuevo queda verificado; uno que ya existía y no
      -- lo tenía, sin verificar hasta que un asesor lo confirme (D-14).
      insert into public.contact_phones (agency_id, contact_id, e164, is_preferred, unverified)
      values (v_acc.agency_id, v_contact, v_e164,
              not exists (select 1 from public.contact_phones where contact_id = v_contact and is_preferred) and not v_existing,
              v_existing)
      on conflict (agency_id, e164) do nothing;
    end if;

    -- Una conversación de WhatsApp por cliente (alcance 12): si estaba resuelta, se reabre.
    perform pg_advisory_xact_lock(hashtext('wa-conv:' || v_contact::text));
    select id into v_conv from public.conversations
    where contact_id = v_contact and agency_id = v_acc.agency_id and channel::text = 'whatsapp'
    order by created_at desc limit 1;
    v_new_conv := v_conv is null;
    if v_new_conv then
      select o.owner_id into v_owner
      from public.opportunities o
      join public.pipeline_stages s on s.id = o.stage_id
      join public.memberships m on m.agency_id = o.agency_id and m.user_id = o.owner_id and m.revoked_at is null and m.role <> 'lectura'
      where o.contact_id = v_contact and s.kind = 'abierta' and o.owner_id is not null
      order by o.updated_at desc limit 1;
      insert into public.conversations (agency_id, contact_id, channel, assignee_id, subject, simulated, wa_user_id,
                                        written_name, written_phone, matched_by, identity_status)
      values (v_acc.agency_id, v_contact, 'whatsapp', v_owner, 'WhatsApp', p_sim, v_user,
              coalesce(v_name, 'Cliente de WhatsApp'), v_e164,
              case when v_existing then 'telefono' end,
              -- SPEC-005: si se unió a un cliente que ya existía y el nombre de WhatsApp no coincide.
              case when v_existing and v_name is not null and not app.name_matches_contact(v_contact, v_name) then 'por_confirmar' end)
      returning id into v_conv;
      if v_existing and v_e164 is not null then
        update public.contact_phones set source_conversation_id = v_conv
        where contact_id = v_contact and e164 = v_e164 and unverified and source_conversation_id is null;
      end if;
      insert into public.activities (agency_id, contact_id, kind, data, actor_id)
      values (v_acc.agency_id, v_contact, 'bandeja.recibido', jsonb_build_object('canal', 'whatsapp', 'conversacion', v_conv), v_actor);
    elsif v_user is not null then
      update public.conversations set wa_user_id = coalesce(wa_user_id, v_user) where id = v_conv;
    end if;

    insert into public.messages (agency_id, conversation_id, direction, via, body, external_id, created_at, kind)
    values (v_acc.agency_id, v_conv, 'entrante', 'whatsapp', app.whatsapp_body(v_msg), v_wamid, v_ts, app.whatsapp_kind(v_type))
    returning id into v_msg_id;

    -- Archivo del mensaje: si el simulador ya lo subió, se enlaza; si no (Meta), queda pendiente
    -- de descargar con su identificador.
    if v_type in ('image', 'audio', 'video', 'document', 'sticker') then
      v_media := v_msg -> v_type;
      if coalesce(v_media ->> 'id', '') ~ '^[A-Za-z0-9._:-]{1,120}$' then
        update public.message_attachments
        set message_id = v_msg_id, contact_id = v_contact
        where agency_id = v_acc.agency_id and media_id = v_media ->> 'id' and message_id is null and simulated = p_sim;
        if not found then
          insert into public.message_attachments (agency_id, message_id, contact_id, media_id, kind, mime_type, file_name, simulated)
          values (v_acc.agency_id, v_msg_id, v_contact, v_media ->> 'id', app.whatsapp_kind(v_type),
                  coalesce(nullif(split_part(v_media ->> 'mime_type', ';', 1), ''), 'application/octet-stream'),
                  nullif(btrim(left(v_media ->> 'filename', 200)), ''), p_sim)
          on conflict (agency_id, media_id) do nothing;
        end if;
      end if;
    end if;
    v_count := v_count + 1;
  end loop;

  -- Estados de lo que envió la agencia (alcance 17): solo avanzan; "fallido" llega en cualquier momento.
  for v_st in select * from jsonb_array_elements(coalesce(p_value -> 'statuses', '[]'::jsonb)) loop
    v_status := case v_st ->> 'status' when 'sent' then 'enviado' when 'delivered' then 'entregado'
                when 'read' then 'leido' when 'failed' then 'fallido' end;
    if v_status is null then
      continue;
    end if;
    v_rank_new := case v_status when 'enviado' then 1 when 'entregado' then 2 when 'leido' then 3 else 9 end;
    update public.messages m
    set delivery_status = v_status, delivery_at = now(),
        delivery_error = case when v_status = 'fallido'
          then coalesce(nullif(regexp_replace(coalesce(v_st -> 'errors' -> 0 ->> 'code', ''), '[^0-9]', '', 'g'), ''), 'desconocido') end
    where m.agency_id = v_acc.agency_id and m.external_id = v_st ->> 'id' and m.direction = 'saliente' and m.via = 'whatsapp'
      and m.delivery_status is distinct from 'fallido'
      and (v_rank_new = 9 or v_rank_new > case m.delivery_status when 'enviado' then 1 when 'entregado' then 2 when 'leido' then 3 else 0 end);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Aviso de Meta (parte 3). El servidor ya verificó la firma (RF-709); aquí solo se procesan los
-- cambios "messages" de números conectados a Meta.
create function app.whatsapp_webhook(p_body jsonb) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_change jsonb;
  v_total integer := 0;
begin
  if coalesce(p_body ->> 'object', '') <> 'whatsapp_business_account' then
    return 0;
  end if;
  for v_change in
    select ch from jsonb_array_elements(coalesce(p_body -> 'entry', '[]'::jsonb)) e,
      jsonb_array_elements(coalesce(e -> 'changes', '[]'::jsonb)) ch
  loop
    if v_change ->> 'field' = 'messages' then
      v_total := v_total + app.whatsapp_ingest(v_change -> 'value', false);
    end if;
  end loop;
  return v_total;
end;
$$;

-- Aviso del simulador: lo manda una persona con sesión (asesor o administrador) de la agencia, con
-- el simulador encendido. Es el mismo formato que el de Meta (RF-706).
create function app.whatsapp_simulate(p_agency uuid, p_body jsonb) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_acc public.whatsapp_accounts%rowtype;
  v_change jsonb;
  v_total integer := 0;
begin
  if not app.has_role(p_agency, array['admin', 'asesor']::public.agency_role[]) then
    raise exception 'permission_denied' using errcode = 'P0001';
  end if;
  select * into v_acc from public.whatsapp_accounts where agency_id = p_agency;
  if not found or v_acc.mode <> 'simulador' then
    raise exception 'simulator_off' using errcode = 'P0001';
  end if;
  if not app.inbound_hit('wa-sim:' || p_agency, 300) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  for v_change in
    select ch from jsonb_array_elements(coalesce(p_body -> 'entry', '[]'::jsonb)) e,
      jsonb_array_elements(coalesce(e -> 'changes', '[]'::jsonb)) ch
  loop
    if v_change -> 'value' -> 'metadata' ->> 'phone_number_id' is distinct from v_acc.sim_phone_id then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
    if v_change ->> 'field' = 'messages' then
      v_total := v_total + app.whatsapp_ingest(v_change -> 'value', true);
    end if;
  end loop;
  return v_total;
end;
$$;

-- Archivo que el cliente de prueba adjunta en el simulador. Queda esperando su mensaje.
create function app.whatsapp_sim_upload(p_agency uuid, p_kind text, p_mime text, p_name text, p_data bytea) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_media text := 'simmedia' || replace(gen_random_uuid()::text, '-', '');
begin
  if not app.has_role(p_agency, array['admin', 'asesor']::public.agency_role[]) then
    raise exception 'permission_denied' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.whatsapp_accounts where agency_id = p_agency and mode = 'simulador') then
    raise exception 'simulator_off' using errcode = 'P0001';
  end if;
  if p_data is null or octet_length(p_data) = 0 or octet_length(p_data) > 2621440 then
    raise exception 'file_too_big' using errcode = 'P0001';
  end if;
  -- Los archivos del simulador que nunca llegaron a un mensaje se limpian después de un día.
  delete from public.message_attachments where agency_id = p_agency and simulated and message_id is null and created_at < now() - interval '1 day';
  insert into public.message_attachments (agency_id, media_id, kind, mime_type, file_name, size_bytes, data, simulated)
  values (p_agency, v_media, p_kind, p_mime, nullif(btrim(left(p_name, 200)), ''), octet_length(p_data), p_data, true);
  return v_media;
end;
$$;

-- El CRM entregó la respuesta a WhatsApp (o al simulador) y recibió su identificador (wamid).
create function app.whatsapp_outbound_accepted(p_message uuid, p_wamid text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(p_wamid, '') !~ '^[A-Za-z0-9._:=+/-]+$' or length(p_wamid) > 300 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  update public.messages set external_id = p_wamid, delivery_at = now()
  where id = p_message and author_id = auth.uid() and via = 'whatsapp' and delivery_status = 'enviando' and external_id is null;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
end;
$$;

-- No se pudo entregar la respuesta (RF-713): queda "No se entregó" con el motivo, sin perderse.
create function app.whatsapp_outbound_failed(p_message uuid, p_code text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.messages set delivery_status = 'fallido', delivery_at = now(),
         delivery_error = coalesce(nullif(regexp_replace(lower(coalesce(p_code, '')), '[^a-z0-9_]', '', 'g'), ''), 'desconocido')
  where id = p_message and author_id = auth.uid() and via = 'whatsapp' and delivery_status = 'enviando';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
end;
$$;

-- "Simular que pasaron 24 horas" (AC-718): solo en conversaciones simuladas y solo el administrador.
create function app.whatsapp_sim_shift(p_conversation uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_conv public.conversations%rowtype;
  v_shift interval := interval '24 hours 1 minute';
begin
  select * into v_conv from public.conversations where id = p_conversation for update;
  if not found or not app.is_member(v_conv.agency_id) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not app.has_role(v_conv.agency_id, array['admin']::public.agency_role[]) then
    raise exception 'permission_denied' using errcode = 'P0001';
  end if;
  if not v_conv.simulated or v_conv.channel::text <> 'whatsapp' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  update public.messages set created_at = created_at - v_shift where conversation_id = p_conversation;
  update public.conversations
  set last_inbound_at = last_inbound_at - v_shift, last_outbound_at = last_outbound_at - v_shift,
      reply_due_at = reply_due_at - v_shift
  where id = p_conversation;
end;
$$;

-- "Borrar datos del simulador" (AC-723): solo el administrador. Borra los mensajes, conversaciones
-- y clientes simulados con sus viajes y tareas. Un cliente simulado con una cotización se deja,
-- porque una cotización enviada no se borra nunca; se devuelve cuántos quedaron.
create function app.whatsapp_sim_purge(p_agency uuid) returns table (deleted_contacts integer, kept_contacts integer)
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids uuid[];
  v_kept integer;
begin
  if not app.has_role(p_agency, array['admin']::public.agency_role[]) then
    raise exception 'permission_denied' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(c.id), '{}') into v_ids from public.contacts c
  where c.agency_id = p_agency and c.simulated
    and not exists (select 1 from public.quotes q join public.opportunities o on o.id = q.opportunity_id where o.contact_id = c.id);
  select count(*)::int into v_kept from public.contacts c where c.agency_id = p_agency and c.simulated and not (c.id = any (v_ids));
  delete from public.conversations where agency_id = p_agency and (simulated or contact_id = any (v_ids));
  delete from public.message_attachments where agency_id = p_agency and simulated;
  delete from public.activities where agency_id = p_agency and contact_id = any (v_ids);
  delete from public.tasks where agency_id = p_agency and contact_id = any (v_ids);
  delete from public.activities where agency_id = p_agency and opportunity_id in (select id from public.opportunities where contact_id = any (v_ids));
  delete from public.opportunities where agency_id = p_agency and contact_id = any (v_ids);
  delete from public.contacts where agency_id = p_agency and id = any (v_ids);
  return query select cardinality(v_ids), v_kept;
end;
$$;

revoke all on function app.whatsapp_set_mode(uuid, text), app.whatsapp_body(jsonb), app.whatsapp_kind(text), app.whatsapp_ingest(jsonb, boolean),
  app.whatsapp_webhook(jsonb), app.whatsapp_simulate(uuid, jsonb), app.whatsapp_sim_upload(uuid, text, text, text, bytea),
  app.whatsapp_outbound_accepted(uuid, text), app.whatsapp_outbound_failed(uuid, text), app.whatsapp_sim_shift(uuid),
  app.whatsapp_sim_purge(uuid), app.messages_whatsapp_rules(), app.whatsapp_templates_rules() from public;
grant execute on function app.whatsapp_webhook(jsonb) to anon;
grant execute on function app.whatsapp_set_mode(uuid, text), app.whatsapp_simulate(uuid, jsonb), app.whatsapp_sim_upload(uuid, text, text, text, bytea),
  app.whatsapp_outbound_accepted(uuid, text), app.whatsapp_outbound_failed(uuid, text), app.whatsapp_sim_shift(uuid),
  app.whatsapp_sim_purge(uuid) to authenticated;
