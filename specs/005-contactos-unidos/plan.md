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

## Prueba independiente (T-094, Sonnet 5.5, 3 dic 2026)

- H-1 (media): responder una conversación por confirmar armaba el enlace con el teléfono del cliente existente. Ahora la respuesta va solo al dato con que escribió la persona, y solo si ya estaba confirmado (D-14); si no escribió con ese medio, `identity_reply_blocked`.
- H-2 (baja): `app.conversation_own_opportunity` respondía con ids de otra agencia. Ahora exige `app.is_member`.
- H-3 (media): si la persona escribió solo con datos del cliente, el contacto nuevo queda sin teléfono ni correo (no pueden estar en dos clientes). La pantalla de separar lo avisa.
- H-4 (baja): nombres en letras no latinas quedaban siempre por confirmar. `app.name_words` conserva letras de cualquier alfabeto. Queda documentado que un solo nombre o apellido compartido coincide.
- H-5: captura de la bandeja rehecha con el código final.
- H-6: el aviso de la ficha enlaza cada mensaje por confirmar. El aviso verde de separar depende del enlace (desaparece al recargar), igual que los demás avisos de guardado.
- Pruebas: `tests/integration/contactos-unidos-qa.test.ts`; las aserciones de llamadas directas a la base ahora comprueban el código del error.
