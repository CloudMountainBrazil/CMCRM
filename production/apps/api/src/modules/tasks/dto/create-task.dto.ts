import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsISO8601, IsOptional, IsString, IsUUID, MinLength } from "class-validator";

export const TASK_PRIORITIES = ["alta", "media", "baixa"] as const;
/**
 * 'sistema' (Fase 21, doc 12 §3 Tema 8) — tarefa criada por `runSlaSweep` (fechamento
 * atrasado), nunca por uma pessoa. 'automacao' (U-CRMB-22 onda 2, D-AUTOMACOES, dono
 * 09/11/2026) — tarefa criada pela ação `criar_tarefa` do motor de automação
 * (`infra/temporal/src/automations/actions.ts`), mesmo raciocínio: sem `.notNull()`/`CHECK`
 * no banco (migration 0006). Lista COMPLETA, inclui os 2 valores gravados só por processo
 * interno (nunca por este DTO) — ver `HTTP_TASK_ORIGINS` abaixo.
 */
export const TASK_ORIGINS = ["manual", "ia", "reuniao", "sistema", "automacao"] as const;
export type TaskOrigin = (typeof TASK_ORIGINS)[number];

/**
 * Ressalva da revisão de segurança (U-CRMB-22-RESSALVAS-MOTOR, dono 09/11/2026): 'automacao'
 * só pode ser gravado por quem executa a ação `criar_tarefa` do motor
 * (`infra/temporal/src/automations/actions.ts`, grava direto via Kysely, nunca por este DTO).
 * Sem este subconjunto, qualquer usuário autenticado podia se declarar "automação" por HTTP e
 * forjar a origem de auditoria de uma tarefa. `TASK_ORIGINS` continua a lista completa (usada
 * por quem grava direto no banco); só o DTO HTTP usa este subconjunto.
 *
 * U-NOVO-TASK-ORIGIN-SISTEMA (QA F3, decidido pelo agent-master, 09/11/2026): 'sistema' entra
 * na mesma exclusão, mesmo raciocínio — só `runSlaSweep` (`infra/temporal/src/activities.ts`)
 * grava `origin: 'sistema'`, direto via Kysely, nunca por este DTO. Medido antes do conserto:
 * nenhuma tela nem cliente de API em `apps/web` envia `origin: "sistema"` por HTTP (não havia
 * consumidor legítimo a quebrar).
 */
export const HTTP_TASK_ORIGINS = TASK_ORIGINS.filter(
  (origin): origin is Exclude<TaskOrigin, "automacao" | "sistema"> =>
    origin !== "automacao" && origin !== "sistema",
);

export class CreateTaskDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  title!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  assigneeUserId?: string;

  @ApiProperty({ required: false, enum: TASK_PRIORITIES })
  @IsOptional()
  @IsIn(TASK_PRIORITIES)
  priority?: (typeof TASK_PRIORITIES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  dueAt?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  opportunityId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  personId?: string;

  /**
   * CRM-L5: chave de idempotência gerada pela tela (um UUID por abertura do diálogo). O mesmo
   * pedido repetido (duplo clique, reenvio) devolve a tarefa já criada em vez de criar outra.
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  clientRequestId?: string;

  @ApiProperty({ required: false, enum: HTTP_TASK_ORIGINS })
  @IsOptional()
  @IsIn(HTTP_TASK_ORIGINS)
  origin?: Exclude<TaskOrigin, "automacao" | "sistema">;
}
