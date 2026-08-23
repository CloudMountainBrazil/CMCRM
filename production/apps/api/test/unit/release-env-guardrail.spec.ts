import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * A metade versionada da proteção do bootstrap single-shot.
 *
 * `POST /organizations/bootstrap` é a única rota do produto sem guard de sessão — não pode ter,
 * porque não existe sessão antes do primeiro tenant. Ela rejeita com 409 a partir da segunda
 * organização, e `ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true` desliga exatamente isso. A flag é
 * necessária em desenvolvimento (a suíte e2e cria dezenas de organizações na mesma base) e não
 * pode existir em nenhum ambiente real: sem ela, um anônimo cria organizações sem limite e pode
 * sequestrar um usuário Keycloak de outro tenant, porque `ensureUser` é idempotente por design.
 *
 * ⚠ Este teste cobre só o que o Git enxerga. Os `.env` reais de produção **não são versionados**
 * (`infra/dedicated/.gitignore` esconde `.env`, `api.env` e `worker.env`) — e é assim que deve
 * ser. O caminho mais provável de acidente, copiar o `.env` de desenvolvimento para o servidor,
 * é coberto por `infra/dedicated/check-release-env.sh`, que roda no host contra os arquivos
 * reais. Aqui cobrimos o outro caminho: alguém injetar a variável num arquivo de deploy que ENTRA
 * no repositório.
 *
 * Até esta fase, a única garantia dos dois lados era uma linha de checklist no doc 11. Checklist
 * não roda sozinho.
 */
const aqui = path.dirname(fileURLToPath(import.meta.url));
const producao = path.resolve(aqui, "../../../..");

/** Chaves que nunca podem ser DEFINIDAS num artefato de deploy versionado. */
const PROIBIDAS = [
  "ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE",
  "API_DEV_HTTPS",
  "VITE_DEV_HTTPS",
] as const;

/**
 * Arquivos que descrevem como a instalação dedicada sobe. Um `environment:` no compose ou um
 * `ENV` num Dockerfile chega ao container exatamente como uma linha no `.env` chegaria.
 */
const ARTEFATOS_DE_DEPLOY = [
  "infra/dedicated/docker-compose.yml",
  "infra/dedicated/Dockerfile.api",
  "infra/dedicated/Dockerfile.web",
  "infra/dedicated/Dockerfile.worker",
];

describe("nenhum artefato de deploy versionado define chave de desenvolvimento", () => {
  for (const relativo of ARTEFATOS_DE_DEPLOY) {
    it(`${relativo} não define nenhuma das ${PROIBIDAS.length} chaves proibidas`, () => {
      const arquivo = path.join(producao, relativo);
      expect(existsSync(arquivo), `${relativo} não existe — o caminho mudou?`).toBe(true);
      const conteudo = readFileSync(arquivo, "utf-8");

      for (const chave of PROIBIDAS) {
        /**
         * Casa a chave sendo DEFINIDA, nas três formas que um artefato de deploy usa:
         * `CHAVE=valor` (env/Dockerfile ENV), `- CHAVE=valor` (lista do compose) e
         * `CHAVE: valor` (mapa do compose). Mencionar a chave num comentário é legítimo — é
         * assim que se documenta por que ela não está ali.
         */
        const definida = new RegExp(`^\\s*(-\\s*|ENV\\s+)?${chave}\\s*[=:]`, "m");
        expect(
          definida.test(conteudo),
          `${relativo} define ${chave} — essa chave só existe em desenvolvimento e não pode ` +
            `chegar a um ambiente real (ver infra/dedicated/check-release-env.sh)`,
        ).toBe(false);
      }
    });
  }
});
