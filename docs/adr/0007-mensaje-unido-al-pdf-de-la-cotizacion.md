# ADR 0007 · Enviar la cotización: el mensaje queda unido al PDF guardado

- Estado: Aceptado (17 dic 2026, al implementar SPEC-011)

## Contexto

Felipe pidió que la cotización salga desde el CRM por el canal por donde escribió el cliente (WhatsApp o Gmail), con el PDF adjunto, y que quede en la Bandeja. El PDF de cada versión enviada ya se guarda una sola vez y no cambia (`quote_pdfs`, ADR 0004).

## Decisión

1. El mensaje saliente guarda `quote_version_id`; el adjunto es el PDF guardado de esa versión. No se copian los bytes a `message_attachments`.
2. La base solo acepta ese enlace en un mensaje saliente de WhatsApp o correo, de una versión enviada o aceptada que tenga PDF, y del mismo cliente que la conversación (`app.messages_quote_rules`).
3. Congelar y mandar van en la misma transacción. Si el canal falla, la versión queda Enviada y el mensaje queda "No se entregó" con "Reintentar" (decisión 1 de Felipe). Reenviar no crea versión.
4. A un cliente que nunca escribió por correo se le abre una conversación de correo nueva con `app.quote_email_conversation` (solo con su correo verificado).

## Consecuencias

- La conversación muestra la tarjeta de la cotización y su estado de entrega; la cotización sabe por dónde y cuándo salió.
- Meta (parte 3) deberá subir el PDF a su API de medios al enviar; el simulador ya lo recibe como documento.
- Un PDF muy grande para Gmail haría fallar el envío con "No se entregó"; los PDF de cotización son pequeños.
