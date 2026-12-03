# SPEC-005 Contactos unidos por teléfono o correo: que se note y se pueda separar

- Estado: Aprobada por Felipe el 3 dic 2026 (tarjeta "Aprobadas, empieza"). El flujo de la propuesta lo aprobó el 3 dic 2026 ("Bien, implementa ambos briefing y con sdd"); las 4 decisiones quedan con la opción recomendada (ver "Decisiones") y Felipe puede cambiarlas.
- Propietario: Felipe
- Sprint: arreglo de claridad de S03 (fase A MVP piloto), antes del piloto (S05).
- Deriva de: SPEC-003 (alcance 5, D-14 y D-16) y la prueba de punta a punta del 3 dic 2026, donde Felipe vio un mensaje de Laura en la bandeja a nombre de otro contacto.
- Imágenes de la propuesta: carpeta del proyecto `diseno/propuesta-contactos/` (briefing.md y 5 PNG, datos inventados).

## Problema

Cuando un formulario o un chat trae un teléfono o un correo que ya tiene un contacto, el CRM lo une a ese contacto para evitar duplicados. Eso está bien, pero no se nota: la bandeja muestra el nombre del contacto viejo, el nombre que escribió la persona no se guarda, los datos nuevos quedan "sin verificar" sin decir de dónde salieron y, si era otra persona, no hay forma de separarla.

## Usuarios

- Asesor: ve el aviso, confirma o separa las conversaciones que atiende.
- Administrador: lo mismo en cualquier conversación de la agencia.
- Lectura: ve el aviso y la ficha, pero no confirma ni separa.

## Alcance incluido

1. **Lo que escribió la persona se guarda.** Cada conversación que entra por formulario o chat guarda el nombre, el teléfono y el correo tal como los escribió la persona, y por cuál dato se unió a un contacto existente (teléfono, correo o ninguno).
2. **Cuándo hay que confirmar.** Si la conversación se unió a un contacto existente y el nombre escrito **no coincide** con el nombre del contacto ni con sus "otros nombres", la conversación queda **"Por confirmar quién escribió"**. Coincide cuando, sin tildes, mayúsculas ni espacios de más, todas las palabras del nombre más corto están en el más largo (por ejemplo "andres" coincide con "Andrés Pérez"; "Laura Gómez" no). Si coincide, todo sigue como hoy, sin preguntas.
3. **Bandeja, lista.** Una conversación por confirmar muestra el nombre que escribió la persona y debajo un aviso ámbar "¿Es <contacto>? Confírmalo".
4. **Bandeja, conversación.** Arriba del hilo, el aviso "¿Es la misma persona?" con la comparación lado a lado: lo que escribió (nombre, teléfono, correo, canal y fecha) y el contacto que ya existe, con el dato que coincidió resaltado. Dos botones:
   - **"Sí, es la misma persona"**: el nombre escrito se guarda en "Otros nombres con que escribió" del contacto, el teléfono y el correo que llegaron en esa conversación quedan verificados y el aviso se quita.
   - **"No, es otra persona: crear su contacto"**: abre el paso de separar (alcance 5).
   En el celular el aviso va arriba con los botones a todo el ancho y la comparación se abre con "Ver la comparación".
5. **Separar en un contacto nuevo.** Una pantalla muestra qué pasará al contacto nuevo, con casillas:
   - marcados y fijos: el nombre escrito y la conversación;
   - marcados: el teléfono y el correo que llegaron en esa conversación y que eran nuevos (estaban "sin verificar"); la oportunidad que creó ese formulario, con sus tareas abiertas;
   - desmarcados: otras conversaciones del mismo contacto que llegaron con el mismo dato y otro nombre, para que el asesor decida.
   Un dato que ya era del contacto antes (verificado) se queda con él; la pantalla lo dice ("El teléfono …9794 ya era de Andrés y se queda con él"). El permiso de privacidad que aceptó la persona en ese mensaje pasa al contacto nuevo. **Nada se borra**: solo cambia de contacto, y en el historial de los dos queda quién lo hizo y qué pasó.
6. **Después de separar.** La persona vuelve a la conversación, que ya está a nombre del contacto nuevo, con un aviso verde que dice qué se creó y a dónde pasó cada cosa, con enlaces a los dos contactos. El paso "Confirma quién escribió" queda hecho.
7. **"Qué hacer ahora" de la bandeja.** En una conversación por confirmar, el paso 1 es **"Confirma quién escribió"**, antes de "Responde". Se puede responder igual (decisión 3); el aviso no se quita hasta que alguien confirme o separe.
8. **Ficha del contacto.**
   - Debajo de cada teléfono o correo "sin verificar": de dónde llegó, cuándo y con qué nombre ("Llegó por el formulario el 3 dic, escrito por Laura Gómez").
   - "Otros nombres con que escribió", con la fecha y el canal de cada uno.
   - En el historial, por qué se unió cada mensaje: "Se unió por el correo laura@…" o "Se unió por el teléfono terminado en 9794".
   - Si el contacto tiene conversaciones por confirmar, un aviso arriba con el enlace para revisarlas.
9. **Chat web** se comporta igual que el formulario (decisión 4).

## Alcance excluido

Unir dos contactos que ya existen (fusionar), deshacer una separación con un botón (se hace a mano moviendo los datos), detectar duplicados por nombre parecido sin teléfono ni correo en común, correo entrante (parte 3 de SPEC-003; cuando llegue usará estas mismas reglas), cambiar cómo se decide la unión (sigue siendo por teléfono o correo, reglas de S02).

## Requisitos funcionales

- RF-500: Toda conversación de formulario o chat guarda el nombre, el teléfono y el correo escritos y el dato por el que se unió. Las conversaciones anteriores a este cambio no tienen esos datos y no muestran aviso.
- RF-501: Una conversación queda por confirmar solo si se unió a un contacto existente y el nombre no coincide según la regla del alcance 2.
- RF-502: Confirmar guarda el nombre escrito como otro nombre del contacto, verifica los datos que llegaron en esa conversación y queda en el historial y la auditoría con actor y fecha.
- RF-503: Separar crea un contacto en la misma agencia y mueve solo lo marcado; no borra mensajes, conversaciones, oportunidades, tareas, consentimientos ni historial. Un dato verificado del contacto original no se mueve. Queda en el historial de los dos contactos y en la auditoría.
- RF-504: Confirmar y separar los puede hacer el responsable de la conversación o un administrador (decisión 2); Lectura no. Una conversación sin responsable la confirma o separa cualquier asesor, y al hacerlo la toma. Todo se comprueba en el servidor y con RLS.
- RF-505: Responder no exige confirmar (decisión 3). El aviso sigue visible hasta confirmar o separar.
- RF-506: La agencia de todo lo que se crea o mueve sale de la sesión; un identificador de otra agencia responde "no encontrado".

## Criterios de aceptación

- AC-500 (RF-500, RF-501): Dado el contacto Andrés Pérez con el correo andres@ejemplo.com, cuando llega un formulario de "Laura Gómez" con ese correo y el teléfono 300 555 0199, entonces la conversación se une a Andrés por el correo, guarda lo que escribió Laura y queda por confirmar; en la lista de la bandeja se lee "Laura Gómez" con el aviso "¿Es Andrés Pérez? Confírmalo".
- AC-501 (RF-501): Dado ese contacto, cuando llega un formulario de "andres perez" o de "Andrés" con el mismo correo, entonces se une sin aviso, como hoy.
- AC-502 (RF-502): Dada la conversación de AC-500, cuando Ana (responsable) pulsa "Sí, es la misma persona", entonces "Laura Gómez" aparece en "Otros nombres con que escribió" de Andrés, el teléfono 300 555 0199 queda verificado, el aviso desaparece y el historial dice "Ana confirmó que Laura Gómez es Andrés Pérez".
- AC-503 (RF-503): Dada la conversación de AC-500 con la oportunidad que creó el formulario y su tarea de llamada abierta, cuando Ana pulsa "No, es otra persona" y guarda sin cambiar las casillas, entonces se crea el contacto Laura Gómez con el teléfono 300 555 0199, la conversación, la oportunidad y su tarea pasan a Laura, el correo andres@ejemplo.com se queda con Andrés (ya era suyo), y Andrés conserva sus otras conversaciones, oportunidades y su historial.
- AC-504 (RF-503): Dado lo de AC-503, entonces el historial de Andrés dice "Ana separó la conversación del formulario del 3 dic en el contacto nuevo Laura Gómez" y el de Laura dice "Creado al separarlo de Andrés Pérez", y no se borró ningún mensaje.
- AC-505 (RF-503): Dado que Laura escribió dos veces con el correo de Andrés, cuando Ana separa la segunda conversación, entonces la primera aparece desmarcada en la lista y solo pasa a Laura si Ana la marca.
- AC-506 (RF-503): Dado que la persona aceptó el aviso de privacidad en el formulario de AC-500, cuando se separa, entonces Laura tiene el permiso de servicio por WhatsApp y teléfono con el origen de ese formulario, y Andrés conserva sus permisos.
- AC-507 (RF-504): Dado un usuario de Lectura, o un asesor que no es responsable de la conversación, cuando intenta confirmar o separar (en pantalla o llamando al servidor), entonces no ve los botones y el servidor responde "Solo quien atiende esta conversación o un administrador puede hacerlo".
- AC-508 (RF-505): Dada una conversación por confirmar, cuando Ana responde por WhatsApp sin confirmar, entonces la respuesta se registra y el aviso sigue arriba.
- AC-509: Dada la ficha de Andrés después de AC-500 (sin confirmar), entonces debajo del teléfono 300 555 0199 se lee "Sin verificar · Llegó por el formulario el 3 dic, escrito por Laura Gómez", el historial dice "Se unió por el correo andres@ejemplo.com" y arriba hay un aviso "Hay 1 mensaje a nombre de otra persona: revísalo".
- AC-510 (RF-500): Dado un chat que empieza "Laura Gómez" con el teléfono de Andrés, entonces se comporta como AC-500 con "Se unió por el teléfono terminado en 0101".
- AC-511 (RF-506): Dado un asesor de la agencia B, cuando llama al servidor para separar o confirmar una conversación de la agencia A, entonces recibe "no encontrado" y nada cambia.
- AC-512 (usabilidad): Las pantallas de aviso y separar funcionan a 375 px y con teclado; al separar, el botón principal dice "Crear contacto y mover lo marcado", pide confirmación porque no se deshace solo, y después se ve qué se creó y dónde quedó.

## Decisiones (tomadas con la recomendación; Felipe puede cambiarlas)

1. Flujo de aviso, separar y ficha: **sí**, como en las imágenes.
2. Quién puede separar: **el asesor responsable de la conversación y el administrador**.
3. Si nadie confirma: **se puede responder igual**; el aviso no se quita hasta confirmar o separar. La respuesta solo va al teléfono o correo con que escribió esa persona, y solo si ya estaba confirmado (D-14); nunca a otro dato del cliente.
4. Chat web: **igual que el formulario**.

## Datos (se detalla en plan.md)

Columnas nuevas en `conversations` para lo escrito y el dato de unión, y el estado de confirmación; tabla `contact_other_names` con `agency_id` y RLS; funciones del formulario y del chat que guardan lo escrito. Migración solo aditiva.
