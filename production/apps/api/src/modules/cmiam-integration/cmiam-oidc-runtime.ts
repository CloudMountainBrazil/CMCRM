import { Inject, Injectable, Logger } from "@nestjs/common";
import type { OidcClient } from "@cmiam/product-sdk";
import { CmiamOidcService } from "../cmiam-login/cmiam-oidc.service.js";

/**
 * F3 do CMIaM, M3-2 — o cliente OIDC do CMCRM como o SDK o exige. É a PORTA por onde a saída global
 * (aviso ao `end-session` e `backchannel-logout`) chega ao CMIaM: tudo o que a verificação e o
 * transporte precisam vem do `@cmiam/product-sdk` (`OidcClient`, `JwksCache`, `pinnedFetch`).
 *
 * M3-1: a montagem saiu daqui. O `CmiamOidcService` (módulo `cmiam-login`) lê a configuração do
 * ambiente (`CMIAM_*`, ver `cmiam-login.config.ts`) e monta UM `OidcClient` por processo, com o
 * `JwksCache` persistido em `iam_jwks_cache` e atualizado por R18. Login, logout e back-channel
 * compartilham esse cliente: o aviso `jwks_changed` renova o JWKS de TODOS de uma vez, em vez de
 * cada serviço ter o seu cache em memória.
 *
 * Sem configuração (ou com ela incompleta/ilegível) o resultado é `null`: "integração não
 * configurada neste processo" — o logout local segue funcionando e o aviso fica na fila; o
 * `backchannel-logout` responde 503. Nada daqui vai para log além do NOME da variável que falta.
 */
export const CMIAM_OIDC_RUNTIME = Symbol("CMIAM_OIDC_RUNTIME");

export interface CmiamOidcRuntime {
  oidc: OidcClient;
  /** `iss` esperado nos tokens do CMIaM. */
  issuer: string;
  /** `aud` esperado no token de saída (`cmcrm`). */
  product: string;
  /** A organização que a instalação liga ao CMIaM: onde `iam_ended_sid` grava. */
  boundOrganizationId: string;
}

/** O que os serviços de saída global injetam. Troca-se em teste por uma implementação com `fetch` falso. */
export interface CmiamOidcRuntimeProvider {
  get(): CmiamOidcRuntime | null;
}

@Injectable()
export class EnvCmiamOidcRuntime implements CmiamOidcRuntimeProvider {
  private readonly logger = new Logger("CmiamOidcRuntime");

  constructor(@Inject(CmiamOidcService) private readonly oidc: CmiamOidcService) {}

  get(): CmiamOidcRuntime | null {
    try {
      const cfg = this.oidc.config();
      const client = this.oidc.client();
      if (!cfg || !client) return null;
      return {
        oidc: client,
        issuer: cfg.issuer,
        product: cfg.clientId,
        boundOrganizationId: cfg.boundOrg,
      };
    } catch (err) {
      // Só a mensagem de configuração (nomes de variáveis), nunca valores nem caminhos de chave.
      this.logger.error(
        `integração CMIaM não montada: ${err instanceof Error ? err.message : "erro"}`,
      );
      return null;
    }
  }
}
