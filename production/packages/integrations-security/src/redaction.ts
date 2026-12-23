/**
 * A regra ÚNICA de máscara de credencial do CMCRM (22/12/2026). Tudo que ESCREVE registro passa por
 * aqui: linha de acesso, pino (API e worker), console, painel de erros, spans do OTel, coleta de logs
 * do heartbeat e relato de problema. Arquivo sem imports de propósito: o `apps/web` também o usa.
 *
 * Trilha de auditoria já gravada não passa por aqui e não se altera.
 */
export const MASCARA = "[REDACTED]";

/** Nomes sensíveis, comparados sem `-` nem `_` (`x-pair-key`, `client_secret`, `inviteCode`). */
const NOMES = [
  "password",
  "passwd",
  "senha",
  "token",
  "secret",
  "apikey",
  "pairkey",
  "installationkey",
  "privatekey",
  "authorization",
  "cookie",
  "signature",
  "connectionstring",
  "databaseurl",
  "recoverycode",
  "invitecode",
  "codigorecuperacao",
  "codigoderecuperacao",
  "codigoconvite",
  "codigodeconvite",
  "contingencycode",
];

function chaveSensivel(chave: string): boolean {
  const nome = chave.toLowerCase().replace(/[^a-z0-9]/g, "");
  return NOMES.some((n) => nome.includes(n));
}

// Toda expressão daqui começa só no INÍCIO de um trecho (lookbehind): o tempo é linear mesmo com
// entrada montada para travar (a máscara roda sobre URL de requisição sem autenticação).
const BEARER_RE = /\bBearer\s+[\w\-.~+/]+=*/gi;
const BASIC_RE = /\bBasic\s+[a-z0-9+/]{8,}=*/gi;
const JWT_RE = /(?<![\w-])eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g;
const CHAVE_SK_RE = /(?<![\w-])(sk|rk)-[\w-]{8,}/g;
const CONEXAO_RE = /\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s'"]+/gi;
const URL_COM_CREDENCIAL_RE =
  /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*):\/\/[^\s'"/:@]*:[^\s'"/@]+@([^\s'"]+)/gi;
/** Token que viaja no CAMINHO. `:nome` é o molde da rota, não um valor. */
const TOKEN_NO_CAMINHO_RE = /(\/integrations\/webhooks\/read-ai\/)(?!:)[^/\s"'?#]+/gi;
const TRECHO_COM_QUERY_RE = /(?<![^\s"'?#])([^\s"'?#]+)\?(?!\[REDACTED\])[^\s"'#]+/g;
const PARAMETRO_SOLTO_RE = /([?&#](?:code|state|key|sig)=)[^&\s"']+/gi;
/** Cabeçalho cujo valor vai até o fim da linha. `Bearer`/`Basic` já saíram antes. */
const COOKIE_RE =
  /\b((?:set-)?cookie|authorization)\s{0,4}[:=]\s{0,4}(?!\[REDACTED\]|Bearer\b|Basic\b)[^\s"'{[][^\r\n"']*/gi;
/** Só o nome e o separador; o valor é lido à parte quando o nome é sensível. */
const NOME_E_SEPARADOR_RE = /(?<![\w-])([\w-]+)(?:["']\s{0,4}|\s{0,4})[:=]\s{0,4}/g;
const VALOR_RE = /"(?:[^"\\\r\n]|\\.)*"|'[^'\r\n]*'|[^\s"']+/y;

/** `nome=valor`, `nome: valor` e `"nome":"valor"`. */
function mascararPares(texto: string): string {
  let saida = "";
  let copiado = 0;
  for (const par of texto.matchAll(NOME_E_SEPARADOR_RE)) {
    const nome = par[1] ?? "";
    // Par que caiu dentro de um valor já mascarado não conta.
    if (par.index < copiado || !chaveSensivel(nome)) continue;
    VALOR_RE.lastIndex = par.index + par[0].length;
    const valor = VALOR_RE.exec(texto)?.[0];
    // Contagem (`input_tokens: 500`) não é credencial.
    if (!valor || (/tokens/i.test(nome) && /^\d+\D?$/.test(valor))) continue;
    saida += `${texto.slice(copiado, par.index)}${nome}=${MASCARA}`;
    copiado = VALOR_RE.lastIndex;
  }
  return saida + texto.slice(copiado);
}

export function redactText(texto: string): string {
  const semCredencial = texto
    .replace(BEARER_RE, `Bearer ${MASCARA}`)
    .replace(BASIC_RE, `Basic ${MASCARA}`)
    .replace(JWT_RE, "[REDACTED_JWT]")
    .replace(CHAVE_SK_RE, `$1-${MASCARA}`)
    .replace(CONEXAO_RE, (_m, esquema: string) => `${esquema}://${MASCARA}`)
    .replace(URL_COM_CREDENCIAL_RE, (_m, esquema: string, resto: string) => {
      return `${esquema}://${MASCARA}@${resto}`;
    })
    .replace(TOKEN_NO_CAMINHO_RE, `$1${MASCARA}`)
    // Query inteira de URL ou de caminho: `code`, `state`, `token` e o que vier depois.
    .replace(TRECHO_COM_QUERY_RE, (tudo, antes: string) =>
      antes.includes("/") ? `${antes}?${MASCARA}` : tudo,
    )
    .replace(PARAMETRO_SOLTO_RE, `$1${MASCARA}`)
    .replace(COOKIE_RE, (_m, nome: string) => `${nome}=${MASCARA}`);
  return mascararPares(semCredencial);
}

/** URL ou caminho de requisição: a query sai inteira, e o token no caminho também. */
export function redactUrl(url: string): string {
  const query = url.indexOf("?");
  return redactText(query < 0 ? url : `${url.slice(0, query)}?${MASCARA}`);
}

/**
 * Objeto de log: chave de nome sensível perde o valor inteiro, texto passa por `redactText`. Só
 * percorre objeto simples, lista e `Error`; instância de classe (`req`, `res`, `Buffer`) fica como
 * está, porque quem a serializa é o serializador dela. Nunca altera o objeto recebido.
 */
export function redactData<T>(
  valor: T,
  vistos = new WeakMap<object, unknown>(),
  deRequisicao = false,
): T {
  if (typeof valor === "string") return redactText(valor) as T;
  if (valor === null || typeof valor !== "object") return valor;
  const jaVisto = vistos.get(valor);
  if (jaVisto) return jaVisto as T;

  const ehErro = valor instanceof Error;
  const prototipo = Object.getPrototypeOf(valor) as object | null;
  if (!ehErro && !Array.isArray(valor) && prototipo !== Object.prototype && prototipo !== null) {
    return valor;
  }
  let base: object = {};
  if (Array.isArray(valor)) base = [];
  else if (ehErro) base = Object.create(prototipo) as object;
  const saida = base as Record<string, unknown>;
  vistos.set(valor, saida);
  const chaves = Object.keys(valor);
  // `message`/`stack`/`cause` de Error não são enumeráveis.
  if (ehErro)
    chaves.push(...["message", "stack", "cause"].filter((c) => c in valor && !chaves.includes(c)));
  for (const chave of chaves) {
    const item = (valor as Record<string, unknown>)[chave];
    // `code` e `state` só são segredo vindos da requisição: fora dela são código de erro e estado.
    const esconder =
      !Array.isArray(valor) &&
      (chaveSensivel(chave) || (deRequisicao && /^(code|state)$/i.test(chave))) &&
      item !== null &&
      item !== undefined &&
      typeof item !== "number" &&
      typeof item !== "boolean";
    Object.defineProperty(saida, chave, {
      value: esconder ? MASCARA : redactData(item, vistos, /^(query|body|params)$/i.test(chave)),
      enumerable: !(ehErro && (chave === "message" || chave === "stack")),
      writable: true,
      configurable: true,
    });
  }
  return saida as T;
}

/** `hooks.logMethod` do pino: cobre o objeto E a mensagem antes de qualquer destino. */
export function redactPinoArgs<F extends (this: never, ...args: never[]) => void>(
  this: unknown,
  args: unknown[],
  metodo: F,
): void {
  (metodo as unknown as (...a: unknown[]) => void).apply(
    this,
    args.map((a) => redactData(a)),
  );
}

const marcaDoConsole = Symbol.for("cmcrm.console.redacted");

/** O que não passa pelo pino (`console.*` do código e de biblioteca). Idempotente. */
export function installConsoleRedaction(alvo: Console = console): void {
  const marcado = alvo as Console & { [marcaDoConsole]?: boolean };
  if (marcado[marcaDoConsole]) return;
  marcado[marcaDoConsole] = true;
  for (const nivel of ["log", "info", "warn", "error", "debug"] as const) {
    const original = alvo[nivel].bind(alvo);
    alvo[nivel] = (...args: unknown[]) => original(...args.map((a) => redactData(a)));
  }
}

interface SpanParaExportar {
  attributes: Record<string, unknown>;
  events?: { attributes?: Record<string, unknown> }[];
  status?: { message?: string };
}

function limparAtributos(atributos: Record<string, unknown> | undefined): void {
  if (!atributos) return;
  for (const [chave, valor] of Object.entries(atributos)) {
    if (chaveSensivel(chave)) atributos[chave] = MASCARA;
    else if (chave === "url.query" && valor) atributos[chave] = MASCARA;
    else if (typeof valor === "string") atributos[chave] = redactText(valor);
  }
}

/** Embrulha o exportador de spans: nada sai para o collector sem passar pela máscara. */
export function redactingSpanExporter<E extends { export(spans: never[], cb: never): void }>(
  exportador: E,
): E {
  const original = exportador.export.bind(exportador) as (s: unknown[], cb: unknown) => void;
  (exportador as unknown as { export: (s: SpanParaExportar[], cb: unknown) => void }).export = (
    spans,
    cb,
  ) => {
    for (const span of spans) {
      limparAtributos(span.attributes);
      for (const evento of span.events ?? []) limparAtributos(evento.attributes);
      if (span.status?.message) span.status.message = redactText(span.status.message);
    }
    original(spans, cb);
  };
  return exportador;
}

/**
 * `beforeSend` do SDK do painel de erros (API e web). Da requisição ficam só método e URL sem query:
 * cabeçalhos, cookie, corpo e query nunca saem.
 */
export function redactErrorEvent<T extends { request?: { method?: string; url?: string } }>(
  evento: T,
): T {
  const { request, ...resto } = evento;
  const limpo = redactData(resto) as T;
  if (request) {
    limpo.request = {
      ...(request.method ? { method: request.method } : {}),
      ...(request.url ? { url: redactUrl(request.url) } : {}),
    };
  }
  return limpo;
}
