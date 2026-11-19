import { randomInt } from "node:crypto";
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { OidcClient, pinnedFetch, validJwks, type Jwk } from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import type { CmiamJwksInvalidation } from "../cmiam-integration/cmiam-jwks-invalidation.js";
import { readIntegrationMode } from "../cmiam-integration/integration-mode.js";
import {
  CMIAM_LOGIN_CONFIG,
  organizacaoLigada,
  type CmiamLoginConfig,
  type CmiamLoginConfigLoader,
} from "./cmiam-login.config.js";

/** Timeout total das chamadas ao CMIaM pelo canal privado (doc 01 §6: `/oidc/token` 5 s). */
const TIMEOUT_TOTAL_MS = 5_000;
/** Atualização periódica do JWKS: 10 min com variação de 10% (doc 01 §6). */
const JWKS_PERIODO_MS = 10 * 60_000;

/**
 * F3 do CMIaM, M3-1 — o `OidcClient` do SDK ligado ao ambiente, ao banco e ao aviso R18.
 *
 * Três responsabilidades, todas finas:
 *  1. montar UM `OidcClient` por processo (lazy), com `pinnedFetch` (CA + pino SPKI), `private_key_jwt`
 *     e o JWKS persistido em `iam_jwks_cache`;
 *  2. ser o gancho `CMIAM_JWKS_INVALIDATION` de R18 `jwks_changed`: o aviso nunca traz chave, então
 *     "invalidar" é buscar o JWKS de novo pelo canal fixado e, SE a resposta for válida, trocar o
 *     cache (resposta inválida é descartada pelo SDK e o cache fica como estava);
 *  3. manter a atualização periódica enquanto a organização está em `managed`.
 *
 * Nada aqui verifica prova: isso é `validateProof`, chamado pelo `CmiamLoginService`.
 */
@Injectable()
export class CmiamOidcService implements CmiamJwksInvalidation, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger("CmiamOidc");
  private montado: { cfg: CmiamLoginConfig; client: OidcClient } | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CMIAM_LOGIN_CONFIG) private readonly carregar: CmiamLoginConfigLoader,
  ) {}

  /** `null` = login único não configurado. Configuração parcial lança (sem valores no texto). */
  config(): CmiamLoginConfig | null {
    return this.montar()?.cfg ?? null;
  }

  client(): OidcClient | null {
    return this.montar()?.client ?? null;
  }

  /** Organização ligada à integração, mesmo com a configuração incompleta. */
  organizacao(): string | null {
    try {
      return this.carregar()?.boundOrg ?? organizacaoLigada();
    } catch {
      return organizacaoLigada();
    }
  }

  private montar(): { cfg: CmiamLoginConfig; client: OidcClient } | null {
    if (this.montado) return this.montado;
    const cfg = this.carregar();
    if (!cfg) return null;
    const fetchImpl =
      cfg.fetchImpl ??
      comPrazo(pinnedFetch({ caPem: cfg.caPem, pins: cfg.pins }), TIMEOUT_TOTAL_MS);
    const client = new OidcClient({
      issuer: cfg.issuer,
      baseUrl: cfg.baseUrl,
      ...(cfg.authorizationEndpoint ? { authorizationEndpoint: cfg.authorizationEndpoint } : {}),
      clientId: cfg.clientId,
      redirectUri: cfg.redirectUri,
      boundOrg: cfg.boundOrg,
      keys: [cfg.clientKey],
      includeKid: true,
      contractVersions: ["1"],
      jwksStore: this.armazem(cfg.boundOrg),
      fetchImpl,
      ...(cfg.now ? { now: cfg.now } : {}),
    });
    this.montado = { cfg, client };
    return this.montado;
  }

  /** `iam_jwks_cache`: uma linha por organização, só chaves públicas. */
  private armazem(organizationId: string) {
    return {
      load: async (): Promise<Jwk[] | undefined> => {
        const linha = await withTenant(this.db, { organizationId }, (trx) =>
          trx
            .selectFrom("iam_jwks_cache")
            .select("jwks")
            .where("organization_id", "=", organizationId)
            .executeTakeFirst(),
        );
        // O valor gravado já passou por `validJwks`; relê pelo mesmo crivo (o banco é dado de fora).
        return linha ? validJwks(linha.jwks) : undefined;
      },
      save: async (keys: Jwk[]): Promise<void> => {
        const jwks = JSON.stringify({ keys });
        await withTenant(this.db, { organizationId }, (trx) =>
          trx
            .insertInto("iam_jwks_cache")
            .values({ organization_id: organizationId, jwks })
            .onConflict((oc) =>
              oc.column("organization_id").doUpdateSet({ jwks, fetched_at: sql<string>`now()` }),
            )
            .execute(),
        );
      },
    };
  }

  /**
   * R18 `jwks_changed`. Roda em segundo plano: falha só vai ao log e o cache continua como estava.
   * Organização que não é a ligada a esta instalação é ignorada (o aviso não carrega chave, então
   * ignorar só atrasa a busca; a atualização periódica converge em até 10 min).
   */
  async invalidate(organizationId: string): Promise<void> {
    try {
      const montado = this.montar();
      if (!montado || montado.cfg.boundOrg !== organizationId) return;
      const trocou = await montado.client.jwks.refresh();
      this.logger.log(
        `jwks_changed: JWKS ${trocou ? "atualizado" : "mantido (resposta inválida ou sem mudança)"} para a organização ${organizationId}`,
      );
    } catch (erro) {
      this.logger.warn(`jwks_changed: falha ao buscar o JWKS (${nomeDoErro(erro)}); cache mantido`);
    }
  }

  onModuleInit(): void {
    this.agendar();
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private agendar(): void {
    const espera = JWKS_PERIODO_MS * (0.9 + randomInt(0, 201) / 1000);
    this.timer = setTimeout(() => {
      void this.atualizarPeriodicamente().finally(() => this.agendar());
    }, espera);
    this.timer.unref();
  }

  /** Só fala com o CMIaM quando a organização está em `managed`: em `local` não há o que atualizar. */
  private async atualizarPeriodicamente(): Promise<void> {
    try {
      const org = this.organizacao();
      if (!org || (await readIntegrationMode(this.db, org)) !== "managed") return;
      await this.invalidate(org);
    } catch (erro) {
      this.logger.warn(`atualização periódica do JWKS falhou (${nomeDoErro(erro)})`);
    }
  }
}

/** Prazo total por chamada: corta a conversa com o CMIaM que não responde. */
function comPrazo(base: typeof fetch, ms: number): typeof fetch {
  return (input, init) => base(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(ms) });
}

function nomeDoErro(erro: unknown): string {
  return erro instanceof Error ? erro.name : "erro";
}
