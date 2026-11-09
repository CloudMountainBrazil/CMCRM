import os from "node:os";
import { statfsSync } from "node:fs";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { sql } from "kysely";
import { getAppVersion } from "./appVersion.js";

/**
 * Fase 3 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md`, item 1 (ADR 0013 §2.1) — o
 * `system_info` inteiro e o `config_snapshot`.
 *
 * Até aqui o heartbeat mandava três dos oito campos que o contrato aceita (`node_version`,
 * `app_version`, `app_git_sha`), e a tela de instalações do CMSaaS mostrava traço no lugar de
 * plataforma, núcleos, carga e memória.
 */

/**
 * INT-018 (QA E2E 08/11/2026): o heartbeat anunciava "a cada 30 minutos" escrito à mão em
 * três lugares (CMCRM, CMSaaS, PreSales) — nenhum derivava do intervalo REAL do Schedule que
 * de fato dispara o heartbeat. Fonte única com `ensure-heartbeat-schedule.ts` (mesma variável
 * de ambiente, mesmo default 1800s/30min, ADR 0011 §6): se alguém mudar
 * `CMSAAS_HEARTBEAT_INTERVAL_SECONDS` para rodar o e2e mais rápido, o número enviado no corpo
 * do heartbeat muda junto, em vez de continuar anunciando um intervalo que não é mais real.
 */
export function intervaloRealDoHeartbeatSegundos(): number {
  const configurado = Number(process.env.CMSAAS_HEARTBEAT_INTERVAL_SECONDS);
  return Number.isFinite(configurado) && configurado > 0 ? configurado : 1800;
}

export interface SystemInfoCompleto {
  os_platform: string;
  cpu_cores: number;
  cpu_load_percent: number;
  total_memory_mb: number;
  memory_used_mb: number;
  /** INT-018 — intervalo REAL do Schedule que dispara este heartbeat, nunca escrito à mão. */
  heartbeat_interval_s: number;
  // F12 — opcionais, ao contrário dos de memória, porque a coleta pode não ter resposta: um
  // sistema de arquivos que recuse `statfs` devolve heartbeat sem estes dois campos, e o CMSaaS
  // grava a leitura assim mesmo, com nulo no disco. Um heartbeat que falhasse por causa do disco
  // trocaria uma métrica ausente por uma instalação que some do painel.
  disk_total_mb?: number;
  disk_used_mb?: number;
  node_version: string;
  app_version: string;
  app_git_sha?: string;
}

/**
 * O disco do sistema de arquivos onde esta instalação roda.
 *
 * QUAL sistema de arquivos: o de `process.cwd()`, e não o de `/`. É onde a aplicação está
 * instalada e escreve, que é o disco cujo enchimento derruba a instalação — em implantação
 * containerizada, `/` pode ser um overlay somente-leitura da imagem, que nunca enche e cujo
 * número não diria nada. O PreSales mede pelo mesmo critério, e isso é requisito, não
 * coincidência: os dois números caem nos mesmos medidores da tela do CMSaaS, e critérios
 * diferentes fariam duas frotas incomparáveis parecerem comparáveis.
 *
 * "Usado" é `blocks - bfree`, o mesmo que o `df` chama de Used — inclui os blocos reservados ao
 * root, que `bavail` desconta. A alternativa (`blocks - bavail`) daria um número maior que o do
 * `df` e ninguém conseguiria conferir a tela contra o terminal.
 *
 * `statfsSync` é nativo desde o Node 18.15 e não traz dependência nenhuma. Falhar aqui é
 * silencioso de propósito: sem disco, o heartbeat sai completo em tudo o mais.
 */
function coletarDisco(): { disk_total_mb?: number; disk_used_mb?: number } {
  try {
    const fs = statfsSync(process.cwd());
    const tamanhoDoBloco = Number(fs.bsize);
    const totalBytes = Number(fs.blocks) * tamanhoDoBloco;
    const usadoBytes = (Number(fs.blocks) - Number(fs.bfree)) * tamanhoDoBloco;
    if (!Number.isFinite(totalBytes) || totalBytes <= 0) return {};
    return {
      disk_total_mb: Math.round(totalBytes / (1024 * 1024)),
      // O teto em zero cobre o caso de `bfree` maior que `blocks`, que sistemas de arquivos de
      // rede chegam a reportar: um "usado" negativo viraria barra invertida na tela.
      disk_used_mb: Math.max(0, Math.round(usadoBytes / (1024 * 1024))),
    };
  } catch {
    return {};
  }
}

/**
 * `cpu_load_percent` é a média de carga de 1 minuto dividida pelos núcleos. Não é "% de CPU
 * ocupada" — média de carga conta processo esperando I/O também —, e o PreSales calcula igual,
 * com a mesma ressalva escrita no código dele. Serve para tendência de frota, que é o que a tela
 * do CMSaaS faz com o número; medir ocupação de verdade exigiria janela de amostragem, e o
 * heartbeat roda de 30 em 30 minutos.
 *
 * Os dois lados calculando igual é requisito, não coincidência: os números caem no mesmo gráfico.
 */
export function coletarSystemInfo(): SystemInfoCompleto {
  const totalMemoryMb = Math.round(os.totalmem() / (1024 * 1024));
  const memoryUsedMb = Math.round((os.totalmem() - os.freemem()) / (1024 * 1024));
  const cores = os.cpus().length || 1;
  const cargaUmMinuto = os.loadavg()[0] ?? 0;
  const cpuLoadPercent = Math.min(100, Math.round((cargaUmMinuto / cores) * 100));
  const versao = getAppVersion();

  return {
    os_platform: `${os.platform()} ${os.release()}`,
    cpu_cores: cores,
    cpu_load_percent: cpuLoadPercent,
    total_memory_mb: totalMemoryMb,
    memory_used_mb: memoryUsedMb,
    heartbeat_interval_s: intervaloRealDoHeartbeatSegundos(),
    ...coletarDisco(),
    node_version: process.version,
    app_version: versao.version,
    app_git_sha: process.env.APP_GIT_SHA ?? versao.gitSha ?? undefined,
  };
}

/**
 * ## `config_snapshot`: lista de permissão, nunca lista de proibição
 *
 * O PreSales monta o dele removendo o que termina em `_encrypted`. Isso funciona lá porque a
 * configuração dele vive numa tabela só, com uma convenção de nome que o próprio repositório
 * mantém. Aqui a montagem é por **lista de permissão**: cada campo abaixo foi escolhido, e um
 * campo novo em `platform_settings` **não** entra sozinho no próximo heartbeat.
 *
 * A diferença importa na direção em que os dois erram. Uma lista de proibição erra deixando passar
 * o que ninguém previu — basta alguém acrescentar `smtp_password` sem o sufixo combinado. Uma
 * lista de permissão erra deixando de mandar algo útil, que é um defeito que aparece quando
 * alguém procura o campo e não o encontra, não quando um segredo já saiu da máquina.
 *
 * `schema_version` é a última migration aplicada. É o campo que responde "o banco desta instalação
 * está na versão que eu acho que está?" sem depender de ninguém ter atualizado nada à mão — a
 * pergunta que a Fase 5 vai fazer o tempo todo.
 */
export async function coletarConfigSnapshot(db: Kysely<Database>): Promise<Record<string, unknown>> {
  // `allSettled`, não `all`. Medido no primeiro heartbeat real desta fase: `cmcrm_app` não tinha
  // `select` em `kysely_migration`, a promessa do meio rejeitou, e o `Promise.all` derrubou as
  // outras duas junto — o CMSaaS recebeu heartbeat com logs, laudo e saúde, e ZERO
  // `config_backups`, por causa de uma consulta acessória. Três perguntas independentes não devem
  // ter um destino comum; o que uma não conseguir responder vira `null` no snapshot, com as
  // outras duas intactas.
  const [settings, ultimaMigration, status] = await Promise.allSettled([
    db
      .selectFrom("platform_settings")
      .select([
        "rate_limit_enabled",
        "rate_limit_window_seconds",
        "rate_limit_max_requests",
        "rate_limit_heavy_max_requests",
        "rate_limit_heavy_window_seconds",
        "upload_max_bytes_ceiling",
      ])
      .executeTakeFirst(),
    sql<{ name: string; total: number }>`
      select max(name) as name, count(*)::int as total from kysely_migration
    `.execute(db),
    db.selectFrom("platform_installation_status").select(["modules", "installation_id"]).where("id", "=", "singleton").executeTakeFirst(),
  ]);

  const valor = <T>(r: PromiseSettledResult<T>): T | null => (r.status === "fulfilled" ? r.value : null);
  const migration = valor(ultimaMigration)?.rows[0];
  const configuracao = valor(settings);
  const instalacao = valor(status);

  return {
    platform_settings: configuracao ?? null,
    schema_version: migration ? { ultima_migration: migration.name, migrations_aplicadas: migration.total } : null,
    runtime: {
      // Sem valor de credencial nenhum: o endereço do CMSaaS é público para quem já está falando
      // com ele, e é o que permite ver, do lado de lá, uma instalação apontada para o lugar errado.
      cmsaas_base_url: process.env.CMSAAS_BASE_URL ?? null,
      node_env: process.env.NODE_ENV ?? null,
      log_level: process.env.LOG_LEVEL ?? null,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      otel_habilitado: process.env.OTEL_SDK_DISABLED !== "true",
    },
    instalacao: {
      installation_id: instalacao?.installation_id ?? null,
      modulos: instalacao?.modules ?? null,
    },
  };
}
