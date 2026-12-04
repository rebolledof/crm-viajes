# ADR 0006 · Correo con Gmail: API de Gmail, token cifrado y revisión sin sesión

- Estado: Aceptado (4 dic 2026, al implementar SPEC-007 parte 2)

## Contexto

Felipe eligió Gmail para el piloto (sin dominio propio): una cuenta de Gmail por agencia que comparten todos los asesores, con la firma "asesor · agencia". Google pide verificar las apps que leen Gmail; en modo de prueba el permiso vence a los 7 días. El "modo personal" de Google Auth Platform no vence y no necesita revisión, pero solo deja conectar la cuenta que creó la app. Los correos nuevos tienen que llegar sin que nadie tenga la sesión abierta.

## Decisión

1. Se usa la API de Gmail con OAuth (permisos `gmail.readonly` y `gmail.send`, acceso sin conexión) desde el servidor, sin librerías (`fetch`). La app de Google la crea Felipe en modo personal con la cuenta del piloto; su ID y secreto van en variables de entorno de Vercel.
2. El token de actualización se guarda cifrado (AES-256-GCM con una clave derivada de `GMAIL_TOKEN_KEY`) en `email_accounts.token_cipher`. Ningún rol con sesión puede leer esa columna (permisos por columna) y nunca llega al navegador. Si la clave cambia, la cuenta queda "sin conexión" y hay que volver a conectar.
3. La revisión corre sin sesión, con el rol `anon` y funciones `security definer` de `app` (como el formulario, el chat y el aviso de WhatsApp, ADR 0002 y 0005): `email_sync_targets`, `email_ingest`, `email_attachment_add` y `email_sync_done`. La llaman Vercel Cron cada minuto (`/api/gmail/sync`, protegido con `CRON_SECRET`), la bandeja al abrirse (si no se revisó en 30 s) y el botón "Revisar ahora".
4. Se lee el historial de Gmail desde el último punto (`history_id`); si venció, se buscan los correos desde la última revisión. Solo entra la bandeja Principal (o solo la etiqueta CRM), nada anterior a la conexión y nada automático. El id de Gmail no se repite (`external_id`).
5. Una conversación de correo queda atada a su hilo de Gmail (`email_thread_id`). Responder desde el CRM envía con `In-Reply-To`/`References` en el mismo hilo; el estado del envío lo pone la base (`enviando` → `enviado` o `fallido`), nunca el navegador. Lo que se responde directo en Gmail entra como "Enviado desde Gmail", sin autor del CRM.

## Consecuencias

- Cada agencia necesita su propia app de Google mientras se use el modo personal; para que cada asesor conecte su propio correo habría que verificar la app con Google (más adelante).
- `anon` puede ejecutar cuatro funciones más; el esquema `app` no está expuesto en la API REST de Supabase. Probado en `tests/integration/chat.test.ts` y `gmail.test.ts`.
- Riesgo aceptado (prueba independiente, H-6): `email_sync_targets` (anon) y `email_send_token` (administrador o asesor) devuelven el token cifrado, porque el servidor lo necesita para revisar y enviar. Sin `GMAIL_TOKEN_KEY`, que solo está en Vercel, no sirve. Si algún día se expone `app` o se usa la base desde otro lugar, pasar la revisión a un rol propio en vez de `anon`.
- Varias revisiones a la vez (cron, bandeja, "Revisar ahora") se ordenan con un candado por mensaje en la base; no hay candado por cuenta, así que dos revisiones pueden leer lo mismo y la base descarta los repetidos.
- Vercel Cron solo corre en producción: en la vista previa los correos llegan al abrir la bandeja o con "Revisar ahora".
