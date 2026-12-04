# ADR 0005 · WhatsApp: un solo camino de entrada (simulador y Meta) y archivos en la base

- Estado: Aceptado (4 dic 2026, al implementar SPEC-007 parte 1)

## Contexto

Felipe quiere mostrar WhatsApp en el demo del piloto sin esperar la aprobación de Meta, y después conectar el número de prueba de Meta sin rehacer nada. Los avisos de Meta llegan sin sesión (como el formulario y el chat, ADR 0002), pueden repetirse, llegar tarde o en desorden, y a veces sin el teléfono del cliente (solo su identificador de usuario de WhatsApp).

## Decisión

1. Todo mensaje de WhatsApp entra por `app.whatsapp_ingest`, con el mismo formato JSON de la Cloud API de Meta. El simulador arma ese JSON en el servidor (`app.whatsapp_simulate`, para usuarios con sesión) y el aviso real llega por `/api/whatsapp/webhook` (`app.whatsapp_webhook`, rol `anon`, tras validar la firma `X-Hub-Signature-256`). Así lo probado con el simulador es lo mismo que usará Meta.
2. La agencia sale del identificador del número que trae el aviso (`phone_number_id`): el del simulador es aleatorio por agencia y solo vale con el modo "simulador"; el de Meta solo con el modo "meta".
3. Lo simulado queda marcado (`simulated`) en clientes, conversaciones y archivos, nunca se mezcla con lo real (un teléfono real no se puede usar en el simulador) y se borra con "Borrar datos del simulador", salvo clientes con cotización, que no se borran.
4. La regla de las 24 horas y las plantillas aprobadas se cumplen en la base (trigger de `messages`), no solo en la pantalla. Los estados de entrega solo avanzan.
5. Los archivos se guardan en `message_attachments` (bytea, máx. 10 MB, como el logo y los PDF) y se sirven por `/app/adjuntos/<id>` con sesión y RLS. En el simulador el máximo es 2,5 MB por el límite de 3 MB de las acciones del servidor.

## Consecuencias

- La parte 3 (Meta) solo agrega la configuración del número, la descarga de archivos de Meta y el envío por la API; el procesamiento ya está probado.
- Guardar archivos en la base es simple y seguro para el piloto; si crecen, se pasan a Supabase Storage con la misma tabla de metadatos.
- `anon` puede ejecutar una función más (`app.whatsapp_webhook`); probado en `tests/integration/chat.test.ts` y `whatsapp.test.ts`.
