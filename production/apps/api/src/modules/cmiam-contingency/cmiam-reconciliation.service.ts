import { createHash } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import {
  ChannelError,
  ProductChannel,
  isConfirmingOutcome,
  pendingNeedsAlert,
  PENDING_ALERT_MS,
  type ReconcileItem,
  type ReconcileKind,
} from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AuthService } from "../auth/auth.service.js";
import { ContingencyGrants } from "./contingency-grants.js";
import { CmiamAuditoria } from "../cmiam-login/cmiam-auditoria.js";
import { CmiamOidcService } from "../cmiam-login/cmiam-oidc.service.js";
import type { ReconciliationSource } from "./cmiam-link-prober.service.js";

const ACTOR_SERVICE = "cmiam-contingency";

/** Código curto da falha (`http_503`, `transport`, nome do erro): nunca corpo de resposta. */
function codigoDaFalha(erro: unknown): string {
  if (erro instanceof ChannelError) return erro.status > 0 ? `http_${erro.status}` : erro.kind;
  return erro instanceof Error ? erro.name : "erro";
}

interface LinhaDoEvento {
  contingency_event_id: string;
  local_user_id: string;
  kind: string;
  identity_epoch: string;
  code_id: string | null;
  evidence_id: string | null;
  occurred_at: Date;
  outcome: string;
  retry_count: number;
  reconcile_outcome: string | null;
}

/**
 * F3 do CMIaM, C-3 — a reconciliação P06 do retorno ao normal (doc 02 §12). É a `ReconciliationSource`
 * que o sondador entrega a `runReconciliation` do SDK enquanto o estado é `RECOVERING`.
 *
 * ## O que ela envia
 * Os `iam_contingency_event` ainda sem confirmação (`reconciled_at` nulo): na F3, um `login_success`
 * por login pelo verificador (C-2a), com a `identity_epoch` com que foi autorizado. Em lotes de 1 a
 * 200 (o SDK fatia), pelo `ProductChannel` sobre o `OidcClient` do produto: o MESMO `fetch` com CA e
 * pino que a sonda e o feed usam, nunca outro transporte.
 *
 * ## Idempotência
 * O CMIaM NÃO deduplica `code_id`; cada item é idempotente por `contingency_event_id` (o `item_ref`) e
 * o pedido, pela `idempotency_key`. A chave é DETERMINÍSTICA: sai do conjunto de eventos do lote e do
 * `retry_count` de cada um. Reenviar o mesmo lote (rede caiu, o processo reiniciou) repete a chave e
 * os mesmos bytes (campos imutáveis, ordem fixa) e o CMIaM devolve a mesma resposta; um lote cujo
 * item voltou `retry` muda de chave, porque o CMIaM guarda a resposta por chave e reenviar a mesma
 * devolveria o `retry` para sempre. O evento aplicado nunca é aplicado duas vezes: só se atualiza
 * linha ainda sem `reconciled_at`.
 *
 * ## O que cada resposta faz (doc 02 §12)
 *  - `accepted`: marca reconciliado; a sessão segue até o prazo ou a primeira renovação;
 *  - `revoke_session`: derruba a sessão limitada daquele login (e as renovadas dela) ANTES de marcar,
 *    grava auditoria e alerta o sino. Se a queda vier entre os dois passos o item segue pendente e o
 *    reenvio (mesma chave, mesma resposta) revoga de novo, o que é idempotente;
 *  - `code_consumed` e `deactivation_applied`: confirmam (o produto só marca `reconciled_at`; quem baixa o
 *    saldo do código é o CMIaM, pelo `code_id` que o item leva);
 *  - `rejected`: item inválido para o CMIaM. O registro local FICA (o evento não é apagado), conta
 *    como confirmado para o estado não ficar preso para sempre, e alerta o sino;
 *  - `retry`, item sem resposta ou falha de transporte: segue pendente, e `RECOVERING` não sai.
 *
 * ## Pendência acima de 24 h
 * `alertStale` (chamado pelo sondador a cada volta, em QUALQUER estado, porque a
 * contingência pode durar mais que um dia antes de existir `RECOVERING`) manda UM alerta ao sino por
 * evento que passou de 24 h sem confirmação (`alerted_at`).
 *
 * Nenhum texto de alerta ou de auditoria leva senha, `h`, e-mail ou nome: só ids, códigos e época.
 */
@Injectable()
export class CmiamReconciliationService implements ReconciliationSource {
  private readonly logger = new Logger("CmiamReconciliation");

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CmiamOidcService) private readonly oidc: CmiamOidcService,
    @Inject(AuthService)
    private readonly auth: Pick<
      AuthService,
      "revogarPorEventoDeContingencia" | "revogarSessoesDeLiberacao"
    >,
    @Inject(CmiamAuditoria) private readonly auditoria: CmiamAuditoria,
    @Inject(ContingencyGrants) private readonly grants: Pick<ContingencyGrants, "expirarNaoUsadas">,
  ) {}

  /** Eventos sem confirmação, do mais antigo ao mais novo (ordem estável: o lote é reproduzível). */
  async pending(organizationId: string): Promise<readonly { itemRef: string }[]> {
    const linhas = await withTenant(this.db, { organizationId }, (trx) =>
      trx
        .selectFrom("iam_contingency_event")
        .select("contingency_event_id")
        .where("organization_id", "=", organizationId)
        .where("reconciled_at", "is", null)
        .orderBy("occurred_at")
        .orderBy("contingency_event_id")
        .execute(),
    );
    return linhas.map((l) => ({ itemRef: l.contingency_event_id }));
  }

  /** Um lote de P06. Devolve o `outcome` de cada `itemRef`; ausente = sem resposta (segue pendente). */
  async send(
    organizationId: string,
    batch: readonly { itemRef: string }[],
  ): Promise<ReadonlyMap<string, string | null>> {
    const respostas = new Map<string, string | null>();
    if (batch.length === 0) return respostas;
    const client = this.oidc.client();
    if (!client) return respostas;

    const linhas = await this.lerLinhas(
      organizationId,
      batch.map((b) => b.itemRef),
    );
    // Já confirmado por outra volta: devolve o que ficou gravado, sem reenviar.
    const pendentes: LinhaDoEvento[] = [];
    for (const linha of linhas) {
      if (linha.reconcile_outcome)
        respostas.set(linha.contingency_event_id, linha.reconcile_outcome);
      else pendentes.push(linha);
    }
    if (pendentes.length === 0) return respostas;

    let resposta;
    try {
      resposta = await new ProductChannel(client).reconcile({
        idempotencyKey: this.chaveDoLote(organizationId, pendentes),
        items: pendentes.map((l) => this.item(l)),
      });
    } catch (erro) {
      // Rede, TLS, pino, 5xx: o lote inteiro segue pendente e a próxima volta reenvia, com a mesma chave.
      this.logger.warn(`contingency.reconcile_indisponivel: ${codigoDaFalha(erro)}`);
      return respostas;
    }

    const porId = new Map(pendentes.map((l) => [l.contingency_event_id, l]));
    for (const r of resposta.item_result) {
      const linha = porId.get(r.item_ref);
      if (!linha) continue;
      await this.aplicar(organizationId, linha, r.outcome);
      respostas.set(r.item_ref, r.outcome);
    }
    return respostas;
  }

  private async lerLinhas(
    organizationId: string,
    ids: readonly string[],
  ): Promise<LinhaDoEvento[]> {
    const linhas = await withTenant(this.db, { organizationId }, (trx) =>
      trx
        .selectFrom("iam_contingency_event")
        .select([
          "contingency_event_id",
          "local_user_id",
          "kind",
          "identity_epoch",
          "evidence_id",
          "code_id",
          "occurred_at",
          "outcome",
          "retry_count",
          "reconcile_outcome",
        ])
        .where("organization_id", "=", organizationId)
        .where("contingency_event_id", "in", [...ids])
        .orderBy("occurred_at")
        .orderBy("contingency_event_id")
        .execute(),
    );
    return linhas as LinhaDoEvento[];
  }

  /** Campos imutáveis em ordem fixa: o reenvio do mesmo lote produz os MESMOS bytes. */
  private item(l: LinhaDoEvento): ReconcileItem {
    return {
      item_ref: l.contingency_event_id,
      contingency_event_id: l.contingency_event_id,
      kind: l.kind as ReconcileKind,
      local_user_id: l.local_user_id,
      ...(l.evidence_id ? { evidence_id: l.evidence_id } : {}),
      // P06 SEMPRE leva o `code_id` do código consumido: é ele que baixa o saldo no CMIaM (regra 1, F4).
      ...(l.code_id ? { code_id: l.code_id } : {}),
      occurred_at: new Date(l.occurred_at).toISOString(),
      identity_epoch: Number(l.identity_epoch),
      outcome: l.outcome,
    };
  }

  private chaveDoLote(organizationId: string, linhas: readonly LinhaDoEvento[]): string {
    const digest = createHash("sha256")
      .update(
        `cmcrm-p06-v1|${organizationId}|` +
          linhas.map((l) => `${l.contingency_event_id}:${l.retry_count}`).join(","),
      )
      .digest("hex")
      .slice(0, 48);
    return `p06-${digest}`;
  }

  private async aplicar(
    organizationId: string,
    linha: LinhaDoEvento,
    outcome: string,
  ): Promise<void> {
    const id = linha.contingency_event_id;
    if (!isConfirmingOutcome(outcome)) {
      // `retry`: o CMIaM pediu para tentar de novo; a chave do próximo envio muda (ver acima).
      await withTenant(this.db, { organizationId }, (trx) =>
        trx
          .updateTable("iam_contingency_event")
          .set({ retry_count: sql<number>`retry_count + 1` })
          .where("organization_id", "=", organizationId)
          .where("contingency_event_id", "=", id)
          .where("reconciled_at", "is", null)
          .execute(),
      );
      return;
    }

    let sessoesDerrubadas = 0;
    if (outcome === "revoke_session") {
      sessoesDerrubadas = await this.auth.revogarPorEventoDeContingencia(id);
    }
    const marcou = await withTenant(
      this.db,
      { organizationId, actorService: ACTOR_SERVICE },
      async (trx) => {
        const r = await trx
          .updateTable("iam_contingency_event")
          .set({ reconcile_outcome: outcome, reconciled_at: new Date().toISOString() })
          .where("organization_id", "=", organizationId)
          .where("contingency_event_id", "=", id)
          .where("reconciled_at", "is", null)
          .returning("contingency_event_id")
          .executeTakeFirst();
        if (!r) return false;
        await trx
          .insertInto("audit_log")
          .values({
            organization_id: organizationId,
            actor_user_id: null,
            action: "contingency.reconciled",
            entity_table: "iam_contingency_event",
            entity_id: id,
            changes: JSON.stringify({
              contingency_event_id: id,
              kind: linha.kind,
              result: outcome,
              identity_epoch: Number(linha.identity_epoch),
              code_id: linha.code_id,
              local_user_id: linha.local_user_id,
              evidence_id: linha.evidence_id,
              sessions_revoked: sessoesDerrubadas,
            }),
            actor_service: ACTOR_SERVICE,
          })
          .execute();
        return true;
      },
    );
    if (!marcou) return; // outra volta já tinha confirmado: o alerta saiu então

    if (outcome === "revoke_session") {
      await this.auditoria.alertar(organizationId, {
        title: "Sessão de contingência encerrada na reconciliação",
        body: `O CMIaM indicou que um login feito durante a contingência não vale mais (pessoa recusada ou época de identidade antiga). Sessões limitadas encerradas: ${sessoesDerrubadas}. Evento ${id}.`,
        sourceTable: "iam_contingency_event",
        sourceId: id,
      });
    } else if (outcome === "rejected") {
      await this.auditoria.alertar(organizationId, {
        title: "O CMIaM rejeitou um item da reconciliação",
        body: `Um registro de login de contingência foi rejeitado pelo CMIaM por ser inválido. O registro local foi mantido. Evento ${id}.`,
        sourceTable: "iam_contingency_event",
        sourceId: id,
      });
    }
  }

  /**
   * Retorno ao normal (doc 02 §12, passo 1; efeitos `expire_unused_grants` e `revoke_grant_sessions` do
   * SDK): as liberações não usadas expiram e as sessões nascidas de liberação caem. Idempotente.
   */
  async encerrarLiberacoes(
    organizationId: string,
  ): Promise<{ expiradas: number; sessoes: number }> {
    const expiradas = await this.grants.expirarNaoUsadas(organizationId);
    const sessoes = await this.auth.revogarSessoesDeLiberacao(organizationId);
    return { expiradas, sessoes };
  }

  /**
   * Pendência acima de 24 h (doc 02 §12): um alerta ao sino por evento, com a contagem. `agora` é o
   * relógio da máquina de estados (injetado no teste). Devolve quantos eventos foram alertados.
   */
  async alertStale(organizationId: string, agora: () => number = Date.now): Promise<number> {
    const antigos = await withTenant(
      this.db,
      { organizationId, actorService: ACTOR_SERVICE },
      async (trx) => {
        const maisAntigo = await trx
          .selectFrom("iam_contingency_event")
          .select(sql<Date | null>`min(occurred_at)`.as("desde"))
          .where("organization_id", "=", organizationId)
          .where("reconciled_at", "is", null)
          .executeTakeFirst();
        const desde = maisAntigo?.desde ? new Date(maisAntigo.desde).getTime() : null;
        if (!pendingNeedsAlert(desde, agora())) return [];
        return trx
          .updateTable("iam_contingency_event")
          .set({ alerted_at: new Date(agora()).toISOString() })
          .where("organization_id", "=", organizationId)
          .where("reconciled_at", "is", null)
          .where("alerted_at", "is", null)
          .where("occurred_at", "<", new Date(agora() - PENDING_ALERT_MS))
          .returning("contingency_event_id")
          .execute();
      },
    );
    if (antigos.length === 0) return 0;
    await this.auditoria.alertar(organizationId, {
      title: "Reconciliação com o CMIaM pendente há mais de 24 h",
      body: `${antigos.length} registro(s) de login de contingência continuam sem confirmação do CMIaM há mais de 24 horas. Eles ficam guardados e são reenviados quando a ligação voltar.`,
      sourceTable: "iam_contingency_event",
      sourceId: organizationId,
    });
    this.logger.warn(`contingency.reconcile_pendente_24h: ${antigos.length}`);
    return antigos.length;
  }
}
