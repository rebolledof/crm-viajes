"use client";

import { useActionState, useEffect, useState } from "react";
import { Field, Notice, buttonClass, inputClass } from "@/components/ui";
import { openEmailAction, type WhatsappState } from "../crm-actions";

/** Registra la apertura en el historial y abre el correo del asesor con el mensaje editable (SPEC-008 RF-803). */
export function EmailButton({ contactId, opportunityId, draft }: { contactId: string; opportunityId?: string; draft: string }) {
  const [state, action, pending] = useActionState<WhatsappState, FormData>(openEmailAction, {});
  // Controlado: si el servidor rechaza, lo escrito no se pierde (regla de usabilidad).
  const [text, setText] = useState(draft);
  useEffect(() => {
    if (state.link) window.location.href = state.link;
  }, [state.link, state.at]);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="contactId" value={contactId} />
      {opportunityId && <input type="hidden" name="opportunityId" value={opportunityId} />}
      <Field label="Mensaje">
        <textarea
          name="message"
          value={text}
          onChange={(e) => setText(e.target.value)}
          required
          rows={3}
          maxLength={2000}
          aria-invalid={state.field === "emailMessage" || undefined}
          aria-describedby={state.error ? "correo-error" : undefined}
          className={`${inputClass} ${state.field === "emailMessage" ? "border-red-500 bg-red-50" : ""}`}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <button className={buttonClass} disabled={pending}>{pending ? "Abriendo…" : "Abrir correo"}</button>
        {state.link && (
          <a href={state.link} className="text-sm text-sky-700 underline">
            Si no se abrió, toca aquí
          </a>
        )}
      </div>
      {state.error && <div id="correo-error"><Notice tone="error">{state.error}</Notice></div>}
    </form>
  );
}
