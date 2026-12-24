import { ApiProperty, OmitType, PartialType } from "@nestjs/swagger";
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from "class-validator";
import { CreateLeadDto, LEAD_STATUSES } from "./create-lead.dto.js";

export class UpdateLeadDto extends PartialType(
  OmitType(CreateLeadDto, ["contactName", "ownerUserId"] as const),
) {
  @ApiProperty({ required: false, enum: LEAD_STATUSES })
  @IsOptional()
  @IsIn(LEAD_STATUSES)
  status?: (typeof LEAD_STATUSES)[number];

  /** Motivo de qualificar ou descartar. Obrigatório para descartar. */
  @ApiProperty({ required: false, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  statusReason?: string;

  /**
   * Fase 1 do doc 20, entregável 3(b) — achado A09 do §5.0, e o mais contraintuitivo do
   * programa. `update_lead_field` é o `actionType` de maior taxa aparente do inventário (67/67)
   * e o desfazer recusava 39 de 39 entradas reais: o caso de uso do agente Qualidade do CRM é
   * PREENCHER um `contact_name` que estava vazio, `previousValue` é `null`, e o contrato não
   * tinha como expressar "volte ao vazio".
   *
   * Sobrescreve o campo herdado de `CreateLeadDto` (onde `@IsString()` rejeita `null`) só na
   * ATUALIZAÇÃO, e só para este campo: `null` é uma limpeza explícita e é o estado real ao qual
   * o desfazer precisa voltar; `undefined` continua significando "não mexa neste campo", que é
   * a distinção que `LeadsService.update` já fazia por `!== undefined`. Criar um lead com
   * `contact_name` nulo já era possível pela ausência do campo — nada foi afrouxado ali.
   */
  @ApiProperty({ required: false, nullable: true, type: String })
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  contactName?: string | null;

  /**
   * Fase 2 do doc 20 — o mesmo padrão do achado A09, encontrado de novo e no mesmo dia. O
   * desfazer da triagem precisa devolver o lead ao estado de antes, e o estado de antes de um
   * inbound novo é SEM DONO. Com `ownerUserId` aceitando só `string | undefined`, `undefined`
   * significava "não mexa" e o lead continuava roteado depois de desfeito — o desfazer voltava
   * dois campos de três, e o e2e da fase pegou isso.
   *
   * `null` é a remoção explícita do responsável; `undefined` continua sendo "não mexa neste
   * campo". `LeadsService.update` já distinguia os dois por `!== undefined`, e `assertUserInOrg`
   * só roda para valor truthy — limpar não tenta validar um dono que não existe.
   */
  @ApiProperty({ required: false, nullable: true, type: String })
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  ownerUserId?: string | null;

  /**
   * D-ARQUIVAR (decisão do dono, 09/11/2026) — `true` arquiva; `false` desarquiva (só
   * org_admin, `LeadsService.update`).
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}
