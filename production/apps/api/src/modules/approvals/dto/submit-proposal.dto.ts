import { ApiProperty } from "@nestjs/swagger";
import { IsUUID } from "class-validator";

export class SubmitProposalDto {
  @ApiProperty()
  @IsUUID()
  proposalId!: string;
}
