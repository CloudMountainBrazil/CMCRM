import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * Capturas da Fase 1 do doc 21 (cor e escala nos painéis) — as três provas pedidas pelo plano.
 *
 * Rodável DUAS vezes contra o MESMO tenant, e é isso que torna o antes/depois honesto: com
 * `CAPTURA_STAMP` fixo e `CAPTURA_SEMEAR=0` a segunda execução reaproveita a organização, o
 * histórico e as empresas da primeira, então a única diferença entre as duas imagens é o
 * código. Semear de novo produziria dois conjuntos de dados e uma comparação que não prova nada.
 *
 * A série de "Evolução no tempo" é inserida direto em `pipeline_health_snapshots` porque ela
 * não tem caminho de API: quem a alimenta é a varredura diária do Temporal, um ponto por dia.
 * Esperar dez dias por uma captura não é opção, e o INSERT é escrito por organização — o
 * tenant é criado por esta execução e não existe fora dela.
 */

const stamp = process.env.CAPTURA_STAMP ?? String(Date.now());
const semear = process.env.CAPTURA_SEMEAR !== "0";
const rotulo = process.env.CAPTURA_ROTULO ?? "depois";
const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";
/*
 * FORA de `test-results/`: o Playwright limpa esse diretório a cada execução, e a segunda
 * rodada (a do "antes") apagava as imagens da primeira antes de escrever as suas — o par que
 * a comparação precisa nunca chegava a coexistir em disco.
 */
const OUT = process.env.CAPTURA_DIR ?? `../../capturas-doc21-fase1/${rotulo}`;

const adminEmail = `admin@doc21-fase1-${stamp}.test`;
const nomeDaOrg = `Painéis doc 21 ${stamp}`;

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

/** Roda SQL no Postgres de dev pelo container — único caminho até a série diária (ver o topo). */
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

/** CNPJ com dígitos verificadores reais — a API valida, então número inventado é 400. */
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

/**
 * Dez dias de histórico com as três séries se CRUZANDO.
 *
 * Séries paralelas não testam nada: se elas nunca se aproximam, o olho separa por posição e a
 * cor não precisa trabalhar. O cruzamento é onde a legenda deixa de bastar e a cor vira a única
 * chave — exatamente a situação que a ordem de atribuição desta fase existe para resolver.
 */
function semearSerie(orgId: string) {
  const semAcao = [8, 11, 14, 16, 15, 12, 9, 7, 6, 5];
  const irregulares = [3, 4, 6, 9, 13, 15, 16, 14, 11, 9];
  const semTelefone = [14, 12, 10, 9, 8, 9, 11, 13, 15, 17];
  const valores = semAcao.map((_, i) => {
    const dia = String(13 + i).padStart(2, "0");
    const metrics = {
      peopleTotal: 40 + i,
      companiesTotal: 13,
      leadsAmbiguous: 0,
      opportunitiesOpen: 12,
      companiesIrregular: irregulares[i],
      peopleWithoutPhone: semTelefone[i],
      companiesWithoutGroup: 2,
      opportunitiesStale14d: 3,
      opportunitiesOpenValue: 420000,
      opportunitiesWithRisks1: 2,
      opportunitiesWithRisks2Plus: 1,
      opportunitiesWithoutCloseDate: 4,
      opportunitiesWithoutNextAction: semAcao[i],
      opportunitiesWithoutNextActionValue: 90000,
    };
    return `('${orgId}', DATE '2026-08-${dia}', '${JSON.stringify(metrics)}'::jsonb)`;
  });
  psql(
    `INSERT INTO pipeline_health_snapshots (organization_id, captured_on, metrics) VALUES ${valores.join(", ")} ON CONFLICT (organization_id, captured_on) DO UPDATE SET metrics = EXCLUDED.metrics;`,
  );
}

/** Id do usuário logado — é ele que precisa ser o responsável para o Meu Dia ter carteira. */
async function idDoAdmin(request: APIRequestContext, token: string): Promise<string> {
  const resposta = await request.get(`${apiBase}/users`, { headers: authed(token) });
  expect(resposta.ok(), await resposta.text()).toBeTruthy();
  const corpo = (await resposta.json()) as
    { id: string; email: string }[] | { items: { id: string; email: string }[] };
  const usuarios = Array.isArray(corpo) ? corpo : corpo.items;
  const admin = usuarios.find((u) => u.email === adminEmail) ?? usuarios[0]!;
  return admin.id;
}

async function semearCarteira(request: APIRequestContext, token: string) {
  const ownerUserId = await idDoAdmin(request, token);
  /*
   * Completude PARCIAL de propósito: 8 empresas com CNPJ em 13 dá "62%" e "8 de 13". Uma
   * carteira 100% completa mostraria "100%" e "13 de 13", onde o denominador não muda decisão
   * nenhuma — não provaria o que esta fase mudou.
   */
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
        /*
         * Só 5 das 13 têm responsável, de propósito: "38% · 5 de 13" mostra o denominador
         * fazendo trabalho. Com 0% (o que acontecia quando nenhuma tinha) ou 100% o número
         * absoluto não muda decisão nenhuma, e a captura não provaria o que a fase entregou.
         */
        ...(index < 5 ? { ownerUserId } : {}),
      },
    });
    expect(resposta.ok(), await resposta.text()).toBeTruthy();
    criadas.push(((await resposta.json()) as { id: string }).id);
  }

  /*
   * Oportunidades DISTRIBUÍDAS pelos estágios, em valores decrescentes.
   *
   * A primeira versão criava todas sem `stageId` e o produto punha as oito em "Novo Lead": o
   * funil saía 100% / 0% / 0% / 0% / 0% / 0%, com uma cor visível só. Uma captura assim não
   * prova nada sobre a paleta do funil — que é justamente o que a prova 2 precisa mostrar
   * intacta, nos seis estágios. O endpoint aceita `pipelineId`/`stageId` explícitos (nenhuma
   * tela usa, mas o contrato permite), então a distribuição é semeada direto.
   */
  const pipelines = await request.get(`${apiBase}/pipelines`, { headers: authed(token) });
  expect(pipelines.ok(), await pipelines.text()).toBeTruthy();
  const lista = (await pipelines.json()) as {
    id: string;
    isDefault?: boolean;
    stages: { id: string }[];
  }[];
  const pipeline = lista.find((p) => p.isDefault) ?? lista[0]!;
  const estagios = pipeline.stages;

  /*
   * Contatos com completude PARCIAL, pelo mesmo motivo das empresas: 6 de 15 com papel de
   * decisão dá "40% · 6 de 15". Sem nenhuma pessoa a faixa inteira não renderiza — a tela
   * esconde a seção quando a lista está vazia.
   */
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

  /* Menos negócios a cada etapa — um funil que afunila, que é o que a forma comunica. */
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
          /*
           * Sem responsável o funil do Meu Dia cai no estado vazio ("Nenhuma oportunidade
           * aberta na sua carteira"): aquela tela mostra a carteira DO USUÁRIO
           * (`pipelineOwned`), não o pipeline da organização como Relatórios.
           */
          ownerUserId,
        },
      });
      expect(resposta.ok(), await resposta.text()).toBeTruthy();
    }
  }
  return criadas;
}

test.setTimeout(300_000);

test(`capturas doc 21 fase 1 (${rotulo})`, async ({ page, request }) => {
  mkdirSync(OUT, { recursive: true });

  if (semear) {
    const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
      data: {
        admin: { nomeCompleto: "Admin Painéis", email: adminEmail, senha: E2E_TEST_PASSWORD },
        organization: {
          nomeExibicao: nomeDaOrg,
          razaoSocial: `${nomeDaOrg} Ltda`,
          cnpj: cnpjValido(99),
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

  /*
   * O `SectionCard` renderiza um `<section>` sem atributo de identificação, então o caminho
   * estável até o cartão é pelo título: acha o texto e sobe até o `<section>` mais próximo.
   * `locator("section", { hasText })` não serve — casaria também com qualquer seção ANCESTRAL
   * que contenha esse texto, e `.first()` devolveria a de fora.
   */
  const cartao = (titulo: string) =>
    page.getByText(titulo, { exact: true }).locator("xpath=ancestor::section[1]");

  // ── Prova 1: "Evolução no tempo" (Relatórios → Qualidade dos dados) ──────────
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/app/reports?tab=qualidade-dados");
  const evolucao = cartao("Evolução no tempo");
  await expect(evolucao).toBeVisible({ timeout: 30_000 });
  await expect(evolucao.getByText("Sem próxima ação")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500); // animação de montagem do recharts
  await evolucao.screenshot({ path: `${OUT}/1-evolucao-no-tempo.png` });

  // ── Prova 2: o funil, nas duas telas em que ele aparece ──────────────────────
  await page.goto("/app/reports?tab=visao-geral");
  const funilRelatorios = cartao("Funil de conversão");
  await expect(funilRelatorios).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2500); // o funil tem física de spring; sem isso a captura pega o meio
  await funilRelatorios.screenshot({ path: `${OUT}/2-funil-relatorios.png` });

  await page.goto("/app/today");
  /* No Meu Dia o funil não está num `SectionCard` próprio: é um `<h3>` e a caixa logo abaixo. */
  const funilHoje = page.getByRole("heading", { name: "Funil", exact: true }).locator("xpath=..");
  await expect(funilHoje).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2500);
  await funilHoje.screenshot({ path: `${OUT}/3-funil-meu-dia.png` });

  // ── Prova 3: Empresas, com o denominador visível, em duas larguras ───────────
  for (const largura of [1280, 1920]) {
    await page.setViewportSize({ width: largura, height: 1100 });
    await page.goto("/app/companies");
    const faixa = cartao("Completude da carteira");
    await expect(faixa).toBeVisible({ timeout: 30_000 });
    await expect(faixa.getByText("de 13", { exact: false }).first()).toBeVisible({
      timeout: 30_000,
    });
    await page.waitForTimeout(500);
    await faixa.screenshot({ path: `${OUT}/4-empresas-${largura}.png` });
    await page.screenshot({ path: `${OUT}/5-empresas-tela-${largura}.png` });
  }

  /*
   * A âncora é o RÓTULO de um `KpiCard`, não o título do cartão: `data-slot="kpi-row"` está no
   * grid dos indicadores, e o título do `SectionCard` é irmão dele, não descendente — subir a
   * partir do título nunca encontra a faixa.
   *
   * As outras três faixas que esta fase tocou. O plano pede a prova só de Empresas, mas quem
   * revisa precisa ver as quatro: `scale` muda a linha do valor, e o efeito de uma linha mais
   * longa (um denominador em moeda, por exemplo) só aparece na tela real.
   */
  await page.setViewportSize({ width: 1440, height: 1100 });
  for (const tela of [
    { rota: "/app/people", titulo: "Com papel de decisão", arquivo: "6-pessoas" },
    { rota: "/app/pipeline", titulo: "Negócios abertos", arquivo: "7-pipeline" },
    { rota: "/app/admin/ai/usage", titulo: "Valor faturado no ciclo", arquivo: "8-consumo-ia" },
  ]) {
    await page.goto(tela.rota);
    const alvo = page.getByText(tela.titulo, { exact: true }).first();
    await expect(alvo).toBeVisible({ timeout: 30_000 });
    const faixa = alvo.locator('xpath=ancestor::*[@data-slot="kpi-row"][1]');
    await expect(faixa).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500);
    await faixa.screenshot({ path: `${OUT}/${tela.arquivo}.png` });
  }
});
