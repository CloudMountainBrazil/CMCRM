import { Inject, Injectable, Logger } from "@nestjs/common";
import { BackchannelLogoutHandler } from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import { AuthService } from "../auth/auth.service.js";
import { CmiamAuditoria } from "../cmiam-login/cmiam-auditoria.js";
import {
  CMIAM_OIDC_RUNTIME,
  type CmiamOidcRuntime,
  type CmiamOidcRuntimeProvider,
} from "./cmiam-oidc-runtime.js";

export interface BackchannelHttpResult {
  status: number;
  body: Record<string, string>;
}

/**
 * F3 do CMIaM, M3-2 — o `POST /auth/cmiam/backchannel-logout` (doc 01 §8, passos 5 e 6).
 *
 * A VERIFICAÇÃO do token de saída é inteira do SDK (`BackchannelLogoutHandler`, que roda
 * `validateLogoutToken`: V1, V2, V4 a V7, `typ=logout+jwt`, `iat`, `exp`, `events`, `nonce`
 * ausente, `sub` e `sid` presentes, `jti` ainda não visto). Aqui mora só o que é do produto, o
 * gancho `onLogout`, nesta ordem:
 *
 *  1. grava o `sid` em `iam_ended_sid` — ANTES de revogar, para o `callback` que estiver criando
 *     uma sessão desse mesmo `sid` neste instante a derrubar na conferência final (corrida, doc 01
 *     §8 passo 7);
 *  2. revoga as sessões locais por `cmiam_sid` (`AuthService.revogarPorCmiamSid`, o mesmo caminho
 *     de `revogarSessoesDoUsuario`, com o cache de revogação do guard invalidado no ato).
 *
 * Ambos idempotentes, porque o CMIaM repete a entrega. Falha em qualquer um vira 503 e o CMIaM
 * repete (o SDK já desfaz o registro do `jti`).
 *
 * A organização do `iam_ended_sid` é a que a instalação liga ao CMIaM (`CMIAM_BOUND_ORG`): o token
 * de saída traz `sub` e `sid`, nenhum dos dois identifica organização, e a lista só precisa valer
 * onde o `callback` a confere.
 *
 * Respostas: 200 vazio; 400 `{error}` com o código do SDK; 415 para tudo que não é
 * `application/x-www-form-urlencoded` (JSON incluso); 503 se o SDK, o banco ou a configuração
 * falharem. Nunca o motivo detalhado da recusa de V1 a V7 — vai só para o log, como regra.
 */
@Injectable()
export class CmiamBackchannelService {
  private readonly logger = new Logger("CmiamBackchannel");
  private cached: { runtime: CmiamOidcRuntime; handler: BackchannelLogoutHandler } | undefined;

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(CMIAM_OIDC_RUNTIME) private readonly runtime: CmiamOidcRuntimeProvider,
    @Inject(CmiamAuditoria) private readonly auditoria: CmiamAuditoria,
  ) {}

  async handle(request: {
    contentType: string | undefined;
    body: string | Uint8Array;
  }): Promise<BackchannelHttpResult> {
    const runtime = this.runtime.get();
    const handler = this.handlerFor(runtime);
    if (!runtime || !handler) return { status: 503, body: { error: "dependency_unavailable" } };

    const res = await handler.handle(request);
    if (res.accepted) return { status: 200, body: {} };

    if (res.reason === "invalid_logout_token" || res.reason === "logout_replayed") {
      const rule = res.rule ? ` (${res.rule})` : "";
      this.logger.warn(`auth.cmiam.logout_rejected: ${res.reason}${rule}`);
      // Endpoint sem autenticação: quem manda lixo não pode inundar a trilha (30 linhas por minuto).
      await this.auditoria.registrar(runtime.boundOrganizationId, "auth.cmiam.logout_rejected", {
        detalhes: {
          result: "refused",
          reason: res.reason,
          ...(res.rule ? { rule: res.rule } : {}),
        },
        limitar: true,
      });
    }
    const status = res.reason === "unsupported_media_type" ? 415 : res.status;
    return { status, body: { error: res.reason } };
  }

  private handlerFor(runtime: CmiamOidcRuntime | null): BackchannelLogoutHandler | undefined {
    if (!runtime) return undefined;
    if (this.cached?.runtime !== runtime) {
      this.cached = {
        runtime,
        handler: new BackchannelLogoutHandler(
          {
            issuer: runtime.issuer,
            product: runtime.product,
            jwks: runtime.oidc.jwks,
            now: () => runtime.oidc.now(),
          },
          { onLogout: ({ sid }) => this.encerrar(runtime.boundOrganizationId, sid) },
        ),
      };
    }
    return this.cached.handler;
  }

  private async encerrar(organizationId: string, sid: string): Promise<void> {
    await withTenant(this.db, { organizationId }, async (trx) => {
      await trx
        .insertInto("iam_ended_sid")
        .values({ organization_id: organizationId, sid })
        .onConflict((oc) => oc.columns(["organization_id", "sid"]).doNothing())
        .execute();
      // Varredura oportunista: a lista só precisa cobrir a janela da corrida.
      await trx.deleteFrom("iam_ended_sid").where("retain_until", "<", new Date()).execute();
    });
    await this.auth.revogarPorCmiamSid(organizationId, sid);
  }
}
