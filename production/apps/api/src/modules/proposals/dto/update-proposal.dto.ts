import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsISO8601, IsOptional, IsString, IsUUID } from "class-validator";

// 'enviada' deliberadamente fora deste enum desde a Fase 9 (doc 10 §3/§6): só
// `ProposalsService.submitForSending` (via `POST /approvals/proposal-submissions`) pode
// mover uma proposta para 'enviada' — respeita o limite de desconto da organização, nunca
// um PATCH genérico de campo. 'aguardando_aprovacao' (status interno, mesma fase) também
// nunca é client-settable — não existe neste enum público.
export const PROPOSAL_STATUSES = ["rascunho", "aceita", "recusada"] as const;

/**
 * Diferente de `UpdateProductDto`/`UpdateOpportunityDto`, esta classe NÃO estende
 * `PartialType(CreateProposalDto)`: `opportunityId`/`items` não são editáveis depois de
 * criada (uma revisão de itens vira uma proposta nova, mesmo racional do campo `version` —
 * doc 10 §3 desta fase não pede edição de item, só criação + status real).
 */
export class UpdateProposalDto {
  @ApiProperty({ required: false, enum: PROPOSAL_STATUSES })
  @IsOptional()
  @IsIn(PROPOSAL_STATUSES)
  status?: (typeof PROPOSAL_STATUSES)[number];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  conditions?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  validUntil?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  responsibleUserId?: string;

  /**
   * D-ARQUIVAR (decisão do dono, 09/11/2026) — `true` arquiva; `false` desarquiva (só
   * org_admin, `ProposalsService.update`).
   */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}
