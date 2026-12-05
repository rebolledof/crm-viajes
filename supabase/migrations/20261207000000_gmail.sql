-- SPEC-007 parte 2 · Correo con Gmail en la bandeja.
-- Una cuenta de Gmail por agencia (decisión 1). El token de Gmail se guarda cifrado por el servidor
-- (AES-256-GCM con GMAIL_TOKEN_KEY): la base nunca ve el token en claro y nadie de la aplicación lee
-- la columna cifrada (RF-711). La revisión de Gmail corre sin sesión (cada minuto) y entra por
-- funciones app.email_* con el rol anon, igual que el formulario y el aviso de Meta (ADR 0002, 0005).

create table public.email_accounts (
  agency_id uuid primary key references public.agencies (id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  -- Token de actualización de Google, cifrado por el servidor. Null al desconectar.
  token_cipher text check (token_cipher is null or length(token_cipher) between 20 and 4000),
  status text not null default 'funcionando' check (status in ('funcionando', 'sin_conexion', 'desconectada')),
  last_error text check (last_error is null or last_error ~ '^[a-z0-9_]{1,40}$'),
  -- Punto de lectura de Gmail (historyId): lo anterior a la conexión nunca entra (RF-702).
  history_id text check (history_id is null or history_id ~ '^[0-9]{1,30}$'),
  -- Decisión 1: solo los correos con la etiqueta CRM.
  label_only boolean not null default false,
  crm_label_id text check (crm_label_id is null or crm_label_id ~ '^[A-Za-z0-9_-]{1,60}$'),
  connected_at timestamptz not null default now(),
  connected_by uuid references auth.users (id),
  last_sync_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.email_accounts enable row level security;
create policy email_accounts_select on public.email_accounts for select to authenticated using (app.is_member(agency_id));
revoke all on public.email_accounts from anon, authenticated;
-- La columna cifrada no se puede leer desde la aplicación.
grant select (agency_id, email, status, last_error, label_only, connected_at, connected_by, last_sync_at, updated_at) on public.email_accounts to authenticated;

-- Hilo de Gmail de cada conversación de correo, para que las respuestas sigan en el mismo hilo.
alter table public.conversations
  add column email_thread_id text check (email_thread_id is null or email_thread_id ~ '^[A-Za-z0-9]{1,40}$');
create unique index conversations_email_thread_idx on public.conversations (agency_id, email_thread_id) where email_thread_id is not null;

alter table public.messages
  -- Encabezado Message-ID del correo, para responder en el mismo hilo (In-Reply-To).
  add column email_header_id text check (email_header_id is null or length(email_header_id) between 3 and 300),
  -- Texto completo del correo con la parte citada ("Ver correo completo"). body lleva solo lo nuevo.
  add column full_body text check (full_body is null or length(full_body) <= 100000),
  -- Respuesta escrita directo en Gmail, fuera del CRM (RF-704).
  add column sent_from text check (sent_from is null or sent_from in ('crm', 'gmail'));

-- Una respuesta escrita en Gmail no tiene autor del CRM (no se sabe quién la escribió).
alter table public.messages drop constraint messages_check;
alter table public.messages add constraint messages_check
  check ((direction = 'saliente') = (author_id is not null) or (direction = 'saliente' and author_id is null and sent_from = 'gmail'));

-- message_attachments ya existe (parte 1). Un adjunto de correo se identifica con "gm:<mensaje>:<n>".

-- ---------------------------------------------------------------------------------------------
-- Reglas de los mensajes: WhatsApp igual que en la parte 1, y el estado del envío de un correo
-- que sale por Gmail lo pone la base (enviando → enviado o fallido), nunca el navegador.

create or replace function app.messages_whatsapp_rules() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_conv public.conversations%rowtype;
  v_tpl public.whatsapp_templates%rowtype;
begin
  -- Solo una entrada sin sesión (la revisión de Gmail) marca "enviado desde Gmail" o "desde el CRM".
  if auth.uid() is not null and new.via = 'correo' then
    new.sent_from := null;
    new.email_header_id := null;
    new.full_body := null;
  end if;
  if new.direction <> 'saliente' then
    new.delivery_status := null;
    new.delivery_error := null;
    if new.kind = 'plantilla' then
      new.kind := 'otro';
    end if;
    return new;
  end if;
  select * into v_conv from public.conversations where id = new.conversation_id and agency_id = new.agency_id;
  if new.via = 'correo' and auth.uid() is not null and new.delivery_status = 'enviando'
     and exists (select 1 from public.email_accounts a where a.agency_id = new.agency_id and a.status <> 'desconectada') then
    -- Respuesta por Gmail desde el CRM (RF-703): el servidor la envía y luego marca el resultado.
    new.delivery_error := null;
    new.delivery_at := now();
    new.sent_from := 'crm';
    new.template_id := null;
    new.template_params := null;
    new.kind := 'texto';
    return new;
  end if;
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

-- ---------------------------------------------------------------------------------------------
-- Conectar, desconectar y opciones (solo administrador, RF-712).

create function app.email_connect(p_agency uuid, p_email text, p_cipher text, p_history_id text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.has_role(p_agency, array['admin']::public.agency_role[]) then
    raise exception 'permission_denied' using errcode = 'P0001';
  end if;
  insert into public.email_accounts (agency_id, email, token_cipher, status, last_error, history_id, connected_at, connected_by, updated_at)
  values (p_agency, lower(btrim(p_email)), p_cipher, 'funcionando', null, p_history_id, now(), auth.uid(), now())
  on conflict (agency_id) do update set
    -- Otra cuenta empieza de cero; la misma cuenta conserva su punto de lectura.
    history_id = case when public.email_accounts.email = excluded.email and public.email_accounts.history_id is not null
                      then public.email_accounts.history_id else excluded.history_id end,
    connected_at = case when public.email_accounts.email = excluded.email and public.email_accounts.status <> 'desconectada'
                        then public.email_accounts.connected_at else now() end,
    email = excluded.email, token_cipher = excluded.token_cipher, status = 'funcionando', last_error = null,
    crm_label_id = case when public.email_accounts.email = excluded.email then public.email_accounts.crm_label_id end,
    connected_by = excluded.connected_by, updated_at = now();
end;
$$;

create function app.email_disconnect(p_agency uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.has_role(p_agency, array['admin']::public.agency_role[]) then
    raise exception 'permission_denied' using errcode = 'P0001';
  end if;
  update public.email_accounts set token_cipher = null, status = 'desconectada', last_error = null, history_id = null, updated_at = now()
  where agency_id = p_agency;
end;
$$;

create function app.email_set_label_only(p_agency uuid, p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.has_role(p_agency, array['admin']::public.agency_role[]) then
    raise exception 'permission_denied' using errcode = 'P0001';
  end if;
  update public.email_accounts set label_only = coalesce(p_on, false), updated_at = now() where agency_id = p_agency;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
end;
$$;

-- Token cifrado para enviar una respuesta: solo quien puede responder en esa agencia.
create function app.email_send_token(p_agency uuid) returns table (email text, token_cipher text)
language plpgsql security definer set search_path = ''
as $$
begin
  if not app.has_role(p_agency, array['admin', 'asesor']::public.agency_role[]) then
    raise exception 'permission_denied' using errcode = 'P0001';
  end if;
  return query select a.email, a.token_cipher from public.email_accounts a
    where a.agency_id = p_agency and a.status <> 'desconectada' and a.token_cipher is not null;
end;
$$;

-- Resultado del envío de una respuesta (RF-703, RF-713). Solo sobre un mensaje propio "enviando".
create function app.email_outbound_result(p_message uuid, p_gmail_id text, p_thread_id text, p_header_id text, p_error text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_msg public.messages%rowtype;
begin
  select * into v_msg from public.messages
  where id = p_message and author_id = auth.uid() and via = 'correo' and delivery_status = 'enviando' and external_id is null;
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if p_error is not null then
    update public.messages set delivery_status = 'fallido', delivery_at = now(),
      delivery_error = case when p_error ~ '^[a-z0-9_]{1,40}$' then p_error else 'desconocido' end
    where id = p_message;
    if p_error = 'gmail_sin_conexion' then
      update public.email_accounts set status = 'sin_conexion', last_error = 'token_revocado', updated_at = now()
      where agency_id = v_msg.agency_id and status = 'funcionando';
    end if;
    return;
  end if;
  if p_gmail_id !~ '^[A-Za-z0-9]{1,40}$' or p_thread_id !~ '^[A-Za-z0-9]{1,40}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- Si una revisión ya trajo este correo desde Gmail como "Enviado desde Gmail", ese duplicado se
  -- quita: el mensaje es el del asesor (H-2).
  perform pg_advisory_xact_lock(hashtext('gmail-msg:' || v_msg.agency_id::text || ':' || p_gmail_id));
  delete from public.messages
  where agency_id = v_msg.agency_id and external_id = p_gmail_id and sent_from = 'gmail' and id <> p_message;
  update public.messages set delivery_status = 'enviado', delivery_at = now(), external_id = p_gmail_id,
    email_header_id = left(p_header_id, 300)
  where id = p_message;
  -- La conversación queda atada al hilo de Gmail (también si empezó en el formulario o el chat).
  update public.conversations set email_thread_id = p_thread_id
  where id = v_msg.conversation_id and email_thread_id is null
    and not exists (select 1 from public.conversations o where o.agency_id = v_msg.agency_id and o.email_thread_id = p_thread_id);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Revisión de Gmail sin sesión (rol anon; el servidor la llama cada minuto y al abrir la bandeja).

create function app.email_sync_targets(p_agency uuid) returns table (
  agency_id uuid, email text, token_cipher text, history_id text, label_only boolean, crm_label_id text, connected_at timestamptz, last_sync_at timestamptz)
language sql security definer set search_path = ''
as $$
  select a.agency_id, a.email, a.token_cipher, a.history_id, a.label_only, a.crm_label_id, a.connected_at, a.last_sync_at
  from public.email_accounts a
  where a.status = 'funcionando' and a.token_cipher is not null and (p_agency is null or a.agency_id = p_agency)
  order by a.last_sync_at nulls first
  limit 50;
$$;

-- Guarda hasta dónde se leyó, o que se perdió la conexión (AC-708).
create function app.email_sync_done(p_agency uuid, p_email text, p_history_id text, p_label_id text, p_error text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_error is not null then
    update public.email_accounts set status = case when p_error = 'token_revocado' then 'sin_conexion' else status end,
      last_error = case when p_error ~ '^[a-z0-9_]{1,40}$' then p_error else 'desconocido' end,
      last_sync_at = now(), updated_at = now()
    where agency_id = p_agency and email = p_email and status = 'funcionando';
    return;
  end if;
  update public.email_accounts set
    history_id = case when p_history_id ~ '^[0-9]{1,30}$' then p_history_id else history_id end,
    crm_label_id = case when p_label_id ~ '^[A-Za-z0-9_-]{1,60}$' then p_label_id else crm_label_id end,
    last_error = null, last_sync_at = now()
  where agency_id = p_agency and email = p_email and status = 'funcionando';
end;
$$;

-- Un correo de Gmail (RF-700 a RF-702, RF-704). p_msg trae: id, threadId, headerId, from {email,
-- name}, subject, at (ms), body (sin la parte citada), fullBody, outgoing (lo envió la cuenta).
-- Devuelve el id del mensaje creado, o null si no entra (repetido, anterior a la conexión, etc.).
create function app.email_ingest(p_agency uuid, p_email text, p_msg jsonb) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_acc public.email_accounts%rowtype;
  v_actor uuid;
  v_gid text := p_msg ->> 'id';
  v_thread text := p_msg ->> 'threadId';
  v_from text := lower(btrim(coalesce(p_msg -> 'from' ->> 'email', '')));
  v_name text := nullif(btrim(left(p_msg -> 'from' ->> 'name', 160)), '');
  v_subject text := nullif(btrim(left(p_msg ->> 'subject', 200)), '');
  v_body text := left(coalesce(p_msg ->> 'body', ''), 20000);
  v_full text := left(p_msg ->> 'fullBody', 100000);
  v_header text := nullif(left(p_msg ->> 'headerId', 300), '');
  v_ts timestamptz;
  v_conv uuid;
  v_contact uuid;
  v_existing boolean;
  v_owner uuid;
  v_msg_id uuid;
begin
  select * into v_acc from public.email_accounts where agency_id = p_agency and email = lower(btrim(p_email)) and status = 'funcionando';
  if not found or v_gid !~ '^[A-Za-z0-9]{1,40}$' or v_thread !~ '^[A-Za-z0-9]{1,40}$' then
    return null;
  end if;
  v_actor := app.inbound_actor(p_agency);
  if v_actor is null then
    return null;
  end if;
  v_ts := case when coalesce(p_msg ->> 'at', '') ~ '^[0-9]{1,15}$' then to_timestamp((p_msg ->> 'at')::bigint / 1000.0) end;
  -- Nada anterior a la conexión (RF-702).
  if v_ts is null or v_ts < v_acc.connected_at - interval '1 minute' then
    return null;
  end if;
  if btrim(v_body) = '' then
    v_body := '(Correo sin texto)';
  end if;

  -- Dos revisiones a la vez (cada minuto, al abrir la bandeja, "Revisar ahora") o una revisión
  -- durante un envío: se ordenan por mensaje y por hilo antes de mirar si ya está (H-2).
  -- Orden: hilo, conversación (espera a una respuesta del CRM que se está enviando en ella) y mensaje.
  perform pg_advisory_xact_lock(hashtext('gmail-thread:' || p_agency::text || ':' || v_thread));
  select id into v_conv from public.conversations where agency_id = p_agency and email_thread_id = v_thread for update;
  perform pg_advisory_xact_lock(hashtext('gmail-msg:' || p_agency::text || ':' || v_gid));
  if exists (select 1 from public.messages where agency_id = p_agency and external_id = v_gid) then
    return null;
  end if;

  if coalesce((p_msg ->> 'outgoing')::boolean, false) or v_from = v_acc.email then
    -- Respuesta escrita en Gmail (RF-704): solo en un hilo que ya está en el CRM. Lo que envió el
    -- CRM (Message-ID "<crm.…>") ya está como mensaje del asesor.
    if v_conv is null or coalesce(v_header, '') like '<crm.%' then
      return null;
    end if;
    insert into public.messages (agency_id, conversation_id, direction, via, body, external_id, sent_from, email_header_id, full_body)
    values (p_agency, v_conv, 'saliente', 'correo', v_body, v_gid, 'gmail', v_header, v_full)
    returning id into v_msg_id;
    return v_msg_id;
  end if;

  if v_from !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_from) > 254 then
    return null;
  end if;

  -- Otra categoría de Gmail o sin la etiqueta CRM: solo si responde un hilo que ya está (H-4).
  if v_conv is null and coalesce((p_msg ->> 'threadOnly')::boolean, false) then
    return null;
  end if;

  if v_conv is null then
    -- Cliente por el correo del remitente (S02, D-14, SPEC-005).
    select e.contact_id into v_contact from public.contact_emails e
    join public.contacts c on c.id = e.contact_id
    where e.agency_id = p_agency and e.email = v_from and not c.simulated;
    v_existing := v_contact is not null;
    if v_contact is null then
      insert into public.contacts (agency_id, full_name, source, created_by)
      values (p_agency, coalesce(v_name, split_part(v_from, '@', 1)), 'Correo', v_actor)
      returning id into v_contact;
      insert into public.contact_emails (agency_id, contact_id, email, is_preferred, unverified)
      values (p_agency, v_contact, v_from, true, false)
      on conflict (agency_id, email) do nothing;
    end if;
    select o.owner_id into v_owner
    from public.opportunities o
    join public.pipeline_stages s on s.id = o.stage_id
    join public.memberships m on m.agency_id = o.agency_id and m.user_id = o.owner_id and m.revoked_at is null and m.role <> 'lectura'
    where o.contact_id = v_contact and s.kind = 'abierta' and o.owner_id is not null
    order by o.updated_at desc limit 1;
    insert into public.conversations (agency_id, contact_id, channel, assignee_id, subject, email_thread_id,
                                      written_name, written_email, matched_by, identity_status)
    values (p_agency, v_contact, 'correo', v_owner, coalesce(v_subject, 'Correo sin asunto'), v_thread,
            coalesce(v_name, v_from), v_from,
            case when v_existing then 'correo' end,
            case when v_existing and v_name is not null and not app.name_matches_contact(v_contact, v_name) then 'por_confirmar' end)
    returning id into v_conv;
    insert into public.activities (agency_id, contact_id, kind, data, actor_id)
    values (p_agency, v_contact, 'bandeja.recibido', jsonb_build_object('canal', 'correo', 'conversacion', v_conv), v_actor);
  end if;

  insert into public.messages (agency_id, conversation_id, direction, via, body, external_id, email_header_id, full_body, created_at)
  values (p_agency, v_conv, 'entrante', 'correo', v_body, v_gid, v_header, v_full, v_ts)
  returning id into v_msg_id;
  return v_msg_id;
end;
$$;

-- Lo de más de 10 MB se lista sin guardar; su tamaño real puede pasar el máximo de la columna.
alter table public.message_attachments drop constraint message_attachments_size_bytes_check;
alter table public.message_attachments add constraint message_attachments_size_bytes_check
  check (size_bytes is null or size_bytes >= 0);

-- Adjunto de un correo recién guardado (RF-705). Sin datos si pasa de 10 MB ("ábrelo en Gmail").
create function app.email_attachment_add(p_agency uuid, p_message uuid, p_index integer, p_kind text, p_mime text, p_name text, p_size integer, p_data bytea)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_msg public.messages%rowtype;
  v_contact uuid;
begin
  select m.* into v_msg from public.messages m
  where m.id = p_message and m.agency_id = p_agency and m.via = 'correo' and m.external_id is not null
    and m.created_at > now() - interval '7 days' and m.direction = 'entrante';
  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select contact_id into v_contact from public.conversations where id = v_msg.conversation_id;
  insert into public.message_attachments (agency_id, message_id, contact_id, media_id, kind, mime_type, file_name, size_bytes, data)
  values (p_agency, p_message, v_contact, 'gm:' || v_msg.external_id || ':' || p_index,
          case when p_kind in ('imagen', 'audio', 'video', 'documento') then p_kind else 'documento' end,
          p_mime, nullif(btrim(left(p_name, 200)), ''), greatest(p_size, 0),
          case when p_data is not null and octet_length(p_data) <= 10485760 then p_data end)
  on conflict (agency_id, media_id) do nothing;
end;
$$;

revoke all on function app.email_connect(uuid, text, text, text), app.email_disconnect(uuid), app.email_set_label_only(uuid, boolean),
  app.email_send_token(uuid), app.email_outbound_result(uuid, text, text, text, text), app.email_sync_targets(uuid),
  app.email_sync_done(uuid, text, text, text, text), app.email_ingest(uuid, text, jsonb),
  app.email_attachment_add(uuid, uuid, integer, text, text, text, integer, bytea) from public;
grant execute on function app.email_connect(uuid, text, text, text), app.email_disconnect(uuid), app.email_set_label_only(uuid, boolean),
  app.email_send_token(uuid), app.email_outbound_result(uuid, text, text, text, text) to authenticated;
grant execute on function app.email_sync_targets(uuid), app.email_sync_done(uuid, text, text, text, text), app.email_ingest(uuid, text, jsonb),
  app.email_attachment_add(uuid, uuid, integer, text, text, text, integer, bytea) to anon;
