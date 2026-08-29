import "dotenv/config";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * F2 do programa CMCRM (aba "Stakeholders" da Oportunidade 360, doc 10 §3) — critério central:
 * todo contato já cadastrado na empresa aparece como CANDIDATO automático, mas nenhum vira
 * stakeholder real sem confirmação explícita; confirmar herda sugestão do cadastro da empresa
 * e grava um registro próprio desta oportunidade (não altera `people`); desconfirmar volta o
 * contato para candidato, sem apagar a pessoa.
 */
const stamp = Date.now();
const adminEmail = `admin@fase02-stakeholders-e2e-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase02 Stakeholders E2E ${stamp}`;
const companyName = `Empresa Stakeholders E2E ${stamp}`;
const opportunityName = `Oportunidade Stakeholders E2E ${stamp}`;
const personName = `Contato Stakeholder E2E ${stamp}`;

test("candidato automático, confirmação explícita, card confirmado e desconfirmação — nada fabricado", async ({
  page,
  request,
}) => {
  const bootstrapResponse = await request.post(
    `${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`,
    {
      data: {
        admin: { nomeCompleto: "Admin Fase02 Stakeholders E2E", email: adminEmail, senha: adminPassword },
        organization: {
          nomeExibicao: orgDisplayName,
          razaoSocial: `${orgDisplayName} Ltda`,
          cnpj: "11.222.333/0001-44",
          pais: "Brasil",
          fusoHorario: "America/Sao_Paulo",
          moeda: "BRL",
        },
        teams: [{ nome: "Equipe Stakeholders E2E" }],
      },
    },
  );
  expect(bootstrapResponse.ok()).toBeTruthy();

  await irParaLoginDoKeycloak(page);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);

  // Empresa real + um contato real vinculado a ela (pré-requisito: candidato vem de
  // `company_people`, não é fabricado pela aba Stakeholders).
  await page.goto("/app/companies");
  await page.getByRole("button", { name: "+ Empresa" }).click();
  await page.locator("#company-name").fill(companyName);
  await page.getByRole("button", { name: "Criar empresa" }).click();
  await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/);

  await page.getByRole("tab", { name: "Pessoas" }).click();
  await page.getByRole("button", { name: "+ Pessoa" }).click();
  await page.locator("#person-name").fill(personName);
  await page.getByRole("button", { name: "Criar pessoa" }).click();
  await expect(page.getByText(personName)).toBeVisible();

  // Oportunidade real para a mesma empresa.
  await page.goto("/app/opportunities");
  await page.getByRole("button", { name: "+ Oportunidade" }).click();
  await page.locator("#opportunity-name").fill(opportunityName);
  await page.locator("#opportunity-company").fill(companyName);
  await page.getByRole("button", { name: new RegExp(companyName) }).click();
  await page.getByRole("button", { name: "Criar oportunidade" }).click();

  const card = page.getByRole("group", { name: new RegExp(opportunityName) });
  await expect(card).toBeVisible();
  await card.click();
  await page.getByRole("button", { name: "Abrir 360" }).click();
  await page.waitForURL(/\/app\/opportunities\/[0-9a-f-]+$/);

  await page.getByRole("tab", { name: "Stakeholders" }).click();

  // Candidato automático: o contato da empresa aparece SEM confirmação nenhuma — zero
  // stakeholder confirmado ainda.
  await expect(page.getByText("Candidatos (1)")).toBeVisible();
  const candidateRow = page.getByTestId("stakeholder-candidate-row").filter({ hasText: personName });
  await expect(candidateRow).toBeVisible();
  await expect(page.getByText("Nenhum stakeholder confirmado ainda")).toBeVisible();

  // Confirmação explícita — ajusta o papel/influência/interesse/postura sugeridos antes de
  // confirmar (os campos nascem vazios aqui: a pessoa foi criada sem influence/decisionRole/
  // stance, então não há sugestão herdada para este contato específico).
  await candidateRow.getByTestId("stakeholder-confirm-trigger").click();
  await page.locator("#stakeholder-role").click();
  await page.getByRole("option", { name: "Decisor técnico" }).click();
  await page.locator("#stakeholder-influence").click();
  await page.getByRole("option", { name: "Alta", exact: true }).click();
  await page.locator("#stakeholder-interest").click();
  await page.getByRole("option", { name: "Alto" }).click();
  await page.locator("#stakeholder-stance").click();
  await page.getByRole("option", { name: "Promotor" }).click();
  await page.getByTestId("stakeholder-confirm-submit").click();

  // Card confirmado real, candidato sai da lista de candidatos.
  await expect(page.getByText("Candidatos (0)")).toBeVisible();
  await expect(page.getByText("Stakeholders confirmados (1)")).toBeVisible();
  const confirmedCard = page.getByTestId("stakeholder-confirmed-card").filter({ hasText: personName });
  await expect(confirmedCard).toBeVisible();
  await expect(confirmedCard.getByText("Decisor técnico")).toBeVisible();
  await expect(confirmedCard.getByText("Influência alta")).toBeVisible();
  await expect(confirmedCard.getByText("Interesse Alto")).toBeVisible();
  await expect(confirmedCard.getByText("Promotor")).toBeVisible();

  // Critério "tudo persistido": recarrega (estado local do React descartado) e confirma que
  // o vínculo sobreviveu — veio de volta via GET /stakeholders real, não de memória do browser.
  await page.reload();
  await page.getByRole("tab", { name: "Stakeholders" }).click();
  await expect(
    page.getByTestId("stakeholder-confirmed-card").filter({ hasText: personName }),
  ).toBeVisible();

  // Desconfirmação: a pessoa some dos confirmados e volta a aparecer como candidato — a
  // PESSOA não foi apagada, só o vínculo desta oportunidade.
  await page.getByTestId("stakeholder-remove").click();
  await expect(page.getByText("Stakeholders confirmados (0)")).toBeVisible();
  await expect(page.getByText("Candidatos (1)")).toBeVisible();
  await expect(
    page.getByTestId("stakeholder-candidate-row").filter({ hasText: personName }),
  ).toBeVisible();
});
