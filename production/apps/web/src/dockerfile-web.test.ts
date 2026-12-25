import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** `public/` vai para o dist com o modo do clone; clone 0600 deixava o logo do CMPCP quebrado. */
describe("imagem do web", () => {
  it("o nginx (uid 101) consegue ler tudo o que foi copiado", () => {
    const dockerfile = readFileSync(
      resolve(__dirname, "../../../infra/dedicated/Dockerfile.web"),
      "utf8",
    );
    const final = dockerfile.slice(dockerfile.lastIndexOf("\nFROM "));
    const leitura = final.indexOf("RUN chmod -R a+rX /usr/share/nginx/html");
    expect(leitura).toBeGreaterThan(final.indexOf("/apps/web/dist "));
    expect(leitura).toBeLessThan(final.indexOf("\nUSER 101"));
  });
});
