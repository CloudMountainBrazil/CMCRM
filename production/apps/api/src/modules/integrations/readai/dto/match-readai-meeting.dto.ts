import { IsOptional, IsUUID } from "class-validator";

/** Fase 7 do doc 14 — `POST /integrations/read-ai/:id/match`. `opportunityId` opcional: ausente, o serviço tenta resolver a única oportunidade `aberta` da empresa (mesma regra do match automático); ambígua ou zero, 400 pedindo para o admin escolher explicitamente. */
export class MatchReadaiMeetingDto {
  @IsUUID()
  companyId!: string;

  @IsUUID()
  @IsOptional()
  opportunityId?: string;
}
