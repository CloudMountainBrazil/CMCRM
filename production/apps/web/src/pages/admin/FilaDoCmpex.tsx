import { useState } from "react";
import { getCmpexOutbox, resumeCmpexEvent, type CmpexPendingEventDto } from "../../api/cmpex.js";
import { ApiError } from "../../api/client.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { InlineError } from "../../shared/InlineError.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { Badge, Button, SectionCard } from "./ui.js";

const SITUACAO: Record<string, string> = {
  pending: "Na fila",
  sending: "Enviando",
  rejected: "Recusado",
  paused: "Pausado",
};

/** Avisos de venda ainda não entregues ao CMPEX. Sem pendência, o cartão não aparece. */
export function FilaDoCmpex() {
  const fila = useAsyncData<{ pendentes: CmpexPendingEventDto[] }>(getCmpexOutbox, []);
  const [erro, setErro] = useState<string | null>(null);
  const pendentes = fila.data?.pendentes ?? [];
  if (pendentes.length === 0) return null;

  async function retomar(id: string) {
    setErro(null);
    try {
      await resumeCmpexEvent(id);
      fila.refetch();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível retomar o envio.");
    }
  }

  return (
    <SectionCard
      title="Vendas a enviar ao CMPEX"
      headingLevel={3}
      bodyClassName="flex flex-col gap-2"
    >
      {erro ? <InlineError message={erro} /> : null}
      {pendentes.map((p) => (
        <div
          key={p.id}
          className="flex flex-wrap items-center justify-between gap-2 type-aux text-text"
        >
          <span>
            Venda de {formatEventTimestamp(p.occurred_at)}
            {p.last_error_code ? ` · código ${p.last_error_code}` : ""}
          </span>
          <span className="flex items-center gap-2">
            <Badge variant={p.state === "rejected" ? "danger" : "warning"}>
              {SITUACAO[p.state] ?? p.state}
            </Badge>
            {p.state === "rejected" || p.state === "paused" ? (
              <Button
                variant="secondary"
                className="px-2.5 py-1 type-button-sm"
                onClick={() => void retomar(p.id)}
              >
                Retomar envio
              </Button>
            ) : null}
          </span>
        </div>
      ))}
    </SectionCard>
  );
}
