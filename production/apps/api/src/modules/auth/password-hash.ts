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
 * `hashed` nulo/vazio (conta sem credencial local) devolve `false` sem lançar — é o mesmo "não"
 * que uma senha errada recebe, de propósito: um 500 aqui contaria a um estranho quais e-mails
 * ainda não têm senha.
 */
export async function comparePasswords(
  senhaInformada: string,
  hashed: string | null | undefined,
): Promise<boolean> {
  if (!hashed) return false;
  if (!hashed.startsWith(`${ALGORITMO}$`)) return false;

  const partes = hashed.split("$");
  if (partes.length !== 3) return false;
  const sal = partes[1];
  const guardada = partes[2];
  if (!sal || !guardada) return false;

  const derivada = (await scrypt(senhaInformada, sal, TAMANHO_DA_DERIVADA)).toString("hex");
  return comparacaoSegura(derivada, guardada);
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
