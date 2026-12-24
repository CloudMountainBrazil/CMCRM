// Capturas do manual, sobre a pilha descartável de `pilha.sh` (dados fictícios da semente).
// Cria no banco descartável só o que a semente não tem (verticais e um par de empresas repetidas). uso: SENHAS=<arquivo> node capturar.mjs [nome...]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(AQUI, "../../e2e/package.json"))("@playwright/test");
const BASE = `http://localhost:${process.env.PORTA ?? 4391}`;
const SAIDA = path.join(AQUI, "..", "imagens");
const [email, , senha] = fs
  .readFileSync(process.env.SENHAS, "utf8")
  .split("\n")
  .find((l) => l.startsWith("marcos.lima@"))
  .split("\t");

const botao = (p, name, exact = true) => p.getByRole("button", { name, exact }).first();
const janela = (p) => p.getByRole("dialog").last();
async function ir(p, rota) {
  await p.goto(BASE + rota);
  await p.waitForLoadState("load");
  await p.waitForTimeout(3500);
}
async function abrirNegocio(p) {
  await ir(p, "/app/opportunities");
  await p.getByRole("button", { name: "Tabela", exact: true }).click().catch(() => {});
  await p.getByText("Rede do campus e videomonitoramento").first().click();
  await p.getByRole("button", { name: /Abrir 360/ }).or(p.getByRole("link", { name: /Abrir 360/ })).first().click();
  await p.waitForTimeout(3000);
}
async function criarVerticais(p) {
  await ir(p, "/app/admin/verticals");
  for (const nome of ["Segurança eletrônica", "Redes e conectividade"]) {
    if (await p.getByText(nome, { exact: true }).count()) continue;
    await p.getByRole("textbox").first().fill(nome);
    await botao(p, "Adicionar").click();
    await p.waitForTimeout(1500);
  }
  await p.getByText("Segurança eletrônica", { exact: true }).first().click();
  await p.waitForTimeout(800);
  for (const nome of ["Videomonitoramento", "Controle de acesso"]) {
    if (await p.getByText(nome, { exact: true }).count()) continue;
    await p.getByRole("textbox").last().fill(nome);
    await p.getByRole("button", { name: "Adicionar", exact: true }).last().click();
    await p.waitForTimeout(1500);
  }
}
async function criarRepetidas(p) {
  await ir(p, "/app/admin/duplicates");
  if (await botao(p, "Comparar").count()) return;
  for (const nome of ["Padaria Exemplo Comercial Ltda", "Padaria Exemplo Comercial"]) {
    await ir(p, "/app/companies");
    await botao(p, "+ Empresa").click();
    await p.getByRole("dialog").getByLabel(/^Nome/).first().fill(nome);
    await botao(p, "Criar empresa").click();
    await p.waitForTimeout(2500);
  }
  await ir(p, "/app/admin/duplicates");
}
async function linhaDe(p, texto) {
  await ir(p, "/app/admin/users");
  await p.getByRole("row", { name: texto }).getByRole("button", { name: /⋯|ações/i }).click();
}

// nome -> [passos, o que fotografar ("pagina" ou "janela")]
const CENAS = {
  "admin-verticais": [criarVerticais, "pagina"],
  "barra": [async (p) => { await ir(p, "/app/today"); await botao(p, "Criar", false).click(); }, "topo"],
  "meu-dia": [(p) => ir(p, "/app/today"), "pagina"],
  "nova-empresa": [async (p) => { await ir(p, "/app/companies"); await botao(p, "+ Empresa").click(); }, "janela"],
  "nova-oportunidade": [async (p) => { await ir(p, "/app/opportunities"); await botao(p, "+ Oportunidade").click(); }, "janela"],
  "kanban": [async (p) => { await ir(p, "/app/opportunities"); await p.getByText("Kanban", { exact: true }).click(); }, "pagina"],
  "ganhar": [async (p) => { await abrirNegocio(p); await botao(p, "Ganhar").click(); }, "janela"],
  "nova-tarefa": [async (p) => { await ir(p, "/app/tasks"); await botao(p, "+ Tarefa").click(); }, "janela"],
  "nova-proposta": [async (p) => {
    await abrirNegocio(p);
    await p.getByRole("tab", { name: "Propostas" }).click();
    await botao(p, "+ Proposta").click();
  }, "janela"],
  "admin-convidar": [async (p) => {
    await ir(p, "/app/admin/users");
    await botao(p, "Convidar usuário").click();
    await p.getByRole("dialog").getByLabel("Nome").fill("Maria Exemplo");
    await p.getByRole("dialog").getByLabel("E-mail").fill("maria@exemplo.invalid");
  }, "janela"],
  "admin-desativar": [async (p) => { await linhaDe(p, /Camila Rocha/); await p.getByRole("menuitem", { name: "Desativar" }).click(); }, "janela"],
  "admin-campo": [async (p) => { await ir(p, "/app/admin/custom-fields"); await botao(p, "Novo campo").click(); }, "janela"],
  "admin-duplicatas": [async (p) => { await criarRepetidas(p); await botao(p, "Comparar").click(); await p.waitForTimeout(1500); }, "janela"],
  "admin-trilha": [(p) => ir(p, "/app/admin/audit-trail"), "pagina"],
};

const pedidas = process.argv.slice(2);
const navegador = await chromium.launch({
  args: ["--lang=pt-BR"],
  env: { ...process.env, LANG: "pt_BR.UTF-8", LANGUAGE: "pt_BR" },
});
const contexto = await navegador.newContext({
  viewport: { width: 1280, height: 800 },
  locale: "pt-BR",
  timezoneId: "America/Sao_Paulo",
  colorScheme: "light",
});
const pagina = await contexto.newPage();
pagina.setDefaultTimeout(20000);
await pagina.goto(BASE + "/login");
await pagina.locator("#login-email").fill(email);
await pagina.locator("#login-senha").fill(senha);
await pagina.locator("#login-senha").press("Enter");
await pagina.waitForURL(/\/app/);
await pagina.waitForTimeout(3000);

fs.mkdirSync(SAIDA, { recursive: true });
let falhas = 0;
for (const [nome, [passos, alvo]] of Object.entries(CENAS)) {
  if (pedidas.length && !pedidas.includes(nome)) continue;
  const arquivo = path.join(SAIDA, `${nome}.png`);
  try {
    await passos(pagina);
    await pagina.waitForTimeout(800);
    if (alvo === "janela") await janela(pagina).screenshot({ path: arquivo, animations: "disabled" });
    else
      await pagina.screenshot({
        path: arquivo,
        animations: "disabled",
        ...(alvo === "topo" && { clip: { x: 0, y: 0, width: 1280, height: 320 } }),
      });
    console.log("ok", nome);
  } catch (e) {
    falhas++;
    console.log("FALHOU", nome, String(e.message).split("\n").slice(0, 3).join(" | ").slice(0, 300));
  }
}
await navegador.close();
process.exit(falhas ? 1 : 0);
