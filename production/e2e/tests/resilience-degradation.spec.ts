import { test, expect, type Page } from "@playwright/test";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { entrarComCredencial, irParaLoginDoKeycloak } from "./helpers/login.js";

/**
 * **Fase 8 do doc 19 — o que a tela faz quando o backend não colabora.**
 *
 * O achado A06 do inventário do programa ("uma falha de bloco derruba a tela inteira") virou
 * requisito da Fase 1, que o resolveu **no servidor**, para uma tela: o agregador do Meu Dia
 * passou a envolver cada uma das 15 fontes num `guard()` e a devolver `blockErrors` em vez de
 * um 500. Ficou combinado ali que a Fase 8 faria "a rede" para o resto do produto — e o resto
 * do produto falha **no cliente**, não no agregador.
 *
 * A varredura desta fase mediu as 44 rotas de `router.ts` e achou um número que o enunciado da
 * fase não previa. Com o backend em 500:
 *
 *  - **3 rotas** perdiam a tela inteira (early return do erro);
 *  - **17** degradavam por bloco, como se espera;
 *  - **9 mentiam**: mostravam "Nenhum registro cadastrado ainda" — afirmando ausência quando
 *    ninguém conseguiu ler o que existe do outro lado;
 *  - **15 travavam em esqueleto para sempre**, porque o `.then()` não tinha `.catch()` e o
 *    `setLoading(false)` só existia no caminho de sucesso.
 *
 * Ou seja: **24 rotas não diziam que tinha falhado**, o que é pior do que perder a tela — uma
 * tela que some pelo menos avisa. É esse número que este arquivo protege.
 *
 * **O que cada teste exige, por rota:**
 *
 *  1. a tela **diz** que falhou (algo com `role="alert"`, que é o que o `InlineError` e o
 *     `EmptyState` de erro emitem);
 *  2. a tela **não fica** em esqueleto — nenhuma `.skeleton-line` visível depois que a
 *     resposta de erro já chegou;
 *  3. a tela **não afirma vazio** sem dizer que falhou. É a regra `canAssertEmpty()` que a
 *     Fase 1 criou para o Meu Dia (§5.1.5), aqui exigida do produto inteiro.
 *
 * **Por que 403 tem teste próprio.** Antes desta fase, 42 das 44 rotas tratavam 403 igual a
 * 500. Quem não tem a capability lia "Forbidden resource" em vermelho, ou via uma lista vazia
 * e concluía que o produto estava quebrado. Permissão negada não é falha: é o recorte de
 * acesso funcionando, e a tela tem de dizer isso com outras palavras. O segundo teste exige
 * exatamente essas outras palavras.
 *
 * **Por que o tenant é novo.** Mesma razão do `responsiveness-and-a11y.spec.ts` da Fase 7: a
 * credencial da conta de inventário vive em `/tmp` do host de desenvolvimento, e uma suíte
 * que dependesse dela não rodaria em lugar nenhum além dele. A empresa e a pessoa que dão as
 * duas rotas de detalhe são criadas por este teste, **antes** de a interceptação ligar.
 */

const stamp = Date.now();
const adminEmail = `admin@fase8-resiliencia-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
const companyName = `Resiliência E2E ${stamp}`;
const personName = `Pessoa Resiliência ${stamp}`;

/**
 * As rotas de `apps/web/src/router.ts`. São 44 dentro de `/app`: 25 fora de Administração e
 * 19 de Administração — que passam TODAS pelo mesmo `AdminLayout`, a alavanca de 19 rotas
 * registrada no §5.6.11 item 4, e por isso entram aqui por amostragem.
 *
 * `/app` puro fica de fora: é um redirect para `/app/today`, sem carregamento próprio.
 * `/app/patterns` fica de fora: o catálogo de padrões não faz uma chamada de API sequer, então
 * não tem como degradar.
 */
const ROTAS: Array<{ id: string; url?: string; detalhe?: "empresa" | "pessoa" }> = [
  { id: "meu-dia", url: "/app/today" },
  { id: "tarefas", url: "/app/tasks" },
  { id: "pessoas", url: "/app/people" },
  { id: "empresas", url: "/app/companies" },
  { id: "oportunidades", url: "/app/opportunities" },
  { id: "leads", url: "/app/leads" },
  { id: "reunioes", url: "/app/meetings" },
  { id: "grupos", url: "/app/groups" },
  { id: "produtos", url: "/app/products" },
  { id: "mensagens", url: "/app/messages" },
  { id: "comunicacoes", url: "/app/communications" },
  { id: "calendario", url: "/app/calendar" },
  { id: "aprovacoes", url: "/app/approvals" },
  { id: "pipeline", url: "/app/pipeline" },
  { id: "relatorios", url: "/app/reports" },
  { id: "ai-analysis", url: "/app/intelligence/ai-analysis" },
  { id: "minha-conta", url: "/app/my-account" },
  { id: "empresa-360", detalhe: "empresa" },
  { id: "pessoa", detalhe: "pessoa" },
  { id: "admin-organizacao", url: "/app/admin/organization" },
  { id: "admin-usuarios", url: "/app/admin/users" },
  { id: "admin-pipelines", url: "/app/admin/pipelines" },
  { id: "admin-ia-autonomia", url: "/app/admin/ai/autonomy" },
  { id: "admin-ia-credenciais", url: "/app/admin/ai/credentials" },
  { id: "admin-privacidade", url: "/app/admin/privacy" },
  { id: "admin-integracoes", url: "/app/admin/integrations" },
];

interface LeituraDaTela {
  avisosDeErro: string[];
  esqueletosVisiveis: number;
  afirmacoesDeVazio: string[];
  textoTecnicoVazado: string[];
  /** O que a pessoa está vendo. Sem isto, "a rota não disse nada" não diz o que ela disse. */
  amostraDoConteudo: string;
  temMain: boolean;
}

/**
 * Roda no navegador. Lê o que a pessoa veria — não o estado interno do React, que pode estar
 * perfeitamente correto enquanto a tela não mostra nada.
 */
function lerTela(): LeituraDaTela {
  const visivel = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
  };
  const texto = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();

  const main = document.querySelector("main");
  const raiz: ParentNode = main ?? document.body;

  const avisosDeErro = Array.from(raiz.querySelectorAll('[role="alert"]'))
    .filter(visivel)
    .map((el) => texto(el).slice(0, 120))
    .filter((t) => t.length > 0);

  const esqueletosVisiveis = Array.from(raiz.querySelectorAll(".skeleton-line")).filter(
    visivel,
  ).length;

  /*
   * Um estado vazio se apresenta como um título curto começando por "Nenhum…"/"Sem …". Só
   * conta o que está DENTRO de `main`: a barra lateral e a superior têm contadores próprios,
   * e um "0" na navegação não é a tela afirmando que não há dado.
   */
  const afirmacoesDeVazio = Array.from(raiz.querySelectorAll("h2, h3, p, span, div"))
    .filter(visivel)
    .map(texto)
    .filter((t) => /^(Nenhum|Nenhuma|Sem) /.test(t) && t.length < 90);

  /*
   * A mensagem crua do backend nunca deve chegar à tela num carregamento que falhou — é a
   * mesma regra do §5.1.5 ("a tela nunca vê a mensagem interna"), que até esta fase valia só
   * para o Meu Dia. "Internal server error" e "Forbidden resource" são o que o Nest devolve.
   */
  const corpo = texto(raiz as Element);
  const textoTecnicoVazado = [
    "Internal server error",
    "Forbidden resource",
    "Unauthorized",
    "-> 500",
    "-> 403",
  ].filter((agulha) => corpo.includes(agulha));

  return {
    avisosDeErro,
    esqueletosVisiveis,
    afirmacoesDeVazio,
    textoTecnicoVazado,
    amostraDoConteudo: texto(raiz as Element).slice(0, 160),
    temMain: Boolean(main),
  };
}

/**
 * Espera a tela **decidir** — não um tempo fixo.
 *
 * A primeira versão esperava 8s pela ausência de esqueleto e produzia listas de "rotas
 * travadas" diferentes a cada execução, com o mesmo código: 4 numa rodada, 7 na seguinte, 5 na
 * terceira. O que variava não era o produto, era quanto o navegador e o dev server estavam
 * ocupados quando o relógio bateu — medir "ainda tem esqueleto" num instante arbitrário é
 * medir a máquina.
 *
 * A condição certa é disjuntiva: a tela decidiu quando **não há mais esqueleto** OU quando
 * **já apareceu um aviso de erro**. Qualquer um dos dois significa que o estado de carga
 * acabou. Só depois disso a leitura vale — e uma rota que estoure os 20s continua sendo
 * reportada, porque aí ela está travada de verdade.
 */
async function esperarATelaDecidir(page: Page) {
  await page
    .waitForFunction(
      () => {
        const visivel = (el: Element) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        /*
         * O `<main>` primeiro, e isso não é detalhe: sem ele, "zero esqueletos" é satisfeito
         * por uma página que ainda **não montou**. A primeira versão desta espera retornava na
         * hora para as rotas mais lentas, a leitura acontecia com o documento em branco, e elas
         * eram reportadas como "não dizem nada quando o backend falha" — com `(sem <main>)` e
         * texto vazio, que era a própria pista de que a medição tinha corrido cedo demais.
         */
        const main = document.querySelector("main");
        if (!main || (main.textContent ?? "").trim().length === 0) return false;
        const esqueletos = Array.from(main.querySelectorAll(".skeleton-line")).filter(visivel);
        const alertas = Array.from(main.querySelectorAll('[role="alert"]')).filter(visivel);
        return esqueletos.length === 0 || alertas.length > 0;
      },
      undefined,
      { timeout: 20_000 },
    )
    .catch(() => {
      /* estourou os 20s ainda em esqueleto: é o achado, não um erro do teste. */
    });
}

test.describe("Fase 8 — resiliência das rotas quando o backend não colabora", () => {
  test.beforeAll(async ({ request }) => {
    const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
      data: {
        admin: { nomeCompleto: "Admin Fase8 Resiliência", email: adminEmail, senha: adminPassword },
        organization: {
          nomeExibicao: `Fase8 Resiliencia ${stamp}`,
          razaoSocial: `Fase8 Resiliencia ${stamp} Ltda`,
          cnpj: "31.222.333/0001-44",
          pais: "Brasil",
          fusoHorario: "America/Sao_Paulo",
          moeda: "BRL",
        },
        teams: [{ nome: "Equipe Fase8 Resiliência" }],
      },
    });
    expect(bootstrap.ok()).toBeTruthy();
  });

  let urlDaEmpresa: string;
  let urlDaPessoa: string;

  async function entrar(page: Page) {
    await irParaLoginDoKeycloak(page);
    await entrarComCredencial(page, adminEmail, adminPassword);
    await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });
  }

  async function garantirRegistros(page: Page) {
    if (urlDaEmpresa && urlDaPessoa) return;
    await page.goto("/app/companies");
    await page.getByRole("button", { name: "+ Empresa" }).click();
    await page.locator("#company-name").fill(companyName);
    await page.locator("#company-segment").fill("Serviços");
    await page.getByRole("button", { name: "Criar empresa" }).click();
    await page.waitForURL(/\/app\/companies\/[0-9a-f-]+$/, { timeout: 30_000 });
    urlDaEmpresa = new URL(page.url()).pathname;

    await page.goto("/app/people");
    await page.getByRole("button", { name: "+ Pessoa" }).click();
    await page.locator("#person-name").fill(personName);
    await page.getByRole("button", { name: "Criar pessoa" }).click();
    await expect(page.getByText(personName).first()).toBeVisible({ timeout: 30_000 });
    await page.locator("table tbody tr").first().click();
    await page.waitForURL(/\/app\/people\/[0-9a-f-]+$/, { timeout: 30_000 });
    urlDaPessoa = new URL(page.url()).pathname;
  }

  function urlDaRota(rota: (typeof ROTAS)[number]): string {
    if (rota.detalhe === "empresa") return urlDaEmpresa;
    if (rota.detalhe === "pessoa") return urlDaPessoa;
    return rota.url!;
  }

  /**
   * Visita cada rota uma vez com a rede boa, ANTES de derrubar a API.
   *
   * Sem isto o teste mede a coisa errada. O frontend roda em dev server, que compila cada
   * rota sob demanda na primeira visita; a primeira carga de `/app/tasks` leva segundos que a
   * segunda não leva. Medindo a frio, rotas perfeitamente corrigidas apareciam "em esqueleto"
   * porque o esqueleto ainda era o estado legítimo delas quando o relógio estourou — e o
   * resultado variava de execução para execução (medi 4 travadas numa rodada e 7 na seguinte,
   * com o MESMO código). Aquecer torna a medição sobre degradação, não sobre compilação.
   */
  async function aquecerAsRotas(page: Page) {
    for (const rota of ROTAS) {
      await page.goto(urlDaRota(rota));
      await esperarATelaDecidir(page);
    }
  }

  /**
   * Faz toda chamada ao BACKEND responder com o status pedido, com o corpo que o Nest
   * devolveria.
   *
   * O padrão é `${apiBase}/**`, e não `**\/api/**` — achado real ao escrever este teste. O
   * frontend roda em dev server com HMR, e os módulos do próprio app são servidos por HTTP a
   * partir de `/src/api/client.ts`, `/src/api/companies.ts` e mais trinta e oito irmãos.
   * `**\/api/**` casa com todos eles: o teste bloqueava o JavaScript da aplicação, a página
   * vinha em branco, sem `<main>` e sem uma letra de texto, e as 26 rotas eram reportadas como
   * "não dizem nada quando o backend falha" — um resultado perfeitamente reprodutível e
   * completamente falso. Interceptar por caminho é frágil quando o caminho também é código.
   */
  async function derrubarAApi(page: Page, status: number, message: string) {
    await page.route(`${apiBase}/**`, async (route) => {
      await route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify({ statusCode: status, message, error: message }),
      });
    });
  }

  test("com o backend em 500, toda rota diz que falhou — nenhuma trava em carregando, nenhuma afirma vazio", async ({
    page,
  }) => {
    test.setTimeout(25 * 60_000);
    const errosDePagina: string[] = [];
    page.on("pageerror", (erro) => errosDePagina.push(erro.message.slice(0, 120)));

    await entrar(page);
    await garantirRegistros(page);
    await aquecerAsRotas(page);
    await derrubarAApi(page, 500, "Internal server error");

    const mudas: string[] = [];
    const travadas: string[] = [];
    const mentirosas: string[] = [];
    const vazando: string[] = [];

    for (const rota of ROTAS) {
      await page.goto(urlDaRota(rota));
      await esperarATelaDecidir(page);
      const leitura = await page.evaluate(lerTela);

      if (leitura.avisosDeErro.length === 0) {
        mudas.push(
          `${rota.id}${leitura.temMain ? "" : " (sem <main>)"} → ${leitura.amostraDoConteudo}`,
        );
      }
      if (leitura.esqueletosVisiveis > 0) {
        travadas.push(`${rota.id} (${leitura.esqueletosVisiveis} linhas de esqueleto)`);
      }
      if (leitura.avisosDeErro.length === 0 && leitura.afirmacoesDeVazio.length > 0) {
        mentirosas.push(`${rota.id} → ${leitura.afirmacoesDeVazio[0]}`);
      }
      if (leitura.textoTecnicoVazado.length > 0) {
        vazando.push(`${rota.id} → ${leitura.textoTecnicoVazado.join(", ")}`);
      }
    }

    console.log(`[fase8] rotas medidas com 500: ${ROTAS.length}`);
    console.log(
      `[fase8] mudas: ${mudas.length} · travadas: ${travadas.length} · mentirosas: ${mentirosas.length}`,
    );
    /*
     * As três listas saem no console ANTES das asserções: a primeira asserção que falha
     * interrompe o teste, e sem isto só a lista dela apareceria — o que esconde metade do
     * diagnóstico justamente na execução em que ele é mais necessário.
     */
    if (travadas.length > 0) console.log(`[fase8] TRAVADAS: ${travadas.join(" | ")}`);
    if (mudas.length > 0) console.log(`[fase8] MUDAS: ${mudas.join(" | ")}`);
    if (mentirosas.length > 0) console.log(`[fase8] MENTIROSAS: ${mentirosas.join(" | ")}`);
    if (errosDePagina.length > 0) {
      console.log(`[fase8] ERROS DE PÁGINA: ${[...new Set(errosDePagina)].join(" | ")}`);
    }

    expect(travadas, `rotas que ficam em esqueleto para sempre: ${travadas.join(" | ")}`).toEqual(
      [],
    );
    expect(
      mentirosas,
      `rotas que afirmam vazio sem dizer que falharam: ${mentirosas.join(" | ")}`,
    ).toEqual([]);
    expect(mudas, `rotas que não dizem nada quando o backend falha: ${mudas.join(", ")}`).toEqual(
      [],
    );
    expect(
      vazando,
      `rotas que vazam a mensagem interna do servidor: ${vazando.join(" | ")}`,
    ).toEqual([]);
  });

  test("com o backend em 403, a tela fala de acesso — não de falha, e nunca de 'Forbidden resource'", async ({
    page,
  }) => {
    test.setTimeout(25 * 60_000);
    await entrar(page);
    await garantirRegistros(page);
    await aquecerAsRotas(page);
    await derrubarAApi(page, 403, "Forbidden resource");

    const semAviso: string[] = [];
    const semVocabularioDeAcesso: string[] = [];
    const vazando: string[] = [];

    for (const rota of ROTAS) {
      await page.goto(urlDaRota(rota));
      await esperarATelaDecidir(page);
      const leitura = await page.evaluate(lerTela);

      if (leitura.avisosDeErro.length === 0) {
        semAviso.push(rota.id);
      } else if (!leitura.avisosDeErro.some((t) => /acesso|permiss/i.test(t))) {
        semVocabularioDeAcesso.push(`${rota.id} → ${leitura.avisosDeErro[0]}`);
      }
      if (leitura.textoTecnicoVazado.length > 0) {
        vazando.push(`${rota.id} → ${leitura.textoTecnicoVazado.join(", ")}`);
      }
    }

    console.log(`[fase8] rotas medidas com 403: ${ROTAS.length}`);
    console.log(
      `[fase8] sem aviso: ${semAviso.length} · sem vocabulário de acesso: ${semVocabularioDeAcesso.length}`,
    );
    if (semAviso.length > 0) console.log(`[fase8] SEM AVISO: ${semAviso.join(" | ")}`);
    if (semVocabularioDeAcesso.length > 0) {
      console.log(`[fase8] SEM VOCABULÁRIO DE ACESSO: ${semVocabularioDeAcesso.join(" | ")}`);
    }
    if (vazando.length > 0) console.log(`[fase8] VAZANDO: ${vazando.join(" | ")}`);

    expect(semAviso, `rotas silenciosas diante de um 403: ${semAviso.join(", ")}`).toEqual([]);
    expect(
      vazando,
      `rotas que mostram "Forbidden resource" a quem usa: ${vazando.join(" | ")}`,
    ).toEqual([]);
    expect(
      semVocabularioDeAcesso,
      `rotas que tratam permissão negada como falha genérica: ${semVocabularioDeAcesso.join(" | ")}`,
    ).toEqual([]);
  });
});
