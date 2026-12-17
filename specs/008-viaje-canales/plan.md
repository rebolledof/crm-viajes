# Plan SPEC-008

- Servidor `src/server/timeline.ts`: `contactTimeline` y la nueva `tripTimeline` comparten una consulta con alcance (cliente o viaje) y un filtro por etiqueta aplicado en SQL (RF-805). Viaje de otra agencia: `not_found`.
- Reglas puras `src/domain/timeline.ts`: filtros de la línea de tiempo (`TIMELINE_FILTERS`, `parseTimelineFilter`) y prefijos de actividad por etiqueta, usados por la consulta.
- Servidor `src/server/trip-channels.ts`: `tripChannels` (conversación más reciente del viaje, teléfono y correo que se pueden usar, permisos) y `tripDoneOnReplyTasks` (tareas que se marcan hechas al responder).
- `openTaskLink` (src/server/tasks.ts) acepta un canal opcional ("whatsapp" o "correo") para "Otro canal" (RF-801).
- `openEmail` (src/server/contacts.ts): abre el correo desde el recuadro, con las mismas validaciones que `openTaskLink` por correo (RF-803).
- Pantalla `src/app/app/oportunidades/[id]/page.tsx`: `TaskItem` recibe `tripInbox` y `otherChannels` (solo esta pantalla); componentes nuevos `trip-channels.tsx` (recuadro "Escribir a…", menú "Otro canal") y reutiliza `Timeline` con título, filtros y texto vacío propios.
- Pruebas: `tests/integration/viaje-canales.test.ts` (AC-800 a AC-809, datos y servidor), `tests/unit/viaje-canales.test.ts` (reglas de filtros y del botón principal). AC-810 en el navegador (escritorio y 375 px, con teclado).

## Prueba independiente (T-117, Sonnet 5.5, 16 dic 2026)

- Sin hallazgos de seguridad. Comandos y navegador (1280 y 375 px, teclado, Lectura) en orden.
- H-1 (media): doble punto en "p. m.." en el texto de por dónde escribió. Ya corregido en el código; el servidor de pruebas corría una versión vieja.
- H-2 (media): correo con solo espacios daba un aviso genérico sin marcar el campo. Corregido (`invalid_input:emailMessage`, campo en rojo). Con prueba.
- H-3 (baja): el error de permiso retirado no decía qué hacer. Corregido en WhatsApp y correo. Con prueba.
- H-4 (baja): "Otro canal" no se cerraba con Escape ni al tocar fuera. Corregido (`details-menu.tsx`).
- H-5 (baja): `via` aceptaba tareas sin canal. Corregido: solo WhatsApp, correo y llamada. Con prueba.
- H-6 (baja): pruebas que faltaban; agregadas en `tests/integration/viaje-canales.test.ts`.
- Informe: carpeta del proyecto `pruebas/spec-008/informe.md`.
