import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * doc 19 Fase 5 — "Análise de IA".
 *
 * A tela já funcionava; o que estava errado era a geometria, e geometria se prova com número.
 * Esta spec mede os três entregáveis da fase na tela real:
 *
 *   1. **o campo é proporcional ao cartão** — media 320x66 dentro de um cartão de 888px,
 *      porque `Field` limita todo campo a `max-w-80`. Era o único campo da tela e o menor
 *      elemento acionável dela;
 *   2. **as colunas cabem na altura** — a lateral tinha 1278px de conteúdo contra 320px da
 *      coluna do resultado, e era ela quem fazia a PÁGINA inteira rolar (519px de transbordo
 *      em 1440x900, 1703px com uma análise aberta em 360px);
 *   3. **cada painel de apoio rola dentro de si** — nenhum rolava: a única barra de rolagem
 *      da tela era a do App Shell.
 *
 * A prova de (2) é feita em 1024x700 de propósito: é a menor área em que a tela ainda usa
 * duas colunas, e a galeria de análises prontas sozinha (catálogo do backend, sempre
 * presente) já é maior do que a altura disponível. Se a página não rola ali, ela não rola
 * porque a arquitetura da tela contém a rolagem — não porque havia pouco conteúdo.
 *
 * Abaixo de `lg` a página volta a rolar, e isso é deliberado (§5.5): empilhar duas áreas de
 * rolagem independentes numa tela de 360px seria pior do que a rolagem que a fase tirou. O
 * que se prova em 360px é que o campo continua ocupando a largura toda.
 */
const stamp = Date.now();
const adminEmail = `admin@fase5-analise-geometria-${stamp}.test`;
const orgDisplayName = `Fase5 Analise Geometria ${stamp}`;
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

/** Quanto o conteúdo transborda da área visível do App Shell — quem rola é o `<main>`. */
async function transbordoDaPagina(page: import("@playwright/test").Page): Promise<number> {
  return page.evaluate(() => {
    const main = document.querySelector("main");
    return main ? Math.round(main.scrollHeight - main.clientHeight) : -1;
  });
}

test("Análise de IA: campo proporcional ao cartão, colunas que cabem na altura e rolagem própria por painel", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);

  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: {
        nomeCompleto: "Admin Fase5 Analise Geometria",
        email: adminEmail,
        senha: E2E_TEST_PASSWORD,
      },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "11.222.333/0001-81",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Fase5 E2E" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, E2E_TEST_PASSWORD);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });

  // ─────────────────── 1. o campo de pergunta é proporcional ao cartão ────────────────────
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/intelligence/ai-analysis");
  await expect(page.getByRole("heading", { name: "Análise de IA", level: 1 })).toBeVisible();
  await expect(page.getByTestId("ai-analysis-gallery")).toBeVisible();

  const campo = page.locator("#analysis-prompt");
  const cartao = page.getByTestId("ai-analysis-composer");
  const caixaDoCampo = await campo.boundingBox();
  const caixaDoCartao = await cartao.boundingBox();
  expect(caixaDoCampo).not.toBeNull();
  expect(caixaDoCartao).not.toBeNull();

  // O cartão tem `px-4` (16px de cada lado): o campo deve ocupar praticamente toda a largura
  // útil. Antes desta fase ocupava 320 de 856 — 37%.
  const larguraUtil = caixaDoCartao!.width - 32;
  expect(caixaDoCampo!.width).toBeGreaterThan(larguraUtil * 0.95);
  expect(caixaDoCampo!.width).toBeGreaterThan(320);
  // E deixa de ser uma tira: quatro linhas, não três.
  expect(caixaDoCampo!.height).toBeGreaterThanOrEqual(90);

  // O campo é ancorado: continua visível sem rolar nada, que é o que "ancorado" quer dizer.
  await expect(campo).toBeInViewport();

  // ──────────── 2. as duas colunas cabem na altura: a página não rola em `lg+` ─────────────
  expect(await transbordoDaPagina(page)).toBeLessThanOrEqual(1);

  // A menor área em que a tela ainda usa duas colunas — e onde a galeria sozinha já é maior
  // do que a altura disponível.
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.waitForTimeout(500);
  expect(await transbordoDaPagina(page)).toBeLessThanOrEqual(1);

  // ────────────────────── 3. rolagem própria: a lateral e os painéis ──────────────────────
  const lateral = page.getByTestId("ai-analysis-aside");
  const galeria = page.getByTestId("ai-analysis-gallery");

  const rolagemPropria = await page.evaluate(() => {
    const medir = (testid: string) => {
      const el = document.querySelector(`[data-testid="${testid}"]`);
      if (!el) return null;
      return {
        overflowY: getComputedStyle(el).overflowY,
        rolaSozinho: el.scrollHeight > el.clientHeight + 1,
      };
    };
    return { lateral: medir("ai-analysis-aside"), galeria: medir("ai-analysis-gallery") };
  });

  expect(rolagemPropria.lateral?.overflowY).toBe("auto");
  expect(rolagemPropria.galeria?.overflowY).toBe("auto");
  // A galeria é o catálogo do backend: ela é maior do que o teto do painel, então rola.
  expect(rolagemPropria.galeria?.rolaSozinho).toBe(true);

  // Rolar a lateral até o fim não move a página: é isso que "sem arrastar a página" quer dizer.
  await lateral.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(galeria).toBeVisible();
  expect(await transbordoDaPagina(page)).toBeLessThanOrEqual(1);

  // ─────────────────────── 4. em 360px o campo continua inteiro ───────────────────────────
  await page.setViewportSize({ width: 360, height: 740 });
  await page.waitForTimeout(500);
  const caixaEstreita = await campo.boundingBox();
  const cartaoEstreito = await cartao.boundingBox();
  expect(caixaEstreita!.width).toBeGreaterThan(cartaoEstreito!.width - 40);
  expect(caixaEstreita!.height).toBeGreaterThanOrEqual(90);
});
