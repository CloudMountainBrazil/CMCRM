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
