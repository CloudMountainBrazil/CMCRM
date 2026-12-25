// @vitest-environment node
/// <reference types="node" />
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ajudaDaTela, SECOES_POR_TELA, urlDoManual } from "./manual.js";

const MANUAIS = resolve(process.cwd(), "../../manuais");
const GERADOR = join(MANUAIS, "build-manual.mjs");
const temporario = mkdtempSync(join(tmpdir(), "manual-"));
afterAll(() => rmSync(temporario, { recursive: true, force: true }));

describe("endereços do manual", () => {
  it("escolhe a edição da instalação", () => {
    expect(urlDoManual("usuario", false)).toBe("/manuais/manual-usuario.html");
    expect(urlDoManual("administracao", true)).toBe("/manuais/manual-administracao-com-cmpcp.html");
  });

  it("abre a seção da tela; sem seção, o índice", () => {
    expect(ajudaDaTela("/app/tasks", false)).toBe("/manuais/manual-usuario.html#tela-tarefas");
    expect(ajudaDaTela("/app/admin/users", true)).toBe(
      "/manuais/manual-administracao-com-cmpcp.html#tela-usuarios",
    );
    expect(ajudaDaTela("/app/today", false)).toBe("/manuais/manual-usuario.html");
    expect(ajudaDaTela("/app/admin/pipelines", false)).toBe("/manuais/manual-administracao.html");
    expect(ajudaDaTela("/app/tasksX", false)).toBe("/manuais/manual-usuario.html");
  });
});

describe("manual gerado", () => {
  const saida = join(temporario, "saida");
  const pagina = (nome: string) => readFileSync(join(saida, nome), "utf8");
  beforeAll(() => {
    execFileSync(process.execPath, [GERADOR, "--saida", saida]);
  });

  it("tem toda âncora citada pelo app, nas duas edições", () => {
    for (const comCmpcp of [false, true]) {
      for (const { manual, ancora } of SECOES_POR_TELA) {
        const [arquivo] = urlDoManual(manual, comCmpcp).split("/").slice(-1);
        expect(pagina(arquivo!)).toContain(`id="${ancora}"`);
      }
    }
  });

  it("toda seção `tela-` do manual é usada pelo app", () => {
    const fontes = ["MANUAL_DO_USUARIO.md", "MANUAL_DE_ADMINISTRACAO.md"]
      .map((f) => readFileSync(join(MANUAIS, f), "utf8"))
      .join("\n");
    const noManual = [...fontes.matchAll(/\{#(tela-[a-z0-9-]+)\}/g)].map((m) => m[1]);
    expect(new Set(noManual)).toEqual(new Set(SECOES_POR_TELA.map((s) => s.ancora)));
  });

  it("não tem script dentro da página nem endereço de fora", () => {
    const html = pagina("manual-usuario.html");
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)/);
    expect(html).not.toMatch(/\son[a-z]+=|https?:\/\//);
  });

  it("separa as edições com e sem CMPCP", () => {
    expect(pagina("manual-usuario.html")).toContain("o menu não mostra");
    expect(pagina("manual-usuario-com-cmpcp.html")).not.toContain("o menu não mostra");
  });
});

describe("o build do manual", () => {
  function gerar(nome: string, usuario: string, arquivos: string[] = []) {
    const fonte = join(temporario, nome);
    mkdirSync(join(fonte, "imagens"), { recursive: true });
    mkdirSync(join(fonte, "videos"), { recursive: true });
    for (const arquivo of arquivos) writeFileSync(join(fonte, arquivo), "x");
    writeFileSync(join(fonte, "MANUAL_DO_USUARIO.md"), `<!-- capitulo: U -->\n${usuario}`);
    writeFileSync(
      join(fonte, "MANUAL_DE_ADMINISTRACAO.md"),
      "<!-- capitulo: A -->\n# Adm\n\n## Pessoas {#pessoas}\n",
    );
    const saida = join(fonte, "saida");
    const r = spawnSync(process.execPath, [GERADOR, "--fonte", fonte, "--saida", saida], {
      encoding: "utf8",
    });
    return { codigo: r.status, erros: r.stderr, saida };
  }

  it.each([
    ["ancora", "[x](#nao-existe)", "âncora inexistente"],
    ["irmao", "[x](MANUAL_DE_ADMINISTRACAO.md#nao-existe)", "âncora inexistente"],
    ["arquivo", "[x](outra.html)", "link quebrado"],
    ["imagem", "**[PRINT: falta.png | tela]**", "arquivo ausente"],
    ["modo", "<!-- modo:com-cmpcp -->\ntexto", "nunca foi fechado"],
    ["repetida", "## A {#a}\n\n## B {#a}", "âncora repetida"],
    ["reservada", "## A {#busca}", "âncora repetida"],
  ])("falha com %s quebrado e não grava nada", (nome, texto, mensagem) => {
    const r = gerar(nome, `# U\n\n${texto}\n`);
    expect(r.codigo).toBe(1);
    expect(r.erros).toContain(mensagem);
    expect(existsSync(r.saida)).toBe(false);
  });

  it("monta imagem ampliável e vídeo com legenda, capa e capa na impressão", () => {
    const r = gerar(
      "midia",
      "# U\n\n**[PRINT: a.png | a tela]**\n\n**[VIDEO: v.mp4 | o vídeo | capa: a.png | legenda: v.vtt]**\n",
      ["imagens/a.png", "videos/v.mp4", "videos/v.vtt"],
    );
    expect(r.erros).toBe("");
    const html = readFileSync(join(r.saida, "manual-usuario.html"), "utf8");
    expect(html).toContain('class="ampliavel" src="imagens/a.png"');
    expect(html).toContain('poster="imagens/a.png"');
    expect(html).toContain('<track kind="captions" src="videos/v.vtt"');
    expect(html).toContain('<img class="capa-impressa" src="imagens/a.png"');
    expect(existsSync(join(r.saida, "videos/v.mp4"))).toBe(true);
  });
});
