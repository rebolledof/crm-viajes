-- SPEC-005 (aprobada por Felipe el 3 dic 2026): contactos unidos por teléfono o correo.
-- Cada conversación del formulario o del chat guarda lo que escribió la persona y por qué dato se
-- unió a un contacto existente; si el nombre no coincide queda "por confirmar". Confirmar y
-- separar corren en funciones de la base con sus permisos. Migración solo aditiva: columnas y
-- tabla nuevas, funciones nuevas, y submit_web_form y chat_start con el mismo cuerpo más una línea.

alter table public.conversations
  add column written_name text check (written_name is null or length(btrim(written_name)) between 1 and 160),
  add column written_phone text,
  add column written_email text,
  add column matched_by text check (matched_by is null or matched_by in ('telefono', 'correo')),
  add column identity_status text check (identity_status is null or identity_status in ('por_confirmar', 'confirmada', 'separada')),
  add column identity_by uuid,
  add column identity_at timestamptz,
  add column separated_from uuid;
create index conversations_identity_idx on public.conversations (contact_id) where identity_status = 'por_confirmar';

-- La conversación en la que llegó un teléfono o correo nuevo de un contacto que ya existía.
alter table public.contact_phones add column source_conversation_id uuid;
alter table public.contact_emails add column source_conversation_id uuid;

-- "Otros nombres con que escribió" (alcance 4 y 8).
create table public.contact_other_names (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null,
  contact_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 160),
  conversation_id uuid,
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  foreign key (agency_id, contact_id) references public.contacts (agency_id, id) on delete cascade
);
create index contact_other_names_contact_idx on public.contact_other_names (contact_id);
alter table public.contact_other_names enable row level security;
create policy other_names_select on public.contact_other_names for select to authenticated using (app.is_member(agency_id));
revoke all on public.contact_other_names from anon, authenticated;
grant select on public.contact_other_names to authenticated;

-- Regla del alcance 2: sin tildes, mayúsculas ni signos, todas las palabras del nombre más corto
-- están en el más largo. Se conservan letras de cualquier alfabeto (李雷, Łukasz). Un solo nombre o
-- un solo apellido compartido coincide ("Pérez" con "Laura Pérez"), por diseño.
create function app.name_words(p text) returns text[]
language sql immutable set search_path = ''
as $$
  select coalesce(array_agg(w), '{}')
  from regexp_split_to_table(
    regexp_replace(translate(lower(coalesce(p, '')), 'áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc'), '[^[:alnum:]]+', ' ', 'g'),
    ' ') as w
  where w <> '';
$$;

create function app.names_match(a text, b text) returns boolean
language sql immutable set search_path = ''
as $$
  select cardinality(app.name_words(a)) > 0 and cardinality(app.name_words(b)) > 0
     and (app.name_words(a) <@ app.name_words(b) or app.name_words(b) <@ app.name_words(a));
$$;

-- ¿El nombre escrito es del contacto (su nombre o uno de sus otros nombres)?
create function app.name_matches_contact(p_contact uuid, p_name text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.contacts c where c.id = p_contact and app.names_match(c.full_name, p_name))
      or exists (select 1 from public.contact_other_names o where o.contact_id = p_contact and app.names_match(o.name, p_name));
$$;

-- Guarda lo que escribió la persona. Lo llaman submit_web_form y chat_start en la misma
-- transacción: los datos que se insertaron en ella tienen created_at = now().
create function app.inbound_identity(p_conv uuid, p_contact uuid, p_existing boolean, p_name text, p_phone text, p_email text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_matched text;
begin
  if p_existing then
    if p_phone is not null and exists (select 1 from public.contact_phones where contact_id = p_contact and e164 = p_phone and created_at < now()) then
      v_matched := 'telefono';
    else
      v_matched := 'correo';
    end if;
  end if;
  update public.conversations set
    written_name = btrim(p_name), written_phone = p_phone, written_email = p_email, matched_by = v_matched,
    identity_status = case when p_existing and not app.name_matches_contact(p_contact, p_name) then 'por_confirmar' end
  where id = p_conv;
  if p_existing then
    update public.contact_phones set source_conversation_id = p_conv
    where contact_id = p_contact and e164 = p_phone and unverified and created_at = now() and source_conversation_id is null;
    update public.contact_emails set source_conversation_id = p_conv
    where contact_id = p_contact and email = p_email and unverified and created_at = now() and source_conversation_id is null;
  end if;
end;
$$;

-- submit_web_form (20261106000000_datos_sin_verificar.sql) y chat_start (20261108000000_chat_web.sql)
-- con el mismo cuerpo y una línea más.
create or replace function app.submit_web_form(
  p_key text, p_rate_key text, p_name text, p_phone text, p_email text,
  p_destination text, p_dates text, p_travelers integer, p_message text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_channel public.inbound_channels%rowtype;
  v_actor uuid;
  v_contact uuid;
  v_owner uuid;
  v_stage uuid;
  v_opp uuid;
  v_conv uuid;
  v_body text;
  v_existing boolean := false;
  v_name text := btrim(coalesce(p_name, ''));
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
begin
  select * into v_channel from public.inbound_channels where public_key = p_key and kind = 'formulario';
  if not found or not v_channel.active then
    raise exception 'channel_closed' using errcode = 'P0001';
  end if;
  if not app.inbound_hit('ip:' || v_channel.id || ':' || coalesce(p_rate_key, ''), 5)
     or not app.inbound_hit('agencia:' || v_channel.agency_id, 200) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if length(v_name) not between 1 and 160 or (v_phone is null and v_email is null)
     or (v_phone is not null and v_phone !~ '^\+[1-9][0-9]{6,14}$')
     or (v_email is not null and v_email !~* '^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$')
     or length(coalesce(p_message, '')) > 4000 or length(coalesce(p_destination, '')) > 160
     or length(coalesce(p_dates, '')) > 200 or (p_travelers is not null and p_travelers not between 1 and 999) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_actor := app.inbound_actor(v_channel.agency_id);
  if v_actor is null then
    raise exception 'channel_closed' using errcode = 'P0001';
  end if;

  -- Contacto existente por teléfono o correo (reglas de duplicados de S02) o uno nuevo.
  select contact_id into v_contact from public.contact_phones where agency_id = v_channel.agency_id and e164 = v_phone;
  if v_contact is null and v_email is not null then
    select contact_id into v_contact from public.contact_emails where agency_id = v_channel.agency_id and email = v_email;
  end if;
  v_existing := v_contact is not null;
  if v_contact is null then
    insert into public.contacts (agency_id, full_name, source, created_by)
    values (v_channel.agency_id, v_name, 'Formulario web', v_actor) returning id into v_contact;
  end if;
  if v_phone is not null then
    insert into public.contact_phones (agency_id, contact_id, e164, is_preferred, unverified)
    values (v_channel.agency_id, v_contact, v_phone,
            not v_existing and not exists (select 1 from public.contact_phones where contact_id = v_contact and is_preferred),
            v_existing)
    on conflict (agency_id, e164) do nothing;
  end if;
  if v_email is not null then
    insert into public.contact_emails (agency_id, contact_id, email, is_preferred, unverified)
    values (v_channel.agency_id, v_contact, v_email,
            not v_existing and not exists (select 1 from public.contact_emails where contact_id = v_contact and is_preferred),
            v_existing)
    on conflict (agency_id, email) do nothing;
  end if;

  -- Aceptó el aviso de privacidad: permiso de servicio por los canales que dejó (RF-271).
  insert into public.contact_consents (agency_id, contact_id, channel, purpose, status, source, actor_id)
  select v_channel.agency_id, v_contact, ch::public.contact_channel, 'servicio', 'otorgado',
         'Formulario web: aceptó el aviso de privacidad', v_actor
  from unnest(array_remove(array[
    case when v_phone is not null then 'whatsapp' end,
    case when v_phone is not null then 'telefono' end,
    case when v_email is not null then 'correo' end], null)) as ch
  -- Un permiso que el contacto retiró no lo vuelve a otorgar un formulario anónimo (prueba independiente, H-2).
  where coalesce((select c.status from public.contact_consents c
                  where c.contact_id = v_contact and c.channel = ch::public.contact_channel and c.purpose = 'servicio'
                  order by c.created_at desc limit 1), 'otorgado') <> 'retirado';

  -- Si el contacto ya tiene una oportunidad abierta con responsable, lo atiende esa persona.
  select o.owner_id into v_owner
  from public.opportunities o
  join public.pipeline_stages s on s.id = o.stage_id
  join public.memberships m on m.agency_id = o.agency_id and m.user_id = o.owner_id and m.revoked_at is null
  where o.contact_id = v_contact and s.kind = 'abierta' and o.owner_id is not null
  order by o.updated_at desc limit 1;

  select id into v_stage from public.pipeline_stages
  where agency_id = v_channel.agency_id and kind = 'abierta' and active order by position limit 1;
  insert into public.opportunities (agency_id, contact_id, stage_id, owner_id, source, destination, travelers, date_flexibility, notes, created_by)
  values (v_channel.agency_id, v_contact, v_stage, v_owner, 'Formulario web', nullif(btrim(coalesce(p_destination, '')), ''),
          p_travelers, nullif(btrim(coalesce(p_dates, '')), ''), nullif(btrim(coalesce(p_message, '')), ''), v_actor)
  returning id into v_opp;

  insert into public.conversations (agency_id, contact_id, opportunity_id, channel, assignee_id, subject)
  values (v_channel.agency_id, v_contact, v_opp, 'formulario', v_owner,
          left('Formulario web' || coalesce(' · ' || nullif(btrim(coalesce(p_destination, '')), ''), ''), 200))
  returning id into v_conv;

  v_body := concat_ws(E'\n',
    nullif(btrim(coalesce(p_message, '')), ''),
    'Destino: ' || nullif(btrim(coalesce(p_destination, '')), ''),
    'Fechas: ' || nullif(btrim(coalesce(p_dates, '')), ''),
    'Viajeros: ' || p_travelers::text);
  if coalesce(btrim(v_body), '') = '' then
    v_body := 'Pidió que lo contacten (formulario sin mensaje).';
  end if;
  insert into public.messages (agency_id, conversation_id, direction, via, body)
  values (v_channel.agency_id, v_conv, 'entrante', 'formulario', left(v_body, 4000));

  -- SPEC-005: lo que escribió la persona y si hay que confirmar quién escribió.
  perform app.inbound_identity(v_conv, v_contact, v_existing, v_name, v_phone, v_email);

  insert into public.activities (agency_id, contact_id, opportunity_id, kind, data, actor_id)
  values (v_channel.agency_id, v_contact, v_opp, 'bandeja.recibido',
          jsonb_build_object('canal', 'formulario', 'conversacion', v_conv), v_actor);
  return v_conv;
end;
$$;

create or replace function app.chat_start(
  p_key text, p_rate_key text, p_token_hash text, p_name text, p_phone text, p_email text, p_message text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_channel public.inbound_channels%rowtype;
  v_actor uuid;
  v_contact uuid;
  v_owner uuid;
  v_conv uuid;
  v_existing boolean := false;
  v_name text := btrim(coalesce(p_name, ''));
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_body text := btrim(coalesce(p_message, ''));
begin
  select * into v_channel from public.inbound_channels where public_key = p_key and kind = 'chat';
  if not found or not v_channel.active then
    raise exception 'channel_closed' using errcode = 'P0001';
  end if;
  if not app.inbound_hit('chat-ip:' || v_channel.id || ':' || coalesce(p_rate_key, ''), 5)
     or not app.inbound_hit('agencia:' || v_channel.agency_id, 200) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if length(v_name) not between 1 and 160 or (v_phone is null and v_email is null)
     or (v_phone is not null and v_phone !~ '^\+[1-9][0-9]{6,14}$')
     or (v_email is not null and v_email !~* '^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$')
     or length(v_body) not between 1 and 4000
     or coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  v_actor := app.inbound_actor(v_channel.agency_id);
  if v_actor is null then
    raise exception 'channel_closed' using errcode = 'P0001';
  end if;

  select contact_id into v_contact from public.contact_phones where agency_id = v_channel.agency_id and e164 = v_phone;
  if v_contact is null and v_email is not null then
    select contact_id into v_contact from public.contact_emails where agency_id = v_channel.agency_id and email = v_email;
  end if;
  v_existing := v_contact is not null;
  if v_contact is null then
    insert into public.contacts (agency_id, full_name, source, created_by)
    values (v_channel.agency_id, v_name, 'Chat web', v_actor) returning id into v_contact;
  end if;
  if v_phone is not null then
    insert into public.contact_phones (agency_id, contact_id, e164, is_preferred, unverified)
    values (v_channel.agency_id, v_contact, v_phone,
            not v_existing and not exists (select 1 from public.contact_phones where contact_id = v_contact and is_preferred),
            v_existing)
    on conflict (agency_id, e164) do nothing;
  end if;
  if v_email is not null then
    insert into public.contact_emails (agency_id, contact_id, email, is_preferred, unverified)
    values (v_channel.agency_id, v_contact, v_email,
            not v_existing and not exists (select 1 from public.contact_emails where contact_id = v_contact and is_preferred),
            v_existing)
    on conflict (agency_id, email) do nothing;
  end if;

  -- Aceptó el aviso de privacidad (RF-271). Un permiso retirado no se vuelve a otorgar.
  insert into public.contact_consents (agency_id, contact_id, channel, purpose, status, source, actor_id)
  select v_channel.agency_id, v_contact, ch::public.contact_channel, 'servicio', 'otorgado',
         'Chat web: aceptó el aviso de privacidad', v_actor
  from unnest(array_remove(array[
    case when v_phone is not null then 'whatsapp' end,
    case when v_phone is not null then 'telefono' end,
    case when v_email is not null then 'correo' end], null)) as ch
  where coalesce((select c.status from public.contact_consents c
                  where c.contact_id = v_contact and c.channel = ch::public.contact_channel and c.purpose = 'servicio'
                  order by c.created_at desc limit 1), 'otorgado') <> 'retirado';

  -- Si el contacto ya tiene una oportunidad abierta con responsable activo, lo atiende esa persona.
  select o.owner_id into v_owner
  from public.opportunities o
  join public.pipeline_stages s on s.id = o.stage_id
  join public.memberships m on m.agency_id = o.agency_id and m.user_id = o.owner_id and m.revoked_at is null and m.role <> 'lectura'
  where o.contact_id = v_contact and s.kind = 'abierta' and o.owner_id is not null
  order by o.updated_at desc limit 1;

  -- El chat no crea oportunidad (también escriben proveedores o clientes con viaje en curso).
  insert into public.conversations (agency_id, contact_id, channel, assignee_id, subject)
  values (v_channel.agency_id, v_contact, 'chat', v_owner, 'Chat web')
  returning id into v_conv;
  insert into public.messages (agency_id, conversation_id, direction, via, body)
  values (v_channel.agency_id, v_conv, 'entrante', 'chat', v_body);
  insert into public.chat_visitors (agency_id, conversation_id, token_hash) values (v_channel.agency_id, v_conv, p_token_hash);
  -- Cuenta el primer mensaje para el límite de la conversación.
  perform app.inbound_hit('chat-conv:' || v_conv, 30);

  -- SPEC-005: lo que escribió la persona y si hay que confirmar quién escribió.
  perform app.inbound_identity(v_conv, v_contact, v_existing, v_name, v_phone, v_email);

  insert into public.activities (agency_id, contact_id, kind, data, actor_id)
  values (v_channel.agency_id, v_contact, 'bandeja.recibido', jsonb_build_object('canal', 'chat', 'conversacion', v_conv), v_actor);
  return v_conv;
end;
$$;

-- Permisos de confirmar y separar (RF-504): asesor o administrador; el asesor solo si atiende la
-- conversación o si no la atiende nadie (y entonces la toma).
create function app.identity_conversation(p_conversation uuid) returns public.conversations
language plpgsql security definer set search_path = ''
as $$
declare
  c public.conversations%rowtype;
  v_uid uuid := auth.uid();
begin
  select * into c from public.conversations where id = p_conversation for update;
  if not found or v_uid is null or not app.is_member(c.agency_id) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not app.has_role(c.agency_id, array['admin', 'asesor']::public.agency_role[]) then
    raise exception 'permission_denied' using errcode = 'P0001';
  end if;
  if c.assignee_id is not null and c.assignee_id <> v_uid and not app.has_role(c.agency_id, array['admin']::public.agency_role[]) then
    raise exception 'identity_not_owner' using errcode = 'P0001';
  end if;
  if c.identity_status is distinct from 'por_confirmar' then
    raise exception 'identity_not_pending' using errcode = 'P0001';
  end if;
  if c.assignee_id is null then
    update public.conversations set assignee_id = v_uid where id = c.id;
    update public.contacts set owner_id = v_uid where id = c.contact_id and owner_id is null;
    if c.opportunity_id is not null then
      update public.opportunities set owner_id = v_uid where id = c.opportunity_id and owner_id is null;
    end if;
  end if;
  return c;
end;
$$;

-- "Sí, es la misma persona" (RF-502).
create function app.confirm_identity(p_conversation uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c public.conversations%rowtype;
  v_uid uuid := auth.uid();
begin
  c := app.identity_conversation(p_conversation);
  if not app.name_matches_contact(c.contact_id, c.written_name) then
    insert into public.contact_other_names (agency_id, contact_id, name, conversation_id, created_by)
    values (c.agency_id, c.contact_id, btrim(c.written_name), c.id, v_uid);
  end if;
  update public.contact_phones set unverified = false where contact_id = c.contact_id and source_conversation_id = c.id;
  update public.contact_emails set unverified = false where contact_id = c.contact_id and source_conversation_id = c.id;
  update public.conversations set identity_status = 'confirmada', identity_by = v_uid, identity_at = now() where id = c.id;
  insert into public.activities (agency_id, contact_id, opportunity_id, kind, data, actor_id)
  values (c.agency_id, c.contact_id, c.opportunity_id, 'contacto.identidad_confirmada',
          jsonb_build_object('conversacion', c.id, 'nombre', c.written_name), v_uid);
  insert into public.audit_events (agency_id, actor_id, action, object_type, object_id, changes)
  values (c.agency_id, v_uid, 'contact.identity_confirmed', 'conversation', c.id::text,
          jsonb_build_object('contact', c.contact_id, 'name', c.written_name));
end;
$$;

-- La oportunidad que creó una conversación (no una que ya existía y se vinculó): es del mismo
-- contacto, nació con la conversación o después y ninguna otra conversación la usa.
create function app.conversation_own_opportunity(p_conversation uuid) returns uuid
language sql stable security definer set search_path = ''
as $$
  select o.id
  from public.conversations c
  join public.opportunities o on o.id = c.opportunity_id and o.contact_id = c.contact_id
  where c.id = p_conversation and app.is_member(c.agency_id)
    and o.created_at >= c.created_at - interval '1 minute'
    and not exists (select 1 from public.conversations x where x.opportunity_id = o.id and x.id <> c.id);
$$;

-- "No, es otra persona" (RF-503): crea el contacto y mueve solo lo marcado. No borra nada.
create function app.separate_contact(p_conversation uuid, p_extra uuid[], p_move_opportunity boolean) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  c public.conversations%rowtype;
  v_uid uuid := auth.uid();
  v_old_name text;
  v_new uuid;
  v_convs uuid[];
  v_opps uuid[] := '{}';
  v_conv uuid;
  v_opp uuid;
  v_phone boolean;
  v_email boolean;
begin
  c := app.identity_conversation(p_conversation);
  if exists (
    select 1 from unnest(coalesce(p_extra, '{}')) as x(id)
    where not exists (select 1 from public.conversations y
                      where y.id = x.id and y.contact_id = c.contact_id and y.agency_id = c.agency_id and y.written_name is not null)
  ) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  v_convs := array(select distinct u from unnest(array[c.id] || coalesce(p_extra, '{}')) as u);
  select full_name into v_old_name from public.contacts where id = c.contact_id;

  insert into public.contacts (agency_id, full_name, source, owner_id, created_by)
  values (c.agency_id, btrim(c.written_name), case c.channel when 'chat' then 'Chat web' else 'Formulario web' end,
          coalesce(c.assignee_id, v_uid), v_uid)
  returning id into v_new;

  -- Los datos que llegaron nuevos en esas conversaciones; los que ya eran del contacto se quedan.
  update public.contact_phones set contact_id = v_new, unverified = false, is_preferred = false
  where contact_id = c.contact_id and unverified and source_conversation_id = any (v_convs);
  update public.contact_emails set contact_id = v_new, unverified = false, is_preferred = false
  where contact_id = c.contact_id and unverified and source_conversation_id = any (v_convs);
  update public.contact_phones set is_preferred = true
  where id = (select id from public.contact_phones where contact_id = v_new order by created_at limit 1);
  update public.contact_emails set is_preferred = true
  where id = (select id from public.contact_emails where contact_id = v_new order by created_at limit 1);
  v_phone := exists (select 1 from public.contact_phones where contact_id = v_new);
  v_email := exists (select 1 from public.contact_emails where contact_id = v_new);

  -- Las oportunidades que crearon esas conversaciones, con sus tareas y su historial.
  if p_move_opportunity then
    foreach v_conv in array v_convs loop
      v_opp := app.conversation_own_opportunity(v_conv);
      if v_opp is not null then
        v_opps := v_opps || v_opp;
      end if;
    end loop;
    update public.opportunities set contact_id = v_new where id = any (v_opps);
    update public.tasks set contact_id = v_new where opportunity_id = any (v_opps);
    update public.activities set contact_id = v_new where opportunity_id = any (v_opps) and contact_id = c.contact_id;
  end if;

  -- Las conversaciones; una que apuntaba a una oportunidad que se queda deja de apuntarle.
  update public.conversations set
    contact_id = v_new,
    opportunity_id = case when opportunity_id = any (v_opps) then opportunity_id end,
    identity_status = 'separada', identity_by = v_uid, identity_at = now(), separated_from = c.contact_id
  where id = any (v_convs);
  update public.activities set contact_id = v_new
  where contact_id = c.contact_id and kind like 'bandeja.%' and (data ->> 'conversacion')::uuid = any (v_convs);

  -- El permiso que aceptó la persona en ese mensaje pasa al contacto nuevo.
  insert into public.contact_consents (agency_id, contact_id, channel, purpose, status, source, actor_id)
  select c.agency_id, v_new, ch::public.contact_channel, 'servicio', 'otorgado',
         case c.channel when 'chat' then 'Chat web' else 'Formulario web' end || ': aceptó el aviso de privacidad', v_uid
  from unnest(array_remove(array[
    case when v_phone then 'whatsapp' end,
    case when v_phone then 'telefono' end,
    case when v_email then 'correo' end], null)) as ch;

  insert into public.activities (agency_id, contact_id, kind, data, actor_id) values
    (c.agency_id, c.contact_id, 'contacto.separado',
     jsonb_build_object('a', v_new, 'nombre', btrim(c.written_name), 'conversaciones', to_jsonb(v_convs), 'oportunidades', to_jsonb(v_opps)), v_uid),
    (c.agency_id, v_new, 'contacto.separado_de',
     jsonb_build_object('de', c.contact_id, 'nombre', v_old_name, 'conversaciones', to_jsonb(v_convs), 'oportunidades', to_jsonb(v_opps)), v_uid);
  insert into public.audit_events (agency_id, actor_id, action, object_type, object_id, changes)
  values (c.agency_id, v_uid, 'contact.separated', 'contact', v_new::text,
          jsonb_build_object('from', c.contact_id, 'conversations', to_jsonb(v_convs), 'opportunities', to_jsonb(v_opps)));
  return v_new;
end;
$$;

revoke all on function app.name_words(text), app.names_match(text, text), app.name_matches_contact(uuid, text),
  app.inbound_identity(uuid, uuid, boolean, text, text, text), app.identity_conversation(uuid),
  app.confirm_identity(uuid), app.conversation_own_opportunity(uuid), app.separate_contact(uuid, uuid[], boolean) from public;
grant execute on function app.confirm_identity(uuid), app.separate_contact(uuid, uuid[], boolean),
  app.conversation_own_opportunity(uuid), app.names_match(text, text), app.name_words(text) to authenticated;
