import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsOptional, IsUUID } from "class-validator";

export const COMMUNICATION_STATUSES = ["aguardando_humano", "em_atendimento", "resolvida"] as const;

export class UpdateCommunicationDto {
  @ApiProperty({ required: false, enum: COMMUNICATION_STATUSES })
  @IsOptional()
  @IsIn(COMMUNICATION_STATUSES)
  status?: (typeof COMMUNICATION_STATUSES)[number];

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

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  assigneeUserId?: string;
}
