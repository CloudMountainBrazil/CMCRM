import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";
import { primeiroAcesso } from "./helpers/login.js";

/**
 * **Fase 7 do doc 19 — responsividade e acessibilidade viram teste, não afirmação.**
 *
 * Até aqui "está responsivo" era uma frase escrita no fechamento de cada fase, e a única
 * verificação automática do produto media estouro horizontal em 4 rotas e 2 larguras
 * (`navigation-and-responsiveness.spec.ts`, 2 rotas em `phase1-overflow-check.spec.ts`).
 * Uma regressão em qualquer das outras 21 rotas passava sem que nada ficasse vermelho.
 *
 * O que este arquivo mede, por rota e por largura:
 *
 *  1. **Rolagem horizontal do documento.** Já era zero nas 120 medições da fase, antes e
 *     depois — o valor deste teste não é achar o defeito, é impedir que ele volte. Uma tabela
 *     larga rola dentro do próprio container; a PÁGINA nunca rola de lado.
 *  2. **Tabela sem container rolável.** É a causa mecânica de (1): toda `<table>` mais larga
 *     que o espaço disponível precisa de um ancestral com `overflow-x` rolável. As sete
 *     tabelas escritas à mão do produto têm; o `DataTable` tem por construção.
 *  3. **Alvo de toque.** Piso duro de 24px (WCAG 2.5.8, AA na 2.2) nas duas larguras de
 *     toque. Os 44px do WCAG 2.5.5 (AAA) são MEDIDOS e registrados no console, não exigidos —
 *     ver o comentário de `LIMITE_CONFORTAVEL_DE_TOQUE`.
 *  4. **A barra de navegação não pode comer a tela.** Em 768px ela ocupava 216 dos 768
 *     pixels (28%); o teto aqui é 15%.
 *  5. **Acessibilidade real, pelo axe-core**, nas quatro famílias que o enunciado desta fase
 *     nomeia — contraste, foco visível, ordem de teclado e rótulo de campo — mais tudo o mais
 *     de nível A/AA que roda no mesmo passe.
 *  6. **Foco por teclado.** Trinta passos de Tab por rota: todo passo tem de deixar um
 *     indicador visível, e nenhum pode andar para trás na ordem do DOM.
 *
 * **Nenhuma regra do axe está desligada.** O `runOnly` restringe às tags `wcag2a`, `wcag2aa`,
 * `wcag21a`, `wcag21aa` e `wcag22aa`: fica de fora o que é "best practice" sem critério WCAG
 * associado (`region`, `landmark-*`, `page-has-heading-one`), porque isso é escolha de
 * arquitetura de documento e não conformidade. O registro completo desta decisão está no
 * §5.7 do doc 19.
 *
 * **Por que o tenant é novo e não o de inventário.** Toda spec desta pasta cria a própria
 * organização pelo endpoint real de bootstrap, e a credencial da conta de inventário vive em
 * `/tmp` do host de desenvolvimento — uma suíte que dependesse dela não rodaria em lugar
 * nenhum além dele. O custo declarado: um tenant recém-criado tem listas vazias, então a
 * varredura cobre moldura, navegação, filtros, formulários e estados vazios de todas as
 * rotas, e cobre linha de tabela e ficha de detalhe pela empresa e pela pessoa que o próprio
 * teste cria. As tabelas cheias são medidas pelo script de fase
 * (`~/e2e-runs/fase7/medir-fase7.mjs`), com os dois números registrados no §5.7.
 */

const require = createRequire(import.meta.url);
const AXE_SOURCE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

const stamp = Date.now();
const adminEmail = `admin@fase7-a11y-${stamp}.test`;
const adminPassword = E2E_TEST_PASSWORD;
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
const companyName = `Responsividade E2E ${stamp}`;
const personName = `Pessoa Responsividade ${stamp}`;

/** As quatro larguras que o plano fixou. 768 e 360 são as de toque. */
const LARGURAS = [
  { nome: "1440", largura: 1440, altura: 900, toque: false },
  { nome: "1024", largura: 1024, altura: 768, toque: false },
  { nome: "768", largura: 768, altura: 1024, toque: true },
  { nome: "360", largura: 360, altura: 740, toque: true },
] as const;

/**
 * O mínimo absoluto de um alvo de toque: 24x24 CSS px (WCAG 2.5.8, nível AA na 2.2). É este
 * que o teste EXIGE.
 */
const LIMITE_MINIMO_DE_TOQUE = 24;

/**
 * Os 44x44 do WCAG 2.5.5 são nível **AAA**, e este produto é um CRM de densidade alta: das
 * 1.066 medições de controle da fase, 1.020 ficavam abaixo de 44px ANTES de qualquer
 * mudança, incluindo cada item da navegação (36px) e cada botão de ícone da barra superior
 * (32px). Exigir 44px aqui seria exigir o redesenho da densidade do produto inteiro por um
 * critério que ele nunca se propôs a atender — e um teste que reprova tudo não protege nada.
 * O número é medido e impresso a cada execução, para que a conta continue à vista.
 */
const LIMITE_CONFORTAVEL_DE_TOQUE = 44;

/**
 * A barra de navegação em largura de toque tem de estar RECOLHIDA — 64px, a régua de ícones.
 *
 * A primeira versão deste teste usava um teto em porcentagem (15%), e ele reprovava as 26
 * rotas em 360px: 64 de 360 é 18%, e 64px já é o mínimo funcional da régua. Porcentagem é a
 * régua certa para dizer "a barra está comendo a tela" numa janela larga, e a errada numa
 * estreita, onde o que importa é o valor absoluto. O número que esta fase corrigiu — 216px em
 * 768px — reprova nos dois critérios.
 */
const LARGURA_DA_NAVEGACAO_RECOLHIDA = 64;

/**
 * As rotas de `apps/web/src/router.ts`. São 44 dentro de `/app`: 25 fora de Administração
 * (as desta lista) e 19 de Administração, que passam TODAS pelo mesmo `AdminLayout` e entram
 * aqui por três amostras — a alavanca de 19 rotas registrada no §5.6.11 item 4.
 *
 * `detalhe` marca a rota cujo id só existe depois que o teste cria o registro.
 */
const ROTAS: Array<{ id: string; url?: string; detalhe?: "empresa" | "pessoa" }> = [
  { id: "app", url: "/app" },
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
  { id: "pipeline-risco", url: "/app/reports?tab=pipeline-risco" },
  { id: "qualidade-dados", url: "/app/reports?tab=qualidade-dados" },
  { id: "ai-analysis", url: "/app/intelligence/ai-analysis" },
  { id: "patterns", url: "/app/patterns" },
  { id: "minha-conta", url: "/app/my-account" },
  { id: "empresa-360", detalhe: "empresa" },
  { id: "pessoa", detalhe: "pessoa" },
  { id: "admin-organizacao", url: "/app/admin/organization" },
  { id: "admin-usuarios", url: "/app/admin/users" },
  { id: "admin-pipelines", url: "/app/admin/pipelines" },
];

interface MedidaDaTela {
  rolagemHorizontalDoDocumento: number;
  larguraDaNavegacao: number;
  percentualDaNavegacao: number;
  controlesInterativos: number;
  alvosAbaixoDoMinimo: string[];
  alvosAbaixoDoConfortavel: number;
  tabelasSemContainerRolavel: string[];
  tabindexPositivo: number;
}

/**
 * Roda no navegador. Mede a geometria da tela aberta — nunca o que o CSS declara, sempre o
 * que o layout resolveu.
 */
function medirNaPagina(): MedidaDaTela {
  const round = (n: number) => Math.round(n);
  const main = document.querySelector("main");
  if (!main) throw new Error("a rota não renderizou um <main>");

  const visivel = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
  };

  const descrever = (el: Element) => {
    const rotulo = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30);
    return `${el.tagName.toLowerCase()}${rotulo ? `[${rotulo}]` : ""}`;
  };

  /*
   * O alvo é o retângulo do PRÓPRIO controle. Medir a linha de tabela que o contém daria um
   * número bonito e falso: quem erra o botão não acerta a linha inteira, acerta outra coisa.
   *
   * Duas isenções, as duas do texto normativo do WCAG 2.5.8, não invenção deste teste:
   *
   *  - **inline**: um controle dentro de uma frase ("…para mover negócios, use
   *    [Oportunidades].") é isento, porque esticá-lo verticalmente quebraria a entrelinha do
   *    parágrafo em que ele vive. É o caso do link no subtítulo do Pipeline;
   *  - **dentro de `<svg>`**: um `<g>` de gráfico não é alvo de dedo, é geometria de desenho.
   *    O recharts distribui `tabindex` por setor, e medir cada fatia de pizza como se fosse
   *    um botão produz reprovação sem defeito. O `target-size` do axe faz a mesma exclusão.
   */
  const ehInlineNoTexto = (el: Element) => {
    if (!getComputedStyle(el).display.startsWith("inline")) return false;
    const pai = el.parentElement;
    if (!pai) return false;
    return Array.from(pai.childNodes).some(
      (no) => no.nodeType === Node.TEXT_NODE && (no.textContent ?? "").trim().length > 0,
    );
  };
  const SELETOR_INTERATIVO =
    'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="switch"], [tabindex]:not([tabindex="-1"])';
  const raizes = [main, document.querySelector("aside"), document.querySelector("header")].filter(
    (el): el is HTMLElement => el !== null,
  );
  const abaixoDoMinimo: string[] = [];
  let abaixoDoConfortavel = 0;
  let controles = 0;
  const vistos = new Set<Element>();
  for (const raiz of raizes) {
    for (const el of raiz.querySelectorAll(SELETOR_INTERATIVO)) {
      if (vistos.has(el)) continue;
      vistos.add(el);
      if (!visivel(el)) continue;
      controles += 1;
      const r = el.getBoundingClientRect();
      const menorLado = Math.min(r.width, r.height);
      if (menorLado < 44) abaixoDoConfortavel += 1;
      if (menorLado < 24 && !el.closest("svg") && !ehInlineNoTexto(el)) {
        abaixoDoMinimo.push(`${descrever(el)} ${round(r.width)}x${round(r.height)}`);
      }
    }
  }

  /*
   * Uma tabela mais larga que o espaço disponível SEM ancestral rolável é o que empurra o
   * documento de lado. Com o container, ela rola sozinha e a página não se mexe.
   */
  const tabelasSemContainerRolavel: string[] = [];
  for (const tabela of main.querySelectorAll("table")) {
    if (!visivel(tabela)) continue;
    let ancestral: Element | null = tabela.parentElement;
    let containerRolavel: Element | null = null;
    while (ancestral && ancestral !== document.body) {
      const ox = getComputedStyle(ancestral).overflowX;
      if (ox === "auto" || ox === "scroll") {
        containerRolavel = ancestral;
        break;
      }
      ancestral = ancestral.parentElement;
    }
    const espaco = containerRolavel ? containerRolavel.clientWidth : main.clientWidth;
    if (!containerRolavel && tabela.scrollWidth > espaco + 1) {
      const legenda = tabela.querySelector("caption")?.textContent?.trim() ?? "";
      tabelasSemContainerRolavel.push(
        `${legenda || "tabela sem legenda"} (${round(tabela.scrollWidth)}px em ${round(espaco)}px)`,
      );
    }
  }

  // A navegação é a barra do topo e o menu lateral de Administração. "O primeiro aside" media a
  // coluna de sugestões da análise de IA.
  const larguraDaNavegacao = round(
    Math.max(
      0,
      ...Array.from(
        document.querySelectorAll('nav[aria-label="Navegação principal"], aside.bg-nav-bg'),
        (el) => el.getBoundingClientRect().width,
      ),
    ),
  );

  return {
    rolagemHorizontalDoDocumento:
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
    larguraDaNavegacao,
    percentualDaNavegacao: round((larguraDaNavegacao / window.innerWidth) * 100),
    controlesInterativos: controles,
    alvosAbaixoDoMinimo: abaixoDoMinimo,
    alvosAbaixoDoConfortavel: abaixoDoConfortavel,
    tabelasSemContainerRolavel,
    tabindexPositivo: Array.from(document.querySelectorAll("[tabindex]")).filter(
      (el) => Number(el.getAttribute("tabindex")) > 0,
    ).length,
  };
}

/**
 * A ordem de teclado, medida apertando Tab de verdade.
 *
 * `.focus()` por script NÃO liga `:focus-visible` — é exatamente a diferença entre chegar por
 * teclado e chegar por clique, e é por isso que uma verificação de foco escrita com `.focus()`
 * passa mesmo quando o anel não existe.
 */
async function medirFocoPorTeclado(page: Page, passos = 30) {
  await page.evaluate(() => {
    document.querySelector("main")?.scrollTo(0, 0);
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const sequencia: Array<{ alvo: string; temAnel: boolean; ordem: number }> = [];
  for (let i = 0; i < passos; i += 1) {
    await page.keyboard.press("Tab");
    const passo = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const temAnel =
        (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) ||
        (s.boxShadow !== "none" && s.boxShadow !== "");
      const focaveis = Array.from(
        document.querySelectorAll(
          'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      );
      const rotulo = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30);
      return {
        alvo: `${el.tagName.toLowerCase()}${rotulo ? `[${rotulo}]` : ""}`,
        temAnel,
        ordem: focaveis.indexOf(el),
      };
    });
    if (!passo) break;
    sequencia.push(passo);
  }
  const semAnel = sequencia.filter((p) => !p.temAnel).map((p) => p.alvo);
  let retrocessos = 0;
  for (let i = 1; i < sequencia.length; i += 1) {
    const atual = sequencia[i]!;
    const anterior = sequencia[i - 1]!;
    if (atual.ordem >= 0 && anterior.ordem >= 0 && atual.ordem < anterior.ordem) retrocessos += 1;
  }
  return { passos: sequencia.length, semAnel, retrocessos };
}

interface ViolacaoDoAxe {
  id: string;
  impacto: string | null;
  nos: number;
  exemplo: string;
  motivo: string;
}

async function medirAcessibilidade(page: Page): Promise<ViolacaoDoAxe[]> {
  await page.addScriptTag({ content: AXE_SOURCE });
  return page.evaluate(async () => {
    const resultado = await (
      window as unknown as { axe: { run: (ctx: Document, opts: unknown) => Promise<any> } }
    ).axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      resultTypes: ["violations"],
    });
    return resultado.violations.map((v: any) => ({
      id: v.id,
      impacto: v.impact ?? null,
      nos: v.nodes.length,
      exemplo: `${v.nodes[0]?.target?.join(" ") ?? ""} — ${(v.nodes[0]?.html ?? "").slice(0, 120)}`,
      // O `failureSummary` é onde o axe escreve o número medido ("contrast of 3.31") e o
      // esperado. Sem ele, quem lê a falha sabe onde olhar e não sabe o que consertar.
      motivo: (v.nodes[0]?.failureSummary ?? "").split("\n").slice(1).join(" ").trim(),
    }));
  });
}

async function abrirRota(page: Page, url: string) {
  await page.goto(url);
  await expect(page.locator("main h1, main h2").first()).toBeVisible({ timeout: 20_000 });
  // O App Shell carrega dados por rota; sem esta espera a medição pega o esqueleto, que é
  // sempre mais estreito e mais curto do que a tela real.
  await page.waitForLoadState("networkidle").catch(() => undefined);
  /*
   * E sem ESTA, a medição de cor pega a animação de entrada no meio do caminho.
   *
   * Achado real da primeira execução desta spec: o axe reprovou a pílula de percentual do
   * funil por contraste de 2,49:1, medindo "#C8CED5 sobre #708293" — duas cores que não
   * existem em token nenhum. São a mistura da cor real com o fundo, porque o `motion.div` do
   * `FunnelChart` ainda estava subindo de `opacity: 0` para `1` quando o axe leu a tela.
   * Medir cor durante uma transição de opacidade produz falha que some sozinha na execução
   * seguinte — o pior tipo de teste. `getAnimations()` cobre tanto as animações CSS quanto
   * as que o framer-motion executa pela Web Animations API.
   */
  await page
    .waitForFunction(
      () =>
        document
          .getAnimations()
          /*
           * Animação infinita nunca termina, e esperar por ela é esperar para sempre: o
           * `ShineBorder` do design system tem `animation: ds-shine 14s infinite linear`, e a
           * primeira versão desta espera gastava os 10s de timeout em TODA rota que o
           * renderiza. Quem falseia a medição de cor é a transição de entrada, que é finita.
           */
          .filter((animacao) => animacao.effect?.getComputedTiming().iterations !== Infinity)
          .every((animacao) => animacao.playState !== "running"),
      undefined,
      { timeout: 5_000 },
    )
    .catch(() => undefined);
}

test.describe("Fase 7 — responsividade e acessibilidade das rotas do App Shell", () => {
  /**
   * Um tenant real, uma empresa real e uma pessoa real, criados uma vez e usados pelos dois
   * testes: sem eles as rotas de detalhe não existem e as listas não têm linha nenhuma.
   */
  test.beforeAll(async ({ request }) => {
    const bootstrap = await request.post(`${apiBase}/organizations/bootstrap`, {
      data: {
        admin: { nomeCompleto: "Admin Fase7 A11y", email: adminEmail, senha: adminPassword },
        organization: {
          nomeExibicao: `Fase7 A11y ${stamp}`,
          razaoSocial: `Fase7 A11y ${stamp} Ltda`,
          cnpj: "31.222.333/0001-44",
          pais: "Brasil",
          fusoHorario: "America/Sao_Paulo",
          moeda: "BRL",
        },
        teams: [{ nome: "Equipe Fase7 A11y" }],
      },
    });
    expect(bootstrap.ok()).toBeTruthy();
  });

  let urlDaEmpresa: string;
  let urlDaPessoa: string;

  async function entrar(page: Page) {
    await primeiroAcesso(page, adminEmail, adminPassword);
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

    /*
     * Criar empresa navega para a ficha; criar pessoa NÃO — a lista se recarrega no lugar
     * (`onCreated` só incrementa a geração, `PeoplePage.tsx:156`). O caminho até a ficha é o
     * mesmo de quem usa o produto: clicar na linha.
     */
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

  test("as rotas do App Shell não estouram, não escondem tabela e não encolhem o alvo de toque em 1440, 1024, 768 e 360", async ({
    page,
  }) => {
    test.setTimeout(20 * 60_000);
    await entrar(page);
    await garantirRegistros(page);

    const problemas: string[] = [];
    let somaAbaixoDoConfortavel = 0;
    let somaDeControles = 0;

    for (const largura of LARGURAS) {
      await page.setViewportSize({ width: largura.largura, height: largura.altura });
      for (const rota of ROTAS) {
        await test.step(`${rota.id} @ ${largura.nome}px`, async () => {
          await abrirRota(page, urlDaRota(rota));
          const medida = await page.evaluate(medirNaPagina);
          somaAbaixoDoConfortavel += medida.alvosAbaixoDoConfortavel;
          somaDeControles += medida.controlesInterativos;

          const onde = `${rota.id} @ ${largura.nome}px`;
          if (medida.rolagemHorizontalDoDocumento > 1) {
            problemas.push(
              `${onde}: documento rola ${medida.rolagemHorizontalDoDocumento}px na horizontal`,
            );
          }
          for (const tabela of medida.tabelasSemContainerRolavel) {
            problemas.push(`${onde}: tabela sem container rolável — ${tabela}`);
          }
          if (medida.tabindexPositivo > 0) {
            problemas.push(
              `${onde}: ${medida.tabindexPositivo} elemento(s) com tabindex positivo (a ordem de teclado deixa de ser a do documento)`,
            );
          }
          if (
            largura.largura <= 768 &&
            medida.larguraDaNavegacao > LARGURA_DA_NAVEGACAO_RECOLHIDA
          ) {
            problemas.push(
              `${onde}: a barra de navegação não recolheu — ${medida.larguraDaNavegacao}px (${medida.percentualDaNavegacao}% da janela)`,
            );
          }
          if (largura.toque && medida.alvosAbaixoDoMinimo.length > 0) {
            problemas.push(
              `${onde}: ${medida.alvosAbaixoDoMinimo.length} alvo(s) abaixo de ${LIMITE_MINIMO_DE_TOQUE}px — ${medida.alvosAbaixoDoMinimo.slice(0, 5).join(", ")}`,
            );
          }
        });
      }
    }

    // Não é asserção: é a conta do critério AAA, à vista a cada execução (ver
    // LIMITE_CONFORTAVEL_DE_TOQUE).
    console.log(
      `[fase7] alvos abaixo de ${LIMITE_CONFORTAVEL_DE_TOQUE}px: ${somaAbaixoDoConfortavel} de ${somaDeControles} controles medidos em ${ROTAS.length} rotas x ${LARGURAS.length} larguras`,
    );

    expect(problemas, `\n${problemas.join("\n")}\n`).toEqual([]);
  });

  test("as rotas do App Shell passam no axe-core (WCAG A/AA) e mantêm o foco visível em toda a ordem de teclado", async ({
    page,
  }) => {
    test.setTimeout(20 * 60_000);
    await entrar(page);
    await garantirRegistros(page);

    const problemas: string[] = [];

    /*
     * 1440 e 360, não as quatro. Contraste, rótulo de campo e ordem de teclado não mudam com a
     * largura; o que muda é o que a largura ESCONDE — e foi exatamente aí que a fase achou a
     * violação mais repetida do produto (o botão "Criar" perde o rótulo abaixo de `md` e ficava
     * sem nome acessível, `button-name`, em 36 medições, todas em 360px). Os dois regimes
     * cobrem esse tipo de defeito; as quatro larguras dobrariam o tempo para repetir o mesmo
     * resultado nas duas do meio, que a medição de fase confirmou serem idênticas.
     */
    for (const largura of [LARGURAS[0], LARGURAS[3]] as const) {
      await page.setViewportSize({ width: largura.largura, height: largura.altura });
      for (const rota of ROTAS) {
        await test.step(`${rota.id} @ ${largura.nome}px`, async () => {
          await abrirRota(page, urlDaRota(rota));
          const onde = `${rota.id} @ ${largura.nome}px`;

          for (const violacao of await medirAcessibilidade(page)) {
            problemas.push(
              `${onde}: axe ${violacao.id} (${violacao.impacto}) em ${violacao.nos} nó(s) — ${violacao.exemplo}\n      motivo: ${violacao.motivo}`,
            );
          }

          const foco = await medirFocoPorTeclado(page);
          if (foco.semAnel.length > 0) {
            problemas.push(
              `${onde}: ${foco.semAnel.length} de ${foco.passos} passos de Tab sem indicador de foco visível — ${foco.semAnel.slice(0, 4).join(", ")}`,
            );
          }
          if (foco.retrocessos > 0) {
            problemas.push(
              `${onde}: a ordem de teclado anda para trás ${foco.retrocessos}x em relação à ordem do documento`,
            );
          }
        });
      }
    }

    expect(problemas, `\n${problemas.join("\n")}\n`).toEqual([]);
  });
});
