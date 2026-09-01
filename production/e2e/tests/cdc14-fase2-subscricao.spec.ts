import "dotenv/config";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { config as carregarEnv } from "dotenv";
import { test, expect } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * Fase 2 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md` — provas de fechamento pela tela real.
 *
 * O que este arquivo prova, e que nenhum teste unitário poderia:
 *
 * 1. A **Subscrição** mostra plano, vigência, módulos e `block_mode` REAIS, vindos do heartbeat
 *    verificado — não fixture.
 * 2. A mensagem criada no CMSaaS **aparece** — no histórico e como aviso no shell.
 * 3. "Dados e branding" **não ficou com campo órfão nem duplicado**: os campos migraram e a tela
 *    de origem aponta para o endereço novo.
 * 4. **Trocar a chave pela tela vale nos dois processos, sem reiniciar nada.** Esta é a prova
 *    cara, e o desenho dela é deliberado: gravar a chave CERTA e ver tudo funcionar não prova
 *    nada — continuaria funcionando com a chave antiga do `.env`. O que prova é gravar uma chave
 *    **inválida** e os dois processos passarem a FALHAR: só o banco pode ter causado isso. Depois
 *    a chave boa volta e os dois voltam a funcionar.
 */
const temporalDir = fileURLToPath(new URL("../../infra/temporal", import.meta.url));

// A chave real vive no `.env` do worker. Lida aqui só para ser REGRAVADA no fim da prova — nunca
// impressa, nunca asserida, nunca comparada com nada que apareça em relatório de teste.
//
// `processEnv: {}` não é detalhe: sem ele, `dotenv` despeja o arquivo INTEIRO em `process.env` do
// runner e de todo processo filho (webServer, browsers) — senha do Postgres,
// `INTEGRATIONS_TOKEN_ENCRYPTION_KEY`, segredos do Keycloak. É exatamente o que o achado Baixo B4
// da revisão de segurança da Fase 4 removeu de `playwright.config.ts` (ver o comentário lá), e
// repeti-lo aqui reintroduziria o mesmo vazamento por outra porta: qualquer dump de `process.env`
// num trace de falha levaria tudo junto. Só a chave sai do arquivo, e só para esta constante.
const CHAVE_REAL =
  carregarEnv({
    path: fileURLToPath(new URL("../../infra/temporal/.env", import.meta.url)),
    processEnv: {},
    quiet: true,
  }).parsed?.CMSAAS_INSTALLATION_API_KEY ?? "";

const stamp = Date.now();
const adminEmail = `admin@cdc14-fase2-e2e-${stamp}.test`;
const orgDisplayName = `CDC14 Fase2 E2E ${stamp}`;

test("Subscrição mostra o contrato real, guarda as mensagens do CMSaaS e troca a chave nos dois processos", async ({ page, request }) => {
  expect(CHAVE_REAL.length, "CMSAAS_INSTALLATION_API_KEY ausente no .env do worker — sem ela a prova da troca de chave não pode ser desfeita com segurança").toBeGreaterThan(8);

  // Heartbeat real antes do login: `platform_installation_status` é cache de INSTALAÇÃO, não de
  // organização (migration 0014), então o dado precisa estar fresco independentemente de quem loga.
  execFileSync("pnpm", ["trigger-heartbeat-now"], { cwd: temporalDir, stdio: "inherit" });

  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin CDC14 Fase2", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "77.888.999/0001-11",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe CDC14 Fase2" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, E2E_TEST_PASSWORD);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });

  // ---- 2. O aviso no shell, antes mesmo de abrir a Subscrição --------------------------------
  // A mensagem só vira aviso porque o envelope Ed25519 dela conferiu. Sem `messages_signature`
  // válida ela existiria no histórico, marcada, e NÃO estaria aqui.
  const avisos = page.getByTestId("avisos-cmsaas");
  await expect(avisos).toBeVisible();
  await expect(avisos).toContainText("Aviso do CMSaaS");

  // ---- 1. A Subscrição, com dado real --------------------------------------------------------
  await page.goto("/app/admin/subscription");
  await expect(page.getByRole("heading", { name: "Contrato e licença" })).toBeVisible();
  await expect(page.getByText("Plano Base + IA/KB")).toBeVisible();
  await expect(page.getByText("Licença verificada (Ed25519)")).toBeVisible();
  await expect(page.getByText("inst_bed57121b7635e0c")).toBeVisible();
  // Vigência real gravada pela Fase 1 (2026-08-06 → 2027-08-06), e o vencimento derivado dela.
  await expect(page.getByText("06/08/2026 → 06/08/2027")).toBeVisible();
  await expect(page.getByText(/Vigente — \d+ dia\(s\) restantes/)).toBeVisible();
  // `block_mode` nulo dito com palavras: um traço aqui leria como "não sei".
  await expect(page.getByText("Nenhum — operação normal")).toBeVisible();
  await expect(page.getByText("base, ia_kb")).toBeVisible();

  // Nome, cidade e logo do cliente, migrados de "Dados e branding".
  await expect(page.getByRole("heading", { name: "Cliente" })).toBeVisible();
  await expect(page.getByText("CloudMountain")).toBeVisible();

  // ---- 2b. Mensagem no histórico, com o selo de assinatura -----------------------------------
  await expect(page.getByRole("heading", { name: "Mensagens recebidas do CMSaaS" })).toBeVisible();
  await expect(page.getByText("Assinatura verificada").first()).toBeVisible();

  // ---- Comando: recebido, confirmado, e explicitamente NÃO executado -------------------------
  await expect(page.getByText("apply_update")).toBeVisible();
  await expect(page.getByText("Confirmado ao CMSaaS").first()).toBeVisible();
  await expect(page.getByText(/NÃO aplicado/)).toBeVisible();

  // ---- 3. "Dados e branding" migrou, não perdeu ----------------------------------------------
  await page.goto("/app/admin/organization");
  await expect(page.getByRole("heading", { name: "Dados do cliente, plano e contrato" })).toBeVisible();
  await expect(page.getByTestId("ir-para-subscricao")).toBeVisible();
  // Os campos NÃO ficaram nos dois lugares: o que migrou não aparece mais aqui.
  await expect(page.getByText("Plano Base + IA/KB")).toHaveCount(0);
  await expect(page.getByText("Licença verificada (Ed25519)")).toHaveCount(0);
  // O que é do tenant continua aqui.
  await expect(page.getByRole("heading", { name: "Assinatura de e-mail padrão" })).toBeVisible();

  // ---- 4. A troca de chave, provada nos DOIS processos ----------------------------------------
  await page.goto("/app/admin/subscription");

  // Estado inicial da origem da chave — pelo campo, não por texto solto na página: o resultado
  // dos botões de teste também menciona a origem, e um `getByText` casaria com os dois.
  const origemDaChave = page.getByTestId("origem-chave-cmsaas");
  await expect(origemDaChave).toBeVisible();

  try {
    // (a) Grava uma chave INVÁLIDA. Se os processos continuassem lendo o `.env`, nada mudaria.
    await page.getByTestId("nova-chave-cmsaas").fill("chave-invalida-de-proposito-cdc14-fase2");
    await page.getByTestId("salvar-chave-cmsaas").click();
    await expect(origemDaChave).toHaveText("Banco de dados (cifrada)");

    // (b) Processo da API: o teste de conexão passa a falhar.
    await page.getByTestId("testar-conexao-cmsaas").click();
    await expect(page.getByText(/O CMSaaS recusou ou não respondeu \(HTTP 401\)/)).toBeVisible({ timeout: 30_000 });

    // (c) Processo do WORKER: o heartbeat passa a falhar — sem nenhum restart entre (b) e (c).
    await page.getByTestId("forcar-heartbeat").click();
    await expect(page.getByText(/Heartbeat executado no worker e recusado pelo CMSaaS \(HTTP 401\)/)).toBeVisible({ timeout: 60_000 });
  } finally {
    // (d) Devolve a chave real e prova que os dois voltam — o `finally` garante que uma falha
    // acima não deixe a instalação com credencial inválida gravada.
    await page.getByTestId("nova-chave-cmsaas").fill(CHAVE_REAL);
    await page.getByTestId("salvar-chave-cmsaas").click();
    await expect(origemDaChave).toHaveText("Banco de dados (cifrada)");
  }

  await page.getByTestId("testar-conexao-cmsaas").click();
  await expect(page.getByTestId("resultado-teste-conexao")).toContainText("Conexão com o CMSaaS confirmada pelo processo da API", { timeout: 30_000 });

  await page.getByTestId("forcar-heartbeat").click();
  await expect(page.getByTestId("resultado-heartbeat")).toContainText("Heartbeat real executado no worker", { timeout: 60_000 });
  // A chave que o WORKER usou nesta execução veio do banco — é o fecho da prova do item 6.
  await expect(page.getByTestId("resultado-heartbeat")).toContainText("Chave lida de: Banco de dados (cifrada)");
  await expect(page.getByTestId("resultado-heartbeat")).toContainText("Licença verificada");

  // Fase 3: o heartbeat passou a LEVAR carga, e a tela precisa dizer o quê. Uma coleta que falha
  // não derruba o heartbeat, de propósito — logs e vulnerabilidades são observabilidade, e o
  // heartbeat carrega licença e bloqueio. Sem esta frase, um Loki fora do ar chegaria aqui como um
  // `HTTP 200` indistinguível de sucesso pleno.
  const resultado = page.getByTestId("resultado-heartbeat");
  await expect(resultado).toContainText("log(s)");
  await expect(resultado).toContainText("de nível grave");
  await expect(resultado).toContainText("achado(s) de vulnerabilidade");

  // E o número precisa ser um número de verdade, não o literal zero de um caminho que não rodou:
  // a instalação tem Loki de pé e tráfego real, então o envio não pode sair vazio.
  const texto = (await resultado.textContent()) ?? "";
  const quantosLogs = Number(/Levou (\d+) log\(s\)/.exec(texto)?.[1] ?? "0");
  expect(quantosLogs).toBeGreaterThan(0);
});
