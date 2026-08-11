import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength, MinLength } from "class-validator";

export class SendCopilotMessageDto {
  @ApiProperty({ description: "Texto real do novo turno do usuário, em português." })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  content!: string;
}
