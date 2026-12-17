# SPEC-008 Viaje: escribir por cualquier canal y ver lo que ha pasado

- Estado: Aprobada por Felipe el 16 dic 2026, 7:44 p. m. (hora de Colombia), tarjeta "Sí, las tres partes" sobre el mockup.
- Propietario: Felipe
- Fase: A MVP piloto (arreglo de claridad antes del piloto).
- Deriva de: SPEC-002b (tareas con canal), SPEC-003 (Bandeja), SPEC-006 (saludo hecho al responder, línea de tiempo del cliente).
- Imágenes de la propuesta: carpeta del proyecto `diseno/propuesta-viaje-canales/` (mockups.html y 2 PNG, datos inventados).

## Problema

En la pantalla de un viaje (Viajes → un viaje), Felipe preguntó:

1. **¿Por qué solo me puedo comunicar con WhatsApp?** Cada tarea tiene un solo tipo (WhatsApp, correo o llamada) y ese tipo decide el único botón. La tarea automática "Saludo de recibido por WhatsApp" se crea siempre como WhatsApp, aunque el cliente haya escrito por el formulario, el chat o el correo. El recuadro de la derecha solo tiene WhatsApp y no lleva a la conversación de la Bandeja.
2. **¿No hay línea de tiempo de lo que se ha hecho en ese viaje?** La línea de tiempo de SPEC-006 quedó solo en la ficha del cliente; el viaje solo dice "El historial completo está en la ficha del cliente".

## Usuarios

- Asesor y administrador: escriben al cliente por el canal que convenga y ven qué ha pasado con el viaje.
- Lectura: ve la línea de tiempo del viaje; no ve botones para escribir.

## Alcance

### ① "Qué hacer ahora": el canal por donde escribió el cliente, y "Otro canal"

1. Cuando la tarea es de escribir (WhatsApp o correo) y el viaje tiene una conversación en la Bandeja, el botón principal es **"Responder en la Bandeja"** y lleva a esa conversación. Debajo dice por dónde escribió el cliente y cuándo ("Laura escribió por el formulario web el 2/12/2026, 4:24 p. m."). Si la tarea se marca hecha sola al responder (SPEC-006 parte A), agrega "Al responder en la Bandeja, esta tarea se marca hecha sola."
2. Si el viaje no tiene conversación, el botón principal sigue siendo el canal de la tarea, como hoy.
3. Junto al botón principal, **"Otro canal"** abre una lista con los demás canales: Bandeja (si hay conversación y no es el principal), WhatsApp, Correo y Llamar. WhatsApp y Correo abren el mensaje sugerido de la tarea en ese canal y quedan en el historial; Llamar abre la llamada al teléfono del cliente. Un canal que no se puede usar sale apagado con el motivo (sin teléfono, sin correo, dato sin verificar o permiso retirado), con las mismas reglas de hoy.
4. Lo mismo aplica a las tareas de "Después" en la pantalla del viaje. En las tareas de llamada, "Otro canal" también está, y el principal sigue siendo llamar.
5. Abrir otro canal no marca la tarea hecha: se sigue marcando con "Marcar hecha", como hoy.

### ② Recuadro "Escribir a <cliente>"

6. El recuadro "WhatsApp" de la columna derecha pasa a llamarse **"Escribir a <nombre>"** y tiene una fila por canal: **Bandeja** (la conversación del viaje: canal, cuántos mensajes y "Abrir"; si no hay, dice que el cliente no ha escrito por la Bandeja sobre este viaje), **WhatsApp** (teléfono y botón; al tocarlo se ve el mensaje editable, como hoy), **Correo** (correo y "Escribir", con mensaje editable) y **Llamar** (teléfono y "Llamar").
7. Cada fila sin dato o sin permiso dice qué falta y dónde arreglarlo (la ficha del cliente).
8. Abrir WhatsApp o el correo desde aquí queda en el historial del cliente y del viaje, como hoy con WhatsApp.

### ③ "Lo que ha pasado en este viaje"

9. Debajo de las cotizaciones y las tareas, la pantalla del viaje muestra **"Lo que ha pasado en este viaje"**: mensajes de las conversaciones del viaje y sus respuestas, tareas creadas, hechas o canceladas, cambios de etapa y datos del viaje, y cotizaciones enviadas, aceptadas o rechazadas. Lo más reciente arriba, cada entrada con su etiqueta de color, la persona y la hora de Colombia, y "Ver" para abrirla completa. Mismas reglas que la línea de tiempo del cliente (SPEC-006 RF-607).
10. Filtros arriba: **Todo · Mensajes · Tareas · Viaje · Cotizaciones**. Se cargan las 50 más recientes del filtro y "Ver más".
11. Solo lo de este viaje. Al final dice que todo lo del cliente (otros viajes y mensajes sin viaje) está en su ficha, con el enlace.
12. Sin nada todavía, explica qué aparecerá ahí.

## Fuera de alcance

- Cambiar las plantillas de tareas automáticas para que el canal del saludo dependa del canal de llegada (se resuelve con el botón principal de ①).
- Enviar WhatsApp o correo desde el CRM sin salir de él (es SPEC-007, PR #13). Cuando SPEC-007 esté en main, la Bandeja ya responde por WhatsApp o Gmail y "Responder en la Bandeja" lo aprovecha sin cambios.
- "Otro canal" en Mi día, Tareas y la ficha del cliente.
- Contar cuántas entradas hay en cada filtro.

## Requisitos

- RF-800 (①): El botón principal de una tarea de WhatsApp o correo en la pantalla del viaje es "Responder en la Bandeja" cuando el viaje tiene conversación; si no, el canal de la tarea.
- RF-801 (①): "Otro canal" abre la tarea en WhatsApp o correo aunque su tipo sea otro; el servidor valida canal, permiso `crm.write`, agencia de la sesión, tarea abierta, dato verificado y permiso del cliente, y registra la apertura.
- RF-802 (②): El recuadro "Escribir a <nombre>" muestra Bandeja, WhatsApp, Correo y Llamar con el dato o el motivo por el que no se puede.
- RF-803 (②): Abrir el correo desde el recuadro valida lo mismo que RF-801 y registra `correo.abierto` con el viaje.
- RF-804 (③): La línea de tiempo del viaje solo muestra datos de ese viaje y de la agencia de la sesión; Lectura no ve coste ni margen; un viaje de otra agencia da "no encontrado".
- RF-805 (③): El filtro se aplica en la consulta, de modo que "Ver más" y el límite de 50 cuentan solo lo filtrado.

## Criterios de aceptación

- AC-800 (RF-800): Dado el viaje de Laura creado por el formulario con el saludo de WhatsApp abierto, cuando Ana abre el viaje, entonces el botón principal es "Responder en la Bandeja" y lleva a esa conversación, y el texto dice que Laura escribió por el formulario web y que la tarea se marca hecha sola al responder.
- AC-801 (RF-800): Dado un viaje creado a mano, sin conversación, con una tarea de WhatsApp, entonces el botón principal es WhatsApp, como hoy.
- AC-802 (RF-801): Dada la tarea de WhatsApp de Laura, que tiene correo verificado, cuando Ana elige "Otro canal → Correo", entonces se abre el correo con el mensaje sugerido y queda `correo.abierto` en el historial del viaje.
- AC-803 (RF-801): Dado que Laura retiró el permiso de correo, cuando Ana pide abrir la tarea por correo, entonces el servidor lo rechaza con el motivo, aunque la pantalla no lo haya apagado.
- AC-804 (RF-801): Dado un usuario de Lectura o de otra agencia, cuando pide abrir la tarea por otro canal, entonces el servidor lo rechaza.
- AC-805 (RF-802): Dada Laura con teléfono verificado y correo sin verificar, entonces el recuadro muestra WhatsApp y Llamar con su teléfono, y en Correo dice que el correo está sin verificar y que se confirma en su ficha.
- AC-806 (RF-803): Dada Laura con correo verificado, cuando Ana escribe desde el recuadro, entonces se abre el correo con el asunto del viaje y queda `correo.abierto` con el viaje.
- AC-807 (RF-804): Dada Laura con dos viajes, cada uno con su mensaje, su tarea hecha, su cambio de etapa y su cotización, entonces la línea de tiempo del primer viaje muestra solo lo del primero, del más reciente al más antiguo.
- AC-808 (RF-804): Dado un usuario de Lectura, entonces la línea de tiempo del viaje muestra el total de venta de la cotización pero no coste ni margen; dado un viaje de otra agencia, da "no encontrado".
- AC-809 (RF-805): Dado un viaje con 60 actividades de tareas y 1 mensaje, cuando se filtra por Mensajes, entonces sale el mensaje y no hay "Ver más".
- AC-810 (usabilidad): La pantalla del viaje funciona a 375 px y con teclado ("Otro canal" se abre y se recorre con teclado), cada lista vacía explica qué hacer y los mensajes de error dicen qué pasó y qué hacer.

## Datos

Sin tablas ni migraciones nuevas. La línea de tiempo lee `activities` (por `opportunity_id`), mensajes de `conversations` del viaje y versiones de cotización del viaje.
