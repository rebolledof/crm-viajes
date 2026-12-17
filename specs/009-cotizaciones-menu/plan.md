# Plan SPEC-009

Sin migración: todo sale de las tablas de SPEC-004.

- Reglas puras en `src/domain/quote-list.ts`: versión principal de cada cotización, pestaña, siguiente paso, lo que falta, cajas y búsqueda sin tildes. Pruebas en `tests/unit/cotizaciones-lista.test.ts`.
- Servidor `listQuotes` en `src/server/quotes.ts`: una consulta de cotizaciones con viaje y cliente (filtro Mías en SQL), sus versiones y, solo si el rol ve costes, los totales y faltantes de los borradores (suma de `quote_items`). Pruebas en `tests/integration/cotizaciones-lista.test.ts` (AC-901 a AC-907, AC-912).
- Pantallas: `src/app/app/cotizaciones/page.tsx` (lista), `nueva/page.tsx` (elegir viaje con `listOpportunities`), menú en `layout.tsx`.
- Cotizador: `src/app/app/cotizaciones/[id]/editor.tsx` reemplaza `items-step.tsx` y el paso 2. Un solo formulario (servicios y condiciones) con `<details>` para filas y condiciones (el navegador las abre con teclado; un campo obligatorio vacío abre su fila). `saveQuoteAction` (botones) y `autosaveQuoteAction` (sin redirigir, devuelve el error con su campo). La vista del cliente es `?vista=cliente`; los enlaces viejos `?paso=3` llevan a ella y `?paso=1|2` al editor.
- `UnsavedGuard` escucha el evento `cotizacion-guardada` para no preguntar después de un guardado automático.
