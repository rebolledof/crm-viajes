# Plan SPEC-006

## Parte A · Saludo hecho al responder

- Migración `20261203000000_saludo_hecho_al_responder.sql` (solo aditiva): columna `followup_steps.done_on_reply` (por defecto falsa, editable por quien puede editar el paso según RLS de S02b), función `app.seed_done_on_reply(agencia)` que la enciende en "Saludo de recibido por WhatsApp" de "Oportunidad nueva: contacto rápido", aplicada a las agencias existentes y llamada desde `create_agency` (mismo cuerpo que `20261110000000_acceso_retirado.sql` más esa línea).
- `replyConversation` (src/server/inbox.ts): después de registrar la respuesta, si la conversación tiene oportunidad, completa sus tareas abiertas cuyo `step_id` es de un paso con `done_on_reply`, con el resultado de `doneOnReplyResult` (src/domain/inbox.ts), actividad `tarea.completada` con `al_responder: true` y auditoría `task.completed` con actor quien respondió. Todo dentro de la misma transacción de la respuesta.
- Pantalla de seguimientos: casilla en el formulario del paso y la marca "se marca hecha al responder en la Bandeja" en la lista de pasos.
- Pruebas: `tests/integration/lo-que-sigue.test.ts` (AC-600 a AC-605) y `tests/unit/lo-que-sigue.test.ts`.

## Parte B · Mi día "Lo que sigue" y las cinco palabras

- Reglas puras en `src/domain/next-up.ts`: grupo (Ahora, Hoy, Más adelante), orden (en Ahora primero los sin responder; luego lo que vence antes; un viaje sin tarea al final de Hoy), acción de cada cosa y una fila por cliente con "y N cosas más". `mostUrgent` es la misma regla para la ficha (parte C).
- Servidor `src/server/next-up.ts`: `collectNextUp` junta mensajes abiertos (míos o sin asignar), tareas abiertas mías, cotizaciones enviadas que vencen en 2 días (las mismas reglas que "Cotizaciones por vencer") y viajes míos abiertos sin tarea. Lectura no ve mensajes porque no responde. Sirve también para un cliente (parte C).
- Pantalla `src/app/app/page.tsx` y `next-up-ui.tsx`: cada fila es un `<details>`; el resumen trae cliente, etiqueta, viaje y etapa, cuándo y el botón; al abrirla se ve la tarea con "Marcar hecha" y lo demás del cliente. En el celular solo la primera fila muestra el botón en el resumen. Se quitan el plan de 5 pasos y las tarjetas anteriores (decisión 1).
- "¿Qué es cada cosa?": migración `20261205000000_lo_que_sigue.sql` (columna `user_preferences.hide_word_guide`, solo aditiva; RLS de la tabla ya limita a la propia fila).
- Cinco palabras: los textos visibles cambian con un cambio automático que solo toca textos (no rutas ni códigos), revisado a mano por concordancia (el viaje, el mensaje). "Seguimientos" pasa a "Tareas automáticas" en el menú de configuración, que se llama "Configuración" y lo ven todos (los asesores tienen plantillas personales). El tipo de tarea "Seguimiento" se muestra como "Retomar".
- Pruebas: `tests/integration/lo-que-sigue-b.test.ts` (AC-610 a AC-613, AC-615), `tests/unit/lo-que-sigue.test.ts` (reglas) y `tests/unit/cinco-palabras.test.ts` (AC-614: recorre los textos de la interfaz con el analizador de TypeScript y revisa el menú). AC-616 se revisó en el navegador (escritorio y 375 px, con teclado).

### Prueba independiente de la parte B (T-100, Sonnet 5.5, 4 dic 2026)

- H-1 (media): una cotización enviada de un viaje ganado o perdido seguía en Hoy. Corregido: solo viajes abiertos. Con prueba.
- H-2 (media): concordancia tras el cambio de palabras. Estado del viaje "Abierto/Ganado/Perdido" (`TRIP_STATE_LABELS`, aparte del tipo de etapa); filtros y estados de la Bandeja "Míos/Todos/Resueltos", "Abierto/Resuelto"; "se reabre solo".
- H-3 (media): nombres guardados en la base con las palabras viejas (plantillas sembradas como "Oportunidad nueva: contacto rápido", la etapa "Pendiente de contacto" y el texto de cancelación automática). Cambiarlos toca datos de las agencias: decide Felipe.
- H-4 (baja): el texto del viaje sin tareas hablaba de la sección vieja de Mi día. Corregido.
- H-5 (baja): "Llamar" y "Hacer" abren la fila, donde se marca hecha; no llaman. Anotado.
- H-6 (baja): ocultar el recuadro no muestra un aviso; el cambio se ve en la pantalla. Anotado.
- Pruebas extra del probador: `tests/unit/lo-que-sigue-b-qa.test.ts` y `tests/integration/lo-que-sigue-b-qa.test.ts`.

## Parte C · Ficha del cliente: lo que sigue y línea de tiempo

- Reglas puras en `src/domain/timeline.ts`: etiqueta de cada actividad con las cinco palabras, a dónde lleva ("Ver") y el orden (lo más reciente arriba, estable con la misma hora). Las actividades `bandeja.recibido` y `bandeja.respuesta` no se repiten porque ya salen como mensaje.
- Servidor `src/server/timeline.ts`: `contactNextUp` usa `collectNextUp` con todo lo del cliente, sea de quien sea (RF-606), y la misma regla de Mi día; `contactTimeline` junta actividades, mensajes escritos y respuestas, y cotizaciones enviadas, aceptadas o rechazadas. De la cotización solo sale el total de venta (RF-607). Un cliente de otra agencia da `not_found`. De a 50; "Ver más" pide 50 más (hasta 1000).
- Pantalla `src/app/app/contactos/[id]/page.tsx` y `next-step.tsx`: franja "Lo que sigue con <nombre>: <acción>" debajo del aviso de mensajes por confirmar. Para una tarea: "Hecho" pide qué pasó y la completa, "Cambiar la fecha" y "Programar otra tarea". Para un mensaje, cotización o viaje: "Ir a responder", "Revisar la cotización" o "Decidir qué sigue" lleva a donde se hace y "Cambiar: programar una tarea". Sin nada: "Nada pendiente con <nombre>" con "Programar una tarea", que abre "Nueva tarea". La tarjeta "Viaje en curso" con la barra de etapas se quita (la franja la reemplaza); "Viajes" pasa a la columna derecha con "Nueva cotización" en los viajes abiertos. "Historial" pasa a "Línea de tiempo" y conserva "Se unió por…" de SPEC-005 debajo de cada mensaje que escribió la persona.
- Pruebas: `tests/integration/ficha-lo-que-sigue.test.ts` (AC-620 a AC-623, RF-606, RF-607 y "Ver más") y `tests/unit/linea-de-tiempo.test.ts`. AC-624 en el navegador: escritorio y 375 px, "Hecho" y "Programar una tarea" con teclado (capturas en `diseno/implementado/ficha/`).

### Prueba independiente de la parte C (T-102, Sonnet 5.5, 4 dic 2026)

- H-1 (media): las actividades que no se muestran (mensaje recibido o respondido) se filtraban después del límite y podían esconder tareas o cambios de etapa más antiguos. Corregido: se filtran en la consulta. Con prueba (`tests/integration/ficha-lo-que-sigue-qa.test.ts`).
- H-2 (baja): las cotizaciones se limitaban por la fecha de envío aunque también sale cuándo se decidieron. Corregido: se ordenan por lo último que pasó con cada versión.
- H-3 (baja): no hay pruebas de componente de la franja ni de la línea de tiempo; se revisaron en el navegador (capturas en `diseno/implementado/ficha/`). Anotado.
- H-4 (baja): "Hecho: responder" no marcaba nada; solo llevaba a la Bandeja. Corregido: dice "Ir a responder", "Revisar la cotización" o "Decidir qué sigue".
- Seguridad sin hallazgos: agencia de la sesión, `not_found` para otra agencia, Lectura sin coste ni margen, acciones autorizadas en el servidor.
