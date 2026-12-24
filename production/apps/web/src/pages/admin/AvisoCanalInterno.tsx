import { useEffect, useState } from "react";
import { InlineError } from "../../shared/InlineError.js";
import { getHardwareHistory, type ServicoDeHardwareDto } from "../../api/system-health.js";

/** Aviso do canal worker→API parado; a causa vem da amostra que o worker grava a cada minuto. */
export function AvisoCanalInterno({ servicos }: { servicos: ServicoDeHardwareDto[] }) {
  const canal = servicos.find((s) => s.key === "worker_api");
  if (!canal || canal.status === "operational") return null;
  return (
    <InlineError
      variant="banner"
      message={`${canal.detail ?? "O canal interno não está respondendo."} Enquanto isso, telas não se atualizam sozinhas e ações promovidas para automático continuam pedindo aprovação. Quem instalou o sistema resolve pelo passo 3.4 do roteiro de instalação.`}
    />
  );
}

/** Para telas que não leem a saúde do sistema. Sem permissão ou sem leitura, não mostra nada. */
export function AvisoCanalInternoDaInstalacao() {
  const [servicos, setServicos] = useState<ServicoDeHardwareDto[]>([]);
  useEffect(() => {
    let vivo = true;
    getHardwareHistory()
      .then((r) => {
        if (vivo) setServicos(r.pontos.at(-1)?.servicos ?? []);
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, []);
  return <AvisoCanalInterno servicos={servicos} />;
}
