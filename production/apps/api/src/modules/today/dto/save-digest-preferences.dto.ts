import { IsBoolean, IsIn, IsOptional } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export const DIGEST_CHANNELS = ["email", "whatsapp"] as const;
export type DigestChannel = (typeof DIGEST_CHANNELS)[number];

/**
 * Fase 7 do doc 14 — digest proativo do Meu Dia. `digestChannel` é obrigatório apenas quando
 * `digestEnabled` é `true` (validado no serviço, não aqui — depende do valor do outro campo,
 * fora do que `class-validator` expressa bem sozinho sem um validador customizado).
 */
export class SaveDigestPreferencesDto {
  @ApiProperty()
  @IsBoolean()
  digestEnabled!: boolean;

  @ApiProperty({ required: false, enum: DIGEST_CHANNELS })
  @IsOptional()
  @IsIn(DIGEST_CHANNELS)
  digestChannel?: DigestChannel | null;
}
