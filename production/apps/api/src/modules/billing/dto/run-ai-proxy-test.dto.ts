import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";

// CM2 (30/11/2026, decisão do dono): quem define o modelo é o CMSaaS, o produto não define.
// O teste de IA governada manda só `taskType` + `prompt`; `provider`/`model` saíram do DTO e,
// com `forbidNonWhitelisted`, mandá-los devolve 400.
export class RunAiProxyTestDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  prompt!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  taskType?: string;
}
