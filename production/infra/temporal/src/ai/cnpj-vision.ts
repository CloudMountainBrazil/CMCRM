import { gerarTextoViaGateway, type GatewayOptions } from "ai-gateway";
import type { TokenUsage } from "./model-catalog.js";

/**
 * Fase 2 (doc 14 §2 item 13) — OCR real de CNPJ por visão, agora executado dentro de uma
 * Activity do Temporal (`extractCnpjFromImageActivity`) e não mais dentro do request HTTP.
 *
 * Espelha `apps/api/src/modules/cnpj-enrichment/vision-cnpj-extractor.ts`, que continua
 * existindo para o ÚNICO caminho que não tem organização: o wizard de Setup, executado antes
 * de a primeira organização existir (sem tenant não há `ai_runs` para registrar custo nem
 * sessão para acompanhar um job assíncrono). Mesma duplicação deliberada já usada por
 * `filesystem-storage.ts`, que também existe nos dois pacotes.
 *
 * Diferença real em relação à cópia da API: devolve o `usage` real (tokens + custo) em vez de
 * descartá-lo.
 *
 * Fase 5 (P5-2A, fechamento pós-vistoria, decisão do dono 19/10/2026) — esta função NÃO resolve
 * nem devolve mais o par provedor/modelo: quem escolhe o par é a curadoria do CMSaaS
 * (`sistema:ocr-cnpj`), não o CMCRM, e o produto não mostra provedor em tela nenhuma (provedor é
 * detalhe de infraestrutura, como o host). O `model` que esta função devolvia antes era só
 * bookkeeping local de catálogo OpenAI — desde a conversão para `generate-json` ele já não era o
 * par que de fato atendia a chamada (`ai_proxy_usage_logs` no CMSaaS confirma `anthropic|
 * claude-sonnet-5-5`), então gravar aquele valor em `ai_runs` era um dado FALSO, não uma
 * aproximação. `ai_runs.provider`/`.model` ficam `null` para esta tarefa — exatamente como já
 * ficam para qualquer execução anterior à migration 0039, caso que os consumidores
 * (`ai-runs.service.ts`, `ai-billing-card.service.ts`) já tratam como "não registrado".
 */
export class CnpjVisionExtractionError extends Error {}

export interface CnpjVisionResult {
  cnpj: string | null;
  usage: TokenUsage & { costUsd: number };
}

/**
 * Fase 5 (P5-2A) — convertido de `chat` para `generate-json`, fechando o bloqueio registrado
 * na onda 2 do fechamento pós-vistoria (`docs/05-DECISOES.md`): a curadoria escolhe
 * `anthropic/claude-sonnet-5-5` para `sistema:ocr-cnpj`, mas o corpo que esta chamada montava
 * era o dialeto NATIVO da OpenAI (`image_url` + `response_format: json_schema`), que a rota
 * `chat` transporta sem tradução — contra a Anthropic isso dava HTTP 502 (`image_url` não é
 * tag esperada no bloco de conteúdo dela).
 *
 * O que mudou e destrava a conversão: `generate-json` deixou de montar a chamada ao provedor
 * com `tool_choice` forçado (que `sonnet-5-5`/`opus-5-5` rejeitam com HTTP 502 — "tool_choice:
 * type 'tool' and 'any' are not supported for this model") e passou a usar Structured Outputs
 * nativo (`output_config.format: {type:"json_schema", schema}`), que os 5 modelos Anthropic do
 * catálogo aceitam. É isso que permite `generate-json` pedir um schema ESTRITO em vez de só
 * "devolva um JSON qualquer" — a limitação que motivava ir pela rota `chat` deixou de existir.
 *
 * `files` (imagem em base64, sem prefixo `data:`) e `schema` são campos AGNÓSTICOS de provedor
 * no contrato do proxy: ele traduz para o dialeto de quem a curadoria escolher. Esta chamada não
 * sabe, e não precisa saber, se vai para OpenAI ou Anthropic.
 */
export async function extractCnpjFromImage(gateway: GatewayOptions, imageBuffer: Buffer, mimeType: string): Promise<CnpjVisionResult> {
  const resultado = await gerarTextoViaGateway(
    gateway,
    {
      taskType: "sistema:ocr-cnpj",
      prompt:
        "Esta imagem é um documento oficial brasileiro (Cartão CNPJ, comprovante de inscrição ou similar). Extraia SOMENTE o número de CNPJ (14 dígitos) que aparece no documento. Se não conseguir identificar um CNPJ real na imagem, responda com cnpj null.",
      json: true,
      files: [{ mimeType, base64Data: imageBuffer.toString("base64") }],
      schema: {
        name: "cnpj_extraction",
        schema: {
          type: "object",
          properties: { cnpj: { type: ["string", "null"] } },
          required: ["cnpj"],
          additionalProperties: false,
        },
        strict: true,
      },
    },
    { agentKey: "sistema:ocr-cnpj", triggerType: "automation" }
  );

  if (!resultado.ok) throw new CnpjVisionExtractionError(resultado.motivo);

  const usage = {
    inputTokens: resultado.dados.inputTokens,
    outputTokens: resultado.dados.outputTokens,
    // generate-json não devolve contagem de tokens cacheados (só a rota de conversa devolvia) —
    // 0 aqui significa "não sabemos", não "não houve cache". O desconto real, se houve, já está
    // dentro do custo cobrado abaixo.
    cachedInputTokens: 0,
    // O custo passa a ser o COBRADO pelo CMSaaS, com o markup do plano da instalação dentro —
    // `computeCostUsd` estimava o preço de tabela do provedor, que não é o que a organização paga.
    costUsd: resultado.custoCobradoUsd,
  };

  if (!resultado.dados.text) return { cnpj: null, usage };
  const parsed = JSON.parse(resultado.dados.text) as { cnpj: string | null };
  return { cnpj: parsed.cnpj, usage };
}
