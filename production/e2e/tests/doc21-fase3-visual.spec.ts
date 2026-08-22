import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * Capturas da Fase 3 do doc 21 (espera no Pipeline e mapa de contato) — as provas do plano.
 *
 * Mesma disciplina da spec da Fase 1: `CAPTURA_STAMP` fixo + `CAPTURA_SEMEAR=0` reaproveitam o
 * tenant, e as capturas saem FORA de `test-results/` (que o Playwright limpa a cada execução).
 *
 * Duas coisas aqui só existem via SQL porque não há caminho de API para elas, e sem elas as
 * duas provas não podem existir:
 *
 * - `opportunity_stage_history.changed_at` no passado. A espera de uma etapa é a distância
 *   entre a última transição e agora; a API sempre grava `now()`, então uma base recém-criada
 *   tem espera zero em toda etapa e nenhuma barra passa do limite. Sem datar no passado não há
 *   como capturar "um estágio acima do limite em vermelho", que é literalmente a prova pedida.
 * - `communication_messages.sent_at` em horários escolhidos. O mapa de contato é uma grade de
 *   dia x hora: mensagens criadas agora caem todas na mesma célula, e a rampa de cor não teria
 *   nada para mostrar.
 *
 * Ambos são escritos por organização, e a organização é criada por esta execução.
 */

const stamp = process.env.CAPTURA_STAMP ?? String(Date.now());
const semear = process.env.CAPTURA_SEMEAR !== "0";
const rotulo = process.env.CAPTURA_ROTULO ?? "depois";
const apiBase = process.env.CMCRM_API_URL_BASE ?? "https://192.168.3.197:3000/api";
const OUT = process.env.CAPTURA_DIR ?? `../../capturas-doc21-fase3/${rotulo}`;

const adminEmail = `admin@doc21-fase3-${stamp}.test`;
const nomeDaOrg = `Espera e contato doc 21 ${stamp}`;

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

/**
 * Mesma coisa, com o contexto de organização setado antes.
 *
 * ⚠ As tabelas do CMCRM têm `FORCE ROW LEVEL SECURITY`, e as policies comparam
 * `organization_id` com `current_org_id()` — que lê `app.current_org_id` da sessão. Sem o SET,
 * `current_org_id()` é `NULL`, `organization_id = NULL` é `NULL`, e o comando roda **sem
 * afetar linha nenhuma e sem erro**: `UPDATE 0`, saída vazia, teste seguindo em frente. Foi
 * exatamente isso que aconteceu na primeira execução desta spec — o envelhecimento do
 * histórico não pegou, toda etapa ficou com espera de horas, e o gráfico de espera nem chegou
 * a ser renderizado (ele omite etapa sem oportunidade em espera). Um SELECT de conferência
 * depois do UPDATE não teria ajudado: ele também voltaria vazio, pela mesma razão.
 */
function psqlNaOrg(orgId: string, sql: string): string {
  return psql(`SET app.current_org_id = '${orgId}'; ${sql}`);
}

/**
 * Primeira linha da saída do psql. `-At` não silencia a etiqueta de comando: um
 * `INSERT ... RETURNING id` devolve o uuid E a linha `INSERT 0 1` logo abaixo, e usar a string
 * inteira como id produz um SQL seguinte quebrado — com a mensagem apontando para o INSERT
 * seguinte, não para este.
 */
function psqlValor(sql: string): string {
  return psql(sql).split("\n")[0]!.trim();
}

function psqlValorNaOrg(orgId: string, sql: string): string {
  /* O SET emite a própria linha de status antes do resultado, então o valor é a ÚLTIMA linha
     que ainda parece um uuid — não a primeira, como no `psqlValor` sem contexto. */
  const linhas = psqlNaOrg(orgId, sql)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^[0-9a-f-]{36}$/.test(l));
  return linhas[0] ?? "";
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

/**
 * Espera por etapa em dias, escolhida para o gráfico ter os DOIS estados.
 *
 * Uma captura em que todas as barras estão do mesmo lado do limite não prova que o limite
 * separa coisa alguma: a 4ª etapa passa dos 21 dias e é a única que deve sair em `--danger`.
 */
const ESPERA_POR_ETAPA = [3, 9, 16, 34, 12, 6];

async function semearPipeline(request: APIRequestContext, token: string, orgId: string) {
  const ownerUserId = await idDoAdmin(request, token);

  const nomes = [
    "Distribuidora Nacional de Componentes",
    "Metalúrgica Vale do Aço",
    "Transportes Rodoviários Integrados",
    "Indústria Química Paulista",
    "Comércio de Equipamentos Médicos",
    "Serviços de Engenharia Consultiva",
  ];
  const empresas: string[] = [];
  for (const [index, nome] of nomes.entries()) {
    const resposta = await request.post(`${apiBase}/companies`, {
      headers: authed(token),
      data: {
        name: `${nome} ${stamp}`,
        sector: index % 2 === 0 ? "Industria" : "Servicos",
        taxId: cnpjValido(index + 1),
        ownerUserId,
      },
    });
    expect(resposta.ok(), await resposta.text()).toBeTruthy();
    empresas.push(((await resposta.json()) as { id: string }).id);
  }

  const pipelines = await request.get(`${apiBase}/pipelines`, { headers: authed(token) });
  expect(pipelines.ok(), await pipelines.text()).toBeTruthy();
  const lista = (await pipelines.json()) as {
    id: string;
    isDefault: boolean;
    stages: { id: string; name: string; type: string; order: number }[];
  }[];
  const pipeline = lista.find((p) => p.isDefault) ?? lista[0]!;
  /* `type`, não `stageType` — é o nome no `PipelineStageDto`. Com o nome errado o filtro casa
     zero estágios, o laço de criação faz `continue` em todas as voltas e o seed termina sem
     UMA oportunidade, sem erro nenhum: os `expect` de resposta ficam dentro do laço que nunca
     roda. Só apareceu ao contar as linhas no banco. */
  const estagios = pipeline.stages
    .filter((s) => s.type === "aberta")
    .sort((a, b) => a.order - b.order);
  expect(estagios.length, "nenhum estágio aberto no pipeline padrão").toBeGreaterThan(3);

  /* Menos negócios a cada etapa — um funil que afunila, que é o que a forma comunica. */
  const porEstagio = [
    [180000, 120000, 95000],
    [140000, 96000],
    [110000, 70000],
    [90000, 45000],
    [62000],
    [48000],
  ];
  const criadasPorEtapa: string[][] = [];
  for (const [indice, valores] of porEstagio.entries()) {
    const estagio = estagios[indice];
    if (!estagio) continue;
    const ids: string[] = [];
    for (const [n, value] of valores.entries()) {
      const resposta = await request.post(`${apiBase}/opportunities`, {
        headers: authed(token),
        data: {
          name: `Fornecimento anual — etapa ${indice + 1} lote ${n + 1}`,
          companyId: empresas[(indice * 2 + n) % empresas.length],
          value,
          pipelineId: pipeline.id,
          stageId: estagio.id,
          ownerUserId,
        },
      });
      expect(resposta.ok(), await resposta.text()).toBeTruthy();
      ids.push(((await resposta.json()) as { id: string }).id);
    }
    criadasPorEtapa.push(ids);
  }

  /*
   * Um punhado de oportunidades que ANDA de etapa. Sem isto, nenhuma entrada de etapa tem
   * saída: a conversão sai 0% em toda linha, "permanência média" fica em "sem saídas medidas"
   * e o gráfico de conversão desenha um eixo de 0% a 4% sem barra nenhuma. A captura mostraria
   * os dois gráficos, um deles vazio — prova pior do que o produto merece.
   *
   * Elas nascem na primeira etapa e sobem uma a uma, então cada passo grava uma transição real
   * com `from_stage_id` preenchido, que é o que o cálculo de conversão conta.
   */
  const primeira = estagios[0]!;
  const andarilhas: string[] = [];
  for (let n = 0; n < 6; n += 1) {
    const resposta = await request.post(`${apiBase}/opportunities`, {
      headers: authed(token),
      data: {
        name: `Renovação de contrato ${n + 1}`,
        companyId: empresas[n % empresas.length],
        value: 30000 + n * 5000,
        pipelineId: pipeline.id,
        stageId: primeira.id,
        ownerUserId,
      },
    });
    expect(resposta.ok(), await resposta.text()).toBeTruthy();
    andarilhas.push(((await resposta.json()) as { id: string }).id);
  }
  /*
   * Quantas etapas cada uma sobe. Decrescente, para a conversão cair de etapa em etapa — a
   * forma que um funil real tem.
   *
   * ⚠ Nenhuma PARA na etapa de índice 3, a que precisa sair vermelha: as andarilhas são
   * recém-movidas (6 dias), e uma delas parada ali arrastaria a média de espera de 34 para
   * baixo dos 21 — a barra vermelha simplesmente sumiria da captura. Elas ATRAVESSAM a etapa
   * 3 (contam para a conversão dela) sem ficar parada nela.
   */
  const passos = [4, 4, 2, 2, 1, 1];
  for (const [n, id] of andarilhas.entries()) {
    for (let passo = 1; passo <= (passos[n] ?? 1); passo += 1) {
      const destino = estagios[passo];
      if (!destino) break;
      const resposta = await request.patch(`${apiBase}/opportunities/${id}/stage`, {
        headers: authed(token),
        /* Etapas adiante do funil marcam `requiresNextAction`/`requiresExpectedCloseDate`, e
           mover sem eles é 400 — mandar os dois sempre é mais barato que consultar cada
           etapa para descobrir quais exige. */
        data: {
          stageId: destino.id,
          nextAction: "Retomar contato",
          expectedCloseDate: "2026-11-30",
        },
      });
      expect(resposta.ok(), await resposta.text()).toBeTruthy();
    }
  }

  /*
   * Envelhece a ÚLTIMA transição de cada oportunidade. A espera de uma etapa é a distância
   * entre essa transição e agora — a API grava `now()` na criação, então sem isto toda etapa
   * marca zero dia e nenhuma barra chega perto do limite.
   */
  for (const [indice, ids] of criadasPorEtapa.entries()) {
    const dias = ESPERA_POR_ETAPA[indice] ?? 5;
    for (const id of ids) {
      psqlNaOrg(
        orgId,
        `UPDATE opportunity_stage_history SET changed_at = now() - interval '${dias} days' WHERE opportunity_id = '${id}';`,
      );
    }
  }

  /*
   * As andarilhas envelhecem em ESCADA: cada transição um pouco mais antiga que a seguinte.
   * Um `UPDATE` único as deixaria todas com o mesmo `changed_at`, e permanência média viraria
   * zero — o número que a tabela mostra ao lado da espera seria "0.0 dias", que é justamente o
   * que `MIN_DAYS_FOR_BOTTLENECK` existe para não deixar virar diagnóstico.
   */
  for (const id of andarilhas) {
    psqlNaOrg(
      orgId,
      `WITH ordenado AS (SELECT id, row_number() OVER (ORDER BY changed_at DESC) AS pos FROM opportunity_stage_history WHERE opportunity_id = '${id}') UPDATE opportunity_stage_history h SET changed_at = now() - (ordenado.pos * interval '6 days') FROM ordenado WHERE h.id = ordenado.id;`,
    );
  }

  return { empresas, ownerUserId };
}

/**
 * Respostas recebidas espalhadas pela semana, com o pico em terça de manhã.
 *
 * Cada thread é um par outbound -> inbound: só o inbound que vem DEPOIS de uma mensagem nossa
 * conta como resposta (é a definição que `contact-map.ts` implementa), então semear só inbound
 * produziria um mapa vazio e a captura não provaria nada.
 *
 * Os horários são escritos em `America/Sao_Paulo` e convertidos pelo próprio Postgres — é o
 * fuso da organização criada aqui, e o mapa tem de mostrar a hora local, não a UTC.
 */
const RESPOSTAS: Array<{ dia: string; hora: number; quantas: number }> = [
  // Terça: o pico.
  { dia: "2026-08-18", hora: 10, quantas: 9 },
  { dia: "2026-08-18", hora: 11, quantas: 6 },
  { dia: "2026-08-18", hora: 15, quantas: 4 },
  // Segunda.
  { dia: "2026-08-17", hora: 9, quantas: 5 },
  { dia: "2026-08-17", hora: 14, quantas: 3 },
  { dia: "2026-08-17", hora: 17, quantas: 2 },
  // Quarta e quinta.
  { dia: "2026-08-19", hora: 10, quantas: 4 },
  { dia: "2026-08-19", hora: 16, quantas: 5 },
  { dia: "2026-08-20", hora: 11, quantas: 3 },
  { dia: "2026-08-20", hora: 15, quantas: 2 },
  // Sexta, mais fraca.
  { dia: "2026-08-21", hora: 9, quantas: 2 },
  { dia: "2026-08-21", hora: 13, quantas: 1 },
  // Sábado: a exceção que mostra o fim de semana quase vazio.
  { dia: "2026-08-22", hora: 10, quantas: 1 },
  // Fora do horário comercial, para o mapa não virar um bloco só.
  { dia: "2026-08-19", hora: 20, quantas: 2 },
  { dia: "2026-08-17", hora: 8, quantas: 1 },
];

function semearRespostas(orgId: string, ownerUserId: string, empresaId: string) {
  let n = 0;
  for (const bloco of RESPOSTAS) {
    for (let i = 0; i < bloco.quantas; i += 1) {
      n += 1;
      const minuto = String((i * 7) % 60).padStart(2, "0");
      const hora = String(bloco.hora).padStart(2, "0");
      // `AT TIME ZONE` converte o horário local da organização para o instante gravado.
      const instante = `(timestamp '${bloco.dia} ${hora}:${minuto}:00' AT TIME ZONE 'America/Sao_Paulo')`;
      /* SQL numa linha só: `psql -c` recebe o comando via `JSON.stringify`, e uma quebra de
         linha chega ao servidor como a sequência `\n` literal — erro de sintaxe no primeiro
         parêntese. Mesma razão pela qual a spec da Fase 1 também escreve tudo em uma linha. */
      const commId = psqlValorNaOrg(
        orgId,
        `INSERT INTO communications (organization_id, channel, contact_email, contact_name, subject, status, company_id, assignee_user_id, created_by_user_id, last_message_at) VALUES ('${orgId}', 'email', 'contato${n}.${stamp}@exemplo.test', 'Contato ${n}', 'Proposta ${n}', 'em_atendimento', '${empresaId}', '${ownerUserId}', '${ownerUserId}', ${instante}) RETURNING id;`,
      );
      expect(commId, "comunicação não criada").toMatch(/^[0-9a-f-]{36}$/);
      psqlNaOrg(
        orgId,
        `INSERT INTO communication_messages (organization_id, communication_id, direction, kind, body, author_user_id, sent_at) VALUES ('${orgId}', '${commId}', 'outbound', 'text', 'Segue a proposta.', '${ownerUserId}', ${instante} - interval '3 hours');`,
      );
      psqlNaOrg(
        orgId,
        `INSERT INTO communication_messages (organization_id, communication_id, direction, kind, body, sent_at) VALUES ('${orgId}', '${commId}', 'inbound', 'text', 'Recebido, obrigado.', ${instante});`,
      );
    }
  }
}

async function trocarTema(page: Page, tema: "light" | "dark") {
  await page.evaluate((t) => localStorage.setItem("cmcrm.theme", t), tema);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", tema, { timeout: 15_000 });
}

test.setTimeout(600_000);

test(`capturas doc 21 fase 3 (${rotulo})`, async ({ page, request }) => {
  mkdirSync(OUT, { recursive: true });

  if (semear) {
    const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
      data: {
        admin: { nomeCompleto: "Admin Espera", email: adminEmail, senha: E2E_TEST_PASSWORD },
        organization: {
          nomeExibicao: nomeDaOrg,
          razaoSocial: `${nomeDaOrg} Ltda`,
          cnpj: cnpjValido(97),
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
    /* O id da organização vem ANTES dos seeds: é ele que abre o contexto de RLS de que todo
       comando SQL desta spec depende (ver `psqlNaOrg`). */
    const orgId = psqlValor(`SELECT id FROM organizations WHERE name = '${nomeDaOrg}' LIMIT 1;`);
    expect(orgId, "organização não encontrada para semear").toMatch(/^[0-9a-f-]{36}$/);

    const { empresas, ownerUserId } = await semearPipeline(request, token, orgId);
    semearRespostas(orgId, ownerUserId, empresas[0]!);

    /* Prova de que o envelhecimento pegou: sem contexto de RLS o UPDATE acima não afeta linha
       nenhuma e não avisa. Conferir aqui é mais barato que descobrir na captura. */
    const maiorEspera = Number(
      psqlNaOrg(
        orgId,
        `SELECT round(max(extract(epoch from (now()-changed_at))/86400)) FROM opportunity_stage_history;`,
      )
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => /^[0-9]+$/.test(l))
        .pop() ?? "0",
    );
    expect(maiorEspera, "o histórico não envelheceu — RLS bloqueou o UPDATE").toBeGreaterThan(21);
  }

  const cartao = (titulo: string) =>
    page.getByText(titulo, { exact: true }).locator("xpath=ancestor::section[1]");

  // ── Prova 1: Pipeline com os DOIS gráficos e uma etapa acima do limite ───────
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto("/app/pipeline");
  const etapas = cartao("Etapas: tempo, espera e conversão");
  await expect(etapas).toBeVisible({ timeout: 30_000 });
  const espera = page.getByRole("heading", { name: "Espera das abertas por etapa" });
  await expect(espera).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2500); // animação de montagem do recharts

  /*
   * A prova não é a existência do gráfico, é a COR: pelo menos uma barra em `--danger` e pelo
   * menos uma em `--accent`. Uma captura de um gráfico todo azul passaria por qualquer
   * asserção de visibilidade e não mostraria o limite fazendo trabalho nenhum.
   */
  const cores = await etapas
    .locator(".recharts-layer.recharts-bar-rectangle path")
    .evaluateAll((nos) => nos.map((no) => no.getAttribute("fill")));
  expect(cores, `cores das barras: ${JSON.stringify(cores)}`).toContain("var(--danger)");
  expect(cores).toContain("var(--accent)");

  await etapas.screenshot({ path: `${OUT}/1-pipeline-espera-e-conversao.png` });
  await page.screenshot({ path: `${OUT}/2-pipeline-tela.png`, fullPage: true });

  // ── Prova 2: mapa de contato em duas larguras e nos dois temas ───────────────
  for (const largura of [1280, 1920]) {
    for (const tema of ["light", "dark"] as const) {
      await page.setViewportSize({ width: largura, height: 900 });
      await page.goto("/app/communications");
      await trocarTema(page, tema);
      await page.getByRole("tab", { name: "Mapa de contato" }).click();

      const mapa = cartao("Mapa de contato");
      await expect(mapa).toBeVisible({ timeout: 30_000 });
      // A grade tem de estar preenchida: um mapa vazio não mostra rampa de cor nenhuma.
      await expect(mapa.getByText(/respostas recebidas/)).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(600);

      await mapa.screenshot({ path: `${OUT}/3-mapa-${largura}-${tema}.png` });
      await page.screenshot({ path: `${OUT}/4-mapa-tela-${largura}-${tema}.png` });
    }
  }

  // Volta ao tema claro para não deixar o estado sujo para a próxima execução.
  await trocarTema(page, "light");
});
