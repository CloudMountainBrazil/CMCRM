import { readFileSync } from "node:fs";
import { privateKeyFromPem, normalizePin, type SigningKey } from "@cmiam/product-sdk";

/**
 * F3 do CMIaM, M3-1 (19/11/2026) — a configuração estática do login único (doc 01 §2).
 *
 * Não há descoberta em tempo de execução: tudo vem do ambiente, gravado no pareamento. A chave
 * privada do cliente fica em ARQUIVO (modo 600, fora do banco), nunca em variável; este módulo lê
 * o arquivo e jamais registra o conteúdo.
 *
 * `fetchImpl` e `now` existem só para o teste (o CMIaM é substituído por respostas prontas); em
 * produção o carregador do ambiente não os preenche e o `OidcClient` usa o `pinnedFetch` do SDK
 * (CA da instalação E pino SPKI, TLS nunca desligado).
 */
export interface CmiamLoginConfig {
  /** `CMIAM_ISSUER`, sem barra final. */
  issuer: string;
  authorizationEndpoint: string | undefined;
  /** `CMIAM_BACKCHANNEL_BASE_URL`, sem barra final. */
  baseUrl: string;
  caPem: string;
  pins: readonly string[];
  clientId: string;
  redirectUri: string;
  clientKey: SigningKey;
  /** `CMIAM_BOUND_ORG`: a organização ligada à integração (V14). */
  boundOrg: string;
  /**
   * `CMIAM_PROBE_BASE_URL`, sem barra final: o listener PRÓPRIO da sonda do CMIaM (doc 02 §3.1),
   * em geral outra porta que `baseUrl`. Opcional: sem ela o sondador não roda e a contingência
   * nunca abre sozinha (o log avisa uma vez).
   */
  probeBaseUrl?: string;
  fetchImpl?: typeof fetch;
  /** Relógio em ms. */
  now?: () => number;
}

export const CMIAM_LOGIN_CONFIG = Symbol("CMIAM_LOGIN_CONFIG");
/** Devolve `null` quando a integração não está configurada neste servidor. */
export type CmiamLoginConfigLoader = () => CmiamLoginConfig | null;

const OBRIGATORIAS = [
  "CMIAM_ISSUER",
  "CMIAM_BACKCHANNEL_BASE_URL",
  "CMIAM_TLS_CA_FILE",
  "CMIAM_TLS_SPKI_PINS",
  "CMIAM_CLIENT_ID",
  "CMIAM_CLIENT_KEY_ID",
  "CMIAM_REDIRECT_URI",
  "CMIAM_CLIENT_KEY_FILE",
  "CMIAM_BOUND_ORG",
] as const;

/**
 * O pino SPKI costuma chegar do `openssl` em base64 PADRÃO, com `=` no fim (assim está na borda de
 * dev), e o SDK só aceita base64url sem preenchimento. Converte aqui, para o operador não ter de
 * retraduzir o valor a cada cópia; o tamanho (43 caracteres) continua sendo conferido pelo SDK.
 */
function pinoEmBase64Url(bruto: string): string {
  const pino = bruto.trim();
  const i = pino.indexOf("/");
  const prefixo = pino.startsWith("sha256/") ? "sha256/" : "";
  let valor = pino.slice(prefixo ? i + 1 : 0);
  while (valor.endsWith("=")) valor = valor.slice(0, -1);
  return `${prefixo}${valor.replaceAll("+", "-").replaceAll("/", "_")}`;
}

function semBarraFinal(url: string): string {
  let fim = url.length;
  while (fim > 0 && url[fim - 1] === "/") fim -= 1;
  return url.slice(0, fim);
}

/** `organization_id` ligada à integração, mesmo com o resto da configuração incompleta. */
export function organizacaoLigada(env: NodeJS.ProcessEnv = process.env): string | null {
  const valor = env.CMIAM_BOUND_ORG?.trim();
  return valor ? valor : null;
}

/**
 * Lê o ambiente. `null` = não configurado (nenhuma variável de login definida, o caso de toda
 * instalação em `local`). Configuração PARCIAL ou ilegível lança, com os NOMES das variáveis e
 * nunca os valores: quem chama registra e trata como "login indisponível".
 */
export function lerConfigDoAmbiente(env: NodeJS.ProcessEnv = process.env): CmiamLoginConfig | null {
  const definidas = OBRIGATORIAS.filter((nome) => (env[nome] ?? "").trim() !== "");
  if (definidas.length === 0) return null;
  const faltando = OBRIGATORIAS.filter((nome) => !definidas.includes(nome));
  if (faltando.length > 0) {
    throw new Error(`configuração do login único incompleta; faltam: ${faltando.join(", ")}`);
  }
  const v = (nome: (typeof OBRIGATORIAS)[number]) => env[nome]!.trim();

  const pins = v("CMIAM_TLS_SPKI_PINS")
    .split(",")
    .map((p) => normalizePin(pinoEmBase64Url(p)));
  if (pins.length < 1 || pins.length > 2) {
    throw new Error("CMIAM_TLS_SPKI_PINS deve ter um ou dois pinos");
  }
  let clientKey: SigningKey;
  try {
    clientKey = {
      kid: v("CMIAM_CLIENT_KEY_ID"),
      privateKey: privateKeyFromPem(readFileSync(v("CMIAM_CLIENT_KEY_FILE"))),
    };
  } catch {
    throw new Error("CMIAM_CLIENT_KEY_FILE ilegível ou não é uma chave Ed25519 em PEM");
  }
  let caPem: string;
  try {
    caPem = readFileSync(v("CMIAM_TLS_CA_FILE"), "utf8");
  } catch {
    throw new Error("CMIAM_TLS_CA_FILE ilegível");
  }
  const authorizationEndpoint = env.CMIAM_AUTHORIZATION_ENDPOINT?.trim();
  const probeBaseUrl = env.CMIAM_PROBE_BASE_URL?.trim();
  return {
    issuer: semBarraFinal(v("CMIAM_ISSUER")),
    authorizationEndpoint: authorizationEndpoint ? authorizationEndpoint : undefined,
    baseUrl: semBarraFinal(v("CMIAM_BACKCHANNEL_BASE_URL")),
    caPem,
    pins,
    clientId: v("CMIAM_CLIENT_ID"),
    redirectUri: v("CMIAM_REDIRECT_URI"),
    clientKey,
    boundOrg: v("CMIAM_BOUND_ORG"),
    ...(probeBaseUrl ? { probeBaseUrl: semBarraFinal(probeBaseUrl) } : {}),
  };
}
