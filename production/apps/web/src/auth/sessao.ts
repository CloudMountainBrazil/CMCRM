import { API_BASE_URL } from "../api/base-url.js";

/**
 * F4 do doc 17 (01/09/2026) — A SESSÃO DO NAVEGADOR, sem OIDC.
 *
 * Este arquivo substitui `auth/oidc.ts`, que sumiu. Ele mantém de propósito a MESMA superfície
 * (`getActiveUser`, `signOut`) que os onze arquivos consumidores já usavam — `api/client.ts`,
 * `api/documents.ts`, os dois canais SSE, `routes/app/shell.tsx`, o shell — para que
 * a troca de mecanismo não vire uma reescrita de onze arquivos. `user.access_token` continua
 * sendo o campo, pelo mesmo motivo.
 *
 * O que saiu: `signIn()` não redireciona mais para lugar nenhum. A coleta de credencial deixou de
 * acontecer numa tela hospedada e passou a acontecer em `LoginPage`, aqui dentro do app.
 *
 * ## Onde os tokens ficam, e por que aqui
 *
 * `sessionStorage`, que é onde o `oidc-client-ts` já os guardava (`WebStorageStateStore` sobre
 * `window.sessionStorage`). Não é a escolha mais forte que existe — um cookie `HttpOnly` estaria
 * fora do alcance de XSS —, mas é a mesma propriedade de antes, e trocar o armazenamento no mesmo
 * passo em que se troca o mecanismo inteiro misturaria duas mudanças com riscos diferentes. O
 * cookie `HttpOnly` fica registrado como melhoria no doc 22, com o que ele exigiria (CSRF em toda
 * escrita, e os dois canais SSE que hoje mandam `Authorization` à mão).
 *
 * Fechar a aba encerra a sessão do navegador — comportamento que já era o de antes.
 *
 * ## A renovação, e a corrida que ela evita
 *
 * `getActiveUser()` é chamado antes de CADA requisição, e várias saem juntas quando uma tela
 * carrega. Se cada uma disparasse o próprio refresh, todas menos a primeira apresentariam um
 * token já rotacionado — e o servidor, com razão, trataria isso como reuso e derrubaria a sessão
 * inteira (`AuthService.refresh`). `renovacaoEmCurso` faz as concorrentes esperarem a mesma
 * promise. É o bug que o desenho do servidor torna barulhento em vez de silencioso, e é por isso
 * que ele está resolvido aqui e não descoberto em produção.
 */
const CHAVE = "cmcrm.sessao";

/**
 * Renova com folga, e não no vencimento: uma requisição que sai com 3 segundos de token restante
 * chega expirada se a rede estiver lenta. Trinta segundos é maior que qualquer round-trip normal.
 */
const FOLGA_MS = 30_000;

export interface UsuarioDaSessao {
  id: string;
  email: string;
  name: string;
  role: string;
  organizationId: string;
}

interface SessaoGuardada {
  access_token: string;
  refresh_token: string;
  /** Epoch ms. */
  expira_em: number;
  usuario: UsuarioDaSessao;
}

interface RespostaDeSessao {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  mustChangePassword: boolean;
  user: UsuarioDaSessao;
}

let renovacaoEmCurso: Promise<SessaoGuardada | null> | null = null;

/** Sobe a cada sessão encerrada: resposta atrasada da anterior não regrava nem derruba a seguinte. */
let epoca = 0;

export function epocaDaSessao(): number {
  return epoca;
}

function encerrarSessaoLocal(): void {
  epoca += 1;
  renovacaoEmCurso = null;
  gravar(null);
}

function ler(): SessaoGuardada | null {
  try {
    const bruto = window.sessionStorage.getItem(CHAVE);
    if (!bruto) return null;
    const dados = JSON.parse(bruto) as SessaoGuardada;
    if (!dados.access_token || !dados.refresh_token) return null;
    ultimoUsuarioId = dados.usuario?.id ?? null;
    return dados;
  } catch {
    // JSON corrompido, storage bloqueado (modo privado de alguns navegadores): tratar como
    // "não há sessão" é a única resposta útil — lançar aqui derrubaria o app no boot.
    return null;
  }
}

function gravar(sessao: SessaoGuardada | null): void {
  try {
    if (sessao) window.sessionStorage.setItem(CHAVE, JSON.stringify(sessao));
    else window.sessionStorage.removeItem(CHAVE);
  } catch {
    /* storage indisponível: a sessão vale só para esta página, e é melhor que não valer nada. */
  }
}

function daResposta(resposta: RespostaDeSessao): SessaoGuardada {
  return {
    access_token: resposta.accessToken,
    refresh_token: resposta.refreshToken,
    expira_em: Date.now() + resposta.expiresIn * 1000,
    usuario: resposta.user,
  };
}

async function pedir<T>(caminho: string, corpo: unknown): Promise<T> {
  const resposta = await fetch(`${API_BASE_URL}${caminho}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  if (!resposta.ok) {
    const dados = (await resposta.json().catch(() => ({}))) as {
      message?: string | string[];
      code?: string;
    };
    const mensagem = Array.isArray(dados.message) ? dados.message.join("; ") : dados.message;
    throw new ErroDeEntrada(
      resposta.status,
      mensagem ?? "não foi possível concluir a entrada",
      dados.code,
    );
  }
  return (await resposta.json()) as T;
}

export class ErroDeEntrada extends Error {
  readonly status: number;
  /** `code` estável do corpo da recusa (ex.: `ACCOUNT_DISABLED`), quando o servidor manda um. */
  readonly codigo?: string;
  constructor(status: number, mensagem: string, codigo?: string) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo;
  }
}

/** A-NEW-04: o servidor recusou porque a conta foi desativada (distinto de sessão expirada). */
export const CODIGO_CONTA_DESATIVADA = "ACCOUNT_DISABLED";
export const MENSAGEM_CONTA_DESATIVADA =
  "Sua conta foi desativada. Fale com o administrador da sua empresa.";
const CHAVE_AVISO = "cmcrm.aviso-de-entrada";

export const MENSAGEM_SESSAO_VENCIDA = "Sua sessão venceu. Entre de novo para continuar.";
export const MENSAGEM_ENVIO_PERDIDO =
  "Sua sessão venceu e o que você estava enviando não foi enviado. Entre de novo para continuar.";
const CHAVE_VOLTA = "cmcrm.voltar-para";
/** Quem foi lido por último: depois que a sessão cai, ainda se sabe de quem era o lugar. */
let ultimoUsuarioId: string | null = null;

/**
 * Sessão recusada pelo servidor: guarda o aviso do login e o lugar onde a pessoa estava. Numa
 * recusa nada é gravado lá, por isso o aviso de envio pode dizer que não foi enviado.
 */
export function registrarSessaoVencida(enviando: boolean, caminho: string): void {
  try {
    if (!window.sessionStorage.getItem(CHAVE_AVISO)) {
      window.sessionStorage.setItem(
        CHAVE_AVISO,
        enviando ? MENSAGEM_ENVIO_PERDIDO : MENSAGEM_SESSAO_VENCIDA,
      );
    }
    if (caminho.startsWith("/app")) {
      window.sessionStorage.setItem(
        CHAVE_VOLTA,
        JSON.stringify({ caminho, usuario: ultimoUsuarioId }),
      );
    }
  } catch {
    /* storage indisponível: a pessoa cai no login sem o aviso, como antes. */
  }
}

/** Um envio recusado depois de outro pedido já ter encerrado a sessão: o aviso passa a dizer. */
export function registrarEnvioPerdido(): void {
  try {
    if (window.sessionStorage.getItem(CHAVE_AVISO) === MENSAGEM_SESSAO_VENCIDA) {
      window.sessionStorage.setItem(CHAVE_AVISO, MENSAGEM_ENVIO_PERDIDO);
    }
  } catch {
    /* sem storage não há aviso para trocar. */
  }
}

/** Para onde ir depois de entrar (uma vez só). Só caminho do app, e só para a mesma pessoa. */
export function destinoDepoisDeEntrar(usuarioId: string | undefined): string {
  try {
    const bruto = window.sessionStorage.getItem(CHAVE_VOLTA);
    window.sessionStorage.removeItem(CHAVE_VOLTA);
    const volta = bruto ? (JSON.parse(bruto) as { caminho: string; usuario: string | null }) : null;
    if (volta?.caminho.startsWith("/app") && (!volta.usuario || volta.usuario === usuarioId)) {
      return volta.caminho;
    }
  } catch {
    /* registro ilegível: entra pela página inicial. */
  }
  return "/app";
}

/** Guarda o aviso para a tela de login mostrar uma vez (a sessão local já foi apagada). */
export function registrarContaDesativada(): void {
  try {
    window.sessionStorage.setItem(CHAVE_AVISO, MENSAGEM_CONTA_DESATIVADA);
  } catch {
    /* storage indisponível: a pessoa cai no login sem o aviso, como antes. */
  }
}

/** Lê e consome o aviso guardado — uma vez só, para não reaparecer em outra entrada. */
export function consumirAvisoDeEntrada(): string | null {
  try {
    const aviso = window.sessionStorage.getItem(CHAVE_AVISO);
    if (aviso) window.sessionStorage.removeItem(CHAVE_AVISO);
    return aviso;
  } catch {
    return null;
  }
}

/**
 * Entra com e-mail e senha. Devolve `mustChangePassword` para a tela decidir se manda a pessoa
 * para o formulário de senha nova antes de qualquer outra coisa — a sessão já está gravada nos
 * dois casos, porque é com ela que a troca obrigatória é feita.
 */
export async function entrar(
  email: string,
  senha: string,
  codigo?: string,
): Promise<{ mustChangePassword: boolean; usuario: UsuarioDaSessao }> {
  // Contingência (F7, §5.7 — passo único): o campo da tela é UM só, e o servidor sabe o que é. O mesmo
  // texto vai como código de contingência (CRM-...) e como código de liberação; só um deles pode valer.
  const segundo = codigo?.trim();
  const resposta = await pedir<RespostaDeSessao>(
    "/auth/login",
    segundo
      ? { email, senha, codigoContingencia: segundo, codigoLiberacao: segundo }
      : { email, senha },
  );
  gravar(daResposta(resposta));
  return { mustChangePassword: resposta.mustChangePassword, usuario: resposta.user };
}

/** O que a tela sabe do login único. `redirect` = disponível; a URL só nasce no clique (`iniciarEntradaUnica`). */
export type EntradaUnica = {
  mode: "redirect" | "contingency" | "unavailable" | "falhou";
  /** Só com `falhou`: o que houve, em palavras da tela. */
  motivo?: string;
  /** Janela de emergência aberta no servidor: a tela volta a mostrar o formulário de senha. */
  emergencia?: boolean;
  /** Endereço em que o login único fecha; só vem quando ele está disponível. */
  origem?: string;
};

/**
 * Pergunta ao servidor se esta instalação usa o login único e em que estado ele está — por
 * `GET /auth/cmiam/modo`, que NÃO cria transação nem grava cookie (o `/start` faz as duas coisas, e
 * duas chamadas dele no mesmo navegador deixavam o cookie de uma com o `state` da outra: F11-C70).
 *
 * `null` = não mostrar nada: 404 é "fora do modo gerido" (o caso normal). Falha de rede, 5xx ou
 * corpo ilegível NÃO é `null`: tenta de novo sozinha e, continuando, devolve `falhou` — escondido o
 * botão, quem só entra pelo CMIaM ficava sem caminho nenhum.
 */
export async function consultarEntradaUnica(
  esperas: readonly number[] = [800, 2500],
): Promise<EntradaUnica | null> {
  let motivo = "";
  for (let tentativa = 0; tentativa <= esperas.length; tentativa += 1) {
    if (tentativa > 0) await new Promise((r) => setTimeout(r, esperas[tentativa - 1]));
    try {
      const resposta = await fetch(`${API_BASE_URL}/auth/cmiam/modo`);
      if (resposta.status === 404) return null;
      if (!resposta.ok) {
        motivo = `o servidor respondeu com erro ${resposta.status}`;
        continue;
      }
      return lerModo(await resposta.json());
    } catch {
      motivo = "não houve resposta do servidor";
    }
  }
  return { mode: "falhou", motivo };
}

function lerModo(corpo: unknown): EntradaUnica | null {
  const dados = corpo as { mode?: string; emergencia?: boolean; origem?: string };
  const emergencia = dados.emergencia === true ? { emergencia: true } : {};
  if (dados.mode === "contingency" || dados.mode === "unavailable") {
    return { mode: dados.mode, ...emergencia };
  }
  if (dados.mode === "available") {
    const origem = typeof dados.origem === "string" ? { origem: dados.origem } : {};
    return { mode: "redirect", ...origem, ...emergencia };
  }
  return null;
}

/** O que `GET /auth/cmiam/start` pode devolver (contrato do CMIaM F3, M2-3). */
export type InicioDaEntradaUnica =
  { mode: "redirect"; url: string } | { mode: "contingency" } | { mode: "unavailable" };

/**
 * O clique do botão: UMA chamada a `GET /auth/cmiam/start`, que cria a transação e grava o cookie
 * `__Host-cmiam_tx`. Quem navega usa a URL DESTA resposta. Devolve `{mode:"redirect", url}` ou, se o
 * estado mudou desde a consulta, o modo novo; `null` em qualquer falha.
 */
export async function iniciarEntradaUnica(): Promise<InicioDaEntradaUnica | null> {
  try {
    const resposta = await fetch(`${API_BASE_URL}/auth/cmiam/start`);
    if (!resposta.ok) return null;
    const dados = (await resposta.json()) as { mode?: string; url?: string };
    if (dados.mode === "contingency" || dados.mode === "unavailable") return { mode: dados.mode };
    if (dados.mode === "redirect" && typeof dados.url === "string") {
      // Só navegamos para http(s): `javascript:` ou `data:` num campo de resposta seria XSS.
      const protocolo = new URL(dados.url).protocol;
      if (protocolo === "https:" || protocolo === "http:")
        return { mode: "redirect", url: dados.url };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Conclui a entrada pelo login único: troca `code`/`state`/`iss` por uma sessão do CMCRM.
 *
 * O corpo de sucesso é o MESMO do `POST /auth/login`, então a gravação e o retorno são os de
 * `entrar` — `sessionStorage` e renovação não mudam. A recusa chega como `ErroDeEntrada`; quem
 * chama decide a mensagem (a tela mostra uma genérica, sem repetir o código do servidor).
 */
export async function entrarPeloCmiam(parametros: {
  code: string;
  state: string;
  iss: string;
}): Promise<{ mustChangePassword: boolean; usuario: UsuarioDaSessao }> {
  const resposta = await pedir<RespostaDeSessao>("/auth/cmiam/callback", parametros);
  gravar(daResposta(resposta));
  return { mustChangePassword: resposta.mustChangePassword, usuario: resposta.user };
}

/**
 * A sessão ativa, renovando por baixo quando o access token está perto de vencer.
 *
 * Mesmo nome e mesmo formato de retorno de antes (`{ access_token }`), porque é o que os onze
 * consumidores esperam. `null` significa "não há sessão" e é o sinal para o guard de rota mandar
 * a pessoa para `/login`.
 */
export async function getActiveUser(): Promise<SessaoGuardada | null> {
  const sessao = ler();
  if (!sessao) return null;
  if (sessao.expira_em - FOLGA_MS > Date.now()) return sessao;

  // Uma renovação por vez — ver o comentário do cabeçalho sobre reuso de refresh token.
  if (!renovacaoEmCurso) {
    const nova = renovar(sessao.refresh_token).finally(() => {
      // Renovação de sessão encerrada não apaga a que a sessão seguinte já começou.
      if (renovacaoEmCurso === nova) renovacaoEmCurso = null;
    });
    renovacaoEmCurso = nova;
  }
  return renovacaoEmCurso;
}

async function renovar(refreshToken: string): Promise<SessaoGuardada | null> {
  const inicio = epoca;
  try {
    const resposta = await pedir<RespostaDeSessao>("/auth/refresh", { refreshToken });
    const nova = daResposta(resposta);
    // Saiu enquanto renovava: gravar ressuscitaria a sessão, e o token novo ficaria válido no
    // servidor se não fosse encerrado também.
    if (inicio !== epoca) {
      void avisarSaida(nova);
      return null;
    }
    gravar(nova);
    return nova;
  } catch (falha) {
    if (inicio !== epoca) return null;
    if (falha instanceof ErroDeEntrada && falha.codigo === CODIGO_CONTA_DESATIVADA) {
      registrarContaDesativada();
    }
    // Refresh recusado é sessão acabada — apagar aqui evita que a próxima chamada tente de novo
    // com o mesmo token morto e receba a mesma recusa, em laço.
    gravar(null);
    return null;
  }
}

/** Quem está na sessão, sem ir à rede. `null` antes de entrar. */
export function usuarioDaSessao(): UsuarioDaSessao | null {
  return ler()?.usuario ?? null;
}

/**
 * Encerra a sessão neste navegador E no servidor.
 *
 * Avisar o servidor importa: sem isso a linha em `user_sessions` continuaria válida até vencer, e
 * um refresh token copiado antes do logout continuaria renovando. A falha do aviso não impede a
 * saída local — quem clicou em sair tem de sair.
 */
export async function signOut(): Promise<void> {
  const sessao = ler();
  encerrarSessaoLocal();
  // Quem saiu por vontade própria não volta para onde estava.
  try {
    window.sessionStorage.removeItem(CHAVE_VOLTA);
  } catch {
    /* sem storage não há o que apagar. */
  }
  if (sessao) await avisarSaida(sessao);
}

/** Encerra no servidor a sessão dada. Não mexe no armazenamento local. */
async function avisarSaida(sessao: SessaoGuardada): Promise<void> {
  // Saída global (CMIaM): avisa o login único ANTES de revogar a linha local, porque é ela que
  // identifica a sessão central. Falha é ignorada — a saída local já aconteceu e não depende disto.
  try {
    await fetch(`${API_BASE_URL}/auth/cmiam/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${sessao.access_token}` },
      keepalive: true,
    });
  } catch {
    /* 404 fora do modo gerido, rede fora, 5xx: nada a fazer. */
  }
  try {
    await fetch(`${API_BASE_URL}/auth/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: sessao.refresh_token }),
      keepalive: true,
    });
  } catch {
    /* rede fora: a sessão local já foi apagada, que é o que a pessoa pediu. */
  }
}

/**
 * Apaga a sessão local sem avisar o servidor.
 *
 * Diferente de `signOut()`: aqui não há o que avisar — é o caminho de quando o SERVIDOR já
 * recusou o token (401 em `api/client.ts`). Mandar um logout com um token que acabou de ser
 * recusado só gastaria uma requisição para receber a mesma recusa.
 */
export function esquecerSessao(): void {
  encerrarSessaoLocal();
}

/** Depois de trocar a senha, a sessão em curso continua valendo — o servidor a preserva. */
export function marcarSenhaTrocada(): void {
  /*
   * Nada a fazer no armazenamento: `POST /auth/change-password` mantém a sessão que fez a troca
   * (é o `sid` que ela manda), e o gate deixa de acusar na próxima requisição porque
   * `must_change_password` virou `false` no banco. Esta função existe para o ponto de chamada
   * ficar explícito na tela, e para haver um lugar óbvio caso um dia a troca passe a exigir
   * reautenticação.
   */
}
