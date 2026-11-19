import { readFileSync, statSync } from "node:fs";

/**
 * F3 do CMIaM, C-2a — o pepper do verificador (doc 02 §7): 32 bytes, PRÓPRIO do produto, em ARQUIVO
 * modo 600 no servidor, nunca em banco, backup de banco ou CMIaM. Podem coexistir dois, identificados
 * por `pepper_id`: o ATUAL (grava) e o ANTERIOR (só confere o que foi gravado com ele).
 *
 *   CMIAM_CONTINGENCY_PEPPER_FILE            caminho do atual (compose: /etc/cmcrm/cmiam/contingency-pepper)
 *   CMIAM_CONTINGENCY_PEPPER_ID              id do atual (padrão `p1`)
 *   CMIAM_CONTINGENCY_PEPPER_FILE_PREVIOUS   opcional
 *   CMIAM_CONTINGENCY_PEPPER_ID_PREVIOUS     id do anterior (padrão `p0`)
 *
 * O arquivo tem 32 bytes crus (como o INSTALACAO.md manda) ou o texto hexadecimal (64) /base64 (43 ou
 * 44) desses 32 bytes. Arquivo legível por grupo ou outros (modo & 077) é RECUSADO: pepper exposto
 * vale tanto quanto pepper nenhum. Erro lança com o NOME do problema, nunca com o conteúdo.
 * Lido uma vez por processo (a rotação é por reinício).
 */
export class ContingencyPepperError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContingencyPepperError";
  }
}

export interface Pepper {
  id: string;
  bytes: Uint8Array;
}

/** Lê um segredo de 32 bytes em arquivo modo 600 (usado também pela chave do HMAC dos limites). */
export function lerArquivoDeSegredo(caminho: string, rotulo = "pepper"): Uint8Array {
  let modo: number;
  try {
    modo = statSync(caminho).mode;
  } catch {
    throw new ContingencyPepperError(`arquivo do ${rotulo} ausente ou ilegível`);
  }
  if ((modo & 0o077) !== 0)
    throw new ContingencyPepperError(`arquivo do ${rotulo} com modo aberto demais (exige 600)`);
  const cru = readFileSync(caminho);
  if (cru.byteLength === 32) return new Uint8Array(cru);
  const texto = cru.toString("utf8").trim();
  let candidato: Buffer | null = null;
  if (/^[0-9a-fA-F]{64}$/.test(texto)) candidato = Buffer.from(texto, "hex");
  else if (/^[A-Za-z0-9+/_-]{43,44}=?$/.test(texto)) {
    candidato = Buffer.from(texto.replaceAll("-", "+").replaceAll("_", "/"), "base64");
  }
  if (!candidato || candidato.byteLength !== 32) {
    throw new ContingencyPepperError(`o ${rotulo} precisa ter exatamente 32 bytes`);
  }
  return new Uint8Array(candidato);
}

export class ContingencyPeppers {
  private cache: { current: Pepper; previous: Pepper | null } | null = null;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  private carregar(): { current: Pepper; previous: Pepper | null } {
    if (this.cache) return this.cache;
    const arquivo = this.env.CMIAM_CONTINGENCY_PEPPER_FILE?.trim();
    if (!arquivo) throw new ContingencyPepperError("CMIAM_CONTINGENCY_PEPPER_FILE não definido");
    const current: Pepper = {
      id: this.env.CMIAM_CONTINGENCY_PEPPER_ID?.trim() || "p1",
      bytes: lerArquivoDeSegredo(arquivo),
    };
    const anterior = this.env.CMIAM_CONTINGENCY_PEPPER_FILE_PREVIOUS?.trim();
    const previous: Pepper | null = anterior
      ? {
          id: this.env.CMIAM_CONTINGENCY_PEPPER_ID_PREVIOUS?.trim() || "p0",
          bytes: lerArquivoDeSegredo(anterior),
        }
      : null;
    if (previous && previous.id === current.id) {
      throw new ContingencyPepperError("os dois peppers têm o mesmo id");
    }
    this.cache = { current, previous };
    return this.cache;
  }

  /** O pepper com que R17 grava. */
  current(): Pepper {
    return this.carregar().current;
  }

  /** O pepper com esse id, ou `null` se este servidor não o tem (o verificador gravado com ele não confere). */
  byId(id: string): Uint8Array | null {
    const { current, previous } = this.carregar();
    if (current.id === id) return current.bytes;
    return previous && previous.id === id ? previous.bytes : null;
  }
}
