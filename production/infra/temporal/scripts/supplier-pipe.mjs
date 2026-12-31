// Transporte de UMA caixa técnica de fornecedores, chamado pelo servidor de e-mail a cada entrega,
// com a mensagem na entrada padrão. Não lê caixa nenhuma: só o que o servidor lhe entrega.
// Saída 0: o CMCRM confirmou. Saída 75 (EX_TEMPFAIL): a mensagem fica na fila e volta depois.
import { createHash, createHmac } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { simpleParser } from "mailparser";

const LIMITE = 2 * 1024 * 1024;
const env = process.env;
const exigir = (ok) => {
  if (!ok) throw new Error("verificar");
};

async function lerMensagem() {
  const partes = [];
  let tamanho = 0;
  for await (const p of process.stdin) {
    tamanho += p.length;
    exigir(tamanho <= LIMITE);
    partes.push(p);
  }
  exigir(tamanho > 0);
  return Buffer.concat(partes);
}

const sem = (t) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const NOMES = {
  cnpj: "cnpj",
  processo: "process",
  lote: "lot",
  evento: "kind",
  revisao: "revision",
  objeto: "title",
  prazo: "deadline",
  edital: "number",
  orgao: "agency",
};

/** Uma linha "Campo: valor" por item. Campo repetido torna a mensagem inteira ilegível. */
function campos(texto) {
  const lidos = {};
  for (const linha of texto.split(/\r?\n/)) {
    const i = linha.indexOf(":");
    if (i < 0 || i > 30) continue;
    const nome = NOMES[sem(linha.slice(0, i).trim())];
    if (!nome) continue;
    if (nome in lidos) return undefined;
    lidos[nome] = linha.slice(i + 1).trim();
  }
  if (lidos.cnpj) lidos.cnpj = lidos.cnpj.replace(/[./-]/g, "");
  if (lidos.kind) lidos.kind = sem(lidos.kind);
  return Object.keys(lidos).length ? lidos : undefined;
}

/** Domínio do único remetente; dois "From" ou dois endereços não identificam ninguém. */
function dominioDoRemetente(msg) {
  const enderecos = msg.from?.value ?? [];
  const linhas = msg.headerLines.filter((h) => h.key === "from").length;
  const partes = enderecos[0]?.address?.split("@") ?? [];
  return linhas === 1 && enderecos.length === 1 && partes.length === 2
    ? partes[1].toLowerCase()
    : "";
}

function destino() {
  const url = new URL(env.CMCRM_INTERNAL_API_URL);
  exigir(
    !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname))),
  );
  url.pathname = `${url.pathname.replace(/\/$/, "")}/supplier-events/inbound/${env.CMCRM_SUPPLIER_ORG}`;
  return url;
}

async function entregar() {
  const org = env.CMCRM_SUPPLIER_ORG;
  const chave = env.CMCRM_SUPPLIER_KEY;
  exigir(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(org));
  exigir(/^[a-f0-9]{64}$/.test(chave));
  const url = destino();
  const bruto = await lerMensagem();
  const msg = await simpleParser(bruto, {
    skipHtmlToText: true,
    skipTextToHtml: true,
    skipImageLinks: true,
  });
  const corpo = JSON.stringify({
    // Os dois vêm do servidor de e-mail, nunca de cabeçalho escrito pelo remetente.
    recipient: (env.CMCRM_MTA_RECIPIENT ?? "").toLowerCase(),
    domain: (env.CMCRM_MTA_DMARC_PASS_DOMAIN ?? "").toLowerCase(),
    senderDomain: dominioDoRemetente(msg),
    messageHash: createHash("sha256").update(bruto).digest("hex"),
    fields: campos(msg.text ?? ""),
    // Só a parte de texto; o HTML (e com ele as imagens externas) não sai daqui.
    body: (msg.text ?? "").slice(0, 20_000).replace(/\p{Cs}/gu, "\uFFFD"),
    attachments: msg.attachments.map((a) => a.content.toString("base64")),
  });
  const carimbo = String(Math.floor(Date.now() / 1000));
  const assinatura = createHmac("sha256", Buffer.from(chave, "hex"))
    .update(`${org}.${carimbo}.${corpo}`)
    .digest("hex");
  const r = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
    headers: {
      "content-type": "application/json",
      "x-cm-timestamp": carimbo,
      "x-cm-signature": assinatura,
    },
    body: corpo,
  });
  exigir(r.ok);
  const resposta = await r.json();
  exigir(resposta.received === true);
  if (resposta.isolated) {
    // Nada é descartado calado: sem pasta de quarentena, o original fica na fila do servidor.
    const pasta = env.CMCRM_SUPPLIER_QUARANTINE;
    exigir(pasta);
    await mkdir(pasta, { recursive: true, mode: 0o700 });
    const nome = createHash("sha256").update(bruto).digest("hex");
    await writeFile(join(pasta, `${nome}.eml`), bruto, { mode: 0o600 });
  }
}

try {
  await entregar();
} catch {
  // Sem dado da mensagem, endereço ou assinatura no log do servidor de e-mail.
  process.stderr.write("CMCRM: entrega pendente na caixa de fornecedores.\n");
  process.exitCode = 75;
}
