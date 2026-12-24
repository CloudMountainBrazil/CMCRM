import "dotenv/config";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLogin, TELA_DE_SENHA, trocarSenhaObrigatoria } from "./helpers/login.js";
import { obterAccessToken } from "./helpers/sessao.js";

/**
 * Fase 1 do plano de produção (doc 14 §2) — os dois critérios de aceite mais críticos da
 * fase, num fluxo real de ponta a ponta:
 *
 *  1. "Um 5º perfil é criado pela UI, restringe um módulo de verdade, e o guard respeita —
 *     provado e2e com dois usuários de perfis diferentes."
 *  2. "Usuário desativado não consegue autenticar e some das listas de atribuição."
 *
 * Nada é simulado: organização criada pelo bootstrap real, dois convites reais no Keycloak,
 * dois logins reais (OIDC + troca de senha temporária), e as chamadas de API usam o access
 * token que cada usuário realmente recebeu. O 403 e o 401 verificados aqui vêm do backend.
 *
 * O ponto mais importante do teste 2 é sutil: o token do usuário desativado foi emitido
 * ANTES da desativação e continua criptograficamente válido. Se o único bloqueio fosse
 * desabilitar a conta no Keycloak, esse token seguiria funcionando até expirar — é a
 * checagem de `users.status` no `JwtAuthGuard` que o derruba na hora.
 */
const stamp = Date.now();
const adminEmail = `admin@fase1-doc14-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase1 Doc14 ${stamp}`;
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";

const executivoEmail = `exec+${stamp}@fase1-doc14.test`;
const restritoEmail = `restrito+${stamp}@fase1-doc14.test`;
const novaSenha = "NovaSenha456!";
const NOVO_PERFIL = "Operacional Restrito";

async function loginReal(page: Page, email: string, password: string, newPassword?: string) {
  await irParaLogin(page);
  await entrarComCredencial(page, email, password);
  /**
   * Doc 19 Fase 4 — aqui havia `waitForLoadState("networkidle")`, e ele era a razão de esta
   * spec estourar os 240s do teste **só dentro da suíte completa** (isolada, ela passa em
   * 28s). O App Shell mantém uma conexão de eventos aberta: a rede nunca fica ociosa, então
   * a espera não converge. Isolada, a tela de entrada ainda não montou o shell e o
   * `networkidle` acontecia por acaso.
   *
   * No lugar, a corrida entre os dois desfechos REAIS deste login: cair no app, ou cair na
   * troca de senha obrigatória. Quem decide se deu certo continua sendo o `waitForURL` do
   * fim.
   *
   * F6 do doc 17 — a segunda metade da corrida deixou de ser "apareceu um campo de senha" e
   * passou a ser a ROTA `/senha`. O campo genérico era da tela do Keycloak; a troca do produto
   * tem rota própria e TRÊS campos (a senha atual entra junto), então reconhecê-la pela URL não
   * depende de qual campo montou primeiro nem de qual índice é qual.
   */
  await Promise.race([
    page.waitForURL(/\/app(\/|$)/, { timeout: 60_000 }).catch(() => undefined),
    page.waitForURL(TELA_DE_SENHA, { timeout: 60_000 }).catch(() => undefined),
  ]);
  if (newPassword && TELA_DE_SENHA.test(page.url())) {
    await trocarSenhaObrigatoria(page, password, newPassword);
  }
  await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });
}

async function readAccessToken(page: Page): Promise<string> {
  const token = await obterAccessToken(page);
  expect(token).toBeTruthy();
  return token as string;
}

async function logout(page: Page) {
  await page.getByRole("button", { name: "Menu do usuário" }).click();
  await page.getByRole("menuitem", { name: "Sair" }).click();
  await page.waitForURL(/\/login$/);
}

async function inviteUser(page: Page, name: string, email: string, profileLabel: string) {
  await page.getByRole("button", { name: "Convidar usuário" }).click();
  await page.locator("#invite-name").fill(name);
  await page.locator("#invite-email").fill(email);
  await page.locator("#invite-perfil").click();
  await page.getByRole("option", { name: profileLabel, exact: true }).click();
  await page.getByRole("button", { name: "Convidar", exact: true }).click();
  const code = page.locator("code");
  await expect(code).toBeVisible();
  const temporaryPassword = (await code.textContent())?.trim();
  expect(temporaryPassword).toBeTruthy();
  await page.getByRole("button", { name: "Concluir" }).click();
  return temporaryPassword as string;
}

test("perfil novo criado pela UI restringe módulo de verdade, e usuário desativado perde o acesso na hora", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000);

  const bootstrapResponse = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: "Admin Fase1 Doc14", email: adminEmail, senha: adminPassword },
      organization: {
        nomeExibicao: orgDisplayName,
        razaoSocial: `${orgDisplayName} Ltda`,
        cnpj: "11.222.333/0001-44",
        pais: "Brasil",
        fusoHorario: "America/Sao_Paulo",
        moeda: "BRL",
      },
      teams: [{ nome: "Equipe Base" }],
    },
  });
  expect(bootstrapResponse.ok()).toBeTruthy();

  // A senha do assistente nasce provisória (19/09): o primeiro acesso troca.
  await loginReal(page, adminEmail, adminPassword, novaSenha);

  // --- 1. Organização nova já nasce com os 4 perfis próprios (migration 0036 + bootstrap) ---
  await page.goto("/app/admin/users");
  await page.getByRole("tab", { name: "Perfis de acesso" }).click();
  for (const nome of ["Executivo Comercial", "Gestor Comercial", "Pré-vendas", "Visualizador"]) {
    await expect(page.getByRole("button", { name: nome, exact: true })).toBeVisible();
  }

  // --- 2. O 5º perfil, criado pela UI, com "Ver relatórios" DESMARCADO -------------------
  await page.getByRole("button", { name: "+ Novo perfil" }).click();
  await page.locator("#profile-name").fill(NOVO_PERFIL);
  // Só escrita comercial: sem `reports.view`, sem metas, sem aprovações, sem governança de IA.
  // O <input> do Checkbox é transparente mas fica por cima do label (z-[2]) — marcar o
  // próprio input é o alvo estável, e é o que um leitor de tela também aciona.
  await page.locator('input[id="create-profile-business.write"]').check();
  await page.getByRole("button", { name: "Criar perfil" }).click();
  await expect(page.getByRole("button", { name: NOVO_PERFIL, exact: true })).toBeVisible();

  // --- 3. Dois usuários reais, perfis diferentes -----------------------------------------
  await page.getByRole("tab", { name: "Usuários" }).click();
  const senhaExecutivo = await inviteUser(
    page,
    "Executivo Fase1",
    executivoEmail,
    "Executivo Comercial",
  );
  const senhaRestrito = await inviteUser(page, "Restrito Fase1", restritoEmail, NOVO_PERFIL);

  // --- 4. Usuário COM `reports.view` lê relatórios ---------------------------------------
  await logout(page);
  await loginReal(page, executivoEmail, senhaExecutivo, novaSenha);
  const tokenExecutivo = await readAccessToken(page);
  const permitido = await page.request.get(`${apiBase}/analytics/pipeline-overview`, {
    headers: { Authorization: `Bearer ${tokenExecutivo}` },
  });
  expect(permitido.status()).toBe(200);

  // --- 5. Usuário do perfil NOVO recebe 403 real no MESMO endpoint ------------------------
  await logout(page);
  await loginReal(page, restritoEmail, senhaRestrito, novaSenha);
  const tokenRestrito = await readAccessToken(page);
  const negado = await page.request.get(`${apiBase}/analytics/pipeline-overview`, {
    headers: { Authorization: `Bearer ${tokenRestrito}` },
  });
  expect(negado.status()).toBe(403);

  // O perfil novo tem `business.write`: a restrição é do módulo escolhido, não um bloqueio geral.
  const escritaPermitida = await page.request.get(`${apiBase}/companies`, {
    headers: { Authorization: `Bearer ${tokenRestrito}` },
  });
  expect(escritaPermitida.status()).toBe(200);

  // --- 6. Admin desativa o usuário restrito ----------------------------------------------
  await logout(page);
  await loginReal(page, adminEmail, novaSenha);
  await page.goto("/app/admin/users");
  const linhaRestrito = page.getByRole("row", { name: /Restrito Fase1/ });
  // A lista padrão só mostra quem trabalha: sem o filtro, a linha some ao desativar.
  await page.getByRole("checkbox", { name: "Mostrar inativos" }).check();
  await linhaRestrito.getByRole("button", { name: /^Ações do usuário/ }).click();
  await page.getByRole("menuitem", { name: "Desativar" }).click();
  await page.locator("#deactivate-reason").fill("desligamento de teste e2e");
  await page.getByRole("button", { name: "Desativar usuário" }).click();
  await expect(linhaRestrito.getByText("Desativado")).toBeVisible({ timeout: 15_000 });

  // --- 7. O token JÁ EMITIDO do desativado para de funcionar imediatamente -----------------
  const apósDesativacao = await page.request.get(`${apiBase}/companies`, {
    headers: { Authorization: `Bearer ${tokenRestrito}` },
  });
  expect(apósDesativacao.status()).toBe(401);

  // --- 8. E ele some das listas de atribuição (o default de GET /users) --------------------
  const tokenAdmin = await readAccessToken(page);
  const listaAtribuicao = await page.request.get(`${apiBase}/users`, {
    headers: { Authorization: `Bearer ${tokenAdmin}` },
  });
  expect(listaAtribuicao.status()).toBe(200);
  // Projeção mínima (id, nome): sem e-mail, compara-se pelo nome.
  const atribuiveis = (await listaAtribuicao.json()) as Array<{ name: string }>;
  expect(atribuiveis.some((u) => u.name === "Restrito Fase1")).toBe(false);
  expect(atribuiveis.some((u) => u.name === "Executivo Fase1")).toBe(true);

  // ... mas continua visível para a Administração, que é quem pode reativá-lo.
  const listaAdministracao = await page.request.get(`${apiBase}/users?includeInactive=true`, {
    headers: { Authorization: `Bearer ${tokenAdmin}` },
  });
  const todos = (await listaAdministracao.json()) as Array<{ email: string; status: string }>;
  expect(todos.find((u) => u.email === restritoEmail)?.status).toBe("inativo");

  // --- 9. Reativar devolve o acesso -------------------------------------------------------
  await linhaRestrito.getByRole("button", { name: /^Ações do usuário/ }).click();
  await page.getByRole("menuitem", { name: "Reativar" }).click();
  await expect(linhaRestrito.getByText("Ativo")).toBeVisible({ timeout: 15_000 });
  const depoisDeReativar = await page.request.get(`${apiBase}/users`, {
    headers: { Authorization: `Bearer ${tokenAdmin}` },
  });
  const atribuiveisDepois = (await depoisDeReativar.json()) as Array<{ name: string }>;
  expect(atribuiveisDepois.some((u) => u.name === "Restrito Fase1")).toBe(true);
});
