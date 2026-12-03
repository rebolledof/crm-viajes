# Plan SPEC-005

- Migración `20261204000000_contactos_unidos.sql` (solo aditiva):
  - `conversations`: `written_name`, `written_phone`, `written_email`, `matched_by` (telefono/correo), `identity_status` (por_confirmar/confirmada/separada), `identity_by`, `identity_at`, `separated_from`.
  - `contact_phones` y `contact_emails`: `source_conversation_id` (la conversación en la que llegó un dato nuevo de un contacto existente).
  - Tabla `contact_other_names` con `agency_id`, RLS de lectura por miembro y sin escritura directa.
  - `app.names_match` (regla del alcance 2, sin tildes ni mayúsculas, palabras del más corto dentro del más largo) y `app.inbound_identity`, que llaman `submit_web_form` y `chat_start` (mismo cuerpo que en `20261106000000` y `20261108000000` más una línea).
  - `app.confirm_identity` y `app.separate_contact` (security definer): comprueban agencia, rol (asesor o administrador), que la conversación sea de quien confirma o sin responsable (entonces la toma) y que esté por confirmar. Separar crea el contacto, mueve los datos que llegaron nuevos en esas conversaciones, el viaje que creó la conversación (si está marcado) con sus tareas e historial, las conversaciones y su historial de bandeja, y copia el permiso de privacidad. Deja historial en los dos contactos y auditoría.
- Servidor: `src/server/identity.ts` (confirmar, vista previa de separar, separar, datos para la ficha).
- Pantallas: bandeja (lista con el nombre escrito y aviso ámbar; aviso con comparación y botones; paso "Confirma quién escribió" en Qué hacer ahora; aviso verde después de separar), `/app/bandeja/separar` y ficha del contacto (origen de cada dato sin verificar, otros nombres, "Se unió por…" en el historial y aviso de mensajes por confirmar).
- Decisión al implementar: el teléfono y el correo que llegaron nuevos en el mensaje pasan siempre al contacto nuevo (se muestran marcados y fijos), porque eran de esa persona; lo que se elige es el viaje y los otros mensajes. Así el contacto viejo no se queda con datos de otra persona.
- Pruebas: `tests/integration/contactos-unidos.test.ts` (AC-500 a AC-511). Revisión en navegador con Playwright (escritorio y 375 px): capturas en `diseno/implementado/contactos-unidos/` de la carpeta del proyecto.
