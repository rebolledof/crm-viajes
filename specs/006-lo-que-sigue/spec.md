# SPEC-006 Lo que sigue: que el asesor sepa por dónde empezar

- Estado: Aprobada por Felipe el 3 dic 2026 (tarjeta "Aprobadas, empieza"). La propuesta la aprobó el 3 dic 2026 ("Bien, implementa ambos briefing y con sdd"); las 4 decisiones quedan con la opción recomendada (ver "Decisiones") y Felipe puede cambiarlas.
- Propietario: Felipe
- Sprint: arreglo de claridad antes del piloto (fase A MVP piloto, S05). Se entrega en 3 partes, cada una con su PR y su prueba independiente: A (saludo automático), B (Mi día y las cinco palabras), C (ficha del cliente).
- Deriva de: SPEC-002 (Mi día, RF-210), SPEC-002b (tareas automáticas), SPEC-002c (guía paso a paso), SPEC-003 (alcance 12) y la prueba de punta a punta del 3 dic 2026.
- Imágenes de la propuesta: carpeta del proyecto `diseno/propuesta-por-donde-empezar/` (briefing.md y 4 PNG, datos inventados).

## Problema

Un formulario crea en un segundo una conversación, una oportunidad, 4 tareas automáticas y entradas en el plan de Mi día, cada una en una pantalla distinta y con otro nombre. La bandeja dice "Responde" y la tarea dice "Saludo de recibido por WhatsApp": si el asesor responde en la bandeja, la tarea sigue abierta y luego sale vencida. Hay demasiadas palabras (conversación, mensaje, oportunidad, lead, tarea, seguimiento, plantilla, siguiente paso, plan) y ninguna pantalla manda.

## Usuarios

- Asesor: abre Mi día y sabe qué hacer primero con cada cliente.
- Administrador: lo mismo, y configura qué tarea automática se cierra sola.
- Lectura: ve Mi día y la ficha, sin botones de acción.

## Parte A · No pedir dos veces lo mismo

1. Cada paso de una plantilla de seguimiento tiene la opción **"Se marca hecha sola cuando alguien responde el mensaje en la Bandeja"**. En las plantillas precargadas, y en las que ya existen en cada agencia, viene encendida solo en "Saludo de recibido por WhatsApp" de "Oportunidad nueva: contacto rápido". Quien puede editar la plantilla puede encenderla o apagarla en otros pasos.
2. Cuando alguien responde en la Bandeja una conversación vinculada a una oportunidad, las tareas abiertas de esa oportunidad que salieron de un paso con esa opción se marcan **hechas**, con el resultado "Hecha sola: <persona> respondió el mensaje en la Bandeja por <canal>" y la hora. Queda en el historial del cliente y en la auditoría como hecha por quien respondió.
3. La tarjeta de la tarea hecha lo muestra igual que cualquier tarea hecha, con ese resultado. Debajo de la respuesta, la Bandeja avisa "La tarea «…» se marcó hecha sola"; si era la última tarea abierta del viaje, el aviso agrega el enlace para programar el siguiente paso. El cierre automático no mira el nivel de edición de la tarea: lo decide quien configuró la plantilla.

## Parte B · Mi día es una sola lista: "Lo que sigue"

4. **Una fila por cliente, con una sola acción.** Mi día reemplaza el plan de 5 pasos y sus tarjetas por la lista "Lo que sigue". Cada fila muestra el cliente, una etiqueta de color de dónde viene (**Mensaje**, **Tarea** o **Cotización**; "Viaje" cuando es un viaje sin tarea), el viaje y su etapa, cuándo vence y un botón con la acción: **Responder**, **Llamar**, **Escribir por WhatsApp**, **Escribir correo**, **Hacer**, **Revisar cotización** o **Decidir qué sigue**.
5. **Orden por urgencia, en tres grupos.**
   - **Ahora:** mensajes de clientes esperando respuesta (conversaciones abiertas mías o sin asignar); primero los sin responder.
   - **Hoy:** mis tareas vencidas o de hoy, cotizaciones enviadas que vencen en los próximos 2 días sin respuesta y mis viajes abiertos sin tarea.
   - **Más adelante:** mis tareas de los próximos días.
   Dentro de cada grupo, lo que vence antes va primero.
6. **Un cliente sale una sola vez**, en el grupo y con la acción más urgente. Si tiene más cosas, la fila dice "y 2 cosas más" y al abrirla se ven.
7. **Lista vacía:** "No tienes nada pendiente. Cuando llegue un mensaje o venza una tarea, aparecerá aquí."
8. **Celular:** la misma lista; la primera fila trae su botón y las demás se abren al tocarlas.
9. **Cinco palabras, siempre las mismas** en menú, títulos, botones y avisos (las direcciones web no cambian):

   | Hoy dice | Pasa a | Qué es |
   |---|---|---|
   | Contacto | **Cliente** | La persona |
   | Oportunidad, lead | **Viaje** | Lo que quiere comprar; avanza por etapas |
   | Conversación | **Mensaje** | Lo que escribió; se responde en la Bandeja |
   | Tarea, seguimiento, siguiente paso, próxima acción | **Tarea** | Algo que tú haces en una fecha |
   | Cotización | **Cotización** | El precio en PDF |

   "Seguimientos" se llama **"Tareas automáticas"** y pasa al menú de administración, porque es configuración.
10. **Menú:** Mi día · Bandeja · Clientes · Viajes · Tareas, y en el menú de cuenta y configuración lo demás (Tareas automáticas, Etapas, Equipo, Canales, Marca, Cotizaciones, Catálogo, Auditoría).
11. **"¿Qué es cada cosa?"** Un recuadro en Mi día explica las cinco palabras en una línea cada una. Se oculta con "Entendido" y se vuelve a abrir con el enlace "¿Qué es cada cosa?"; lo oculto se recuerda por persona.

## Parte C · La ficha del cliente dice una sola cosa que sigue

12. Arriba de la ficha, una franja **"Lo que sigue con <nombre>"** con la acción más urgente del cliente (misma regla de Mi día) y los botones **Hecho** (completa la tarea pidiendo el resultado, o lleva a responder si es un mensaje) y **Cambiar** (cambia fecha o programa otra tarea). Si no hay nada pendiente: "Nada pendiente con <nombre>" y el botón "Programar una tarea".
13. Debajo, **una línea de tiempo** con todo lo del cliente, lo más reciente arriba: mensajes que escribió y respuestas, tareas creadas y hechas, cambios de etapa de sus viajes y cotizaciones enviadas, aceptadas o rechazadas. Cada entrada con su etiqueta de color, la persona y la hora de Colombia, y el enlace a donde se ve completa. Se cargan las 50 más recientes y "Ver más".
14. A la derecha (debajo en el celular), **sus viajes** con la etapa y el botón **"Nueva cotización"**, y sus datos de contacto.

## Alcance excluido

Cambiar las direcciones web, cambiar las etapas del embudo, dejar de crear la tarea de saludo para formulario y chat (decisión 3: se puede sumar más adelante), notificaciones al celular, reparto automático, Mi día para el administrador con lo de todo el equipo (sigue la alerta de sin responder de SPEC-003).

## Requisitos funcionales

- RF-600 (A): Responder en la Bandeja completa solo las tareas abiertas de la oportunidad de esa conversación que salieron de un paso con "se marca hecha sola". No toca tareas manuales, de otros pasos ni de otras oportunidades.
- RF-601 (A): La tarea completada sola registra resultado, hora, quién respondió, historial y auditoría.
- RF-602 (A): La opción se cambia con los mismos permisos que el resto del paso (SPEC-002b) y se comprueba en el servidor y con RLS.
- RF-603 (B): Mi día muestra una fila por cliente con la acción más urgente según el orden del alcance 5; solo lo que le toca a la persona (sus tareas, sus viajes, sus mensajes o sin asignar) y siempre de su agencia.
- RF-604 (B): Las cinco palabras se usan igual en todas las pantallas; "oportunidad", "contacto", "conversación", "lead" y "seguimiento" no aparecen en textos de la interfaz (sí pueden seguir en el código y en las direcciones).
- RF-605 (B): Ocultar "¿Qué es cada cosa?" se guarda por persona y no afecta a nadie más.
- RF-606 (C): La franja de la ficha usa la misma regla de urgencia de Mi día, pero con todo lo pendiente del cliente, sea de quien sea (dice de quién es si no es tuyo).
- RF-607 (C): La línea de tiempo solo muestra datos del cliente y de su agencia; Lectura no ve costes ni márgenes de cotizaciones.

## Criterios de aceptación

### Parte A
- AC-600 (RF-600): Dado un formulario que creó el viaje de Laura con la tarea "Saludo de recibido por WhatsApp" abierta, cuando Ana responde el mensaje en la Bandeja por WhatsApp, entonces esa tarea queda hecha con el resultado "Hecha sola: Ana respondió el mensaje en la Bandeja por WhatsApp", y la llamada de calificación sigue abierta.
- AC-601 (RF-600): Dado que Laura tiene una tarea manual "Llamar a Laura" y otro viaje con su propio saludo abierto, cuando Ana responde la conversación del primer viaje, entonces la tarea manual y el saludo del otro viaje siguen abiertos.
- AC-602 (RF-601): Dado AC-600, entonces el historial del cliente muestra, con Ana como autora, "Tarea completada al responder en la Bandeja: «Saludo de recibido por WhatsApp»" y la auditoría tiene la tarea completada con actor Ana.
- AC-603 (RF-600): Dada una conversación de chat sin viaje, cuando Ana responde, entonces no se completa ninguna tarea; cuando después crea el viaje desde la conversación y vuelve a responder, entonces se completa el saludo de ese viaje.
- AC-604 (RF-602): Dado un administrador, cuando apaga "Se marca hecha sola…" en el saludo y llega otro formulario, entonces al responder el saludo sigue abierto. Un asesor sin permiso sobre la plantilla no puede cambiar la opción, ni en pantalla ni llamando al servidor.
- AC-605: Dada una agencia que ya existía, después de la migración su paso "Saludo de recibido por WhatsApp" de la plantilla "Oportunidad nueva: contacto rápido" tiene la opción encendida y ningún otro paso la tiene.

### Parte B
- AC-610 (RF-603): Dada Ana con un mensaje sin responder de Laura, una tarea de hoy "Llamar a Laura" y una tarea de hoy "Enviar cotización a Pedro", cuando abre Mi día, entonces ve en "Ahora" a Laura con "Responder" y "y 1 cosa más", y en "Hoy" a Pedro con su tarea; Laura no sale dos veces.
- AC-611 (RF-603): Dada una cotización enviada de Marta que vence mañana sin respuesta, entonces Marta sale en "Hoy" con la etiqueta Cotización y "Revisar cotización".
- AC-612 (RF-603): Dado un viaje abierto de Pedro sin tareas, entonces Pedro sale en "Hoy" con "Decidir qué sigue", que lleva a programar una tarea.
- AC-613 (RF-603): Dado un asesor de la agencia B, cuando abre Mi día, entonces no ve nada de la agencia A; dado Luis (asesor), no ve las tareas de Ana.
- AC-614 (RF-604): Dadas todas las pantallas de la aplicación, entonces el menú dice Mi día · Bandeja · Clientes · Viajes · Tareas y ningún texto visible dice "Oportunidad", "Contacto", "Conversación", "Lead" ni "Seguimientos" (prueba automática sobre los textos de la interfaz).
- AC-615 (RF-605): Dado que Ana pulsa "Entendido" en "¿Qué es cada cosa?", cuando vuelve a Mi día, entonces el recuadro no aparece y está el enlace para abrirlo; Luis lo sigue viendo.
- AC-616 (usabilidad): Mi día sin pendientes muestra el texto de lista vacía; a 375 px la primera fila trae su botón y las demás se abren al tocarlas; todo se usa con teclado.

### Parte C
- AC-620 (RF-606): Dada Laura con un mensaje sin responder y una llamada mañana, cuando Ana abre su ficha, entonces la franja dice "Lo que sigue con Laura: Responder su mensaje" y "Hecho" lleva a la conversación.
- AC-621 (RF-606): Dada Laura con solo la llamada de mañana asignada a Luis, entonces la franja dice "Llamar · mañana · de Luis"; "Hecho" pide el resultado y completa la tarea.
- AC-622 (RF-607): Dada Laura con un mensaje, una respuesta, una tarea hecha, un cambio de etapa y una cotización enviada, entonces la línea de tiempo los muestra en orden, del más reciente al más antiguo, con su etiqueta, persona y hora de Colombia.
- AC-623 (RF-607): Dado un usuario de Lectura, entonces la línea de tiempo muestra el total de venta de la cotización pero no coste ni margen.
- AC-624 (usabilidad): Sin nada pendiente, la franja dice "Nada pendiente con Laura" con "Programar una tarea"; la ficha funciona a 375 px y con teclado.

## Decisiones (tomadas con la recomendación; Felipe puede cambiarlas)

1. "Lo que sigue" es la pantalla de inicio y **reemplaza el plan de 5 pasos**.
2. **Se cambian los nombres**: Oportunidad pasa a Viaje y Contacto a Cliente, entre otros (tabla del alcance 9).
3. Saludo automático: **se marca hecho al responder**. Se sigue creando para formulario y chat.
4. Orden: **parte A primero** (pequeña y quita la confusión más fuerte), luego **B** y al final **C**.

## Datos (se detalla en plan.md)

Parte A: columna `done_on_reply` en `followup_steps` (encendida en el saludo de las plantillas existentes y precargadas). Parte B: preferencia por persona para ocultar el recuadro. Parte C: sin tablas nuevas; la línea de tiempo lee el historial existente (`activities`, mensajes, tareas y cotizaciones).
