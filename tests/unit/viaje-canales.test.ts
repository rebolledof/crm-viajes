// SPEC-008: reglas puras del canal principal, "Otro canal" y los filtros de la línea de tiempo del viaje.
import { describe, expect, it } from "vitest";
import { TIMELINE_TAG_KINDS, activityTag, parseTimelineFilter, timelineSources, type TimelineTag } from "../../src/domain/timeline";
import { WROTE_BY, telLink, tripChannelBlock, tripOtherChannels, tripPrimary } from "../../src/domain/trip-channels";

const ok = { phone: true, whatsappAllowed: true, email: true, emailAllowed: true };

describe("Canal principal de una tarea del viaje (RF-800)", () => {
  it("AC-800: una tarea de escribir con conversación se responde en la Bandeja", () => {
    expect(tripPrimary("whatsapp", true)).toBe("bandeja");
    expect(tripPrimary("correo", true)).toBe("bandeja");
  });
  it("AC-801: sin conversación, el canal de la tarea", () => {
    expect(tripPrimary("whatsapp", false)).toBe("whatsapp");
    expect(tripPrimary("correo", false)).toBe("correo");
  });
  it("una llamada sigue siendo llamar; las tareas sin canal no tienen botón", () => {
    expect(tripPrimary("llamada", true)).toBe("llamar");
    for (const k of ["reunion", "recordatorio", "seguimiento", "tarea"]) {
      expect(tripPrimary(k, true)).toBeNull();
      expect(tripOtherChannels(k, true)).toEqual([]);
    }
  });
});

describe("Otro canal (RF-801)", () => {
  it("lista todo menos el principal, en orden fijo", () => {
    expect(tripOtherChannels("whatsapp", true)).toEqual(["whatsapp", "correo", "llamar"]);
    expect(tripOtherChannels("whatsapp", false)).toEqual(["correo", "llamar"]);
    expect(tripOtherChannels("correo", false)).toEqual(["whatsapp", "llamar"]);
    expect(tripOtherChannels("llamada", true)).toEqual(["bandeja", "whatsapp", "correo"]);
    expect(tripOtherChannels("llamada", false)).toEqual(["whatsapp", "correo"]);
  });
  it("AC-805: explica por qué un canal no se puede usar, con las mismas reglas de las tareas", () => {
    expect(tripChannelBlock("whatsapp", ok)).toBeNull();
    expect(tripChannelBlock("bandeja", { ...ok, phone: false })).toBeNull();
    expect(tripChannelBlock("correo", { ...ok, email: false, emailUnverified: true })).toMatch(/sin verificar/);
    expect(tripChannelBlock("correo", { ...ok, emailAllowed: false })).toMatch(/retiró el permiso/);
    expect(tripChannelBlock("whatsapp", { ...ok, whatsappAllowed: false })).toMatch(/retiró el permiso/);
    expect(tripChannelBlock("llamar", { ...ok, phone: false })).toMatch(/no tiene teléfono.*ficha/);
    expect(tripChannelBlock("llamar", { ...ok, phone: false, phoneUnverified: true })).toMatch(/sin verificar.*ficha/);
    // Retirar el permiso de WhatsApp no impide llamar.
    expect(tripChannelBlock("llamar", { ...ok, whatsappAllowed: false })).toBeNull();
    expect(tripChannelBlock("llamar", undefined)).toBeNull();
  });
  it("el enlace de llamada solo lleva dígitos y el +", () => {
    expect(telLink("+57 300 123-4567")).toBe("tel:+573001234567");
    expect(telLink("+573001234567?x=1")).toBe("tel:+5730012345671");
  });
  it("dice por dónde escribió el cliente en palabras de la agencia", () => {
    expect(WROTE_BY.formulario).toBe("el formulario web");
    expect(WROTE_BY.chat).toBe("el chat web");
    expect(WROTE_BY.correo).toBe("correo");
  });
});

describe("Filtros de la línea de tiempo del viaje (RF-805)", () => {
  it("un filtro desconocido vale Todo", () => {
    expect(parseTimelineFilter("mensaje")).toBe("mensaje");
    expect(parseTimelineFilter("cliente")).toBe("todo");
    expect(parseTimelineFilter(undefined)).toBe("todo");
    expect(parseTimelineFilter("<script>")).toBe("todo");
  });
  it("mensajes y cotizaciones solo entran con su filtro o con Todo", () => {
    expect(timelineSources("todo")).toEqual({ messages: true, quotes: true });
    expect(timelineSources("mensaje")).toEqual({ messages: true, quotes: false });
    expect(timelineSources("cotizacion")).toEqual({ messages: false, quotes: true });
    expect(timelineSources("tarea")).toEqual({ messages: false, quotes: false });
    expect(timelineSources("viaje")).toEqual({ messages: false, quotes: false });
  });
  it("los prefijos del filtro dan la misma etiqueta que activityTag", () => {
    const matches = (kind: string, tag: keyof typeof TIMELINE_TAG_KINDS) => {
      const k = TIMELINE_TAG_KINDS[tag];
      return (k.prefix.some((p) => kind.startsWith(p)) || k.exact.includes(kind)) && !k.not.includes(kind);
    };
    const kinds = ["tarea.creada", "tarea.completada", "seguimiento.creado", "seguimiento.cancelado", "cotizacion.creada", "cotizacion.enviada", "oportunidad.creada", "oportunidad.etapa", "bandeja.oportunidad", "bandeja.tomada", "bandeja.asignada", "whatsapp.abierto", "correo.abierto", "contacto.nota", "consentimiento.cambiado"];
    for (const kind of kinds) {
      for (const tag of Object.keys(TIMELINE_TAG_KINDS) as (keyof typeof TIMELINE_TAG_KINDS)[]) {
        expect(matches(kind, tag), `${kind} con ${tag}`).toBe(activityTag(kind) === (tag as TimelineTag));
      }
    }
  });
});

describe("Mensajes de error del correo (prueba independiente H-2 y H-3)", async () => {
  const { errorMessage } = await import("../../src/server/errors");
  it("el mensaje vacío dice qué escribir y el permiso retirado dice qué hacer", () => {
    expect(errorMessage("invalid_input", "emailMessage")).toMatch(/Escribe el mensaje del correo/);
    expect(errorMessage("email_blocked")).toMatch(/Usa otro canal/);
    expect(errorMessage("whatsapp_blocked")).toMatch(/Usa otro canal/);
  });
});
