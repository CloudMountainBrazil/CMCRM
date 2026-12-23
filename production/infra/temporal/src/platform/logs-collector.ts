import { redactData, redactUrl } from "integrations-security";

/**
 * Fase 3 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md`, item 1 (ADR 0013 §2.1) — o `logs` do
 * heartbeat, que até aqui nunca saiu vazio porque nunca saiu.
 *
 * ## A fonte: Loki. E o porquê, escrito, porque o plano exige a decisão escrita
 *
 * O CMCRM tem quatro lugares onde um log poderia ser lido, e eles não são equivalentes:
 *
 * | fonte | o que tem | por que não |
 * |---|---|---|
 * | **Loki** | os dois processos (`cmcrm-api` e `cmcrm-temporal-worker`), todos os níveis, indexado por tempo e por nível | **escolhida** |
 * | GlitchTip | só exceção capturada | um heartbeat de saúde que só sabe falar de exceção não mede saúde: `warn` nunca chegaria |
 * | arquivo (`LOG_FILE_PATH`) | só o processo que o escreveu | o worker leria o próprio log e nunca o da API, que é onde a maior parte do tráfego acontece |
 * | tabela nova no Postgres | o que decidíssemos escrever nela | duplicaria o que o Loki já faz, e colocaria log de infraestrutura dentro do banco transacional que tem RLS e disciplina de tenant — um log não tem tenant |
 *
 * O `audit_log` que já existe **não** é candidato apesar do nome: é auditoria de ato de negócio
 * (quem mudou qual campo de qual registro), com semântica, retenção e destinatário próprios.
 * Enviá-lo ao CMSaaS como se fosse log de aplicação misturaria dado pessoal de usuário final com
 * telemetria de saúde, e diria ao CMSaaS coisas sobre os clientes do cliente que ele não precisa
 * saber.
 *
 * ## Duas consultas, e não uma, pelo mesmo motivo que o PreSales tem duas
 *
 * `collectRecentLogs` do PreSales **nunca trunca `warn`/`error`/`fatal`** e só amostra `info`/
 * `debug` — o comentário lá conta que o `.slice(0, 100)` anterior descartava em silêncio os
 * eventos mais antigos de uma janela movimentada, independentemente da gravidade. Uma consulta só,
 * com `limit`, teria o mesmo defeito: numa rajada de INFO, o ERROR do começo da janela cai fora e
 * a Análise de Logs do CMSaaS mostra uma instalação saudável que não está.
 *
 * Então: uma consulta para o que importa, com teto alto, e outra para o resto, com teto baixo. O
 * teto total é o do contrato do CMSaaS (`MAX_LOGS_PER_HEARTBEAT = 500`) — passar disso não é
 * "mandar mais", é tomar 400 do Zod e perder o heartbeat inteiro.
 *
 * ## O que NÃO viaja
 *
 * A linha do Loki é um envelope OTLP com `resources` dentro: caminho absoluto do processo,
 * argumentos da linha de comando, PID, dono do processo, nome da máquina. Nada disso ajuda a
 * diagnosticar e tudo isso é superfície. Sai um objeto montado campo a campo, por lista de
 * permissão — nunca `{...attributes}`, que herdaria em silêncio qualquer campo novo que uma
 * instrumentação futura resolva anexar.
 */

/** Contrato do CMSaaS (`HeartbeatSchema.logs`): os quatro primeiros campos são o que ele lê hoje. */
export interface LogParaHeartbeat {
  timestamp: string;
  operation: string;
  level: string;
  message: string;
  correlation_id?: string;
  safe_metadata?: Record<string, unknown>;
}

export interface ColetaDeLogs {
  logs: LogParaHeartbeat[];
  /** Fim da janela coberta. Vira o cursor da próxima coleta — depois do heartbeat ser aceito. */
  ate: Date;
  /** Preenchido quando a coleta não pôde acontecer. O heartbeat segue mesmo assim. */
  erro?: string;
  /**
   * Estado, não falha: o Loki não está configurado e a coleta foi pulada. A stack dedicada não
   * traz Loki (`docker-compose.install.yml`), então este é o estado ESPERADO dessa instalação.
   */
  aviso?: string;
  /** Diagnóstico para a tela e para o registro de execução. */
  graves: number;
  rotina: number;
}

export interface OpcoesDeColeta {
  /**
   * Base do Loki (`CMCRM_LOKI_URL`; `http://127.0.0.1:3101` no `cmcrm-dev-01`). Ausente ou em
   * branco = Loki não configurado: a coleta é pulada, sem tentar nenhum endereço padrão.
   */
  lokiUrl?: string;
  /** Início da janela. Ausente = 24h atrás, a mesma janela de partida do PreSales. */
  desde?: Date | null;
  agora?: Date;
  /** Injetável para o teste exercitar o mapeamento sem subir um Loki. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Teto do contrato do CMSaaS. Acima disso o Zod recusa o heartbeat inteiro. */
export const MAX_LOGS_POR_HEARTBEAT = 500;
/** Quanto do teto fica reservado para o que não pode ser truncado. */
const TETO_GRAVES = 400;
const TETO_ROTINA = 100;
/** Uma mensagem de log não deveria ter tamanho de documento; um stack trace inteiro tem. */
const MAX_CHARS_MENSAGEM = 2000;
/** Partida quando não há cursor: 24h, igual ao PreSales. */
const JANELA_INICIAL_MS = 24 * 60 * 60 * 1000;
/** O Loki não pode segurar o heartbeat: ele é observabilidade, não pré-requisito. */
const TIMEOUT_PADRAO_MS = 10_000;

export const AVISO_LOKI_NAO_CONFIGURADO = "coleta de logs não configurada (CMCRM_LOKI_URL ausente; Loki é opcional)";

/**
 * O que entra na consulta que NÃO pode ser truncada. Os números estão aqui pelo mesmo motivo que a
 * normalização abaixo existe, e a consequência de esquecê-los é pior: medido no Loki do
 * `cmcrm-dev-01` em 23/08/2026, os valores reais do label `level` são
 * `["30", "40", "INFO", "WARN"]` — numéricos e textuais convivendo, porque nem toda linha do pino
 * passa pela instrumentação OTLP que traduz o nível.
 *
 * Um seletor só com nomes deixaria `40` (WARN) e `50` (ERROR) caírem na consulta de ROTINA, que é
 * a truncável. O log grave seria coletado — e depois descartado pelo teto de 100 numa janela
 * movimentada, sem erro em lugar nenhum. É a falha silenciosa que o desenho de duas consultas
 * existe para impedir, entrando pela porta dos fundos.
 */
const NIVEIS_GRAVES = ["WARN", "ERROR", "FATAL", "CRITICAL", "WARNING", "40", "50", "60"];

/**
 * O pino grava o nível como NÚMERO (`30`, `50`), e nem toda linha que chega ao Loki passou pela
 * instrumentação OTLP que o traduz para `severity: "info"`. Medido no primeiro heartbeat real
 * desta fase: das 500 entradas do envio, **94 chegaram com `level: "30"`**.
 *
 * Isso não é cosmético. A Análise de Logs do CMSaaS pinta por nível a partir de um mapa de
 * `FATAL`/`ERROR`/`WARN`/`INFO`/`DEBUG`/`TRACE`, e o que não está no mapa cai no cinza de DEBUG —
 * então um `50` (que é ERROR) apareceria na tela como ruído de depuração, no meio da lista, sem
 * ninguém desconfiar. O nível é o campo que decide o que um humano olha primeiro; entregá-lo como
 * número é entregá-lo trocado.
 *
 * A escala é a do pino, e é a mesma do bunyan e do pino-http.
 */
const NIVEL_NUMERICO_DO_PINO: Record<string, string> = {
  "10": "TRACE",
  "20": "DEBUG",
  "30": "INFO",
  "40": "WARN",
  "50": "ERROR",
  "60": "FATAL",
};

/** Também normaliza os nomes que chegam por caminhos diferentes para o mesmo conceito. */
const APELIDOS_DE_NIVEL: Record<string, string> = {
  WARNING: "WARN",
  CRITICAL: "FATAL",
  ERR: "ERROR",
};

export function normalizarNivel(bruto: string): string {
  const cru = bruto.trim().toUpperCase();
  return NIVEL_NUMERICO_DO_PINO[cru] ?? APELIDOS_DE_NIVEL[cru] ?? cru;
}

interface LinhaOtlp {
  body?: unknown;
  severity?: unknown;
  traceid?: unknown;
  attributes?: Record<string, unknown>;
}

interface StreamDoLoki {
  stream?: Record<string, string>;
  values?: [string, string][];
}

function textoCurto(valor: unknown, max: number): string {
  if (typeof valor !== "string") return valor === undefined || valor === null ? "" : String(valor).slice(0, max);
  return valor.length > max ? `${valor.slice(0, max)}… [truncado]` : valor;
}

/** Nanossegundos do Loki para ISO. `Number` perderia precisão; a divisão inteira em BigInt não. */
function nsParaIso(ns: string): string {
  try {
    return new Date(Number(BigInt(ns) / 1_000_000n)).toISOString();
  } catch {
    return new Date().toISOString();
  }
}

/**
 * O nome do que estava acontecendo. Três origens, em ordem de utilidade para quem lê a tela do
 * CMSaaS: o contexto que o NestJS anexa (`LegacyRouteConverter`, `TemporalWorker`), a rota HTTP
 * quando é uma requisição, e por último o serviço — que sempre existe e nunca é útil sozinho, mas
 * é melhor que vazio.
 */
function operacaoDe(linha: LinhaOtlp, stream: Record<string, string>): string {
  const attrs = linha.attributes ?? {};
  const contexto = attrs.context;
  if (typeof contexto === "string" && contexto.length > 0) return textoCurto(contexto, 120);

  const req = attrs.request as Record<string, unknown> | undefined;
  if (req && typeof req.route === "string") {
    const metodo = typeof req.method === "string" ? `${req.method} ` : "";
    return textoCurto(`${metodo}${redactUrl(req.route)}`, 120);
  }

  return textoCurto(stream.service_name ?? stream.job ?? "desconhecido", 120);
}

/**
 * Lista de permissão. Um `{...attributes}` aqui herdaria, no dia em que alguém instrumentar outra
 * coisa, qualquer campo que a instrumentação nova anexe — inclusive corpo de requisição.
 */
function metadadoSeguro(linha: LinhaOtlp, stream: Record<string, string>): Record<string, unknown> | undefined {
  const attrs = linha.attributes ?? {};
  const req = attrs.request as Record<string, unknown> | undefined;
  const res = attrs.response as Record<string, unknown> | undefined;

  const seguro: Record<string, unknown> = {};
  const servico = stream.service_name ?? (typeof attrs.service === "string" ? attrs.service : undefined);
  if (servico) seguro.service = servico;
  if (req && typeof req.method === "string") seguro.method = req.method;
  if (req && typeof req.route === "string") seguro.route = redactUrl(req.route);
  if (res && typeof res.status_code === "number") seguro.status_code = res.status_code;
  if (typeof attrs.duration_ms === "number") seguro.duration_ms = attrs.duration_ms;

  return Object.keys(seguro).length > 0 ? seguro : undefined;
}

function mapearLinha(ns: string, bruta: string, stream: Record<string, string>): LogParaHeartbeat {
  let linha: LinhaOtlp = {};
  try {
    const parsed: unknown = JSON.parse(bruta);
    if (parsed && typeof parsed === "object") linha = parsed as LinhaOtlp;
  } catch {
    // Linha que não é JSON ainda é log: vira a própria mensagem, em vez de sumir.
    linha = { body: bruta };
  }

  const nivelBruto =
    typeof linha.severity === "string" && linha.severity.length > 0
      ? linha.severity
      : typeof linha.severity === "number"
        ? String(linha.severity)
        : typeof (linha as { level?: unknown }).level === "number" || typeof (linha as { level?: unknown }).level === "string"
          ? String((linha as { level?: unknown }).level)
          : (stream.level ?? stream.detected_level ?? "INFO");
  const nivel = normalizarNivel(nivelBruto);

  const log: LogParaHeartbeat = {
    timestamp: nsParaIso(ns),
    operation: operacaoDe(linha, stream),
    level: nivel,
    // Linha antiga do Loki pode ter URL com query: mascara antes de sair rumo ao CMSaaS.
    message: textoCurto(redactData(linha.body ?? ""), MAX_CHARS_MENSAGEM),
  };

  if (typeof linha.traceid === "string" && linha.traceid.length > 0) log.correlation_id = linha.traceid;
  const meta = metadadoSeguro(linha, stream);
  if (meta) log.safe_metadata = meta;

  return log;
}

/**
 * Host e causa, sem segredo. O `fetch` do Node falha com `TypeError: fetch failed` e põe o motivo
 * real (`ENOTFOUND`, `ECONNREFUSED`) em `cause` — sem descer até lá o operador lê "fetch failed" e
 * não sabe nem para onde o worker tentou ir. Só `host` (nunca usuário, senha, caminho ou query da
 * URL) entra na mensagem.
 */
function descreverFalha(erro: unknown, lokiUrl: string): string {
  let host = "host inválido";
  try {
    host = new URL(lokiUrl).host;
  } catch {
    // URL malformada: a causa abaixo já diz o que aconteceu; o conteúdo dela pode ter segredo.
  }
  const e = erro as { name?: string; message?: string; cause?: { code?: unknown; message?: unknown } };
  const codigo = typeof e?.cause?.code === "string" ? e.cause.code : undefined;
  let causa: string;
  if (e?.name === "AbortError" || e?.name === "TimeoutError") causa = "timeout";
  else if (codigo) causa = codigo;
  else causa = erro instanceof Error ? erro.message : String(erro);
  // Defesa: credencial embutida em URL que apareça numa mensagem (`//usuario:senha@`).
  causa = causa.replace(/\/\/[^/\s@]*@/g, "//");
  return `coleta de logs falhou: Loki em ${host} — ${causa}`;
}

async function consultarLoki(
  opts: { lokiUrl: string; fetchImpl: typeof fetch; timeoutMs: number },
  query: string,
  inicio: Date,
  fim: Date,
  limite: number,
): Promise<LogParaHeartbeat[]> {
  const url = new URL("/loki/api/v1/query_range", opts.lokiUrl);
  url.searchParams.set("query", query);
  url.searchParams.set("start", `${inicio.getTime()}000000`);
  url.searchParams.set("end", `${fim.getTime()}000000`);
  url.searchParams.set("limit", String(limite));
  url.searchParams.set("direction", "backward");

  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), opts.timeoutMs);
  try {
    const resposta = await opts.fetchImpl(url.toString(), { signal: controle.signal });
    if (!resposta.ok) throw new Error(`Loki respondeu HTTP ${resposta.status}`);
    const corpo = (await resposta.json()) as { data?: { result?: StreamDoLoki[] } };
    const streams = corpo.data?.result ?? [];
    const logs: LogParaHeartbeat[] = [];
    for (const s of streams) {
      for (const [ns, bruta] of s.values ?? []) {
        logs.push(mapearLinha(ns, bruta, s.stream ?? {}));
      }
    }
    return logs;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Uma falha aqui **não derruba o heartbeat**. Se o Loki estiver fora, a instalação continua
 * reportando licença, versão, saúde e vulnerabilidade — e o motivo da ausência de log vai no
 * resultado, para a tela de Subscrição contar a verdade em vez de exibir "0 logs" como se fosse
 * silêncio saudável. Um heartbeat que morre porque a observabilidade caiu transforma um problema
 * de telemetria em um problema de licença.
 */
export async function coletarLogsRecentes(opts: OpcoesDeColeta): Promise<ColetaDeLogs> {
  const agora = opts.agora ?? new Date();
  const desde = opts.desde ?? new Date(agora.getTime() - JANELA_INICIAL_MS);
  const lokiUrl = opts.lokiUrl?.trim();
  if (!lokiUrl) {
    return { logs: [], ate: agora, graves: 0, rotina: 0, aviso: AVISO_LOKI_NAO_CONFIGURADO };
  }
  const base = {
    lokiUrl,
    fetchImpl: opts.fetchImpl ?? fetch,
    timeoutMs: opts.timeoutMs ?? TIMEOUT_PADRAO_MS,
  };

  const seletorGraves = `{service_name=~".+", level=~"${NIVEIS_GRAVES.join("|")}"}`;
  const seletorRotina = `{service_name=~".+", level!~"${NIVEIS_GRAVES.join("|")}"}`;

  try {
    // Sequencial, não `Promise.all`: são duas varreduras sobre a mesma janela do mesmo Loki, e
    // este é um processo de fundo sem ninguém esperando. Paralelizar só dobraria o pico de carga
    // no Loki para ganhar segundos que não fazem falta a um heartbeat de 30 em 30 minutos.
    const graves = await consultarLoki(base, seletorGraves, desde, agora, TETO_GRAVES);
    const rotina = await consultarLoki(base, seletorRotina, desde, agora, TETO_ROTINA);

    // Graves primeiro no corte: se a soma passar do teto do contrato, quem cai é rotina.
    const logs = [...graves, ...rotina].slice(0, MAX_LOGS_POR_HEARTBEAT);
    return { logs, ate: agora, graves: graves.length, rotina: rotina.length };
  } catch (erro) {
    return {
      logs: [],
      ate: agora,
      graves: 0,
      rotina: 0,
      erro: descreverFalha(erro, lokiUrl),
    };
  }
}
