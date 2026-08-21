import { ApiProperty } from "@nestjs/swagger";
import { IsObject, IsOptional, IsString, IsUUID } from "class-validator";

/**
 * Fase 1 do doc 20, entregável 1 — o que o worker envia ao perguntar se uma proposta deve virar
 * aprovação ou execução.
 *
 * `organizationId` vem no corpo porque não há token de onde extraí-lo: o chamador é o worker do
 * próprio produto, autenticado por `WorkerSecretGuard`. Ver o comentário daquele guard para por
 * que essa confiança é a mesma que o worker já tem — e não uma nova.
 *
 * `aiRunId` é obrigatório de propósito. O worker SEMPRE já criou a execução antes de chegar
 * aqui (é ela que carrega agente, trace, tokens, provedor e custo reais), e aceitar uma chamada
 * sem ela abriria a porta para uma ação automática sem origem rastreável — exatamente o que a
 * exigência 1 do contrato existe para impedir.
 */
export class WorkerAutomaticExecutionDto {
  @ApiProperty()
  @IsUUID()
  organizationId!: string;

  @ApiProperty()
  @IsString()
  actionType!: string;

  @ApiProperty()
  @IsString()
  agentKey!: string;

  @ApiProperty({
    description: "Argumentos reais da ação — o mesmo shape que o approval_item carregaria",
  })
  @IsObject()
  actionArgs!: Record<string, unknown>;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsString()
  targetType?: string | null;

  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsUUID()
  targetId?: string | null;

  @ApiProperty({ description: "A execução de IA real que o worker já criou" })
  @IsUUID()
  aiRunId!: string;

  /** A conversa real que originou a sugestão — ver `AiActionExecutorService.resolveTargetCommunication`. */
  @ApiProperty({ required: false, nullable: true })
  @IsOptional()
  @IsUUID()
  communicationId?: string | null;
}
