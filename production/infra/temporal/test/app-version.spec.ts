import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { getAppVersion, resetAppVersionCacheForTests } from "../src/platform/appVersion.js";

// Fase 1 de `ASFKM/fleet-manager:docs/cdc/14-integracao-cmcrm.md`, item 5.
//
// O que estes casos guardam: `app_version` era a string literal "gate-f-fase12", enviada em todo
// heartbeat ao CMSaaS enquanto o `master` já ia em `7789d49`. Uma string literal não tem como um
// teste "falhar" — o valor sempre bate consigo mesmo. O que dá para provar é a propriedade que
// ela não tinha: que o valor ACOMPANHA o estado real do repositório.
//
// Há um defeito específico aqui que só apareceu em execução real e que estes casos existem para
// não deixar voltar: a primeira versão usava `__dirname` no `cwd` do subprocesso git. Este pacote
// é ESM, onde `__dirname` não existe em tempo de execução — mas os tipos do Node o declaram, então
// `tsc --noEmit` passou limpo e o heartbeat real voltou com `0.0.0-unknown`. Os dois primeiros
// casos abaixo pegam exatamente isso.
describe("getAppVersion (src/platform/appVersion.ts)", () => {
  const overrideOriginal = process.env.APP_VERSION_OVERRIDE;

  beforeEach(() => {
    delete process.env.APP_VERSION_OVERRIDE;
    resetAppVersionCacheForTests();
  });

  afterEach(() => {
    if (overrideOriginal === undefined) delete process.env.APP_VERSION_OVERRIDE;
    else process.env.APP_VERSION_OVERRIDE = overrideOriginal;
    resetAppVersionCacheForTests();
  });

  it("lê o git de verdade, em vez de cair no fallback de versão desconhecida", () => {
    // Este é o caso que o `__dirname` quebrava. `0.0.0-unknown` é uma resposta honesta quando não
    // há git nenhum — e uma resposta errada dentro de um checkout, que é onde este teste roda.
    const info = getAppVersion();
    expect(info.version).not.toBe("0.0.0-unknown");
    expect(info.gitSha).not.toBeNull();
  });

  it("o SHA que ela reporta é o HEAD real deste checkout", () => {
    // A afirmação de presença: um valor qualquer, fixo, passaria no caso acima. O que prova que
    // ele acompanha o repositório é ser igual ao que o git responde agora.
    const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    expect(getAppVersion().gitSha).toBe(head);
    expect(getAppVersion().version).toContain(head.slice(0, 7));
  });

  it("marca o checkout sujo, para uma versão não afirmar código que não está commitado", () => {
    // `--untracked-files=no`: "sujo" aqui é BUILD sujo — código rastreado modificado sem commit,
    // que é o que `git describe --dirty` também mede. Um arquivo não rastreado na árvore (como o
    // `.bak` de certificado, autorizado e que FICA) não entra no binário publicado a partir do
    // HEAD e não pode reprovar este teste; se entrasse, o `.bak` derrubaria a suíte de todo mundo
    // sem ninguém ter tocado em código.
    const sujo =
      execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).trim()
        .length > 0;
    const info = getAppVersion();
    expect(info.dirty).toBe(sujo);
    // `git describe --dirty` acrescenta o sufixo; os dois têm de concordar, senão a versão diria
    // uma coisa e o campo `dirty` outra.
    expect(info.version.endsWith("-dirty")).toBe(sujo);
  });

  it("APP_VERSION_OVERRIDE tem precedência, para quem rodar fora de um checkout git", () => {
    process.env.APP_VERSION_OVERRIDE = "v9.9.9-de-uma-imagem-sem-git";
    resetAppVersionCacheForTests();
    expect(getAppVersion().version).toBe("v9.9.9-de-uma-imagem-sem-git");
  });

  it("calcula uma vez por processo e devolve o mesmo objeto depois", () => {
    // O heartbeat roda a cada 1800s e chama isto toda vez; um subprocesso de git por chamada seria
    // desperdício, e a resposta não muda sem reiniciar o worker.
    expect(getAppVersion()).toBe(getAppVersion());
  });
});
