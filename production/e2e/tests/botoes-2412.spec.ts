import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin, trocarSenhaObrigatoria } from "./helpers/login.js";
import { obterAccessToken } from "./helpers/sessao.js";

/**
 * funcional-2412: cada função que gravava sem botão, clicada na tela; e o que a tela diz quando
 * algo não está configurado. Semente direta no banco só no que a tela não cria (mensagem recebida,
 * conversa de análise, aviso recusado do CMPEX): precisa de `CMCRM_E2E_PG_CONTAINER`.
 */
const apiBase = process.env.CMCRM_API_URL_BASE ?? "";
const PG = process.env.CMCRM_E2E_PG_CONTAINER ?? "";
const SHOTS = process.env.SCREENSHOT_DIR ?? "test-results";
const stamp = Date.now();
const email = `admin@botoes-${stamp}.test`;

function sql(comando: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      PG,
      "psql",
      "-U",
      "cmcrm_migrator",
      "-d",
      "cmcrm_test",
      "-Atq",
      "-v",
      "ON_ERROR_STOP=1",
    ],
    { input: comando, encoding: "utf8" },
  ).trim();
}

async function foto(page: Page, nome: string) {
  await page.screenshot({ path: `${SHOTS}/${nome}.png`, fullPage: true });
}

test("funções que faltavam, pela tela", async ({ page, request }) => {
  test.setTimeout(280_000);
  const criada = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Botoes", email, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: `Botoes ${stamp}`,
        razaoSocial: `Botoes ${stamp} Ltda`,
        cnpj: "55.666.777/0001-88",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe" }],
    },
  });
  expect(criada.ok()).toBeTruthy();
  const org = ((await criada.json()) as { organizationId: string }).organizationId;
  const eu = sql(`select id from users where email = '${email}'`);

  await irParaLogin(page);
  await entrarComCredencial(page, email, E2E_TEST_PASSWORD);
  await trocarSenhaObrigatoria(page, E2E_TEST_PASSWORD, `${E2E_TEST_PASSWORD}x9`);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
  const token = await obterAccessToken(page);
  const api = async (rota: string, data: object) => {
    const r = await request.post(`${apiBase}${rota}`, {
      data,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(r.ok(), `${rota}: ${r.status()}`).toBeTruthy();
    return (await r.json()) as { id: string };
  };
  const dialogo = () => page.getByRole("dialog");

  await test.step("alçadas", async () => {
    await page.goto("/app/admin/commercial-rules");
    await page.getByRole("button", { name: "Editar alçadas" }).click();
    const ultimo = dialogo()
      .getByRole("textbox", { name: /até \(%\)/ })
      .last();
    const novo = String(Number(await ultimo.inputValue()) + 1);
    await ultimo.fill(novo);
    await dialogo().getByRole("button", { name: "Salvar alçadas" }).click();
    await expect(dialogo()).toHaveCount(0);
    await expect(page.getByRole("table")).toContainText(`${novo}%`);
    await foto(page, "01-alcadas");
  });

  await test.step("operação", async () => {
    await page.goto("/app/admin/organization");
    await page.getByLabel("Avisar oportunidade parada após (dias)").fill("9");
    await page.getByRole("button", { name: "Salvar operação" }).click();
    await expect(page.getByText("Salvo.")).toBeVisible();
    expect(sql(`select sla_alert_threshold_days from organizations where id = '${org}'`)).toBe("9");
    await foto(page, "02-operacao");
  });

  await test.step("excluir etapa e pipeline", async () => {
    await page.goto("/app/admin/pipelines");
    await page.getByRole("button", { name: "+ Pipeline" }).click();
    await dialogo().getByLabel("Nome").fill("Descartável");
    await dialogo().getByRole("button", { name: "Criar pipeline" }).click();
    await expect(dialogo()).toHaveCount(0);
    const cartao = page
      .locator("section, div")
      .filter({ has: page.getByText("Descartável", { exact: true }) })
      .filter({ has: page.getByRole("button", { name: "Editar etapas" }) })
      .last();
    await cartao.getByRole("button", { name: "Editar etapas" }).click();
    await cartao.getByRole("button", { name: "+ Etapa" }).click();
    await dialogo().getByLabel("Nome").fill("Etapa boba");
    await dialogo().getByRole("button", { name: "Criar etapa" }).click();
    await expect(dialogo()).toHaveCount(0);
    await page.getByRole("button", { name: "Excluir a etapa Etapa boba" }).click();
    await dialogo().getByRole("button", { name: "Excluir" }).click();
    await expect(dialogo()).toHaveCount(0);
    await expect(page.getByText("Etapa boba")).toHaveCount(0);
    await cartao.getByRole("button", { name: "Excluir", exact: true }).first().click();
    await foto(page, "03-excluir-pipeline");
    await dialogo().getByRole("button", { name: "Excluir" }).click();
    await expect(page.getByText("Descartável", { exact: true })).toHaveCount(0);
  });

  await test.step("memória", async () => {
    await page.goto("/app/admin/privacy");
    await page.getByRole("button", { name: "+ Memória" }).click();
    await dialogo().getByLabel("O que os agentes devem saber").fill("Desconto só com aprovação.");
    await dialogo().getByLabel("De onde vem a informação").fill("Política comercial");
    await dialogo().getByRole("button", { name: "Salvar" }).click();
    await expect(dialogo()).toHaveCount(0);
    await expect(page.getByText("Nenhuma memória registrada ainda")).toHaveCount(0);
    await expect(page.getByText("Desconto só com aprovação.")).toBeVisible();
    await foto(page, "04-memoria");
  });

  await test.step("vincular empresa à pessoa", async () => {
    await api("/companies", { name: "Empresa Vinculo" });
    const pessoa = await api("/people", { name: "Pessoa Vinculo" });
    await page.goto(`/app/people/${pessoa.id}`);
    await page.getByRole("button", { name: "+ Vincular empresa" }).click();
    await dialogo().getByRole("combobox", { name: "Empresa" }).click();
    await page.getByRole("option", { name: "Empresa Vinculo" }).click();
    await dialogo().getByRole("button", { name: "Vincular" }).click();
    await expect(page.getByRole("button", { name: /Empresa Vinculo/ })).toBeVisible();
    await foto(page, "05-vinculo");
  });

  await test.step("editar meta", async () => {
    const hoje = new Date();
    await api("/sales-targets", {
      userId: eu,
      source: "pessoal",
      label: "Meta antiga",
      targetValue: 1000,
      periodStart: new Date(hoje.getFullYear(), 0, 1).toISOString().slice(0, 10),
      periodEnd: new Date(hoje.getFullYear(), 11, 31).toISOString().slice(0, 10),
    });
    await page.goto("/app/reports");
    await page.getByRole("tab", { name: /Metas|Previs/ }).click();
    await page.getByRole("button", { name: "Editar" }).first().click();
    await dialogo().getByLabel("Nome").fill("Meta nova");
    await dialogo().getByLabel("Valor da meta").fill("2500");
    await dialogo().getByRole("button", { name: "Salvar" }).click();
    await expect(page.getByText(/Meta nova/).first()).toBeVisible();
    await foto(page, "06-meta");
  });

  await test.step("resolver e reabrir conversa de e-mail", async () => {
    sql(`insert into communications (id, organization_id, channel, contact_email, contact_name, subject, status, last_message_at)
         values ('${randomUUID()}', '${org}', 'email', 'cliente@exemplo.test', 'Cliente', 'Assunto de prova', 'aguardando_humano', now())`);
    await page.goto("/app/communications");
    await page.getByRole("button", { name: "Resolver" }).click();
    await expect(page.getByRole("button", { name: "Reabrir" })).toBeVisible();
    await foto(page, "07-resolver");
    await page.getByRole("button", { name: "Reabrir" }).click();
    await expect(page.getByRole("button", { name: "Resolver" })).toBeVisible();
  });

  await test.step("excluir conversa de análise", async () => {
    sql(`insert into ai_analysis_threads (id, organization_id, created_by_user_id, title)
         values ('${randomUUID()}', '${org}', '${eu}', 'Conversa de prova')`);
    await page.goto("/app/intelligence/ai-analysis");
    await page.getByRole("button", { name: "Excluir a conversa Conversa de prova" }).click();
    await dialogo().getByRole("button", { name: "Excluir" }).click();
    await expect(page.getByText("Conversa de prova")).toHaveCount(0);
    await foto(page, "08-conversa");
  });

  await test.step("retomar aviso recusado do CMPEX", async () => {
    const id = randomUUID();
    sql(`insert into cmpex_outbox (id, organization_id, event_id, opportunity_id, revision, event_type, payload_bytes, payload_sha256, state, attempts, last_error_code, occurred_at)
         values ('${id}', '${org}', '${randomUUID()}', '${randomUUID()}', 1, 'opportunity.won', '\\x7b7d', repeat('a', 64), 'rejected', 3, '422', now())`);
    await page.goto("/app/admin/integrations");
    await page.getByRole("tab", { name: "Outras integrações" }).click();
    await page.getByRole("button", { name: "Retomar envio" }).click();
    await expect(page.getByRole("button", { name: "Retomar envio" })).toHaveCount(0);
    expect(sql(`select state from cmpex_outbox where id = '${id}'`)).not.toBe("rejected");
    await foto(page, "09-cmpex");
  });

  await test.step("sem aplicativo cadastrado: Conectar desabilitado e explicado", async () => {
    await page.goto("/app/admin/integrations");
    await expect(
      page.getByTestId("integration-google").getByRole("button", { name: "Conectar" }),
    ).toBeDisabled();
    await expect(page.getByTestId("integration-microsoft")).toContainText(
      "falta o cadastro do aplicativo",
    );
    await expect(page.locator("main")).not.toContainText(/OAUTH|ADR/);
    await foto(page, "10-oauth");
    await page.getByRole("tab", { name: "Calendário" }).click();
    await expect(page.getByRole("button", { name: "Conectar" })).toBeDisabled();
  });
});
