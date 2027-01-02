import {
  getActiveUser,
  esquecerSessao,
  epocaDaSessao,
  CODIGO_CONTA_DESATIVADA,
  registrarContaDesativada,
  registrarSessaoVencida,
  registrarEnvioPerdido,
} from "../auth/sessao.js";
import { mensagemDeErro } from "./mensagem-de-erro.js";
import { generateRequestId, generateTraceparent } from "../observability/trace-propagation.js";
import { sinalizarBloqueioDeLicenca, sinalizarLicencaVerificada } from "../shared/licenca.js";
import { API_BASE_URL } from "./base-url.js";

/**
 * Fase 6, item 1/2/4 (doc 10 §3): todo request real ao backend leva `x-request-id`
 * (correlação com log estruturado/auditoria) + `traceparent` (correlação com trace
 * distribuído) -- aplicado nos 4 pontos de construção de header deste arquivo
 * (`request()`/`apiUpload`/`apiDownload`), nunca só num deles.
 */
function withTraceHeaders(headers: Headers): void {
  headers.set("x-request-id", generateRequestId());
  headers.set("traceparent", generateTraceparent());
}

/**
 * `fetch` **rejeita** quando não houve resposta nenhuma — rede fora, DNS quebrado, servidor
 * derrubado, TLS recusado. Isso não é um `Response` com status ruim: é um `TypeError` que,
 * até a Fase 8, subia cru por cima de `request()` e nunca virava `ApiError`. Como praticamente
 * todo tratamento do app pergunta `err instanceof ApiError`, a rejeição caía no ramo genérico
 * ou em `.then()` nenhum — e a tela ficava em esqueleto para sempre.
 *
 * Status 0 é a convenção que o próprio cliente já usava no upload com progresso
 * (`xhr.onerror`, ver `apiUploadWithProgress`); esta fase a estende para o resto.
 */
export const SEM_RESPOSTA_DO_SERVIDOR = 0;

/**
 * F4 do doc 17 — as duas respostas do servidor que a tela não deve tratar caso a caso.
 *
 * **403 com `PASSWORD_CHANGE_REQUIRED`**: o gate único (`JwtAuthGuard`) recusa TODA rota de quem
 * precisa trocar a senha — por ordem de um administrador ou por vencimento da política. Nenhuma
 * tela tem o que fazer com isso a não ser levar a pessoa ao formulário de senha, e esperar que
 * cada uma se lembre disso é a receita para uma delas mostrar "erro ao carregar" para sempre.
 *
 * **401**: a sessão acabou (refresh recusado, token adulterado, conta desativada no meio do
 * caminho). `getActiveUser()` já apaga a sessão local quando a renovação falha; isto cobre o
 * outro lado — o servidor recusando um token que o navegador ainda considerava bom.
 *
 * A guarda de caminho existe para não entrar em laço: uma recusa VINDA da própria tela de senha
 * não pode redirecionar de volta para ela.
 */
export function redirecionarSeForGateDeSessao(
  status: number,
  corpo: { code?: string; message?: unknown },
  metodo = "GET",
): void {
  const caminhoAtual = window.location.pathname;
  if (status === 403 && corpo.code === "PASSWORD_CHANGE_REQUIRED") {
    if (caminhoAtual !== "/senha") window.location.assign("/senha");
    return;
  }
  if (status === 401) {
    if (corpo.code === CODIGO_CONTA_DESATIVADA) registrarContaDesativada();
    const fora = caminhoAtual === "/login" || caminhoAtual === "/senha";
    if (!fora) {
      registrarSessaoVencida(metodo !== "GET", caminhoAtual + (window.location.search ?? ""));
    }
    esquecerSessao();
    if (!fora) window.location.assign("/login");
  }
}

export class ApiError extends Error {
  readonly status: number;
  /**
   * D-ARQUIVAR (decisão do dono, 09/11/2026) — o 409 de arquivar empresa/pessoa com
   * oportunidade aberta devolve `openOpportunities` junto da `message`; até aqui o cliente
   * descartava o corpo inteiro e só guardava a frase. Opcional porque nenhum outro chamador
   * precisa disto.
   */
  readonly details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/**
 * Único ponto de `fetch` do cliente a partir da Fase 8. Os três chamadores (`request`,
 * `apiUpload`, `apiDownload`) passavam por aqui de qualquer forma; o que muda é que a
 * ausência de resposta agora tem tipo, status e uma frase que uma pessoa entende.
 */
async function buscar(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new ApiError(SEM_RESPOSTA_DO_SERVIDOR, mensagemDeErro(init.method ?? "GET", 0));
  }
}

/**
 * Achado novo desta fase (doc 10 §6): `@nestjs/swagger` também depende de
 * `emitDecoratorMetadata`/reflect-metadata para inferir tipo de propriedade de DTO — o
 * mesmo motivo pelo qual `esbuild`/`tsx` não emite `design:paramtypes` para DI (Fase 0,
 * doc 10 §6 item 1) faz `packages/contracts` gerar `content?: never`/`requestBody?: never`
 * para todo endpoint desta fase, mesmo com `@ApiProperty()` nos DTOs. Corrigir isso exigiria
 * `@ApiBody`/`@ApiOkResponse` explícitos com DTOs de resposta em cada handler — não feito
 * aqui (ganho marginal para o volume de trabalho). Fase 1 usa `fetch` cru + interfaces TS
 * manuais no frontend, mesmo padrão que `AppShellPage.tsx` já usava para `/session` na Fase
 * 0 — decisão consciente, registrada para a próxima fase decidir se vale investir.
 */
async function request<T>(path: string, init: RequestInit & { auth?: boolean } = {}): Promise<T> {
  const { auth = true, ...rest } = init;
  const headers = new Headers(rest.headers);
  withTraceHeaders(headers);
  const grava = rest.method !== undefined && rest.method !== "GET";
  if (grava) {
    getsEmAndamento.clear();
  }
  // Achado real da Fase 4 (doc 10 §6): `PATCH /tasks/:id/complete` não tem corpo (ação sem
  // payload, como `moveOpportunityStage` tinha na Fase 3) — declarar `Content-Type:
  // application/json` sem body faz o parser do Fastify rejeitar com "Body cannot be empty
  // when content-type is set to 'application/json'", só reproduzível clicando de verdade no
  // navegador (`page.request` do e2e não passa por este `fetch`, então não pegava o bug).
  if (rest.body !== undefined) headers.set("Content-Type", "application/json");
  // Antes de qualquer espera: quem sair enquanto o token é obtido muda a época deste pedido.
  const epoca = epocaDaSessao();
  if (auth) {
    const user = await getActiveUser();
    if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  }
  if (grava) {
    return gravarUmaVez<T>(path, rest, headers, epoca);
  }
  // Sessão diferente não divide resposta: o token entra na chave.
  const chave = `${headers.get("Authorization") ?? ""} ${path}`;
  // Com gravação em curso ninguém pega carona.
  let pedido = gravando ? undefined : (getsEmAndamento.get(chave) as Promise<T> | undefined);
  if (!pedido) {
    const novo = responder<T>(path, rest, headers, epoca).finally(() => {
      if (getsEmAndamento.get(chave) === novo) getsEmAndamento.delete(chave);
    });
    getsEmAndamento.set(chave, novo);
    pedido = novo;
  }
  // Cada um recebe a própria cópia: ordenar a lista numa tela não mexe na da outra.
  return structuredClone(await pedido);
}

/**
 * CMCRM-LOTE23: o mesmo pedido de gravação (método, caminho, corpo e sessão) com o primeiro ainda
 * sem resposta é o segundo clique: os dois recebem a resposta do primeiro. Vale para todas as
 * ações de uma vez; quem decide entre duas pessoas continua sendo o servidor. Arquivo
 * (`FormData`) não passa por aqui.
 */
const gravacoesEmAndamento = new Map<string, Promise<unknown>>();

async function gravarUmaVez<T>(
  path: string,
  rest: RequestInit,
  headers: Headers,
  epoca: number,
): Promise<T> {
  const chave = JSON.stringify([
    headers.get("Authorization"),
    rest.method,
    path,
    rest.body ?? null,
    headers.get("Idempotency-Key"),
  ]);
  let pedido = gravacoesEmAndamento.get(chave) as Promise<T> | undefined;
  if (!pedido) {
    gravando += 1;
    pedido = responder<T>(path, rest, headers, epoca).finally(() => {
      gravacoesEmAndamento.delete(chave);
      gravando -= 1;
      gravacaoTerminou();
    });
    gravacoesEmAndamento.set(chave, pedido);
  }
  return structuredClone(await pedido);
}

async function responder<T>(
  path: string,
  rest: RequestInit,
  headers: Headers,
  epoca: number,
): Promise<T> {
  const response = await buscar(`${API_BASE_URL}${path}`, { ...rest, headers });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      message?: string | string[];
      code?: string;
    };
    // Recusa de um pedido da sessão já encerrada não vale para quem entrou depois.
    const metodo = rest.method ?? "GET";
    if (epoca === epocaDaSessao()) redirecionarSeForGateDeSessao(response.status, body, metodo);
    else if (response.status === 401 && metodo !== "GET") registrarEnvioPerdido();
    sinalizarBloqueioDeLicenca(response.status, body);
    const message = mensagemDeErro(
      rest.method ?? "GET",
      response.status,
      Array.isArray(body.message) ? body.message.join("; ") : body.message,
    );
    throw new ApiError(response.status, message, body);
  }
  sinalizarLicencaVerificada();
  if (response.status === 204) return undefined as T;
  // `null` da API chega como 200 sem corpo; `response.json()` estouraria na tela.
  const texto = await response.text();
  return (texto ? JSON.parse(texto) : null) as T;
}

/**
 * GETs iguais EM ANDAMENTO ao mesmo tempo viram um só. Ao abrir uma tela, a casca e a página pedem
 * as mesmas coisas juntas (`/session`, `/approvals`…), e a API atendia cada pedido de novo. Não é
 * cache: respondido, sai do mapa. Qualquer gravação esvazia o mapa (antes e depois), para a releitura
 * que vem em seguida nunca pegar carona num pedido anterior à gravação.
 */
const getsEmAndamento = new Map<string, Promise<unknown>>();
let gravando = 0;
const ouvintesDeGravacao = new Set<() => void>();

/** Na saída: quem entrar em seguida não pega carona em pedido da sessão anterior. */
export function esquecerPedidosEmAndamento(): void {
  getsEmAndamento.clear();
}

/** Avisa depois de cada gravação (com sucesso ou não). Devolve como parar de ouvir. */
export function aoGravar(ouvinte: () => void): () => void {
  ouvintesDeGravacao.add(ouvinte);
  return () => ouvintesDeGravacao.delete(ouvinte);
}

function gravacaoTerminou(): void {
  getsEmAndamento.clear();
  ouvintesDeGravacao.forEach((ouvinte) => ouvinte());
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>(path);
}

/**
 * `chave` (LOTE24): nas criações, a chave do formulário (`useChaveDeCriacao`). O servidor grava uma
 * vez só o mesmo pedido com a mesma chave, mesmo que o segundo chegue depois da resposta.
 */
export function apiPost<T>(path: string, body?: unknown, chave?: string): Promise<T> {
  return request<T>(path, {
    ...(chave ? { headers: { "Idempotency-Key": chave } } : {}),
    method: "POST",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

export function apiPatch<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method: "PATCH",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

/**
 * Fase 3 do doc 14 (escopo 5): primeiro `PUT` real do frontend — a escada de alçadas de
 * aprovação é substituída por inteiro (`PUT /approval-tiers`), não faixa por faixa, porque a
 * validação de contiguidade só faz sentido olhando o conjunto.
 */
export function apiPut<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method: "PUT",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

/** Fase 7 (doc 10 §3): primeiro `DELETE` real do frontend (desconectar integração) — sem corpo, mesmo cuidado de `Content-Type` do achado da Fase 4 (`PATCH /tasks/:id/complete`). */
export function apiDelete<T>(path: string): Promise<T> {
  return request<T>(path, { method: "DELETE" });
}

/**
 * Upload multipart real (import de CSV, Fase 2, doc 10 §3) — sem `Content-Type` manual: o
 * browser define o boundary do multipart sozinho a partir do `FormData`; setar
 * `application/json` (como `request()` faz para todo o resto) quebraria o parse no
 * `@fastify/multipart` do backend.
 */
export async function apiUpload<T>(path: string, file: File): Promise<T> {
  getsEmAndamento.clear();
  const user = await getActiveUser();
  const headers = new Headers();
  withTraceHeaders(headers);
  if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  const form = new FormData();
  form.set("file", file);
  const response = await buscar(`${API_BASE_URL}${path}`, { method: "POST", headers, body: form });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      message?: string | string[];
      code?: string;
    };
    redirecionarSeForGateDeSessao(response.status, body, "POST");
    sinalizarBloqueioDeLicenca(response.status, body);
    const message = mensagemDeErro(
      "POST",
      response.status,
      Array.isArray(body.message) ? body.message.join("; ") : body.message,
    );
    throw new ApiError(response.status, message, body);
  }
  return response.json() as Promise<T>;
}

/**
 * Fase 12 (doc 12), "interface de leitura" — download real de anexo de e-mail: diferente de
 * `request()`, a resposta não é JSON (é o conteúdo binário do arquivo), e o nome do arquivo
 * real vem do header `Content-Disposition` que o backend já monta (não do path/query).
 */
export async function apiDownload(path: string): Promise<{ blob: Blob; fileName: string }> {
  const user = await getActiveUser();
  const headers = new Headers();
  withTraceHeaders(headers);
  if (user) headers.set("Authorization", `Bearer ${user.access_token}`);
  const response = await buscar(`${API_BASE_URL}${path}`, { headers });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
    redirecionarSeForGateDeSessao(response.status, body);
    const message = mensagemDeErro(
      "GET",
      response.status,
      Array.isArray(body.message) ? body.message.join("; ") : body.message,
    );
    throw new ApiError(response.status, message);
  }
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const match = /filename="?([^";]+)"?/.exec(disposition);
  const fileName = match?.[1] ? decodeURIComponent(match[1]) : "anexo";
  return { blob: await response.blob(), fileName };
}

/** Sem token — só os 2 endpoints que precisam existir antes de qualquer sessão (bootstrap-status/bootstrap). */
export function apiPublicGet<T>(path: string): Promise<T> {
  return request<T>(path, { auth: false });
}

export function apiPublicPost<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "POST", body: JSON.stringify(body), auth: false });
}

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 6) — upload com **progresso real**, via
 * `XMLHttpRequest`.
 *
 * O §2 da fase é explícito: *"progresso real exige XHR ou stream — `fetch` simples não reporta
 * progresso de upload"*. E é literal: a Fetch API não expõe evento de bytes enviados. Todo o resto
 * do cliente usa `fetch`; este é o único lugar que precisa do XHR, e é por isso que ele existe
 * isolado aqui em vez de o `FileDropzone` conhecer autenticação.
 *
 * Mesmo cuidado de `apiUpload`: **sem `Content-Type` manual** — o browser monta o boundary do
 * multipart a partir do `FormData`, e declarar `application/json` quebraria o parse no
 * `@fastify/multipart` do backend (achado real da Fase 2).
 */
export async function apiUploadWithProgress<T>(
  path: string,
  file: File,
  onProgress: (percent: number) => void,
  campos: Record<string, string> = {},
): Promise<T> {
  getsEmAndamento.clear();
  const user = await getActiveUser();
  const form = new FormData();
  for (const [nome, valor] of Object.entries(campos)) form.append(nome, valor);
  form.append("file", file);

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE_URL}${path}`);
    if (user) xhr.setRequestHeader("Authorization", `Bearer ${user.access_token}`);

    xhr.upload.onprogress = (event) => {
      // `lengthComputable` é false em alguns proxies; sem total confiável é melhor deixar a barra
      // indeterminada (o `FileDropzone` trata `progress === null`) que inventar um percentual.
      if (event.lengthComputable && event.total > 0) {
        onProgress((event.loaded / event.total) * 100);
      }
    };

    xhr.onload = () => {
      const raw = xhr.responseText;
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve((raw ? JSON.parse(raw) : null) as T);
        } catch {
          reject(new ApiError(xhr.status, "resposta do servidor não é JSON válido"));
        }
        return;
      }
      // Mensagem real da API quando houver — é ela que diz "tipo não aceito" ou "acima do limite
      // desta organização", e é o que o usuário precisa ler para corrigir.
      let message = `falha no envio (HTTP ${xhr.status})`;
      try {
        const parsed = JSON.parse(raw) as { message?: string | string[] };
        if (parsed.message) {
          message = Array.isArray(parsed.message) ? parsed.message.join("; ") : parsed.message;
        }
      } catch {
        /* corpo não-JSON: mantém a mensagem genérica com o status real */
      }
      redirecionarSeForGateDeSessao(xhr.status, {}, "POST");
      reject(new ApiError(xhr.status, message));
    };

    xhr.onerror = () => reject(new ApiError(0, "falha de rede ao enviar o arquivo"));
    xhr.onabort = () => reject(new ApiError(0, "envio cancelado"));
    xhr.send(form);
  });
}
