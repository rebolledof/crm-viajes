// Defecto E-01 de la prueba de punta a punta (2 dic 2026), visto otra vez por Felipe el 17 dic 2026:
// en "Qué hacer ahora" del viaje, en Mi día, en Tareas y en la ficha, el mensaje sugerido de la
// tarea automática salía con las llaves sin reemplazar: "Hola {nombre}, … viaje a {destino}. Te
// escribo de {agencia}…". Debe verse con los datos del cliente, del viaje y de la agencia, y si falta
// un dato, con un texto natural.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { fillMessage } from "@/domain/followups";

vi.mock("server-only", () => ({}));
vi.mock("@/app/app/crm-actions", () => ({ cancelTaskAction: vi.fn(), completeTaskAction: vi.fn(), createTaskAction: vi.fn() }));
vi.mock("@/app/app/followup-actions", () => ({ updateTaskAction: vi.fn() }));
vi.mock("@/app/app/task-open-button", () => ({ TaskOpenButton: () => null }));

const BIENVENIDA = "Hola {nombre}, recibimos tu solicitud de viaje a {destino}. Te escribo de {agencia} para ayudarte. ¿Tienes un momento para hablar?";

describe("fillMessage: mensaje sugerido con los datos reales (E-01)", () => {
  it("reemplaza nombre (solo el primero), destino y agencia", () => {
    expect(fillMessage(BIENVENIDA, { nombre: "Laura Gómez", agencia: "Viajes Andes", destino: "Cartagena" })).toBe(
      "Hola Laura, recibimos tu solicitud de viaje a Cartagena. Te escribo de Viajes Andes para ayudarte. ¿Tienes un momento para hablar?",
    );
  });

  it("sin destino quita la preposición y la frase sigue natural", () => {
    expect(fillMessage(BIENVENIDA, { nombre: "Laura", agencia: "Viajes Andes", destino: "  " })).toBe(
      "Hola Laura, recibimos tu solicitud de viaje. Te escribo de Viajes Andes para ayudarte. ¿Tienes un momento para hablar?",
    );
  });

  it("sin nombre (o con un nombre que es solo un número) saluda sin nombre", () => {
    const esperado = "Hola, recibimos tu solicitud de viaje a Cartagena. Te escribo de Viajes Andes para ayudarte. ¿Tienes un momento para hablar?";
    expect(fillMessage(BIENVENIDA, { nombre: "", agencia: "Viajes Andes", destino: "Cartagena" })).toBe(esperado);
    expect(fillMessage(BIENVENIDA, { nombre: "+57 310 555 0101", agencia: "Viajes Andes", destino: "Cartagena" })).toBe(esperado);
  });

  it("sin agencia quita «de {agencia}» en vez de dejar «de» suelto", () => {
    expect(fillMessage(BIENVENIDA, { nombre: "Laura", agencia: "", destino: "Cartagena" })).toBe(
      "Hola Laura, recibimos tu solicitud de viaje a Cartagena. Te escribo para ayudarte. ¿Tienes un momento para hablar?",
    );
    expect(fillMessage("¡Gracias por viajar con {agencia}! Equipo de {agencia}.", { nombre: "Laura", agencia: " ", destino: null })).toBe("¡Gracias por viajar! Equipo.");
  });

  it("nunca deja llaves de variables conocidas, aunque no tengan preposición delante", () => {
    const out = fillMessage("{nombre}: {destino} / {agencia}", { nombre: "", agencia: "", destino: null });
    expect(out).not.toMatch(/\{(nombre|destino|agencia)\}/);
  });

  it("deja igual un texto sin variables", () => {
    expect(fillMessage("Llamar para confirmar fechas.", { nombre: "Laura", agencia: "Viajes Andes", destino: "Cartagena" })).toBe("Llamar para confirmar fechas.");
  });
});

describe("TaskItem muestra el mensaje sugerido ya rellenado (E-01)", async () => {
  const { TaskItem } = await import("@/app/app/crm-ui");
  const task = {
    id: "00000000-0000-4000-8000-000000000001",
    contactId: "00000000-0000-4000-8000-000000000002",
    title: "Saludar por WhatsApp",
    kind: "whatsapp",
    dueAt: new Date("2026-12-17T15:00:00Z"),
    priority: "alta",
    assigneeId: "00000000-0000-4000-8000-000000000003",
    templateId: "00000000-0000-4000-8000-000000000004",
    message: BIENVENIDA,
    editLevel: "ajustable" as const,
  };
  const render = (fill: { nombre: string; agencia: string; destino?: string | null }) =>
    renderToStaticMarkup(TaskItem({ task, now: new Date("2026-12-17T14:00:00Z"), back: "/app", role: "asesor", members: [], fill }));

  it("con los datos del cliente, del viaje y de la agencia", () => {
    const html = render({ nombre: "Laura Gómez", agencia: "Viajes Andes", destino: "Cartagena" });
    expect(html).toContain("Hola Laura, recibimos tu solicitud de viaje a Cartagena. Te escribo de Viajes Andes para ayudarte.");
  });

  it("sin destino no muestra llaves ni «a» suelto; la ayuda del formulario Ajustar sí nombra las variables", () => {
    const html = render({ nombre: "Laura", agencia: "Viajes Andes", destino: null });
    const shown = /<p[^>]*>Mensaje sugerido: (.*?)<\/p>/.exec(html)?.[1] ?? "";
    expect(shown).toBe("Hola Laura, recibimos tu solicitud de viaje. Te escribo de Viajes Andes para ayudarte. ¿Tienes un momento para hablar?");
    expect(html).toContain("({nombre}, {destino} y {agencia} se rellenan solos)");
    // Ajustar edita la plantilla con sus llaves: al guardar no se pierden las variables.
    expect(html).toMatch(/<textarea[^>]*name="message"[^>]*>Hola \{nombre\}, recibimos tu solicitud de viaje a \{destino\}/);
  });
});
