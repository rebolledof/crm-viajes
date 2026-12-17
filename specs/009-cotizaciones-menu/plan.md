# Plan SPEC-009

Sin migración: todo sale de las tablas de SPEC-004.

- Reglas puras en `src/domain/quote-list.ts`: versión principal de cada cotización, pestaña, siguiente paso, lo que falta, cajas y búsqueda sin tildes. Pruebas en `tests/unit/cotizaciones-lista.test.ts`.
- Servidor `listQuotes` en `src/server/quotes.ts`: una consulta de cotizaciones con viaje y cliente (filtro Mías en SQL), sus versiones y, solo si el rol ve costes, los totales y faltantes de los borradores (suma de `quote_items`). Pruebas en `tests/integration/cotizaciones-lista.test.ts` (AC-901 a AC-907, AC-912).
- Pantallas: `src/app/app/cotizaciones/page.tsx` (lista), `nueva/page.tsx` (elegir viaje con `listOpportunities`), menú en `layout.tsx`.
- Cotizador: `src/app/app/cotizaciones/[id]/editor.tsx` reemplaza `items-step.tsx` y el paso 2. Un solo formulario (servicios y condiciones) con `<details>` para filas y condiciones (el navegador las abre con teclado; un campo obligatorio vacío abre su fila). `saveQuoteAction` (botones) y `autosaveQuoteAction` (sin redirigir, devuelve el error con su campo). La vista del cliente es `?vista=cliente`; los enlaces viejos `?paso=3` llevan a ella y `?paso=1|2` al editor.
- `UnsavedGuard` escucha el evento `cotizacion-guardada` para no preguntar después de un guardado automático.

## Prueba independiente (T-123, Sonnet 5.5, 17 dic 2026)

Informe: carpeta del proyecto `pruebas/spec-009/informe.md`. Comandos del probador: lint sin errores, typecheck, 190 unitarias y 274 de integración.

- H-1 (media): el guardado automático avisaba pero no resaltaba el campo. Corregido: el campo que lo impide queda con borde rojo y `aria-invalid`, y se limpia al corregirlo (también con errores del servidor).
- H-2 (media): faltaba la prueba del camino feliz de AC-907 y de Lectura. Agregada en `tests/integration/cotizaciones-lista.test.ts`.
- H-3 (baja): el subtítulo decía "Todas" con el filtro Mías. Ahora depende del filtro.
- H-4 (baja): a 375 px el encabezado se apretaba y los textos de las cajas se cortaban. El botón "Nueva cotización" va debajo a lo ancho en el celular y las cajas parten la línea.
- H-5 (baja): botones de cada servicio de 28 px en el celular. Ahora 44 px. "Quitar" no pregunta (la cotización se guarda sola), pero deja "Deshacer".
- H-6 (baja): dos "Revisar y enviar" en el celular (la clase `hidden` competía con `inline-flex`). Queda solo el de la barra fija.
- H-7 (baja): "Revisar y enviar" sin servicios lleva a la vista del cliente, que dice qué falta y no deja enviar. Se deja así: el resumen ya lo marca en rojo.

## Revisión de Felipe y rediseño de servicios (17 dic 2026)

Felipe vio la vista previa: la sección de servicios "no se ve clara" y el formulario "está feo". Cambios: un solo servicio abierto a la vez (abrir otro, Agregar, Duplicar o un campo inválido cierran los demás; el estado de React se iguala con el atributo `open` de cada `<details>` tras cada cambio); la fila abierta es una tarjeta con número, nombre y total en lugar de repetir la fila; campos de 40 px; coste con la moneda pegada, venta con la moneda dentro; franja con total y utilidad/margen; botón «Listo». Defecto aparte: `Field` usaba un `group` sin nombre y el `<details className="group">` activaba el asterisco en todos sus campos; ahora `group/field` (prueba `tests/unit/campo-obligatorio.test.ts`).

Prueba independiente (Sonnet 5.5, informe `pruebas/spec-009/informe-servicios.md` en los archivos del proyecto):
- S-1 (media): error de lint en la prueba nueva. Corregido.
- S-2 (media): tras «Duplicar» el foco se perdía. Ahora va a la descripción de la copia.
- S-3 (baja): tras «Bajar» en la última posición el foco se perdía. Ahora pasa al botón que sigue activo.
- S-4 (baja): con clics simulados casi simultáneos pueden verse dos filas abiertas un instante; siempre termina en una. Se deja así.

