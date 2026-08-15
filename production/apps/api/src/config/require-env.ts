import type { ConfigService } from "@nestjs/config";

/**
 * Doc 18 §2 Fase 1, item 6 — leitura de env de segredo/credencial centralizada via
 * `ConfigService` (já instalado, `@nestjs/config`, mas não usado pela maioria dos ~36 pontos
 * que liam `process.env` direto). Antes desta consolidação, `KeycloakJwtService` e
 * `KeycloakAdminService` tinham cada um a PRÓPRIA cópia idêntica desta função — mesma classe
 * de duplicação que motivou a consolidação de rate-limiting (item 2 desta fase), só que sem
 * fix de segurança divergente ainda, e por isso corrigida aqui antes de divergir.
 *
 * Mesma mensagem de erro do helper anterior — só a fonte de leitura mudou (`ConfigService`
 * em vez de `process.env` direto), o que dá validação central e torna a origem do valor
 * mockável em teste (`ConfigService` é DI, `process.env` global não é).
 */
export function requireEnv(config: ConfigService, name: string): string {
  const value = config.get<string>(name);
  if (!value) throw new Error(`variável de ambiente ${name} ausente — ver .env.example`);
  return value;
}
