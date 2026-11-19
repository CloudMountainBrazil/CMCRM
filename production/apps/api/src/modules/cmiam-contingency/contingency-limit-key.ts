import { createHmac } from "node:crypto";
import { ContingencyPepperError, lerArquivoDeSegredo } from "./contingency-peppers.js";

/**
 * F3 do CMIaM — a chave do HMAC dos contadores de limite (doc 02 §6): o e-mail e o IP nunca entram
 * no banco, só o HMAC deles. Chave PRÓPRIA, em ARQUIVO modo 600 (`CMIAM_CONTINGENCY_LIMIT_KEY_FILE`,
 * 32 bytes crus ou hex/base64 deles): não é o `AUTH_JWT_SECRET` (um vazamento de contador não pode
 * ajudar a forjar sessão, nem o contrário) e nunca é vazia. Sem o arquivo, ou com ele aberto demais,
 * falha FECHADA: no boot, quando a instalação está ligada ao CMIaM (`CMIAM_BOUND_ORG`), e em todo uso
 * depois disso. Lido uma vez por processo (a rotação é por reinício; os contadores da janela zeram).
 */
export class ContingencyLimitKey {
  private chave: Uint8Array | null = null;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  /** Lê e valida o arquivo; lança `ContingencyPepperError` com o NOME do problema, nunca com o conteúdo. */
  carregar(): Uint8Array {
    if (this.chave) return this.chave;
    const arquivo = this.env.CMIAM_CONTINGENCY_LIMIT_KEY_FILE?.trim();
    if (!arquivo) {
      throw new ContingencyPepperError("CMIAM_CONTINGENCY_LIMIT_KEY_FILE não definido");
    }
    this.chave = lerArquivoDeSegredo(arquivo, "segredo do limite");
    return this.chave;
  }

  /** Boot: falha cedo quando a instalação está ligada ao CMIaM. Fora disso a chave só é lida se usada. */
  validarNoBoot(): void {
    if (this.env.CMIAM_BOUND_ORG?.trim()) this.carregar();
  }

  /** HMAC-SHA256 em hexadecimal, com separação de domínio. */
  hmac(dominio: string, ...partes: string[]): string {
    return createHmac("sha256", this.carregar())
      .update(`cmiam-contingency-${dominio}-v2|${partes.join("\u0000")}`)
      .digest("hex");
  }
}
