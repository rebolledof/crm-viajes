"use client";

import type { ReactNode } from "react";
import { useFormState } from "@/components/form";

/** Casilla de una lista (varias con el mismo nombre) que conserva lo marcado si el envío falla. */
export function ListCheckbox({ name, value, defaultChecked, children }: { name: string; value: string; defaultChecked?: boolean; children: ReactNode }) {
  const state = useFormState();
  const checked = state.values ? (state.values[name] ?? []).includes(value) : !!defaultChecked;
  return (
    <label className="flex items-start gap-2 rounded border border-slate-200 px-3 py-2 text-sm text-slate-800 hover:bg-slate-50">
      <input type="checkbox" name={name} value={value} defaultChecked={checked} className="mt-0.5 size-4" />
      <span className="min-w-0">{children}</span>
    </label>
  );
}
