// Apoio das capturas dos processos: login por pessoa do caso, marcação do ponto e foto.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(AQUI, "../../e2e/package.json"))("@playwright/test");
export const BASE = `http://localhost:${process.env.PORTA ?? 4391}`;
const SAIDA = path.join(AQUI, "..", "imagens");

export async function abrirNavegador() {
  return chromium.launch({ args: ["--lang=pt-BR"], env: { ...process.env, LANG: "pt_BR.UTF-8", LANGUAGE: "pt_BR" } });
}

export async function entrar(navegador, quem) {
  const [email, , senha] = fs
    .readFileSync(process.env.SENHAS, "utf8")
    .split("\n")
    .find((l) => l.startsWith(`${quem}@`))
    .split("\t");
  const contexto = await navegador.newContext({
    viewport: { width: 1366, height: 860 },
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    colorScheme: "light",
  });
  const p = await contexto.newPage();
  p.setDefaultTimeout(15000);
  await p.goto(BASE + "/login");
  await p.locator("#login-email").fill(email);
  await p.locator("#login-senha").fill(senha);
  await p.locator("#login-senha").press("Enter");
  await p.waitForURL(/\/app/, { timeout: 45000 }).catch(async (e) => { console.log("URL", p.url(), (await p.locator("body").innerText()).slice(0, 500)); throw e; });
  await p.waitForTimeout(2000);
  return p;
}

export async function ir(p, rota) {
  await p.goto(BASE + rota);
  await p.waitForLoadState("load");
  await p.waitForTimeout(2500);
}

/** Contorna cada ponto em vermelho, numera quando há mais de um, fotografa a tela e limpa. */
export async function foto(p, nome, ...pontos) {
  await p.waitForTimeout(600);
  const caixas = [];
  for (const alvo of pontos) {
    await alvo.scrollIntoViewIfNeeded();
    const caixa = await alvo.boundingBox();
    if (!caixa) throw new Error(`${nome}: ponto sem caixa`);
    caixas.push(caixa);
  }
  await p.evaluate((lista) => {
    lista.forEach((c, i) => {
      const moldura = document.createElement("div");
      moldura.className = "marca-manual";
      moldura.style.cssText = `position:fixed;z-index:2147483647;pointer-events:none;border:3px solid #d61f1f;border-radius:8px;left:${c.x - 5}px;top:${c.y - 5}px;width:${c.width + 10}px;height:${c.height + 10}px`;
      if (lista.length > 1) {
        const n = document.createElement("span");
        n.textContent = String(i + 1);
        n.style.cssText = "position:absolute;left:-14px;top:-14px;width:24px;height:24px;border-radius:12px;background:#d61f1f;color:#fff;font:bold 14px/24px sans-serif;text-align:center";
        moldura.appendChild(n);
      }
      // dentro do diálogo aberto, senão a moldura fica atrás da camada dele
      (document.querySelector("dialog[open]") ?? document.body).appendChild(moldura);
    });
  }, caixas);
  await p.screenshot({ path: path.join(SAIDA, `${nome}.png`), animations: "disabled" });
  await p.evaluate(() => document.querySelectorAll(".marca-manual").forEach((e) => e.remove()));
  console.log("foto", nome);
}
