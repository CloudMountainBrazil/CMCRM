/* global __ENV, open */
// k6 da homologação: VUs baixos, só leitura (GET), login por papel no setup. Roda via homolog-k6.yml.
// Env: CONFIG (caminho do homolog.json), METAS (caminho do k6-metas.json, pode não existir),
// SAIDA (relatório para esteira_homolog.py), ZAP_BASE_URL (único alvo) e as credenciais dos papéis.
// Linha de base: sem metas no arquivo, o run só MEDE (p95 por endpoint) e propõe meta = base + 20%.
import http from "k6/http";
import { check, sleep, fail } from "k6";
import { Counter } from "k6/metrics";

const todo = JSON.parse(open(__ENV.CONFIG));
const cfg = todo.k6;
let metas = {};
try { metas = JSON.parse(open(__ENV.METAS)); } catch { metas = {}; }
let BASE = __ENV.ZAP_BASE_URL;
while (BASE.endsWith("/")) BASE = BASE.slice(0, -1);
const nomes = cfg.endpoints.map((e) => e.nome);
const LOGIN = Object.assign({ caminho: "/api/auth/login", campo_usuario: "email", campo_senha: "password", campo_token: "token" }, todo.login || {});

// Falhas (status fora de 2xx/3xx) contadas por rota e código HTTP; 0 = sem resposta (rede/timeout).
const falhasHttp = new Counter("falhas_http");
// Páginas internas = resposta 2xx, com o token, em rota que sem sessão não responderia.
const internas = new Counter("paginas_internas");
const PUBLICAS = ["/health", "/ready"];
const NAO_COBERTA = "entrada pelo CMIaM não coberta (login por senha local, organização sem CMIaM)";
const CODIGOS = [0];
for (let c = 400; c < 600; c++) CODIGOS.push(c);

// Um thresholds sempre-verdadeiro por endpoint força o k6 a calcular o submétrico no resumo.
const thresholds = { http_req_failed: ["rate<=1"] };
for (const n of nomes) {
  thresholds[`http_req_duration{endpoint:${n}}`] = ["p(95)>=0"];
  thresholds[`http_req_failed{endpoint:${n}}`] = ["rate>=0"];
  thresholds[`paginas_internas{endpoint:${n}}`] = ["count>=0"];
  for (const c of CODIGOS) thresholds[`falhas_http{endpoint:${n},codigo:${c}}`] = ["count>=0"];
}

export const options = {
  scenarios: { leitura: { executor: "constant-vus", vus: cfg.vus, duration: cfg.duracao } },
  thresholds,
  summaryTrendStats: ["avg", "p(95)", "max"],
};

export function setup() {
  console.log(NAO_COBERTA); // sai no log mesmo se o login falhar
  const tokens = {};
  for (const [papel, p] of Object.entries(todo.papeis)) {
    const corpo = {};
    corpo[LOGIN.campo_usuario] = __ENV[p.user_env];
    corpo[LOGIN.campo_senha] = __ENV[p.pass_env];
    const r = http.post(`${BASE}${LOGIN.caminho}`, JSON.stringify(corpo),
      { headers: { "Content-Type": "application/json" }, tags: { endpoint: "login" } });
    if (r.status !== 200) fail(`login do papel ${papel} falhou (HTTP ${r.status})`);
    tokens[papel] = r.json(LOGIN.campo_token);
  }
  return tokens;
}

export default function (tokens) {
  for (const e of cfg.endpoints) {
    const r = http.get(BASE + e.path, { headers: { Authorization: `Bearer ${tokens[e.papel]}` }, tags: { endpoint: e.nome } });
    if (r.status < 200 || r.status >= 400) falhasHttp.add(1, { endpoint: e.nome, codigo: String(r.status) });
    if (r.status >= 200 && r.status < 300 && !PUBLICAS.includes(e.path)) internas.add(1, { endpoint: e.nome });
    check(r, { [`${e.nome} 2xx`]: (x) => x.status >= 200 && x.status < 300 });
  }
  sleep(cfg.pausa_s);
}

export function handleSummary(data) {
  const rel = { check: "homolog-k6", rodou: false, achados: [], resumo: [] };
  const total = data.metrics.http_reqs ? data.metrics.http_reqs.values.count : 0;
  const falhas = data.metrics.http_req_failed ? data.metrics.http_req_failed.values.rate : NaN;
  const p95 = {};
  for (const n of nomes) {
    const m = data.metrics[`http_req_duration{endpoint:${n}}`];
    if (m && m.values["p(95)"] !== undefined) p95[n] = Math.round(m.values["p(95)"]);
  }
  if (total > 0 && Object.keys(p95).length === nomes.length) rel.rodou = true;
  else rel.motivo = `k6 sem medição completa (${Object.keys(p95).length}/${nomes.length} endpoints, ${total} requisições)`;
  rel.resumo.push(NAO_COBERTA);
  const porPapel = {};
  for (const e of cfg.endpoints) {
    if (PUBLICAS.includes(e.path)) continue;
    const visitada = data.metrics[`paginas_internas{endpoint:${e.nome}}`]?.values.count > 0;
    porPapel[e.papel] = (porPapel[e.papel] || 0) + (visitada ? 1 : 0);
  }
  const linhaInternas = "páginas internas visitadas depois do login: " +
    Object.keys(todo.papeis).map((p) => `${p}=${porPapel[p] || 0}`).join(", ");
  rel.resumo.push(linhaInternas);
  console.log(linhaInternas);
  if (Object.keys(todo.papeis).some((p) => !porPapel[p])) {
    rel.rodou = false;
    rel.motivo = linhaInternas;
  }
  rel.resumo.push(`VUs ${cfg.vus}, duração ${cfg.duracao}, ${total} requisições, taxa de falha ${(falhas * 100).toFixed(2)}%`);
  rel.resumo.push("p95 (ms): " + nomes.map((n) => `${n}=${p95[n]}`).join(", "));
  const porCodigo = [];
  for (const n of nomes) {
    for (const c of CODIGOS) {
      const qtd = data.metrics[`falhas_http{endpoint:${n},codigo:${c}}`]?.values.count;
      if (qtd) porCodigo.push(`${n} HTTP ${c}=${qtd}`);
    }
  }
  const linhaFalhas = "falhas por rota e código HTTP: " + (porCodigo.join(", ") || "nenhuma");
  rel.resumo.push(linhaFalhas);
  console.log(linhaFalhas); // sai no log mesmo se a medição ficar incompleta
  const pm = metas.p95_ms || null;
  if (!pm) {
    const meta = {};
    for (const n of nomes) meta[n] = Math.ceil(p95[n] * 1.2);
    rel.resumo.push("LINHA DE BASE medida (sem metas no arquivo). Meta proposta (base + 20%), para gravar em .esteira/k6-metas.json: " +
      JSON.stringify({ p95_ms: meta, erro_max: 0.01 }));
    if (falhas > 0.01) rel.achados.push(`k6: taxa de falha ${(falhas * 100).toFixed(2)}% > 1% (endpoint com status fora de 2xx/3xx; confira os caminhos em homolog.json)`);
  } else {
    const emax = metas.erro_max ?? 0.01;
    rel.resumo.push(`metas carregadas de .esteira/k6-metas.json: p95_ms ${JSON.stringify(pm)}, erro_max ${emax}`);
    for (const n of nomes) {
      const mf = data.metrics[`http_req_failed{endpoint:${n}}`];
      const ef = mf && mf.values.rate !== undefined ? mf.values.rate : NaN;
      const ok = pm[n] !== undefined && p95[n] <= pm[n] && ef <= emax;
      rel.resumo.push(`${n}: p95 ${p95[n]} ms x meta ${pm[n] === undefined ? "ausente" : pm[n] + " ms"}; erro ${(ef * 100).toFixed(2)}% x erro_max ${(emax * 100).toFixed(2)}% -> ${ok ? "OK" : "ESTOUROU"}`);
    }
    for (const n of nomes) {
      if (pm[n] === undefined) rel.achados.push(`k6: endpoint ${n} sem meta em k6-metas.json`);
      else if (p95[n] > pm[n]) rel.achados.push(`k6: p95 de ${n} = ${p95[n]} ms > meta ${pm[n]} ms`);
    }
    if (falhas > (metas.erro_max ?? 0.01)) rel.achados.push(`k6: taxa de falha ${(falhas * 100).toFixed(2)}% > ${(metas.erro_max ?? 0.01) * 100}%`);
  }
  return { [__ENV.SAIDA]: JSON.stringify(rel) };
}
