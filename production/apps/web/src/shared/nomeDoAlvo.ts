import { getCompany } from "../api/companies.js";
import { getLead } from "../api/leads.js";
import { getOpportunity } from "../api/opportunities.js";

/** Placeholder quando o registro não existe mais (ou o usuário não o enxerga). */
export const REGISTRO_REMOVIDO = "registro removido";

/** Teto de leituras por tela: a auditoria lista até 200 execuções; as mais recentes vêm primeiro. */
const MAX_ALVOS_RESOLVIDOS = 60;

export interface AlvoRef {
  targetType: string | null;
  targetId: string | null;
}

export function chaveDoAlvo(tipo: string, id: string): string {
  return `${tipo}:${id}`;
}

async function buscarNome(tipo: string, id: string): Promise<string> {
  if (tipo === "lead") {
    const lead = await getLead(id);
    return lead.contactName?.trim() || lead.channelHandle;
  }
  if (tipo === "opportunity") return (await getOpportunity(id)).name;
  if (tipo === "company") return (await getCompany(id)).name;
  throw new Error("tipo sem nome");
}

/**
 * Resolve, por chave `tipo:id`, o NOME de cada registro alvo (sem repetir busca para o mesmo
 * alvo). Falha de leitura (apagado, sem permissão) vira {@link REGISTRO_REMOVIDO}; tipo que não
 * tem leitura por id fica fora do mapa.
 */
export async function resolverNomesDosAlvos(alvos: AlvoRef[]): Promise<Map<string, string>> {
  const unicos = new Map<string, { tipo: string; id: string }>();
  for (const alvo of alvos) {
    if (!alvo.targetType || !alvo.targetId) continue;
    if (!["lead", "opportunity", "company"].includes(alvo.targetType)) continue;
    if (unicos.size >= MAX_ALVOS_RESOLVIDOS) break;
    unicos.set(chaveDoAlvo(alvo.targetType, alvo.targetId), {
      tipo: alvo.targetType,
      id: alvo.targetId,
    });
  }
  const nomes = new Map<string, string>();
  await Promise.all(
    [...unicos.entries()].map(async ([chave, { tipo, id }]) => {
      try {
        nomes.set(chave, await buscarNome(tipo, id));
      } catch {
        nomes.set(chave, REGISTRO_REMOVIDO);
      }
    }),
  );
  return nomes;
}
