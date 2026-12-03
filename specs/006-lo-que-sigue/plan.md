# Plan SPEC-006

## Parte A · Saludo hecho al responder

- Migración `20261203000000_saludo_hecho_al_responder.sql` (solo aditiva): columna `followup_steps.done_on_reply` (por defecto falsa, editable por quien puede editar el paso según RLS de S02b), función `app.seed_done_on_reply(agencia)` que la enciende en "Saludo de recibido por WhatsApp" de "Oportunidad nueva: contacto rápido", aplicada a las agencias existentes y llamada desde `create_agency` (mismo cuerpo que `20261110000000_acceso_retirado.sql` más esa línea).
- `replyConversation` (src/server/inbox.ts): después de registrar la respuesta, si la conversación tiene oportunidad, completa sus tareas abiertas cuyo `step_id` es de un paso con `done_on_reply`, con el resultado de `doneOnReplyResult` (src/domain/inbox.ts), actividad `tarea.completada` con `al_responder: true` y auditoría `task.completed` con actor quien respondió. Todo dentro de la misma transacción de la respuesta.
- Pantalla de seguimientos: casilla en el formulario del paso y la marca "se marca hecha al responder en la Bandeja" en la lista de pasos.
- Pruebas: `tests/integration/lo-que-sigue.test.ts` (AC-600 a AC-605) y `tests/unit/lo-que-sigue.test.ts`.

## Parte B y C

Se detallan al empezar cada parte.
