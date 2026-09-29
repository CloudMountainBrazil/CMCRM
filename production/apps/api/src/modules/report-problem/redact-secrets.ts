/**
 * Redação de segredo do relato de problema (B4a, PEÇA 1) — a peça que não se corta.
 *
 * Duas camadas, deliberadamente diferentes porque pegam vazamentos diferentes:
 *
 * (a) **Por NOME de campo**, em objeto estruturado (`redactStructuredFields`). Pega o caso
 *     óbvio: o front manda `context.apiKey` ou `context.authorization` junto do relato. Mesma
 *     lista de substrings de `ObservabilityLoggerModule` (`apps/api/src/observability/
 *     logger.module.ts`, bloco `redact.paths`) — não duas listas que divergem com o tempo, uma
 *     só (`SENSITIVE_KEY_SUBSTRINGS`) usada pelas duas camadas.
 *
 * (b) **Sobre TEXTO LIVRE** (`redactFreeText`), onde o segredo escapa de verdade: a descrição
 *     do problema é digitada por um humano, que cola o que tem na mão — uma mensagem de
 *     exceção com um header interpolado, um stack trace com string de conexão. Um campo
 *     chamado `description` não tem nome suspeito nenhum; a camada (a) não pega isto. As
 *     quatro primeiras expressões abaixo são as mesmas que o PreSales já usa para o mesmo
 *     problema (conferido no código dele) — reaproveitadas aqui, não reinventadas. A quinta
 *     (`CREDENTIAL_URL_RE`) foi acrescentada porque nenhuma das quatro cobre credencial em URL
 *     genérica (`https://usuario:senha@host/caminho`) — só string de conexão de banco.
 */

/** Mesma lista que alimenta `KEY_VALUE_RE` (texto livre) e a checagem por nome (objeto). */
export const SENSITIVE_KEY_SUBSTRINGS = [
  "password",
  "token",
  "secret",
  "apikey",
  "api_key",
  "authorization",
  "cookie",
  "connectionstring",
  "connection_string",
  "databaseurl",
  "database_url",
  "clientsecret",
  "client_secret",
  "privatekey",
  "private_key",
] as const;

const BEARER_TOKEN_RE = /\bBearer\s+[a-z0-9\-._~+/]+=*/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const CONNECTION_STRING_RE = /\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s'"]+/gi;
// Credencial em URL de esquema QUALQUER (não só banco) — `https://usuario:senha@host/caminho`,
// que nenhuma palavra-chave da lista acima detecta. Mantém esquema e host (o que vem depois do
// `@`) para quem lê o relato ainda saber qual endereço era; só o trecho `usuario:senha` some.
const CREDENTIAL_URL_RE = /\b([a-z][a-z0-9+.-]*):\/\/[^\s'"/:@]+:[^\s'"/@]+@([^\s'"]+)/gi;
// A palavra sensível raramente está colada no separador: `AWS_SECRET_ACCESS_KEY=...` e
// `DB_PASSWORD_HASH=...` têm um sufixo (`_ACCESS_KEY`, `_HASH`) entre a palavra e o `=`/`:`.
// Por isso a chave inteira é `[A-Za-z0-9_]*` antes E depois da palavra sensível — não só a
// palavra isolada — e é essa chave inteira (grupo 1) que volta na saída, não só o pedaço.
const KEY_VALUE_RE = new RegExp(
  `\\b([A-Za-z0-9_]*(?:${SENSITIVE_KEY_SUBSTRINGS.join("|")})[A-Za-z0-9_]*)\\s*[:=]\\s*\\S+`,
  "gi",
);

/**
 * Camada (b). Aplicada a QUALQUER string que saia da instalação rumo ao CMSaaS — a descrição
 * digitada pelo usuário, mas também qualquer valor de texto sobrevivente dentro do objeto de
 * contexto depois da camada (a) (defesa em profundidade: um campo com nome inocente, tipo
 * `lastErrorMessage`, pode conter a mesma string de conexão que um campo chamado `secret`).
 */
export function redactFreeText(texto: string): string {
  return texto
    .replace(BEARER_TOKEN_RE, "Bearer [REDACTED]")
    .replace(JWT_RE, "[REDACTED_JWT]")
    .replace(CONNECTION_STRING_RE, (_match, esquema: string) => `${esquema}://[REDACTED]`)
    .replace(
      CREDENTIAL_URL_RE,
      (_match, esquema: string, resto: string) => `${esquema}://[REDACTED]@${resto}`,
    )
    .replace(KEY_VALUE_RE, (_match, chave: string) => `${chave}=[REDACTED]`);
}

function nomeSuspeito(chave: string): boolean {
  const normalizada = chave.toLowerCase().replace(/[^a-z]/g, "");
  return SENSITIVE_KEY_SUBSTRINGS.some((s) => normalizada.includes(s.replace(/[^a-z]/g, "")));
}

/**
 * Camada (a) + (b) combinadas sobre um objeto JSON-like arbitrário (o `context` que o front
 * manda junto do relato: navegador, URL, última resposta de erro etc.). Percorre recursivamente:
 * uma chave de nome suspeito tem o valor INTEIRO substituído (nem passa pelo regex — o valor
 * pode não ser string, ex. um objeto de credencial aninhado); toda folha string restante ainda
 * passa por `redactFreeText`.
 */
export function redactStructuredFields(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(redactStructuredFields);
  if (valor !== null && typeof valor === "object") {
    const saida: Record<string, unknown> = {};
    for (const [chave, v] of Object.entries(valor as Record<string, unknown>)) {
      saida[chave] = nomeSuspeito(chave) ? "[REDACTED]" : redactStructuredFields(v);
    }
    return saida;
  }
  if (typeof valor === "string") return redactFreeText(valor);
  return valor;
}
