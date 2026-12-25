import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** O produto se chama CMPCP na tela: o nome antigo não pode voltar em frase nenhuma. */
const RAIZ = join(import.meta.dirname, "../../../..");
const PASTAS = ["apps/web/src", "apps/api/src", "infra/temporal/src", "packages/db/src"];
const NOME_ANTIGO = /(?<![\w/.\-@])(Pre-Sales|PreSales)(?![\w-]|\.[a-z])/;

function arquivos(pasta: string): string[] {
  return readdirSync(pasta).flatMap((nome) => {
    const caminho = join(pasta, nome);
    if (statSync(caminho).isDirectory()) return arquivos(caminho);
    return /\.tsx?$/.test(nome) && !/\.(test|spec)\./.test(nome) ? [caminho] : [];
  });
}

/** Comentário não é tela; a expressão que lê o texto JÁ GRAVADO aceita os dois nomes. */
const visivel = (texto: string) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, (bloco) => bloco.replace(/[^\n]/g, " "))
    .split("\n")
    .map((linha) =>
      /^\s*(\/\/|import )/.test(linha) || linha.includes("Pre-Sales|CMPCP") ? "" : linha,
    );

describe("o nome na tela é CMPCP", () => {
  it("nenhuma frase diz o nome antigo", () => {
    const achados = PASTAS.flatMap((p) => arquivos(join(RAIZ, p))).flatMap((arquivo) =>
      visivel(readFileSync(arquivo, "utf8")).flatMap((linha, i) =>
        NOME_ANTIGO.test(linha) ? [`${arquivo.slice(RAIZ.length + 1)}:${i + 1}`] : [],
      ),
    );
    expect(achados).toEqual([]);
  });
});
