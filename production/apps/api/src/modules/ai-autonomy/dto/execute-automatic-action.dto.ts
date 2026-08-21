import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsObject, IsOptional, IsString, IsUUID } from "class-validator";

export const AUTOMATIC_TARGET_TYPES = ["lead", "opportunity", "company"] as const;

/**
 * Entrada do contrato de ação automática (Fase 0 do doc 20, entregável 4). O `actionType` e o
 * `agentKey` não são decorativos: o serviço confere que aquele agente realmente propõe aquele
 * tipo de ação antes de executar qualquer coisa, e é esse par que vai parar na trilha.
 */
export class ExecuteAutomaticActionDto {
  @ApiProperty()
  @IsString()
  actionType!: string;

  @ApiProperty()
  @IsString()
  agentKey!: string;

  @ApiProperty({ required: false, enum: AUTOMATIC_TARGET_TYPES })
  @IsOptional()
  @IsIn(AUTOMATIC_TARGET_TYPES)
  targetType?: (typeof AUTOMATIC_TARGET_TYPES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  targetId?: string;

  @ApiProperty({
    description: "Argumentos reais da ação — o mesmo shape que o approval_item carregaria",
  })
  @IsObject()
  actionArgs!: Record<string, unknown>;
}
