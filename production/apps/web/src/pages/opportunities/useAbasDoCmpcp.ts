import { useEffect, useState } from "react";
import { getPresalesStatus, listPresalesDemands } from "../../api/presales.js";

export interface AbasDoCmpcp {
  visiveis: boolean;
  somenteLeitura: boolean;
}

async function decidir(opportunityId: string): Promise<AbasDoCmpcp> {
  const status = await getPresalesStatus().catch(() => null);
  if (status?.integrado) return { visiveis: true, somenteLeitura: false };
  const demandas = await listPresalesDemands(opportunityId).catch(() => []);
  return { visiveis: demandas.length > 0, somenteLeitura: true };
}

/**
 * Abas CMPCP e Mensagens: decidem pelo mesmo fato que o envio (`integrado`), não pelo interruptor
 * do catálogo, que só libera o menu Propostas. Com demanda já enviada, ficam para leitura.
 */
export function useAbasDoCmpcp(opportunityId: string | undefined): AbasDoCmpcp {
  const [lido, setLido] = useState<(AbasDoCmpcp & { id: string }) | null>(null);
  useEffect(() => {
    if (!opportunityId) return;
    let cancelado = false;
    void decidir(opportunityId).then((abas) => {
      if (!cancelado) setLido({ id: opportunityId, ...abas });
    });
    return () => {
      cancelado = true;
    };
  }, [opportunityId]);
  return lido && lido.id === opportunityId ? lido : { visiveis: false, somenteLeitura: true };
}
