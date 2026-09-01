import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback) as (
  senha: string,
  sal: string,
  tamanho: number,
) => Promise<Buffer>;

/**
 * F4 do doc 17 (01/09/2026) — SÓ scrypt, e a mesma forma dos outros dois produtos.
 *
 * `scrypt$<sal hex>$<derivada hex>`. É o formato de `server/utils/security.ts` no PreSales e no
 * CMSaaS, caractere por caractere, e não por elegância: os três produtos vão ser operados pelas
 * mesmas pessoas, e um hash que se lê igual nos três é um hash que se reconhece num dump sem
 * precisar descobrir de qual sistema veio.
 *
 * **O ramo SHA-256 sem salt não existe aqui e nunca vai existir.** Nos outros dois ele era herança
 * de contas antigas e foi removido na F1/F2. Este produto nasce sem nenhum hash: aceitar um
 * formato quebrável seria abrir uma porta que não serve a ninguém. Hash em formato desconhecido
 * recebe `false` — a mesma resposta de uma senha errada.
 *
 * **Assíncrono, ao contrário do PreSales.** Lá `scryptSync` bloqueia o event loop por ~100ms a
 * cada verificação; aqui a API é um servidor Nest/Fastify que atende o resto do produto no mesmo
 * processo, e um login trava tudo por 100ms. `scrypt` assíncrono roda no threadpool do libuv. A
 * semântica é idêntica; o custo é o mesmo; só não é pago pelo event loop.
 */
const ALGORITMO = "scrypt";
const TAMANHO_DA_DERIVADA = 64;
const TAMANHO_DO_SAL = 16;

/**
 * O alvo descartável, de um hash que ninguém consegue produzir, usado quando NÃO HÁ hash para
 * comparar — e-mail que não existe, conta sem credencial local, valor gravado em formato
 * desconhecido.
 *
 * Existe por causa do relógio, não do resultado. Sem ele, "não há hash" responde em ~0ms e "senha
 * errada" responde em ~100ms (o custo do scrypt), e essa diferença é medível pela rede: transforma
 * o login num verificador de quais e-mails existem e de quais contas ainda não têm senha. Com ele,
 * os três caminhos pagam o MESMO scrypt e devolvem a MESMA recusa.
 *
 * Mora aqui, e não em quem chama, para que nenhum call site futuro possa esquecer de pagar o
 * custo — `comparePasswords` passou a ser total: nunca lança, e nunca retorna cedo.
 */
const SAL_FALSO = "0".repeat(TAMANHO_DO_SAL * 2);
const DERIVADA_FALSA = "0".repeat(TAMANHO_DA_DERIVADA * 2);

export async function hashPassword(senha: string): Promise<string> {
  const sal = randomBytes(TAMANHO_DO_SAL).toString("hex");
  const derivada = (await scrypt(senha, sal, TAMANHO_DA_DERIVADA)).toString("hex");
  return `${ALGORITMO}$${sal}$${derivada}`;
}

/**
 * Comparação em tempo constante sobre os BYTES, não sobre a string hex: `===` em JavaScript sai
 * no primeiro caractere diferente, e a diferença de tempo entre "errou no primeiro" e "errou no
 * último" é medível pela rede.
 *
 * ## Total de propósito (F6, defeito medido em 01/09/2026)
 *
 * `senhaInformada` é `unknown`, e não `string`, porque em runtime ela pode não ser uma: um corpo
 * de requisição sem o campo (ou com o nome errado) chegava aqui como `undefined` e fazia o
 * `scrypt` do Node lançar `ERR_INVALID_ARG_TYPE` — que virava **500** enquanto a mesma tentativa
 * com e-mail existente virava 401. A diferença de status ENUMERA usuários, que é exatamente o que
 * o resto deste arquivo existe para impedir. O tipo declarado não protege ninguém quando o corpo
 * vem de fora; a checagem em runtime protege.
 *
 * `hashed` nulo/vazio/em formato desconhecido (conta sem credencial local) devolve `false` — o
 * mesmo "não" que uma senha errada recebe —, mas só DEPOIS de pagar o mesmo scrypt, contra o alvo
 * falso. Retornar cedo consertaria o status e manteria o relógio contando quais contas não têm
 * senha.
 */
export async function comparePasswords(
  senhaInformada: unknown,
  hashed: string | null | undefined,
): Promise<boolean> {
  const senha = typeof senhaInformada === "string" ? senhaInformada : "";
  const alvo = partesDoHash(hashed);
  const sal = alvo?.sal ?? SAL_FALSO;
  const guardada = alvo?.guardada ?? DERIVADA_FALSA;

  const derivada = (await scrypt(senha, sal, TAMANHO_DA_DERIVADA)).toString("hex");
  const bate = comparacaoSegura(derivada, guardada);

  // `alvo === null` é a recusa por não haver hash. O `&&` vem depois da comparação, e não antes,
  // porque o objetivo é o custo, não o desvio.
  return alvo !== null && bate;
}

/** `null` quando o valor guardado não é um hash desta casa — inclusive nulo, vazio ou truncado. */
function partesDoHash(hashed: string | null | undefined): { sal: string; guardada: string } | null {
  if (typeof hashed !== "string" || !hashed.startsWith(`${ALGORITMO}$`)) return null;
  const partes = hashed.split("$");
  if (partes.length !== 3) return null;
  const sal = partes[1];
  const guardada = partes[2];
  if (!sal || !guardada) return null;
  return { sal, guardada };
}

function comparacaoSegura(esquerdaHex: string, direitaHex: string): boolean {
  try {
    const esquerda = Buffer.from(esquerdaHex, "hex");
    const direita = Buffer.from(direitaHex, "hex");
    if (esquerda.length !== direita.length) return false;
    return timingSafeEqual(esquerda, direita);
  } catch {
    return false;
  }
}
