import "dotenv/config";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin } from "./helpers/login.js";

/**
 * Fase 5 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md` (ADR 0013 §2.8) — Administração →
 * Atualizações, pela tela real, com login real.
 *
 * O que este arquivo prova, e que nenhum teste unitário poderia:
 *
 * 1. A tela mostra a versão REAL em execução e a release REAL que o CMSaaS está oferecendo —
 *    a `v0.4.0`, criada nesta fase pelas rotas de release do CMSaaS, apontando para uma tag git
 *    de verdade.
 * 2. A **latência tem nome** (item 5, S4c): a tela diz de quanto em quanto tempo o CMSaaS é
 *    consultado e há quanto tempo aquela informação foi conferida.
 * 3. O **plano por peça** (D7) aparece com o verbo certo em cada peça — inclusive as duas que
 *    nunca dependem do diff: Temporal `Drenar` e banco de teste `Não tocar`.
 * 4. O **papel de realm nos dois sentidos** (D6), que é a prova de fechamento mais importante
 *    desta fase: o mesmo usuário, antes e depois de receber `cmcrm-platform-operator`, com o
 *    403 REAL do backend medido nos dois momentos — não só o botão desabilitado na tela.
 *
 * O usuário é criado pelo fluxo real de bootstrap (`POST /organizations/bootstrap`) e o papel é
 * concedido pelo script real de operação. A conta real do dono não é tocada: conceder a alguém o
 * direito de mandar a instalação trocar de versão não é coisa que um teste deva fazer com uma
 * identidade que uma pessoa usa.
 */

const temporalDir = fileURLToPath(new URL("../../infra/temporal", import.meta.url));
const apiDir = fileURLToPath(new URL("../../apps/api", import.meta.url));

const stamp = Date.now();
const adminEmail = `admin@cdc14-fase5-e2e-${stamp}.test`;
const orgDisplayName = `CDC14 Fase5 E2E ${stamp}`;

/**
 * F5 do doc 17: o script de papel de operador saiu de `infra/keycloak/scripts/` e passou a viver
 * em `apps/api/scripts/`, gravando em `platform_operators` — a tabela que manda desde a F4.
 */
function papelDeOperador(acao: "--conceder" | "--revogar", usuario: string): void {
  execFileSync("npx", ["tsx", "scripts/papel-de-operador.ts", acao, usuario], {
    cwd: apiDir,
    stdio: "inherit",
  });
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

test("Atualizações mostra versão real, nomeia a latência, exibe o plano por peça e separa ler de agir", async ({
  page,
  request,
}) => {
  // Heartbeat real antes de tudo: `platform_update_state` é cache de INSTALAÇÃO (migration 0073),
  // e é ele que traz a release oferecida e a hora em que isso foi conferido.
  execFileSync("pnpm", ["trigger-heartbeat-now"], { cwd: temporalDir, stdio: "inherit" });

  const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin CDC14 Fase5", email: adminEmail, senha: E2E_TEST_PASSWORD },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "55.666.777/0001-22",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe CDC14 Fase5" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  await irParaLogin(page);
  await entrarComCredencial(page, adminEmail, E2E_TEST_PASSWORD);
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });

  // ---- 1. A tela, com a versão real dos dois lados -------------------------------------------
  await page.goto("/app/admin/updates");
  await expect(page.getByRole("heading", { name: "Versões" })).toBeVisible();

  // A versão em execução vem do `git describe` do checkout, gravada pelo worker no heartbeat.
  // A asserção é por prefixo, e não pelo valor inteiro: o sufixo muda a cada commit, e um teste
  // que exigisse o valor exato quebraria no commit seguinte sem nada ter regredido.
  await expect(page.getByTestId("versao-atual")).toContainText("v0.4.0");
  // A release oferecida é a que ESTA fase criou no CMSaaS, publicada e promovida para `stable`.
  await expect(page.getByTestId("versao-oferecida")).toContainText("v0.4.0");
  await expect(page.getByTestId("versao-oferecida")).toContainText("stable");
  // Com a instalação rodando a mesma referência da release, a situação correta é "Atualizada" —
  // e é ela que a tela precisa dizer, em vez de um "desconhecida" perpétuo.
  // `exact: true` não é preciosismo: sem ele, "Atualizada" casa também com a descrição da tela
  // ("...o que aconteceria se ela fosse atualizada"), e o teste passaria sem olhar o selo nenhum.
  await expect(page.getByText("Atualizada", { exact: true })).toBeVisible();

  // As notas vieram da rota do CMSaaS autenticada pela chave da instalação, e só existem porque
  // ela passou a recortar por produto nesta fase.
  await expect(page.getByTestId("notas-da-release")).toContainText("IA governada");

  // ---- 2. A latência tem nome (item 5, S4c) --------------------------------------------------
  const idade = page.getByTestId("idade-da-informacao");
  await expect(idade).toContainText("a cada 30 minutos");
  await expect(idade).toContainText("conferida há");

  // ---- 3. O plano por peça, com o verbo certo em cada uma (D7) -------------------------------
  await expect(page.getByRole("heading", { name: "O que aconteceria, peça por peça" })).toBeVisible();
  // As duas peças que NUNCA dependem do diff — é aqui que D7 erra silenciosamente.
  await expect(page.getByTestId("peca-temporal")).toContainText("Drenar");
  await expect(page.getByTestId("peca-temporal")).toContainText("NUNCA restaurar o histórico");
  await expect(page.getByTestId("peca-banco_de_teste")).toContainText("Não tocar");
  await expect(page.getByTestId("peca-codigo")).toBeVisible();
  await expect(page.getByTestId("peca-banco_da_aplicacao")).toBeVisible();

  // D5 dito na tela, não escondido: enquanto não houver servidor de produção, a solicitação é
  // registrada e não aplicada — e quem clica precisa saber disso ANTES de clicar.
  await expect(page.getByTestId("impedimento").first()).toContainText("não tem executor de aplicação");

  // Capturas para a revisão visual — desktop e um viewport estreito, porque a tela tem tabelas de
  // rótulo/valor e listas de passos, que são exatamente o que quebra primeiro em telas pequenas.
  await page.screenshot({ path: "capturas-cdc14-fase5/atualizacoes-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "capturas-cdc14-fase5/atualizacoes-390.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  // ---- 4. LER pode; AGIR não, sem o papel de realm (D6) --------------------------------------
  await expect(page.getByTestId("aviso-somente-leitura")).toContainText("cmcrm-platform-operator");
  await expect(page.getByTestId("botao-atualizar-agora")).toBeDisabled();

  // O botão desabilitado é cortesia; a fronteira real é o backend. Esta é a metade do "nos dois
  // sentidos" que prova que esconder o botão não é a única barreira (doc 00 §5 regra 3).
  const tokenSemPapel = await tokenDeAcesso(page);
  const negado = await request.post(`${apiBase}/platform-operations/updates/apply-now`, {
    headers: { Authorization: `Bearer ${tokenSemPapel}` },
  });
  expect(negado.status()).toBe(403);
  expect(JSON.stringify(await negado.json())).toContain("cmcrm-platform-operator");

  // ---- 5. Com o papel concedido, o MESMO usuário passa a poder agir --------------------------
  try {
    papelDeOperador("--conceder", adminEmail);

    // Token novo: papel de realm viaja dentro do JWT, então o token anterior continua (e deve
    // continuar) sem ele — um papel concedido não pode voltar no tempo para um token já emitido.
    await page.context().clearCookies();
    await irParaLogin(page);
    await entrarComCredencial(page, adminEmail, E2E_TEST_PASSWORD);
    await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });

    await page.goto("/app/admin/updates");
    await expect(page.getByTestId("aviso-somente-leitura")).toHaveCount(0);
    await expect(page.getByTestId("botao-atualizar-agora")).toBeEnabled();

    // A ação real, pela tela. Ela força um heartbeat antes de decidir — é o que faz "agora" ser
    // agora, e é por isso que a espera aqui é generosa.
    await page.getByTestId("botao-atualizar-agora").click();
    const resultado = page.getByTestId("resultado-da-acao");
    await expect(resultado).toBeVisible({ timeout: 60_000 });
    // O desfecho REAL, e não um "pronto!": nada foi aplicado, e a tela diz isso.
    await expect(resultado).toContainText("NÃO foi aplicada");
    await expect(resultado).toContainText("v0.4.0");

    // E fica no histórico, com o desfecho e o autor.
    const historico = page.getByTestId("historico-de-atualizacoes");
    await expect(historico).toContainText("Solicitado nesta tela");
    await expect(historico).toContainText("Não aplicado");
    await expect(historico).toContainText("Admin CDC14 Fase5");

    // ---- 6. Planejar atualização, e o cancelamento --------------------------------------------
    const daquiUmaHora = new Date(Date.now() + 60 * 60 * 1000);
    const local = new Date(daquiUmaHora.getTime() - daquiUmaHora.getTimezoneOffset() * 60_000)
      .toISOString()
      .slice(0, 16);
    await page.getByTestId("campo-agendamento").fill(local);
    await page.getByTestId("botao-agendar").click();
    await expect(page.getByTestId("agendamento-existente")).toContainText("Atualização planejada para");
    // A latência do agendamento também é dita — é ela que tem os 30 minutos, e não o botão acima.
    await expect(page.getByText(/pode levar até 30 minutos/)).toBeVisible();

    await page.getByTestId("botao-cancelar-agendamento").click();
    await expect(page.getByTestId("resultado-da-acao")).toContainText("Agendamento cancelado");
    await expect(page.getByTestId("agendamento-existente")).toHaveCount(0);

    // ---- 7. O agendamento DISPARA de verdade, e quem dispara é o heartbeat ---------------------
    // "Gravado" e "funciona" são coisas diferentes, e a diferença aqui é o ciclo do heartbeat.
    // Agenda-se para daqui a pouco, espera-se a hora passar e força-se o heartbeat — que é
    // exatamente o que aconteceria sozinho, só que sem esperar até 30 minutos por ele.
    // +2 minutos, e não +40s: `datetime-local` tem precisão de MINUTO, então o valor preenchido é
    // truncado para o minuto cheio — com uma margem curta demais o horário gravado cai no passado
    // e a API recusa o agendamento (corretamente). Isso aconteceu na primeira execução deste caso.
    const daquiAPouco = new Date(Date.now() + 120_000);
    const localAgenda = new Date(daquiAPouco.getTime() - daquiAPouco.getTimezoneOffset() * 60_000)
      .toISOString()
      .slice(0, 16);
    await page.getByTestId("campo-agendamento").fill(localAgenda);
    await page.getByTestId("botao-agendar").click();
    await expect(page.getByTestId("agendamento-existente")).toBeVisible();

    // `datetime-local` tem precisão de minuto: o horário gravado é o minuto cheio, que pode estar
    // até 60s à frente do instante escolhido. A espera cobre isso — sem ela o heartbeat rodaria
    // antes da hora e o agendamento (corretamente) não dispararia.
    await page.waitForTimeout(130_000);
    execFileSync("pnpm", ["trigger-heartbeat-now"], { cwd: temporalDir, stdio: "inherit" });
    await page.waitForTimeout(10_000);

    await page.reload();
    await expect(page.getByTestId("historico-de-atualizacoes")).toContainText("Agendamento disparado", {
      timeout: 30_000,
    });
    // E some do estado: um agendamento vencido que sobrevivesse dispararia de novo a cada
    // heartbeat, para sempre.
    await expect(page.getByTestId("agendamento-existente")).toHaveCount(0);
  } finally {
    // O papel não fica pendurado num usuário de teste: o `finally` garante que uma falha no meio
    // não deixe uma identidade com direito de acionar atualização na instalação.
    papelDeOperador("--revogar", adminEmail);
  }
});
