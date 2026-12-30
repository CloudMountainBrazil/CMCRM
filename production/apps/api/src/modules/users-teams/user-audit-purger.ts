import { Inject, Injectable, Module, Logger } from "@nestjs/common";
import { PrivacyTemporalClientService } from "../privacy/privacy-temporal-client.service.js";

/**
 * F4 do CMIaM, C5 — apaga a trilha de auditoria de um titular (`entity_id = local_user_id`), pela
 * role `cmcrm_retention` do worker (a API não tem DELETE em `audit_log`). Mesma mecânica da fila de
 * privacidade (`purgeSubjectAudit`), agora também para `users`. Roda DEPOIS do commit da
 * eliminação: as linhas de `audit_log` só existem quando o gatilho commitou. Falha aqui NÃO desfaz a
 * eliminação; quem chama deixa repetir (R19 repetido, eliminação local repetida).
 */
export const USER_AUDIT_PURGER = Symbol("USER_AUDIT_PURGER");

/**
 * SEC-2, achado 5 — eliminação COMPLETA: além de `entity_id = local_user_id`, sai o que cita a conta
 * em `changes` (`local_user_id`, `external_id`) e o que tem o vínculo dela como `entity_id`
 * (R02 a R07). `keepActions` preserva a auditoria do próprio R19, que prova a operação.
 */
export interface UserAuditPurgeScope {
  accountLinkId?: string | null;
  externalId?: string | null;
  keepActions?: string[];
  /** A ocultação ficou no trabalho em segundo plano: aqui só entra a linha do livro. */
  adiada?: boolean;
}

export interface UserAuditPurger {
  purge(
    organizationId: string,
    localUserId: string,
    scope?: UserAuditPurgeScope,
  ): Promise<{ auditEntriesDeleted: number }>;
}

@Injectable()
export class TemporalUserAuditPurger implements UserAuditPurger {
  private readonly logger = new Logger("TemporalUserAuditPurger");

  constructor(
    @Inject(PrivacyTemporalClientService) private readonly temporal: PrivacyTemporalClientService,
  ) {}

  async purge(
    organizationId: string,
    localUserId: string,
    scope: UserAuditPurgeScope = {},
  ): Promise<{ auditEntriesDeleted: number }> {
    // AUD12, item 2: toda eliminação de conta (tela e R19) passa por aqui; o livro fora do banco
    // recebe só ids e é idempotente (a repetição da eliminação não duplica a linha).
    await this.temporal.recordErasure({ organizationId, kind: "usuario", subjectId: localUserId });
    // R10, seção 13: a fila já está no banco; se o workflow não subir, o heartbeat a leva.
    try {
      await this.temporal.startPairErasureNotice({ organizationId, userId: localUserId });
    } catch {
      this.logger.warn("aviso de esquecimento ao CMPCP fica para o próximo heartbeat");
    }
    if (scope.adiada) return { auditEntriesDeleted: 0 };
    return this.temporal.purgeSubjectAudit(
      organizationId,
      scope.accountLinkId ? [localUserId, scope.accountLinkId] : [localUserId],
      {
        localUserIds: [localUserId],
        ...(scope.externalId ? { externalIds: [scope.externalId] } : {}),
        ...(scope.keepActions ? { keepActions: scope.keepActions } : {}),
      },
    );
  }
}

@Module({
  providers: [
    PrivacyTemporalClientService,
    { provide: USER_AUDIT_PURGER, useClass: TemporalUserAuditPurger },
  ],
  exports: [USER_AUDIT_PURGER],
})
export class UserAuditPurgerModule {}
