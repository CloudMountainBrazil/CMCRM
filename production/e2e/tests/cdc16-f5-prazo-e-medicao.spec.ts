import "dotenv/config";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * F5 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — o PRAZO e a MÉDIA DA EQUIPE na
 * tela do vendedor (D19, D20), com login real no Keycloak.
 *
 * A prova de execução mostra que o prazo viaja e que `sla_breached` chega. O que só a tela mostra
 * é se o vendedor CONSEGUE LER isso: qual é o prazo que o pré-vendas prometeu, se ele venceu, e
 * quanto tempo esta demanda levou COMPARADO com a média da equipe — porque "6 h" sozinho não
 * quer dizer nada.
 *
 * E mostra a fronteira da D20 pelo lado que importa: o que NÃO aparece. O CRM sabe o nome de quem
 * assumiu (`remote_assigned_to`), e mesmo assim não há recorte por pessoa em lugar nenhum desta
 * tela — o desempenho individual fica no PreSales.
 *
 * Os eventos entram pela PORTA DE MÁQUINA, com a chave real do par, e não por insert no banco: é
 * o mesmo caminho que o PreSales usa, e é o que garante que a tela lê o que a porta escreve.
 *
 * ⚠ O CI do CMCRM **não roda Playwright**. Este spec é prova de fase, executada à mão com a stack
 * de pé — mudar texto que ele afirma passa verde no CI sem prova nenhuma.
 */

const stamp = Date.now();
const adminEmail = `admin@cdc16-f5-e2e-${stamp}.test`;
const orgDisplayName = `CDC16 F5 E2E ${stamp}`;

function chaveDoPar(): string {
  const caminho = process.env.PAIR_KEY_FILE || `${process.env.HOME}/cdc16-pair-key`;
  return readFileSync(caminho, "utf-8").trim();
}

async function tokenDeAcesso(page: Page): Promise<string> {
  const accessToken = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("oidc.user:"));
    if (!key) return null;
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { access_token: string }).access_token : null;
  });
  expect(accessToken, "token de acesso ausente no sessionStorage após o login").toBeTruthy();
  return accessToken as string;
}

// O padrão de 30 s não cobre este cenário: ele espera DUAS entregas em segundo plano, cada uma
// com uma reconciliação contra o PreSales vivo. Aumentar aqui é dizer o que o teste faz, e não
// esconder lentidão — o gargalo é a rede entre os dois produtos, de propósito.
test.setTimeout(180_000);

test("o vendedor lê o prazo do pré-vendas, o prazo vencido e o tempo desta demanda contra a média da equipe", async ({
  page,
  request,
}) => {
  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
  const portaBase = `${apiBase}/external/presales/v1`;
  const chave = chaveDoPar();

  const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin CDC16 F5", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "11.222.333/0001-44",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe CDC16 F5" }],
    },
  });
  expect(bootstrap.ok()).toBeTruthy();

  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, E2E_TEST_PASSWORD);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
  const token = await tokenDeAcesso(page);
  const auth = { Authorization: `Bearer ${token}` };

  const empresa = await request.post(`${apiBase}/companies`, {
    headers: auth,
    data: {
      name: `Consórcio F5 ${stamp}`,
      legalName: `Consórcio F5 ${stamp} S.A.`,
      taxId: "44.555.666/0001-77",
      sector: "Serviços",
      type: "prospect",
    },
  });
  expect(empresa.ok(), await empresa.text()).toBeTruthy();
  const companyId = (await empresa.json()).id as string;

  // DUAS oportunidades, e não uma: a média da equipe precisa de mais de uma demanda para ser
  // média. Com uma só, "média da equipe" e "tempo desta demanda" seriam o mesmo número e a tela
  // passaria sem provar nada.
  const criarOportunidade = async (nome: string) => {
    const r = await request.post(`${apiBase}/opportunities`, {
      headers: auth,
      data: { name: nome, companyId, value: 700000, currency: "BRL" },
    });
    expect(r.ok(), await r.text()).toBeTruthy();
    return (await r.json()).id as string;
  };
  const oppRapida = await criarOportunidade(`Central de operações rápida F5 ${stamp}`);
  const oppLenta = await criarOportunidade(`Central de operações lenta F5 ${stamp}`);

  const enviar = async (opportunityId: string, titulo: string) => {
    const r = await request.post(`${apiBase}/presales/opportunities/${opportunityId}/demands`, {
      headers: auth,
      data: {
        sheet: {
          title: titulo,
          vertical: "Serviços",
          description: "Sala de operações com videowall e 24 posições.",
          deadline: "2026-09-30",
          proposal_validity_date: "2026-12-31",
          ai_orientation_mode: "Vendor-neutral",
        },
        objective: "Dimensionamento técnico e proposta comercial.",
      },
    });
    expect(r.ok(), await r.text()).toBeTruthy();
    return (await r.json()).demandRef as string;
  };
  const refRapida = await enviar(oppRapida, `Central rápida F5 ${stamp}`);
  const refLenta = await enviar(oppLenta, `Central lenta F5 ${stamp}`);

  // ---- 1. Esperar a ENTREGA terminar, inclusive a reconciliação ---------------------------------
  //
  // A entrega roda em segundo plano (D10) e o workflow dela termina com uma RECONCILIAÇÃO: uma
  // leitura final do estado real do outro lado, para a tela nascer com o que o PreSales diz e não
  // com o que este workflow supõe. Um evento postado antes disso é sobrescrito por essa leitura —
  // corretamente, porque naquele instante a demanda de fato ainda estava na fila lá. A primeira
  // versão deste spec errou exatamente aqui, e a tela contou a verdade: prazo nenhum e "na fila,
  // sem dono", segundos depois de um `assigned` ter sido aceito com 202.
  const esperarEntrega = async (opportunityId: string) => {
    await expect
      .poll(
        async () => {
          const r = await request.get(`${apiBase}/presales/opportunities/${opportunityId}/demands`, {
            headers: auth,
          });
          const lista = (await r.json()) as Array<{ deliveryStatus: string; remoteStatus: string | null }>;
          return `${lista[0]?.deliveryStatus ?? ""}:${lista[0]?.remoteStatus ?? ""}`;
        },
        { timeout: 60_000, message: "a demanda não chegou a ser entregue e reconciliada" },
      )
      .toBe("entregue:queued");
  };
  await esperarEntrega(oppRapida);
  await esperarEntrega(oppLenta);

  // ---- 2. Os eventos entram pela porta, com o prazo junto ---------------------------------------
  const agora = Date.now();
  const prazoDaAnalise = new Date(agora + 4 * 3600_000).toISOString();

  // A rápida: assumida em 30 minutos.
  const assumidaRapida = await request.post(`${portaBase}/demands/${refRapida}/events`, {
    headers: { "X-Pair-Key": chave, "Idempotency-Key": `e2e-f5-assign-rapida-${stamp}` },
    data: {
      event: "assigned",
      occurred_at: new Date().toISOString(),
      actor: { name: "Ana do Pre-Sales" },
      elapsed: { since_sent_seconds: 1800 },
      due_at: prazoDaAnalise,
    },
  });
  expect(assumidaRapida.status(), await assumidaRapida.text()).toBe(202);

  // A lenta: assumida em 5 horas e meia. É ela que puxa a média para cima, e é a diferença entre
  // as duas que dá sentido ao número que a tela mostra ao lado.
  const assumidaLenta = await request.post(`${portaBase}/demands/${refLenta}/events`, {
    headers: { "X-Pair-Key": chave, "Idempotency-Key": `e2e-f5-assign-lenta-${stamp}` },
    data: {
      event: "assigned",
      occurred_at: new Date().toISOString(),
      actor: { name: "Bruno do Pre-Sales" },
      elapsed: { since_sent_seconds: 19800 },
      due_at: prazoDaAnalise,
    },
  });
  expect(assumidaLenta.status(), await assumidaLenta.text()).toBe(202);

  // E o prazo da LENTA vence: `sla_breached` com o instante do vencimento no passado, que é como
  // ele sempre chega.
  const venceu = new Date(agora - 2 * 3600_000).toISOString();
  const estouro = await request.post(`${portaBase}/demands/${refLenta}/events`, {
    headers: { "X-Pair-Key": chave, "Idempotency-Key": `e2e-f5-breach-${stamp}` },
    data: {
      event: "sla_breached",
      occurred_at: venceu,
      note: "Prazo para iniciar a análise técnica venceu há 2h.",
      due_at: venceu,
    },
  });
  expect(estouro.status(), await estouro.text()).toBe(202);

  // ---- 3. A tela da oportunidade RÁPIDA: prazo em dia, tempo contra a média ---------------------
  await page.goto(`/app/opportunities/${oppRapida}`);
  await page.getByRole("tab", { name: "PreSales" }).click();

  await expect(page.getByText(/Prazo do pré-vendas/)).toBeVisible({ timeout: 20_000 });
  // O prazo está EM DIA: a palavra é "faltam", e não "vencido". Afirmar só que o texto "Prazo do
  // pré-vendas" existe passaria igual com um prazo vencido na tela.
  await expect(page.getByText(/Prazo do pré-vendas:.*faltam/)).toBeVisible();

  // 30min e 5h30 nas duas demandas: a média é 3h EXATAS, e é diferente das duas.
  // O tempo DESTA demanda e a média da equipe, lado a lado — e a média é DIFERENTE do tempo desta,
  // que é o que prova que ela é média e não o mesmo número repetido.
  await expect(page.getByText(/Assumida em 30min/)).toBeVisible();
  await expect(page.getByText(/média da equipe 3h/)).toBeVisible();
  // O denominador aparece: "3h" sobre uma demanda só não é média, e a tela precisa dizer quantas.
  await expect(page.getByText(/2 demanda\(s\), 180 dias/)).toBeVisible();

  // A FRONTEIRA da D20, pelo lado que importa: o CRM SABE quem assumiu — mostra o nome logo acima
  // —, e mesmo assim não há recorte de desempenho por pessoa em lugar nenhum desta tela.
  await expect(page.getByText("Ana do Pre-Sales", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/desempenho por pessoa|por pré-vendas|ranking/i)).toHaveCount(0);

  await page.setViewportSize({ width: 1440, height: 2200 });
  await expect(page.getByText(/média da equipe/)).toBeVisible();
  await page.screenshot({ path: "capturas-cdc16-f5/prazo-e-media-1440.png", fullPage: true });

  // ---- 4. A oportunidade LENTA: o prazo vencido, dito como tal ---------------------------------
  await page.goto(`/app/opportunities/${oppLenta}`);
  await page.getByRole("tab", { name: "PreSales" }).click();
  await expect(page.getByText(/Prazo do pré-vendas/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Prazo do pré-vendas:.*vencido há/)).toBeVisible();
  // O emblema, e não só o texto: é ele que faz o vendedor ver de relance qual demanda atrasou.
  await expect(page.getByText("prazo vencido", { exact: true })).toBeVisible();
  // E na timeline, o evento com o rótulo em português e o instante do FATO (o vencimento), não o
  // da chegada — as duas datas são diferentes de propósito neste cenário.
  // `.first()` desde a F12: a FaseBar repete o rótulo do marco de relance, junto do badge que já
  // existia na Timeline (mesmo motivo das outras `.first()` já usadas neste arquivo e em
  // cdc16-f3-painel.spec.ts).
  await expect(page.getByText("Prazo vencido", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/chegou em/)).toBeVisible();
  await page.screenshot({ path: "capturas-cdc16-f5/prazo-vencido-1440.png", fullPage: true });

  // ---- 5. 390 com RELOAD -----------------------------------------------------------------------
  // O shell decide o layout na montagem: trocar o viewport sem recarregar captura a página larga
  // espremida, e foi assim que a F1 quase deu por boa uma tabela cortada.
  await page.setViewportSize({ width: 390, height: 2000 });
  await page.goto(`/app/opportunities/${oppLenta}`);
  await page.getByRole("tab", { name: "PreSales" }).click();
  await expect(page.getByText(/Prazo do pré-vendas/)).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: "capturas-cdc16-f5/prazo-vencido-390.png", fullPage: true });
});
