import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import type { Kysely } from "kysely";
import {
  DEFAULT_LINK_CONFIG,
  applyLinkEvent,
  probeAvailability,
  runReconciliation,
  validateLinkConfig,
  type LinkConfig,
  type LinkState,
  type ProbeClass,
  type Step,
} from "@cmiam/product-sdk";
import type { Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { CmiamAuditoria, type AlertaCmiam } from "../cmiam-login/cmiam-auditoria.js";
import { CmiamOidcService } from "../cmiam-login/cmiam-oidc.service.js";
import { readIntegrationMode } from "../cmiam-integration/integration-mode.js";
import { PgLinkStateStore } from "./cmiam-link-store.js";
import { comTravaDeSessao } from "./cmiam-session-lock.js";
import { CmiamSecurityFeedService } from "./cmiam-security-feed.service.js";

/** Doc 02 §3.3: a sonda roda a cada 10 s, com 2 s de timeout; o feed P05, a cada 30 s (§5). */
const PROBE_INTERVAL_MS = 10_000;
const PROBE_TIMEOUT_MS = 2_000;
const FEED_INTERVAL_MS = 30_000;
const ACTOR_SERVICE = "cmiam-contingency";

/**
 * Onde a reconciliação (P06, doc 02 §12) busca os itens de contingência que o CMIaM ainda não
 * confirmou (login por verificador, código usado, desligamento local...) e como os envia. O
 * provider real é `CmiamReconciliationService` (C-3, `iam_contingency_event`); sem pendência a volta
 * de `RECOVERING` à `NORMAL` acontece só com `reconcile([])`.
 */
export const CMIAM_RECONCILIATION_SOURCE = Symbol("CMIAM_RECONCILIATION_SOURCE");
export interface ReconciliationSource {
  pending(organizationId: string): Promise<readonly { itemRef: string }[]>;
  send(
    organizationId: string,
    batch: readonly { itemRef: string }[],
  ): Promise<ReadonlyMap<string, string | null>>;
  /** Pendência acima de 24 h (doc 02 §12): alerta o sino. Chamado a cada volta, em qualquer estado. */
  alertStale?(organizationId: string, agora: () => number): Promise<number>;
  /** Retorno ao normal: expira as liberações não usadas e derruba as sessões nascidas de liberação (F4, C6). */
  encerrarLiberacoes?(organizationId: string): Promise<{ expiradas: number; sessoes: number }>;
}
export const SEM_PENDENCIA_DE_RECONCILIACAO: ReconciliationSource = {
  pending: async () => [],
  send: async () => new Map(),
};

export interface ResultadoDaVolta {
  /** `false` quando a volta foi pulada (`pulou`) ou outro processo detém a trava. */
  executado: boolean;
  pulou?: "sem_configuracao" | "sem_sonda" | "modo_local" | "trava_ocupada";
  classe?: ProbeClass;
  /** Motivo técnico curto da sonda (`ok`, `ECONNREFUSED`, `assinatura`...). */
  motivo?: string;
  estado?: LinkState;
}

/** Lê o intervalo do ambiente: ausente = padrão; zero ou inválido = desligado. */
function intervaloDoAmbiente(nome: string, padrao: number): number {
  const bruto = process.env[nome];
  if (bruto === undefined) return padrao;
  const n = Number(bruto);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * F3 do CMIaM, C-1 — o SONDADOR e a máquina de estados da ligação (doc 02 §3.1 a §3.5).
 *
 * ## O que uma volta faz
 *  1. Sem configuração do login único, sem `CMIAM_PROBE_BASE_URL` ou com a integração em `local`:
 *     não faz nada (instalação que não usa o CMIaM não conversa com ele).
 *  2. Toma a trava de sessão `cmiam-link:<org>` no Postgres: um único executor, entre processos.
 *  3. `probeAvailability` do SDK (assinada, canal fixado por CA e pino, 2 s) → classe da tabela do
 *     doc 02 §3.2; caso não listado e pino errado são `anomaly`.
 *  4. `applyLinkEvent(store, {probe})`: a transição é o `reduce` do SDK, gravada em
 *     `iam_link_state` com a evidência e a auditoria, tudo na mesma transação.
 *  5. Em `RECOVERING`, `runReconciliation` — que SEMPRE reporta, inclusive `reconcile([])` quando
 *     não há pendência: sem esse evento `RECOVERING` nunca vira `NORMAL` (doc 02 §3.3).
 *  6. Alerta aos administradores nas entradas em `CONTINGENCY`, `ANOMALY`, `SERVICE_REFUSED` e na
 *     volta à `NORMAL`.
 *
 * Esta volta NÃO abre login nenhum: ela só mantém o estado. Quem decide o login é o leitor
 * `CmiamLinkStateService` (start) e, no bloco seguinte, o verificador.
 */
@Injectable()
export class CmiamLinkProberService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger("CmiamLinkProber");
  private timerSonda: NodeJS.Timeout | undefined;
  private timerFeed: NodeJS.Timeout | undefined;
  private sondaEmVoo = false;
  private feedEmVoo = false;
  private readonly linkConfig: LinkConfig;

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CmiamOidcService) private readonly oidc: CmiamOidcService,
    @Inject(CmiamSecurityFeedService) private readonly feed: CmiamSecurityFeedService,
    @Inject(CmiamAuditoria) private readonly auditoria: CmiamAuditoria,
    @Optional()
    @Inject(CMIAM_RECONCILIATION_SOURCE)
    private readonly fonte: ReconciliationSource = SEM_PENDENCIA_DE_RECONCILIACAO,
  ) {
    this.linkConfig = this.lerConfiguracaoDoLimiar();
  }

  /** Falhas de 6 a 60 e janela de 60 a 600 s (doc 02 §3.3); valor inválido volta ao padrão, com erro no log. */
  private lerConfiguracaoDoLimiar(): LinkConfig {
    const falhas = process.env.CMIAM_LINK_FAILURE_THRESHOLD;
    const janela = process.env.CMIAM_LINK_WINDOW_SECONDS;
    if (falhas === undefined && janela === undefined) return DEFAULT_LINK_CONFIG;
    try {
      return validateLinkConfig({
        failureThreshold:
          falhas === undefined ? DEFAULT_LINK_CONFIG.failureThreshold : Number(falhas),
        windowSeconds: janela === undefined ? DEFAULT_LINK_CONFIG.windowSeconds : Number(janela),
      });
    } catch {
      this.logger.error(
        "CMIAM_LINK_FAILURE_THRESHOLD/CMIAM_LINK_WINDOW_SECONDS fora do intervalo (6 a 60 falhas, 60 a 600 s): usando 12 falhas e 120 s",
      );
      return DEFAULT_LINK_CONFIG;
    }
  }

  onApplicationBootstrap(): void {
    let cfg;
    try {
      cfg = this.oidc.config();
    } catch {
      return; // configuração parcial: o `CmiamOidcService` já a registra
    }
    if (!cfg) return;
    if (!cfg.probeBaseUrl) {
      this.logger.warn(
        "CMIAM_PROBE_BASE_URL ausente: o sondador não roda e a contingência não abre sozinha",
      );
    } else {
      const cada = intervaloDoAmbiente("CMIAM_PROBE_INTERVAL_MS", PROBE_INTERVAL_MS);
      if (cada > 0) {
        this.timerSonda = setInterval(() => void this.voltaDaSonda(), cada);
        this.timerSonda.unref();
      }
    }
    const feed = intervaloDoAmbiente("CMIAM_FEED_INTERVAL_MS", FEED_INTERVAL_MS);
    if (feed > 0) {
      this.timerFeed = setInterval(() => void this.voltaDoFeed(), feed);
      this.timerFeed.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timerSonda) clearInterval(this.timerSonda);
    if (this.timerFeed) clearInterval(this.timerFeed);
  }

  private async voltaDaSonda(): Promise<void> {
    if (this.sondaEmVoo) return;
    this.sondaEmVoo = true;
    try {
      await this.sondar();
    } catch (erro) {
      this.logger.error(`falha na volta da sonda: ${erro instanceof Error ? erro.name : "erro"}`);
    } finally {
      this.sondaEmVoo = false;
    }
  }

  private async voltaDoFeed(): Promise<void> {
    if (this.feedEmVoo) return;
    this.feedEmVoo = true;
    try {
      const org = this.oidc.organizacao();
      if (org && (await readIntegrationMode(this.db, org)) !== "local") await this.feed.drenar(org);
    } catch (erro) {
      this.logger.error(`falha na volta do feed: ${erro instanceof Error ? erro.name : "erro"}`);
    } finally {
      this.feedEmVoo = false;
    }
  }

  /** Uma volta da sonda. Público para o teste dirigir o relógio e para um eventual disparo manual. */
  async sondar(agora: () => number = Date.now): Promise<ResultadoDaVolta> {
    const org = this.oidc.organizacao();
    const cfg = this.oidc.config();
    const client = this.oidc.client();
    if (!org || !cfg || !client) return { executado: false, pulou: "sem_configuracao" };
    if (!cfg.probeBaseUrl) return { executado: false, pulou: "sem_sonda" };
    if ((await readIntegrationMode(this.db, org)) === "local") {
      return { executado: false, pulou: "modo_local" };
    }

    const volta = await comTravaDeSessao(this.db, `cmiam-link:${org}`, async () => {
      const inicio = performance.now();
      const obs = await probeAvailability(client, cfg.probeBaseUrl!, {
        timeoutMs: PROBE_TIMEOUT_MS,
      });
      const duracaoMs = performance.now() - inicio;

      const doProbe = new PgLinkStateStore(this.db, org, {
        actorService: ACTOR_SERVICE,
        observacao: { cls: obs.cls, motivo: obs.reason, duracaoMs },
      });
      let step = await applyLinkEvent(
        doProbe,
        { kind: "probe", at: agora(), cls: obs.cls },
        this.linkConfig,
      );
      await this.aposAsTransicoes(org, step);

      // Doc 02 §12: com a licença suspensa a sonda responde e P06 continua permitida, então o
      // produto reconcilia em ciclo sem esperar o fim da suspensão (o estado não muda por isso).
      if (step.snapshot.state === "RECOVERING" || step.snapshot.state === "SERVICE_REFUSED") {
        step = await this.reconciliar(org, agora);
      }
      await this.alertarPendenciaAntiga(org, agora);
      return { classe: obs.cls, motivo: obs.reason, estado: step.snapshot.state };
    });
    return volta.executado
      ? { executado: true, ...volta.valor }
      : { executado: false, pulou: "trava_ocupada" };
  }

  /**
   * Uma passagem por `RECOVERING` (doc 02 §3.3 e §12). `runReconciliation` do SDK manda os
   * pendentes em lotes de até 200 e SEMPRE reporta o evento de reconciliação, inclusive com lista
   * vazia: é esse `reconcile([])` que deixa `RECOVERING` sair para `NORMAL` depois de 3 sondas
   * `available`.
   */
  async reconciliar(org: string, agora: () => number = Date.now): Promise<Step> {
    const armazem = new PgLinkStateStore(this.db, org, { actorService: ACTOR_SERVICE });
    const step = await runReconciliation({
      pending: () => this.fonte.pending(org),
      send: (lote) => this.fonte.send(org, lote),
      report: (evento) => applyLinkEvent(armazem, evento, this.linkConfig),
      now: agora,
    });
    await this.aposAsTransicoes(org, step);
    return step;
  }

  /** Pendência de reconciliação acima de 24 h vira alerta no sino; falha aqui nunca derruba a volta. */
  private async alertarPendenciaAntiga(org: string, agora: () => number): Promise<void> {
    try {
      await this.fonte.alertStale?.(org, agora);
    } catch (erro) {
      this.logger.error(
        `falha ao checar a pendência de reconciliação: ${erro instanceof Error ? erro.name : "erro"}`,
      );
    }
  }

  private async aposAsTransicoes(org: string, step: Step): Promise<void> {
    for (const t of step.transitions) {
      this.logger.log(
        `contingency.state_changed ${t.from} -> ${t.to} (${t.cause}, falhas=${t.failures})`,
      );
      const alerta = alertaDaEntrada(t.from, t.to, org);
      if (alerta) await this.auditoria.alertar(org, alerta);
    }
    // Doc 02 §12, passo 1: na primeira resposta `available` as liberações não usadas expiram e as
    // sessões nascidas de liberação são revogadas. Os efeitos vêm do SDK, depois do commit do estado.
    if (
      step.effects.includes("expire_unused_grants") ||
      step.effects.includes("revoke_grant_sessions")
    ) {
      const r = await this.fonte.encerrarLiberacoes?.(org);
      if (r)
        this.logger.log(`contingency.grants_closed: expiradas=${r.expiradas} sessoes=${r.sessoes}`);
    }
  }
}

/** O texto do alerta de cada entrada de estado. Só nomes de estado e códigos: nunca dado de pessoa. */
function alertaDaEntrada(de: LinkState, para: LinkState, org: string): AlertaCmiam | null {
  const base = { sourceTable: "iam_link_state", sourceId: org } as const;
  switch (para) {
    case "CONTINGENCY":
      return {
        ...base,
        title: "Login único em contingência",
        body: "O CMIaM ficou indisponível: o login por contingência está aberto, com limites. O login pelo CMIaM não é oferecido.",
      };
    case "ANOMALY":
      return {
        ...base,
        title: "Anomalia na ligação com o CMIaM",
        body: "A sonda recebeu uma resposta fora do esperado (TLS, pino, assinatura ou contrato). A contingência fica FECHADA até 3 respostas válidas ou declaração manual no servidor (cmiam-contingency declare).",
      };
    case "SERVICE_REFUSED":
      return {
        ...base,
        title: "Licença do CMIaM suspensa",
        body: "O CMIaM informou licença suspensa. O login pelo CMIaM não é oferecido e o login por contingência está aberto, com limites.",
      };
    case "NORMAL":
      return de === "RECOVERING"
        ? {
            ...base,
            title: "Ligação com o CMIaM restabelecida",
            body: "A ligação voltou e a reconciliação foi concluída. O login pelo CMIaM voltou a ser oferecido.",
          }
        : null;
    default:
      return null;
  }
}
