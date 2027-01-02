import "dotenv/config";
import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import {
  entrarComCredencial,
  esperarTelaDeLogin,
  trocarSenhaObrigatoria,
  primeiroAcesso,
} from "./helpers/login.js";

/**
 * Fase 14 (doc 10 §3): migra para API real a suíte genérica de navegação/responsividade do
 * protótipo (Gate D, `e2e/tests/{smoke,routes,responsiveness}.spec.ts` da validação do Gate E) — a única
 * categoria de teste do protótipo que não tinha equivalente real em `production/e2e` (as
 * outras 13 specs de lá já cobrem cenário de negócio por módulo real, uma a uma). Não porta
 * `?scenario=` mockado nem o usuário fixo `fernanda.rocha@...`/MSW do protótipo — login real
 * via Keycloak, mesmo padrão de bootstrap das demais specs desta pasta.
 *
 * Rotas de detalhe (`/companies/:id`, `/opportunities/:id`, …) ficam de fora de propósito:
 * cada uma já é exercitada com dado real pela spec dona do módulo (`companies-people.spec.ts`,
 * `opportunities-funnel.spec.ts`, …) — repetir aqui seria o mesmo dado, sem cobertura nova.
 * A lista abaixo é a rota REAL hoje em `apps/web/src/router.ts` (não a lista maior do
 * protótipo — `/app/groups/*` e as sub-rotas `/app/admin/integrations/{google,microsoft,
 * whatsapp}` do protótipo nunca existiram como rota própria em produção; "Administração"
 * evoluiu para um conjunto diferente de sub-rotas, `/app/admin/commercial-rules` e
 * `/app/admin/audit-trail` entre elas).
 */
const stamp = Date.now();
const adminPassword = E2E_TEST_PASSWORD;
const orgDisplayName = `Fase14 Nav E2E ${stamp}`;

const SETUP_ROUTES = ["/setup/welcome", "/setup/organization"];

const APP_LIST_ROUTES = [
  "/app",
  "/app/today",
  "/app/companies",
  "/app/people",
  "/app/opportunities",
  "/app/products",
  "/app/leads",
  "/app/tasks",
  "/app/communications",
  "/app/meetings",
  "/app/approvals",
  "/app/reports",
];

const ADMIN_ROUTES = [
  "/app/admin/organization",
  "/app/admin/users",
  "/app/admin/teams",
  "/app/admin/integrations",
  "/app/admin/commercial-rules",
  "/app/admin/ai/skills",
  "/app/admin/ai/knowledge",
  "/app/admin/ai/autonomy",
  "/app/admin/ai/usage",
  "/app/admin/ai/runs",
  "/app/admin/privacy",
  "/app/admin/audit",
  "/app/admin/audit-trail",
];

test.describe("Fase 14 — navegação, guards e responsividade contra API/sessão reais", () => {
  test("raiz sem sessão redireciona para /login, e /app/* também exige sessão real", async ({
    page,
    request,
  }) => {
    // Sem organização nenhuma o produto manda à instalação inicial: o caso precisa criar a sua,
    // não contar que outro teste já tenha criado.
    await bootstrap(request, "guard", "43.555.666/0001-75");

    /**
     * Doc 19 Fase 2: `/login` deixou de ser uma parada e virou uma passagem — quem chega lá
     * sem sessão segue sozinho para o Keycloak. Segurar a ida ao provedor é o que permite
     * observar a URL intermediária e continuar provando o que este teste sempre provou: que o
     * guard do router não entrega o app a quem não tem sessão.
     *
     * Segurar o documento de DESCOBERTA, e não a navegação de autorização: derrubar a
     * navegação de topo faz o `page.goto` que a originou falhar com `net::ERR_ABORTED` (e, na
     * captura de tela, deixa o documento em `chrome-error://`). `signinRedirect()` busca o
     * `.well-known/openid-configuration` para montar a URL de autorização e só então navega —
     * com essa requisição negada, a navegação nunca começa e a página fica onde está.
     */
    await page.route("**/.well-known/openid-configuration", (route) => route.abort());

    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);

    await page.goto("/app/today");
    await expect(page).toHaveURL(/\/login$/);

    // E, solto o caminho, o fim da linha é a tela real de credencial — a metade que o botão
    // "Entrar" escondia atrás de um clique.
    await page.unroute("**/.well-known/openid-configuration");
    await page.goto("/app/today", { waitUntil: "commit" });
    await esperarTelaDeLogin(page);
    await expect(page.locator("#login-email")).toBeVisible();
  });

  test("rotas de Setup carregam sem crash (sem sessão — bootstrap ainda não rodou)", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));

    for (const route of SETUP_ROUTES) {
      await test.step(route, async () => {
        await page.goto(route);
        await expect(page.locator("h1")).toBeVisible();
      });
    }

    expect(pageErrors).toEqual([]);
  });

  // Domínio (não só local-part) precisa variar por chamada — Keycloak Organization exige
  // domínio único por realm (achado real da Fase 1, doc 10 §6 v1.2 item 7).
  function emailForSuffix(suffix: string): string {
    return `admin@fase14-nav-e2e-${suffix}-${stamp}.test`;
  }

  async function bootstrap(
    request: import("@playwright/test").APIRequestContext,
    suffix: string,
    cnpj: string,
  ) {
    const email = emailForSuffix(suffix);
    const bootstrapResponse = await request.post(
      `${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`,
      {
        data: {
          admin: { nomeCompleto: `Admin Fase14 Nav E2E ${suffix}`, email, senha: adminPassword },
          organization: {
            nomeExibicao: `${orgDisplayName} ${suffix}`,
            razaoSocial: `${orgDisplayName} ${suffix} Ltda`,
            cnpj,
            pais: "Brasil",
            fusoHorario: "America/Sao_Paulo",
            moeda: "BRL",
          },
          teams: [{ nome: "Equipe Nav E2E" }],
        },
      },
    );
    expect(bootstrapResponse.ok()).toBeTruthy();
    return email;
  }

  async function bootstrapAndLogin(
    page: Page,
    request: import("@playwright/test").APIRequestContext,
    suffix: string,
    cnpj: string,
  ) {
    const email = await bootstrap(request, suffix, cnpj);
    await primeiroAcesso(page, email, adminPassword);
  }

  test("todas as rotas reais do App Shell e de Administração carregam sem crash", async ({
    page,
    request,
  }) => {
    // Fase 18 (doc 12 §3): `/app/reports` ganhou 4 endpoints novos carregados em paralelo no
    // mount (métricas de fechamento/metas/atividade por vendedor/origem de lead), empurrando
    // esta suíte de 25 rotas sequenciais para além do timeout global de 30s (doc 10 §6,
    // achado real: teste sem `test.setTimeout` próprio já estava no limite antes desta fase).
    // Override local, não o global — a folga é só desta rota-varredura, não de todo o resto
    // da suíte.
    test.setTimeout(60_000);
    await bootstrapAndLogin(page, request, "routes", "44.555.666/0001-77");

    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));

    for (const route of [...APP_LIST_ROUTES, ...ADMIN_ROUTES]) {
      await test.step(route, async () => {
        await page.goto(route);
        await expect(page.locator("h1")).toBeVisible();
      });
    }
    expect(pageErrors).toEqual([]);
  });

  test("nav do App Shell mostra exatamente um item ativo, batendo com a seção atual", async ({
    page,
    request,
  }) => {
    // A barra só existe a partir de 1520px (decisão do dono, 12/10); abaixo disso é a gaveta.
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootstrapAndLogin(page, request, "nav", "46.555.666/0001-79");

    // A navegação virou menu de topo (barra lateral não existe mais) — escopado a
    // `nav[aria-label="Navegação principal"]`: `AdminLayout` tem seu próprio sub-nav de
    // abas com `aria-current` (achado real desta fase) — um seletor `[aria-current]`
    // genérico bateria duas vezes em qualquer rota /app/admin/*.
    // Terceiro valor: o grupo do menu que guarda a página (o item fica dentro dele).
    const navChecks: Array<[string, string, string?]> = [
      ["/app/today", "Meu Dia"],
      ["/app/companies", "Empresas", "Relacionamentos"],
      ["/app/opportunities", "Oportunidades", "Vendas"],
      ["/app/reports", "Relatórios", "Inteligência"],
      ["/app/admin/organization", "Administração"],
      ["/app/admin/ai/knowledge", "Administração"],
    ];
    const nav = page.locator('nav[aria-label="Navegação principal"]');
    for (const [path, expectedLabel, grupo] of navChecks) {
      await test.step(`nav ativo em ${path}`, async () => {
        await page.goto(path);
        // Na barra, uma só marca: o item, ou o grupo que o contém.
        const naBarra = nav.locator("[aria-current]");
        await expect(naBarra).toHaveCount(1);
        await expect(naBarra).toHaveText(grupo ?? expectedLabel);
        if (grupo) {
          await naBarra.click();
          const item = nav.locator('[aria-current="page"]');
          await expect(item).toHaveCount(1);
          await expect(item).toHaveText(expectedLabel);
        }
      });
    }
  });

  test("sem estouro horizontal em 1366px/390px nas telas principais", async ({ page, request }) => {
    await bootstrapAndLogin(page, request, "resp", "47.555.666/0001-70");

    const responsivenessRoutes = [
      "/app/today",
      "/app/communications",
      "/app/companies",
      "/app/opportunities",
    ];
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of responsivenessRoutes) {
        await test.step(`${width}px — ${route}`, async () => {
          await page.goto(route, { waitUntil: "domcontentloaded" });
          await expect(page.locator("h1")).toBeVisible();
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(overflow).toBeLessThanOrEqual(1);
        });
      }
    }
  });

  test('perfil Visualizador não vê Administração e o endereço direto mostra "Sem acesso" (CRM-F G-01)', async ({
    page,
    request,
  }) => {
    const orgName2 = `${orgDisplayName}-viewer-nav`;
    const adminEmail2 = `admin@fase14-nav-e2e-viewer-${stamp}.test`;
    const invitedEmail = `viewer+${stamp}@fase14-nav-e2e.test`;
    await page.setViewportSize({ width: 1600, height: 900 });

    const bootstrapResponse = await request.post(
      `${process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api"}/organizations/bootstrap`,
      {
        data: {
          admin: {
            nomeCompleto: "Admin Fase14 Nav Viewer E2E",
            email: adminEmail2,
            senha: adminPassword,
          },
          organization: {
            nomeExibicao: orgName2,
            razaoSocial: `${orgName2} Ltda`,
            cnpj: "55.666.777/0001-88",
            pais: "Brasil",
            fusoHorario: "America/Sao_Paulo",
            moeda: "BRL",
          },
          teams: [{ nome: "Equipe Nav Viewer E2E" }],
        },
      },
    );
    expect(bootstrapResponse.ok()).toBeTruthy();

    await primeiroAcesso(page, adminEmail2, adminPassword);

    await page.goto("/app/admin/users");
    await page.getByRole("button", { name: "Convidar usuário" }).click();
    await page.locator("#invite-name").fill("Visualizador Nav E2E");
    await page.locator("#invite-email").fill(invitedEmail);
    await page.locator("#invite-perfil").click();
    await page.getByRole("option", { name: "Visualizador" }).click();
    await page.getByRole("button", { name: "Convidar", exact: true }).click();
    const temporaryPasswordCode = page.locator("code");
    await expect(temporaryPasswordCode).toBeVisible();
    const temporaryPassword = (await temporaryPasswordCode.textContent())?.trim();
    await page.getByRole("button", { name: "Concluir" }).click();

    await page.getByRole("button", { name: "Menu do usuário" }).click();
    await page.getByRole("menuitem", { name: "Sair" }).click();
    await page.waitForURL(/\/login$/);
    await esperarTelaDeLogin(page);
    await entrarComCredencial(page, invitedEmail, temporaryPassword!);
    /**
     * F6 do doc 17 — a troca obrigatória é do PRODUTO, na rota `/senha`, e pede a senha ATUAL
     * além da nova: três campos de senha, não dois. O convidado sempre chega com
     * `must_change_password`, então a tela de troca é o caminho, não um talvez.
     */
    await trocarSenhaObrigatoria(page, temporaryPassword!, "NovaSenhaNav789!");
    await page.waitForURL(/\/app\/today$/, { timeout: 30_000 });

    // Meu Dia carregado antes de conferir a ausência: ausência em tela vazia não prova nada.
    await expect(page.getByRole("link", { name: "Meu Dia" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Administração" })).toHaveCount(0);
    await page.goto("/app/admin/organization");
    await expect(page.getByText("Sem acesso a esta área")).toBeVisible();
  });
});
