import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * Carrega SEMPRE `.env.test` (packages/db/.env.test, credenciais de teste efêmeras, porta
 * 5546) — nunca `.env` de dev. Suíte inteira falha alto e cedo se alguém rodar `vitest` sem
 * `pnpm --filter db run test:setup` primeiro (variável ausente = erro explícito no primeiro
 * teste que tentar abrir uma conexão, não um "funciona por acaso" contra o banco errado).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
// `quiet: true` — dotenv@17.4.2 imprime uma "dica" promocional de terceiro a cada load
// (achado registrado na Matriz de Achados, candidato CMCRM-P3-NNN; fora de escopo corrigir
// nos caminhos de produção nesta fase) — silenciado aqui só para não poluir saída de teste.
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(":5546/")) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando para não " +
      "arriscar rodar testes contra um banco de dev/produção real. Rode " +
      "`pnpm --filter db run test:setup` antes de `pnpm --filter api run test`.",
  );
}

// Dummy — só para KeycloakJwtService/KeycloakAdminService não lançarem no construtor
// (`requireEnv`) ao montar um TestingModule que importa IdentityModule transitivamente.
// Nenhuma chamada de rede real acontece: os testes de integração sempre sobrescrevem
// JwtAuthGuard (nunca exercitam KeycloakJwtService.verify/KeycloakAdminService de verdade).
process.env.KEYCLOAK_BASE_URL ??= "https://keycloak.invalid";
process.env.KEYCLOAK_REALM ??= "cmcrm-test";
process.env.KEYCLOAK_AUDIENCE ??= "cmcrm-test-audience";
process.env.KEYCLOAK_ADMIN_USER ??= "test-admin";
// Dummy nunca usado de verdade (ver comentário acima: KeycloakAdminService nunca é chamado
// nos testes de integração).
// eslint-disable-next-line sonarjs/no-hardcoded-passwords
process.env.KEYCLOAK_ADMIN_PASSWORD ??= "test-admin-password";
// Fase 14 (item 58): mesmo motivo — dummy para o service account novo, nunca chamado de verdade.
process.env.KEYCLOAK_SERVICE_CLIENT_ID ??= "test-service-client";

process.env.KEYCLOAK_SERVICE_CLIENT_SECRET ??= "test-service-secret";
