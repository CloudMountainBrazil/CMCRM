import { sql, type Kysely } from "kysely";
import type { Database } from "db";
import { logger } from "../observability/logger.js";

/**
 * Status dos serviços essenciais do CMCRM, para o heartbeat.
 *
 * Este produto não tinha check de infraestrutura nenhum. O que existia com o nome "health" era
 * `health-series.service.ts`, que calcula saúde de *relacionamento* do CRM — outra coisa. O
 * CMSaaS e o PreSales já tinham readiness; aqui é o primeiro.
 *
 * O conjunto é o do CMCRM: banco, orquestração (Temporal) e autenticação. Não há cache Redis nem
 * storage S3 nesta pilha — o armazenamento é sistema de arquivos, coberto pela leitura de disco
 * que o `system_info` já manda.
 *
 * **A forma e os quatro estados são os mesmos dos outros dois produtos, e isso é requisito.** Os
 * três caem no mesmo cartão da tela de instalação do CMSaaS; vocabulários diferentes fariam três
 * frotas incomparáveis parecerem comparáveis.
 */

export type StatusDeServico = "operational" | "degraded" | "down" | "unknown";

export interface ServicoReportado {
  key: string;
  label: string;
  status: StatusDeServico;
  latency_ms?: number;
  detail?: string;
}

const TIMEOUT_MS = 5000;

async function comTimeout<T>(promessa: Promise<T>, rotulo: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limite = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${rotulo}: tempo esgotado em ${TIMEOUT_MS}ms`)), TIMEOUT_MS);
  });
  try {
    return await Promise.race([promessa, limite]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function medir(key: string, label: string, check: () => Promise<boolean>): Promise<ServicoReportado> {
  const comeco = Date.now();
  try {
    const ok = await comTimeout(check(), key);
    return { key, label, status: ok ? "operational" : "down", latency_ms: Date.now() - comeco };
  } catch (erro) {
    // O check estourando NÃO é o mesmo que o serviço estar fora: `unknown` diz "não consegui
    // verificar", que é o que de fato aconteceu. Sem esse estado só restaria escolher entre
    // afirmar que está de pé e afirmar que caiu — duas mentiras.
    return {
      key,
      label,
      status: "unknown",
      latency_ms: Date.now() - comeco,
      // Truncado: o CMSaaS aceita 300 caracteres neste campo (Zod `.max(300)`) e recusa o
      // heartbeat INTEIRO quando estoura — uma stack de driver passa disso com folga.
      detail: (erro instanceof Error ? erro.message : String(erro)).slice(0, 300),
    };
  }
}

/**
 * Autenticação. Bate no JWKS — o mesmo documento que a API busca para validar cada token — e não
 * na página de login: é o que a aplicação precisa alcançar, responde sem sessão, e um Keycloak de
 * pé com o realm errado devolve 404 ali, que é justamente a falha que se quer ver.
 *
 * O worker não recebe as variáveis do Keycloak hoje (só a API as tem). Sem elas o serviço é
 * reportado como `unknown` com o motivo, e NUNCA como `down`: dizer "a autenticação caiu" porque
 * o worker não foi configurado seria acusar o Keycloak de um defeito que é do próprio agente.
 */
function urlDoJwks(): string | null {
  const direta = process.env.KEYCLOAK_JWKS_URL;
  if (direta) return direta;
  const base = process.env.KEYCLOAK_BASE_URL;
  const realm = process.env.KEYCLOAK_REALM;
  if (!base || !realm) return null;
  return `${base.replace(/\/+$/, "")}/realms/${encodeURIComponent(realm)}/protocol/openid-connect/certs`;
}

async function checarAutenticacao(): Promise<ServicoReportado> {
  const jwksUrl = urlDoJwks();
  if (!jwksUrl) {
    return {
      key: "auth",
      label: "Autenticacao",
      status: "unknown",
      detail: "KEYCLOAK_JWKS_URL (ou KEYCLOAK_BASE_URL + KEYCLOAK_REALM) ausente no ambiente do worker",
    };
  }
  return medir("auth", "Autenticacao", async () => {
    const resposta = await fetch(jwksUrl, { method: "GET" });
    return resposta.ok;
  });
}

/**
 * Orquestração. `Connection.connect` do cliente Temporal faz o handshake gRPC de verdade — um
 * Temporal parado recusa a conexão aqui, que é o sinal procurado. A conexão é FECHADA ao final:
 * um check que abre conexão e não fecha vaza um socket por batida, e a hora em que isso aparece
 * é a hora em que o worker para de aceitar trabalho.
 */
async function checarTemporal(): Promise<ServicoReportado> {
  return medir("orchestration", "Orquestracao", async () => {
    const { Connection } = await import("@temporalio/client");
    const conexao = await Connection.connect({
      address: process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
      connectTimeout: TIMEOUT_MS,
    });
    try {
      await conexao.workflowService.getSystemInfo({});
      return true;
    } finally {
      await conexao.close();
    }
  });
}

export async function coletarStatusDosServicos(db: Kysely<Database>): Promise<ServicoReportado[]> {
  const [banco, orquestracao, autenticacao] = await Promise.all([
    medir("database", "Banco de dados", async () => {
      await sql`SELECT 1`.execute(db);
      return true;
    }),
    checarTemporal(),
    checarAutenticacao(),
  ]);
  const servicos = [banco, orquestracao, autenticacao];
  const foraDoAr = servicos.filter((s) => s.status === "down");
  if (foraDoAr.length > 0) {
    logger.warn({ servicos: foraDoAr.map((s) => s.key) }, "heartbeat: servicos essenciais fora do ar");
  }
  return servicos;
}
