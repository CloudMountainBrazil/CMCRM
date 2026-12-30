import "dotenv/config";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { primeiroAcesso } from "./helpers/login.js";
import { obterAccessToken } from "./helpers/sessao.js";

/**
 * F2 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — a aba PreSales da oportunidade,
 * pela tela real, com login real no Keycloak.
 *
 * O que este arquivo prova, e que as outras duas provas da fase não alcançam: a superfície HTTP
 * com sessão humana de verdade (`JwtAuthGuard`, `BusinessWriteGuard`, `TenantCtx`), e a tela.
 * As provas de transporte (`infra/temporal/scripts/cdc16-f2-prova.ts`) e de serviço
 * (`apps/api/scripts/cdc16-f2-prova-servico.ts`) exercitam o resto contra o PreSales vivo.
 *
 * ⚠ O CI do CMCRM **não roda Playwright**. Este spec é prova de fase, executada à mão com a
 * stack de pé — mudar texto que ele afirma passa verde no CI sem prova nenhuma.
 */

const stamp = Date.now();
const adminEmail = `admin@cdc16-f2-e2e-${stamp}.test`;
const orgDisplayName = `CDC16 F2 E2E ${stamp}`;

async function tokenDeAcesso(page: Page): Promise<string> {
  const accessToken = await obterAccessToken(page);
  expect(accessToken, "token de acesso ausente no sessionStorage após o login").toBeTruthy();
  return accessToken as string;
}

test("a aba PreSales mostra o estado do par, envia a oportunidade e acompanha a entrega", async ({ page, request }) => {
  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin CDC16 F2", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "11.222.333/0001-44",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe CDC16 F2" }],
    },
  });
  expect(bootstrap.ok()).toBeTruthy();

  await primeiroAcesso(page, adminEmail, E2E_TEST_PASSWORD);
  const token = await tokenDeAcesso(page);
  const auth = { Authorization: `Bearer ${token}` };

  // A empresa e a oportunidade nascem pelas rotas REAIS, com o mesmo token da sessão — o que
  // também prova que o guard de escrita deixa passar quem tem perfil de escrita.
  const empresa = await request.post(`${apiBase}/companies`, {
    headers: auth,
    data: {
      name: `Município de Prova ${stamp}`,
      legalName: `Prefeitura Municipal de Prova ${stamp}`,
      taxId: "98.765.432/0001-98",
      sector: "Governo",
      type: "orgao-publico",
    },
  });
  expect(empresa.ok(), await empresa.text()).toBeTruthy();
  const companyId = (await empresa.json()).id as string;

  const oportunidade = await request.post(`${apiBase}/opportunities`, {
    headers: auth,
    data: { name: `Videomonitoramento ${stamp}`, companyId, value: 450000, currency: "BRL" },
  });
  expect(oportunidade.ok(), await oportunidade.text()).toBeTruthy();
  const opportunityId = (await oportunidade.json()).id as string;

  // ---- 1. O estado do par, na tela -----------------------------------------------------------
  // F14: o estado do par é da instalação e mora em Administração → Integrações → CMPCP; na
  // oportunidade ficou só a ação.
  await page.goto("/app/admin/integrations");
  await page.getByRole("tab", { name: "CMPCP" }).click();

  // Chave recém-entregue ainda não tem retrato do outro lado — no produto, quem verifica é o
  // heartbeat no instante em que a chave chega. Aqui é o mesmo caminho, pelo botão: ele roda o
  // workflow de verificação no worker e volta com o estado real da fila.
  await page.getByRole("button", { name: "Verificar agora" }).click();
  await expect(page.getByText("Integrado", { exact: true })).toBeVisible({ timeout: 30_000 });

  // D03: o aviso de ambientes cruzados aparece quando — e só quando — os ambientes de fato
  // cruzam. A afirmação é de COERÊNCIA, e não de estado: quais ambientes as duas instalações
  // ocupam é cadastro no CMSaaS e muda sem o produto mudar. Um teste que exigisse o aviso
  // afirmaria o cadastro, e falharia no dia em que o par deixasse de cruzar — que foi exatamente
  // o que aconteceu quando a chave passou a vir da licença real, em 27/08.
  const estadoDoPar = await request.get(`${apiBase}/presales/status`, { headers: auth });
  expect(estadoDoPar.ok()).toBeTruthy();
  const { crossEnvironment, environment, presalesEnvironment } = await estadoDoPar.json();
  const aviso = page.getByText(/Ambientes cruzados/);
  if (crossEnvironment) {
    await expect(aviso, `ambientes ${environment} × ${presalesEnvironment} cruzam e o aviso precisa aparecer`).toBeVisible();
  } else {
    await expect(aviso, `ambientes iguais (${environment}) — o aviso não pode aparecer`).toHaveCount(0);
  }
  // D07: o botão só existe no modo integrado. Com o par real de pé, ele existe.
  await page.goto(`/app/opportunities/${opportunityId}`);
  await page.getByRole("tab", { name: "CMPCP" }).click();
  const botaoEnviar = page.getByRole("button", { name: "Enviar para o CMPCP" });
  await expect(botaoEnviar).toBeVisible();
  await expect(page.getByText("Nenhuma demanda enviada")).toBeVisible();
  await page.screenshot({ path: "capturas-cdc16-f2/aba-presales-1440.png", fullPage: true });

  // ---- 2. O formulário: o que viaja, e o que não viaja ---------------------------------------
  await botaoEnviar.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  // Sem documento anexado, a IA não é chamada: gastar dinheiro para receber campos vazios seria
  // pior do que dizer que não há o que ler.
  await expect(page.getByText(/Nenhum documento desta oportunidade tem texto extraído/)).toBeVisible();
  await expect(page.getByText(/Não vai nenhum contato pessoal/)).toBeVisible();

  await page.locator("#ficha-titulo").fill("Registro de preços para videomonitoramento");
  await page.locator("#ficha-vertical").fill("Governo");
  await page.locator("#ficha-prazo").fill("2026-09-30");
  await page.locator("#ficha-validade").fill("2026-12-31");
  await page.locator("#ficha-descricao").fill("Fornecimento, instalação e manutenção de solução de videomonitoramento urbano.");
  await page.locator("#ficha-margem").fill("18.5");
  await page.screenshot({ path: "capturas-cdc16-f2/formulario-1440.png", fullPage: true });

  // ---- 3. Ficha incompleta não envia (D09) ---------------------------------------------------
  // A orientação de marca ainda não foi escolhida: o backend recusa, e a recusa aparece na tela.
  await page.getByRole("button", { name: "Enviar para o CMPCP" }).last().click();
  await expect(page.getByText(/ficha está incompleta/)).toBeVisible();

  // ---- 4. O envio ----------------------------------------------------------------------------
  await page.locator("#ficha-orientacao").click();
  await page.getByRole("option", { name: "Neutro entre fabricantes" }).click();
  await page.getByRole("button", { name: "Enviar para o CMPCP" }).last().click();
  // Nenhum arquivo marcado: a tela avisa que vai só a ficha e pede a confirmação.
  await expect(page.getByText(/Nenhum arquivo marcado/)).toBeVisible();
  await page.getByRole("button", { name: "Confirmar: enviar só a ficha" }).click();

  // A entrega acontece em segundo plano (D10): a tela mostra o estado real, e ele muda sozinho
  // quando o worker termina.
  await expect(page.getByText("Demandas desta oportunidade (1)")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Entregue")).toBeVisible({ timeout: 60_000 });
  // `.first()` desde a F12: a FaseBar repete "Na fila, sem dono" ao lado do badge que já existia.
  await expect(page.getByText("Na fila, sem dono").first()).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: "capturas-cdc16-f2/demanda-entregue-1440.png", fullPage: true });

  // 390 com RELOAD: o shell decide o layout na montagem, e trocar o viewport sem recarregar
  // captura a página larga espremida — que é a captura que faz um menu lateral inteiro parecer
  // uma faixa de 25px e o relato virar "a tela quebrou no celular".
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole("tab", { name: "CMPCP" }).click();
  await expect(page.getByText("Entregue")).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: "capturas-cdc16-f2/demanda-entregue-390.png", fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
});
