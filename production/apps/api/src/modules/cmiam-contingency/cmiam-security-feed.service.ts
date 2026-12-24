import { Inject, Injectable, Logger } from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import {
  ChannelError,
  ProductChannel,
  drainSecurityEvents,
  type SecurityEvent,
} from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AuthService } from "../auth/auth.service.js";
import { CmiamOidcService } from "../cmiam-login/cmiam-oidc.service.js";
import { comTravaDeSessao } from "./cmiam-session-lock.js";
import { emPreparacao } from "../cmiam-integration/integration-mode.js";
import { apagarMaterialDeContingencia } from "./contingency-access.js";

/** Aviso R18 `security_events_available`: só antecipa a próxima consulta de P05 (doc 02 §5). */
export const CMIAM_SECURITY_EVENTS_NOTICE = Symbol("CMIAM_SECURITY_EVENTS_NOTICE");
export interface SecurityEventsNotice {
  disparar(organizationId: string): void;
}

/** `user_sessions.revoked_reason` das sessões derrubadas por evento de segurança do CMIaM. */
export const MOTIVO_RECUSA_CMIAM = "recusa-cmiam";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODIGOS_DE_RECUSA: ReadonlySet<string> = new Set([
  "person_suspended",
  "person_disabled",
  "product_access_revoked",
  "link_revoked",
  "credential_compromised",
]);
const TIPOS: ReadonlySet<string> = new Set([
  "refusal_set",
  "refusal_cleared",
  "epoch_advanced",
  "material_revoked",
]);

export type ResultadoDoEvento = "aplicado" | "duplicado" | "obsoleto" | "ignorado";

export interface ResultadoDoFeed {
  executado: boolean;
  paginas: number;
  eventos: number;
  /** Código curto da falha (`transport`, `http_503`...); nunca corpo de resposta. */
  erro?: string;
}

/**
 * F3 do CMIaM, C-1 — o feed de eventos de segurança P05 (doc 02 §5), lido a cada 30 s (e antecipado
 * pelo aviso R18). `drainSecurityEvents` do SDK lê do cursor guardado em `iam_link_state` até
 * esgotar e SÓ avança o cursor depois de `handle` ter aplicado a página; aplicar é idempotente, então uma
 * página reaplicada depois de uma queda não muda nada.
 *
 * ## O que cada tipo faz (por `local_user_id`, só da organização ligada)
 *  - `refusal_set`: grava em `iam_refusal_ledger` (único por `event_id`) e, com `revoke_sessions`,
 *    revoga TODAS as sessões da conta por `revogarSessoesDoUsuario` (refresh incluso: é a mesma
 *    linha de `user_sessions`, e o cache de revogação do guard é invalidado no ato);
 *  - `refusal_cleared`: carimba `cleared_at` das recusas abertas da conta;
 *  - `epoch_advanced`: sobe `iam_account_link.last_known_epoch`; com `revoke_sessions`, revoga;
 *  - `material_revoked`: só auditoria aqui; a remoção do verificador é de quem o guarda (C-2a).
 * Evento com `identity_epoch` MENOR que o `last_known_epoch` da conta é obsoleto e não muda nada
 * (doc 02 §5), nem derruba sessão.
 *
 * ## Falha fechada
 * Uma página que não aplica NÃO avança o cursor: o erro sobe, o feed tenta de novo na volta
 * seguinte (30 s) e o log registra. Um evento de revogação nunca é "pulado" para o feed andar.
 *
 * ## Quem roda
 * Um executor por vez, pela trava de sessão do Postgres (a mesma família do sondador). Evento de
 * outro `product` ou de conta que não existe nesta organização é registrado e ignorado.
 */
@Injectable()
export class CmiamSecurityFeedService implements SecurityEventsNotice {
  private readonly logger = new Logger("CmiamSecurityFeed");

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CmiamOidcService) private readonly oidc: CmiamOidcService,
    @Inject(AuthService) private readonly auth: Pick<AuthService, "revogarSessoesDoUsuario">,
  ) {}

  /** R18: dispara uma volta sem esperar e sem deixar a falha subir. */
  disparar(organizationId: string): void {
    this.drenar(organizationId).catch((erro: unknown) =>
      this.logger.error(
        `falha ao consultar o feed antecipado: ${erro instanceof Error ? erro.name : "erro"}`,
      ),
    );
  }

  async drenar(organizationId: string): Promise<ResultadoDoFeed> {
    const cfg = this.oidc.config();
    const client = this.oidc.client();
    if (!cfg || !client || cfg.boundOrg !== organizationId) {
      return { executado: false, paginas: 0, eventos: 0 };
    }
    const volta = await comTravaDeSessao(this.db, `cmiam-feed:${organizationId}`, async () => {
      const channel = new ProductChannel(client);
      try {
        const r = await drainSecurityEvents(channel, {
          loadCursor: () => this.lerCursor(organizationId),
          saveCursor: (cursor) => this.gravarCursor(organizationId, cursor, false),
          handle: (eventos) => this.aplicarPagina(organizationId, cfg.clientId, eventos),
        });
        await this.gravarCursor(organizationId, null, true);
        return { executado: true, paginas: r.pages, eventos: r.events } as ResultadoDoFeed;
      } catch (erro) {
        if (erro instanceof ChannelError) {
          const codigo = erro.status > 0 ? `http_${erro.status}` : erro.kind;
          this.logger.warn(`auth.cmiam.feed_indisponivel: ${codigo}`);
          return { executado: true, paginas: 0, eventos: 0, erro: codigo } as ResultadoDoFeed;
        }
        throw erro;
      }
    });
    return volta.executado ? volta.valor : { executado: false, paginas: 0, eventos: 0 };
  }

  private async lerCursor(organizationId: string): Promise<string> {
    const linha = await withTenant(this.db, { organizationId }, (trx) =>
      trx
        .selectFrom("iam_link_state")
        .select("security_cursor")
        .where("organization_id", "=", organizationId)
        .executeTakeFirst(),
    );
    return linha?.security_cursor ?? "0";
  }

  /** `cursor` nulo só carimba `last_feed_at` (a idade do último feed que o alerta de declaração informa). */
  private async gravarCursor(
    organizationId: string,
    cursor: string | null,
    carimbar: boolean,
  ): Promise<void> {
    const agora = new Date().toISOString();
    await withTenant(this.db, { organizationId }, (trx) => {
      const valores = {
        ...(cursor === null ? {} : { security_cursor: cursor }),
        ...(carimbar ? { last_feed_at: agora } : {}),
        updated_at: agora,
      };
      return trx
        .insertInto("iam_link_state")
        .values({ organization_id: organizationId, ...valores })
        .onConflict((oc) => oc.column("organization_id").doUpdateSet(valores))
        .execute();
    });
  }

  private async aplicarPagina(
    organizationId: string,
    produto: string,
    eventos: SecurityEvent[],
  ): Promise<void> {
    // Em ordem de `seq` (texto decimal): a ordem do CMIaM já vem certa, o sort só não confia nela.
    const ordenados = [...eventos].sort((a, b) => (BigInt(a.seq) < BigInt(b.seq) ? -1 : 1));
    for (const ev of ordenados) {
      if (ev.product !== produto || !TIPOS.has(ev.type)) {
        this.logger.warn(
          `auth.cmiam.feed_evento_ignorado: tipo=${ev.type} produto_confere=${ev.product === produto}`,
        );
        continue;
      }
      const r = await this.aplicarEvento(organizationId, ev);
      // Revogar é idempotente e vale também para o duplicado: a queda pode ter vindo depois do
      // commit do livro e antes da revogação. Obsoleto nunca derruba sessão.
      if (
        r.userId &&
        ev.revoke_sessions &&
        r.resultado !== "obsoleto" &&
        r.resultado !== "ignorado"
      ) {
        await this.auth.revogarSessoesDoUsuario(r.userId, MOTIVO_RECUSA_CMIAM);
      }
    }
  }

  async aplicarEvento(
    organizationId: string,
    ev: SecurityEvent,
  ): Promise<{ resultado: ResultadoDoEvento; userId: string | null }> {
    if (!UUID.test(ev.local_user_id) || !UUID.test(ev.external_id)) {
      this.logger.warn(
        `auth.cmiam.feed_evento_ignorado: identificador fora do formato (${ev.type})`,
      );
      return { resultado: "ignorado", userId: null };
    }
    const epoca = Number(ev.identity_epoch);
    return withTenant(
      this.db,
      { organizationId, actorService: "cmiam-contingency" },
      async (trx) => {
        const vinculo = await trx
          .selectFrom("iam_account_link")
          .select(["account_link_id", "local_user_id", "external_id", "last_known_epoch"])
          .where("organization_id", "=", organizationId)
          .where("local_user_id", "=", ev.local_user_id)
          .forUpdate()
          .executeTakeFirst();
        let resultado: ResultadoDoEvento;
        if (!vinculo || vinculo.external_id.toLowerCase() !== ev.external_id.toLowerCase()) {
          resultado = "ignorado";
        } else if (epoca < Number(vinculo.last_known_epoch ?? 0)) {
          resultado = "obsoleto";
        } else {
          resultado = await this.mudar(trx, organizationId, ev, epoca);
          // Antes da virada, suspensão e material revogado apagam o material na hora.
          if (
            (ev.type === "refusal_set" || ev.type === "material_revoked") &&
            resultado !== "ignorado" &&
            (await emPreparacao(trx, organizationId))
          ) {
            await apagarMaterialDeContingencia(trx, organizationId, ev.local_user_id);
          }
          await trx
            .updateTable("iam_account_link")
            .set({
              last_known_epoch: sql<string>`greatest(coalesce(last_known_epoch, 0), ${epoca})`,
            })
            .where("organization_id", "=", organizationId)
            .where("local_user_id", "=", ev.local_user_id)
            .execute();
        }
        await trx
          .insertInto("audit_log")
          .values({
            organization_id: organizationId,
            actor_user_id: null,
            action: `contingency.${ev.type}`,
            entity_table: "iam_account_link",
            entity_id: vinculo?.account_link_id ?? organizationId,
            changes: JSON.stringify({
              event_id: ev.event_id,
              seq: ev.seq,
              result: resultado,
              refusal_code: ev.refusal_code,
              revoke_sessions: ev.revoke_sessions,
              identity_epoch: epoca,
              local_user_id: ev.local_user_id,
              external_id: ev.external_id,
            }),
            actor_service: "cmiam-contingency",
          })
          .execute();
        if (resultado === "ignorado") {
          this.logger.warn(
            `auth.cmiam.feed_evento_ignorado: conta sem vínculo nesta organização (${ev.type})`,
          );
        }
        return { resultado, userId: resultado === "ignorado" ? null : ev.local_user_id };
      },
    );
  }

  /** O efeito de cada tipo sobre o livro. Devolve `duplicado` quando o `event_id` já estava gravado. */
  private async mudar(
    trx: Transaction<Database>,
    organizationId: string,
    ev: SecurityEvent,
    epoca: number,
  ): Promise<ResultadoDoEvento> {
    switch (ev.type) {
      case "refusal_set": {
        if (!ev.refusal_code || !CODIGOS_DE_RECUSA.has(ev.refusal_code)) {
          this.logger.error("auth.cmiam.feed_recusa_sem_codigo_conhecido: livro não gravado");
          return "ignorado";
        }
        const nova = await trx
          .insertInto("iam_refusal_ledger")
          .values({
            organization_id: organizationId,
            local_user_id: ev.local_user_id,
            external_id: ev.external_id,
            refusal_code: ev.refusal_code,
            identity_epoch: epoca,
            event_id: ev.event_id,
          })
          .onConflict((oc) => oc.columns(["organization_id", "event_id"]).doNothing())
          .returning("id")
          .executeTakeFirst();
        return nova ? "aplicado" : "duplicado";
      }
      case "refusal_cleared": {
        const limpas = await trx
          .updateTable("iam_refusal_ledger")
          .set({ cleared_at: new Date().toISOString() })
          .where("organization_id", "=", organizationId)
          .where("local_user_id", "=", ev.local_user_id)
          .where("cleared_at", "is", null)
          .returning("id")
          .execute();
        return limpas.length > 0 ? "aplicado" : "duplicado";
      }
      default:
        // `epoch_advanced` e `material_revoked`: a época sobe no chamador; nada no livro.
        return "aplicado";
    }
  }
}
