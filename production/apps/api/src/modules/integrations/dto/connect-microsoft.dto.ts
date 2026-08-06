import { IsNotEmpty, IsString } from "class-validator";

/** Entra ID exige o tenant no próprio authority (ADR 0009 §4.1) — só o Administrador da organização sabe o tenant do cliente, não é algo que o CMCRM possa descobrir sozinho antes do connect. */
export class ConnectMicrosoftDto {
  @IsString()
  @IsNotEmpty()
  tenantId!: string;
}
