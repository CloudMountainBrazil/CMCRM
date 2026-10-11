import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "../observability/logger.js";

/**
 * A versão que o CMCRM afirma estar rodando, derivada do git — Fase 1 de
 * `ASFKM/fleet-manager:docs/cdc/14-integracao-cmcrm.md`, item 5.
 *
 * O que estava aqui antes: a string literal `"gate-f-fase12"`, escrita à mão em
 * `activities.ts:2296` e enviada em todo heartbeat. Ela não mudava quando o código mudava, e não
 * tinha como mudar — em 23/08/2026 o `master` estava em `7789d49`, dezenas de commits depois da
 * fase que deu nome à string. Todo heartbeat afirmava, ao CMSaaS, uma versão que já não existia.
 *
 * A receita é a MESMA do PreSales (`server/utils/appVersion.ts` de lá), de propósito: os dois
 * produtos reportam para o mesmo campo do mesmo CMSaaS, e o valor é comparado contra o `code_ref`
 * de uma `Release`, que é uma referência git de verdade. Duas receitas diferentes para o mesmo
 * campo voltariam a divergir — que é o defeito que a frente inteira existe para não repetir.
 *
 * O que este repositório tem de diferente do PreSales, e que muda o resultado: **ele não tem
 * nenhuma tag**. `git describe --tags --always --long --dirty` cai no `--always` e devolve o SHA
 * curto (`34566b6`). Isso é o certo, não uma falha: um SHA é uma referência git real, comparável
 * com o `code_ref` de uma release. E com ZERO releases do CMCRM cadastradas no CMSaaS hoje, o
 * status de atualização correto é `unknown` — trocar uma mentira por uma verdade modesta.
 */
export interface AppVersionInfo {
  version: string;
  gitSha: string | null;
  gitShaShort: string | null;
  dirty: boolean;
  computedAt: string;
}

// O diretório deste arquivo, do jeito que ESM permite. Ver o comentário em `cwd` abaixo.
const AQUI = dirname(fileURLToPath(import.meta.url));

// `execFileSync` com vetor de argumentos, sem shell. Nenhum argumento aqui é dinâmico ou vem de
// fora, mas não há motivo para atravessar um shell numa invocação fixa de git.
function runGit(args: string[]): string {
  return execFileSync("git", args, {
    encoding: "utf8",
    timeout: 5000,
    stdio: ["ignore", "pipe", "ignore"],
    // O worker Temporal é iniciado a partir de `infra/temporal/`, dentro do repositório, mas o
    // diretório de trabalho de um processo não é uma garantia — `cwd` explícito faz a leitura
    // depender de onde este arquivo está, e não de quem chamou.
    //
    // `__dirname` NÃO serve aqui, e isso foi medido, não deduzido: este pacote é ESM
    // (`"type": "module"` em `infra/temporal/package.json`), onde `__dirname` não existe em tempo
    // de execução. Os tipos do Node o declaram assim mesmo, então `tsc --noEmit` passou limpo e o
    // defeito só apareceu no heartbeat real — que voltou com `0.0.0-unknown`, porque o
    // `ReferenceError` caía no `catch` de cada chamada e derrubava tudo até o último fallback.
    cwd: AQUI,
  }).trim();
}

function computeAppVersion(): AppVersionInfo {
  const computedAt = new Date().toISOString();

  // Escotilha para o caso em que o processo roda fora de um checkout git (uma imagem que copia só
  // o build, por exemplo). Existe pela mesma razão que existe do lado do PreSales: sem ela, o
  // único caminho seria o fallback ruidoso lá embaixo.
  const override = process.env.APP_VERSION_OVERRIDE?.trim();
  if (override) {
    return { version: override, gitSha: null, gitShaShort: null, dirty: false, computedAt };
  }

  let gitSha: string | null = null;
  let gitShaShort: string | null = null;
  let dirty = false;
  try {
    gitSha = runGit(["rev-parse", "HEAD"]);
    gitShaShort = runGit(["rev-parse", "--short", "HEAD"]);
    // `--untracked-files=no`: "sujo" aqui tem de significar a MESMA coisa que `describe --dirty`
    // mede abaixo (código RASTREADO modificado sem commit), senão os dois campos desta estrutura
    // se contradizem. Um arquivo não rastreado na árvore (ex.: um `.bak` deixado de propósito) não
    // vai para o binário publicado a partir do HEAD e não torna o build sujo.
    dirty = runGit(["status", "--porcelain", "--untracked-files=no"]).length > 0;
  } catch (err) {
    logger.warn({ err }, "getAppVersion: não consegui ler o HEAD do git (não é um checkout, ou git indisponível)");
  }

  // `git describe` falha de saída quando não há NENHUMA tag alcançável a partir do HEAD. Com
  // `--always` ele devolve o SHA curto em vez de falhar, que é o caso deste repositório hoje —
  // esperado, não um erro que mereça log alto.
  try {
    const described = runGit(["describe", "--tags", "--always", "--long", "--dirty"]);
    if (described) {
      return { version: described, gitSha, gitShaShort, dirty, computedAt };
    }
  } catch {
    // cai nos fallbacks abaixo
  }

  if (gitShaShort) {
    return { version: gitShaShort, gitSha, gitShaShort, dirty, computedAt };
  }

  // Último recurso. O sufixo `-unknown` é o ponto: sem ele, um valor de origem desconhecida
  // pareceria uma versão de verdade — que é exatamente o defeito que este arquivo corrige.
  logger.warn("getAppVersion: nenhum estado de git utilizável - reportando versão desconhecida");
  return { version: "0.0.0-unknown", gitSha, gitShaShort, dirty, computedAt };
}

let cached: AppVersionInfo | null = null;

/**
 * Calculado uma vez por processo, e não a cada heartbeat: chamada de subprocesso não é de graça, e
 * a resposta não tem como mudar sem reiniciar o worker — uma atualização sempre reinicia.
 */
export function getAppVersion(): AppVersionInfo {
  if (!cached) cached = computeAppVersion();
  return cached;
}

/** Só para teste: derruba o cache de processo. */
export function resetAppVersionCacheForTests(): void {
  cached = null;
}
