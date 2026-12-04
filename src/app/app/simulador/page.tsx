import Link from "next/link";
import { Card, Notice, PageHeader, linkButtonClass } from "@/components/ui";
import { getDb, withUser } from "@/db/client";
import { firstParams, isUuid } from "@/domain/params";
import { can } from "@/domain/permissions";
import { SIM_ACCEPT, SIM_MAX_FILE } from "@/domain/wa-cloud";
import { requireActiveAgency } from "@/server/session";
import { simulatorClients, whatsappAccount } from "@/server/whatsapp";
import type { SearchParams } from "../crm-ui";
import { Simulator } from "./simulator";

/**
 * Simulador de WhatsApp (SPEC-007 parte 1, RF-710): un celular de prueba dentro del CRM. Lo que se
 * escribe aquí entra a la bandeja por el mismo camino que los avisos de Meta; nada sale a WhatsApp.
 */
export default async function SimuladorPage({ searchParams }: { searchParams: SearchParams }) {
  const { user, active } = await requireActiveAgency();
  const sp = firstParams(await searchParams);
  const isAdmin = can(active.role, "inbox.manage");
  const canWrite = can(active.role, "crm.write");
  const db = getDb();
  const account = await withUser(db, user, (tx) => whatsappAccount(tx, active.agencyId));
  const on = account.mode === "simulador" && canWrite;
  const clients = on ? await withUser(db, user, (tx) => simulatorClients(tx, user.id, active.agencyId)) : [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon="smartphone" eyebrow={<Link href="/app/bandeja" className={linkButtonClass}>Bandeja</Link>} title="Simulador de WhatsApp">
        <p className="text-sm text-slate-600">
          Escribe como si fueras un cliente. El mensaje llega a la bandeja de {active.agencyName} como uno de WhatsApp, y lo que responda el equipo aparece en este celular. Nada sale a WhatsApp.
        </p>
      </PageHeader>
      {!canWrite ? (
        <Notice>Tu rol es de solo lectura: no puedes usar el simulador.</Notice>
      ) : account.mode !== "simulador" ? (
        <Card>
          <Notice>
            El simulador está apagado.{" "}
            {isAdmin ? (
              <Link href="/app/configuracion/canales#whatsapp" className="font-medium underline">Enciéndelo en Configuración › Canales</Link>
            ) : (
              "Pídele al administrador que lo encienda en Configuración › Canales."
            )}
          </Notice>
        </Card>
      ) : (
        <Simulator
          agencyName={active.agencyName}
          clients={clients.map((c) => ({ contactId: c.contactId, name: c.name, phone: c.phone }))}
          initialContactId={sp.c && isUuid(sp.c) && clients.some((c) => c.contactId === sp.c) ? sp.c : (clients[0]?.contactId ?? null)}
          accept={SIM_ACCEPT}
          maxBytes={SIM_MAX_FILE}
        />
      )}
    </div>
  );
}
