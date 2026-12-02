// Homologação de front da esteira: Lighthouse (flow, snapshot por tela) + axe-core, por papel.
// Uso: node esteira_homolog_front.mjs CONFIG.json SAIDA.json
// Env: ZAP_BASE_URL (único alvo permitido), e as variáveis de usuário/senha que o CONFIG nomeia
// (valores nunca são impressos). Chromium é o do image pinado do workflow (/ms-playwright).
// Tela = aba do menu superior (texto) ou rota ({nome, rota}, para SPA com roteador). A tela do login
// vem de front.login_ui (padrão = a do PreSales). A origem do front é a de ZAP_BASE_URL (sem o caminho).
import fs from "node:fs";
import puppeteer from "puppeteer-core";
import { startFlow } from "lighthouse";
import { AxePuppeteer } from "@axe-core/puppeteer";

const [, , configPath, outPath] = process.argv;
const todo = JSON.parse(fs.readFileSync(configPath, "utf8"));
const cfg = todo.front;
const base = (process.env.ZAP_BASE_URL || "").replace(/\/+$/, "");
if (!/^https?:\/\/[^/]+/.test(base)) throw new Error("ZAP_BASE_URL ausente ou inválida");
const origemPermitida = new URL(base).origin;
const UI = { rota: "/", espera: "#login-card", email: 'input[type="email"]', senha: 'input[type="password"]', botao_texto: "Entrar", botao_seletor: null, ...(cfg.login_ui || {}) };

const chromium = fs.readdirSync("/ms-playwright").filter((d) => d.startsWith("chromium-")).sort().pop();
const executablePath = `/ms-playwright/${chromium}/chrome-linux/chrome`;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

async function assentar(page) {
  await page.waitForNetworkIdle({ idleTime: 800, timeout: 8000 }).catch(() => undefined);
  await espera(500);
}

async function entrar(page, usuario, senha) {
  await page.goto(origemPermitida + UI.rota, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(UI.espera, { visible: true, timeout: 60000 });
  await page.type(UI.email, usuario);
  await page.type(UI.senha, senha);
  const clicou = await page.evaluate((texto, seletor) => {
    const b = seletor ? document.querySelector(seletor) : [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === texto);
    if (b) b.click();
    return !!b;
  }, UI.botao_texto, UI.botao_seletor);
  if (!clicou) throw new Error("botão de entrar não encontrado");
  await page.waitForSelector(UI.espera, { hidden: true, timeout: 30000 });
  await assentar(page);
}

async function abrirRota(page, rota) {
  await page.goto(origemPermitida + rota, { waitUntil: "domcontentloaded" });
  await assentar(page);
  // Sem permissão o roteador devolve a outra rota (ou o login): a tela pedida não existe para o papel.
  return new URL(page.url()).pathname.replace(/\/+$/, "") === rota.replace(/\/+$/, "");
}

async function abrirAba(page, nome) {
  const ok = await page.evaluate((n) => {
    const b = [...document.querySelectorAll("nav button")].find((x) => x.textContent.trim().startsWith(n));
    if (b) b.click();
    return !!b;
  }, nome);
  if (ok) await assentar(page);
  return ok;
}

// Trilha de diagnóstico: só vai ao log quando o scanner falha (URL sem query, nunca cabeçalho nem corpo).
const trilha = [];
const estrangeiras = new Set();
let paginaAtual = null;
const anota = (t) => { if (trilha.length < 25) trilha.push(t.slice(0, 200)); };

const relatorio = { check: "homolog-front", rodou: false, achados: [], avisos: [], resumo: [], telas: [] };
// Allowlist do alvo SEM interceptação CDP (que travava o axe com "Network.enable timed out"): o Chromium só
// resolve o host de ZAP_BASE_URL (o /etc/hosts do job entra pela exceção); o resto vira ~NOTFOUND.
const hostPermitido = new URL(base).hostname;
const browser = await puppeteer.launch({
  executablePath, headless: true, protocolTimeout: 300000,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${hostPermitido}`],
});
try {
  for (const [papel, p] of Object.entries(todo.papeis)) {
    const usuario = process.env[p.user_env], senha = process.env[p.pass_env];
    if (!usuario || !senha) throw new Error(`credencial do papel ${papel} ausente (${p.user_env}/${p.pass_env})`);
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    paginaAtual = page;
    page.on("requestfailed", (r) => anota(`requestfailed ${new URL(r.url()).pathname} ${r.failure()?.errorText}`));
    page.on("pageerror", (e) => anota(`pageerror ${String(e.message || e)}`));
    page.on("response", (r) => { if (r.status() >= 400) anota(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
    // Só observa: pedido a outra origem (que a regra de DNS acima já derruba) vira linha de resumo.
    page.on("request", (r) => {
      const u = r.url();
      if (!/^(data|blob|about):/.test(u) && new URL(u).origin !== origemPermitida) estrangeiras.add(new URL(u).origin);
    });
    await entrar(page, usuario, senha);
    const flow = await startFlow(page, {
      config: { extends: "lighthouse:default", settings: { onlyCategories: ["accessibility", "best-practices"], formFactor: "desktop", screenEmulation: { disabled: true } } },
    });
    for (const item of cfg.telas[papel] || []) {
      const nome = typeof item === "string" ? item : item.nome;
      const linha = { papel, tela: nome };
      const aberta = typeof item === "string" ? await abrirAba(page, nome) : await abrirRota(page, item.rota);
      if (!aberta) {
        linha.ausente = true;
        relatorio.telas.push(linha);
        relatorio.resumo.push(`${papel} / ${nome}: tela ausente para o papel`);
        continue;
      }
      const axe = await new AxePuppeteer(page).analyze();
      linha.axe = axe.violations.map((v) => ({ id: v.id, impacto: v.impact, nos: v.nodes.length }));
      await flow.snapshot({ name: `${papel}/${nome}` });
      relatorio.telas.push(linha);
    }
    const lhr = (await flow.createFlowResult()).steps;
    for (const passo of lhr) {
      const [papel, tela] = passo.name.split("/");
      const linha = relatorio.telas.find((t) => t.papel === papel && t.tela === tela);
      const nota = (c) => Math.round((passo.lhr.categories[c]?.score ?? NaN) * 100);
      linha.acessibilidade = nota("accessibility");
      linha.boas_praticas = nota("best-practices");
    }
    await ctx.close();
  }
  const min = cfg.minimos || {};
  for (const t of relatorio.telas.filter((x) => !x.ausente)) {
    // Regra do dono: só acessibilidade CRÍTICA bloqueia; serious, moderate e minor viram aviso (issue esteira-aviso).
    const graves = t.axe.filter((v) => v.impacto === "critical");
    const brandas = t.axe.filter((v) => v.impacto !== "critical");
    relatorio.resumo.push(`${t.papel} / ${t.tela}: lighthouse acessibilidade ${t.acessibilidade}, boas práticas ${t.boas_praticas}; axe ${t.axe.length} violação(ões) (${graves.length} crítica(s), ${brandas.length} aviso(s)): ${t.axe.map((v) => `${v.id}[${v.impacto}]x${v.nos}`).join(", ") || "nenhuma"}`);
    for (const v of graves) relatorio.achados.push(`axe ${v.impacto}: ${t.papel} / ${t.tela}: ${v.id} em ${v.nos} nó(s)`);
    for (const v of brandas) relatorio.avisos.push(`axe ${v.impacto}: ${t.papel} / ${t.tela}: ${v.id} em ${v.nos} nó(s)`);
    if (Number.isNaN(t.acessibilidade) || Number.isNaN(t.boas_praticas)) throw new Error(`Lighthouse sem nota em ${t.papel}/${t.tela}`);
    if (min.acessibilidade && t.acessibilidade < min.acessibilidade) relatorio.achados.push(`lighthouse acessibilidade ${t.acessibilidade} < ${min.acessibilidade}: ${t.papel} / ${t.tela}`);
    if (min.boas_praticas && t.boas_praticas < min.boas_praticas) relatorio.achados.push(`lighthouse boas práticas ${t.boas_praticas} < ${min.boas_praticas}: ${t.papel} / ${t.tela}`);
  }
  if (!relatorio.telas.some((t) => !t.ausente)) throw new Error("nenhuma tela foi aberta");
  if (estrangeiras.size) relatorio.resumo.push(`pedidos a outra origem (bloqueados por DNS): ${[...estrangeiras].join(", ")}`);
  relatorio.rodou = true;
} catch (e) {
  relatorio.motivo = String(e.message || e).slice(0, 200);
  console.log("ERRO:", relatorio.motivo);
  if (paginaAtual) {
    const quadro = await paginaAtual.evaluate(() => `${location.pathname} | inputs ${document.querySelectorAll("input").length} | ${document.body.innerText.slice(0, 160).replace(/\s+/g, " ")}`).catch(() => "página indisponível");
    console.log("DIAGNÓSTICO da página:", quadro);
  }
  for (const t of trilha) console.log("DIAGNÓSTICO:", t);
} finally {
  await browser.close();
  fs.writeFileSync(outPath, JSON.stringify(relatorio));
}
