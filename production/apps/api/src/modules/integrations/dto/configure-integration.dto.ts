import { IsBoolean, IsObject, IsOptional } from "class-validator";

/**
 * Fase 3 (doc 14 §2, escopo 2/4 — decisão D04) — corpo de configuração de uma integração de
 * armazenamento genérico. A chave da integração vem no path; os campos válidos são os que o
 * catálogo (`integration-catalog.ts`) declara para aquela entrada, e é o serviço que valida
 * obrigatoriedade e separa segredo de configuração pública — não este DTO, que não conhece a
 * entrada.
 */
export class ConfigureIntegrationDto {
  @IsBoolean()
  enabled!: boolean;

  @IsObject()
  @IsOptional()
  values?: Record<string, unknown>;
}
