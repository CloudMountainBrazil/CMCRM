import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DECISION_MAKERS_NOTICE_VERSION } from "../src/modules/enrichment/enrichment.service.js";

/**
 * A trilha guarda só a versão do aviso dos decisores; o texto de cada versão é o do git. Este teste
 * amarra os dois: texto alterado sem versão nova faria o registro apontar para o texto errado.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const TELA = path.resolve(here, "../../web/src/pages/integrations/DecisionMakersCard.tsx");
/** Ao mudar o texto, ACRESCENTE uma linha (versão nova); não reescreva a antiga. */
const TEXTO_POR_VERSAO: Record<string, string> = {
  "2026-12-22": "2d0e573ca3567bb9d8150c972fddeb4e9557eb7e8642bebfcb7ff18a6500f9fd",
};

describe("versão do aviso dos decisores", () => {
  it("o texto da tela é o da versão gravada na trilha", () => {
    const tela = readFileSync(TELA, "utf8");
    const aviso = /<p[^>]*>\s*(Quando ligado,[\s\S]*?)<\/p>/.exec(tela)?.[1] ?? "";
    const aceite = /(Li o aviso[^\n<]*)/.exec(tela)?.[1] ?? "";
    expect(aviso).not.toBe("");
    expect(aceite).not.toBe("");
    const texto = `${aviso} ${aceite}`.replace(/\s+/g, " ").trim();
    expect(createHash("sha256").update(texto).digest("hex")).toBe(
      TEXTO_POR_VERSAO[DECISION_MAKERS_NOTICE_VERSION],
    );
  });
});
