import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * Provas da Fase 2 do doc 21 — variação e série nos indicadores.
 *
 * O que esta fase entregou só é observável com PASSADO: um agregado contado no banco, um
 * período anterior para comparar, e uma série que existe ou não existe. Nada disso aparece num
 * tenant recém-criado, porque campo novo de métrica só produz série daí para frente — a
 * varredura guarda contadores, não o dado bruto de onde eles saíram.
 *
 * Por isso o histórico é semeado direto em `pipeline_health_snapshots`, como a Fase 1 já fazia
 * pelo mesmo motivo: a série não tem caminho de API (quem a alimenta é a varredura diária do
 * Temporal, um ponto por dia) e esperar uma semana por uma captura não é opção. Os valores são
 * escolhidos para exercitar as três leituras que a fase precisa provar:
 *
 * - **subida em indicador maior-é-melhor** → verde (Com CNPJ, Com papel de decisão);
 * - **queda em indicador maior-é-melhor** → vermelho (Enriquecidas);
 * - **queda em indicador MENOR-é-melhor** → VERDE (Sem probabilidade, em Pipeline).
 *
 * A terceira é a que o plano exige explicitamente, e é a que um `trend` derivado do sinal do
 * número erraria.
 */

const stamp = process.env.CAPTURA_STAMP ?? String(Date.now());
const semear = process.env.CAPTURA_SEMEAR !== "0";
const rotulo = process.env.CAPTURA_ROTULO ?? "depois";
const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";
/* Fora de `test-results/`, que o Playwright limpa a cada execução (achado da Fase 1). */
const OUT = process.env.CAPTURA_DIR ?? `../../capturas-doc21-fase2/${rotulo}`;

const adminEmail = `admin@doc21-fase2-${stamp}.test`;
const nomeDaOrg = `Variação doc 21 ${stamp}`;

async function tokenFromBrowser(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    for (const store of [window.localStorage, window.sessionStorage]) {
      for (let index = 0; index < store.length; index += 1) {
        const key = store.key(index);
        if (!key?.startsWith("oidc.user:")) continue;
        const raw = store.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as { access_token?: string };
        if (parsed.access_token) return parsed.access_token;
      }
    }
    return null;
  });
  return token as string;
}

async function login(page: Page, email: string, password: string) {
  await irParaLoginDoKeycloak(page);
  await page.locator("#username").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);
}

function authed(token: string) {
  return { Authorization: `Bearer ${token}`, "content-type": "application/json" };
}

function psql(sql: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "cmcrm-prod-postgres",
      "sh",
      "-c",
      `psql -U "$POSTGRES_USER" -d cmcrm_prod -At -c ${JSON.stringify(sql)}`,
    ],
    { encoding: "utf-8" },
  ).trim();
}

function cnpjValido(seed: number): string {
  const base = String(10000000000000 + seed * 137)
    .slice(0, 12)
    .split("")
    .map(Number);
  const dv = (nums: number[]) => {
    const pesos =
      nums.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = nums.reduce((acc, n, i) => acc + n * pesos[i]!, 0);
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  const d1 = dv(base);
  const d2 = dv([...base, d1]);
  const n = [...base, d1, d2].join("");
  return `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12)}`;
}

/** As seis datas ANTERIORES a hoje, em UTC — nunca hoje. Ver `somenteAteOntem`. */
function diasAnteriores(quantidade: number): string[] {
  const hoje = new Date();
  const datas: string[] = [];
  for (let i = quantidade; i >= 1; i -= 1) {
    const d = new Date(hoje);
    d.setUTCDate(d.getUTCDate() - i);
    datas.push(d.toISOString().slice(0, 10));
  }
  return datas;
}

/**
 * Seis dias de história, com os oito campos que esta fase acrescentou à métrica.
 *
 * Os totais (`companiesTotal`, `peopleTotal`) são fixos e iguais ao estado de hoje: assim a
 * variação de cada indicador de completude vem do NUMERADOR, que é o que ele mede. Se o
 * denominador variasse junto, a leitura ficaria ambígua — e o teste não saberia dizer qual das
 * duas mudanças produziu a cor.
 */
function semearSerie(orgId: string) {
  const datas = diasAnteriores(6);
  // Sobem: hoje serão 8 de 13 (61,5%) e 6 de 15 (40%) — verde nos dois.
  const comCnpj = [4, 4, 5, 5, 6, 7];
  const comResponsavel = [1, 2, 2, 3, 3, 4];
  const comPapel = [2, 2, 3, 3, 4, 5];
  const comPostura = [4, 5, 6, 7, 8, 8];
  const comEmail = [6, 7, 8, 9, 10, 10];
  // Cai: hoje serão 0 enriquecidas — vermelho, porque aqui MAIOR é melhor.
  const enriquecidas = [5, 5, 4, 3, 2, 1];
  // Cai: e aqui menor É melhor, então a queda tem que sair VERDE. É a prova central.
  const semProbabilidade = [22, 20, 18, 15, 13, 11];
  const previsaoPonderada = [180000, 195000, 210000, 228000, 240000, 255000];

  const valores = datas.map((data, i) => {
    const metrics = {
      peopleTotal: 15,
      companiesTotal: 13,
      leadsAmbiguous: 0,
      opportunitiesOpen: 13,
      companiesIrregular: 0,
      peopleWithoutPhone: 15,
      companiesWithoutGroup: 13,
      opportunitiesStale14d: 0,
      opportunitiesOpenValue: 1004000,
      opportunitiesWithRisks1: 0,
      opportunitiesWithRisks2Plus: 0,
      opportunitiesWithoutCloseDate: 13,
      opportunitiesWithoutNextAction: 13,
      opportunitiesWithoutNextActionValue: 1004000,
      // Os oito campos da Fase 2.
      companiesWithCnpj: comCnpj[i],
      companiesWithOwner: comResponsavel[i],
      companiesEnriched: enriquecidas[i],
      peopleWithRole: comPapel[i],
      peopleWithStance: comPostura[i],
      peopleWithEmail: comEmail[i],
      opportunitiesWithoutProbability: semProbabilidade[i],
      weightedForecastValue: previsaoPonderada[i],
    };
    return `('${orgId}', DATE '${data}', '${JSON.stringify(metrics)}'::jsonb)`;
  });
  psql(
    `INSERT INTO pipeline_health_snapshots (organization_id, captured_on, metrics) VALUES ${valores.join(", ")} ON CONFLICT (organization_id, captured_on) DO UPDATE SET metrics = EXCLUDED.metrics;`,
  );
}

async function idDoAdmin(request: APIRequestContext, token: string): Promise<string> {
  const resposta = await request.get(`${apiBase}/users`, { headers: authed(token) });
  expect(resposta.ok(), await resposta.text()).toBeTruthy();
  const corpo = (await resposta.json()) as
    | { id: string; email: string }[]
    | { items: { id: string; email: string }[] };
  const usuarios = Array.isArray(corpo) ? corpo : corpo.items;
  const admin = usuarios.find((u) => u.email === adminEmail) ?? usuarios[0]!;
  return admin.id;
}

/** Mesma carteira parcial da Fase 1: 8 de 13 com CNPJ, 5 com responsável, nenhuma enriquecida. */
async function semearCarteira(request: APIRequestContext, token: string) {
  const ownerUserId = await idDoAdmin(request, token);
  const nomes = [
    "Distribuidora Nacional de Componentes",
    "Metalúrgica Vale do Aço",
    "Transportes Rodoviários Integrados",
    "Indústria Química Paulista",
    "Comércio de Equipamentos Médicos",
    "Serviços de Engenharia Consultiva",
    "Alimentos e Bebidas do Sul",
    "Tecnologia em Automação Industrial",
    "Confecções e Têxteis Reunidos",
    "Agropecuária Campo Verde",
    "Construtora Horizonte Urbano",
    "Logística Integrada Portuária",
    "Energia e Infraestrutura Nacional",
  ];
  const criadas: string[] = [];
  for (const [index, nome] of nomes.entries()) {
    const resposta = await request.post(`${apiBase}/companies`, {
      headers: authed(token),
      data: {
        name: `${nome} ${stamp}`,
        sector: index % 2 === 0 ? "Industria" : "Servicos",
        ...(index < 8 ? { taxId: cnpjValido(index + 1) } : {}),
        ...(index < 5 ? { ownerUserId } : {}),
      },
    });
    expect(resposta.ok(), await resposta.text()).toBeTruthy();
    criadas.push(((await resposta.json()) as { id: string }).id);
  }

  const papeis = ["decisor-economico", "influenciador", "usuario"];
  const posturas = ["promotor", "neutro", "cetico"];
  for (let index = 0; index < 15; index += 1) {
    const resposta = await request.post(`${apiBase}/people`, {
      headers: authed(token),
      data: {
        name: `Contato ${index + 1} da carteira ${stamp}`,
        companyId: criadas[index % criadas.length],
        ...(index < 6 ? { decisionRole: papeis[index % papeis.length] } : {}),
        ...(index < 9 ? { stance: posturas[index % posturas.length] } : {}),
        ...(index < 11 ? { emails: [`contato${index + 1}.${stamp}@exemplo.test`] } : {}),
      },
    });
    expect(resposta.ok(), await resposta.text()).toBeTruthy();
  }

  const pipelines = await request.get(`${apiBase}/pipelines`, { headers: authed(token) });
  expect(pipelines.ok(), await pipelines.text()).toBeTruthy();
  const lista = (await pipelines.json()) as {
    id: string;
    isDefault?: boolean;
    stages: { id: string }[];
  }[];
  const pipeline = lista.find((p) => p.isDefault) ?? lista[0]!;
  const estagios = pipeline.stages;

  const porEstagio = [
    [180000, 120000, 95000, 88000],
    [140000, 96000, 60000],
    [110000, 70000],
    [90000, 45000],
    [62000],
    [48000],
  ];
  for (const [indice, valores] of porEstagio.entries()) {
    const estagio = estagios[indice];
    if (!estagio) continue;
    for (const [n, value] of valores.entries()) {
      const resposta = await request.post(`${apiBase}/opportunities`, {
        headers: authed(token),
        data: {
          name: `Fornecimento anual — etapa ${indice + 1} lote ${n + 1}`,
          companyId: criadas[(indice * 3 + n) % criadas.length],
          value,
          pipelineId: pipeline.id,
          stageId: estagio.id,
          ownerUserId,
        },
      });
      expect(resposta.ok(), await resposta.text()).toBeTruthy();
    }
  }
  return criadas;
}

test.setTimeout(300_000);

test(`provas doc 21 fase 2 (${rotulo})`, async ({ page, request }) => {
  mkdirSync(OUT, { recursive: true });

  if (semear) {
    const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
      data: {
        admin: { nomeCompleto: "Admin Variação", email: adminEmail, senha: E2E_TEST_PASSWORD },
        organization: {
          nomeExibicao: nomeDaOrg,
          razaoSocial: `${nomeDaOrg} Ltda`,
          cnpj: cnpjValido(98),
          pais: "Brasil",
          fusoHorario: "America/Sao_Paulo",
          moeda: "BRL",
        },
        teams: [{ nome: "Equipe Comercial" }],
      },
    });
    expect(bootstrap.ok(), await bootstrap.text()).toBeTruthy();
  }

  await login(page, adminEmail, E2E_TEST_PASSWORD);
  const token = await tokenFromBrowser(page);
  expect(token, "sem access_token no browser").toBeTruthy();

  if (semear) {
    await semearCarteira(request, token);
    const orgId = psql(`SELECT id FROM organizations WHERE name = '${nomeDaOrg}' LIMIT 1;`);
    expect(orgId, "organização não encontrada para semear a série").toMatch(/^[0-9a-f-]{36}$/);
    semearSerie(orgId);
  }

  // ── Prova 1: as rotas novas, com valor de hoje, período anterior e série ─────
  const registrar = async (nome: string, rota: string) => {
    const resposta = await request.get(`${apiBase}${rota}`, { headers: authed(token) });
    expect(resposta.ok(), await resposta.text()).toBeTruthy();
    const corpo = await resposta.json();
    writeFileSync(`${OUT}/${nome}.json`, JSON.stringify(corpo, null, 2));
    console.log(`\n===== GET ${rota} =====\n${JSON.stringify(corpo, null, 2)}`);
    return corpo;
  };

  const empresas = (await registrar("rota-companies-summary", "/companies/summary")) as any;
  // Contado no banco, não sobre as 500 linhas da lista.
  expect(empresas.total.value).toBe(13);
  expect(empresas.withCnpj.value).toBe(8);
  expect(empresas.withCnpj.total).toBe(13);
  expect(empresas.withCnpj.percent).toBeCloseTo(61.5, 1);
  // Período anterior: o ponto mais antigo da série contínua (4 de 13 = 30,8%).
  expect(empresas.withCnpj.previousPercent).toBeCloseTo(30.8, 1);
  // Variação em PONTOS PERCENTUAIS, nunca relativa.
  expect(empresas.withCnpj.deltaPts).toBe(31);
  expect(empresas.withCnpj.trend).toBe("positivo");
  // Série: os 6 dias semeados + o valor de hoje.
  expect(empresas.withCnpj.sparkline).toHaveLength(7);
  /*
   * Queda num indicador em que MAIOR é melhor sai negativa (vermelho).
   *
   * O valor de hoje NÃO é fixado: criar empresa com CNPJ dispara o enriquecimento automático de
   * inteligência de conta ("melhor esforço", `triggerAccountIntelligence`), então quantas
   * chegam a `enriched_at` depende de uma chamada externa. O que a prova fixa é a RELAÇÃO —
   * hoje abaixo do ponto mais antigo da série, e a direção que sai disso.
   */
  expect(empresas.enriched.percent).toBeLessThan(empresas.enriched.previousPercent);
  expect(empresas.enriched.deltaPts).toBeLessThan(0);
  expect(empresas.enriched.trend).toBe("negativo");
  expect(empresas.seriesAvailable).toBe(true);

  const contatos = (await registrar("rota-people-summary", "/people/summary")) as any;
  expect(contatos.total.value).toBe(15);
  expect(contatos.withRole.value).toBe(6);
  expect(contatos.withRole.percent).toBeCloseTo(40, 1);
  expect(contatos.withRole.previousPercent).toBeCloseTo(13.3, 1);
  expect(contatos.withRole.trend).toBe("positivo");
  expect(contatos.withRole.sparkline).toHaveLength(7);

  const pipeline = (await registrar(
    "rota-pipeline-management",
    "/analytics/pipeline-management",
  )) as any;
  expect(pipeline.trends.available).toBe(true);
  // ⚠ A prova central: "Sem probabilidade" CAIU, e por ser menor-é-melhor sai POSITIVO.
  expect(pipeline.trends.opportunitiesWithoutProbability.previous).toBe(22);
  expect(pipeline.trends.opportunitiesWithoutProbability.deltaPct).toBeLessThan(0);
  expect(pipeline.trends.opportunitiesWithoutProbability.trend).toBe("positivo");
  // E o irmão de cima, maior-é-melhor, com a MESMA aritmética de sinal, sai negativo se cair.
  expect(pipeline.trends.openCount.trend).toMatch(/positivo|negativo|neutro/);

  // Com filtro aplicado, o comparativo some — a série é da organização inteira, sem recorte.
  const comFiltro = (await registrar(
    "rota-pipeline-management-com-filtro",
    `/analytics/pipeline-management?dealType=novo-negocio`,
  )) as any;
  expect(comFiltro.trends.available).toBe(false);
  expect(comFiltro.trends.note).toMatch(/filtro/);

  // ── Prova 2: as quatro telas, com a variação na cor certa ────────────────────
  const cartao = (titulo: string) =>
    page.getByText(titulo, { exact: true }).locator('xpath=ancestor::*[@data-slot="kpi-row"][1]');

  await page.setViewportSize({ width: 1440, height: 1100 });
  for (const tela of [
    { rota: "/app/companies", titulo: "Com CNPJ", arquivo: "1-empresas" },
    { rota: "/app/people", titulo: "Com papel de decisão", arquivo: "2-contatos" },
    { rota: "/app/pipeline", titulo: "Sem probabilidade", arquivo: "3-pipeline" },
    { rota: "/app/admin/ai/usage", titulo: "Valor faturado no ciclo", arquivo: "4-consumo-ia" },
  ]) {
    await page.goto(tela.rota);
    const alvo = page.getByText(tela.titulo, { exact: true }).first();
    await expect(alvo).toBeVisible({ timeout: 30_000 });
    const faixa = cartao(tela.titulo);
    await expect(faixa).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(800);
    await faixa.screenshot({ path: `${OUT}/${tela.arquivo}.png` });
    await page.screenshot({ path: `${OUT}/${tela.arquivo}-tela.png` });
  }

  /*
   * A cor, provada no DOM além da imagem: `text-success` é verde e `text-danger` é vermelho
   * (`deltaTrendClasses` do `KpiCard`). A captura é para o olho humano conferir alinhamento e
   * legibilidade; isto aqui é o que falha sozinho se a polaridade inverter.
   */
  await page.goto("/app/pipeline");
  const semProb = page
    .getByText("Sem probabilidade", { exact: true })
    .locator('xpath=ancestor::*[@data-slot="kpi-card"][1]');
  await expect(semProb).toBeVisible({ timeout: 30_000 });
  const variacaoQueCaiEVerde = semProb.locator(".text-success");
  await expect(variacaoQueCaiEVerde).toBeVisible();
  await expect(variacaoQueCaiEVerde).toContainText("▼");

  await page.goto("/app/companies");
  const enriquecidas = page
    .getByText("Enriquecidas", { exact: true })
    .locator('xpath=ancestor::*[@data-slot="kpi-card"][1]');
  await expect(enriquecidas).toBeVisible({ timeout: 30_000 });
  const quedaQueEVermelha = enriquecidas.locator(".text-danger");
  await expect(quedaQueEVermelha).toBeVisible();
  await expect(quedaQueEVermelha).toContainText("▼");
});
