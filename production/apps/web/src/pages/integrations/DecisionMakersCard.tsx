import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { useState } from "react";
import { getEnrichmentQuota, setDecisionMakersEnabled } from "../../api/enrichment.js";
import { ApiError } from "../../api/client.js";
import { InlineError } from "../../shared/InlineError.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { Badge, Button, Checkbox, SectionCard } from "./ui.js";

/**
 * N014 (parecer jurídico, 22/12/2026): importar decisores da Econodata nasce desligado, e só o
 * Administrador liga, depois do aviso. Desligar não apaga o que já foi importado.
 */
export function DecisionMakersCard({ canConfigure }: { canConfigure: boolean }) {
  const query = useAsyncData(getEnrichmentQuota, []);
  const { pedir, dialogo } = useConfirmacao();
  const [accepted, setAccepted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // CRM-F3N: Econodata não configurada não aparece em tela nenhuma (nem carregando, nem em erro).
  if (!query.data?.econodataConfigured) return null;
  const enabled = query.data.decisionMakersEnabled;

  async function save(value: boolean) {
    setSaving(true);
    setError(null);
    try {
      await setDecisionMakersEnabled(value);
      setAccepted(false);
      query.refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionCard bodyClassName="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="type-card-title text-text">Decisores (Econodata)</h3>
        <Badge variant={enabled ? "success" : "inactive"}>{enabled ? "Ligado" : "Desligado"}</Badge>
      </div>
      <p className="font-sans type-aux text-text-soft">
        Quando ligado, o enriquecimento importa da Econodata nome, cargo, área e e-mail profissional
        de pessoas das empresas consultadas. São dados pessoais: antes de ligar, sua organização
        precisa validar o fornecedor, a origem dos dados e o uso pretendido. Redes sociais e fotos
        não são importadas.
      </p>
      {canConfigure && !enabled ? (
        <label
          htmlFor="decisores-aviso"
          className="flex items-center gap-2 font-sans type-aux text-text"
        >
          <Checkbox
            id="decisores-aviso"
            checked={accepted}
            onChange={(event) => setAccepted(event.target.checked)}
          />
          Li o aviso e confirmo que o fornecedor foi validado.
        </label>
      ) : null}
      {error ? <InlineError message={error} /> : null}
      {canConfigure ? (
        <div className="flex justify-end pt-1">
          <Button
            variant={enabled ? "secondary" : "primary"}
            disabled={saving || (!enabled && !accepted)}
            onClick={() =>
              enabled
                ? pedir({
                    titulo: "Desligar decisores",
                    texto:
                      "A busca de decisores para de funcionar até ser ligada de novo. O que já foi trazido continua.",
                    rotulo: "Desligar",
                    acao: () => save(false),
                  })
                : void save(true)
            }
          >
            {enabled ? "Desligar decisores" : "Ligar decisores"}
          </Button>
        </div>
      ) : (
        <p className="font-sans type-aux text-text-muted">Só o administrador altera esta opção.</p>
      )}
      {dialogo}
    </SectionCard>
  );
}
