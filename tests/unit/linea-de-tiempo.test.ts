// SPEC-006 parte C (RF-607): reglas puras de la línea de tiempo.
import { describe, expect, it } from "vitest";
import { TIMELINE_SKIPPED_KINDS, TIMELINE_TAG_LABELS, activityHref, activityTag, mergeTimeline, messagePreview, type TimelineEntry } from "../../src/domain/timeline";

const act = (key: string, at: string): TimelineEntry => ({ source: "actividad", key, at: new Date(at), actorId: null, tag: "cliente", href: null, kind: "contacto.creado", data: {} });

describe("línea de tiempo", () => {
  it("usa las cinco palabras como etiquetas", () => {
    expect(Object.values(TIMELINE_TAG_LABELS)).toEqual(["Cliente", "Viaje", "Mensaje", "Tarea", "Cotización"]);
  });

  it("etiqueta cada actividad por su tipo", () => {
    expect(activityTag("tarea.completada")).toBe("tarea");
    expect(activityTag("seguimiento.creado")).toBe("tarea");
    expect(activityTag("cotizacion.enviada")).toBe("cotizacion");
    expect(activityTag("oportunidad.movida")).toBe("viaje");
    expect(activityTag("bandeja.oportunidad")).toBe("viaje");
    expect(activityTag("bandeja.resuelta")).toBe("mensaje");
    expect(activityTag("contacto.editado")).toBe("cliente");
  });

  it("no repite como actividad lo que ya se ve como mensaje", () => {
    expect(TIMELINE_SKIPPED_KINDS.has("bandeja.recibido")).toBe(true);
    expect(TIMELINE_SKIPPED_KINDS.has("bandeja.respuesta")).toBe(true);
    expect(TIMELINE_SKIPPED_KINDS.has("tarea.completada")).toBe(false);
  });

  it("lleva a la conversación o al viaje", () => {
    expect(activityHref("bandeja.resuelta", { conversacion: "c1" }, "o1")).toBe("/app/bandeja?f=todas&c=c1");
    expect(activityHref("tarea.completada", {}, "o1")).toBe("/app/oportunidades/o1");
    expect(activityHref("contacto.editado", {}, null)).toBeNull();
  });

  it("ordena de lo más reciente a lo más antiguo, estable con la misma hora, y avisa si hay más", () => {
    const r = mergeTimeline([[act("b", "2026-12-01T10:00:00Z"), act("x", "2026-12-03T10:00:00Z")], [act("a", "2026-12-01T10:00:00Z"), act("y", "2026-12-02T10:00:00Z")]], 3);
    expect(r.entries.map((e) => e.key)).toEqual(["x", "y", "a"]);
    expect(r.hasMore).toBe(true);
    expect(mergeTimeline([[act("a", "2026-12-01T10:00:00Z")]], 3)).toEqual({ entries: [act("a", "2026-12-01T10:00:00Z")], hasMore: false });
  });
});

describe("vista previa de un mensaje (SPEC-007)", () => {
  it("un archivo sin texto dice qué se envió; un texto largo se corta", () => {
    expect(messagePreview("audio", "")).toBe("(un audio)");
    expect(messagePreview("imagen", "  ")).toBe("(una foto)");
    expect(messagePreview("texto", "")).toBe("(mensaje sin texto)");
    expect(messagePreview("imagen", "Mira el hotel")).toBe("Mira el hotel");
    expect(messagePreview("texto", "a".repeat(200))).toHaveLength(158);
  });
});
