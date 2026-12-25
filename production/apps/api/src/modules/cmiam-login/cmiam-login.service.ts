import { Inject, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { sql, type Kysely } from "kysely";
import {
  challengeOf,
  isTlsRejection,
  ProofError,
  TokenError,
  type LinkRow,
  type LocalFacts,
  type Transaction,
} from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  AuthService,
  type MetadadosDaRequisicao,
  type SessaoEmitida,
} from "../auth/auth.service.js";
import { ContingencyLimits } from "../cmiam-contingency/contingency-limits.js";
import { lerPorta } from "../cmiam-integration/first-admin.js";
import { readIntegrationMode } from "../cmiam-integration/integration-mode.js";
import { CmiamAuditoria } from "./cmiam-auditoria.js";
import { CMIAM_LINK_STATE, type CmiamLinkStateReader } from "./cmiam-link-state.js";
import { CmiamOidcService } from "./cmiam-oidc.service.js";

/** Nome do cookie da transação: `__Host-` exige Secure, Path=/ e nenhum Domain (doc 01 §4 passo 5). */
export const COOKIE_DA_TRANSACAO = "__Host-cmiam_tx";
/** Vida da transação de login e do cookie (doc 01 §6: 10 min). */
const VIDA_DA_TRANSACAO_S = 600;
const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAMANHO_MAXIMO_SID = 256;

/** Erro de contrato: `status` HTTP e o código `{error}` que o front recebe. Nunca carrega dado da prova. */
export class CmiamLoginError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    /** Segundos até poder tentar de novo (vira `Retry-After` no 429). */
    readonly retryAfterSeconds?: number,
  ) {
    super(code);
    this.name = "CmiamLoginError";
  }
}

export type RespostaDoStart =
  { mode: "redirect"; url: string } | { mode: "contingency" } | { mode: "unavailable" };

export interface ResultadoDoStart {
  corpo: RespostaDoStart;
  /** `Set-Cookie` da transação, só quando o modo é `redirect`. */
  cookie?: string;
}

const sha256 = (valor: string) => createHash("sha256").update(valor).digest("hex");

/** Aceita só caminho relativo; qualquer outra coisa vira `/` (doc 01 §3.2). */
export function returnToSeguro(valor: unknown): string {
  if (typeof valor !== "string" || valor.length === 0 || valor.length > 512) return "/";
  if (!valor.startsWith("/") || valor.startsWith("//")) return "/";
  // eslint-disable-next-line no-control-regex
  if (valor.includes("\\") || /[\u0000-\u001f\u007f]/.test(valor)) return "/";
  return valor;
}

/** Lê UM cookie do cabeçalho `Cookie`. Valor fora do formato do `browser_binding` é "ausente". */
/** O que o Fastify entrega em `request.headers.cookie`. */
export type CabecalhoCookie = string | string[] | undefined;

export function lerCookieDaTransacao(cabecalho: CabecalhoCookie): string | null {
  const bruto = Array.isArray(cabecalho) ? cabecalho.join("; ") : cabecalho;
  if (!bruto) return null;
  let achado: string | null = null;
  for (const parte of bruto.split(";")) {
    const i = parte.indexOf("=");
    if (i < 0) continue;
    if (parte.slice(0, i).trim() !== COOKIE_DA_TRANSACAO) continue;
    // Dois cookies com o mesmo nome: ambíguo, trata como ausente.
    if (achado !== null) return null;
    achado = parte.slice(i + 1).trim();
  }
  return achado !== null && BASE64URL_43.test(achado) ? achado : null;
}

export function cookieDaTransacao(bindingEmClaro: string): string {
  return `${COOKIE_DA_TRANSACAO}=${bindingEmClaro}; Max-Age=${VIDA_DA_TRANSACAO_S}; Path=/; Secure; HttpOnly; SameSite=Strict`;
}

export function cookieDaTransacaoApagado(): string {
  return `${COOKIE_DA_TRANSACAO}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict`;
}

interface CorpoDoCallback {
  code?: string;
  state?: string;
  iss?: string;
  error?: string;
}

/**
 * F3 do CMIaM, M3-1 — `start` e `callback` do login único (doc 01 §4 e §5; análise B itens 2, 3 e 8).
 *
 * ## O que este serviço decide e o que NÃO decide
 *
 * A prova (V1 a V19) é do SDK: `OidcClient.validateIdToken` → `validateProof`. Aqui só se montam os
 * fatos locais que ela pede (`LocalFacts`), mapeia-se o `ProofError` para o status do doc 01 §10 e
 * se abre a sessão pelo núcleo da M2-1 (`AuthService.abrirSessaoCmiam`), cujo JWT leva o `sid` da
 * linha local, NUNCA o central.
 *
 * ## Falha fechada
 *
 * Qualquer exceção que não seja uma recusa conhecida sobe como 500: nunca vira sessão. A transação
 * é consumida (apagada) antes de qualquer chamada ao CMIaM, então um `state` só serve uma vez, e o
 * `code` só é trocado UMA vez (sem repetição depois de timeout, doc 01 §4 passo 13).
 *
 * ## Auditoria
 *
 * Os eventos `auth.cmiam.*` saem no log estruturado E em `audit_log` (C-1, doc 01 §10: "gravados
 * pelo produto na auditoria dele"), com o código da regra e os ids; nunca com `code`, `state`,
 * `nonce`, verificador PKCE ou a prova. Os que um desconhecido provoca sem autenticar são limitados
 * a 30 linhas por minuto (`CmiamAuditoria`). Auditar nunca muda o desfecho: falha ao gravar vai ao log.
 */
@Injectable()
export class CmiamLoginService {
  private readonly logger = new Logger("CmiamLogin");

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CmiamOidcService) private readonly oidc: CmiamOidcService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(CMIAM_LINK_STATE) private readonly ligacao: CmiamLinkStateReader,
    @Inject(CmiamAuditoria) private readonly auditoria: CmiamAuditoria,
    @Inject(ContingencyLimits) private readonly limites: ContingencyLimits,
  ) {}

  // -------------------------------------------------------------------------------------------
  // start
  // -------------------------------------------------------------------------------------------

  /**
   * O modo da entrada única SEM efeito colateral: nada gravado, nenhum cookie. `null` = fora de
   * `managed` (404). `available` = um `start` produziria `redirect`. É o que a tela de login consulta
   * ao montar: só o CLIQUE cria transação (F11-C70).
   */
  async modo(): Promise<"available" | "contingency" | "unavailable"> {
    const org = await this.organizacaoGerida();
    const estado = await this.ligacao.ler(org);
    if (estado === "contingency") return "contingency";
    if (estado === "anomaly") return "unavailable";
    return (await this.configuradoOuNull(org)) ? "available" : "unavailable";
  }

  /**
   * Origem do `CMIAM_REDIRECT_URI`: o ÚNICO endereço em que o login único fecha, porque o cookie da
   * transação é do nome que o gravou. A tela aberta por outro nome vai para lá antes do `start`.
   */
  async origemDaEntrada(): Promise<string | undefined> {
    const cfg = (await this.configuradoOuNull(await this.organizacaoGerida()))?.cfg;
    return cfg && new URL(cfg.redirectUri).origin;
  }

  /**
   * Há janela de emergência aberta? Só então a tela de login de uma instalação integrada mostra o
   * formulário de senha (quem passa continua sendo apenas a conta mestre, decidido no `login()`).
   */
  async janelaDeEmergenciaAberta(): Promise<boolean> {
    const org = await this.organizacaoGerida();
    const linha = await withTenant(this.db, { organizationId: org }, (trx) =>
      trx
        .selectFrom("iam_integration")
        .select("emergency_window_until")
        .where("organization_id", "=", org)
        .executeTakeFirst(),
    );
    const ate = linha?.emergency_window_until;
    return !!ate && new Date(ate).getTime() > Date.now();
  }

  /**
   * Instalação que nasceu integrada e onde nenhum administrador entrou ainda (migration 0182): a
   * tela de entrada diz que ninguém tem acesso e a quem pedir.
   */
  async aguardandoPrimeiroAdmin(): Promise<boolean> {
    const org = await this.organizacaoGerida();
    return (await withTenant(this.db, { organizationId: org }, (trx) => lerPorta(trx, org))).aberta;
  }

  private podeEntrarComPortaAberta(org: string, localUserId: string): Promise<boolean> {
    return withTenant(this.db, { organizationId: org }, async (trx) => {
      const porta = await lerPorta(trx, org);
      if (!porta.aberta) return true;
      const conta = await trx
        .selectFrom("iam_account_link as l")
        .innerJoin("users as u", "u.id", "l.local_user_id")
        .select("l.external_id")
        .where("u.id", "=", localUserId)
        .where("u.role", "=", "org_admin")
        .where("u.status", "=", "ativo")
        .where("l.status", "=", "active")
        .executeTakeFirst();
      return conta !== undefined && conta.external_id === porta.reservada;
    });
  }

  private async organizacaoGerida(): Promise<string> {
    const org = this.oidc.organizacao();
    if (!org) throw new CmiamLoginError(404, "not_found");
    if ((await readIntegrationMode(this.db, org)) !== "managed") {
      throw new CmiamLoginError(404, "not_found");
    }
    return org;
  }

  /**
   * 404 fora de `managed`; senão `redirect` (com a transação gravada), `contingency` ou `unavailable`.
   *
   * Duas `start` do MESMO navegador (montagem dupla da tela, duplo clique) não podem deixar o cookie de
   * uma com o `state` da outra: o cookie é UM só por navegador e a última resposta processada o
   * sobrescreve. Por isso, se o pedido traz o cookie da transação e ele ainda amarra uma transação
   * pendente e válida desta organização, a nova transação REAPROVEITA o mesmo `binding`: qualquer das
   * URLs entregues fecha com o cookie que ficou. O `state` continua sendo de uma transação só, e o
   * binding só é reaproveitado por quem JÁ o apresentou (HttpOnly, Strict): um terceiro com o `state` de
   * outro navegador continua sem o cookie e leva `browser_mismatch`.
   */
  async iniciar(
    returnTo?: unknown,
    ip?: string | null,
    cabecalhoCookie?: CabecalhoCookie,
  ): Promise<ResultadoDoStart> {
    const org = await this.organizacaoGerida();
    await this.limitarInicioPorIp(org, ip);

    const estado = await this.ligacao.ler(org);
    if (estado === "contingency") return { corpo: { mode: "contingency" } };
    if (estado === "anomaly") return { corpo: { mode: "unavailable" } };

    const configurado = await this.configuradoOuNull(org);
    if (!configurado) return { corpo: { mode: "unavailable" } };
    const { client } = configurado;

    const tx = client.newTransaction();
    const apresentado = lerCookieDaTransacao(cabecalhoCookie);
    let binding = randomBytes(32).toString("base64url");
    await withTenant(this.db, { organizationId: org }, async (trx) => {
      // Faxina das transações vencidas na mesma ida: a tabela nunca cresce sem teto.
      await trx
        .deleteFrom("iam_login_tx")
        .where(sql<boolean>`expires_at < now()`)
        .execute();
      if (apresentado) {
        const pendente = await trx
          .selectFrom("iam_login_tx")
          .select("state_sha256")
          .where("organization_id", "=", org)
          .where("browser_binding_sha256", "=", sha256(apresentado))
          .where(sql<boolean>`expires_at > now()`)
          .executeTakeFirst();
        if (pendente) binding = apresentado;
      }
      await trx
        .insertInto("iam_login_tx")
        .values({
          organization_id: org,
          state_sha256: sha256(tx.state),
          nonce: tx.nonce,
          code_verifier: tx.verifier,
          browser_binding_sha256: sha256(binding),
          return_to: returnToSeguro(returnTo),
          prompt: tx.promptLogin ? "login" : null,
          expires_at: sql<string>`now() + make_interval(secs => ${VIDA_DA_TRANSACAO_S})`,
        })
        .execute();
    });
    return {
      corpo: { mode: "redirect", url: client.authorizeUrl(tx) },
      cookie: cookieDaTransacao(binding),
    };
  }

  /**
   * Limite do `start` por IP no POSTGRES (vale com várias réplicas; o `GlobalRateLimitGuard` é por
   * processo): cada `start` válido grava uma transação em `iam_login_tx`, então um laço dele enche a
   * tabela. Acima do teto, 429 com `Retry-After`. A recusa é AUDITADA por amostragem: uma linha na
   * primeira recusa do IP na janela e outra a cada múltiplo do teto, sempre com a contagem acumulada
   * (`requests_in_window`) — um laço de milhares de pedidos vira poucas linhas, em ação PRÓPRIA, fora do
   * teto de 30 por minuto que os outros eventos sem autenticação dividem.
   */
  private async limitarInicioPorIp(org: string, ip: string | null | undefined): Promise<void> {
    const { excedido, contagem, retryAfterSeconds } = await this.limites.contarInicioDoIp(
      ip ?? "desconhecido",
    );
    if (!excedido) return;
    const teto = this.limites.tetoDeInicioPorIp;
    if (contagem === teto + 1 || contagem % teto === 0) {
      this.logger.warn(`auth.cmiam.start_rate_limited requests_in_window=${contagem}`);
      await this.auditoria.registrar(org, "auth.cmiam.start_rate_limited", {
        detalhes: { result: "refused", code: "rate_limited", requests_in_window: contagem },
      });
    }
    throw new CmiamLoginError(429, "rate_limited", retryAfterSeconds);
  }

  private async configuradoOuNull(org: string) {
    try {
      const cfg = this.oidc.config();
      const client = this.oidc.client();
      return cfg && client ? { cfg, client } : null;
    } catch (erro) {
      // A mensagem traz só NOMES de variáveis; a auditoria leva só o código.
      this.logger.error(
        `auth.cmiam.config_invalida: ${erro instanceof Error ? erro.message : "erro"}`,
      );
      await this.auditar(org, "config_invalida");
      return null;
    }
  }

  /**
   * Grava `auth.cmiam.<evento>` em `audit_log`. `detalhes` só leva códigos curtos (regra, motivo):
   * nada que venha do corpo do callback ou da prova. `unauth`: evento que um desconhecido
   * provoca sem autenticar, limitado por janela.
   */
  private auditar(
    org: string,
    evento: string,
    detalhes: Record<string, string | number | boolean | null> = {},
    opcoes: { userId?: string; unauth?: boolean } = {},
  ): Promise<void> {
    return this.auditoria.registrar(org, `auth.cmiam.${evento}`, {
      ...(opcoes.userId
        ? { userId: opcoes.userId, entityTable: "users", entityId: opcoes.userId }
        : {}),
      detalhes: { result: evento === "login" ? "ok" : "refused", ...detalhes },
      limitar: opcoes.unauth ?? false,
    });
  }

  // -------------------------------------------------------------------------------------------
  // callback
  // -------------------------------------------------------------------------------------------

  async concluir(
    corpo: CorpoDoCallback,
    cabecalhoCookie: CabecalhoCookie,
    meta: MetadadosDaRequisicao,
  ): Promise<SessaoEmitida> {
    const org = this.oidc.organizacao();
    if (!org) throw new CmiamLoginError(404, "not_found");
    const configurado = await this.configuradoOuNull(org);
    if (!configurado) {
      this.logger.error("auth.cmiam.config_ausente: callback sem configuração do login único");
      await this.auditar(org, "config_ausente", {}, { unauth: true });
      throw new CmiamLoginError(503, "login_unavailable");
    }
    const { cfg, client } = configurado;

    const { transacao, code } = await this.receberRetorno(org, cfg.issuer, corpo, cabecalhoCookie);

    // Passo 13: UMA chamada, sem repetir o `code` depois de falha.
    let idToken: string;
    try {
      idToken = (await client.exchange(transacao, { code })).id_token;
    } catch (erro) {
      throw await this.erroDoCanal(org, erro);
    }

    let claims: Record<string, unknown>;
    try {
      claims = await client.validateIdToken(idToken, transacao, this.fatosLocais(org));
    } catch (erro) {
      if (erro instanceof ProofError) throw await this.erroDaProva(org, erro);
      throw erro;
    }
    return this.abrirSessaoDaProva(org, claims, meta);
  }

  /**
   * Passos 12 e anteriores à troca: formato do corpo, `iss`, consumo atômico da transação com o
   * cookie, erro de autorização do CMIaM e integração ainda em `managed`. Devolve a transação
   * (já consumida) e o `code` a trocar.
   */
  private async receberRetorno(
    org: string,
    emissor: string,
    corpo: CorpoDoCallback,
    cabecalhoCookie: CabecalhoCookie,
  ): Promise<{ transacao: Transaction; code: string }> {
    // Formato antes de tudo: o corpo chega cru (o ValidationPipe não valida em dev, ver `login`).
    const state = texto(corpo?.state, 43);
    const iss = texto(corpo?.iss, 2048);
    const code = texto(corpo?.code, 2048);
    const erroDoCmiam = texto(corpo?.error, 64);
    if (!state || !BASE64URL_43.test(state))
      await this.recusar(org, 400, "invalid_state", "state_rejected");
    // Passo 12: `iss` ausente ou divergente. Comparação exata com o emissor configurado.
    if (iss !== emissor) await this.recusar(org, 400, "issuer_mismatch", "issuer_mismatch");

    const tx = await this.consumirTransacao(org, state!, lerCookieDaTransacao(cabecalhoCookie));

    // O CMIaM recusou o acesso (`access_denied`) ou outro erro de autorização: nada a trocar.
    if (erroDoCmiam === "access_denied") await this.recusar(org, 403, "access_denied", "refused");
    if (erroDoCmiam) await this.recusar(org, 400, "login_rejected", "authorize_error");
    if (!code) await this.recusar(org, 400, "login_rejected", "code_missing");

    // V19 também confere, mas aqui poupa a chamada ao CMIaM quando a integração já saiu de `managed`.
    if ((await readIntegrationMode(this.db, org)) !== "managed") {
      await this.recusar(org, 403, "integration_not_managed", "integration_not_managed");
    }
    return {
      code: code!,
      transacao: {
        state: state!,
        nonce: tx.nonce,
        verifier: tx.code_verifier,
        challenge: challengeOf(tx.code_verifier),
        createdAt: Math.floor(new Date(tx.created_at).getTime() / 1000),
        promptLogin: tx.prompt === "login",
        acrMfa: false, // SDK 0.6.0: o CMCRM nao pede segundo fator no authorize (comportamento igual ao do 0.4.0)
      },
    };
  }

  /** Prova válida: confere a conta local, sobe a época, abre a sessão e fecha a corrida do back-channel. */
  private async abrirSessaoDaProva(
    org: string,
    claims: Record<string, unknown>,
    meta: MetadadosDaRequisicao,
  ): Promise<SessaoEmitida> {
    const sid = String(claims["sid"]);
    const localUserId = String(claims["local_user_id"]);
    const epoch = Number(claims["identity_epoch"]);
    if (
      sid.length > TAMANHO_MAXIMO_SID ||
      !UUID.test(localUserId) ||
      !Number.isSafeInteger(epoch)
    ) {
      await this.recusar(org, 401, "invalid_proof", "proof_rejected", "FORMAT");
    }

    // V14 já provou `organization_id === boundOrg`; a conta é buscada nessa organização e por `id`.
    const usuario = await withTenant(this.db, { organizationId: org }, (trx) =>
      trx.selectFrom("users").select("id").where("id", "=", localUserId).executeTakeFirst(),
    );
    if (!usuario) await this.recusar(org, 403, "local_account_missing", "local_account_missing");

    // Porta do primeiro administrador aberta (contrato 2B §2): só entra a pessoa reservada, e já
    // administradora. O gatilho de `user_sessions` confere de novo e fecha a porta.
    if (!(await this.podeEntrarComPortaAberta(org, localUserId))) {
      await this.recusar(org, 403, "access_denied", "first_admin_pending", undefined, localUserId);
    }

    // V16: `last_known_epoch` sobe ao aceitar uma prova válida.
    await withTenant(this.db, { organizationId: org }, (trx) =>
      trx
        .updateTable("iam_account_link")
        .set({
          last_known_epoch: sql<string>`greatest(coalesce(last_known_epoch, 0), ${epoch})`,
          // Origem que a tela de Usuários mostra: onde a senha é conferida (CMIaM ou diretório).
          ...(claims["auth_source"] === "cmiam" || claims["auth_source"] === "directory"
            ? { auth_source: claims["auth_source"] }
            : {}),
        })
        .where("organization_id", "=", org)
        .where("local_user_id", "=", localUserId)
        .execute(),
    );

    let sessao: SessaoEmitida;
    try {
      sessao = await this.auth.abrirSessaoCmiam(localUserId, org, sid, meta);
    } catch (erro) {
      // Conta inativa ou removida: a mesma recusa do login local, com `metodo: cmiam` no log.
      if (erro instanceof UnauthorizedException)
        await this.recusar(
          org,
          401,
          "account_inactive",
          "account_inactive",
          undefined,
          localUserId,
        );
      throw erro;
    }

    // Corrida (doc 01 §8 passo 7): o `backchannel-logout` pode ter chegado entre a prova e a sessão.
    if (await this.sidEncerrado(org, sid)) {
      await this.auth.revogarPorCmiamSid(org, sid);
      await this.recusar(org, 401, "session_revoked", "session_revoked", "RACE", localUserId);
    }
    this.logger.log(`auth.cmiam.login org=${org} local_user_id=${localUserId}`);
    await this.auditar(org, "login", { method: "cmiam" }, { userId: localUserId });
    return sessao;
  }

  // -------------------------------------------------------------------------------------------
  // Peças
  // -------------------------------------------------------------------------------------------

  /**
   * Consome a transação de forma ATÔMICA, só se o cookie confere (`delete ... returning`): uma
   * segunda tentativa, ou uma sem o cookie certo, não acha linha. Quando não acha, uma leitura
   * separada só decide QUAL erro dar (`browser_mismatch` se o `state` existe, `invalid_state` se
   * não): a linha de quem não tem o cookie NÃO é gasta, então um terceiro que viu o `state` não
   * derruba o login do dono.
   */
  private async consumirTransacao(org: string, state: string, binding: string | null) {
    const hashDoState = sha256(state);
    const consumida =
      binding === null
        ? undefined
        : await withTenant(this.db, { organizationId: org }, (trx) =>
            trx
              .deleteFrom("iam_login_tx")
              .where("organization_id", "=", org)
              .where("state_sha256", "=", hashDoState)
              .where("browser_binding_sha256", "=", sha256(binding))
              .where(sql<boolean>`expires_at > now()`)
              .returning(["nonce", "code_verifier", "prompt", "created_at"])
              .executeTakeFirst(),
          );
    if (consumida) return consumida;

    const existe = await withTenant(this.db, { organizationId: org }, (trx) =>
      trx
        .selectFrom("iam_login_tx")
        .select("state_sha256")
        .where("organization_id", "=", org)
        .where("state_sha256", "=", hashDoState)
        .where(sql<boolean>`expires_at > now()`)
        .executeTakeFirst(),
    );
    if (existe) await this.recusar(org, 400, "browser_mismatch", "browser_mismatch");
    return this.recusar(org, 400, "invalid_state", "state_rejected");
  }

  /** Os fatos locais de V15, V16, V18, V19 e do vínculo. Sem MFA no CMCRM, V18 não se aplica. */
  private fatosLocais(org: string): LocalFacts {
    return {
      isEndedSid: (sid) => this.sidEncerrado(org, sid),
      lastKnownEpoch: async (localUserId) => {
        if (!UUID.test(localUserId)) return 0;
        const linha = await withTenant(this.db, { organizationId: org }, (trx) =>
          trx
            .selectFrom("iam_account_link")
            .select("last_known_epoch")
            .where("organization_id", "=", org)
            .where("local_user_id", "=", localUserId)
            .executeTakeFirst(),
        );
        return linha?.last_known_epoch ? Number(linha.last_known_epoch) : 0;
      },
      integrationMode: () => readIntegrationMode(this.db, org),
      link: async (localUserId): Promise<LinkRow | null> => {
        // `local_user_id` da prova ainda não foi conferido: fora do formato de UUID não há vínculo.
        if (!UUID.test(localUserId)) return null;
        const linha = await withTenant(this.db, { organizationId: org }, (trx) =>
          trx
            .selectFrom("iam_account_link")
            .select(["status", "external_id", "local_user_id"])
            .where("organization_id", "=", org)
            .where("local_user_id", "=", localUserId)
            .executeTakeFirst(),
        );
        return linha ?? null;
      },
    };
  }

  /**
   * `iam_ended_sid` (M3-2, migration 0126) — a lista dos `sid` centrais já encerrados. Falha FECHADA:
   * qualquer erro de leitura sobe (500) e a sessão recém-criada não é entregue; tolerar tabela
   * ausente tratava "não sei" como "não encerrado".
   */
  private async sidEncerrado(org: string, sid: string): Promise<boolean> {
    const resultado = await withTenant(this.db, { organizationId: org }, (trx) =>
      sql<{ um: number }>`
        select 1 as um from iam_ended_sid where organization_id = ${org} and sid = ${sid} limit 1
      `.execute(trx),
    );
    return resultado.rows.length > 0;
  }

  /** Falha do canal privado (doc 01 §10): TLS/pino, prazo, recusa do CMIaM. */
  private async erroDoCanal(org: string, erro: unknown): Promise<CmiamLoginError> {
    if (erro instanceof TokenError) {
      if (erro.error === "invalid_client") {
        this.logger.error("auth.cmiam.client_auth_failed: o CMIaM recusou a asserção do cliente");
        await this.auditar(org, "client_auth_failed", {}, { unauth: true });
        return new CmiamLoginError(502, "client_auth_failed");
      }
      if (erro.status >= 500) {
        await this.auditar(org, "cmiam_unavailable", { status: erro.status }, { unauth: true });
        return new CmiamLoginError(502, "cmiam_unavailable");
      }
      this.logger.warn(`auth.cmiam.grant_rejected: ${erro.error}`);
      await this.auditar(org, "grant_rejected", { code: erro.error }, { unauth: true });
      return new CmiamLoginError(400, "login_rejected");
    }
    if (isTlsRejection(erro)) {
      this.logger.error("auth.cmiam.tls_rejected: TLS ou pino SPKI recusado no canal privado");
      await this.auditar(org, "tls_rejected", {}, { unauth: true });
      return new CmiamLoginError(502, "cmiam_integrity");
    }
    const nome = erro instanceof Error ? erro.name : "";
    if (nome === "TimeoutError" || nome === "AbortError") {
      this.logger.warn("auth.cmiam.token_timeout");
      await this.auditar(org, "token_timeout", {}, { unauth: true });
      return new CmiamLoginError(503, "cmiam_timeout");
    }
    this.logger.warn(`auth.cmiam.cmiam_unreachable: ${nome || "erro"}`);
    await this.auditar(org, "cmiam_unreachable", { error: nome || "erro" }, { unauth: true });
    return new CmiamLoginError(503, "cmiam_unreachable");
  }

  /** Mapa do doc 01 §10 para o `ProofError` do SDK. O texto da recusa nunca repete a prova. */
  private async erroDaProva(org: string, erro: ProofError): Promise<CmiamLoginError> {
    const registrar = async (evento: string) => {
      this.logger.warn(`auth.cmiam.${evento} rule=${erro.rule} code=${erro.code}`);
      await this.auditar(org, evento, { rule: erro.rule, code: erro.code }, { unauth: true });
    };
    switch (erro.code) {
      case "clock_skew":
        await registrar("clock_skew");
        return new CmiamLoginError(401, "clock_skew");
      case "session_revoked":
        await registrar("session_revoked");
        return new CmiamLoginError(401, "session_revoked");
      case "stale_identity":
        await registrar("stale_identity");
        return new CmiamLoginError(409, "stale_identity");
      case "mfa_required":
        await registrar("mfa_required");
        return new CmiamLoginError(403, "mfa_required");
      case "integration_not_managed":
        await registrar("integration_not_managed");
        return new CmiamLoginError(403, "integration_not_managed");
      case "link_unprovisioned":
        await registrar("link_unprovisioned");
        return new CmiamLoginError(403, "link_unprovisioned");
      case "link_conflict":
        await registrar("link_conflict");
        return new CmiamLoginError(403, "link_conflict");
      default:
        await registrar("proof_rejected");
        return new CmiamLoginError(401, "invalid_proof");
    }
  }

  private async recusar(
    org: string,
    status: number,
    codigo: string,
    evento: string,
    detalhe?: string,
    userId?: string,
  ): Promise<never> {
    const regra = detalhe ? ` rule=${detalhe}` : "";
    this.logger.warn(`auth.cmiam.${evento}${regra}`);
    await this.auditar(
      org,
      evento,
      { code: codigo, ...(detalhe ? { rule: detalhe } : {}) },
      { unauth: true, ...(userId ? { userId } : {}) },
    );
    throw new CmiamLoginError(status, codigo);
  }
}

function texto(valor: unknown, max: number): string | null {
  return typeof valor === "string" && valor.length > 0 && valor.length <= max ? valor : null;
}
