import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * CRM-VIDEO2 (D3), por CLASSE: toda rota gravada em `notifications.route` pelo servidor aponta
 * para uma página do web, e as páginas do web moram sob `/app`. `/opportunities/<id>` (sem o
 * prefixo) é rota inexistente: o clique no sino não leva a lugar nenhum.
 */
function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return arquivos(caminho);
    return caminho.endsWith(".ts") ? [caminho] : [];
  });
}

describe("CRM-VIDEO2 D3: rotas dos avisos do sino", () => {
  it("nenhum `route:` de aviso começa fora de /app", () => {
    const raiz = join(__dirname, "../../src/modules");
    const ruins: string[] = [];
    for (const arquivo of arquivos(raiz)) {
      const linhas = readFileSync(arquivo, "utf8").split("\n");
      linhas.forEach((linha, i) => {
        const m = /\broute:\s*[`"'](\/[^`"']*)/.exec(linha);
        if (m && !/^\/app(\/|$|\?)/.test(m[1] ?? "")) ruins.push(`${arquivo}:${i + 1} ${m[1]}`);
      });
    }
    expect(ruins).toEqual([]);
  });
});
