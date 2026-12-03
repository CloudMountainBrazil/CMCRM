import { Module } from "@nestjs/common";
import { AuditEventService } from "./audit-event.service.js";

/**
 * Só a gravação explícita (AUD5). Separado de `AuditModule` (leitura, importa `IdentityModule`) de
 * propósito: `AuthModule` precisa gravar e NÃO pode importar `IdentityModule` — ciclo de ESM.
 * `KYSELY_DB` vem do `DbModule` global.
 */
@Module({ providers: [AuditEventService], exports: [AuditEventService] })
export class AuditEventModule {}
