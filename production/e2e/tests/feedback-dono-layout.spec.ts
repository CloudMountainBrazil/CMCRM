import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * Feedback do dono, 21/08 (docs/CMCRM_21_FEEDBACK_DONO.md) — os quatro itens que ele relatou
 * usando o produto, cada um provado pela medida que o descreve, não por "a tela abriu".
 *
 * | item | relato dele | o que este spec mede |
 * |---|---|---|
 * | F01 | "o gráfico de pipeline está cortando informações e fica só na metade" | nenhum rótulo do funil escapa da caixa; a coluna do funil vale mais que metade da página |
 * | F02 | "o gráfico de previsão de fechamento por mês está enorme" | altura do gráfico com teto, e bem abaixo da altura da janela |
 * | F03 | "onde está o botão de enriquecer a empresa para acionamento manual?" | a lista de Empresas tem o acionamento, e ele enriquece de verdade |
 * | F04 | "organize melhor os filtros… cores, tags, categorias ao lado do campo de busca" | busca e os três filtros na mesma linha |
 *
 * O dado semeado espelha o tenant real dele (conferido no banco em 21/08): oportunidades com
 * dono, das quais só UMA tem data de fechamento — foi essa forma de dado, e não uma genérica,
 * que produziu os dois defeitos de gráfico.
 */

const stamp = Date.now();
const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";

function authed(token: string) {
  return { Authorization: `Bearer ${token}`, "content-type": "application/json" };
}

async function tokenDoNavegador(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    for (const store of [window.localStorage, window.sessionStorage]) {
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (!key?.startsWith("oidc.user:")) continue;
        const parsed = JSON.parse(store.getItem(key) ?? "{}") as { access_token?: string };
        if (parsed.access_token) return parsed.access_token;
      }
    }
    return null;
  });
  expect(token, "token de sessão não encontrado no storage do browser").toBeTruthy();
  return token as string;
}

/**
 * Cada teste monta a sua própria organização: o bootstrap cria usuário real no Keycloak, e
 * dois testes com o mesmo e-mail colidiriam no segundo (medido — foi o que quebrou a primeira
 * execução deste arquivo). Daí o rótulo por teste, além do `stamp` compartilhado.
 */
async function carteiraComoADoDono(page: Page, request: APIRequestContext, rotulo: string) {
  const adminEmail = `admin@feedback-${rotulo}-${stamp}.test`;
  const org = `Feedback Dono ${rotulo} ${stamp}`;
  const boot = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Feedback", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: org,
        razaoSocial: `${org} Ltda`,
        cnpj: "55.666.777/0001-88",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Feedback" }],
    },
  });
  expect(boot.ok(), await boot.text()).toBeTruthy();

  await irParaLoginDoKeycloak(page);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#password").fill(E2E_TEST_PASSWORD);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);
  const token = await tokenDoNavegador(page);

  const usuarios = (await (
    await request.get(`${apiBase}/users`, { headers: authed(token) })
  ).json()) as { id: string; email: string }[];
  const eu = usuarios.find((u) => u.email === adminEmail);
  expect(eu, "o admin recém-criado não aparece em GET /users").toBeTruthy();

  const pipelines = (await (
    await request.get(`${apiBase}/pipelines`, { headers: authed(token) })
  ).json()) as { id: string; stages?: { id: string }[] }[];
  const etapas = pipelines[0]?.stages ?? [];

  const semCnpj = (await (
    await request.post(`${apiBase}/companies`, {
      headers: authed(token),
      data: { name: `Empresa sem CNPJ ${stamp}`, sector: "Serviços" },
    })
  ).json()) as { id: string };
  const comCnpj = (await (
    await request.post(`${apiBase}/companies`, {
      headers: authed(token),
      data: {
        name: `Empresa com CNPJ ${rotulo} ${stamp}`,
        taxId: "47.960.950/0001-21",
        sector: "Varejo",
      },
    })
  ).json()) as { id: string };

  const valores = [180000, 275000, 95000, 410000, 620000, 850000, 540000];
  for (let i = 0; i < valores.length; i += 1) {
    const data: Record<string, unknown> = {
      name: `Oportunidade ${i + 1} ${stamp}`,
      companyId: semCnpj.id,
      value: valores[i],
      ownerUserId: eu!.id,
      origin: i % 2 === 0 ? "indicacao" : "inbound",
    };
    if (etapas.length > 0) data.stageId = etapas[i % etapas.length]!.id;
    // Só a primeira tem data — é o que faz a previsão ter uma categoria só.
    if (i === 0) data.expectedCloseDate = "2026-08-31";
    const criada = await request.post(`${apiBase}/opportunities`, { headers: authed(token), data });
    expect(criada.ok(), await criada.text()).toBeTruthy();
  }

  return { token, empresaSemCnpjId: semCnpj.id, empresaComCnpjId: comCnpj.id };
}

test("F01/F02/F04: o funil não corta rótulo, ocupa a página, e os gráficos ficam proporcionais", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await carteiraComoADoDono(page, request, "graficos");

  for (const largura of [1280, 1920]) {
    await page.setViewportSize({ width: largura, height: 900 });

    // ---- F01
    await page.goto("/app/today");
    await expect(page.getByRole("heading", { name: "Meu Dia", level: 1 })).toBeVisible();
    await expect(page.getByText("Funil", { exact: true })).toBeVisible();
    await page.waitForTimeout(2000);

    const funil = await page.evaluate(() => {
      const titulo = Array.from(document.querySelectorAll("h3")).find(
        (el) => el.textContent?.trim() === "Funil",
      );
      if (!titulo) return null;
      const coluna = titulo.parentElement as HTMLElement;
      const caixa = coluna.querySelector("[class*='overflow-x-auto']") as HTMLElement | null;
      const limites = caixa?.getBoundingClientRect();
      const cortados = limites
        ? Array.from(coluna.querySelectorAll("span"))
            .filter((n) => (n.textContent ?? "").trim().length > 0)
            .filter((n) => {
              const r = n.getBoundingClientRect();
              return r.top < limites.top - 0.5 || r.bottom > limites.bottom + 0.5;
            })
            .map((n) => (n.textContent ?? "").trim())
        : [];
      const main = document.querySelector("main");
      return {
        cortados,
        larguraDaColuna: coluna.getBoundingClientRect().width,
        larguraDaPagina: main?.getBoundingClientRect().width ?? 0,
      };
    });
    expect(funil, "bloco do funil não encontrado no Meu Dia").toBeTruthy();
    // O relato: "está cortando informações".
    expect(funil!.cortados, `rótulos fora da caixa do funil em ${largura}px`).toEqual([]);
    // O relato: "não ficar só na metade".
    expect(funil!.larguraDaColuna).toBeGreaterThan(funil!.larguraDaPagina * 0.55);

    // ---- F02
    await page.goto("/app/pipeline");
    await expect(page.getByRole("heading", { name: "Pipeline", level: 1 })).toBeVisible();
    await expect(page.getByText("Previsão de fechamento por mês")).toBeVisible();
    await page.waitForTimeout(2000);

    const grafico = await page.evaluate(() => {
      const titulo = Array.from(document.querySelectorAll("h2,h3")).find((el) =>
        el.textContent?.includes("Previsão de fechamento por mês"),
      );
      const card = titulo?.closest("section,div[class*='rounded']") as HTMLElement | null;
      const chart = card?.querySelector("[data-slot='chart']") as HTMLElement | null;
      const r = chart?.getBoundingClientRect();
      return r ? { altura: r.height, largura: r.width, janela: window.innerHeight } : null;
    });
    expect(grafico, "gráfico de previsão não encontrado").toBeTruthy();
    // O relato: "está enorme, completamente desproporcional". Antes: 811px de altura a 1920.
    expect(grafico!.altura).toBeLessThanOrEqual(360);
    expect(grafico!.altura).toBeLessThan(grafico!.janela * 0.6);
    // E não estica na horizontal quando há pouca categoria.
    expect(grafico!.largura).toBeLessThanOrEqual(grafico!.altura * 2 + 1);

    // ---- F04
    await page.goto("/app/calendar");
    await expect(page.getByRole("heading", { name: "Calendário", level: 1 })).toBeVisible();
    await page.waitForTimeout(1500);

    const filtros = await page.evaluate(() => {
      const busca = document.querySelector(
        "input[placeholder='Buscar eventos…']",
      ) as HTMLElement | null;
      const botoes = Array.from(document.querySelectorAll("button")).filter((b) =>
        ["Cores", "Tags", "Categorias"].includes((b.textContent ?? "").trim()),
      );
      const rb = busca?.getBoundingClientRect();
      if (!rb || botoes.length !== 3) return null;
      return botoes.map((b) => Math.abs(b.getBoundingClientRect().top - rb.top));
    });
    expect(filtros, "busca de eventos ou os três filtros não foram encontrados").toBeTruthy();
    // O relato: "coloque o botão cores, tags, categorias ao lado do campo de busca".
    for (const distancia of filtros!) {
      expect(distancia).toBeLessThan(12);
    }
  }
});

test("F03: a lista de Empresas aciona o enriquecimento, e sem CNPJ oferece o caminho para cadastrá-lo", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const { token, empresaSemCnpjId, empresaComCnpjId } = await carteiraComoADoDono(
    page,
    request,
    "empresas",
  );

  await page.setViewportSize({ width: 1536, height: 900 });
  await page.goto("/app/companies");
  await expect(page.getByRole("heading", { name: "Empresas", level: 1 })).toBeVisible();

  // O relato dele foi feito NA LISTA: é aqui que o acionamento precisa existir.
  const enriquecer = page.getByRole("button", { name: "Enriquecer", exact: true });
  const cadastrarNaLista = page.getByRole("button", { name: "Cadastrar CNPJ", exact: true });
  await expect(enriquecer).toHaveCount(1);
  await expect(cadastrarNaLista).toHaveCount(1);

  /*
   * E precisa fazer o que promete. A prova é a linha da empresa com CNPJ ganhar data em
   * "Enriquecida em" — antes do clique a coluna inteira está vazia. Esperar só o botão
   * voltar a habilitar provaria que a requisição terminou, não que ela escreveu algo.
   */
  /*
   * A prova não pode ser "passou a ter dado enriquecido": cadastrar uma empresa COM CNPJ já
   * dispara o enriquecimento sozinha (nascimento por CNPJ, Fase 4 do doc 14) — medido aqui, a
   * empresa já nascia enriquecida e a asserção passaria sem o botão ter feito nada. O que só o
   * clique produz é uma EXECUÇÃO a mais no histórico.
   */
  const execucoes = async () => {
    const resposta = await request.get(`${apiBase}/companies/${empresaComCnpjId}/enrichment/runs`, {
      headers: authed(token),
    });
    expect(resposta.ok(), await resposta.text()).toBeTruthy();
    return ((await resposta.json()) as unknown[]).length;
  };
  const antes = await execucoes();
  await enriquecer.click();
  await expect
    .poll(execucoes, {
      timeout: 90_000,
      message: "o botão da lista não produziu nenhuma execução de enriquecimento",
    })
    .toBeGreaterThan(antes);

  // Sem CNPJ, a ficha oferece o cadastro em vez de um botão inerte.
  await page.goto(`/app/companies/${empresaSemCnpjId}`);
  const cadastrarNaFicha = page.getByRole("button", { name: "Cadastrar CNPJ" });
  await expect(cadastrarNaFicha).toBeVisible();
  await cadastrarNaFicha.click();
  await expect(page.getByLabel("CNPJ").first()).toBeVisible();
});
