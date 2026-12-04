-- SPEC-006 parte B (RF-605): cada persona puede ocultar el recuadro "¿Qué es cada cosa?" de Mi día.
-- Migración solo aditiva. RLS de user_preferences (solo la propia fila) ya existe.
alter table public.user_preferences add column hide_word_guide boolean not null default false;
grant update (hide_word_guide) on public.user_preferences to authenticated;
