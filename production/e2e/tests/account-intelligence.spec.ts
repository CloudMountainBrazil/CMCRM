import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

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
  // Fase 6 do doc 14: a geração passou a produzir uma análise estruturada inteira (7 seções)
  // numa chamada — leva mais tempo de modelo que a versão de 2 campos da Fase 16.
  test.setTimeout(420_000);
  const stamp = Date.now();
  const adminEmail = `admin@fase16-ai-e2e-${stamp}.test`;
  const adminPassword = E2E_TEST_PASSWORD;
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
  // Fase 6 do doc 14: a aba passou a mostrar os fatos determinísticos SEM custo, e a análise
  // de IA virou um cache explícito com o botão ao lado ("Enriquecer" → "Gerar análise").
  await expect(page.getByText("Análise de IA ainda não gerada")).toBeVisible();
  await expect(page.getByText("Health score da conta")).toBeVisible();

  // --- sob demanda: o botão dispara o fluxo real, mesmo sem contato novo ----------------
  await page.getByRole("button", { name: "Gerar análise" }).click();
  // `getByText("Concluído")` sem escopo casa também com o rodapé de jobs ("Sincronização de
  // calendário — concluído"), o que torna a asserção não determinística: passa ou quebra por
  // strict mode dependendo de quais jobs rodaram antes. Escopado ao painel de Inteligência.
  await expect(page.getByRole("button", { name: "Atualizar análise" })).toBeVisible({
    timeout: 240_000,
  });
  await expect(page.getByText("Análise de IA em cache")).toBeVisible();
  // Fase 6 do doc 14: a resposta em texto livre DEIXOU de ser um final aceitável para este
  // agente (`requiresStructuredTerminal` em `agent-runtime.ts`) — o schema é obrigatório, e é
  // por isso que o sumário executivo pode ser exigido aqui, o que a versão anterior deste
  // teste explicitamente não podia fazer.
  await expect(page.getByText("Sumário executivo")).toBeVisible();

  // --- cooldown real (achado MÉDIO da revisão de segurança desta fase): reclicar em
  // "Enriquecer" logo em seguida é bloqueado com erro real e visível — controle de custo
  // real (Econodata + orçamento de IA), não só um gap registrado.
  await page.getByRole("button", { name: "Atualizar análise" }).click();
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
  // Sem clicar em nada — a análise já foi disparada pelo servidor na transição false→true, e o
  // painel consolida o resultado no cache assim que a execução conclui.
  await expect(page.getByText("Análise de IA em cache")).toBeVisible({ timeout: 240_000 });
  await expect(page.getByText("Sumário executivo")).toBeVisible();
});
