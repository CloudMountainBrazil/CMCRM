import { ApiProperty } from "@nestjs/swagger";
import { IsISO8601, IsOptional } from "class-validator";

export class ClientResponseDto {
  @ApiProperty({
    required: false,
    description: "Quando o cliente recebeu a resposta; sem isso, agora",
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  respondedAt?: string;
}
