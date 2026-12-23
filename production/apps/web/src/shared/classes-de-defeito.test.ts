import { describe, expect, it } from "vitest";
import { formatCurrencyBRL } from "./currency.js";
import { formatDecimalBR, formatFileSize } from "./number.js";

/**
 * K-CRM-D, varredura por classe. Parte estática: lê o fonte do web (`?raw`, mesmo padrão de
 * `AdminAuditTrailPage.test.tsx`) e reprova a FORMA do defeito, não uma lista de arquivos.
 */
const fontes = import.meta.glob<string>(["../**/*.ts", "../**/*.tsx", "!../**/*.test.*"], {
  eager: true,
  import: "default",
  query: "?raw",
});

function achados(padrao: RegExp, ignorar?: RegExp): string[] {
  const out: string[] = [];
  for (const [arquivo, texto] of Object.entries(fontes)) {
    texto.split("\n").forEach((linha, indice) => {
      const corte = linha.indexOf("//");
      const codigo = (corte >= 0 ? linha.slice(0, corte) : linha).trim();
      if (codigo.startsWith("*") || codigo.startsWith("/*")) return;
      if (padrao.test(codigo) && !ignorar?.test(codigo)) out.push(`${arquivo}:${indice + 1}`);
    });
  }
  return out;
}

describe("classe (e): nenhuma janela nativa do navegador", () => {
  it("sem window.alert/confirm/prompt", () => {
    expect(achados(/\bwindow\.(?:alert|confirm|prompt)\(|(?<![.\w])(?:alert|prompt)\(/)).toEqual(
      [],
    );
  });
});

describe("classe (d): decimal sempre em pt-BR", () => {
  it("sem toFixed em texto (só coordenada de gráfico SVG)", () => {
    expect(achados(/\.toFixed\(/, /[xy]\.toFixed\(1\)|MIN_OUTER_PCT|CASAS_MAXIMAS/)).toEqual([]);
  });

  it("formatDecimalBR e tamanho de arquivo usam vírgula", () => {
    expect(formatDecimalBR(1.5, 1)).toBe("1,5");
    expect(formatFileSize(1.5 * 1024 * 1024)).toBe("1,5 MB");
  });

  it("moeda sem valor não vira 'R$ NaN' nem 'R$ 0,00'", () => {
    expect(formatCurrencyBRL(undefined)).toBe("—");
    expect(formatCurrencyBRL(Number.NaN)).toBe("—");
    expect(formatCurrencyBRL(null)).toBe("—");
  });
});

describe("classe (a): ID cru", () => {
  it("nenhum prefixo de ID cortado para a tela", () => {
    expect(achados(/(?:\bid|Id)\??\.slice\(0, ?\d\)/)).toEqual([]);
  });
});

describe("nada em caixa alta (ordem do dono, 23/12)", () => {
  it("nenhuma classe nem estilo põe texto em maiúsculas; sigla se escreve maiúscula no texto", () => {
    const css = import.meta.glob<string>("../styles.css", {
      eager: true,
      import: "default",
      query: "?raw",
    });
    expect(achados(/["'`\s]uppercase["'`\s;]|textTransform:\s*["']uppercase/)).toEqual([]);
    expect(Object.values(css).join("")).not.toMatch(/uppercase/);
  });
});
