# Plan SPEC-011

Migración aditiva `20261208000000_enviar_cotizacion.sql` (ADR 0007): `messages.quote_version_id` con su llave a `quote_versions` en la misma agencia, la regla `app.messages_quote_rules` (solo un mensaje saliente de WhatsApp o correo, de una versión enviada o aceptada con PDF guardado y del mismo cliente) y `app.quote_email_conversation` (abre una conversación de correo para un cliente que nunca escribió, con su correo verificado). Sin tablas nuevas; RLS de `messages` sin cambios.

- Reglas puras en `src/domain/quote-send.ts`: canal recomendado, mensaje por defecto, asunto del hilo nuevo, parámetros de la plantilla `cotizacion_lista` y límites del texto. `src/domain/email.ts` arma el correo MIME con adjuntos (`multipart/mixed`, nombre de archivo saneado). Pruebas en `tests/unit/quote-send.test.ts`.
- Servidor `src/server/quote-send.ts`: `quoteSendOptions` (qué canales hay y por qué no) y `sendQuoteToClient` (congela con `sendQuoteVersion` si es borrador, abre la conversación de correo si hace falta y responde con `replyConversation` llevando el PDF; auditoría `quote.delivered`). `replyConversation` (Bandeja) acepta `quoteVersionId` y `subject`; Gmail adjunta el PDF guardado (`storedQuotePdf`) y el simulador lo muestra como documento. Reintentar conserva el PDF y el asunto. Pruebas en `tests/integration/enviar-cotizacion.test.ts` (AC-1100 a AC-1109 y reglas de la base).
- Pantallas: ventana compartida `src/app/app/cotizaciones/send-quote-dialog.tsx` (canal, destinatario, asunto, mensaje, PDF, "Solo congelar; lo mando yo"); en la cotización, "Enviar al cliente" usa la ventana y el recuadro "Enviada por…" con Ver en la Bandeja, Reenviar o Reintentar; en la lista de Cotizaciones, la línea de entrega; en la Bandeja, "Enviar cotización" (elegir cuál) y la tarjeta del PDF en el mensaje; en el simulador, el PDF que recibe el cliente.
- Meta (parte 3 de SPEC-007) sigue sin conectar: a un cliente real de WhatsApp la ventana le apaga WhatsApp con el motivo.

## Prueba independiente (T-133, Sonnet 5.5, 17 dic 2026)

Informe: carpeta del proyecto `pruebas/spec-011/informe.md`. Comandos del probador: typecheck, 280 unitarias, 364 de integración y build sin errores; lint sin errores en `src` y `tests`. Ningún hallazgo alto.

- H-1 (media): "Reintentar" en la cotización abría la ventana y mandaba un mensaje nuevo; tras un hilo de correo nuevo que falló, cada intento abría otra conversación. Corregido: "Reintentar" vuelve a mandar el mismo mensaje (texto, PDF, conversación y asunto) y "Cambiar canal o mensaje" usa la misma conversación de correo del viaje. Prueba en `enviar-cotizacion.test.ts`.
- H-2 (baja): el reintento perdía el asunto escrito. Corregido: usa el asunto guardado en la conversación. Misma prueba.
- H-3 (baja): desde una conversación de chat o formulario, el correo quedaba dentro de ella. Corregido: solo una conversación de correo lleva correos. Prueba nueva.
- H-4 (baja): en la Bandeja el aviso decía "mira el motivo en la Bandeja". Ahora dice que el motivo está debajo del mensaje.
- H-5 (baja): faltaba la frase de AC-1104 y con WhatsApp apagado el motivo hablaba de Meta. Corregido, con prueba.
- H-6 (baja): faltaba la prueba del teléfono por confirmar de AC-1108. Al escribirla se vio que la cotización podía salir a un WhatsApp cuyo dueño estaba por confirmar: ahora WhatsApp y correo se apagan con el motivo ("Primero confirma en la Bandeja…") y también un teléfono sin verificar.
- H-7 (baja): texto de la etapa en la v2. Ahora "El viaje no cambia de etapa: sigue en «…»".
- H-8 (baja): una entrega fallida decía "Registrar respuesta" en la lista. Ahora "Reintentar el envío". Prueba unitaria.
- H-9 (informativa): asunto codificado sin partir a 75 caracteres; ya era así y Gmail lo acepta. Se deja.
