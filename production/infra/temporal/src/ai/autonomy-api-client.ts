import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

/**
 * Fase 1 do doc 20, entregável 1 — **o canal worker→API**, que este produto não tinha.
 *
 * ## Por que existe, e por que é HTTP e não outra coisa
 *
 * O que a fase precisa é simples de dizer e não era possível de fazer: no ponto em que a
 * proposta de um agente vira uma aprovação (`runAiAgentActivity`, ramo `outcome.status ===
 * "proposto"`), consultar se aquele `actionType` foi promovido pelo dono e, se foi, EXECUTAR em
 * vez de enfileirar. O impedimento medido na Fase 0 (§5.0, decisão de escopo 3) é estrutural:
 *
 * - os executores reais moram na API (`AiActionExecutorService`), com o DI do Nest, o recorte
 *   de perfil por viewer e as regras de negócio de cada módulo dono;
 * - o worker é um processo separado, sem acesso a nenhuma dessas coisas — ele escreve direto no
 *   banco;
 * - a API não tem scheduler (`@nestjs/schedule` não está instalado; os jobs vivem em Temporal
 *   Schedules), então não existe o caminho inverso, de a API "perceber" a proposta.
 *
 * Três saídas foram consideradas, e a escolha está registrada no §5.1 do doc 20:
 *
 * 1. **O worker executa por conta própria**, reimplementando o efeito. Descartado: é
 *    exatamente a duplicação de executor que a regra de módulo do produto proíbe, e que a
 *    Fase 1 existe para eliminar, não para multiplicar. Uma correção de segurança aplicada na
 *    API deixaria de valer para as ações automáticas — que são justamente as que ninguém
 *    revisa.
 * 2. **Extrair os executores para um pacote compartilhado** entre API e worker. Descartado por
 *    tamanho e risco: eles dependem do DI do Nest, de `withTenant`, do recorte de perfil e de
 *    seis serviços de módulo. Seria reescrever a camada de negócio inteira para viabilizar um
 *    gatilho.
 * 3. **Abrir o canal HTTP worker→API** — esta. É a única que mantém UM executor, e o produto já
 *    tem o precedente para autenticá-la: os webhooks de integração entram sem JWT, verificados
 *    por segredo compartilhado em tempo constante (`verifySharedSecret`) e operando sob
 *    `withScheduler`. O worker não tem menos direito que eles: ele já escreve direto no banco
 *    de qualquer organização.
 *
 * ## O que este cliente NÃO faz
 *
 * Não decide nada. Ele pergunta, e a API responde `aprovacao` ou `automatico` — a mesma
 * resposta que a tela dá ao dono, do mesmo `AiAutomaticActionService.resolveExecutionMode`.
 * Duas noções diferentes de "isto é automático" em dois processos seria o defeito mais caro
 * que esta fase poderia introduzir.
 *
 * Também não deixa a falha dele virar falha do produto: qualquer erro (API fora, TLS, timeout,
 * resposta inesperada) devolve `null`, e o chamador segue pelo caminho de sempre — cria a
 * aprovação e um humano decide. Degradar para "o humano decide" é o único degrade aceitável
 * aqui; degradar para "executa mesmo assim" seria o oposto do contrato.
 *
 * ## TLS
 *
 * A API de desenvolvimento sobe com um certificado autoassinado (`apps/web/.certs/dev-cert.pem`,
 * `CN=cmcrm-dev`, com `127.0.0.1` e o IP do host no SAN) que não é emitido pelo CA interno que o
 * worker já carrega via `NODE_EXTRA_CA_CERTS`. A saída **não** é desligar a verificação: é
 * confiar naquele certificado específico, passando-o como `ca` da requisição. A verificação de
 * hostname continua valendo, e nenhum outro certificado passa a ser aceito — o contrário de
 * `rejectUnauthorized: false`, que aceitaria qualquer um.
 */

const DEFAULT_TIMEOUT_MS = 15_000;

export interface AutomaticExecutionRequestBody {
  organizationId: string;
  actionType: string;
  agentKey: string;
  actionArgs: Record<string, unknown>;
  targetType: string | null;
  targetId: string | null;
  aiRunId: string;
  communicationId: string | null;
}

export interface AutomaticExecutionResponse {
  mode: "aprovacao" | "automatico";
  /** Presente só quando `mode === 'automatico'` — o que a execução real produziu. */
  result?: {
    entityTable: string;
    entityId: string;
    undoLogId: string;
    effects: Array<{ entityTable: string; entityId: string; undoLogId: string }>;
    output: Record<string, unknown>;
  };
  /** Por que ficou em aprovação — registrado no trace, nunca engolido. */
  reason?: string;
}

/** `null` = não deu para perguntar. O chamador segue pelo caminho da aprovação. */
export async function resolveAutomaticExecution(
  body: AutomaticExecutionRequestBody,
): Promise<AutomaticExecutionResponse | null> {
  const baseUrl = process.env.CMCRM_INTERNAL_API_URL;
  const secret = process.env.CMCRM_WORKER_API_SECRET;
  if (!baseUrl || !secret) {
    // Sem canal configurado, o produto se comporta exatamente como antes desta fase. É o
    // default seguro e é o estado de toda instalação que não ligou autonomia automática.
    return null;
  }

  try {
    const payload = JSON.stringify(body);
    const url = new URL("/api/ai/autonomy/internal/automatic-executions", baseUrl);
    const response = await postJson(url, payload, secret);
    // Qualquer 2xx: o código exato de sucesso é decisão do framework do outro lado (o Nest
    // responde 201 a POST por default), e o canal não pode quebrar por causa disso — o
    // sintoma seria silencioso: a ação executa na API e o worker cria a aprovação assim
    // mesmo, duplicando o trabalho que a fase existe para eliminar.
    if (response.status >= 200 && response.status < 300) {
      return JSON.parse(response.body) as AutomaticExecutionResponse;
    }
    console.error(
      `[autonomy-api-client] API respondeu ${response.status} para ${body.actionType} (aiRunId=${body.aiRunId}) — seguindo pelo caminho da aprovação`,
    );
    return null;
  } catch (err) {
    console.error(
      // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring -- o primeiro argumento e um template literal JA interpolado, sem nenhum especificador de formato; o segundo argumento e separado de proposito, para o Node imprimir o erro como valor e nao concatenado na mensagem.
      `[autonomy-api-client] falha ao consultar o modo de execução de ${body.actionType} (aiRunId=${body.aiRunId}), seguindo pelo caminho da aprovação:`,
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

function postJson(
  url: URL,
  payload: string,
  secret: string,
): Promise<{ status: number; body: string }> {
  const isHttps = url.protocol === "https:";
  const send = isHttps ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
          "x-cmcrm-worker-secret": secret,
        },
        ...(isHttps ? { ca: readInternalApiCa() } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.setTimeout(DEFAULT_TIMEOUT_MS, () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

let cachedCa: Buffer | undefined;
let caLoadFailed = false;

/**
 * O certificado da API interna, lido de `CMCRM_INTERNAL_API_CERT`. Ausente ou ilegível, a
 * requisição segue com o trust store padrão (mais o `NODE_EXTRA_CA_CERTS` que o worker já
 * carrega) e falha honestamente se o certificado não for confiável — nunca aceita qualquer um.
 */
function readInternalApiCa(): Buffer | undefined {
  if (cachedCa || caLoadFailed) return cachedCa;
  const path = process.env.CMCRM_INTERNAL_API_CERT;
  if (!path) {
    caLoadFailed = true;
    return undefined;
  }
  try {
    cachedCa = readFileSync(path);
    return cachedCa;
  } catch (err) {
    caLoadFailed = true;
    console.error(
      // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring -- o primeiro argumento e um template literal JA interpolado, sem nenhum especificador de formato; o segundo argumento e separado de proposito, para o Node imprimir o erro como valor e nao concatenado na mensagem.
      `[autonomy-api-client] CMCRM_INTERNAL_API_CERT='${path}' não pôde ser lido, seguindo com o trust store padrão:`,
      err instanceof Error ? err.message : err,
    );
    return undefined;
  }
}

/**
 * Prova o canal worker→API de ponta a ponta (endereço, certificado e segredo). O texto de `detail`
 * é lido pelo administrador na tela: sem nome de variável.
 */
export async function checarCanalInterno(): Promise<{
  key: string;
  label: string;
  status: "operational" | "down";
  detail?: string;
}> {
  const base = { key: "worker_api", label: "Avisos e ações automáticas" };
  const falha = (detail: string) => ({ ...base, status: "down" as const, detail });
  const baseUrl = process.env.CMCRM_INTERNAL_API_URL;
  const secret = process.env.CMCRM_WORKER_API_SECRET;
  if (!baseUrl || !secret) {
    return falha(
      "O canal entre o processamento em segundo plano e o sistema não está configurado.",
    );
  }
  try {
    const url = new URL("/api/ai/autonomy/internal/ping", baseUrl);
    const resposta = await postJson(url, "{}", secret);
    if (resposta.status >= 200 && resposta.status < 300) return { ...base, status: "operational" };
    return falha(
      resposta.status === 401
        ? "O sistema recusou o processamento em segundo plano: a chave do canal é diferente nos dois lados."
        : "O sistema respondeu com erro ao processamento em segundo plano.",
    );
  } catch {
    return falha("O processamento em segundo plano não consegue alcançar o sistema.");
  }
}
