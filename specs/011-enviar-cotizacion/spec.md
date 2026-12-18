# SPEC-011 Enviar la cotización al cliente desde el CRM

- Estado: **Aprobada** por Felipe el 17 dic 2026, 10:56 p. m. hora Colombia ("Sí, con las 4": las cuatro recomendaciones de la sección Decisiones).
- Propietario: Felipe
- Fase: A MVP piloto.
- Deriva de: SPEC-004 (enviar congela la versión y genera el PDF), SPEC-007 (WhatsApp con simulador y Gmail en la Bandeja), SPEC-009 (menú Cotizaciones). Levanta la exclusión de SPEC-007 "Enviar adjuntos desde el CRM", solo para el PDF de la cotización.
- Pedido de Felipe (17 dic 2026): enviar la cotización desde la Bandeja, por el canal por donde escribió el cliente, y "si estoy en cotizaciones que pueda enviar desde ahí".
- Imágenes de la propuesta: carpeta del proyecto `diseno/propuesta-enviar-cotizacion/` (mockups.html y PNG, datos inventados).

## Problema

Hoy "Enviar al cliente" congela la versión y genera el PDF, pero el CRM no le escribe al cliente: el asesor descarga el PDF y lo manda por su cuenta desde WhatsApp o Gmail. Ese envío no queda en la conversación, no se ve en la línea de tiempo y el equipo no sabe por dónde ni cuándo le llegó la cotización al cliente.

## Usuarios

- Asesor y administrador: envían la cotización y la reenvían.
- Lectura: ve en la conversación que se envió; no envía.

## Alcance

### ① Un solo envío: congelar + mandar el PDF con un mensaje corto

1. Al pulsar **"Enviar al cliente"** (en Cotizaciones o en la Bandeja) se abre una sola ventana con:
   - **Por dónde**: WhatsApp o Correo, ya elegido el canal por donde escribió el cliente por última vez sobre ese viaje (regla 4). Se puede cambiar.
   - **A quién**: el número o el correo que va a recibirla (el de la conversación).
   - **Mensaje** editable, ya escrito: "Hola Laura, te envío la cotización N.º 0014 para Cartagena (7 noches, 2 adultos). Total 8.270.000 COP, válida hasta el 23/12/2026. Cualquier duda me escribes por aquí." En correo, además el **asunto** ("Cotización N.º 0014 · Cartagena") si es un hilo nuevo; si el cliente ya escribió por correo, va como respuesta en su hilo.
   - **Adjunto**: el PDF de esa versión (nombre y tamaño), que se genera al enviar como hoy.
   - Lo que ya decía la confirmación de SPEC-004 (la versión se congela, la anterior pasa a Sustituida, el viaje cambia de etapa).
   - Botón **"Enviar por WhatsApp"** o **"Enviar por correo"**.
2. Al confirmar, en una sola operación: la versión queda **Enviada** (como hoy), se genera el PDF y sale el mensaje con el PDF adjunto por el canal elegido. El mensaje queda en la conversación de la Bandeja con su estado (enviado, entregado, leído o "No se entregó"), con una tarjeta de la cotización (número, versión, total y "Abrir cotización").
3. Si el mensaje no sale (Gmail desconectado, error de WhatsApp), la versión igual queda Enviada y el PDF guardado; el mensaje queda **"No se entregó"** con el motivo y **"Reintentar"**, y la pantalla de la cotización lo avisa en ámbar. (Decisión 1.)

### ② Por dónde se manda

4. **Canal recomendado**: el de la conversación más reciente del cliente vinculada al viaje; si no hay, la más reciente del cliente. WhatsApp si escribió por WhatsApp; Correo si escribió por correo. Si escribió por el **chat web** o el **formulario**, el chat no puede llevar archivos: se recomienda WhatsApp si dejó teléfono y WhatsApp está conectado o simulado, si no Correo si dejó correo y Gmail está conectado.
5. **WhatsApp dentro de las 24 horas**: sale como documento con el mensaje como texto. **Pasadas las 24 horas**: WhatsApp solo deja plantillas, así que sale con la plantilla aprobada **"Tu cotización está lista"** con el PDF adjunto; la ventana muestra la vista previa de la plantilla en lugar del texto libre. Si la agencia no tiene esa plantilla aprobada, el canal sale apagado con el motivo. (Decisión 2.)
6. **El cliente nunca escribió por la Bandeja** (viaje creado a mano): se ofrece **Correo** en un hilo nuevo si el cliente tiene correo y Gmail está conectado, y WhatsApp con la plantilla si tiene teléfono y WhatsApp está conectado. (Decisión 3.)
7. **Ningún canal disponible** (sin Gmail ni WhatsApp conectados, sin datos, permiso retirado o dato sin verificar): la ventana dice por qué y ofrece **"Solo congelar; lo mando yo"**, que es el envío de hoy (descargar PDF y abrir WhatsApp o el correo del asesor). Esta opción también está siempre como enlace secundario.
8. Mismas reglas de hoy para a quién se escribe: se responde al dato por donde escribió el cliente; un permiso de contacto retirado o un dato "por confirmar" apaga ese canal con el motivo.
9. En el **simulador**, el PDF aparece en el celular dibujado como documento; no sale a WhatsApp. Mientras no esté conectado el número de Meta (SPEC-007 parte 3), a un cliente real por WhatsApp el canal sale apagado con "WhatsApp todavía no está conectado".

### ③ Desde la Bandeja

10. En una conversación cuyo cliente tiene cotizaciones, junto a "Respuestas guardadas" aparece **"Enviar cotización"**. Abre la lista de las cotizaciones de sus viajes: las **listas para enviar** (borrador completo) y las ya **enviadas** vigentes. Elegir una abre la ventana del alcance 1, ya en el canal de esa conversación. Si no hay cotizaciones, el botón no sale; si hay borradores incompletos, dicen qué falta y llevan a terminarlos.
11. Una versión **ya enviada** se puede **reenviar** (mismo PDF, sin crear versión nueva ni cambiar etapa), por ejemplo si el cliente dice que no le llegó o la pide por otro canal.

### ④ Desde Cotizaciones

12. En la cotización, "Antes de enviar" mantiene **"Enviar al cliente"** y ahora abre la ventana del alcance 1. Una versión enviada muestra **"Enviada por WhatsApp a Laura el 18/12, 10:05 a. m. · Entregado"** con "Ver en la Bandeja" y **"Reenviar"**.
13. En la lista de Cotizaciones, la fila "Esperando al cliente" dice por dónde se envió ("por WhatsApp", "por correo" o "la mandó el asesor").

## Alcance excluido

- Adjuntar otros archivos desde la Bandeja (solo el PDF de la cotización).
- Enviar por el chat web (no lleva archivos) o un enlace público para ver la cotización (S09).
- Que el cliente acepte desde WhatsApp o correo (sigue: el asesor marca la respuesta).
- El número real de Meta: este envío usa el mismo "enviador" y funcionará cuando llegue la parte 3 de SPEC-007.
- Cambios en el PDF, cálculos, versiones o permisos.

## Requisitos funcionales

- RF-1100: Enviar por el CRM congela la versión, guarda el PDF y crea el mensaje saliente con el PDF adjunto en la misma transacción; el mensaje queda unido a la versión enviada.
- RF-1101: El canal y el destinatario se validan en el servidor con las reglas de la Bandeja (SPEC-003, SPEC-005, SPEC-007): consentimiento, dato confirmado, 24 horas de WhatsApp, plantilla aprobada, Gmail conectado.
- RF-1102: Reenviar una versión enviada no crea versión, no cambia el estado ni la etapa; adjunta el mismo PDF guardado.
- RF-1103: Solo admin y asesor envían o reenvían (permiso quotes.write y crm.write); Lectura no. Una cotización o conversación de otra agencia da "no encontrado".
- RF-1104: Un envío fallido conserva la versión enviada y el mensaje "No se entregó" con su texto y adjunto, para reintentar.
- RF-1105: El envío queda en la auditoría, en la línea de tiempo del cliente y del viaje ("Cotización N.º 0014 v2 enviada por WhatsApp").

## Criterios de aceptación

- AC-1100 (alcance 1, RF-1100): Dado un borrador listo de Laura, cuya última conversación del viaje es de WhatsApp (simulador) dentro de las 24 horas, cuando Ana pulsa "Enviar al cliente" en Cotizaciones, ve WhatsApp elegido, el mensaje ya escrito y el PDF, y confirma, entonces la versión queda Enviada, el celular del simulador muestra el PDF con el mensaje y la conversación de la Bandeja muestra el mensaje con la tarjeta de la cotización y "Entregado".
- AC-1101 (alcance 2, regla 4): Dado que Laura escribió por correo (Gmail conectado), cuando Ana envía desde Cotizaciones, entonces el correo sale en el mismo hilo con el PDF adjunto, asunto "Re: …", y queda en la conversación.
- AC-1102 (regla 5): Dado que el último mensaje de Laura por WhatsApp fue hace 25 horas, entonces la ventana muestra la plantilla "Tu cotización está lista" con el PDF; si la plantilla no está aprobada, WhatsApp sale apagado con el motivo y se ofrece correo o "lo mando yo".
- AC-1103 (regla 6): Dado un viaje creado a mano, cliente con correo y Gmail conectado, entonces se ofrece Correo en un hilo nuevo con asunto "Cotización N.º 0014 · Cartagena" y el envío crea una conversación de correo en la Bandeja.
- AC-1104 (regla 7): Dada una agencia sin Gmail ni WhatsApp, entonces la ventana dice "Esta agencia no tiene WhatsApp ni Gmail conectados" y el botón es "Solo congelar; lo mando yo", que hace lo mismo de hoy.
- AC-1105 (RF-1104, alcance 3): Dado que Gmail perdió la conexión, cuando Ana envía por correo, entonces la versión queda Enviada, el mensaje "No se entregó: se perdió la conexión con Gmail" con "Reintentar", y la cotización muestra el aviso ámbar.
- AC-1106 (alcance 10): Dada la conversación de WhatsApp de Laura con un borrador listo y una v1 enviada, cuando Ana pulsa "Enviar cotización", entonces ve las dos; al elegir el borrador se abre la ventana en WhatsApp y al enviarla pasa igual que en AC-1100.
- AC-1107 (RF-1102, alcance 11): Dada la v1 enviada, cuando Ana pulsa "Reenviar" por correo, entonces sale el mismo PDF (mismo sha256), la versión sigue v1 Enviada y la etapa no cambia.
- AC-1108 (RF-1101): Dado un permiso de WhatsApp retirado o un teléfono "por confirmar", entonces WhatsApp sale apagado con el motivo y el servidor rechaza el envío directo.
- AC-1109 (RF-1103): Dado un usuario de Lectura, entonces no ve "Enviar cotización" ni "Reenviar" y el servidor rechaza la llamada directa; dado un asesor de la agencia B, una versión de A da "no encontrado".
- AC-1110 (usabilidad): La ventana funciona a 375 px y con teclado; un envío rechazado conserva el mensaje y el asunto escritos y resalta el campo; tras enviar, la pantalla dice "Enviada por WhatsApp a Laura" con enlace a la conversación.

## Datos

- Migración aditiva: `messages.quote_version_id` (opcional, referencia a la versión enviada en la misma agencia). El PDF no se copia: el adjunto del mensaje es el PDF guardado de esa versión (`quote_pdfs`). Sin tablas nuevas; RLS de `messages` sin cambios. Felipe pega la migración en la base de pruebas antes del merge.
- Gmail: el correo se arma como MIME con el PDF adjunto (base64). WhatsApp: el simulador recibe el documento por el mismo procesador de avisos; Meta (parte 3) subirá el PDF a su API de medios.

## Decisiones para Felipe

1. **Si el mensaje no sale, ¿la versión queda enviada?** Recomendado: **sí**, queda Enviada con "No se entregó" y "Reintentar" (el PDF ya existe y es el mismo). La alternativa (no congelar si falla) obliga a deshacer etapa y tareas.
2. **WhatsApp pasadas 24 horas.** Recomendado: usar la plantilla "Tu cotización está lista" con el PDF (en Meta tiene costo; en el simulador no).
3. **Cliente que nunca escribió.** Recomendado: ofrecer correo en un hilo nuevo (o WhatsApp con plantilla) en lugar de solo "lo mando yo".
4. **Reenviar** una versión ya enviada desde la Bandeja y Cotizaciones. Recomendado: sí.

## Entrega

Un PR: migración, envío con adjunto (Gmail y simulador), ventana compartida, botón en la Bandeja, cambios en Cotizaciones, pruebas unitarias, de integración (acceso cruzado y reglas) y recorrido a 375 px. Prueba independiente con Sonnet antes del merge y tablero actualizado.
