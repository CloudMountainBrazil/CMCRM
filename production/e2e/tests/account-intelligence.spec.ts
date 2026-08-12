import "dotenv/config";
import { test, expect } from "@playwright/test";

/**
 * doc 12 Fase 16 (§3), critério de validação real: "conta real marcada como estratégica
 * dispara enriquecimento automático com contatos reais aparecendo; conta não-estratégica só
 * enriquece sob demanda; análise real de mapa de influência/SOW real gerada com evidência
 * real citada". Chamada de IA REAL (OpenAI, mesma credencial `OPENAI_API_KEY` do host) — o
 * agente `inteligencia-conta` roda de ponta a ponta de verdade.
 *
 * Achado honesto que dimensiona o que este teste PROVA: nenhuma credencial real
 * `ECONODATA_API_KEY` foi provisionada nesta sessão (mesma situação já registrada para
 * Google/Microsoft na Fase 7) — o passo de busca de contatos reais falha com um erro real e
 * visível (`EconodataNotConfiguredError`, nunca simula sucesso), e a síntese de IA roda mesmo
 * assim sobre o que existe (zero contatos, histórico real vazio), produzindo uma análise
 * honesta ("nenhum contato disponível"). O que este teste prova de ponta a ponta: (1) o
 * gatilho automático real dispara ao marcar a conta como estratégica (transição
 * false→true), nunca em conta comum; (2) o botão manual "Enriquecer" dispara o mesmo fluxo
 * real sob demanda; (3) a análise real chega até a tela (`/app/companies/:id`, aba
 * "Inteligência"), com o mesmo mecanismo `evidence` já usado por `propose_suggestion`.
 */
test("inteligência de conta: gatilho automático real (estratégica) vs. sob demanda (comum), análise real de IA chega na tela", async ({ page, request }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const adminEmail = `admin@fase16-ai-e2e-${stamp}.test`;
  const adminPassword = "SenhaForte123!";
  const orgDisplayName = `Fase16 AccountIntel E2E ${stamp}`;

  const bootstrapResponse = await request.post(`${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase16 E2E", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "11.222.333/0001-44",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Fase16 E2E" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);

  // --- 1. Empresa COMUM (não estratégica) — enriquecimento nunca dispara sozinho --------
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(`Empresa Comum ${stamp}`);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await expect(page.getByText(`Empresa Comum ${stamp}`)).toBeVisible();
  await page.getByText(`Empresa Comum ${stamp}`).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);

  await page.getByRole("tab", { name: "Inteligência" }).click();
  await expect(page.getByText("Nenhuma análise gerada ainda")).toBeVisible();

  // --- sob demanda: botão "Enriquecer" dispara o fluxo real, mesmo sem contato novo -----
  await page.getByRole("button", { name: "Enriquecer" }).click();
  // `getByText("Concluído")` sem escopo casa também com o rodapé de jobs ("Sincronização de
  // calendário — concluído"), o que torna a asserção não determinística: passa ou quebra por
  // strict mode dependendo de quais jobs rodaram antes. Escopado ao painel de Inteligência.
  await expect(
    page.getByRole("tabpanel").getByText("Concluído", { exact: true }),
  ).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("Disparo manual", { exact: false })).toBeVisible();
  // Visão geral real da IA (achado real desta fase: sem dado nenhum — nem contato, nem
  // oportunidade —, o modelo real às vezes responde em texto livre sem citar `evidence`
  // estruturado; mesmo caminho honesto já usado pelos outros 7 agentes, `agent-runtime.ts`
  // "modelo respondeu sem chamar nenhuma tool terminal" — por isso este teste não presume
  // que `evidence`/mapa de influência estruturado sempre aparece, só que a análise real roda).
  await expect(page.getByRole("heading", { name: "Visão geral" })).toBeVisible();

  // --- cooldown real (achado MÉDIO da revisão de segurança desta fase): reclicar em
  // "Enriquecer" logo em seguida é bloqueado com erro real e visível — controle de custo
  // real (Econodata + orçamento de IA), não só um gap registrado.
  await page.getByRole("button", { name: "Enriquecer" }).click();
  await expect(page.getByText("já teve um enriquecimento", { exact: false })).toBeVisible({ timeout: 10_000 });

  // --- 2. Empresa ESTRATÉGICA — marcar dispara o MESMO fluxo real automaticamente -------
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(`Empresa Estrategica ${stamp}`);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await expect(page.getByText(`Empresa Estrategica ${stamp}`)).toBeVisible();
  await page.getByText(`Empresa Estrategica ${stamp}`).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);

  await page.getByRole("button", { name: "Editar" }).click();
  await page.locator("#edit-company-strategic").check();
  await page.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(page.getByRole("button", { name: "Editar" })).toBeVisible(); // dialog fechado = PATCH concluído (gatilho automático já disparado no servidor)

  await page.getByRole("tab", { name: "Inteligência" }).click();
  await expect(page.getByText("Conta estratégica — enriquecimento automático real", { exact: false })).toBeVisible();
  // Sem clicar em "Enriquecer" — a análise já foi disparada pelo servidor na transição false→true.
  // `getByText("Concluído")` sem escopo casa também com o rodapé de jobs ("Sincronização de
  // calendário — concluído"), o que torna a asserção não determinística: passa ou quebra por
  // strict mode dependendo de quais jobs rodaram antes. Escopado ao painel de Inteligência.
  await expect(
    page.getByRole("tabpanel").getByText("Concluído", { exact: true }),
  ).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("Disparo automático", { exact: false })).toBeVisible();
});
