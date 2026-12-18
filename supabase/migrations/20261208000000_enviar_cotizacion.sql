-- SPEC-011: enviar la cotización al cliente desde el CRM (WhatsApp o Gmail) con el PDF adjunto.
-- Solo aditiva: un campo nuevo en messages, una regla y una función para abrir un hilo de correo
-- cuando el cliente nunca escribió por la Bandeja.

-- El mensaje que llevó el PDF de una versión enviada. El PDF no se copia: es el de quote_pdfs.
alter table public.messages add column quote_version_id uuid;
alter table public.messages
  add constraint messages_quote_version_fk foreign key (agency_id, quote_version_id) references public.quote_versions (agency_id, id);
create index messages_quote_version_idx on public.messages (quote_version_id, created_at desc) where quote_version_id is not null;

-- Un mensaje con cotización solo puede ser una respuesta de la agencia por WhatsApp o correo, de una
-- versión ya enviada (con su PDF guardado) y a la misma persona del viaje de esa cotización.
create function app.messages_quote_rules() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.quote_version_id is null then
    return new;
  end if;
  if new.direction <> 'saliente' or new.via not in ('whatsapp', 'correo') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if not exists (
    select 1
    from public.quote_versions v
    join public.quote_pdfs p on p.quote_version_id = v.id
    join public.quotes q on q.id = v.quote_id
    join public.opportunities o on o.id = q.opportunity_id
    join public.conversations c on c.id = new.conversation_id and c.agency_id = new.agency_id
    where v.id = new.quote_version_id and v.agency_id = new.agency_id
      and v.status in ('enviada', 'aceptada')
      and c.contact_id = o.contact_id
  ) then
    raise exception 'quote_not_sendable' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger messages_quote_rules before insert on public.messages
  for each row execute function app.messages_quote_rules();

-- Cliente que nunca escribió por la Bandeja (viaje creado a mano): la cotización abre un hilo de
-- correo nuevo con él. Solo asesor o administrador, a un correo confirmado del cliente del viaje.
create function app.quote_email_conversation(p_opportunity uuid, p_email text, p_subject text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency uuid;
  v_contact uuid;
  v_id uuid;
begin
  select agency_id, contact_id into v_agency, v_contact from public.opportunities where id = p_opportunity;
  if not found or not app.has_role(v_agency, array['admin', 'asesor']::public.agency_role[]) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.contact_emails e
    where e.contact_id = v_contact and e.agency_id = v_agency and e.email = lower(btrim(p_email)) and not e.unverified
  ) then
    raise exception 'email_unverified' using errcode = 'P0001';
  end if;
  insert into public.conversations (agency_id, contact_id, opportunity_id, channel, assignee_id, subject, written_email)
  values (v_agency, v_contact, p_opportunity, 'correo', auth.uid(), nullif(left(btrim(p_subject), 200), ''), lower(btrim(p_email)))
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function app.messages_quote_rules() from public;
revoke all on function app.quote_email_conversation(uuid, text, text) from public;
grant execute on function app.quote_email_conversation(uuid, text, text) to authenticated;
