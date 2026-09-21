import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { logger } from "../observability/logger.js";
import { coletarLogsRecentes, type ColetaDeLogs, type LogParaHeartbeat } from "./logs-collector.js";
import { rodarScanDeVulnerabilidade, type LaudoDeVulnerabilidade } from "./vulnerability-scan.js";
import { coletarConfigSnapshot, coletarSystemInfo } from "./system-info.js";
import type { HeartbeatRequest } from "./cmsaas-client.js";
import { catalogoDeTarefasDeIa } from "./catalogo-de-tarefas.js";
import { coletarStatusDosServicos } from "./services-check.js";

/**
 * Fase 3 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md`, item 1 — a montagem do corpo do
 * heartbeat, tirada de dentro da Activity pelo mesmo motivo que `heartbeat-inbox.ts` foi na Fase
 * 2: a prova desta fase inclui "o mapeamento está certo", e uma função que faz `fetch` real no
 * meio não é testável sem rede.
 *
 * ## Nenhuma coleta pode derrubar o heartbeat
 *
 * As três coletas (log, vulnerabilidade, configuração) são **observabilidade**. O heartbeat é o
 * que carrega licença, bloqueio e vigência de contrato — se o Loki cair, ou o registro do pnpm
 * ficar lento, a instalação não pode perder a licença por causa disso. Cada coleta falha para
 * dentro, devolvendo o motivo, e o corpo sai com o que deu para coletar.
 *
 * O inverso também é escrito de propósito: falhar em silêncio seria pior. O motivo volta no
 * resultado, é registrado em log estruturado e cabe na tela da Subscrição.
 */

export interface PayloadDoHeartbeat {
  body: HeartbeatRequest;
  /** Fim da janela de log coberta. Vira cursor **depois** de o CMSaaS aceitar. */
  janelaAte: Date;
  logsEnviados: number;
  logsGraves: number;
  logsErro?: string;
  scanErro?: string;
  scanDoCache: boolean;
  findingsEnviados: number;
}

/** Uma volta do relógio. A árvore de dependências só muda em deploy. */
const TTL_DO_SCAN_MS = 24 * 60 * 60 * 1000;

const AQUI = dirname(fileURLToPath(import.meta.url));

/**
 * A raiz do workspace pnpm, que é onde `pnpm audit` tem lockfile para auditar. O worker é iniciado
 * de `infra/temporal/`, um pacote do workspace: rodar o audit ali auditaria nada.
 *
 * Subir procurando o `pnpm-workspace.yaml` em vez de contar `../` fixos: a contagem quebra em
 * silêncio no dia em que este arquivo mudar de pasta, e o sintoma seria um laudo vazio que parece
 * uma árvore de dependências limpa. `CMSAAS_AUDIT_CWD` existe como escotilha para quem rodar o
 * worker fora de um checkout — mesma razão do `APP_VERSION_OVERRIDE` em `appVersion.ts`.
 */
export function raizDoWorkspace(): string {
  const doAmbiente = process.env.CMSAAS_AUDIT_CWD?.trim();
  if (doAmbiente) return resolve(doAmbiente);

  let atual = AQUI;
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(join(atual, "pnpm-workspace.yaml"))) return atual;
    const pai = dirname(atual);
    if (pai === atual) break;
    atual = pai;
  }
  return process.cwd();
}

interface LinhaDeEstado {
  last_log_sync_at: Date | null;
  vuln_scan_json: unknown;
  vuln_scan_at: Date | null;
}

async function lerEstado(db: Kysely<Database>): Promise<LinhaDeEstado | undefined> {
  return db
    .selectFrom("platform_installation_status")
    .select(["last_log_sync_at", "vuln_scan_json", "vuln_scan_at"])
    .where("id", "=", "singleton")
    .executeTakeFirst();
}

/**
 * Executa `pnpm audit` no máximo uma vez por dia, e reaproveita o laudo no resto. O cache mora no
 * banco (migration 0071) porque o CMCRM não tem Redis próprio — ver o comentário da migration.
 */
async function laudoComCache(
  db: Kysely<Database>,
  estado: LinhaDeEstado | undefined,
  agora: Date,
): Promise<{ laudo: LaudoDeVulnerabilidade | null; doCache: boolean; erro?: string }> {
  const feitoEm = estado?.vuln_scan_at ? new Date(estado.vuln_scan_at).getTime() : 0;
  const aindaVale = feitoEm > 0 && agora.getTime() - feitoEm < TTL_DO_SCAN_MS;

  if (aindaVale && estado?.vuln_scan_json) {
    const bruto = estado.vuln_scan_json;
    const laudo = (typeof bruto === "string" ? JSON.parse(bruto) : bruto) as LaudoDeVulnerabilidade;
    return { laudo, doCache: true };
  }

  try {
    const laudo = await rodarScanDeVulnerabilidade({ cwd: raizDoWorkspace() });
    if (laudo) {
      await db
        .updateTable("platform_installation_status")
        .set({ vuln_scan_json: JSON.stringify(laudo), vuln_scan_at: agora.toISOString() })
        .where("id", "=", "singleton")
        .execute();
    }
    return { laudo, doCache: false };
  } catch (erro) {
    return {
      laudo: null,
      doCache: false,
      erro: `scan de vulnerabilidade falhou: ${erro instanceof Error ? erro.message : String(erro)}`,
    };
  }
}

export interface OpcoesDoPayload {
  agora?: Date;
  lokiUrl?: string;
  /** Injetável no teste. Sem isto, montar o payload exigiria um Loki de pé. */
  fetchImpl?: typeof fetch;
}

export async function montarPayloadDoHeartbeat(db: Kysely<Database>, opts: OpcoesDoPayload = {}): Promise<PayloadDoHeartbeat> {
  const agora = opts.agora ?? new Date();
  const estado = await lerEstado(db);

  // O instalador do cliente não entrega Loki (`docker-compose.install.yml` sobe 7 serviços e
  // nenhum deles é Loki): o antigo padrão `LOKI_PADRAO` fazia toda instalação tentar, falhar e
  // avisar a cada heartbeat, para sempre — ruído permanente num produto saudável. Sem endereço
  // configurado a coleta é pulada em silêncio: recurso nunca contratado não é erro.
  const lokiUrl = opts.lokiUrl ?? process.env.CMCRM_LOKI_URL;
  const coleta: ColetaDeLogs = lokiUrl
    ? await coletarLogsRecentes({
        lokiUrl,
        desde: estado?.last_log_sync_at ? new Date(estado.last_log_sync_at) : null,
        agora,
        fetchImpl: opts.fetchImpl,
      })
    : { logs: [], ate: agora, graves: 0, rotina: 0 };
  if (lokiUrl && coleta.erro) logger.warn({ erro: coleta.erro }, "heartbeat: coleta de logs falhou; o heartbeat segue sem logs");

  const scan = await laudoComCache(db, estado, agora);
  if (scan.erro) logger.warn({ erro: scan.erro }, "heartbeat: scan de vulnerabilidade falhou; o heartbeat segue sem laudo");

  let configSnapshot: Record<string, unknown> | undefined;
  try {
    configSnapshot = await coletarConfigSnapshot(db);
  } catch (erro) {
    // Mensagem em texto, e não só `{ err }`: no primeiro heartbeat real desta fase o log saiu
    // sem nenhuma pista do motivo, e a causa (`permission denied for table kysely_migration`)
    // teve de ser reproduzida à mão contra o banco.
    logger.warn(
      { erro: erro instanceof Error ? erro.message : String(erro) },
      "heartbeat: config_snapshot falhou; o heartbeat segue sem ele",
    );
  }

  // Os checks não podem derrubar o heartbeat: o Temporal fora do ar não pode fazer a instalação
  // SUMIR do painel, que é justamente quando se quer olhar para ela. `coletarStatusDosServicos`
  // já converte cada falha em status, e este catch cobre um erro fora dele.
  let servicos: HeartbeatRequest["services"];
  try {
    servicos = await coletarStatusDosServicos(db);
  } catch (erro) {
    logger.warn(
      { erro: erro instanceof Error ? erro.message : String(erro) },
      "heartbeat: checagem de servicos falhou inteira; o heartbeat segue sem ela",
    );
  }

  const body: HeartbeatRequest = {
    system_info: coletarSystemInfo(),
    logs: coleta.logs as unknown as Record<string, unknown>[],
    // Fase 4, item 1 (ADR 0013 §2.6) — enviado em TODO heartbeat, não só no primeiro: é barato
    // (upsert de 14 linhas) e autocorretivo — se o catálogo do CMSaaS um dia divergir do real
    // por qualquer motivo, o próximo heartbeat conserta sozinho.
    ai_task_catalog: catalogoDeTarefasDeIa(),
  };
  if (scan.laudo) body.vulnerabilities = scan.laudo;
  if (configSnapshot) body.config_snapshot = configSnapshot;
  // Só entra quando a coleta produziu algo: mandar `undefined` a cada batida apagaria, do lado
  // do CMSaaS, o último estado conhecido desta instalação.
  if (servicos) body.services = servicos;

  return {
    body,
    janelaAte: coleta.ate,
    logsEnviados: coleta.logs.length,
    logsGraves: coleta.graves,
    logsErro: coleta.erro,
    scanErro: scan.erro,
    scanDoCache: scan.doCache,
    findingsEnviados: scan.laudo?.findings.length ?? 0,
  };
}

/**
 * Avança o cursor de log. Chamado **só** depois de o CMSaaS ter aceitado o heartbeat: um envio que
 * falhou não cobriu janela nenhuma, e avançar aqui apagaria aqueles logs para sempre — a mesma
 * classe de erro de marcar uma mensagem como lida antes de abri-la.
 */
export async function confirmarJanelaDeLogs(db: Kysely<Database>, ate: Date): Promise<void> {
  await db
    .updateTable("platform_installation_status")
    .set({ last_log_sync_at: ate.toISOString() })
    .where("id", "=", "singleton")
    .execute();
}

/** Invalida o cache do laudo, para que a próxima montagem execute `pnpm audit` de verdade. */
export async function invalidarCacheDoScan(db: Kysely<Database>): Promise<void> {
  await db.updateTable("platform_installation_status").set({ vuln_scan_at: null }).where("id", "=", "singleton").execute();
}

/**
 * Recua o cursor de log para uma janela ampla. É o que `force_log_collection` precisa: sem isso o
 * comando devolveria os poucos minutos desde o último heartbeat — tecnicamente uma coleta, na
 * prática nada. Quem pede coleta forçada quer o histórico recente de volta.
 */
export async function recuarCursorDeLogs(db: Kysely<Database>, ate: Date): Promise<void> {
  await db
    .updateTable("platform_installation_status")
    .set({ last_log_sync_at: ate.toISOString() })
    .where("id", "=", "singleton")
    .execute();
}

export type { LogParaHeartbeat };
