# SPEC-010 Viajes sin responsable a la vista

Estado: aprobada por Felipe el 17 dic 2026 ("Sobre el 2, está bien como dices").

## Problema

El 16 dic 2026 Felipe no encontró un viaje ganado en el tablero de Viajes. El viaje no tenía responsable y el tablero abre con el filtro "Míos", que solo muestra los viajes a nombre de la persona. Un viaje sin responsable no salía en el filtro de nadie: quedaba escondido salvo con "Todos".

## Alcance

1. El filtro por defecto pasa a llamarse "Míos y sin responsable" y muestra los viajes de la persona más los que no tienen responsable.
2. El filtro tiene la opción "Sin responsable", que muestra solo esos.
3. En el tablero y en la lista, un viaje sin responsable dice "Sin responsable" con el botón "Tomarlo", que lo pone a nombre de quien lo pulsa. También en la cabecera de la ficha del viaje.
4. Tomar un viaje deja registro en la línea de tiempo y en la auditoría.

Fuera de alcance: asignar a otra persona (sigue en "Editar datos"), cambiar cómo se crean los viajes sin responsable.

## Requisitos

- RF-1000 `listOpportunities` acepta "míos y sin responsable" y "solo sin responsable".
- RF-1001 `takeOpportunity` pone como responsable a quien lo pide, solo si el viaje no tiene responsable. Necesita `crm.write`. La agencia sale de la sesión.

## Criterios de aceptación

- AC-1000 Dado un viaje sin responsable, cuando un asesor abre Viajes con el filtro por defecto, entonces lo ve junto a los suyos, y no ve los de otro asesor.
- AC-1001 Dado el filtro "Sin responsable", cuando se abre Viajes, entonces solo salen los viajes sin responsable.
- AC-1002 Dado un viaje sin responsable, cuando un asesor pulsa "Tomarlo", entonces queda a su nombre, ve "Ahora eres responsable de este viaje" y queda en la línea de tiempo y la auditoría.
- AC-1003 Dado un viaje que otra persona tomó un momento antes, cuando un asesor pulsa "Tomarlo", entonces no cambia de responsable y ve que otra persona ya lo tomó.
- AC-1004 Dado un usuario de Lectura, cuando intenta tomar un viaje, entonces se rechaza y no ve el botón.
- AC-1005 Dado un viaje de otra agencia, cuando alguien intenta tomarlo, entonces no se encuentra.
