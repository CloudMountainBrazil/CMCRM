import { test, expect, type Page } from "@playwright/test";

/*
 * Fase 11 do Gate D — Administração parte 1 (doc 05 §9.7/§10 Roteiro F/§13,
 * doc 07 §2.17). `login()` duplicado de `meetings.spec.ts`/
 * `opportunities.spec.ts` pelo mesmo motivo documentado lá. As rotas de
 * `/app/admin/*` exigem `canManageTeam` (guard, doc 08 decisão 17) e o
 * cenário só é lido do `localStorage` quando setado via interação real (o
 * switch da UI) — uma navegação `page.goto` fixa o cenário só para aquele
 * carregamento (mesmo achado documentado em `routes.spec.ts`), por isso
 * `gotoAdmin` re-anexa `?scenario=usuario-gestor` (ou `&scenario=`) a cada
 * navegação, não só na primeira.
 */
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill("alvaro.sakae@cloudmountain.com.br");
  await page.getByLabel("Senha").fill("senha-de-teste");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/app\/today$/);
}

async function gotoAdmin(page: Page, path: string) {
  const separator = path.includes("?") ? "&" : "?";
  await page.goto(`${path}${separator}scenario=usuario-gestor`);
}

test.describe("Fase 11 — Administração parte 1", () => {
  test("Organização: dados de branding e assinatura somente leitura, dado real", async ({ page }) => {
    await login(page);
    await gotoAdmin(page, "/app/admin/organization");
    await expect(page.locator("h1")).toHaveText("Dados e branding");
    await expect(page.getByText("Somente leitura")).toBeVisible();
    await expect(page.getByText("CloudMountain Solutions Brasil")).toBeVisible();
    await expect(page.getByText("12.345.678/0001-90")).toBeVisible();
    await expect(page.getByText("Enterprise")).toBeVisible();
    await expect(page.getByText("10 de 25 em uso")).toBeVisible();
    await page.getByRole("button", { name: "Editar no CMSaaS" }).click();
    await expect(page.getByText("Gerenciado pelo CMSaaS — abra o CMSaaS para editar.")).toBeVisible();
  });

  test("Usuários: tabela real com 6 usuários e convite pendente de Bruno Lima", async ({ page }) => {
    await login(page);
    await gotoAdmin(page, "/app/admin/users");
    await expect(page.locator("h1")).toHaveText("Usuários e equipes");
    const brunoRow = page.locator("tr").filter({ has: page.getByRole("cell", { name: "Bruno Lima" }) });
    await expect(brunoRow.getByText("Convite pendente")).toBeVisible();
    const alvaroRow = page.locator("tr").filter({ has: page.getByRole("cell", { name: "Álvaro Sakae" }) });
    await expect(alvaroRow.getByText("Ativo")).toBeVisible();
    await expect(alvaroRow.getByText("Executivo Comercial")).toBeVisible();
  });

  test("Perfis de acesso: 4 perfis reais, Executivo Comercial com as 6 categorias do wireframe", async ({ page }) => {
    await login(page);
    await gotoAdmin(page, "/app/admin/users");
    await page.getByRole("tab", { name: "Perfis de acesso" }).click();
    await page.getByRole("button", { name: "Executivo Comercial" }).click();
    await expect(page.getByText("Ver, criar, editar").first()).toBeVisible();
    await expect(page.getByText("Somente as próprias")).toBeVisible();
    await expect(page.getByText("Apenas das próprias contas")).toBeVisible();
    const restricted = page.getByText("Sem acesso");
    await expect(restricted).toHaveCount(2); // Relatórios + Administração

    await page.getByRole("button", { name: "Visualizador" }).click();
    await expect(page.getByText("Somente leitura").first()).toBeVisible();
  });

  test("Equipes (/app/admin/teams): 3 equipes reais com gestor e contagem de membros", async ({ page }) => {
    await login(page);
    await gotoAdmin(page, "/app/admin/teams");
    await expect(page.locator('[role="tab"][aria-selected="true"]')).toHaveText("Equipes");
    await expect(page.getByText("Enterprise", { exact: true })).toBeVisible();
    await expect(page.getByText("Governo e Infraestrutura")).toBeVisible();
    await expect(page.getByText("Pré-vendas", { exact: true })).toBeVisible();
    await expect(page.getByText("Gestor: Renata Souza").first()).toBeVisible();
  });

  test("Pipelines: editar etapa existente e criar nova etapa (interações reais)", async ({ page }) => {
    await login(page);
    await gotoAdmin(page, "/app/admin/pipelines");
    await expect(page.locator("h1")).toHaveText("Pipelines e etapas");
    await expect(page.getByText(/7 etapas: Novo Lead → Qualificação/)).toBeVisible();

    await page.getByRole("button", { name: "Editar etapas" }).click();
    const qualificacaoRow = page.locator("div").filter({ hasText: /^2\. Qualificação/ }).first();
    await qualificacaoRow.getByRole("button", { name: "Editar" }).click();
    const entryField = page.getByLabel("Critério de entrada");
    await entryField.fill("Primeiro contato realizado e dor inicial mapeada.");
    await page.getByRole("button", { name: "Salvar" }).click();
    await expect(page.getByText('Etapa "Qualificação" atualizada.').first()).toBeVisible();
    await expect(page.getByText("Entrada: Primeiro contato realizado e dor inicial mapeada.")).toBeVisible();

    await page.getByRole("button", { name: "+ Etapa" }).click();
    await page.getByLabel("Nome").fill("Validação técnica");
    await page.getByRole("button", { name: "Criar etapa" }).click();
    await expect(page.getByText('Etapa "Validação técnica" criada.').first()).toBeVisible();
    await expect(page.getByText(/Validação técnica → Ganha/)).toBeVisible();
  });

  test("Integrações: grade com os 6 cartões reais do wireframe", async ({ page }) => {
    await login(page);
    await gotoAdmin(page, "/app/admin/integrations");
    await expect(page.locator("h1")).toHaveText("Integrações");
    await expect(page.getByText("Google Workspace")).toBeVisible();
    await expect(page.getByText("PreSales Compliance Platform")).toBeVisible();
    const presalesCard = page.getByTestId("integration-presales-compliance");
    await expect(presalesCard.getByText("Atenção")).toBeVisible();
    const microsoftCard = page.getByTestId("integration-microsoft");
    await expect(microsoftCard.getByText("Não configurado")).toBeVisible();
  });

  test('interação "conectar integração simulada": Microsoft 365 passa de Não configurado a Saudável', async ({ page }) => {
    await login(page);
    await gotoAdmin(page, "/app/admin/integrations");
    const microsoftCard = page.getByTestId("integration-microsoft");
    await microsoftCard.getByRole("button", { name: "Conectar" }).click();
    await expect(page.getByText("Conectando…")).toBeVisible();
    await expect(microsoftCard.getByText("Saudável")).toBeVisible({ timeout: 3000 });
    await expect(page.getByText("Microsoft 365 conectado. Sincronização iniciada.").first()).toBeVisible();
  });

  test("Google Workspace: página dedicada com ação Sincronizar/Desconectar", async ({ page }) => {
    await login(page);
    await gotoAdmin(page, "/app/admin/integrations/google");
    await expect(page.locator("h1")).toHaveText("Google Workspace");
    await expect(page.getByText("Saudável")).toBeVisible();
    await expect(page.getByRole("button", { name: "Sincronizar" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Desconectar" })).toBeVisible();
  });

  test("WhatsApp: página dedicada mostra a tabela real dos 3 números do modelo híbrido", async ({ page }) => {
    await login(page);
    await gotoAdmin(page, "/app/admin/integrations/whatsapp");
    await expect(page.locator("h1")).toHaveText("WhatsApp comercial");
    await expect(page.getByText("+55 11 ****-1234")).toBeVisible();
    await expect(page.getByText("+55 11 ****-5521")).toBeVisible();
    await expect(page.getByText("+55 11 ****-8890")).toBeVisible();
  });

  test('Roteiro F ponta a ponta: abrir integração com erro → entender impacto → reconectar → observar retomada (sem mensagem técnica)', async ({
    page,
  }) => {
    await login(page);

    // 1. abrir integração com erro
    await gotoAdmin(page, "/app/admin/integrations/google?integrationError=1");
    await expect(page.getByText("Erro", { exact: true })).toBeVisible();

    // 2. entender impacto — mensagem em linguagem simples, sem jargão técnico
    const impact = page.getByText(/Você não vai receber novos e-mails/);
    await expect(impact).toBeVisible();
    await expect(page.getByText(/exception|stack|TS[0-9]|undefined is not|null pointer/i)).toHaveCount(0);

    // 3. reconectar
    await page.getByRole("button", { name: "Reconectar" }).click();
    await expect(page.getByText("Reconectando…")).toBeVisible();

    // 4. observar retomada
    await expect(page.getByText("Saudável")).toBeVisible({ timeout: 3000 });
    await expect(page.getByText("Google Workspace reconectado. Sincronização retomada.").first()).toBeVisible();
    await expect(page.getByText("Você não vai receber novos e-mails")).toHaveCount(0);
  });

  test("sem estouro horizontal em 1366px e 390px", async ({ page }) => {
    await login(page);
    const paths = [
      "/app/admin/organization",
      "/app/admin/users",
      "/app/admin/teams",
      "/app/admin/pipelines",
      "/app/admin/integrations",
      "/app/admin/integrations/google",
      "/app/admin/integrations/microsoft",
      "/app/admin/integrations/whatsapp",
    ];
    const widths = [1366, 390];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of paths) {
        await test.step(`${width}px — ${path}`, async () => {
          await gotoAdmin(page, path);
          await expect(page.locator("h1")).toBeVisible();
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect(overflow).toBeLessThanOrEqual(1);
        });
      }
    }
  });
});
