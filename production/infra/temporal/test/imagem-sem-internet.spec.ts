import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Instalação sem internet (22/12/2026, achado do N-13): as migrações rodam com `pnpm` dentro do
 * contêiner da API, como o usuário `node`. O pnpm preparado como root ia para /root/.cache, e o
 * primeiro comando tentava baixá-lo. Este teste lê os Dockerfiles; a prova com a imagem pronta e
 * sem rede é `infra/dedicated/test-offline-migrations.sh`.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const DEDICATED = path.resolve(here, "../../dedicated");

/** Só as instruções, na ordem: comentário não conta. */
const instrucoes = (arquivo: string) =>
  readFileSync(path.join(DEDICATED, arquivo), "utf8")
    .split("\n")
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");

// Imagens em que o `pnpm` roda com o contêiner de pé (migrações, scripts e o próprio worker).
describe.each(["Dockerfile.api", "Dockerfile.worker"])(
  "%s leva o pnpm dentro da imagem",
  (arquivo) => {
    const texto = instrucoes(arquivo);

    it("guarda o pnpm fora da home de um usuário, antes de prepará-lo", () => {
      const home = texto.search(/^ENV COREPACK_HOME=\/workspace\//m);
      expect(home).toBeGreaterThanOrEqual(0);
      expect(home).toBeLessThan(texto.indexOf("corepack prepare"));
    });

    it("proíbe download em execução, depois do último passo de build", () => {
      const semRede = texto.search(/^ENV COREPACK_ENABLE_NETWORK=0$/m);
      expect(semRede).toBeGreaterThan(texto.lastIndexOf("RUN pnpm"));
      expect(texto.slice(semRede)).not.toMatch(/COREPACK_(HOME|ENABLE_NETWORK=1)/);
    });
  },
);
