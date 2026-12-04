-- SPEC-006 parte A (aprobada por Felipe el 3 dic 2026): un paso de seguimiento puede marcarse
-- hecho solo cuando alguien responde el mensaje en la Bandeja. Migración solo aditiva: columna
-- nueva, función nueva y create_agency con el mismo cuerpo más una línea.

alter table public.followup_steps add column done_on_reply boolean not null default false;
grant update (done_on_reply) on public.followup_steps to authenticated;

-- Enciende la opción en el saludo de la plantilla precargada "Oportunidad nueva: contacto rápido".
create function app.seed_done_on_reply(p_agency uuid) returns void
language sql security definer set search_path = ''
as $$
  update public.followup_steps s set done_on_reply = true
  from public.followup_templates t
  where t.id = s.template_id and t.agency_id = p_agency and t.trigger = 'creada'
    and t.name = 'Oportunidad nueva: contacto rápido' and s.title = 'Saludo de recibido por WhatsApp';
$$;
revoke all on function app.seed_done_on_reply(uuid) from public;

-- Agencias que ya existen (AC-605).
select app.seed_done_on_reply(id) from public.agencies;

create or replace function public.create_agency(p_name text, p_slug text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.memberships where user_id = v_uid and revoked_at is null)
     and exists (select 1 from public.memberships where user_id = v_uid and revoked_at is not null) then
    raise exception 'access_revoked' using errcode = 'P0001';
  end if;
  insert into public.agencies (name, slug, created_by) values (btrim(p_name), p_slug, v_uid)
    returning id into v_id;
  insert into public.memberships (agency_id, user_id, email, role) values (v_id, v_uid, v_email, 'admin');
  perform app.seed_pipeline(v_id);
  perform app.seed_followups(v_id, v_uid);
  perform app.seed_done_on_reply(v_id);
  perform app.seed_inbox(v_id, v_uid);
  insert into public.audit_events (agency_id, actor_id, action, object_type, object_id, changes)
    values (v_id, v_uid, 'agency.created', 'agency', v_id::text, jsonb_build_object('name', btrim(p_name), 'slug', p_slug));
  return v_id;
end;
$$;
revoke all on function public.create_agency(text, text) from public, anon;
grant execute on function public.create_agency(text, text) to authenticated;
