#!/usr/bin/env node
// Gera o manual do CMCRM (Markdown -> HTML) para dentro do web (`apps/web/public/manuais/`).
// Adaptado do gerador de manuais do CMPCP (docs/manuais/build-manual.mjs). Não é um Markdown
// completo: só o que o README.md desta pasta descreve. Sem dependências.
//
// uso: node build-manual.mjs [--fonte <pasta>] [--saida <pasta>]
// Sai com erro, sem gravar nada, se houver link quebrado, âncora repetida, mídia ausente ou
// marcação de modo malformada.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
function argumento(nome, padrao) {
  const i = process.argv.indexOf(nome);
  return i === -1 ? padrao : path.resolve(process.argv[i + 1]);
}
const FONTE = argumento("--fonte", AQUI);
const SAIDA = argumento("--saida", path.join(AQUI, "..", "apps", "web", "public", "manuais"));
const LOGO = path.join(AQUI, "..", "apps", "web", "src", "assets", "logo-lockup-dark.png");

const MANUAIS = [
  { fonte: "MANUAL_DO_USUARIO.md", base: "manual-usuario", titulo: "Manual do usuário" },
  { fonte: "MANUAL_DE_ADMINISTRACAO.md", base: "manual-administracao", titulo: "Manual de administração" },
];
const MODOS = [
  { id: "sem-cmpcp", sufixo: "", selo: "Sem integração com o CMPCP" },
  { id: "com-cmpcp", sufixo: "-com-cmpcp", selo: "Com integração com o CMPCP" },
];

const erros = [];
const midias = new Set();

function escapar(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function semMarcacao(s) {
  return s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "");
}
function slug(s) {
  return semMarcacao(s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

// Fica só o texto da edição pedida. Marcas sozinhas na linha, sem aninhar.
function filtrarPorModo(linhas, modo, nome) {
  const ficam = [];
  let aberto = null;
  linhas.forEach((linha, i) => {
    const t = linha.trim();
    const abre = t.match(/^<!--\s*modo:([\w-]+)\s*-->$/);
    if (abre) {
      if (!MODOS.some((m) => m.id === abre[1])) erros.push(`${nome}:${i + 1}: modo desconhecido "${abre[1]}"`);
      if (aberto) erros.push(`${nome}:${i + 1}: bloco de modo aninhado`);
      aberto = { modo: abre[1], linha: i + 1 };
    } else if (/^<!--\s*\/modo\s*-->$/.test(t)) {
      if (!aberto) erros.push(`${nome}:${i + 1}: fecha um modo que não foi aberto`);
      aberto = null;
    } else if (!aberto || aberto.modo === modo) {
      ficam.push(linha);
    }
  });
  if (aberto) erros.push(`${nome}:${aberto.linha}: bloco de modo nunca foi fechado`);
  return ficam;
}

// `## Título {#ancora}`; sem `{#...}` a âncora é o título sem acento.
function lerTitulo(linha) {
  const h = linha.match(/^(#{1,3})\s+(.*?)(?:\s+\{#([a-z0-9-]+)\})?\s*$/);
  return h ? { nivel: h[1].length, texto: h[2], id: h[3] ?? slug(h[2]) } : null;
}

function renderizar(linhas, { modo, nome }) {
  const html = [];
  const indice = []; // {id, titulo, nivel, texto}
  // ids da própria página: capítulo com o mesmo nome roubaria o link do índice.
  const ids = new Set(["conteudo", "busca", "resultados", "imprimir"]);
  const links = []; // {href, pagina}
  let atual = null;
  let capitulo = null;
  let paragrafo = [];

  const buscavel = (s) => {
    if (atual) atual.texto += " " + semMarcacao(s);
  };

  function linha(s) {
    return escapar(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, texto, href) => `<a href="${resolverLink(href)}">${texto}</a>`);
  }

  // Só três destinos valem: âncora da página, o outro manual (pelo nome do .md) e e-mail.
  // O manual funciona sem internet, então não há link para fora.
  function resolverLink(href) {
    if (href.startsWith("mailto:")) return href;
    if (href.startsWith("#")) {
      links.push({ pagina: null, ancora: href.slice(1) });
      return href;
    }
    const [arquivo, ancora] = href.split("#");
    const irmao = MANUAIS.find((m) => m.fonte === arquivo);
    if (!irmao) {
      erros.push(`${nome}: link quebrado "${href}"`);
      return href;
    }
    if (ancora) links.push({ pagina: irmao.fonte, ancora });
    return irmao.base + modo.sufixo + ".html" + (ancora ? "#" + ancora : "");
  }

  function midia(pasta, arquivo) {
    const rel = `${pasta}/${arquivo.trim()}`;
    if (!/^[a-z]+\/[\w.-]+$/.test(rel) || !fs.existsSync(path.join(FONTE, rel))) {
      erros.push(`${nome}: arquivo ausente "${rel}"`);
    }
    midias.add(rel);
    return rel;
  }

  // **[PRINT: arquivo.png | descrição]** *(legenda)*
  // **[VIDEO: arquivo.mp4 | descrição | capa: arquivo.png | legenda: arquivo.vtt]** *(legenda)*
  function figura(s) {
    const m = s.trim().match(/^(?:\*\*)?\[(PRINT|VIDEO):\s*([^\]]+)\](?:\*\*)?(?:\s*\*\(([^)]+)\)\*)?$/);
    if (!m) return null;
    const [arquivo, descricao = "", ...extras] = m[2].split("|").map((p) => p.trim());
    const legenda = m[3] ? `<figcaption>${linha(m[3])}</figcaption>` : "";
    if (!descricao) erros.push(`${nome}: "${arquivo}" sem descrição`);
    const ampliavel = (src, classe) =>
      `<img class="${classe}" src="${src}" alt="${escapar(descricao)}" loading="lazy" tabindex="0" ` +
      `role="button" aria-label="${escapar("Ampliar imagem: " + descricao)}">`;
    if (m[1] === "PRINT") {
      return `<figure class="imagem">${ampliavel(midia("imagens", arquivo), "ampliavel")}${legenda}</figure>`;
    }
    const campo = (chave) => extras.find((e) => e.startsWith(chave + ":"))?.slice(chave.length + 1).trim();
    const capa = campo("capa");
    const vtt = campo("legenda");
    if (!capa || !vtt) {
      erros.push(`${nome}: vídeo "${arquivo}" precisa de "capa:" e "legenda:"`);
      return "";
    }
    const capaRel = midia("imagens", capa);
    return (
      `<figure class="video"><video controls preload="none" playsinline poster="${capaRel}" aria-label="${escapar(descricao)}">` +
      `<source src="${midia("videos", arquivo)}" type="video/mp4">` +
      `<track kind="captions" src="${midia("videos", vtt)}" srclang="pt-BR" label="Português" default>` +
      `</video><img class="capa-impressa" src="${capaRel}" alt="${escapar(descricao)}">${legenda}</figure>`
    );
  }

  function fecharParagrafo() {
    if (!paragrafo.length) return;
    const t = paragrafo.join(" ");
    html.push(`<p>${linha(t)}</p>`);
    buscavel(t);
    paragrafo = [];
  }

  const ITEM = /^(-|\d+\.)\s+(.*)$/;

  // Lista "1." (passo numerado) ou "-". Sob um item: continuação recuada, um nível de subitens
  // e imagem ou vídeo recuados. A numeração continua depois de linha em branco.
  function lista(inicio) {
    const numerada = /^\d/.test(linhas[inicio]);
    const primeiro = numerada ? parseInt(linhas[inicio], 10) : 1;
    const itens = [];
    let ultimo = null;
    let j = inicio;
    for (; j < linhas.length; j++) {
      const l = linhas[j];
      if (l.trim() === "") {
        const prox = linhas.slice(j + 1).find((x) => x.trim() !== "");
        if (numerada && prox && /^(\s{2,}\S|\d+\.\s)/.test(prox)) continue;
        break;
      }
      if (!/^\s{2,}/.test(l)) {
        const m = l.match(ITEM);
        if (!m || /^\d/.test(l) !== numerada) break;
        ultimo = { texto: m[2], filhos: [], figuras: [] };
        itens.push(ultimo);
        continue;
      }
      const item = itens[itens.length - 1];
      const t = l.trim();
      const sub = t.match(ITEM);
      const fig = figura(t);
      if (fig !== null) item.figuras.push(fig);
      else if (sub) {
        ultimo = { texto: sub[2], numerado: sub[1] !== "-" };
        item.filhos.push(ultimo);
      } else ultimo.texto += " " + t;
    }
    const corpo = itens
      .map((it) => {
        buscavel([it.texto, ...it.filhos.map((f) => f.texto)].join(" "));
        const tag = it.filhos[0]?.numerado ? "ol" : "ul";
        const filhos = it.filhos.length
          ? `<${tag}>${it.filhos.map((f) => `<li>${linha(f.texto)}</li>`).join("")}</${tag}>`
          : "";
        return `<li>${linha(it.texto)}${filhos}${it.figuras.join("")}</li>`;
      })
      .join("");
    html.push(
      numerada
        ? `<ol class="passos"${primeiro !== 1 ? ` start="${primeiro}"` : ""}>${corpo}</ol>`
        : `<ul>${corpo}</ul>`,
    );
    return j;
  }

  for (let i = 0; i < linhas.length; ) {
    const l = linhas[i];
    const t = l.trim();
    const titulo = lerTitulo(l);
    const fig = figura(l);
    if (titulo) {
      fecharParagrafo();
      if (ids.has(titulo.id)) erros.push(`${nome}: âncora repetida "${titulo.id}"`);
      ids.add(titulo.id);
      html.push(`<h${titulo.nivel} id="${titulo.id}">${linha(titulo.texto)}</h${titulo.nivel}>`);
      if (titulo.nivel > 1) {
        if (!capitulo) erros.push(`${nome}: "${titulo.id}" está fora de capítulo`);
        atual = { id: titulo.id, titulo: semMarcacao(titulo.texto), nivel: titulo.nivel, capitulo, texto: "" };
        indice.push(atual);
      }
    } else if (fig !== null) {
      fecharParagrafo();
      html.push(fig);
    } else if (ITEM.test(l)) {
      fecharParagrafo();
      i = lista(i);
      continue;
    } else if (t.startsWith("|")) {
      fecharParagrafo();
      const tabela = [];
      for (; i < linhas.length && linhas[i].trim().startsWith("|"); i++) {
        tabela.push(linhas[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      }
      const [cab, , ...resto] = tabela;
      const tr = (celulas, tag) => `<tr>${celulas.map((c) => `<${tag}>${linha(c)}</${tag}>`).join("")}</tr>`;
      html.push(
        `<div class="tabela"><table><thead>${tr(cab, "th")}</thead><tbody>${resto.map((r) => tr(r, "td")).join("")}</tbody></table></div>`,
      );
      buscavel(tabela.flat().join(" "));
      continue;
    } else if (t.startsWith(">")) {
      fecharParagrafo();
      const citacao = [];
      for (; i < linhas.length && linhas[i].trim().startsWith(">"); i++) {
        citacao.push(linhas[i].trim().replace(/^>\s?/, ""));
      }
      const texto = citacao.join(" ");
      const aviso = texto.match(/^\*\*(Dica|Atenção|Limitação):\*\*\s*/);
      const tipo = { Dica: "dica", Atenção: "atencao", Limitação: "limitacao" }[aviso?.[1]];
      html.push(
        aviso
          ? `<blockquote class="aviso aviso-${tipo}"><p class="aviso-titulo">${aviso[1]}</p><p>${linha(texto.slice(aviso[0].length))}</p></blockquote>`
          : `<blockquote><p>${linha(texto)}</p></blockquote>`,
      );
      buscavel(texto);
      continue;
    } else if (t === "" || /^<!--.*-->$/.test(t)) {
      fecharParagrafo();
      capitulo = t.match(/^<!--\s*capitulo:\s*(.+?)\s*-->$/)?.[1] ?? capitulo;
    } else {
      paragrafo.push(t);
    }
    i++;
  }
  fecharParagrafo();
  return { html: html.join("\n"), indice, ids, links };
}

// No índice vai só a ação ("Trocar minha senha"); o título da seção continua inteiro.
function acao(titulo) {
  const curto = titulo.replace(/^Como faço (para )?/, "").replace(/\?$/, "");
  return curto.charAt(0).toUpperCase() + curto.slice(1);
}

// Um grupo por capítulo, um aberto por vez (`name` igual fecha os outros).
function indicePorCapitulo(indice) {
  const capitulos = new Map();
  for (const s of indice) {
    if (s.titulo.startsWith("Referência: ")) continue;
    if (!capitulos.has(s.capitulo)) capitulos.set(s.capitulo, []);
    capitulos.get(s.capitulo).push(s);
  }
  return [...capitulos]
    .map(([nome, secoes], i) => {
      const links = secoes
        .map((s) => `<a href="#${s.id}" class="nivel-${s.nivel}">${escapar(acao(s.titulo))}</a>`)
        .join("\n");
      return `<details class="capitulo" name="capitulo"${i === 0 ? " open" : ""}><summary>${escapar(nome)}</summary>\n${links}\n</details>`;
    })
    .join("\n");
}

function pagina({ manual, modo, doc }) {
  const nav = indicePorCapitulo(doc.indice);
  const outro =
    manual === MANUAIS[1]
      ? `<a class="outro-manual" href="${MANUAIS[0].base}${modo.sufixo}.html">${MANUAIS[0].titulo}</a>`
      : "";
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${manual.titulo} — CMCRM</title>
<link rel="icon" type="image/png" href="/favicon.png">
<link rel="stylesheet" href="manual.css">
<script src="tema.js"></script>
<script src="${manual.base}${modo.sufixo}.busca.js" defer></script>
<script src="manual.js" defer></script>
</head>
<body>
<a class="pular" href="#conteudo">Pular para o conteúdo</a>
<header class="topo">
  <div class="topo-dentro">
    <a class="marca" href="#conteudo"><img src="logo.png" alt="CMCRM"></a>
    <span class="selo">${modo.selo}</span>
    <div class="busca">
      <input id="busca" type="search" placeholder="Pesquisar no manual" aria-label="Pesquisar no manual" autocomplete="off">
      <div id="resultados" hidden></div>
    </div>
    ${outro}
    <button type="button" id="imprimir">Imprimir</button>
  </div>
</header>
<div class="corpo">
  <details class="indice" open>
    <summary>Índice</summary>
    <nav aria-label="Índice">
${nav}
    </nav>
  </details>
  <main id="conteudo">
${doc.html}
  </main>
</div>
</body>
</html>
`;
}

const arquivos = new Map();
for (const modo of MODOS) {
  const docs = MANUAIS.map((manual) => {
    const linhas = fs.readFileSync(path.join(FONTE, manual.fonte), "utf8").split(/\r?\n/);
    const nome = `${manual.fonte} (${modo.id})`;
    return { manual, nome, doc: renderizar(filtrarPorModo(linhas, modo.id, manual.fonte), { modo, nome }) };
  });
  for (const { manual, nome, doc } of docs) {
    for (const { pagina: alvo, ancora } of doc.links) {
      const destino = alvo ? docs.find((d) => d.manual.fonte === alvo).doc : doc;
      if (!destino.ids.has(ancora)) erros.push(`${nome}: âncora inexistente "${alvo ?? ""}#${ancora}"`);
    }
    const busca = doc.indice.map((s) => ({ id: s.id, titulo: s.titulo, texto: s.texto.replace(/\s+/g, " ").trim() }));
    arquivos.set(`${manual.base}${modo.sufixo}.html`, pagina({ manual, modo, doc }));
    arquivos.set(`${manual.base}${modo.sufixo}.busca.js`, `window.MANUAL_BUSCA=${JSON.stringify(busca)};\n`);
  }
}

if (erros.length) {
  console.error(`manual: ${erros.length} erro(s), nada foi gravado`);
  for (const e of new Set(erros)) console.error("  " + e);
  process.exit(1);
}

fs.rmSync(SAIDA, { recursive: true, force: true });
fs.mkdirSync(SAIDA, { recursive: true });
for (const [nome, conteudo] of arquivos) fs.writeFileSync(path.join(SAIDA, nome), conteudo);
for (const nome of ["manual.css", "manual.js", "tema.js"]) fs.copyFileSync(path.join(AQUI, nome), path.join(SAIDA, nome));
fs.copyFileSync(LOGO, path.join(SAIDA, "logo.png"));
for (const rel of midias) {
  fs.mkdirSync(path.dirname(path.join(SAIDA, rel)), { recursive: true });
  fs.copyFileSync(path.join(FONTE, rel), path.join(SAIDA, rel));
}
console.log(`manual: ${arquivos.size / 2} páginas geradas em ${SAIDA}`);
