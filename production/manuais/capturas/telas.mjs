// Telas mudadas e as da lista "Sem captura", em 1850 e 390, sobre a pilha de `pilha.sh`.
// Cada cena que falhar sai como FALHOU e a saída é 1; as demais continuam.
// Fora daqui, porque a pilha descartável não tem o outro lado: aprovação de liberação temporária
// (CMIaM fora do ar), retomada de envio ao CMPEX e aviso de canal interno (worker).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(AQUI, "../../e2e/package.json"))("@playwright/test");
const BASE = `http://localhost:${process.env.PORTA ?? 4391}`;
const { SAIDA, SENHAS } = process.env;
// SO="regex" refaz só as cenas cujo nome casa.
const SO = new RegExp(process.env.SO ?? "");
fs.mkdirSync(SAIDA, { recursive: true });
const contas = fs
  .readFileSync(SENHAS, "utf8")
  .split("\n")
  .filter((l) => l.includes("@"))
  .map((l) => l.split("\t"));
const conta = (prefixo) => {
  const linha = contas.find((c) => c[0].startsWith(prefixo));
  if (!linha) throw new Error(`conta ${prefixo} não veio na semente`);
  return { email: linha[0], senha: linha[2] };
};

const ROTAS = `today opportunities opportunities/sem-dono companies people leads tasks meetings approvals
messages groups products proposals pipeline reports intelligence/ai-analysis admin/system-health
admin/organization admin/users admin/commercial-rules admin/pipelines admin/duplicates
admin/custom-fields admin/automations admin/verticals admin/ai/autonomy admin/ai/usage
admin/ai/runs admin/subscription admin/integrations admin/data-retention admin/privacy`
  .split(/\s+/)
  .filter(Boolean);

let falhas = 0;
const navegador = await chromium.launch({ args: ["--lang=pt-BR"] });

async function entrar(quem) {
  const contexto = await navegador.newContext({
    viewport: { width: 1850, height: 1000 },
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
  });
  const p = await contexto.newPage();
  p.setDefaultTimeout(15000);
  p.on("request", (r) => {
    const a = r.headers().authorization;
    if (a) p.portador = a;
  });
  await p.goto(`${BASE}/login`);
  await p.locator("#login-email").fill(quem.email);
  await p.locator("#login-senha").fill(quem.senha);
  await p.locator("#login-senha").press("Enter");
  await p.waitForURL(/\/app/);
  return p;
}

async function ir(p, rota) {
  await p.goto(`${BASE}/app/${rota}`);
  await p.waitForLoadState("networkidle").catch(() => {});
  await p.waitForTimeout(800);
}
const botao = (p, nome) => p.getByRole("button", { name: nome }).first();
const popup = (p) => p.getByRole("dialog").last();

async function foto(p, nome, largura) {
  // Página inteira: a rolagem do app é interna; a janela cresce o que faltar antes da foto.
  const janelaAtual = p.viewportSize();
  const falta = await p.evaluate(() =>
    Math.max(
      0,
      ...[...document.querySelectorAll('[data-testid="page-viewport"], .formulario-corpo')].map(
        (el) => el.scrollHeight - el.clientHeight,
      ),
    ),
  );
  if (falta > 0) {
    await p.setViewportSize({ ...janelaAtual, height: janelaAtual.height + Math.min(falta, 12000) });
    await p.waitForTimeout(400);
  }
  await p.screenshot({
    path: path.join(SAIDA, `${nome}-${largura}.png`),
    fullPage: true,
    animations: "disabled",
  });
  const sobra = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (falta > 0) await p.setViewportSize(janelaAtual);
  const janela = await popup(p)
    .boundingBox({ timeout: 500 })
    .catch(() => null);
  console.log(
    "ok",
    nome,
    largura,
    sobra > 0 ? `ESTOURA ${sobra}px` : "",
    janela ? `popup ${Math.round(janela.width)}px` : "",
  );
}

async function cena(p, nome, passos) {
  if (!SO.test(nome)) return;
  for (const largura of [1850, 390]) {
    await p.setViewportSize({ width: largura, height: largura > 500 ? 1000 : 844 });
    try {
      await passos();
      await p.waitForTimeout(600);
      await foto(p, nome, largura);
    } catch (e) {
      falhas++;
      console.log("FALHOU", nome, largura, String(e.message).split("\n")[0].slice(0, 200));
    }
    await p.unrouteAll({ behavior: "ignoreErrors" });
  }
}

const chamar = (p, rota, corpo) =>
  p.evaluate(
    async ([r, c, a]) =>
      (
        await fetch(`/api${r}`, {
          method: "POST",
          headers: { authorization: a, "content-type": "application/json" },
          body: JSON.stringify(c),
        })
      ).status,
    [rota, corpo, p.portador],
  );

const p = await entrar(conta("marcos.lima@"));

for (const rota of ROTAS)
  await cena(p, `tela-${rota.replace(/\//g, "-")}`, () => ir(p, rota));

// popups de cadastro e edição (a largura sai na linha do "ok")
const POPUPS = [
  ["companies", /\+ Empresa/],
  ["people", /\+ Pessoa/],
  ["leads", /\+ Lead/],
  ["opportunities", /\+ Oportunidade/],
  ["tasks", /\+ Tarefa/],
  ["meetings", /\+ Reunião/],
  ["products", /\+ Produto/],
  ["products", /^Editar/],
  ["admin/pipelines", /\+ Pipeline/],
  ["admin/custom-fields", /Novo campo/],
  ["admin/automations", /Nova regra/],
  ["admin/commercial-rules", /Editar alçadas/],
  ["admin/ai/usage", /Editar orçamento/],
];
for (const [rota, nome] of POPUPS) {
  const rotulo = `popup-${rota.replace(/\//g, "-")}-${nome.source.replace(/[^\p{L}]+/gu, "-")}`;
  await cena(p, rotulo, async () => {
    await ir(p, rota);
    await botao(p, nome).click();
    await popup(p).waitFor();
  });
}

await cena(p, "popup-reports-Editar-meta", async () => {
  await ir(p, "reports");
  await p.getByRole("tab", { name: /Metas e forecast/ }).click();
  await botao(p, /^Editar$/).click();
  await popup(p).waitFor();
});

// quatro formatos de número num campo de popup
for (const [i, texto] of ["1.234,56", "1234,56", "1234.56", "0,5"].entries()) {
  await cena(p, `formato-${i + 1}`, async () => {
    await ir(p, "products");
    await botao(p, /\+ Produto/).click();
    await popup(p).getByLabel(/Preço de referência/).fill(texto);
    await popup(p).getByLabel(/^Nome/).click();
  });
}
await cena(p, "desconto-em-branco", async () => {
  await ir(p, "admin/commercial-rules");
  await p.getByLabel(/Limite de desconto sem aprovação/).fill("");
  await botao(p, "Salvar").click();
});
await cena(p, "funil-10-virgula-5", async () => {
  await ir(p, "admin/pipelines");
  await botao(p, /Editar etapas/).click();
  await botao(p, /\+ Etapa/).click();
  await p.getByLabel(/Probabilidade sugerida/).fill("10,5");
  await p.getByLabel(/^Nome/).last().click();
});

await ir(p, "admin/custom-fields");
console.log(
  "campo numérico criado: HTTP",
  await chamar(p, "/custom-field-definitions", {
    entityType: "opportunity",
    key: "medida_captura",
    label: "Medida da captura",
    fieldType: "number",
  }),
);
await cena(p, "campo-personalizado-numerico", async () => {
  await ir(p, "opportunities");
  await p.getByText("Tabela", { exact: true }).click();
  await p.locator("tbody tr").first().click();
  await p.getByRole("link", { name: /Abrir 360/ }).or(botao(p, /Abrir 360/)).first().click();
  await p.getByLabel("Medida da captura").fill("1.234,56");
});
await cena(p, "condicao-2500", async () => {
  await ir(p, "admin/automations");
  await botao(p, /Nova regra/).click();
  // o modelo "Negócio grande" já traz a condição de valor
  await botao(p, /Negócio grande/).click();
  await popup(p).locator('input[inputmode="decimal"]').last().fill("2.500,00");
});

// botões das funções que não tinham caminho
await cena(p, "excluir-funil-e-etapa", async () => {
  await ir(p, "admin/pipelines");
  await botao(p, /Editar etapas/).click();
});
await cena(p, "excluir-analise", () => ir(p, "intelligence/ai-analysis"));
await cena(p, "operacao-com-fuso", async () => {
  await ir(p, "admin/organization");
  await p.getByLabel("Fuso horário").scrollIntoViewIfNeeded();
});

// carregando e erro de gravação: a rede é segurada ou recusada só no navegador desta captura
await cena(p, "carregando", async () => {
  await p.route("**/api/companies**", () => {});
  await p.goto(`${BASE}/app/companies`);
  await p.waitForTimeout(2500);
});
await cena(p, "erro-de-gravacao", async () => {
  await ir(p, "companies");
  await p.route("**/api/companies", (r) =>
    r.request().method() === "POST" ? r.fulfill({ status: 500, body: "{}" }) : r.continue(),
  );
  await botao(p, /\+ Empresa/).click();
  await popup(p).getByLabel(/^Nome/).first().fill("Empresa da captura");
  await botao(p, "Criar empresa").click();
});

// permissão restrita: vendedora
const restrita = await entrar(conta("camila.andrade@"));
for (const rota of ["today", "approvals", "admin/pipelines", "companies"])
  await cena(restrita, `restrito-${rota.replace(/\//g, "-")}`, () => ir(restrita, rota));

await navegador.close();
console.log("FALHAS", falhas);
process.exit(falhas ? 1 : 0);
