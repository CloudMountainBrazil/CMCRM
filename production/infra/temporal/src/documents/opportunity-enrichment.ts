import { gerarTextoViaGateway, type GatewayOptions } from "ai-gateway";
import { chaveDoNome } from "db";
import { resolveModelSpec } from "../ai/model-catalog.js";

/**
 * Ordem do dono, 23/09/2026: enriquecer a Oportunidade a partir do edital é tarefa de
 * **raciocínio** (eixo do doc 14 §2 — "cruzam várias fontes e a saída embasa decisão
 * comercial"), não extração. O dono decidiu no mesmo dia que o critério para as tarefas de
 * inteligência é qualidade da resposta, não custo — modelo e preço saem do catálogo central
 * (`ai/model-catalog.ts`), nunca hardcoded aqui.
 *
 * Contraste deliberado com `PresalesService.rascunharFicha` (`apps/api/.../presales.service.ts`),
 * que lê o MESMO tipo de documento com `gpt-4o-mini` hardcoded, classificado lá como extração
 * leve sobre texto pronto. Este módulo não substitui aquele — ver ADR 0015 para a proposta de
 * como os dois convergem.
 */
const ENRICHMENT_MODEL_SPEC = resolveModelSpec("anthropic", "raciocinio").spec;
export const ENRICHMENT_MODEL = ENRICHMENT_MODEL_SPEC.model;
export const ENRICHMENT_PROVIDER = "anthropic";

/**
 * Subconjunto de `ProjectSheet` (`apps/api/src/modules/presales/presales-sheet.ts`) que
 * descreve a OPORTUNIDADE, não a ficha inteira: `title` já existe como `opportunities.name` e
 * não precisa ser reextraído; `proposal_validity_date`/`output_language`/`proposal_language`/
 * `ai_orientation_mode`/`ai_orientation_text` são preferência do vendedor sobre a PROPOSTA que
 * ele vai escrever, não um fato que o edital declara. Nomes de campo mantidos idênticos aos de
 * `ProjectSheet` de propósito — ver comentário da migration 0086.
 */
/** 0174: o catálogo ativo da organização, só nomes. */
export interface VerticalDoCatalogo {
  name: string;
  subverticals: string[];
}

function instrucaoDoCatalogo(catalogo: VerticalDoCatalogo[]): string {
  if (catalogo.length === 0) return "";
  const linha = (v: VerticalDoCatalogo) =>
    v.subverticals.length ? `- ${v.name}: ${v.subverticals.join("; ")}` : `- ${v.name}`;
  const lista = catalogo.map(linha).join("\n");
  return (
    '\nAcrescente ao JSON "subvertical": string|null. Esta é a lista de verticais da empresa (depois ' +
    "dos dois pontos, as subverticais de cada uma). Quando uma delas servir, escreva o nome EXATAMENTE " +
    "como está; subvertical só pode ser uma da vertical escolhida, senão null.\n" +
    lista
  );
}

/** Escreve o nome como está no catálogo; subvertical fora da vertical escolhida é descartada. */
export function ajustarAoCatalogo(
  vertical: string | undefined,
  subvertical: string | undefined,
  catalogo: VerticalDoCatalogo[],
): { vertical?: string; subvertical?: string } {
  const item = vertical
    ? catalogo.find((v) => chaveDoNome(v.name) === chaveDoNome(vertical))
    : undefined;
  if (!item) return { vertical };
  const sub = subvertical
    ? item.subverticals.find((s) => chaveDoNome(s) === chaveDoNome(subvertical))
    : undefined;
  return { vertical: item.name, ...(sub ? { subvertical: sub } : {}) };
}

export interface OpportunityEnrichmentFields {
  vertical?: string;
  subvertical?: string;
  description?: string;
  /** Prazo de entrega da proposta/edital, em `YYYY-MM-DD`. `undefined` quando o texto não declara data. */
  deadline?: string;
  procurement_modality?: string;
  procurement_subtype?: string;
}

export interface EnrichmentUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

const INSTRUCAO =
  "Você lê editais, RFPs e documentos de licitação para um CRM B2B brasileiro e extrai só os " +
  "campos que descrevem A OPORTUNIDADE DE NEGÓCIO — nunca o detalhe técnico do produto exigido. " +
  'Responda só com um objeto JSON {"vertical": string|null, "description": string|null, ' +
  '"deadline": string|null, "procurement_modality": string|null, "procurement_subtype": string|null}. ' +
  'vertical: setor/mercado do cliente (ex. "Saúde", "Governo Federal", "Varejo"). ' +
  "description: resumo objetivo do escopo pedido, até 3 frases. " +
  "deadline: prazo final de entrega da proposta/edital, em AAAA-MM-DD — null se o texto não " +
  "declarar uma data explícita (nunca calcule a partir de prazos relativos). " +
  'procurement_modality: modalidade de contratação (ex. "Pregão Eletrônico", "Dispensa", ' +
  '"Concorrência", "Compra direta") — null se não for uma contratação regida por modalidade. ' +
  'procurement_subtype: subtipo/critério de julgamento quando o texto o declarar (ex. "Menor ' +
  'preço", "Técnica e preço") — null se ausente. ' +
  "Nunca invente um valor que o texto não sustente: devolva null em vez de um palpite.";

function textoOuIndefinido(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const limpo = v.trim();
  return limpo.length > 0 && limpo.toLowerCase() !== "null" ? limpo : undefined;
}

/**
 * Mesma classe de normalização de data que `normalizarFichaDaIa` (`presales-sheet.ts`) já
 * aplica para o mesmo tipo de campo, duplicada aqui pela mesma razão que os nomes de campo são
 * duplicados (módulos/pacotes separados, sem cliente gerado — ver migration 0086). Só aceita
 * `AAAA-MM-DD` ou um timestamp ISO com essa data como prefixo; qualquer outro formato vira
 * `undefined` em vez de um palpite de parsing.
 */
function dataOuIndefinida(v: unknown): string | undefined {
  const t = textoOuIndefinido(v);
  if (!t) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = /^(\d{4}-\d{2}-\d{2})T/.exec(t);
  return m ? m[1] : undefined;
}

/**
 * Chamada real via proxy do CMSaaS (`generate-json`, mesma rota de `generateMeetingBriefing`),
 * `task_type: "sistema:enriquecimento-edital"` — declarado em `catalogo-de-tarefas.ts` para
 * aparecer com nome próprio no painel de consumo, não como custo sem dono.
 */
export async function extractOpportunityEnrichment(
  gateway: GatewayOptions,
  input: { opportunityName: string; text: string; catalogo?: VerticalDoCatalogo[] },
): Promise<{ campos: OpportunityEnrichmentFields; usage: EnrichmentUsage }> {
  const resultado = await gerarTextoViaGateway(
    gateway,
    {
      taskType: "sistema:enriquecimento-edital",
      prompt: `${INSTRUCAO}${instrucaoDoCatalogo(input.catalogo ?? [])}\n\nOportunidade: "${input.opportunityName}"\n\n${input.text}`,
      json: true,
    },
    { agentKey: "sistema:enriquecimento-edital", triggerType: "automation" },
  );
  if (!resultado.ok) throw new Error(resultado.motivo);

  let bruto: Record<string, unknown>;
  try {
    bruto = JSON.parse(resultado.dados.text || "{}") as Record<string, unknown>;
  } catch {
    bruto = {};
  }

  const campos: OpportunityEnrichmentFields = {
    ...ajustarAoCatalogo(
      textoOuIndefinido(bruto.vertical),
      textoOuIndefinido(bruto.subvertical),
      input.catalogo ?? [],
    ),
    description: textoOuIndefinido(bruto.description),
    deadline: dataOuIndefinida(bruto.deadline),
    procurement_modality: textoOuIndefinido(bruto.procurement_modality),
    procurement_subtype: textoOuIndefinido(bruto.procurement_subtype),
  };

  return {
    campos,
    usage: {
      inputTokens: resultado.dados.inputTokens,
      outputTokens: resultado.dados.outputTokens,
      costUsd: resultado.custoCobradoUsd,
    },
  };
}
