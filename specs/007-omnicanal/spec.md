# SPEC-007 Omnicanal: WhatsApp y correo de Gmail dentro de la bandeja

- Estado: **Aprobada por Felipe** (4 dic 2026, "Aprobada, empieza con el simulador", con las 4 decisiones recomendadas). Parte 1 implementada el 4 dic 2026; parte 2 (Gmail) implementada el 4 dic 2026.
- Notas de la parte 1: en el simulador los archivos pesan hasta 2,5 MB (límite de las acciones del servidor); "Borrar datos del simulador" conserva a los clientes de prueba que tienen una cotización (las cotizaciones no se borran) y les quita sus mensajes; "Simular que pasaron 24 horas" es solo del administrador. ADR 0005.
- Propietario: Felipe
- Sprint: S05 (fase A MVP piloto), antes del piloto con la agencia.
- Deriva de: SPEC-003 (bandeja; parte 3 "correo" queda reemplazada por esta spec), SPEC-005 (contactos unidos y "¿Es la misma persona?") y la conversación con Felipe del 4 dic 2026: para que el piloto sea atractivo, toda la comunicación debe quedar en un solo lugar.
- Depende de: PR #12 (SPEC-005 y SPEC-006). Se implementa sobre `main` después de ese merge, porque los mensajes de WhatsApp y correo usan las mismas reglas de unión y aviso.

## Problema

Hoy el chat web y el formulario ya entran a la bandeja, pero los dos canales que más usa una agencia, WhatsApp y el correo, siguen afuera. El asesor responde desde su celular o desde Gmail y el CRM no se entera: no hay historial completo del cliente, no hay alerta de "sin responder" y el gerente no ve quién atiende a quién. Para el piloto, Felipe quiere mostrar que **todo lo que el cliente escribe, por cualquier medio, queda en la ficha**.

Además, conectar WhatsApp de verdad depende de Meta (cuenta de negocio, número, aprobación del nombre y de las plantillas). Felipe no quiere que el demo espere ese trámite.

## Lo que decidió Felipe (4 dic 2026)

- Correo con **Gmail** al principio, no con dominio propio.
- WhatsApp con **un número de Felipe** para el piloto, no el de la agencia. Felipe paga los mensajes.
- **No se trae historial**: se guarda desde el día en que se conecta cada canal.
- **Un número y un correo por agencia** en el piloto.
- Un **simulador de WhatsApp** dentro del CRM para avanzar y hacer demos sin depender de Meta, y la conexión al **número de prueba de Meta** lista para cuando Felipe cree la app.

## Datos externos verificados el 4 dic 2026 (cambian la propuesta)

1. **Gmail en "modo de prueba" vence cada 7 días.** Una app de Google en estado de prueba que pide permisos de Gmail pierde la autorización a los 7 días ([Google, Manage App Audience](https://support.google.com/cloud/answer/15549945)). Habría que reconectar cada semana. La salida para el piloto es el **"modo personal"** de Google Auth Platform: una app que solo puede usar la cuenta de Google que la creó, sin revisión de Google y sin el vencimiento de 7 días ([Google, Get started with the Google Auth Platform](https://support.google.com/cloud/answer/15544987)). Sirve para una sola cuenta de Gmail; para varias agencias reales hará falta otra vía (ver "Después del piloto").
2. **Desde el 1 de octubre de 2026 Meta cobra también las respuestas** dentro de las 24 horas (antes eran gratis). Cada mensaje que envía la agencia tiene un costo pequeño; las plantillas fuera de las 24 horas siguen cobrándose ([aviso de Twilio sobre el cambio de Meta](https://support.twilio.com/hc/en-us/articles/53100480177819-Notice-Changes-to-WhatsApp-s-Pricing-October-2026), [precios de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)). Con el número de prueba y el simulador no hay costo.
3. **WhatsApp ya no siempre manda el teléfono del cliente.** Desde 2026 un usuario puede tener nombre de usuario, y en ese caso el aviso de Meta trae un identificador propio (`user_id`) y puede omitir el teléfono ([Meta, business-scoped user IDs](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids)). El CRM debe unir al cliente por teléfono cuando llegue, y si no, por ese identificador.

## Usuarios

- Asesor: atiende en la bandeja las conversaciones de WhatsApp y correo igual que las del chat.
- Administrador: conecta Gmail y WhatsApp, enciende el simulador, crea las plantillas de WhatsApp.
- Lectura: ve, no responde.
- Cliente (o quien hace de cliente en el demo): escribe por WhatsApp, por correo o en el simulador.

## Alcance incluido

### A. Correo con Gmail

1. **Conectar.** En Configuración › Canales, el administrador pulsa **"Conectar Gmail"**, inicia sesión con Google y acepta leer y enviar correos. El CRM muestra la cuenta conectada, desde cuándo y el estado ("Funcionando", "Se perdió la conexión: vuelve a conectar"). Puede desconectarla. Solo una cuenta por agencia.
2. **Qué correos entran.** Solo los que llegan **después de conectar**, que están en la bandeja **Principal** de Gmail (no Promociones, Social, Notificaciones ni Spam) y, si la agencia lo eligió, que tienen la etiqueta **CRM** (decisión 1). Nunca entra un correo enviado por la misma cuenta a sí misma ni los rebotes automáticos.
3. **En la bandeja.** Cada hilo de Gmail es una conversación con canal "Correo" y el asunto como título. Cada correo entra una sola vez (por su identificador de Gmail). Se muestra el texto del correo sin la parte citada de los correos anteriores (con "Ver correo completo" para abrirla). Se une al cliente por el correo del remitente con las reglas de S02, D-14 y SPEC-005: si el nombre del remitente no coincide con el del cliente, aparece "¿Es la misma persona?".
4. **Responder.** El asesor escribe en la misma caja y pulsa **Enviar**. El correo sale **desde la cuenta de Gmail conectada**, en el **mismo hilo** (el cliente lo ve como respuesta normal), con el asunto "Re: …", y queda también en "Enviados" de Gmail. Se pueden usar las respuestas guardadas. En una conversación del formulario o del chat donde el cliente dejó un correo confirmado, el asesor puede escoger **"Responder por correo"** y eso inicia un hilo nuevo.
5. **Respuestas escritas desde Gmail.** Si alguien responde un hilo que ya está en el CRM directamente desde Gmail (por ejemplo, desde el celular), esa respuesta también aparece en la conversación como "Enviado desde Gmail" y la deja pendiente.
6. **Adjuntos.** Los adjuntos que trae el cliente (hasta 10 MB cada uno; PDF, imágenes, Word, Excel) se guardan en un almacenamiento privado de la agencia y aparecen en el mensaje y en la ficha del cliente, en una sección **"Documentos"**, con nombre, fecha y de qué conversación vienen. Uno más grande se lista con "Ábrelo en Gmail". Al responder, el asesor no adjunta archivos en esta etapa.
7. **Cada cuánto llega.** El CRM revisa Gmail cada minuto y también al abrir la bandeja. La meta es que un correo aparezca en menos de 2 minutos.

### B. Simulador de WhatsApp

8. **Encender.** En Configuración › Canales › WhatsApp, el administrador elige el modo: **Simulador** (para demos y pruebas) o **Conectado a Meta** (parte C). El simulador se enciende por agencia.
9. **La pantalla.** `/app/simulador` muestra un celular dibujado con una franja fija **"SIMULADOR · Los mensajes no salen a WhatsApp"**, sin logos ni colores de WhatsApp. Arriba se escoge o se crea un "cliente de prueba" (nombre y teléfono inventados). Se escribe como ese cliente y el mensaje llega a la bandeja como de WhatsApp. Se ve en el celular la respuesta del asesor con su estado: enviado, entregado y leído. Recomendado para el demo: el simulador en una pestaña y la bandeja en otra, o el simulador en el celular de alguien.
10. **Mismo camino que Meta.** El simulador arma cada mensaje con **el mismo formato** que manda Meta en su aviso (webhook) y lo procesa la **misma función** que procesará los avisos reales. Las respuestas del asesor pasan por un "enviador" que en modo simulador las entrega al celular dibujado y en modo Meta las manda a Meta. Así, al conectar el número real solo cambia la fuente; la bandeja no se toca.
11. **Marcado.** Toda conversación y todo cliente creado por el simulador lleva la marca **"Simulado"** en la bandeja y en la ficha, para que nunca se confunda con un cliente real. El administrador puede borrar los datos simulados de su agencia con un botón (pide confirmación).

### Comportamiento de WhatsApp (igual en simulador y en Meta)

12. **Entrada.** Cada mensaje entra una sola vez (por su identificador de WhatsApp). Se une al cliente por teléfono (normalizado con +57 por defecto) o, si Meta no manda teléfono, por el identificador de usuario de WhatsApp; si no existe, se crea con el nombre de su perfil de WhatsApp. Aplica "¿Es la misma persona?" de SPEC-005. Hay **una conversación de WhatsApp por cliente**: si estaba resuelta, se reabre. Va al responsable de la oportunidad abierta del cliente o a "Sin asignar". Cuenta para "Sin responder" igual que el chat.
13. **Tipos de mensaje.** Texto completo. Imagen, documento, nota de voz y video se guardan como adjunto (hasta 10 MB) y se ven o escuchan en la conversación y en "Documentos" de la ficha. Ubicación, contacto compartido y stickers se muestran como una línea ("El cliente compartió una ubicación") con el detalle básico. Reacciones con emoji se muestran sobre el mensaje.
14. **Ventana de 24 horas.** Desde el último mensaje del cliente, el asesor responde libremente durante 24 horas. La conversación muestra **"Puedes responder libremente hasta las 3:40 p. m."** (hora de Colombia). Cuando quedan menos de 2 horas, el aviso se vuelve ámbar.
15. **Fuera de las 24 horas.** La caja de texto se reemplaza por **"Pasaron 24 horas desde el último mensaje del cliente. WhatsApp solo deja enviar una plantilla aprobada"** y un botón **"Elegir plantilla"**. El asesor escoge la plantilla, llena sus campos (por ejemplo el nombre y el destino), ve cómo quedará y envía. Si el cliente responde, la ventana se abre otra vez.
16. **Plantillas.** En Configuración › Plantillas de WhatsApp, el administrador crea plantillas con nombre, tipo (**Servicio** o **Promoción**), idioma español y texto con campos `{{1}}`, `{{2}}`. Cada una muestra su estado: **En revisión**, **Aprobada** o **Rechazada** (con el motivo). En el simulador se aprueban al instante, o el administrador puede marcar "Rechazar" para ensayar ese caso. En modo Meta se envían a Meta para revisión y el estado se actualiza solo. Se precargan 3 de ejemplo: "Tu cotización está lista", "Seguimiento de tu consulta" y "Recordatorio de pago".
17. **Estado del envío.** Cada mensaje enviado muestra enviado, entregado, leído o **"No se entregó"** con el motivo de Meta en lenguaje de la agencia (por ejemplo "El número no tiene WhatsApp" o "Pasaron 24 horas: usa una plantilla") y un botón para reintentar o elegir plantilla.
18. **Costo.** Al enviar una plantilla fuera de las 24 horas, en modo Meta, el botón dice **"Enviar (tiene costo en WhatsApp)"**. En el simulador no hay costo y no se muestra.
19. **El botón de WhatsApp de S02** (abre wa.me en el celular del asesor) se mantiene para agencias sin WhatsApp conectado. Con WhatsApp conectado o simulado, el botón "WhatsApp" de la ficha abre la conversación de la bandeja.

### C. Conexión al número de Meta (número de prueba primero)

20. **Configurar.** Los datos de Meta (identificador del número, identificador de la cuenta de WhatsApp Business, token y clave de la app) se guardan como variables secretas del servidor en Vercel, no en la base ni en el repositorio. En Canales, el administrador ve el número conectado, su nombre visible, el estado de la conexión y un botón **"Enviar mensaje de prueba"**.
21. **Aviso de Meta (webhook).** Una dirección del CRM recibe los avisos de Meta. Solo acepta avisos con la **firma de Meta** válida (`X-Hub-Signature-256` con la clave de la app) y responde la verificación inicial con el token de verificación. Un aviso repetido no duplica nada. Responde rápido a Meta y procesa después, para que Meta no reintente.
22. **Número de prueba.** Con el número de prueba de Meta solo se puede escribir a 5 teléfonos registrados en la app; el CRM lo explica en Canales cuando ese es el número conectado. Los mensajes son de WhatsApp real.
23. **Guía para Felipe.** Una guía corta con capturas para crear la cuenta de Meta Business, la app de desarrollador, registrar los 5 teléfonos de prueba y copiar los datos a Vercel. La parte técnica (webhook, token permanente, plantillas) la hace Claude con su permiso.

## Alcance excluido

- Traer conversaciones o correos anteriores a la conexión.
- Varios números de WhatsApp o varias cuentas de correo por agencia.
- Correo con dominio propio, Outlook u otros proveedores (después del piloto).
- Enviar adjuntos desde el CRM (correo o WhatsApp). El asesor puede enviar el PDF de la cotización por su cuenta como hoy.
- Grupos de WhatsApp, llamadas de WhatsApp, Instagram y Messenger.
- Envíos masivos o campañas con plantillas de promoción.
- Bot o IA que responda.
- Usar el mismo número en la app de WhatsApp Business del celular y en el CRM a la vez ("coexistencia" de Meta).
- Firmas de correo con diseño o imagen (ver decisión 4 para la firma de texto).

## Requisitos funcionales

- RF-700: Un correo o un mensaje de WhatsApp entrante queda una sola vez en la bandeja, vinculado a un cliente y a una conversación, con canal, fecha y remitente.
- RF-701: La agencia de un mensaje entrante sale de la cuenta conectada (la dirección de Gmail o el identificador del número de WhatsApp), nunca de un dato del mensaje.
- RF-702: Solo entra a la bandeja el correo que cumple la regla 2; nada anterior a la conexión.
- RF-703: Una respuesta por correo sale desde la cuenta de Gmail conectada, en el mismo hilo, y queda con su autor, hora y estado.
- RF-704: Una respuesta escrita desde Gmail en un hilo que ya está en el CRM queda como mensaje saliente "Enviado desde Gmail".
- RF-705: Los adjuntos se guardan en un almacenamiento privado por agencia; solo los ve alguien con sesión en esa agencia.
- RF-706: Los mensajes del simulador se procesan con la misma función que los avisos de Meta, con el mismo formato.
- RF-707: El CRM no deja enviar un mensaje libre por WhatsApp cuando pasaron más de 24 horas desde el último mensaje del cliente: lo rechaza en el servidor y ofrece una plantilla aprobada.
- RF-708: Una plantilla solo se puede enviar si está aprobada; sus campos se llenan antes de enviar.
- RF-709: El aviso de Meta solo se acepta con firma válida; sin firma o con firma incorrecta se rechaza y no se guarda nada.
- RF-710: Todo lo creado por el simulador queda marcado como simulado y se puede borrar sin tocar datos reales.
- RF-711: Los secretos (token de Gmail, token de Meta, clave de la app) nunca se muestran en pantalla, no viajan al navegador ni quedan en el repositorio; el token de Gmail se guarda cifrado.
- RF-712: Conectar, desconectar, encender el simulador, crear plantillas y borrar datos simulados lo hace solo el administrador. Lectura no responde por ningún canal. Todo se comprueba en el servidor y con RLS.
- RF-713: Si la conexión con Gmail o con Meta falla, el administrador lo ve en Canales y en Mi día con qué hacer; los mensajes que no se pudieron enviar quedan marcados "No se entregó" y no se pierden.

## Criterios de aceptación

### Correo

- AC-700 (RF-700, RF-702): Dada la agencia A con Gmail conectado hoy a las 9:00, cuando a las 9:30 llega a la bandeja Principal un correo de lucia@ejemplo.com con asunto "Viaje a Cartagena", entonces en menos de 2 minutos aparece en la bandeja una conversación de canal "Correo" con ese asunto, un cliente nuevo con ese correo y el mensaje sin la parte citada.
- AC-701 (RF-702): Dado ese Gmail, cuando llega un correo a Promociones, un correo de ayer o un rebote automático, entonces no entra nada a la bandeja.
- AC-702 (RF-700): Dado el correo de AC-700, cuando el CRM revisa Gmail dos veces, entonces la bandeja muestra un solo mensaje.
- AC-703 (RF-703): Dada esa conversación, cuando Ana escribe "Hola Lucía, con gusto" y pulsa Enviar, entonces Lucía recibe un correo desde la cuenta de Gmail de la agencia con asunto "Re: Viaje a Cartagena" dentro del mismo hilo, y la conversación queda pendiente con "Ana" como autora.
- AC-704 (RF-700): Dado que Lucía responde ese correo, entonces su respuesta entra en la misma conversación, que vuelve a abierta.
- AC-705 (RF-704): Dado que Felipe responde el hilo de Lucía desde la app de Gmail del celular, entonces la conversación muestra esa respuesta con "Enviado desde Gmail" y queda pendiente.
- AC-706 (RF-705): Dado un correo de Lucía con un PDF de 2 MB y una foto de 15 MB, entonces el PDF aparece en el mensaje y en "Documentos" de la ficha de Lucía, y la foto aparece como "Archivo de 15 MB: ábrelo en Gmail"; un asesor de la agencia B no puede abrir el PDF ni con su dirección directa.
- AC-707 (SPEC-005): Dado el cliente Andrés Pérez con andres@ejemplo.com, cuando llega un correo de ese correo firmado como "Laura Gómez", entonces la conversación queda "¿Es la misma persona?".
- AC-708 (RF-713): Dado que el administrador quitó el permiso del CRM desde su cuenta de Google, cuando el CRM intenta revisar Gmail, entonces Canales muestra "Se perdió la conexión con Gmail: vuelve a conectar" y el administrador lo ve en Mi día; un envío pendiente queda "No se entregó" con su texto guardado.
- AC-709 (decisión 1): Dada la opción "Solo correos con la etiqueta CRM", cuando llega un correo sin esa etiqueta, entonces no entra; cuando Felipe le pone la etiqueta en Gmail, entonces entra en la siguiente revisión.

### WhatsApp (simulador y Meta)

- AC-710 (RF-700, RF-706): Dado el simulador encendido en la agencia A, cuando en el simulador "Carlos Ruiz" con el teléfono 300 555 0123 escribe "Hola, precios para San Andrés", entonces en la bandeja de A aparece una conversación de canal "WhatsApp" marcada "Simulado", un cliente nuevo con ese teléfono y la conversación en "Sin asignar".
- AC-711 (RF-706): Dado el mismo mensaje en formato de aviso de Meta, cuando se procesa como aviso real (prueba automática con la firma válida), entonces el resultado en la base es el mismo que en AC-710 salvo la marca "Simulado".
- AC-712 (RF-700): Dado un aviso de Meta repetido con el mismo identificador de mensaje, entonces la conversación muestra un solo mensaje.
- AC-713: Dado un aviso de Meta sin teléfono y con identificador de usuario de WhatsApp, cuando el mismo usuario escribe otra vez, entonces ambos mensajes quedan en el mismo cliente y en la misma conversación.
- AC-714 (RF-707): Dado que Carlos escribió hoy a las 10:00, cuando Ana abre la conversación a las 3:00 p. m., entonces ve "Puedes responder libremente hasta las 10:00 a. m. de mañana" y su respuesta se envía; el celular del simulador la muestra con enviado, entregado y leído.
- AC-715 (RF-707): Dado que el último mensaje de Carlos fue hace 25 horas, cuando Ana abre la conversación, entonces no ve la caja de texto libre sino el aviso de 24 horas y "Elegir plantilla"; si llama directo al servidor con un texto libre, se rechaza con "Pasaron 24 horas desde el último mensaje del cliente. Usa una plantilla aprobada."
- AC-716 (RF-708): Dada la plantilla aprobada "Hola {{1}}, tu cotización para {{2}} está lista", cuando Ana la elige y escribe "Carlos" y "San Andrés", entonces ve la vista previa "Hola Carlos, tu cotización para San Andrés está lista" y al enviar el simulador la muestra; con un campo vacío no se envía y se resalta el campo.
- AC-717 (RF-708): Dada una plantilla "En revisión" o "Rechazada", entonces no aparece para elegir y el servidor rechaza enviarla.
- AC-718 (simulador): Dado el simulador, cuando el administrador pulsa "Simular que pasaron 24 horas" en una conversación simulada, entonces la conversación pasa al estado fuera de 24 horas, para mostrarlo en el demo. Ese botón no existe en conversaciones reales.
- AC-719: Dado que Carlos manda una nota de voz y una foto, entonces en la conversación se pueden escuchar y ver, y ambas aparecen en "Documentos" de su ficha.
- AC-720 (RF-709): Dado un aviso a la dirección de Meta sin firma, con firma de otra clave o con un cuerpo alterado, entonces se responde rechazo y no se crea nada.
- AC-721 (RF-701): Dado un aviso de Meta con un identificador de número que no pertenece a ninguna agencia, entonces se descarta y no se crea nada.
- AC-722 (RF-713): Dado un envío que Meta reporta como no entregado, entonces el mensaje muestra "No se entregó" con el motivo en español y un botón para reintentar o elegir plantilla.
- AC-723 (RF-710): Dados datos simulados y reales en la agencia A, cuando el administrador pulsa "Borrar datos del simulador" y confirma, entonces desaparecen solo los clientes, conversaciones y mensajes marcados "Simulado".
- AC-724: Dado WhatsApp conectado (simulado o Meta), cuando Ana pulsa el botón "WhatsApp" en la ficha de Carlos, entonces abre su conversación en la bandeja; sin WhatsApp conectado sigue abriendo wa.me como en S02.

### Permisos y seguridad

- AC-725 (RF-712): Dado un asesor, cuando intenta conectar Gmail, cambiar el modo de WhatsApp, crear una plantilla o borrar datos simulados (también llamando directo al servidor), entonces se rechaza con "Solo un administrador puede hacerlo". Dado un usuario de Lectura, cuando intenta responder por correo o WhatsApp, entonces se rechaza.
- AC-726 (RF-701, RF-712): Dado un asesor de la agencia B, entonces no ve conversaciones, adjuntos, plantillas ni la cuenta conectada de la agencia A.
- AC-727 (RF-711): Dada la cuenta de Gmail conectada, entonces el token no aparece en ninguna pantalla, respuesta al navegador ni registro, y en la base está cifrado.

### Usabilidad

- AC-728: El simulador, la conversación de WhatsApp con la ventana de 24 horas, el selector de plantillas, la conversación de correo y Canales funcionan a 375 px y con teclado; un envío rechazado conserva el texto escrito; borrar datos simulados y desconectar Gmail piden confirmación.

## Datos (borrador; se detalla en plan.md)

- `inbound_kind` y `message_via` suman `whatsapp`; `conversations` admite canal `whatsapp` y `correo` saliente.
- `messages`: estado del envío (enviado, entregado, leído, no entregado y motivo), si salió desde Gmail o desde el CRM, y si está simulado. `external_id` único por agencia y canal (ya existe para no duplicar).
- `email_accounts` (por agencia): correo conectado, token cifrado, desde cuándo, último punto de lectura de Gmail, estado, opción de etiqueta. Nadie de la app lee el token.
- `whatsapp_accounts` (por agencia): modo (simulador o Meta), identificador del número, nombre visible, estado.
- `whatsapp_templates` (por agencia): nombre, tipo, idioma, texto, campos, estado y motivo.
- `contact_identities` o columnas en el contacto para el identificador de usuario de WhatsApp.
- `attachments` (por agencia): mensaje, cliente, nombre, tipo, tamaño, ruta en el almacenamiento privado de Supabase.
- Marca `simulated` en contactos, conversaciones y mensajes.
- Toda tabla lleva `agency_id` y RLS. La revisión de Gmail cada minuto y el aviso de Meta no tienen sesión de usuario: entran por funciones de la base con permisos acotados, igual que el formulario (ADR 0002), y se documentan en un ADR nuevo. Migración solo aditiva.

## Entrega por partes

Cada parte en su PR, con prueba independiente con otro modelo antes del merge y el tablero actualizado.

1. **Simulador de WhatsApp y WhatsApp en la bandeja** (AC-710 a AC-719, AC-722 a AC-724). No depende de nadie y es lo que más luce en el demo. Incluye plantillas, ventana de 24 horas y adjuntos.
2. **Correo con Gmail** (AC-700 a AC-709). Necesita que Felipe cree la app de Google en modo personal (unos 15 minutos, con guía).
3. **Número de prueba de Meta** (AC-711, AC-712, AC-713, AC-720, AC-721 con el número real) y guía de Meta. Necesita la app de Meta de Felipe.

## Decisiones para Felipe

1. **Qué cuenta de Gmail conectar.** Recomendado: **una cuenta de Gmail nueva solo para el piloto** (por ejemplo una de "Viajes Felipe"), donde entra todo lo de la bandeja Principal. La alternativa es tu Gmail de siempre, pero entonces solo entran los correos que tengan la etiqueta **CRM** (la pones tú o un filtro de Gmail), para que tus correos personales no aparezcan en el CRM. En los dos casos la app de Google se crea en modo personal **con esa misma cuenta**.
2. **Orden.** Recomendado: simulador de WhatsApp primero, después Gmail, después el número de Meta.
3. **Quién usa el simulador.** Recomendado: el administrador lo enciende, y cualquier asesor de esa agencia puede abrirlo (para ensayar y para demos).
4. **Firma del correo.** Recomendado: el CRM agrega al final "<nombre del asesor> · <agencia>" en cada correo, porque Gmail no agrega su firma a los correos enviados por API.

## Decisiones tomadas por defecto (cambiables)

- Una conversación de WhatsApp por cliente; una conversación de correo por hilo de Gmail.
- Gmail se revisa cada minuto y al abrir la bandeja. Si el plan de Vercel no permite tareas cada minuto, se revisa al abrir la bandeja y cada 30 segundos mientras alguien la tenga abierta.
- Los avisos de "sin responder" cuentan igual que en el chat (horario laboral).
- Adjuntos hasta 10 MB; los documentos de identidad que manden clientes reales quedan bloqueados para el piloto real hasta la política de datos (T-039). En el piloto interno solo datos inventados.
- El simulador usa el texto "Simulador", nunca logos ni colores de WhatsApp.
- La conversación de WhatsApp no crea oportunidad; se crea o se vincula con "Qué hacer ahora", igual que el chat.

## Después del piloto (no es parte de esta spec)

- **Correo de varias agencias:** el modo personal de Google sirve para una sola cuenta. Para vender el producto habrá que elegir entre publicar la app de Google con su revisión de seguridad (permisos de Gmail "restringidos", con costo y semanas de trámite) o recibir el correo de cada agencia por reenvío a un servicio de correo entrante (Resend o Postmark) y responder desde su dominio. Se decide antes de la fase B.
- **WhatsApp de cada agencia:** cada agencia conecta su propio número con el registro integrado de Meta (Embedded Signup) y verifica su negocio.

## Trazabilidad

| Requisito | Criterio | Tarea |
| --- | --- | --- |
| RF-700, RF-701, RF-702 | AC-700, AC-701, AC-702, AC-704, AC-709, AC-710, AC-712, AC-713, AC-721 | T-104, T-107 |
| RF-703, RF-704 | AC-703, AC-705 | T-107 |
| RF-705 | AC-706, AC-719 | T-104, T-107 |
| RF-706 | AC-710, AC-711, AC-718 | T-104 |
| RF-707, RF-708 | AC-714, AC-715, AC-716, AC-717 | T-104 |
| RF-709 | AC-720 | T-110 |
| RF-710 | AC-723 | T-104 |
| RF-711, RF-712 | AC-725, AC-726, AC-727 | T-104, T-107, T-110 |
| RF-713 | AC-708, AC-722 | T-104, T-107 |
| Usabilidad | AC-724, AC-728 | T-104, T-107 |
| SPEC-005 | AC-707 | T-107 |
