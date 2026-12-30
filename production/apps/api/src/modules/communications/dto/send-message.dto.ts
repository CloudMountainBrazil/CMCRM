import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsString, MinLength } from "class-validator";

export const MESSAGE_KINDS = ["text", "note"] as const;

/** Só a nota interna é gravada; `text` é recusado com a explicação (R1-02). */
export class SendMessageDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  body!: string;

  @ApiProperty({ enum: MESSAGE_KINDS })
  @IsIn(MESSAGE_KINDS)
  kind!: (typeof MESSAGE_KINDS)[number];
}
