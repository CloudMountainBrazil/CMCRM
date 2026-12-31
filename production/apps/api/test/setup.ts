import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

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

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando para não " +
      "arriscar rodar testes contra um banco de dev/produção real. Rode " +
      "`pnpm --filter db run test:setup` antes de `pnpm --filter api run test`.",
  );
}

/**
 * F4 do doc 17: as sete variáveis `KEYCLOAK_*` que ficavam aqui sumiram junto com os dois
 * serviços que as liam. No lugar entra a única que a autenticação própria exige para o processo
 * subir: o segredo de assinatura do access token.
 *
 * Valor fixo e obviamente de teste, com o piso de 32 caracteres que `SessionTokenService` cobra.
 * Ao contrário dos dummies anteriores — que existiam só para um construtor não lançar —, este é
 * USADO de verdade: um token assinado com ele é conferido com ele, e é assim que um teste de
 * integração pode exercitar o `JwtAuthGuard` de ponta a ponta em vez de sobrescrevê-lo.
 */
process.env.AUTH_JWT_SECRET ??= "segredo-de-teste-que-nao-vale-em-lugar-nenhum-0123456789";
process.env.AUTH_TOKEN_ISSUER ??= "cmcrm";
process.env.AUTH_TOKEN_AUDIENCE ??= "cmcrm-web";

/**
 * Integracoes com o CMSaaS leem `CMSAAS_BASE_URL` via `requireEnv` (fail-fast: 500 se ausente).
 * Esse valor vinha do `.env` do host e a suite quebrava em qualquer checkout sem ele (worktree,
 * CI). Atribuicao INCONDICIONAL e a URL e `.invalid` (RFC 6761, nunca resolve): teste nenhum
 * pode chegar ao CMSaaS real, nem por engano de ambiente; quem precisa de resposta stuba `fetch`.
 */
process.env.CMSAAS_BASE_URL = "https://cmsaas.teste.invalid";
/** R11-03: cifra das conversas. Chave sorteada a cada processo de teste. */
process.env.MESSAGE_ENCRYPTION_KEYS ??= `t1:${randomBytes(32).toString("base64")}`;
/** Cifra dos segredos de integração (senha SMTP, segredo do portal). O CI da API não a define. */
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

/**
 * Chave do HMAC dos limites de contingência (`CMIAM_CONTINGENCY_LIMIT_KEY_FILE`): obrigatória, em
 * arquivo 600, sem fallback para o segredo do JWT. Teste não tem arquivo de instalação: grava um de 32
 * bytes aleatórios num diretório temporário por processo.
 */
if (!process.env.CMIAM_CONTINGENCY_LIMIT_KEY_FILE) {
  const arquivo = path.join(mkdtempSync(path.join(tmpdir(), "cmcrm-limit-key-")), "limit-key");
  writeFileSync(arquivo, randomBytes(32), { mode: 0o600 });
  process.env.CMIAM_CONTINGENCY_LIMIT_KEY_FILE = arquivo;
}
