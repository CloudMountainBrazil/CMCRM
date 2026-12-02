// Exceções registradas ao bloqueio da esteira (decisão do dono, 29/11/2026; EXC1, 02/12/2026).
// Fonte única: .esteira/excecoes.json no repositório. Uma entrada por exceção:
//   id, ferramenta (string ou lista: trivy, npm-audit, semgrep, zap...), identificador (CVE/GHSA/regra,
//   string ou lista), alvo (pacote@versão ou caminho), motivo, evidencia (texto curto e link),
//   aprovado_por ("agent-master"), data (AAAA-MM-DD), validade (AAAA-MM-DD, obrigatória, máx. 30 dias).
// Exceção vencida, sem validade ou inválida NÃO cobre nada: o achado volta a bloquear.
// Sem .trivyignore solto e sem nosemgrep: o registro é este arquivo.
//
// Uso na linha de comando (gate do trivy):  node esteira_excecoes.mjs trivy <trivy.json> [--so-com-correcao]
//   --so-com-correcao (trivy image): bloqueia só CRITICAL/HIGH com correção; sem correção = tabela de aviso.
// Uso como módulo (gate do npm-audit): import { carregar, procurar, ... }
import { readFileSync, existsSync, appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const ARQUIVO = ".esteira/excecoes.json";
const OBRIGATORIOS = ["id", "ferramenta", "identificador", "alvo", "motivo", "evidencia", "aprovado_por", "data", "validade"];
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DIAS = 30;

const lista = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => String(x).trim()).filter(Boolean);
const dia = (s) => (DATA_RE.test(s) ? Date.parse(`${s}T00:00:00Z`) : NaN);
export const hoje = () => new Date().toISOString().slice(0, 10);

// Lê e classifica. JSON ilegível = erro fatal (fail closed); arquivo ausente = nenhuma exceção.
export function carregar(arquivo = ARQUIVO, hojeStr = hoje()) {
  const out = { validas: [], vencidas: [], invalidas: [] };
  if (!existsSync(arquivo)) return out;
  let doc;
  try { doc = JSON.parse(readFileSync(arquivo, "utf8")); } catch (e) { throw new Error(`${arquivo} ilegível: ${e.message}`); }
  const itens = Array.isArray(doc) ? doc : doc && Array.isArray(doc.excecoes) ? doc.excecoes : null;
  if (!itens) throw new Error(`${arquivo}: esperado {"excecoes":[...]}`);
  const ids = new Set();
  for (const [i, e] of itens.entries()) {
    const id = e && e.id ? String(e.id) : `#${i + 1}`;
    const faltam = OBRIGATORIOS.filter((c) => e == null || e[c] == null || (Array.isArray(e[c]) ? e[c].length === 0 : String(e[c]).trim() === ""));
    const erro = (m) => out.invalidas.push({ id, erro: m });
    if (faltam.length) { erro(`campo(s) ausente(s): ${faltam.join(", ")}${faltam.includes("validade") ? " (validade é obrigatória)" : ""}`); continue; }
    if (ids.has(id)) { erro("id duplicado"); continue; }
    ids.add(id);
    if (e.aprovado_por !== "agent-master") { erro(`aprovado_por deve ser "agent-master"`); continue; }
    const d = dia(e.data), v = dia(e.validade);
    if (Number.isNaN(d) || Number.isNaN(v)) { erro("data/validade fora do formato AAAA-MM-DD"); continue; }
    if (v < d) { erro("validade anterior à data"); continue; }
    if ((v - d) / 86400000 > MAX_DIAS) { erro(`validade excede ${MAX_DIAS} dias da data`); continue; }
    const norm = { id, ferramentas: lista(e.ferramenta).map((x) => x.toLowerCase()), identificadores: lista(e.identificador).map((x) => x.toUpperCase()), alvos: lista(e.alvo), validade: e.validade, data: e.data, motivo: String(e.motivo), evidencia: String(e.evidencia) };
    (e.validade < hojeStr ? out.vencidas : out.validas).push(norm);
  }
  return out;
}

const casaAlvo = (ex, pacotes, caminhos) => ex.alvos.some((a) => pacotes.includes(a) || caminhos.includes(a));

// achado: { ferramenta, ids:[...], pacotes:["nome@versao"], caminhos:[...] }
// devolve { estado: "valida"|"vencida"|null, ex }
export function procurar(exc, achado) {
  const ids = achado.ids.map((x) => String(x).toUpperCase());
  const casa = (ex) => ex.ferramentas.includes(achado.ferramenta) && ex.identificadores.some((x) => ids.includes(x)) && casaAlvo(ex, achado.pacotes || [], achado.caminhos || []);
  const v = exc.validas.find(casa);
  if (v) return { estado: "valida", ex: v };
  const x = exc.vencidas.find(casa);
  return x ? { estado: "vencida", ex: x } : { estado: null };
}

export const linhaExcecao = (ex) => `EXCEÇÃO ${ex.id} até ${ex.validade}`;
export const linhaVencida = (ex) => `exceção vencida ${ex.id} (validade ${ex.validade}) — o achado volta a bloquear`;

export function avisos(exc) {
  const l = [];
  for (const x of exc.vencidas) l.push(`exceção vencida ${x.id} (validade ${x.validade}): não cobre mais nada`);
  for (const x of exc.invalidas) l.push(`exceção inválida ${x.id}: ${x.erro} — não cobre nada`);
  return l;
}

export function resumo(linhas) {
  const f = process.env.FORGEJO_STEP_SUMMARY || process.env.GITHUB_STEP_SUMMARY;
  if (f && linhas.length) { try { appendFileSync(f, linhas.map((x) => `- ${x}`).join("\n") + "\n"); } catch { /* resumo é cortesia; o log já tem a linha */ } }
}

// soComCorrecao (imagem, TIM1): bloqueia só CRITICAL/HIGH COM versão corrigida; os sem correção saem numa
// tabela de AVISO (log e resumo do job), com a contagem. Nada é suprimido da listagem. Sem a opção
// (trivy fs) o gate segue bloqueando todo CRITICAL/HIGH, como antes.
function gateTrivy(arquivoJson, soComCorrecao = false) {
  const exc = carregar();
  const j = JSON.parse(readFileSync(arquivoJson, "utf8"));
  const bloqueios = [], cobertos = [], vencidos = [], avisos_sc = [];
  for (const r of j.Results || []) {
    for (const v of r.Vulnerabilities || []) {
      if (!["CRITICAL", "HIGH"].includes(v.Severity)) continue;
      if (soComCorrecao && !v.FixedVersion) { avisos_sc.push({ sev: v.Severity, id: v.VulnerabilityID, pkg: `${v.PkgName}@${v.InstalledVersion}`, status: v.Status || "-", alvo: r.Target }); continue; }
      const ids = [v.VulnerabilityID, ...(v.VendorIDs || [])].filter(Boolean);
      const a = procurar(exc, { ferramenta: "trivy", ids, pacotes: [`${v.PkgName}@${v.InstalledVersion}`], caminhos: [r.Target, v.PkgPath].filter(Boolean) });
      const base = `[${v.Severity}] ${v.VulnerabilityID} ${v.PkgName}@${v.InstalledVersion} correção: ${v.FixedVersion || "sem correção"} (${r.Target})`;
      if (a.estado === "valida") cobertos.push(`${linhaExcecao(a.ex)} — ${base}`);
      else { if (a.estado === "vencida") vencidos.push(linhaVencida(a.ex)); bloqueios.push(base); }
    }
  }
  const linhas = [...avisos(exc), ...cobertos, ...vencidos];
  linhas.forEach((l) => console.log(l));
  resumo(linhas.map((l) => `trivy-fs: ${l}`));
  if (soComCorrecao) {
    const tab = [`AVISO — ${avisos_sc.length} achado(s) CRITICAL/HIGH SEM correção publicada (não bloqueiam; a regra bloqueia só o que tem correção)`,
      "| severidade | CVE | pacote | status | alvo |", "|---|---|---|---|---|",
      ...avisos_sc.map((a) => `| ${a.sev} | ${a.id} | ${a.pkg} | ${a.status} | ${a.alvo} |`)];
    tab.forEach((l) => console.log(l));
    const f = process.env.FORGEJO_STEP_SUMMARY || process.env.GITHUB_STEP_SUMMARY;
    if (f) { try { appendFileSync(f, tab.join("\n") + "\n"); } catch { /* o log já tem a tabela */ } }
  }
  if (bloqueios.length) { bloqueios.forEach((b) => console.log("BLOQUEIO " + b)); console.log(`Gate reprovado: ${bloqueios.length} achado(s) CRITICAL/HIGH${soComCorrecao ? " com correção publicada" : ""} sem exceção válida.`); process.exit(1); }
  console.log(`Gate aprovado: ${cobertos.length} achado(s) coberto(s) por exceção válida, nenhum bloqueio${soComCorrecao ? `; ${avisos_sc.length} sem correção só em aviso` : ""}.`);
}

// Gate do semgrep (SEM3, 02/12/2026): lê o JSON do relatório; imprime regra e arquivo:linha, NUNCA o trecho de código.
// Erro de execução do semgrep, JSON ilegível ou achado sem exceção válida = job vermelho.
function gateSemgrep(arquivoJson) {
  const exc = carregar();
  const j = JSON.parse(readFileSync(arquivoJson, "utf8"));
  const erros = (j.errors || []).filter((e) => e.level === "error");
  const bloqueios = [], cobertos = [], vencidos = [];
  for (const r of j.results || []) {
    const linha = (r.start || {}).line;
    const base = `${r.check_id}  ${r.path}:${linha}`;
    const a = procurar(exc, { ferramenta: "semgrep", ids: [r.check_id], pacotes: [], caminhos: [r.path, `${r.path}:${linha}`] });
    if (a.estado === "valida") cobertos.push(`${linhaExcecao(a.ex)} — ${base}`);
    else { if (a.estado === "vencida") vencidos.push(linhaVencida(a.ex)); bloqueios.push(base); }
  }
  const linhas = [...avisos(exc), ...cobertos, ...vencidos];
  linhas.forEach((l) => console.log(l));
  resumo(linhas.map((l) => `semgrep: ${l}`));
  if (erros.length) { console.log(`semgrep reportou ${erros.length} erro(s) de execucao`); process.exit(1); }
  if (bloqueios.length) { bloqueios.forEach((b) => console.log("BLOQUEIO " + b)); console.log(`${bloqueios.length} achado(s) de semgrep sem exceção válida — gate reprovado`); process.exit(1); }
  console.log(`semgrep: ${cobertos.length} achado(s) coberto(s) por exceção válida, nenhum bloqueio.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  try {
    if (process.argv[2] === "trivy" && process.argv[3]) gateTrivy(process.argv[3], process.argv.includes("--so-com-correcao"));
    else if (process.argv[2] === "semgrep" && process.argv[3]) gateSemgrep(process.argv[3]);
    else { console.error("uso: esteira_excecoes.mjs trivy <trivy.json> [--so-com-correcao] | semgrep <.semgrep.json>"); process.exit(2); }
  } catch (e) { console.error(`FAIL CLOSED (exceções): ${e.message}`); process.exit(1); }
}
