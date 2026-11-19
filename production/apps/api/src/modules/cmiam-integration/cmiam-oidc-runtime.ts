import { readFileSync } from "node:fs";
import { Injectable, Logger } from "@nestjs/common";
import { OidcClient, normalizePin, pinnedFetch, privateKeyFromPem } from "@cmiam/product-sdk";

/**
 * F3 do CMIaM, M3-2 — o cliente OIDC do CMCRM como o SDK o exige, montado a partir da configuração
 * do processo. É a PORTA por onde a saída global (aviso ao `end-session` e `backchannel-logout`)
 * chega ao CMIaM: tudo o que a verificação e o transporte precisam vem do `@cmiam/product-sdk`
 * (`OidcClient`, `JwksCache`, `pinnedFetch`); nada é reimplementado aqui.
 *
 * Variáveis (todas obrigatórias para ligar; faltando QUALQUER uma o resultado é `null`, o que
 * significa "integração não configurada neste processo" — o logout local segue funcionando e o
 * aviso fica na fila; o `backchannel-logout` responde 503):
 *   CMIAM_ISSUER               `iss` esperado, sem barra final
 *   CMIAM_BACKCHANNEL_BASE_URL canal privado (`/oidc/token`, `/oidc/jwks.json`, `/oidc/end-session`)
 *   CMIAM_CLIENT_ID            padrão `cmcrm`
 *   CMIAM_REDIRECT_URI         `redirect_uri` registrado do cliente
 *   CMIAM_BOUND_ORG            `organization_id` ligado ao cliente (a organização da instalação)
 *   CMIAM_TLS_CA_FILE          CA da instalação (PEM), caminho de arquivo
 *   CMIAM_TLS_SPKI_PINS        um ou dois pinos SPKI (`sha256/...`), separados por vírgula
 *   CMIAM_CLIENT_KEY_FILE      chave privada Ed25519 do cliente (PEM), caminho de arquivo; NUNCA
 *                           o conteúdo em variável, para não aparecer em `env`/`ps`
 *   CMIAM_CLIENT_KEY_ID        `kid` da chave acima
 *
 * Nada daqui vai para log: só o NOME da variável que falta.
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

const REQUIRED = [
  "CMIAM_ISSUER",
  "CMIAM_BACKCHANNEL_BASE_URL",
  "CMIAM_REDIRECT_URI",
  "CMIAM_BOUND_ORG",
  "CMIAM_TLS_CA_FILE",
  "CMIAM_TLS_SPKI_PINS",
  "CMIAM_CLIENT_KEY_FILE",
  "CMIAM_CLIENT_KEY_ID",
] as const;

/** Tira as barras do fim sem regex (a de `+$` é super-linear em entrada longa). */
function semBarraFinal(url: string): string {
  let fim = url.length;
  while (fim > 0 && url[fim - 1] === "/") fim--;
  return url.slice(0, fim);
}

@Injectable()
export class EnvCmiamOidcRuntime implements CmiamOidcRuntimeProvider {
  private readonly logger = new Logger("CmiamOidcRuntime");
  private built: CmiamOidcRuntime | null | undefined;

  get(): CmiamOidcRuntime | null {
    if (this.built !== undefined) return this.built;
    this.built = this.build(process.env);
    return this.built;
  }

  private build(env: NodeJS.ProcessEnv): CmiamOidcRuntime | null {
    const missing = REQUIRED.filter((name) => !env[name]);
    if (missing.length > 0) {
      // Só o nome das variáveis. Ausência total é o estado normal de uma instalação `local`.
      if (missing.length < REQUIRED.length) {
        this.logger.warn(`integração CMIaM incompleta, faltam: ${missing.join(", ")}`);
      }
      return null;
    }
    try {
      const clientId = env.CMIAM_CLIENT_ID || "cmcrm";
      const issuer = semBarraFinal(env.CMIAM_ISSUER!);
      const oidc = new OidcClient({
        issuer,
        baseUrl: semBarraFinal(env.CMIAM_BACKCHANNEL_BASE_URL!),
        clientId,
        redirectUri: env.CMIAM_REDIRECT_URI!,
        boundOrg: env.CMIAM_BOUND_ORG!,
        keys: [
          {
            kid: env.CMIAM_CLIENT_KEY_ID!,
            privateKey: privateKeyFromPem(readFileSync(env.CMIAM_CLIENT_KEY_FILE!)),
          },
        ],
        includeKid: true,
        contractVersions: ["1"],
        fetchImpl: pinnedFetch({
          caPem: readFileSync(env.CMIAM_TLS_CA_FILE!, "utf8"),
          pins: env.CMIAM_TLS_SPKI_PINS!.split(",").map((pin) => normalizePin(pin.trim())),
        }),
      });
      return { oidc, issuer, product: clientId, boundOrganizationId: env.CMIAM_BOUND_ORG! };
    } catch (err) {
      // Nunca a mensagem: pode citar caminho de chave.
      this.logger.error(
        `integração CMIaM não montada: ${err instanceof Error ? err.name : "erro"} (confira os arquivos de CA e chave)`,
      );
      return null;
    }
  }
}
