import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { logger } from "../observability/logger.js";
import { coletarLogsRecentes, type LogParaHeartbeat } from "./logs-collector.js";
import { rodarScanDeVulnerabilidade, type LaudoDeVulnerabilidade } from "./vulnerability-scan.js";
import { coletarConfigSnapshot, coletarSystemInfo, intervaloRealDoHeartbeatSegundos } from "./system-info.js";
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
  /** Loki não configurado (estado esperado da stack dedicada): não é erro. */
  logsAviso?: string;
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
  block_mode: string | null;
  modules: unknown;
  license_status: string | null;
  license_verified: boolean;
  license_valid_until: Date | null;
  license_verified_at: Date | null;
}

async function lerEstado(db: Kysely<Database>): Promise<LinhaDeEstado | undefined> {
  return db
    .selectFrom("platform_installation_status")
    .select([
      "last_log_sync_at",
      "vuln_scan_json",
      "vuln_scan_at",
      "block_mode",
      "modules",
      "license_status",
      "license_verified",
      "license_valid_until",
      "license_verified_at",
    ])
    .where("id", "=", "singleton")
    .executeTakeFirst();
}

/**
 * U-INT-03-cmcrm (QA E2E 08/11/2026, INT-025) — monta `applied_license` a partir do que está
 * EM VIGOR nesta instalação, não do literal gravado cru (mesmo critério de
 * `deriveLicenseStatus`/`getEffectiveBlockMode`, D-LICENCA-FONTE). Sem linha nenhuma (primeiro
 * heartbeat desta instalação) é o mesmo que "nunca verificou": tudo cai no ramo `!verified`.
 *
 * `verified_at` (migration 0095, lacuna resolvida): vem de `license_verified_at`, gravada por
 * `runCmsaasHeartbeat` (activities.ts) SÓ quando a verificação de assinatura daquele heartbeat
 * teve sucesso — nunca de `last_heartbeat_at`, que avança em toda tentativa, verificada ou não.
 */
export function montarLicencaAplicada(
  estado: LinhaDeEstado | undefined,
): NonNullable<HeartbeatRequest["applied_license"]> {
  // O mesmo critério de `getEffectiveBlockMode`: o bloqueio gravado vale até uma licença mais nova.
  const blockMode =
    estado?.block_mode === "read_only" || estado?.block_mode === "full_lockout" ? estado.block_mode : null;
  if (estado?.license_verified !== true) {
    return { verified: false, status: "unverified", block_mode: blockMode, modules: [], valid_until: null, verified_at: null };
  }

  const validUntil = estado.license_valid_until ? new Date(estado.license_valid_until) : null;
  const vencida = validUntil !== null && validUntil.getTime() < Date.now();
  let status: "active" | "suspended" | "expired" = "active";
  if (vencida) status = "expired";
  else if (estado.license_status === "suspended") status = "suspended";

  return {
    verified: true,
    status,
    block_mode: blockMode,
    modules: (estado.modules as string[] | null) ?? [],
    valid_until: validUntil ? validUntil.toISOString() : null,
    verified_at: estado.license_verified_at ? new Date(estado.license_verified_at).toISOString() : null,
  };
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

  const coleta = await coletarLogsRecentes({
    lokiUrl: opts.lokiUrl ?? process.env.CMCRM_LOKI_URL,
    desde: estado?.last_log_sync_at ? new Date(estado.last_log_sync_at) : null,
    agora,
    fetchImpl: opts.fetchImpl,
  });
  if (coleta.erro) logger.warn({ erro: coleta.erro }, "heartbeat: coleta de logs falhou; o heartbeat segue sem logs");
  if (coleta.aviso) logger.debug({ aviso: coleta.aviso }, "heartbeat: logs não coletados");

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
    // B-F4-004 (QA F4, 11/11/2026): o contrato do CMSaaS lê heartbeat_interval_s NO TOPO do corpo
    // (heartbeat.ts:45 de lá: inteiro em segundos, 60–86400, fora disso é descartado sem erro) — é
    // assim que o PreSales manda. O aninhado em system_info fica por compatibilidade; o valor é o
    // mesmo, da mesma função.
    heartbeat_interval_s: intervaloRealDoHeartbeatSegundos(),
    logs: coleta.logs as unknown as Record<string, unknown>[],
    // Fase 4, item 1 (ADR 0013 §2.6) — enviado em TODO heartbeat, não só no primeiro: é barato
    // (upsert de 14 linhas) e autocorretivo — se o catálogo do CMSaaS um dia divergir do real
    // por qualquer motivo, o próximo heartbeat conserta sozinho.
    ai_task_catalog: catalogoDeTarefasDeIa(),
    // U-INT-03-cmcrm (INT-025) — o que esta instalação tem APLICADO agora, a partir do último
    // heartbeat cuja assinatura verificou (nunca do que este heartbeat está prestes a receber:
    // seria circular, a resposta ainda não chegou). O CMSaaS confronta contra o que ELE ordenou.
    applied_license: montarLicencaAplicada(estado),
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
    logsAviso: coleta.aviso,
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
 *
 * Mesmo UPDATE de `confirmarJanelaDeLogs` — nomes e docblocks diferentes de propósito (cada
 * chamador tem um motivo distinto para mover o cursor), por isso delega em vez de duplicar.
 */
export async function recuarCursorDeLogs(db: Kysely<Database>, ate: Date): Promise<void> {
  await confirmarJanelaDeLogs(db, ate);
}

export type { LogParaHeartbeat };
