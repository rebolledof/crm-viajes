# SPEC-009 Menú Cotizaciones y cotizador en una sola pantalla

- Estado: Aprobada por Felipe el 16 dic 2026, 8:28 p. m. (hora de Colombia), con las imágenes de `diseno/propuesta-cotizaciones-menu/` ("Aprobados, procede").
- Propietario: Felipe
- Deriva de: SPEC-004 (cotizador). Cambia los alcances 8 (guía en 3 pasos) y 9 (vista previa); lo demás de SPEC-004 sigue igual (versiones, PDF, permisos, cálculo, envío).
- Pedido de Felipe (16 dic 2026): "El módulo de la cotización no es muy bonito e intuitivo, además ¿no debería tener una opción en el menú de cotización?".

## Problema

Solo se llega a una cotización desde la ficha del viaje: no hay un lugar para ver todas, saber cuáles faltan por enviar o cuáles esperan respuesta. Armarla toma 3 pasos con botones repetidos; cada servicio ocupa un bloque de 6 campos y una línea de cálculo, así que con 4 servicios hay que desplazarse mucho; la moneda del coste se ve cortada ("USL"); y las condiciones, que casi siempre son los textos de la agencia, ocupan un paso entero.

## Alcance incluido

1. **Menú.** "Cotizaciones" en el menú principal, entre Viajes y Tareas, para todos los roles.
2. **Lista de cotizaciones** (`/app/cotizaciones`), una fila por cotización (no por versión):
   - Cuatro cajas arriba: **Por terminar** (cotizaciones con un borrador abierto), **Esperando al cliente** (vigente enviada sin respuesta y no vencida, con la suma de sus totales por moneda), **Vencen en 2 días o menos** (las mismas reglas de Mi día) y **Aceptadas este mes** (mes de Colombia, con la suma por moneda). Cada caja lleva a su pestaña.
   - Pestañas: Todas, Por terminar, Esperando al cliente, Aceptadas, Rechazadas o vencidas, con su número.
   - Búsqueda por cliente, destino o número; filtro **Mías** (viajes de los que soy responsable o cotizaciones que creé) o **De todos**. Por defecto Mías.
   - Cada fila: número, cliente y viaje (destino, fechas, viajeros), total, estado con versión y cuándo, asesor responsable del viaje y **siguiente paso**: "Terminar y enviar" (con lo que falta: servicios, vigencia, tipo de cambio, o "Lista para enviar"), "Agregar servicios", "Registrar respuesta" (con cuántos días faltan para que venza), "Ver el viaje" en aceptadas y "Ver" en rechazadas o vencidas.
   - Lista vacía con qué hacer para llenarla. Lectura ve la lista sin costes y sin botones de cambiar.
3. **Nueva cotización desde el menú** (`/app/cotizaciones/nueva`): busca y elige un viaje abierto (cliente y destino) y crea la cotización en él. Dice si el viaje ya tiene cotizaciones. Si es un cliente nuevo, enlaza a Clientes para crear primero el viaje. Toda cotización sigue unida a un viaje (RF-400).
4. **Cotizador en una sola pantalla** (borrador):
   - Camino de la cotización arriba: **1 Armar → 2 Enviar → 3 Respuesta del cliente**, con el paso actual resaltado.
   - Botones **Editar** y **Así la verá el cliente**; el segundo guarda y muestra la vista del cliente con el envío (lo que antes era el paso 3).
   - **Servicios en filas cortas**: servicio y proveedor, cantidad, coste por unidad (con candado), venta por unidad, total y margen (con candado). Al tocar una fila se abre para cambiarla; una fila nueva se abre sola. Cada fila tiene subir, bajar, duplicar y quitar. Catálogo igual que hoy.
   - **Condiciones resumidas**: válida hasta, incluye, no incluye, forma de pago, cancelación, cliente y viaje, y qué ve el cliente; cada una muestra lo que dice y se abre con "Cambiar".
   - **Resumen fijo** a la derecha (abajo en el celular): total para el cliente, coste y utilidad con candado, aviso de margen bajo, "Antes de enviar" con lo que falta y el botón **Revisar y enviar**; "Ver el PDF de prueba".
   - **Guardado automático**: lo escrito se guarda solo unos segundos después de dejar de escribir, y la pantalla dice "Guardado a las…". Si algo impide guardarlo, dice qué y en qué campo, y no borra lo escrito. El botón Guardar sigue estando.
5. En el celular (375 px) los servicios se ven como tarjetas y el total con "Revisar y enviar" queda fijo abajo.

## Alcance excluido

Cambios en el PDF, en los cálculos, en los permisos o en las versiones; enviar por WhatsApp o correo desde el CRM; editar varias cotizaciones a la vez; exportar la lista; filtros por fechas.

## Requisitos funcionales

- RF-900: La lista y sus cajas solo muestran cotizaciones de la agencia de la sesión; los totales de borradores solo se calculan para quien puede ver costes (admin y asesor); Lectura ve el total de las enviadas.
- RF-901: El estado de una fila sale de su versión principal: el borrador abierto si lo hay; si no, la última versión no borrador.
- RF-902: "Por terminar" = tiene borrador. "Esperando al cliente" = sin borrador y la última no borrador está enviada y no vencida. "Aceptadas" = la última no borrador está aceptada. "Rechazadas o vencidas" = sin borrador y la última está rechazada o vencida.
- RF-903: "Vencen en 2 días o menos" cuenta las cotizaciones cuya última enviada vence hoy o en los próximos 2 días (hora de Colombia), tengan o no un borrador.
- RF-904: Crear desde el menú usa la misma regla y permiso que desde el viaje (quotes.write); un viaje de otra agencia da "no encontrado".
- RF-905: El guardado automático y el botón Guardar validan igual en el servidor; un guardado automático nunca cambia una versión enviada.
- RF-906: Mientras haya cambios sin guardar, salir de la página pregunta antes.

## Criterios de aceptación

- AC-900 (alcance 1): Dado cualquier rol con agencia activa, cuando abre la aplicación, entonces ve "Cotizaciones" en el menú entre Viajes y Tareas y lleva a la lista.
- AC-901 (RF-901, RF-902): Dada una cotización con la versión 1 enviada y la 2 en borrador, entonces sale una sola fila en "Por terminar" con "Borrador · v2" y el aviso "la v1 sigue enviada", y no sale en "Esperando al cliente".
- AC-902 (RF-902): Dadas una enviada sin respuesta que vence en 5 días, una aceptada este mes, una rechazada y una enviada vencida, entonces cada una sale en su pestaña y las cajas cuentan 1 esperando y 1 aceptada.
- AC-903 (RF-903): Dada una enviada que vence mañana, entonces la caja "Vencen en 2 días o menos" la cuenta y su fila dice "vence mañana" con "Registrar respuesta".
- AC-904 (RF-900): Dado un asesor de la agencia B, entonces nunca ve cotizaciones de la agencia A en la lista ni en las cajas. Dado un usuario de Lectura, entonces ve la lista sin el total de los borradores ni el botón "Nueva cotización".
- AC-905 (alcance 2): Dada la búsqueda "carta", entonces solo salen cotizaciones cuyo cliente o destino contiene "carta" (sin importar tildes ni mayúsculas); con "14", la N.º 0014. Con "Mías", solo las de viajes donde soy responsable o que creé.
- AC-906 (alcance 2): Dado un borrador sin servicios, entonces su siguiente paso es "Agregar servicios"; con servicios y sin vigencia, "Terminar y enviar" con "Falta: vigencia"; con todo, "Lista para enviar".
- AC-907 (alcance 3, RF-904): Dado un asesor, cuando elige un viaje en "Nueva cotización", entonces se crea la cotización con los datos del viaje y se abre el cotizador; dado un viaje de otra agencia por URL, entonces "no encontrado".
- AC-908 (alcance 4): Dado un borrador, entonces servicios, condiciones y resumen están en la misma pantalla sin pasos; el resumen muestra total, coste, utilidad y lo que falta antes de enviar, y "Revisar y enviar" guarda y lleva a la vista del cliente con el envío.
- AC-909 (alcance 4, RF-905): Dado un borrador, cuando el asesor cambia la venta de un servicio y deja de escribir, entonces se guarda sin pulsar nada y la pantalla dice "Guardado"; si deja un servicio sin descripción, no se guarda, dice qué falta y conserva lo escrito.
- AC-910 (alcance 4): Dada una condición (por ejemplo "Incluye"), entonces se ve resumida con "Cambiar"; al abrirla y cambiarla, el resumen muestra el texto nuevo.
- AC-911 (usabilidad, alcance 5): Las pantallas nuevas funcionan a 375 px sin desplazamiento lateral y con teclado (las filas y condiciones se abren con Enter o espacio); el total y "Revisar y enviar" quedan fijos abajo en el celular.
- AC-912 (RF-905): Dada una versión enviada, cuando se llama al guardado automático, entonces se rechaza y la versión no cambia.
