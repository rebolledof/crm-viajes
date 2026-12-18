import { firstParams } from "@/domain/params";
import Link from "next/link";
import { Card, PageHeader, linkButtonClass } from "@/components/ui";
import { Icon } from "@/components/icons";
import { getDb, withUser } from "@/db/client";
import { ROLE_LABELS } from "@/domain/permissions";
import { FIVE_WORDS, NEXT_UP_GROUP_HINTS, NEXT_UP_GROUP_LABELS, type NextUpGroup } from "@/domain/next-up";
import { requireActiveAgency } from "@/server/session";
import { getPreferences } from "@/server/branding";
import { emailAccount } from "@/server/email";
import { inboxCounts } from "@/server/inbox";
import { myNextUp } from "@/server/next-up";
import { activeMembers, contactChannels } from "@/server/tasks";
import { setPreferenceAction } from "./branding-actions";
import { NextUpRowView } from "./next-up-ui";
import { Flash, type SearchParams } from "./crm-ui";

const diaLargo = new Intl.DateTimeFormat("es-CO", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Bogota" });
const GROUPS: NextUpGroup[] = ["ahora", "hoy", "mas_adelante"];
const GROUP_ICON = { ahora: "message", hoy: "calendar", mas_adelante: "clock" } as const;
const LATER_LIMIT = 15;

/**
 * Mi día (SPEC-006 parte B, RF-603): una sola lista "Lo que sigue", una fila por cliente con su
 * acción más urgente, en tres grupos: Ahora, Hoy y Más adelante.
 */
export default async function AppHome({ searchParams }: { searchParams: SearchParams }) {
  const { user, active } = await requireActiveAgency();
  const sp = firstParams(await searchParams);
  const now = new Date();
  const [next, members, inbox, prefs, mail] = await withUser(getDb(), user, (tx) =>
    Promise.all([
      myNextUp(tx, user.id, active.agencyId, now),
      activeMembers(tx, user.id, active.agencyId),
      inboxCounts(tx, user.id, active.agencyId, now),
      getPreferences(tx, user.id),
      emailAccount(tx, active.agencyId),
    ]),
  );
  const rows = GROUPS.flatMap((g) => next.groups[g]);
  const channels = await withUser(getDb(), user, (tx) => contactChannels(tx, user.id, active.agencyId, rows.map((r) => r.contactId)));
  const firstKey = rows[0]?.main.key;
  const fechaHoy = diaLargo.format(now);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon="home"
        eyebrow={fechaHoy.charAt(0).toUpperCase() + fechaHoy.slice(1)}
        title="Mi día"
        actions={<Link href="/app/tareas" className={linkButtonClass}>Ver todas las tareas</Link>}
      >
        <p className="text-sm text-slate-600">
          {active.agencyName} · {ROLE_LABELS[active.role]}
          {prefs.hideWordGuide && (
            <>
              {" · "}
              <form action={setPreferenceAction} className="inline">
                <input type="hidden" name="hideWordGuide" value="false" />
                <button className="text-brand-text underline">¿Qué es cada cosa?</button>
              </form>
            </>
          )}
        </p>
      </PageHeader>
      <Flash sp={sp} />
      {active.role === "admin" && inbox.unansweredTeam > 0 && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-900">
          <Icon name="alert" className="size-5" />
          <span className="min-w-0 flex-1">
            <b>{inbox.unansweredTeam === 1 ? "1 mensaje del equipo sin responder" : `${inbox.unansweredTeam} mensajes del equipo sin responder`}</b>: pasaron el tiempo máximo en horario laboral.
          </span>
          <Link href="/app/bandeja?f=sin_responder" className="rounded border border-red-300 bg-surface px-3 py-1.5 font-medium text-red-800 hover:bg-red-100">Ver en la Bandeja</Link>
        </div>
      )}
      {active.role === "admin" && mail?.status === "sin_conexion" && (
        // SPEC-007 parte 2 (AC-708): sin conexión no llegan correos ni salen respuestas.
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-900">
          <Icon name="mail" className="size-5" />
          <span className="min-w-0 flex-1">
            <b>Se perdió la conexión con Gmail: vuelve a conectar.</b> No están llegando correos de {mail.email} y las respuestas por correo no salen.
          </span>
          <Link href="/app/configuracion/canales#correo" className="rounded border border-red-300 bg-surface px-3 py-1.5 font-medium text-red-800 hover:bg-red-100">Ir a Canales</Link>
        </div>
      )}
      {!prefs.hideWordGuide && <WordGuide />}

      <h2 className="text-lg font-semibold text-slate-900">Lo que sigue</h2>
      {rows.length === 0 ? (
        <Card>
          <p className="flex items-center gap-2 text-sm text-slate-700">
            <Icon name="done" className="size-5 text-emerald-700" />
            No tienes nada pendiente. Cuando llegue un mensaje o venza una tarea, aparecerá aquí.
          </p>
        </Card>
      ) : (
        GROUPS.filter((g) => next.groups[g].length > 0).map((g) => {
          const list = g === "mas_adelante" ? next.groups[g].slice(0, LATER_LIMIT) : next.groups[g];
          return (
            <Card key={g} id={g} title={`${NEXT_UP_GROUP_LABELS[g]} (${next.groups[g].length})`} icon={GROUP_ICON[g]} bodyClassName="px-4">
              <p className="pt-3 text-sm text-slate-600">{NEXT_UP_GROUP_HINTS[g]}</p>
              <ul>
                {list.map((r) => (
                  <NextUpRowView key={r.main.key} row={r} now={now} first={r.main.key === firstKey} role={active.role} members={members} channels={channels} back="/app" me={user.id} agencyName={active.agencyName} />
                ))}
              </ul>
              {list.length < next.groups[g].length && (
                <p className="pb-3 text-sm">
                  <Link href="/app/tareas" className="text-brand-text hover:underline">Ver las {next.groups[g].length - list.length} siguientes en Tareas</Link>
                </p>
              )}
            </Card>
          );
        })
      )}
    </div>
  );
}

/** "¿Qué es cada cosa?" (alcance 11): las cinco palabras; se oculta por persona con "Entendido". */
function WordGuide() {
  return (
    <section aria-labelledby="que-es" className="rounded border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-slate-800">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 id="que-es" className="font-semibold text-slate-900">¿Qué es cada cosa?</h2>
        <form action={setPreferenceAction}>
          <input type="hidden" name="hideWordGuide" value="true" />
          <button className="rounded border border-slate-300 bg-surface px-3 py-1 text-sm font-medium text-brand-text hover:bg-slate-50">Entendido</button>
        </form>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        {FIVE_WORDS.map((w) => (
          <div key={w.word} className="contents">
            <dt className="font-semibold">{w.word}</dt>
            <dd>{w.meaning}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
