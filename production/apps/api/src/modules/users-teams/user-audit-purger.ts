import { Inject, Injectable, Module } from "@nestjs/common";
import { PrivacyTemporalClientService } from "../privacy/privacy-temporal-client.service.js";

/**
 * F4 do CMIaM, C5 — apaga a trilha de auditoria de um titular (`entity_id = local_user_id`), pela
 * role `cmcrm_retention` do worker (a API não tem DELETE em `audit_log`). Mesma mecânica da fila de
 * privacidade (`purgeSubjectAudit`), agora também para `users`. Roda DEPOIS do commit da
 * eliminação: as linhas de `audit_log` só existem quando o gatilho commitou. Falha aqui NÃO desfaz a
 * eliminação; quem chama deixa repetir (R19 repetido, eliminação local repetida).
 */
export const USER_AUDIT_PURGER = Symbol("USER_AUDIT_PURGER");

export interface UserAuditPurger {
  purge(organizationId: string, localUserId: string): Promise<{ auditEntriesDeleted: number }>;
}

@Injectable()
export class TemporalUserAuditPurger implements UserAuditPurger {
  constructor(
    @Inject(PrivacyTemporalClientService) private readonly temporal: PrivacyTemporalClientService,
  ) {}

  purge(organizationId: string, localUserId: string): Promise<{ auditEntriesDeleted: number }> {
    return this.temporal.purgeSubjectAudit(organizationId, [localUserId]);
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
