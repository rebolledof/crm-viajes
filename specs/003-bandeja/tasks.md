# Tareas SPEC-003

- [x] T-068 Propuesta, imágenes y spec; aprobada por Felipe el 2 nov 2026 ("procede")
- [x] T-029 Bandeja con responsable, estados y cola sin asignar (parte 1)
- [x] T-030 Alerta de conversaciones sin responder en horario laboral (parte 1)
- [x] T-031 Respuestas guardadas de la agencia y personales (parte 1)
- [x] T-027a Formulario web público que crea contacto, oportunidad y conversación (parte 1)
- [x] T-069 Prueba independiente de la parte 1 con otro modelo antes del merge (Sonnet, 2 nov 2026: H-1, H-2 parcial, H-4 a H-8 corregidos con prueba o revisión en el navegador; H-2 resto, H-3, H-9 y H-10 anotados en el PR #5)
- [x] T-070 D-14: datos del formulario para un contacto existente quedan "sin verificar" hasta confirmarlos (migración `20261106000000_datos_sin_verificar.sql`, AC-276; aplicada en `crm-viajes-pruebas` el 2 nov 2026)
- [x] T-071 Prueba independiente de T-070 con otro modelo (Sonnet, 2 nov 2026: sin altos; cobertura de tareas y WhatsApp, preferido al guardar la ficha y dos avisos en pantalla corregidos con prueba)
- [x] T-072 Corregir el informe de pruebas del 3 nov 2026: límite de envíos con ventana móvil (AC-274, migración `20261107000000_limite_ventana_movil.sql`), página de formulario no encontrado en español (AC-262), prueba automática del sexto envío y de agency_id en el cuerpo, revisión a 390 px
- [x] T-073 Prueba independiente de T-072 con otro modelo (3 nov 2026): sin hallazgos altos ni medios; la página de formulario no encontrado ahora la pinta el servidor (se veía en blanco sin JavaScript)
- [ ] T-032 Felipe prueba la bandeja con mensajes de prueba en la vista previa (migración aplicada en `crm-viajes-pruebas` el 2 nov 2026 con su permiso)
- [x] T-027b Chat web (parte 2): spec `spec-parte-2-chat.md` (D-16, D-17), migración `20261108000000_chat_web.sql`, ventana `/c/<código>`, burbuja, página de prueba, responder por chat, crear o vincular oportunidad y "¿Era una consulta de viaje?" (AC-272, AC-277 a AC-288)
- [x] T-076 Prueba independiente de la parte 2 con otro modelo antes del merge (3 nov 2026: sin altos; corregidos con prueba la consulta con la burbuja cerrada, el texto perdido al vencer la llave, las pruebas de las acciones del chat y de la página de prueba, el horario de `chat_info`, el campo trampa, la dirección del código escapada, `Vary: Host`, Escape desde la web y Enter al componer; el resto anotado en el PR #6)
- [ ] T-077 Aplicar `20261108000000_chat_web.sql` en `crm-viajes-pruebas` con permiso de Felipe y probar en la vista previa (aplicada por Felipe en el SQL Editor el 3 nov 2026; funciones verificadas iguales a las locales, chat apagado en las 3 agencias; falta la prueba de Felipe en la vista previa)
- [ ] T-028 Correo entrante y respuesta por correo: pasa a SPEC-007 (`specs/007-omnicanal`), con Gmail
