import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * U-CRMA-06 (QA F2, 08/11/2026, CMCRM-006): `getAppVersion()` (ver `app-version.spec.ts`) já
 * dava precedência a `APP_VERSION_OVERRIDE` desde a Fase 1 — o que faltava, e o que a demo
 * provou faltar (versão "0.0.0-unknown", situação "desconhecida" na tela Atualizações), era
 * ALGUÉM setar essa variável na imagem publicada: sem `.git` dentro do container, o worker
 * sempre caía no fallback honesto.
 *
 * `Dockerfile.worker` já recebe `IMAGE_REVISION` (o commit cheio, `build.sh` linha
 * `--build-arg "IMAGE_REVISION=$COMMIT_FULL"`) para o carimbo OCI. Este teste prova que o
 * MESMO ARG também vira `ENV APP_VERSION_OVERRIDE`, sem precisar repetir no `build.sh` — se
 * a linha for revertida, o teste cai.
 */
const DOCKERFILE = new URL("../../dedicated/Dockerfile.worker", import.meta.url);

describe("Dockerfile.worker injeta APP_VERSION_OVERRIDE no build (U-CRMA-06)", () => {
  it("define ENV APP_VERSION_OVERRIDE a partir do ARG IMAGE_REVISION já usado no carimbo OCI", () => {
    const conteudo = readFileSync(DOCKERFILE, "utf8");

    const indiceArg = conteudo.indexOf("ARG IMAGE_REVISION");
    const indiceEnv = conteudo.indexOf("ENV APP_VERSION_OVERRIDE=${IMAGE_REVISION}");

    expect(indiceArg).toBeGreaterThanOrEqual(0);
    expect(indiceEnv).toBeGreaterThan(indiceArg);
  });
});
