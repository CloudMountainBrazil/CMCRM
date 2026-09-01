import { sql, type Kysely } from "kysely";
import { withAuth, type Database } from "db";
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
 * Autenticação. F5 do doc 17 (01/09/2026) — o ALVO mudou junto com o produto, e o check
 * continua existindo por isso mesmo. Ele batia no JWKS do Keycloak; o CMCRM autentica sozinho
 * desde a F4, e medir a saúde de um serviço do qual este produto já não depende erra nas duas
 * direções: vermelho à toa, ou verde com o login quebrado. É a mesma troca que a F2 fez no
 * CMSaaS, e de propósito com a mesma forma — os três caem no mesmo cartão da tela de frota.
 *
 * São DUAS metades, porque cada uma sozinha mente:
 *
 *  1. **`AUTH_JWT_SECRET` configurada.** É o que assina e verifica todo access token
 *     (`SessionTokenService`, que confere os mesmos 32 caracteres mínimos no boot da API).
 *     Sem ela ninguém entra, por mais conta com senha que exista no banco.
 *  2. **Existe `org_admin` ativo com `password_hash`.** O contrário — segredo no lugar e
 *     nenhuma conta com credencial local — é exatamente o estado em que uma instalação fica se
 *     a migração de senha não rodar: o produto sobe, o login responde, e ninguém consegue
 *     entrar. Foi a falta deste check que deixou uma atualização quebrada passar por sucesso em
 *     31/08/2026.
 *
 * Segredo AUSENTE é `unknown`, não `down`: dizer "a autenticação caiu" porque o worker não foi
 * configurado seria acusar o produto de um defeito que é do próprio agente. Segredo PRESENTE e
 * curto demais é `down` de verdade — a API recusa subir com ele, e essa instalação não loga.
 */
const TAMANHO_MINIMO_DO_SEGREDO = 32;

/**
 * O ÚNICO uso de `withAuth()` fora do login (ver `packages/db/src/tenant-context.ts` e
 * `apps/api/test/unit/with-auth-allowlist.spec.ts`, onde este arquivo está na allowlist).
 * `users` tem RLS forçada por `current_org_id()` e o heartbeat não tem — nem deve ter — uma
 * organização corrente: a pergunta é sobre a INSTALAÇÃO inteira. Lê uma coluna só (`id`), com
 * `limit 1`, e devolve um booleano: nada sobre nenhum tenant sai desta janela.
 */
async function existeAdministradorComSenha(db: Kysely<Database>): Promise<boolean> {
  const linha = await withAuth(db, (trx) =>
    trx
      .selectFrom("users")
      .select("id")
      .where("role", "=", "org_admin")
      .where("status", "=", "ativo")
      .where("password_hash", "is not", null)
      .limit(1)
      .executeTakeFirst(),
  );
  return Boolean(linha);
}

async function checarAutenticacao(db: Kysely<Database>): Promise<ServicoReportado> {
  const segredo = process.env.AUTH_JWT_SECRET;
  if (!segredo) {
    return {
      key: "auth",
      label: "Autenticacao",
      status: "unknown",
      detail: "AUTH_JWT_SECRET ausente no ambiente do worker (infra/temporal/.env)",
    };
  }
  if (segredo.length < TAMANHO_MINIMO_DO_SEGREDO) {
    return {
      key: "auth",
      label: "Autenticacao",
      status: "down",
      detail: `AUTH_JWT_SECRET tem ${segredo.length} caracteres; a API exige ${TAMANHO_MINIMO_DO_SEGREDO} e recusa subir`,
    };
  }
  const medido = await medir("auth", "Autenticacao", () => existeAdministradorComSenha(db));
  if (medido.status === "down") {
    return {
      ...medido,
      detail:
        "nenhum org_admin ativo com senha definida — rode apps/api/scripts/f4-senha-do-master.ts",
    };
  }
  return medido;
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
    checarAutenticacao(db),
  ]);
  const servicos = [banco, orquestracao, autenticacao];
  const foraDoAr = servicos.filter((s) => s.status === "down");
  if (foraDoAr.length > 0) {
    logger.warn({ servicos: foraDoAr.map((s) => s.key) }, "heartbeat: servicos essenciais fora do ar");
  }
  return servicos;
}
