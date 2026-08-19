import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * **Fase 0 do doc 19 (Reinventário) — prova da fundação de interface.**
 *
 * Prova, no navegador real e com login real, que os quatro padrões de composição criados pela
 * Fase 0 renderizam pelo build desta aplicação: cabeçalho de página, cartão de bloco, faixa de
 * KPI com anatomia única e estado vazio sempre com ação.
 *
 * ⚠ **O que esta spec NÃO prova.** Ela não é o gate do `@source` do Tailwind. A tentativa
 * óbvia era usá-la para isso — o pacote foi promovido para
 * `production/packages/design-system` e a raiz de scan do Tailwind mudou de lugar, uma
 * alteração que falha em silêncio (nada quebra no build, nada aparece no typecheck; os
 * gráficos só somem da tela). Ao remover o `@source` de propósito para verificar que esta spec
 * detectava a regressão, **ela continuou verde**: contra `vite dev` o `getComputedStyle` ainda
 * devolve um `aspect-ratio` real. Só o BUILD revela — `aspect-video` cai de 3 para 0
 * ocorrências no CSS gerado. Esse gate vive em `apps/web/scripts/check-design-system-css.mjs`
 * (`pnpm --filter web verify:ds-css`), medindo o artefato de produção.
 *
 * As asserções de gráfico abaixo continuam valendo pelo que realmente afirmam — que o
 * `ResponsiveContainer` conseguiu altura e o recharts desenhou os setores —, não como prova de
 * geração de CSS.
 *
 * Rodar contra a rota `/app/patterns` (o catálogo) em vez de contra uma tela de negócio é
 * deliberado: o catálogo renderiza os padrões todos sem depender de nenhum dado semeado.
 */

const stamp = Date.now();
const adminEmail = `admin@fase0-patterns-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase0 Patterns ${stamp}`;

const BREAKPOINTS = [
  { name: "1440", width: 1440, height: 900 },
  { name: "1024", width: 1024, height: 768 },
  { name: "768", width: 768, height: 1024 },
  { name: "360", width: 360, height: 740 },
] as const;

async function loginAsAdmin(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);
}

test("catálogo de padrões: cabeçalho, cartão, KPI e estado vazio renderizados pelo build real, com as classes do design system geradas", async ({
  page,
}) => {
  test.setTimeout(120_000);

  const bootstrapResponse = await page.request.post(
    `${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`,
    {
      data: {
        admin: { nomeCompleto: "Admin Fase0 Patterns", email: adminEmail, senha: adminPassword },
        organization: {
          nomeExibicao: orgDisplayName,
          razaoSocial: `${orgDisplayName} Ltda`,
          cnpj: "44.555.666/0001-77",
          pais: "Brasil",
          fusoHorario: "America/Sao_Paulo",
          moeda: "BRL",
        },
        teams: [{ nome: "Equipe Fase0" }],
      },
    },
  );
  expect(bootstrapResponse.ok()).toBeTruthy();

  await loginAsAdmin(page);
  await page.goto("/app/patterns");
  await expect(page.getByRole("heading", { level: 1, name: "Catálogo de padrões" })).toBeVisible();

  // ── 1. Cabeçalho de página ────────────────────────────────────────────────────────────
  // Um h1 por rota, e o cabeçalho de exemplo dentro do catálogo mantém a mesma anatomia.
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(2);
  await expect(page.getByText("CloudMountain Tecnologia")).toBeVisible();

  // ── 2. Faixa de KPI com anatomia única ────────────────────────────────────────────────
  const kpiRow = page.locator('[data-slot="kpi-row"]');
  await expect(kpiRow).toBeVisible();
  const kpiCards = kpiRow.locator('[data-slot="kpi-card"]');
  await expect(kpiCards).toHaveCount(4);

  /**
   * Os quatro cartões têm que ter a MESMA altura — o defeito original do Meu Dia é justamente
   * o quarto KPI com anatomia diferente dos outros três. Alturas iguais são a consequência
   * mensurável de a anatomia ser única.
   */
  const heights = await kpiCards.evaluateAll((nodes) =>
    nodes.map((node) => Math.round(node.getBoundingClientRect().height)),
  );
  expect(new Set(heights).size).toBe(1);

  /** O rótulo vem antes do valor em TODOS eles — nenhum invertido. */
  const firstLines = await kpiCards.evaluateAll((nodes) =>
    nodes.map((node) => node.firstElementChild?.textContent ?? ""),
  );
  expect(firstLines).toEqual([
    "Receita do mês",
    "Saúde da carteira",
    "Tempo médio de resposta",
    "Oportunidades abertas",
  ]);

  /** Score com escala explícita: "48" nunca aparece sozinho. */
  await expect(page.getByText("de 100").first()).toBeVisible();

  // ── 3. Cartão de bloco: a superfície é gerada de verdade ──────────────────────────────
  const cardStyles = await page
    .locator('[data-slot="kpi-card"]')
    .first()
    .evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        borderRadius: style.borderTopLeftRadius,
        borderWidth: style.borderTopWidth,
        backgroundColor: style.backgroundColor,
        paddingLeft: style.paddingLeft,
      };
    });
  expect(cardStyles.borderRadius).not.toBe("0px");
  expect(cardStyles.borderWidth).not.toBe("0px");
  expect(cardStyles.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  expect(cardStyles.paddingLeft).not.toBe("0px");

  // ── 4. Estado vazio SEMPRE com ação ───────────────────────────────────────────────────
  await expect(page.getByRole("button", { name: "Criar meta" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Limpar filtros" })).toBeVisible();

  // ── 5. O gráfico do catálogo desenha de verdade ───────────────────────────────────────
  /**
   * O `ResponsiveContainer` do recharts precisa de uma altura real para desenhar; sem ela
   * renderiza só a legenda (uma div comum) e o gráfico "existe" sem nunca aparecer. As
   * asserções abaixo medem exatamente isso — altura real e setores desenhados —, e não a
   * geração de CSS, que é gate do `verify:ds-css` (ver o cabeçalho deste arquivo).
   */
  const chart = page.locator('[data-slot="chart"]');
  await expect(chart).toBeVisible();
  const chartStyles = await chart.evaluate((node) => {
    const style = getComputedStyle(node);
    return { aspectRatio: style.aspectRatio, maxWidth: style.maxWidth, display: style.display };
  });
  expect(chartStyles.aspectRatio).not.toBe("auto");
  expect(chartStyles.display).toBe("flex");

  /** E o gráfico chegou de fato a desenhar — não só a legenda. */
  await expect(chart.locator("svg.recharts-surface")).toBeVisible();
  await expect(chart.locator("path.recharts-sector")).toHaveCount(3);

  const chartBox = await chart.boundingBox();
  expect(chartBox?.height ?? 0).toBeGreaterThan(80);

  // ── 6. Captura em cada largura ────────────────────────────────────────────────────────
  for (const breakpoint of BREAKPOINTS) {
    await page.setViewportSize({ width: breakpoint.width, height: breakpoint.height });
    await page.waitForTimeout(300);

    /** Nenhuma largura pode produzir rolagem horizontal do documento. */
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `rolagem horizontal em ${breakpoint.width}px`).toBeLessThanOrEqual(1);

    await page.screenshot({
      path: `test-results/fase0-patterns-${breakpoint.name}.png`,
      fullPage: true,
    });
  }
});
