// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * LOTE12: código de decisão, fase ou documento não aparece para quem usa. Lê os textos do código
 * (não os comentários) da tela, da API e do worker. Ficam de fora o que não vira tela: descrição
 * do Swagger, log, catálogo interno de agentes do worker e o manifesto da exportação.
 */
const CODIGOS = [
  "D\\d{1,2}|D-[A-Z]{4,}|F\\d{1,2}|N\\d|R\\d{1,2}-\\d+",
  "(?:CRM|CMCRM|S-CRM|U-CRMB|N-CRM)-[A-Z0-9]*\\d[A-Z0-9-]*",
  "ADR \\d+|doc \\d{2}|cdc16",
].map((c) => new RegExp(String.raw`(?<![\w/#.-])(?:${c})(?![\w-])`));
const producao = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const FORA = /agent-catalog|tenant-export/;

function arquivos(dir: string, saida: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", "dist", "test", "migrations", "scripts"].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) arquivos(p, saida);
    else if (/\.tsx?$/.test(e.name) && !/\.(spec|test)\./.test(e.name) && !FORA.test(p))
      saida.push(p);
  }
  return saida;
}

function naoViraTela(no: ts.Node): boolean {
  if (ts.isDecorator(no)) return /^@Api/.test(no.getText());
  return ts.isCallExpression(no) && /(^|\.)(logger|console|log)\./.test(no.expression.getText());
}

describe("textos do produto", () => {
  it("não mostram código interno", () => {
    const achados: string[] = [];
    for (const raiz of ["apps/web/src", "apps/api/src", "infra/temporal/src", "packages"]) {
      for (const f of arquivos(path.join(producao, raiz))) {
        const fonte = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true);
        const ver = (no: ts.Node): void => {
          if (naoViraTela(no)) return;
          const texto =
            ts.isStringLiteralLike(no) || ts.isJsxText(no) || ts.isTemplateLiteralToken(no)
              ? no.text
              : "";
          // Comentário dentro de SQL não vai à tela.
          const visivel = texto
            .split("\n")
            .map((linha) => linha.split("--")[0])
            .join("\n");
          if (CODIGOS.some((c) => c.test(visivel)))
            achados.push(`${path.relative(producao, f)}: ${texto.trim()}`);
          ts.forEachChild(no, ver);
        };
        ver(fonte);
      }
    }
    expect(achados).toEqual([]);
  }, 60_000);
});
