import { ApiProperty } from "@nestjs/swagger";
import { IsUUID } from "class-validator";

/** doc 14 Fase 7 — corpo de `POST /companies/:winnerId/merge` e `POST /people/:winnerId/merge`. */
export class MergeEntityDto {
  @ApiProperty()
  @IsUUID()
  loserId!: string;
}
