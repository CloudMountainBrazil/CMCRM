import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";
import { withAuth, withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AuditEventService } from "../audit/audit-event.service.js";
import {
  lerEstadoDeContaGerida,
  mestreDesligadoSemJanela,
  MOTIVO_SESSAO_ANTERIOR_AO_MODO_GERIDO,
  revogarSessoesLocaisDeContasGeridas,
} from "../cmiam-integration/managed-account.js";
import {
  AUTH_METHOD_CONTINGENCY,
  CmiamContingencyService,
  type ResultadoDaContingencia,
  type SegundoFatorDoLogin,
  type TentativaDeContingencia,
} from "../cmiam-contingency/contingency.service.js";
import { AUTH_METHOD_GRANT } from "../cmiam-contingency/contingency-grants.js";
import { organizacaoLigada } from "../cmiam-login/cmiam-login.config.js";
import { PasswordPolicyService } from "../password-policy/password-policy.service.js";
import {
  mensagemDeViolacao,
  senhaExpirada,
  violacoesDaPolitica,
} from "../password-policy/password-policy.core.js";
import { RateLimitCountersService } from "./rate-limit-counters.service.js";
import { comparePasswords, hashPassword } from "./password-hash.js";
import {
  MENSAGEM_PROVISORIA_SEM_VALOR,
  fimDaProvisoria,
  provisoriaVencida,
} from "./senha-provisoria.js";
import { contaDesativada } from "./conta-desativada.js";
import { SessionRevocationCache } from "./session-revocation-cache.service.js";
import { SessionTokenService } from "./session-token.service.js";

/**
 * F4 do doc 17 (01/09/2026) — A AUTENTICAÇÃO DO CMCRM, DENTRO DO CMCRM.
 *
 * Até aqui este produto não tinha nada disto: nasceu com Keycloak (`Gate F, Fase 0`), e login,
 * senha, sessão e revogação eram do realm. Este serviço é a construção que substitui aquilo.
 *
 * ## O ponto delicado desta fase não é o login — é descobrir o tenant
 *
 * O login recebe um e-mail e uma senha. `users` tem RLS forçada por organização, e a organização
 * é justamente o que a consulta precisa DESCOBRIR. `withAuth()` (migration 0084) é a janela para
 * isso, e este arquivo é o ÚNICO que a usa: `candidatosPorEmail` é o call site, protegido pelo
 * teste de allowlist `test/unit/with-auth-allowlist.spec.ts`. Do primeiro instante em que a
 * organização é conhecida em diante, tudo volta a passar por `withTenant()`.
 *
 * ## Duas contas com o mesmo e-mail
 *
 * O modelo permite (a unicidade em `users` é `organization_id + email`), mesmo que o convite já
 * recuse cadastrar um e-mail que existe em outra organização. Quando acontece, a senha é
 * comparada contra TODAS as candidatas e o login só passa se exatamente UMA bater. Se duas
 * baterem, a resposta é a mesma recusa genérica e o motivo real vai para o log — escolher uma
 * seria decidir por conta própria em qual organização a pessoa entrou.
 */

/**
 * O custo constante do login deixou de morar aqui na F6: quem o paga é `comparePasswords`, que
 * roda o MESMO scrypt quando não há hash para comparar. A constante local que existia neste
 * arquivo cobria só um dos três casos ("e-mail não existe"); os outros dois — conta com
 * `password_hash` nulo e hash em formato desconhecido — chamavam a função com um hash nulo e
 * recebiam `false` na hora, com o relógio contando a diferença. Ver `password-hash.ts`.
 */

const MOTIVOS_DE_REVOGACAO = {
  logout: "logout",
  rotacao: "rotacao",
  trocaDeSenha: "troca-de-senha",
  desativacao: "desativacao",
  reusoDetectado: "reuso-detectado",
  /** `backchannel-logout` do CMIaM: a sessão central acabou (M2-1). */
  logoutCentral: "logout-central",
  /** Sessão do mestre aberta pela janela de emergência, renovada depois de ela fechar (M3-1). */
  janelaEncerrada: "janela-de-emergencia-encerrada",
  /** Sessão de contingência que tentou renovar com o verificador já fechado (C-2a). */
  contingenciaEncerrada: "contingencia-encerrada",
  /** P06 respondeu `revoke_session` para o login de contingência que abriu a sessão (C-3). */
  reconciliacaoCmiam: "reconciliacao-cmiam",
  /** Sessão nascida de liberação temporária: não renova, e o retorno ao normal a derruba (F4, C6). */
  liberacaoEncerrada: "liberacao-encerrada",
  /** Sessão aberta por senha provisória que não foi trocada dentro do prazo. */
  provisoriaVencida: "senha-provisoria-vencida",
} as const;

/** Estados terminais/suspensos — os mesmos que `JwtAuthGuard` já barrava (migration 0037). */
const STATUS_BLOQUEADOS = new Set(["inativo", "removido"]);

export interface UsuarioAutenticavel {
  id: string;
  organization_id: string;
  email: string;
  name: string;
  role: string;
  status: string;
  password_hash: string | null;
  password_changed_at: Date | null;
  must_change_password: boolean;
}

export interface SessaoEmitida {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  mustChangePassword: boolean;
  user: { id: string; email: string; name: string; role: string; organizationId: string };
}

type SessaoDeContingencia = Extract<ResultadoDaContingencia, { ok: true }>;

export interface MetadadosDaRequisicao {
  userAgent?: string | null;
  ip?: string | null;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(SessionTokenService) private readonly tokens: SessionTokenService,
    @Inject(PasswordPolicyService) private readonly politicas: PasswordPolicyService,
    @Inject(SessionRevocationCache) private readonly revocationCache: SessionRevocationCache,
    @Inject(CmiamContingencyService) private readonly contingencia: CmiamContingencyService,
    @Inject(AuditEventService) private readonly auditoria: AuditEventService,
    @Inject(RateLimitCountersService) private readonly contadores: RateLimitCountersService,
  ) {}

  /**
   * AUD5 — trilha explícita do login LOCAL (o SSO já grava `auth.cmiam.*`). Só identificadores e
   * códigos: nunca senha, token, hash nem corpo. Falha de gravação vai ao log e não derruba o login.
   */
  private auditar(
    organizationId: string,
    action: string,
    usuarioId: string,
    detalhes: Record<string, string | number | boolean | null | undefined>,
    ator: string | null = usuarioId,
  ): Promise<void> {
    return this.auditoria.registrar(
      { organizationId, actorUserId: ator },
      { action, entityTable: "users", entityId: usuarioId, detalhes },
    );
  }

  // ---------------------------------------------------------------------------------------
  // Login
  // ---------------------------------------------------------------------------------------

  async login(
    email: string,
    senha: string,
    meta: MetadadosDaRequisicao = {},
    segundoFator: SegundoFatorDoLogin = {},
  ): Promise<SessaoEmitida> {
    // Nada aqui confia no formato do que chegou, e o motivo é medido: o `ValidationPipe` global
    // só valida um DTO quando o `design:paramtypes` existe, e o runtime de DESENVOLVIMENTO
    // (`tsx`/esbuild) não emite esse metadado — o mesmo achado da Fase 0 que obriga `@Inject()`
    // explícito em todo construtor. Resultado: em dev o corpo chega cru. Um POST com o campo
    // errado (`password` em vez de `senha`) devolvia **500** nesta rota, enquanto o mesmo corpo
    // com um e-mail existente devolvia 401 — e a diferença de status enumera contas.
    const senhaInformada = typeof senha === "string" ? senha : "";
    const normalizado = typeof email === "string" ? email.trim().toLowerCase() : "";
    const candidatos = normalizado ? await this.candidatosPorEmail(normalizado) : [];

    // CMIaM (C-2a): quem entrou pelo verificador de contingência, por id da conta.
    const porContingencia = new Map<string, SessaoDeContingencia>();
    const conferidos = await this.conferirSenha(
      candidatos,
      senhaInformada,
      { identificador: normalizado, ip: meta.ip ?? null },
      porContingencia,
      segundoFator,
    );

    // Os QUATRO casos chegam aqui iguais — e-mail inexistente, conta com `password_hash` nulo,
    // conta gerida pelo CMIaM e senha errada: mesmo status, mesma frase, mesmo custo.
    if (conferidos.length === 0) {
      // CRM-D (S-CRM-05): a falha conta na conta (hash do e-mail digitado, exista ou não) e no IP.
      await this.contadores.registrarFalhaDeLogin(normalizado, meta.ip);
      // Só há linha quando o e-mail existe (o tenant é conhecido); e-mail desconhecido não tem
      // organização onde gravar — fica no limitador de tentativas e no log, não no ledger.
      for (const c of candidatos) {
        await this.auditar(
          c.organization_id,
          "auth.local.login_failed",
          c.id,
          { motivo: "credencial_invalida", ip: meta.ip ?? null },
          null,
        );
      }
      throw new UnauthorizedException("e-mail ou senha inválidos");
    }
    if (conferidos.length > 1) {
      await this.contadores.registrarFalhaDeLogin(normalizado, meta.ip);
      this.logger.error(
        `login ambíguo: ${conferidos.length} contas com o mesmo e-mail e a mesma senha em organizações diferentes (${conferidos.map((c) => c.organization_id).join(", ")})`,
      );
      throw new UnauthorizedException("e-mail ou senha inválidos");
    }

    const usuario = conferidos[0]!;
    // Senha certa zera as falhas da CONTA (o IP segue contando as que já provocou).
    await this.contadores.zerarContaDeLogin(normalizado);
    const contingencia = porContingencia.get(usuario.id);
    if (contingencia) {
      // `conferir` já exigiu conta ativa; a sessão nasce limitada e marcada (doc 02 §11).
      const sessao = await this.abrirSessao(usuario, meta, null, contingencia.sessaoAte, {
        authMethod: contingencia.metodo === "grant" ? AUTH_METHOD_GRANT : AUTH_METHOD_CONTINGENCY,
        contingencyEventId: contingencia.eventId,
      });
      await this.auditar(usuario.organization_id, "auth.local.login", usuario.id, {
        metodo: contingencia.metodo === "grant" ? "liberacao" : "contingencia",
        ip: meta.ip ?? null,
      });
      return sessao;
    }
    if (STATUS_BLOQUEADOS.has(usuario.status)) {
      // Só chega aqui quem ACERTOU a senha, então dizer o motivo não conta nada a um estranho —
      // e dizer "senha inválida" a quem digitou a senha certa manda a pessoa procurar o problema
      // no lugar errado.
      await this.auditar(
        usuario.organization_id,
        "auth.local.login_failed",
        usuario.id,
        { motivo: "conta_desativada", ip: meta.ip ?? null },
        null,
      );
      throw contaDesativada();
    }

    // CMIaM (M3-1): o mestre que entra pela janela de emergência vale só até o fim dela.
    const estado = await lerEstadoDeContaGerida(this.db, usuario.organization_id, usuario.id);
    let limite = estado.gerida && estado.janelaDeEmergenciaAberta ? estado.janelaAte : null;

    // Senha provisória: dentro do prazo e uma vez só. A sessão dela não passa do prazo.
    if (usuario.must_change_password && !estado.gerida) {
      const vencida = provisoriaVencida(usuario.password_changed_at);
      if (vencida || !(await this.consumirProvisoria(usuario))) {
        await this.auditar(
          usuario.organization_id,
          "auth.local.login_failed",
          usuario.id,
          {
            motivo: vencida ? "senha_provisoria_vencida" : "senha_provisoria_usada",
            ip: meta.ip ?? null,
          },
          null,
        );
        throw new UnauthorizedException(MENSAGEM_PROVISORIA_SEM_VALOR);
      }
      limite = fimDaProvisoria(usuario.password_changed_at);
    }

    const sessao = await this.abrirSessao(usuario, meta, null, limite);
    await this.auditar(usuario.organization_id, "auth.local.login", usuario.id, {
      metodo: "senha",
      ip: meta.ip ?? null,
    });
    return sessao;
  }

  /**
   * Marca a provisória como usada. `false` = outra entrada já a usou, ou a senha mudou entre a
   * conferência e a marca. O `update` condicional é o que impede duas entradas simultâneas.
   */
  private async consumirProvisoria(usuario: UsuarioAutenticavel): Promise<boolean> {
    const marcada = await withTenant(
      this.db,
      { organizationId: usuario.organization_id, actorUserId: usuario.id },
      (trx) =>
        trx
          .updateTable("users")
          .set({ provisional_used_at: new Date().toISOString() })
          .where("id", "=", usuario.id)
          .where("must_change_password", "=", true)
          .where("provisional_used_at", "is", null)
          .where("password_hash", "=", usuario.password_hash)
          .returning("id")
          .executeTakeFirst(),
    );
    return marcada !== undefined;
  }

  /** Candidatos cuja senha local confere. Sem candidato, paga o scrypt do mesmo jeito. */
  private async conferirSenha(
    candidatos: UsuarioAutenticavel[],
    senhaInformada: string,
    origem: { identificador: string; ip: string | null },
    porContingencia: Map<string, SessaoDeContingencia>,
    segundoFator: SegundoFatorDoLogin = {},
  ): Promise<UsuarioAutenticavel[]> {
    // CMIaM (C-2a): com o verificador de contingência aberto, as TRÊS saídas de uma senha que não
    // entra — e-mail inexistente, conta local, conta gerida — passam pela MESMA tentativa: uma
    // contagem do IP, a mesma espera por (identificador, IP) e o mesmo custo (um scrypt). A
    // organização ligada entra sempre, exista ou não candidato nela, para o IP contar igual nas três.
    const ligada = organizacaoLigada();
    const organizacoes = candidatos.map((c) => c.organization_id);
    if (ligada) organizacoes.push(ligada);
    const tentativa = origem.identificador
      ? await this.contingencia.abrir(organizacoes, origem.identificador, origem.ip)
      : null;

    const conferidos = await this.conferirCandidatos(
      candidatos,
      senhaInformada,
      tentativa,
      porContingencia,
      segundoFator,
    );
    if (tentativa) {
      if (conferidos.length > 0) await this.contingencia.registrarAcerto(tentativa);
      else await this.contingencia.registrarFalha(tentativa);
    }
    return conferidos;
  }

  private async conferirCandidatos(
    candidatos: UsuarioAutenticavel[],
    senhaInformada: string,
    tentativa: TentativaDeContingencia | null,
    porContingencia: Map<string, SessaoDeContingencia>,
    segundoFator: SegundoFatorDoLogin = {},
  ): Promise<UsuarioAutenticavel[]> {
    if (candidatos.length === 0) {
      // Sem candidato não há o que comparar, mas o scrypt é pago do mesmo jeito (alvo falso dentro
      // de `comparePasswords`): o relógio não pode responder o que a mensagem se recusa a
      // responder.
      await comparePasswords(senhaInformada, null);
      return [];
    }
    const conferidos: UsuarioAutenticavel[] = [];
    for (const candidato of candidatos) {
      // CMIaM (M2-1): conta gerida não entra com senha local. Em vez de recusar antes, compara
      // contra `null` — o MESMO caminho (e o mesmo scrypt) de "conta sem hash" —, então o corpo,
      // o status e o relógio são os de uma senha errada. A exceção é o mestre com a janela de
      // emergência aberta.
      if (await this.loginLocalRecusado(candidato)) {
        // CMIaM (C-2a): com o verificador de contingência ABERTO (decidido pelo estado da ligação),
        // o servidor confere o verificador R17 da conta gerida em vez de recusar. Fechado, é o
        // "compara contra null" de sempre: mesmo scrypt, mesma recusa de uma senha errada.
        const c = await this.contingencia.conferir(
          candidato,
          tentativa,
          senhaInformada,
          segundoFator,
        );
        if (c.aberta && c.ok) {
          porContingencia.set(candidato.id, c);
          conferidos.push(candidato);
        } else if (!c.aberta) {
          await comparePasswords(senhaInformada, null);
        }
        continue;
      }
      if (await comparePasswords(senhaInformada, candidato.password_hash)) {
        conferidos.push(candidato);
      }
    }
    return conferidos;
  }

  /**
   * Conta gerida pelo CMIaM (organização `managed` + vínculo ativo) não usa a senha local. O mestre
   * só passa enquanto a janela de emergência (`cmiam-integration emergency-window`) está aberta.
   * Fora de `managed` só é `true` para o mestre desligado no CMIaM (R06), sem a janela. Em `local`
   * sem integração — o padrão — é sempre `false`. Erro de leitura propaga (login falha fechado).
   */
  private async loginLocalRecusado(candidato: UsuarioAutenticavel): Promise<boolean> {
    const estado = await lerEstadoDeContaGerida(this.db, candidato.organization_id, candidato.id);
    if (estado.gerida) return !estado.janelaDeEmergenciaAberta;
    return mestreDesligadoSemJanela(this.db, candidato.organization_id, candidato.id);
  }

  /** Contas com este e-mail, para a recuperação de senha (R1-06). */
  contasPorEmail(email: string): Promise<UsuarioAutenticavel[]> {
    return this.candidatosPorEmail(email);
  }

  /**
   * O ÚNICO uso de `withAuth()` no sistema inteiro (ver o comentário da função em
   * `packages/db/src/tenant-context.ts` e o teste de allowlist). Colunas nominais: nada além do
   * que o login precisa comparar sai desta janela.
   */
  private async candidatosPorEmail(email: string): Promise<UsuarioAutenticavel[]> {
    const linhas = await withAuth(this.db, (trx) =>
      trx
        .selectFrom("users")
        .select([
          "id",
          "organization_id",
          "email",
          "name",
          "role",
          "status",
          "password_hash",
          "password_changed_at",
          "must_change_password",
        ])
        // O índice único users_email_lower_key (0133) também cobre os cadastros antigos.
        .where(sql`lower(email)`, "=", email.trim().toLowerCase())
        .where("status", "!=", "removido")
        .execute(),
    );
    return linhas as UsuarioAutenticavel[];
  }

  /**
   * Este e-mail já tem conta em ALGUMA outra organização desta instalação?
   *
   * Mora aqui, e não em `users-teams`, por uma razão de contenção: responder exige a mesma janela
   * `withAuth()` do login, e o desenho desta fase é que essa janela tenha um dono só. O convite
   * (`UsersTeamsService.inviteUser`) pergunta; ele não abre a janela.
   *
   * Devolve só um booleano de propósito — quem pergunta precisa saber se pode cadastrar, não em
   * qual organização o e-mail já está.
   */
  async emailJaUsadoEmOutraOrganizacao(email: string, organizationId: string): Promise<boolean> {
    const candidatos = await this.candidatosPorEmail(email.trim().toLowerCase());
    return candidatos.some((c) => c.organization_id !== organizationId);
  }

  /**
   * F4 do CMIaM (R02/R03) — este e-mail já pertence a ALGUÉM na instalação? Compara por
   * `lower(email)` em TODAS as organizações (a unicidade da tabela é por igualdade exata dentro da
   * organização, então `Ana@x` e `ana@x` conviveriam) e também em `platform_operators`, porque esse
   * papel é ligado por e-mail e entraria no token de uma conta nova. `ignorarUserId` tira a própria
   * conta de quem troca de e-mail. Devolve só um booleano, pelo mesmo motivo de
   * `emailJaUsadoEmOutraOrganizacao`: quem pergunta não descobre se o dono é deste tenant, de outro
   * ou um operador — a resposta de R02/R03 é a mesma nos três casos (doc 03, R02).
   *
   * Roda NA TRANSAÇÃO de quem pergunta (SEC-1, achado 1), depois da trava `lockEmail`.
   * `apenasForaDaOrganizacao` é o convite local: só conta conta de OUTRA organização.
   */
  async emailEmUsoNaInstalacao(
    trx: Transaction<Database>,
    email: string,
    opcoes: { ignorarUserId?: string; apenasForaDaOrganizacao?: string } = {},
  ): Promise<boolean> {
    const normalizado = email.trim().toLowerCase();
    // Na transação de quem chama (que já segura uma conexão do pool): abrir `withAuth()` aqui pediria
    // uma SEGUNDA conexão por pedido, e com o pool inteiro preso em pedidos assim ninguém a obtém.
    // A janela de leitura entre organizações vale só para esta consulta e é fechada logo depois.
    await sql`select set_config('app.is_authenticating', 'true', true)`.execute(trx);
    let consulta = trx
      .selectFrom("users")
      .select("id")
      .where(sql`lower(email)`, "=", normalizado);
    if (opcoes.ignorarUserId) consulta = consulta.where("id", "!=", opcoes.ignorarUserId);
    if (opcoes.apenasForaDaOrganizacao) {
      consulta = consulta.where("organization_id", "!=", opcoes.apenasForaDaOrganizacao);
    }
    const usuario = await consulta.limit(1).executeTakeFirst();
    await sql`select set_config('app.is_authenticating', 'false', true)`.execute(trx);
    if (usuario) return true;
    if (opcoes.apenasForaDaOrganizacao) return false;
    const operador = await trx
      .selectFrom("platform_operators")
      .select("email")
      .where("email", "=", normalizado)
      .executeTakeFirst();
    return operador !== undefined;
  }

  // ---------------------------------------------------------------------------------------
  // Sessão: abrir, renovar, encerrar
  // ---------------------------------------------------------------------------------------

  private async abrirSessao(
    usuario: UsuarioAutenticavel,
    meta: MetadadosDaRequisicao,
    cmiamSid: string | null = null,
    expiraAte: Date | null = null,
    contingencia: { authMethod: string; contingencyEventId: string | null } | null = null,
  ): Promise<SessaoEmitida> {
    const refreshToken = randomBytes(32).toString("base64url");
    const sessao = await this.db
      .insertInto("user_sessions")
      .values({
        organization_id: usuario.organization_id,
        user_id: usuario.id,
        refresh_token_hash: hashDoRefresh(refreshToken),
        expires_at: this.vencimentoDoRefresh(expiraAte),
        user_agent: meta.userAgent ?? null,
        ip: meta.ip ?? null,
        cmiam_sid: cmiamSid,
        auth_method: contingencia?.authMethod ?? null,
        contingency_event_id: contingencia?.contingencyEventId ?? null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await this.registrarUltimoAcesso(usuario);

    return this.emitirResposta(usuario, sessao.id, refreshToken);
  }

  /**
   * Último acesso (0170): só login novo passa aqui; a renovação da sessão não conta. É dado de
   * tela: se a gravação falhar, o login (inclusive o de contingência) segue.
   */
  private async registrarUltimoAcesso(usuario: UsuarioAutenticavel): Promise<void> {
    try {
      await withTenant(this.db, { organizationId: usuario.organization_id }, (trx) =>
        trx
          .updateTable("iam_account_link")
          .set({ last_login_at: new Date().toISOString() })
          .where("local_user_id", "=", usuario.id)
          .where("status", "=", "active")
          .execute(),
      );
    } catch {
      console.warn(`auth: último acesso não gravado (usuário ${usuario.id})`);
    }
  }

  /**
   * Sessão local para quem acabou de provar a identidade no CMIaM (OIDC `callback`, doc 01 §7.1).
   *
   * O usuário é buscado por `id` E organização: linha ausente é RECUSA. `JwtAuthGuard` aceitaria um
   * token sem linha em `users`, então a conferência mora aqui. O JWT local leva `sid` = id da
   * linha de `user_sessions` criada agora — NUNCA o `sid` central, que `sessaoRevogada` trataria
   * como sessão inexistente (= revogada) e derrubaria todo mundo. O `sid` central só é gravado em
   * `user_sessions.cmiam_sid`, para o `backchannel-logout` achar a sessão.
   *
   * Não verifica vínculo nem modo: quem chama (o `callback`) já resolveu a conta pelo vínculo.
   */
  async abrirSessaoCmiam(
    userId: string,
    organizationId: string,
    cmiamSid: string,
    meta: MetadadosDaRequisicao = {},
  ): Promise<SessaoEmitida> {
    if (typeof cmiamSid !== "string" || cmiamSid.length === 0) {
      throw new UnauthorizedException("sessão inválida");
    }
    const usuario = await this.lerUsuario({ organizationId }, userId);
    if (!usuario) throw new UnauthorizedException("sessão inválida");
    if (STATUS_BLOQUEADOS.has(usuario.status)) {
      throw contaDesativada();
    }
    return this.abrirSessao(usuario, meta, cmiamSid);
  }

  private async emitirResposta(
    usuario: UsuarioAutenticavel,
    sessionId: string,
    refreshToken: string,
  ): Promise<SessaoEmitida> {
    const accessToken = await this.tokens.emitir({
      userId: usuario.id,
      organizationId: usuario.organization_id,
      email: usuario.email,
      papeisDeInstalacao: await this.papeisDeInstalacao(usuario.email),
      sessionId,
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: this.tokens.validadeEmSegundos,
      // O MESMO gate de `JwtAuthGuard` e de `GET /session`, respondido também aqui: a resposta do
      // login é um dos três lugares que decidem autenticação, e um deles ficar de fora foi
      // exatamente o buraco que o `GET /me` do PreSales carregou até a F1.
      mustChangePassword: await this.precisaTrocarSenha(
        { organizationId: usuario.organization_id },
        usuario,
      ),
      user: {
        id: usuario.id,
        email: usuario.email,
        name: usuario.name,
        role: usuario.role,
        organizationId: usuario.organization_id,
      },
    };
  }

  /**
   * ROTAÇÃO com detecção de reuso.
   *
   * Cada renovação queima o refresh token e emite outro. Se um token JÁ ROTACIONADO reaparecer, só
   * há duas explicações — ele foi copiado, ou a resposta da rotação anterior se perdeu no caminho
   * — e a segunda não justifica arriscar a primeira: toda sessão daquele usuário cai, e ele entra
   * de novo. Sem isso, um refresh token vazado vale para sempre, porque é o próprio uso que o
   * renova.
   */
  async refresh(refreshToken: string, meta: MetadadosDaRequisicao = {}): Promise<SessaoEmitida> {
    const linha = await this.db
      .selectFrom("user_sessions")
      .select([
        "id",
        "organization_id",
        "user_id",
        "expires_at",
        "revoked_at",
        "revoked_reason",
        "cmiam_sid",
        "auth_method",
        "contingency_event_id",
      ])
      .where("refresh_token_hash", "=", hashDoRefresh(refreshToken))
      .executeTakeFirst();

    if (!linha) throw new UnauthorizedException("sessão inválida");

    if (linha.revoked_at) {
      if (linha.revoked_reason === MOTIVOS_DE_REVOGACAO.rotacao) {
        this.logger.warn(
          `refresh token já rotacionado reapresentado (sessão ${linha.id}) — revogando todas as sessões do usuário`,
        );
        await this.revogarSessoesDoUsuario(linha.user_id, MOTIVOS_DE_REVOGACAO.reusoDetectado);
        await this.auditar(
          linha.organization_id,
          "auth.local.refresh_reuse_detected",
          linha.user_id,
          { sessao: linha.id },
          null,
        );
      }
      if (linha.revoked_reason === MOTIVOS_DE_REVOGACAO.desativacao) throw contaDesativada();
      throw new UnauthorizedException("sessão encerrada");
    }

    if (new Date(linha.expires_at).getTime() <= Date.now()) {
      throw new UnauthorizedException("sessão expirada");
    }

    const usuario = await this.lerUsuario({ organizationId: linha.organization_id }, linha.user_id);
    if (!usuario) throw new UnauthorizedException("sessão inválida");
    if (STATUS_BLOQUEADOS.has(usuario.status)) {
      await this.revogarSessoesDoUsuario(usuario.id, MOTIVOS_DE_REVOGACAO.desativacao);
      throw contaDesativada();
    }

    // CMIaM (M3-1): sessão LOCAL (sem `cmiam_sid`) de conta mestre gerida só existe por causa da
    // janela de emergência. Renovar é possível enquanto ela estiver aberta, e a nova linha não passa
    // do fim dela; com a janela fechada a sessão acaba aqui.
    let expiraAte: Date | null = null;
    if (linha.auth_method === AUTH_METHOD_GRANT) {
      // Sessão nascida de liberação temporária: 1 h e SEM renovação (doc 02 §9).
      await this.revogarSessao(linha.id, MOTIVOS_DE_REVOGACAO.liberacaoEncerrada);
      throw new UnauthorizedException("sessão expirada");
    }
    if (linha.auth_method === AUTH_METHOD_CONTINGENCY) {
      expiraAte = await this.tetoDaSessaoDeContingencia(linha);
    } else if (linha.cmiam_sid === null) {
      const estado = await lerEstadoDeContaGerida(this.db, linha.organization_id, linha.user_id);
      if (estado.gerida && estado.mestre) {
        if (!estado.janelaDeEmergenciaAberta) {
          await this.revogarSessoesDoUsuario(usuario.id, MOTIVOS_DE_REVOGACAO.janelaEncerrada);
          throw new UnauthorizedException("sessão expirada");
        }
        expiraAte = estado.janelaAte;
      } else if (estado.gerida) {
        // Entrada só pelo CMIaM: a senha local é recusada, então a sessão dela não se renova.
        await this.encerrarSessoesLocaisDaContaGerida(linha);
        throw new UnauthorizedException("sessão encerrada");
      }
    }

    // Sessão aberta por senha provisória: renovar não alonga o prazo dela.
    if (usuario.must_change_password && linha.cmiam_sid === null && linha.auth_method === null) {
      const estado = await lerEstadoDeContaGerida(this.db, linha.organization_id, linha.user_id);
      if (!estado.gerida) {
        if (provisoriaVencida(usuario.password_changed_at)) {
          await this.revogarSessao(linha.id, MOTIVOS_DE_REVOGACAO.provisoriaVencida);
          throw new UnauthorizedException(MENSAGEM_PROVISORIA_SEM_VALOR);
        }
        expiraAte = fimDaProvisoria(usuario.password_changed_at);
      }
    }

    const novoRefresh = randomBytes(32).toString("base64url");
    const nova = await this.rotacionarSessao(linha, novoRefresh, expiraAte, meta);
    if (nova === "corrida" || nova === "encerrada") {
      this.revocationCache.marcarRevogado(linha.id);
      if (nova === "encerrada" && linha.cmiam_sid !== null) {
        await this.revogarPorCmiamSid(linha.organization_id, linha.cmiam_sid);
      }
      throw new UnauthorizedException("sessão encerrada");
    }
    // CMCRM-040: a sessão antiga já está revogada no banco acima — sem isto, o access token que
    // ela emitiu continuaria "válido" no cache do guard por até `TTL_VALIDO_MS`.
    this.revocationCache.marcarRevogado(linha.id);

    const emitida = await this.emitirResposta(usuario, nova.id, novoRefresh);
    await this.auditar(usuario.organization_id, "auth.local.refresh", usuario.id, {
      sessao: nova.id,
      sso: linha.cmiam_sid !== null,
      ip: meta.ip ?? null,
    });
    return emitida;
  }

  /**
   * A rotação do refresh, inteira numa transação com o tenant (`iam_ended_sid` tem RLS): só vale se
   * ESTA chamada revogou a linha antiga e o `sid` central dela não foi encerrado. Sem isso, um
   * `backchannel-logout` que chega durante o refresh deixava a sessão nova viva por 30 dias.
   * `"corrida"`: zero linhas revogadas (logout, back-channel ou outro refresh levou a linha antes).
   * `"encerrada"`: o `cmiam_sid` está em `iam_ended_sid`; nada é gravado (o `update` volta com a transação).
   */
  private rotacionarSessao(
    linha: {
      id: string;
      organization_id: string;
      user_id: string;
      cmiam_sid: string | null;
      auth_method: string | null;
      contingency_event_id: string | null;
    },
    novoRefresh: string,
    expiraAte: Date | null,
    meta: MetadadosDaRequisicao,
  ): Promise<{ id: string } | "corrida" | "encerrada"> {
    const agora = new Date().toISOString();
    return withTenant(this.db, { organizationId: linha.organization_id }, async (trx) => {
      const rotacionada = await trx
        .updateTable("user_sessions")
        .set({
          revoked_at: agora,
          revoked_reason: MOTIVOS_DE_REVOGACAO.rotacao,
          last_used_at: agora,
        })
        .where("id", "=", linha.id)
        .where("revoked_at", "is", null)
        .returning("id")
        .executeTakeFirst();
      if (!rotacionada) return "corrida" as const;
      if (linha.cmiam_sid !== null) {
        const encerrado = await trx
          .selectFrom("iam_ended_sid")
          .select("sid")
          .where("organization_id", "=", linha.organization_id)
          .where("sid", "=", linha.cmiam_sid)
          .executeTakeFirst();
        if (encerrado) return "encerrada" as const;
      }
      return trx
        .insertInto("user_sessions")
        .values({
          organization_id: linha.organization_id,
          user_id: linha.user_id,
          refresh_token_hash: hashDoRefresh(novoRefresh),
          expires_at: this.vencimentoDoRefresh(expiraAte),
          user_agent: meta.userAgent ?? null,
          ip: meta.ip ?? null,
          // A sessão renovada continua sendo a mesma sessão central (M2-1).
          cmiam_sid: linha.cmiam_sid,
          auth_method: linha.auth_method,
          contingency_event_id: linha.contingency_event_id,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * CMIaM (C-2a, doc 02 §11): a sessão de contingência só renova enquanto o verificador segue
   * aberto; depois (RECOVERING em diante, ANOMALY) a pessoa prova de novo no CMIaM. O vencimento
   * nunca passa do da linha anterior: a renovação não alonga a sessão limitada.
   */
  private async tetoDaSessaoDeContingencia(linha: {
    id: string;
    organization_id: string;
    expires_at: Date;
  }): Promise<Date> {
    if (!(await this.contingencia.sessaoPodeRenovar(linha.organization_id))) {
      await this.revogarSessao(linha.id, MOTIVOS_DE_REVOGACAO.contingenciaEncerrada);
      throw new UnauthorizedException("sessão expirada");
    }
    return this.contingencia.tetoDaSessao(new Date(linha.expires_at));
  }

  /** Revoga as sessões locais da conta gerida (mesma regra da virada), com registro na trilha. */
  private async encerrarSessoesLocaisDaContaGerida(linha: {
    id: string;
    organization_id: string;
    user_id: string;
  }): Promise<void> {
    const ids = await withTenant(this.db, { organizationId: linha.organization_id }, (trx) =>
      revogarSessoesLocaisDeContasGeridas(trx, linha.organization_id, linha.user_id),
    );
    this.marcarRevogadas(ids);
    await this.auditar(
      linha.organization_id,
      "auth.local.session_revoked_managed",
      linha.user_id,
      { sessao: linha.id, motivo: MOTIVO_SESSAO_ANTERIOR_AO_MODO_GERIDO, sessoes: ids.length },
      null,
    );
  }

  /** Revoga UMA sessão e a tira do cache do guard no ato. */
  private async revogarSessao(sessionId: string, motivo: string): Promise<void> {
    await this.db
      .updateTable("user_sessions")
      .set({ revoked_at: new Date().toISOString(), revoked_reason: motivo })
      .where("id", "=", sessionId)
      .where("revoked_at", "is", null)
      .execute();
    this.revocationCache.marcarRevogado(sessionId);
  }

  /**
   * Sem `deleteFrom`: a linha fica com `revoked_at`, para "esta sessão foi encerrada" ser
   * distinguível de "esta sessão nunca existiu". Idempotente e silencioso — um logout com token
   * desconhecido responde a mesma coisa que um logout de verdade, porque a alternativa seria
   * dizer a um estranho quais tokens existem.
   */
  async logout(refreshToken: string): Promise<void> {
    const agora = new Date().toISOString();
    const revogadas = await this.db
      .updateTable("user_sessions")
      .set({ revoked_at: agora, revoked_reason: MOTIVOS_DE_REVOGACAO.logout })
      .where("refresh_token_hash", "=", hashDoRefresh(refreshToken))
      .where("revoked_at", "is", null)
      .returning(["id", "organization_id", "user_id", "cmiam_sid"])
      .execute();
    // CMCRM-040: invalida AGORA, não só no banco — é o que faz o access token desta sessão
    // parar de ser aceito no mesmo instante do logout, em vez de só quando o cache expirar.
    for (const sessao of revogadas) {
      this.revocationCache.marcarRevogado(sessao.id);
      await this.auditar(sessao.organization_id, "auth.local.logout", sessao.user_id, {
        sessao: sessao.id,
      });
      // Sessão vinda do CMIaM: sair com o acesso vencido também tem de encerrar a central. Quem já
      // saiu por `/auth/cmiam/logout` não chega aqui (a linha está revogada): um aviso só.
      if (!sessao.cmiam_sid) continue;
      try {
        await this.saidaCentral?.(sessao.organization_id, sessao.cmiam_sid);
      } catch (error) {
        // A saída local já aconteceu e não depende disto.
        new Logger("AuthService").error(
          "auth.cmiam.logout: saída central não enfileirada",
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  private saidaCentral?: (organizationId: string, cmiamSid: string) => Promise<void>;

  /** Registrada pelo módulo do CMIaM, que este não importa (a dependência é no outro sentido). */
  registrarSaidaCentral(saida: (organizationId: string, cmiamSid: string) => Promise<void>): void {
    this.saidaCentral = saida;
  }

  /**
   * Corta o acesso de alguém em todas as sessões abertas — o que `detachUserFromOrganization`
   * fazia chamando `logoutUser` no realm. Chamado ao desativar/remover um usuário, ao trocar a
   * senha (as outras sessões caem) e ao detectar reuso de refresh token.
   *
   * `user_sessions` não tem RLS (ver migration 0084), então isto roda fora de `withTenant`; o
   * recorte é o `user_id`, que quem chama já resolveu dentro do tenant.
   */
  /**
   * A-NEW-04: a sessão caiu porque a conta foi desativada? Só é consultada no caminho de recusa
   * (sessão já revogada), nunca em requisição boa. Falha de banco = `false` (cai no 401 genérico).
   */
  async revogadaPorDesativacao(sid: string): Promise<boolean> {
    try {
      const linha = await this.db
        .selectFrom("user_sessions")
        .select(["revoked_reason"])
        .where("id", "=", sid)
        .executeTakeFirst();
      return linha?.revoked_reason === MOTIVOS_DE_REVOGACAO.desativacao;
    } catch {
      return false;
    }
  }

  async revogarSessoesDoUsuario(userId: string, motivo: string, exceto?: string): Promise<void> {
    let consulta = this.db
      .updateTable("user_sessions")
      .set({ revoked_at: new Date().toISOString(), revoked_reason: motivo })
      .where("user_id", "=", userId)
      .where("revoked_at", "is", null);
    if (exceto) consulta = consulta.where("id", "!=", exceto);
    // CMCRM-040: mesmo motivo do `logout()` acima — invalida cada sessão afetada no cache do
    // guard no instante da revogação (convite, redefinição, desativação, reuso de refresh).
    const revogadas = await consulta.returning("id").execute();
    for (const sessao of revogadas) this.revocationCache.marcarRevogado(sessao.id);
  }

  /**
   * `backchannel-logout` do CMIaM: revoga TODAS as sessões locais da organização ligadas a esse
   * `sid` central, pelo mesmo caminho de `revogarSessoesDoUsuario` — `update` com `returning` e
   * invalidação de cada `id` no cache de revogação do guard, no instante da revogação. Idempotente;
   * devolve quantas caíram.
   *
   * A organização entra no filtro: o `sid` é opaco e vem de fora, e a lista `iam_ended_sid` já é por
   * organização. Roda até uma passada vazia (no máximo 3): um `refresh` em curso trava a linha
   * antiga e insere a nova depois do snapshot desta consulta; a passada seguinte já a enxerga.
   */
  async revogarPorCmiamSid(organizationId: string, cmiamSid: string): Promise<number> {
    if (typeof cmiamSid !== "string" || cmiamSid.length === 0) return 0;
    if (typeof organizationId !== "string" || organizationId.length === 0) return 0;
    let total = 0;
    for (let passada = 0; passada < 3; passada++) {
      const revogadas = await this.db
        .updateTable("user_sessions")
        .set({
          revoked_at: new Date().toISOString(),
          revoked_reason: MOTIVOS_DE_REVOGACAO.logoutCentral,
        })
        .where("organization_id", "=", organizationId)
        .where("cmiam_sid", "=", cmiamSid)
        .where("revoked_at", "is", null)
        .returning("id")
        .execute();
      this.marcarRevogadas(revogadas.map((s) => s.id));
      total += revogadas.length;
      if (revogadas.length === 0) break;
    }
    return total;
  }

  /** Tira do cache do guard sessões já revogadas no banco por quem não é o `AuthService` (R15). */
  marcarRevogadas(ids: readonly string[]): void {
    for (const id of ids) this.revocationCache.marcarRevogado(id);
  }

  /**
   * Retorno ao normal (doc 02 §12, passo 1): as sessões nascidas de liberação temporária da
   * organização caem no ato, também no cache de revogação do guard. Devolve quantas caíram.
   */
  async revogarSessoesDeLiberacao(organizationId: string): Promise<number> {
    const revogadas = await this.db
      .updateTable("user_sessions")
      .set({
        revoked_at: new Date().toISOString(),
        revoked_reason: MOTIVOS_DE_REVOGACAO.liberacaoEncerrada,
      })
      .where("organization_id", "=", organizationId)
      .where("auth_method", "=", AUTH_METHOD_GRANT)
      .where("revoked_at", "is", null)
      .returning("id")
      .execute();
    for (const sessao of revogadas) this.revocationCache.marcarRevogado(sessao.id);
    return revogadas.length;
  }

  /**
   * Reconciliação P06 (C-3, doc 02 §12): `revoke_session` derruba a sessão LIMITADA nascida daquele
   * login de contingência — a linha original e todas as renovadas, que herdam `contingency_event_id`
   * —, no ato e no cache de revogação do guard. Só a ligada ao evento: as sessões normais da pessoa
   * não são tocadas (a recusa da pessoa tem o seu caminho, o feed P05). Idempotente; devolve quantas caíram.
   */
  async revogarPorEventoDeContingencia(contingencyEventId: string): Promise<number> {
    if (typeof contingencyEventId !== "string" || contingencyEventId.length === 0) return 0;
    const revogadas = await this.db
      .updateTable("user_sessions")
      .set({
        revoked_at: new Date().toISOString(),
        revoked_reason: MOTIVOS_DE_REVOGACAO.reconciliacaoCmiam,
      })
      .where("contingency_event_id", "=", contingencyEventId)
      .where("revoked_at", "is", null)
      .returning("id")
      .execute();
    for (const sessao of revogadas) this.revocationCache.marcarRevogado(sessao.id);
    return revogadas.length;
  }

  /**
   * Saída global (M3-2): encerra A sessão local identificada pelo `sid` do JWT, no ato — `revoked_at`
   * e o cache de revogação do guard —, e devolve o `cmiam_sid` dela para quem vai avisar o CMIaM.
   * `null` quando a linha não existe ou já estava revogada (o guard já teria recusado).
   */
  async encerrarSessaoLocal(
    sessionId: string,
  ): Promise<{ organizationId: string; cmiamSid: string | null } | null> {
    const linha = await this.db
      .updateTable("user_sessions")
      .set({ revoked_at: new Date().toISOString(), revoked_reason: MOTIVOS_DE_REVOGACAO.logout })
      .where("id", "=", sessionId)
      .where("revoked_at", "is", null)
      .returning(["organization_id", "cmiam_sid"])
      .executeTakeFirst();
    if (!linha) return null;
    this.revocationCache.marcarRevogado(sessionId);
    return { organizationId: linha.organization_id, cmiamSid: linha.cmiam_sid };
  }

  // ---------------------------------------------------------------------------------------
  // O GATE ÚNICO
  // ---------------------------------------------------------------------------------------

  /**
   * `must_change_password` (definido por um administrador) e senha vencida pela validade da
   * política barram a MESMA pessoa, então são a MESMA pergunta. Dois caminhos que barram por
   * motivos diferentes é como um deles ser esquecido numa rota — foi assim que o `GET /me` do
   * PreSales ficou sem gate até a F1, e o `authProvider.login` do CMSaaS até a F2.
   *
   * Neste produto quem pergunta são TRÊS lugares, e os três chamam esta função:
   *   `JwtAuthGuard`      — toda requisição autenticada;
   *   `emitirResposta`    — a resposta do login e a do refresh;
   *   `GET /session`      — que é o `GET /me` daqui, e resolve a sessão por conta própria.
   *
   * (`GET /session` passa pelo `JwtAuthGuard`, então na prática o guard já responde por ele — a
   * diferença em relação aos outros dois produtos é que aqui não existe um caminho de sessão
   * fora do guard. Procurar por um antes de inventar um segundo foi o item 5 desta fase.)
   */
  async precisaTrocarSenha(
    tenantContext: Pick<TenantContext, "organizationId">,
    usuario: {
      id?: string;
      must_change_password: boolean;
      password_changed_at: Date | string | null;
    },
  ): Promise<boolean> {
    const precisa = await this.precisaTrocarSenhaLocal(tenantContext, usuario);
    // CMIaM (M2-1): a senha de uma conta gerida não é do produto — sem isto, `senhaExpirada` prende
    // conta provisionada sem senha (ou com senha antiga) em PASSWORD_CHANGE_REQUIRED, e a troca é
    // recusada. A consulta só roda quando a resposta seria `true`: o caminho comum não paga nada.
    if (precisa && usuario.id) {
      const estado = await lerEstadoDeContaGerida(
        this.db,
        tenantContext.organizationId,
        usuario.id,
      );
      if (estado.gerida) return false;
    }
    return precisa;
  }

  private async precisaTrocarSenhaLocal(
    tenantContext: Pick<TenantContext, "organizationId">,
    usuario: { must_change_password: boolean; password_changed_at: Date | string | null },
  ): Promise<boolean> {
    if (usuario.must_change_password) return true;
    const politica = await this.politicas.lerPolitica({
      organizationId: tenantContext.organizationId,
    });
    return senhaExpirada(politica, usuario.password_changed_at);
  }

  // ---------------------------------------------------------------------------------------
  // Senha: trocar, definir, histórico
  // ---------------------------------------------------------------------------------------

  /**
   * Troca da PRÓPRIA senha — o mesmo caminho serve para a troca voluntária e para a obrigatória
   * (convite, redefinição, senha vencida). Não há tela nem rota separada para "sua senha
   * expirou": o gate devolve o mesmo estado, e o formulário é um só.
   *
   * A senha atual é exigida SEMPRE, inclusive na troca obrigatória: quem chegou até aqui a tem
   * (foi com ela que entrou), e dispensá-la transformaria um access token roubado numa tomada de
   * conta completa.
   */
  async trocarPropriaSenha(
    tenantContext: TenantContext,
    userId: string,
    senhaAtual: string,
    senhaNova: string,
    sessaoAtual?: string,
  ): Promise<void> {
    const usuario = await this.lerUsuario(tenantContext, userId);
    if (!usuario) throw new UnauthorizedException("sessão inválida");
    // CMIaM (M2-1): a senha desta conta é do CMIaM. Vem ANTES da conferência da senha atual: a
    // recusa não depende do que foi digitado, então não revela nada.
    if ((await lerEstadoDeContaGerida(this.db, tenantContext.organizationId, userId)).gerida) {
      throw new HttpException(
        {
          statusCode: HttpStatus.CONFLICT,
          code: "MANAGED_BY_CMIAM",
          message: "A senha desta conta é gerida pelo CMIaM e não pode ser trocada aqui.",
        },
        HttpStatus.CONFLICT,
      );
    }
    if (!(await comparePasswords(senhaAtual, usuario.password_hash))) {
      throw new BadRequestException("a senha atual não confere");
    }
    if (usuario.must_change_password && provisoriaVencida(usuario.password_changed_at)) {
      throw new BadRequestException(MENSAGEM_PROVISORIA_SEM_VALOR);
    }
    if (senhaAtual === senhaNova) {
      throw new BadRequestException("a senha nova é igual à atual");
    }
    await this.definirSenha(tenantContext, usuario, senhaNova, {
      exigirTrocaDepois: false,
      manterSessao: sessaoAtual,
      aceitarConvite: usuario.must_change_password && usuario.status === "convite-pendente",
    });
  }

  /**
   * Grava uma senha nova para alguém — o caminho único por onde TODA senha deste produto passa
   * (troca voluntária, troca obrigatória, convite, redefinição pelo administrador, script do
   * master). Concentrar aqui é o que garante que ninguém grave uma senha sem passar pela
   * política, pelo histórico e pela revogação de sessão.
   *
   * A ordem importa: valida composição, valida reuso, só então grava — e o histórico recebe a
   * senha NOVA (as "últimas N" incluem a que acabou de valer).
   */
  async definirSenha(
    tenantContext: Pick<TenantContext, "organizationId" | "actorUserId">,
    usuario: { id: string; organization_id: string },
    senhaNova: string,
    opcoes: { exigirTrocaDepois: boolean; manterSessao?: string; aceitarConvite?: boolean } = {
      exigirTrocaDepois: false,
    },
  ): Promise<void> {
    await this.recusarSenhaLocalEmContaDoCmiam(tenantContext.organizationId, usuario.id);

    // Mesmo cuidado do login, pelo mesmo motivo: `violacoesDaPolitica` mede o comprimento da
    // senha, e um `undefined` ali seria um 500 no lugar do 400 que a política tem a dizer.
    const nova = typeof senhaNova === "string" ? senhaNova : "";
    const politica = await this.politicas.lerPolitica({
      organizationId: tenantContext.organizationId,
    });

    const violacoes = violacoesDaPolitica(nova, politica);
    if (violacoes.length > 0) throw new BadRequestException(mensagemDeViolacao(violacoes));

    if (await this.senhaJaFoiUsada(tenantContext, usuario.id, nova)) {
      throw new BadRequestException(
        `A senha não pode ser uma das últimas ${politica.historico_de_reuso} já usadas nesta conta.`,
      );
    }

    if (opcoes.exigirTrocaDepois && (await this.eASenhaAtual(tenantContext, usuario.id, nova))) {
      throw new BadRequestException("A senha provisória não pode repetir a senha atual da conta.");
    }

    const hash = await hashPassword(nova);
    const agora = new Date().toISOString();

    // CMCRM-004: faltava propagar `actorUserId` para esta `withTenant()` — a GUC
    // `app.current_actor_user_id` ficava nula e `audit_log_capture_users()` gravava o ator
    // como "Sistema" mesmo quando quem definiu a senha era um org_admin de verdade (convite,
    // redefinição, troca voluntária).
    await withTenant(
      this.db,
      { organizationId: tenantContext.organizationId, actorUserId: tenantContext.actorUserId },
      async (trx) => {
        await trx
          .updateTable("users")
          .set({
            password_hash: hash,
            password_changed_at: agora,
            must_change_password: opcoes.exigirTrocaDepois,
            provisional_used_at: null,
          })
          .where("id", "=", usuario.id)
          .execute();
        await this.registrarNoHistorico(trx, usuario, hash, politica.historico_de_reuso);
        // A própria pessoa criando a primeira senha aceita o convite já aqui, antes do GET
        // /session. Redefinição pelo administrador e conta desativada não ativam nada.
        if (
          opcoes.aceitarConvite &&
          !opcoes.exigirTrocaDepois &&
          tenantContext.actorUserId === usuario.id
        ) {
          await trx
            .updateTable("users")
            .set({ status: "ativo" })
            .where("id", "=", usuario.id)
            .where("status", "=", "convite-pendente")
            .execute();
        }
      },
    );

    // AUD5: troca/definição de senha deixa rastro próprio — `users` já audita o UPDATE, mas
    // `password_history` e as sessões revogadas abaixo não têm trigger. Sem hash, sem senha.
    await this.auditar(
      tenantContext.organizationId,
      "auth.local.password_set",
      usuario.id,
      {
        exigirTrocaDepois: opcoes.exigirTrocaDepois,
        porOutraPessoa:
          tenantContext.actorUserId !== undefined && tenantContext.actorUserId !== usuario.id,
      },
      tenantContext.actorUserId ?? null,
    );

    /**
     * Trocar a senha derruba as outras sessões. É o que a pessoa espera quando troca a senha
     * porque desconfia de alguém — e é o único momento em que este produto sabe que ela quis
     * isso. A sessão que fez a troca sobrevive, senão trocar a senha implicaria entrar de novo
     * em seguida, todas as vezes.
     */
    await this.revogarSessoesDoUsuario(
      usuario.id,
      MOTIVOS_DE_REVOGACAO.trocaDeSenha,
      opcoes.manterSessao,
    );
  }

  /**
   * SEC-1 (verificação A): conta criada por R02 nasce ativa SEM senha, e nenhum caminho local pode
   * dar uma a ela enquanto a integração a administra. `definirSenha` é o caminho único de toda senha
   * (convite, redefinição pelo administrador, troca); a recusa fica aqui para valer para todos eles,
   * inclusive nos modos em que `ManagedModeBlockGuard` não age (`preparing`). Vale para conta SEM
   * `password_hash` com vínculo ativo em `preparing`/`managed`; em `local` e `frozen` a conta volta a
   * ser local e o administrador pode dar a senha que falta.
   */
  private async recusarSenhaLocalEmContaDoCmiam(
    organizationId: string,
    userId: string,
  ): Promise<void> {
    const gerida = await withTenant(this.db, { organizationId }, async (trx) => {
      const conta = await trx
        .selectFrom("users")
        .select("password_hash")
        .where("id", "=", userId)
        .executeTakeFirst();
      if (!conta || conta.password_hash !== null) return false;
      const integracao = await trx
        .selectFrom("iam_integration")
        .select("integration_mode")
        .where("organization_id", "=", organizationId)
        .executeTakeFirst();
      if (
        integracao?.integration_mode !== "preparing" &&
        integracao?.integration_mode !== "managed"
      ) {
        return false;
      }
      const vinculo = await trx
        .selectFrom("iam_account_link")
        .select("account_link_id")
        .where("organization_id", "=", organizationId)
        .where("local_user_id", "=", userId)
        .where("status", "=", "active")
        .executeTakeFirst();
      return vinculo !== undefined;
    });
    if (gerida) {
      throw new HttpException(
        {
          statusCode: HttpStatus.CONFLICT,
          code: "MANAGED_BY_CMIAM",
          message: "Esta conta é gerida pelo CMIaM e não tem senha local.",
        },
        HttpStatus.CONFLICT,
      );
    }
  }

  /**
   * A tabela é PODADA a cada gravação para exatamente `historico_de_reuso` entradas. Não guardamos
   * "um pouco mais, vai que a política sobe": um hash antigo continua sendo material de senha, e
   * material que não será consultado é risco sem uso. Baixar o histórico de 10 para 3 apaga as 7
   * mais antigas na próxima troca — que é o comportamento correto, não perda.
   *
   * Histórico 0 desliga E APAGA o que havia: é a mesma decisão aplicada ao caso de o administrador
   * desligar a verificação.
   */
  private async registrarNoHistorico(
    trx: Transaction<Database>,
    usuario: { id: string; organization_id: string },
    hash: string,
    quantasGuardar: number,
  ): Promise<void> {
    if (quantasGuardar <= 0) {
      await trx.deleteFrom("password_history").where("user_id", "=", usuario.id).execute();
      return;
    }

    await trx
      .insertInto("password_history")
      .values({
        organization_id: usuario.organization_id,
        user_id: usuario.id,
        password_hash: hash,
      })
      .execute();

    const excedentes = await trx
      .selectFrom("password_history")
      .select("id")
      .where("user_id", "=", usuario.id)
      .orderBy("created_at", "desc")
      .offset(quantasGuardar)
      .limit(1000)
      .execute();
    if (excedentes.length > 0) {
      await trx
        .deleteFrom("password_history")
        .where(
          "id",
          "in",
          excedentes.map((e) => e.id),
        )
        .execute();
    }
  }

  /**
   * Registra no histórico uma senha JÁ derivada, resolvendo o usuário por e-mail.
   *
   * Existe para um chamador só: o bootstrap de organização, que grava o hash do fundador dentro
   * da transação do pool `cmcrm_bootstrap` (sem `.returning()`, porque aquela role não tem SELECT
   * em `users`) e portanto não conhece o `users.id` que acabou de criar. Depois do commit, esta
   * função acha a linha e completa o histórico.
   *
   * Não valida política nem verifica reuso de propósito: `definirSenha` já fez as duas coisas no
   * caminho normal, e no bootstrap a validação acontece antes de qualquer escrita. Isto aqui é a
   * gravação do histórico, e só.
   */
  async registrarSenhaNoHistoricoPorEmail(
    tenantContext: Pick<TenantContext, "organizationId">,
    email: string,
    passwordHash: string,
  ): Promise<void> {
    const politica = await this.politicas.lerPolitica({
      organizationId: tenantContext.organizationId,
    });
    await withTenant(this.db, { organizationId: tenantContext.organizationId }, async (trx) => {
      const usuario = await trx
        .selectFrom("users")
        .select(["id", "organization_id"])
        .where(sql`lower(email)`, "=", email.trim().toLowerCase())
        .executeTakeFirst();
      if (!usuario) return;
      await this.registrarNoHistorico(trx, usuario, passwordHash, politica.historico_de_reuso);
    });
  }

  /**
   * Cada comparação é um scrypt inteiro (~100ms), então isto custa proporcionalmente ao tamanho do
   * histórico — é o preço de guardar hash com salt por senha, e é por isso que o teto do histórico
   * é 24 e não 500. Roda uma vez por troca de senha, nunca por login.
   */
  private async senhaJaFoiUsada(
    tenantContext: Pick<TenantContext, "organizationId">,
    userId: string,
    senhaNova: string,
  ): Promise<boolean> {
    const politica = await this.politicas.lerPolitica({
      organizationId: tenantContext.organizationId,
    });
    if (politica.historico_de_reuso <= 0) return false;

    const anteriores = await withTenant(
      this.db,
      { organizationId: tenantContext.organizationId },
      (trx) =>
        trx
          .selectFrom("password_history")
          .select("password_hash")
          .where("user_id", "=", userId)
          .orderBy("created_at", "desc")
          .limit(politica.historico_de_reuso)
          .execute(),
    );

    for (const anterior of anteriores) {
      if (await comparePasswords(senhaNova, anterior.password_hash)) return true;
    }
    return false;
  }

  /** Vale mesmo com `historico_de_reuso` zerado, que desliga a conferência do histórico. */
  private async eASenhaAtual(
    tenantContext: Pick<TenantContext, "organizationId">,
    userId: string,
    senha: string,
  ): Promise<boolean> {
    const atual = await this.lerUsuario(tenantContext, userId);
    if (!atual?.password_hash) return false;
    return comparePasswords(senha, atual.password_hash);
  }

  // ---------------------------------------------------------------------------------------
  // Leituras auxiliares
  // ---------------------------------------------------------------------------------------

  async lerUsuario(
    tenantContext: Pick<TenantContext, "organizationId">,
    userId: string,
  ): Promise<UsuarioAutenticavel | undefined> {
    const linha = await withTenant(
      this.db,
      { organizationId: tenantContext.organizationId },
      (trx) =>
        trx
          .selectFrom("users")
          .select([
            "id",
            "organization_id",
            "email",
            "name",
            "role",
            "status",
            "password_hash",
            "password_changed_at",
            "must_change_password",
          ])
          .where("id", "=", userId)
          .executeTakeFirst(),
    );
    return linha as UsuarioAutenticavel | undefined;
  }

  /**
   * Os papéis que atravessam organizações, lidos de `platform_operators` (global, sem RLS) e
   * embutidos no token — que é onde `PlatformOperatorGuard` os lê, hoje e depois desta fase.
   *
   * Embutir significa que tirar alguém da tabela só passa a valer no próximo access token (até 15
   * minutos). Era exatamente assim com o papel de realm do Keycloak, e é o preço de o guard não
   * precisar de banco: para o direito de *acionar uma atualização*, quinze minutos de atraso na
   * revogação é um risco menor do que uma consulta a mais em todo request.
   */
  async papeisDeInstalacao(email: string): Promise<string[]> {
    const linha = await this.db
      .selectFrom("platform_operators")
      .select("email")
      .where("email", "=", email.trim().toLowerCase())
      .executeTakeFirst();
    return linha ? ["cmcrm-platform-operator"] : [];
  }

  /** `limite` (opcional) corta o prazo: a sessão do mestre pela janela de emergência acaba com ela. */
  private vencimentoDoRefresh(limite: Date | null = null): string {
    const bruto = Number.parseInt(process.env.AUTH_REFRESH_TOKEN_TTL_DAYS ?? "", 10);
    const dias = Math.min(90, Math.max(1, Number.isFinite(bruto) ? bruto : 30));
    const normal = Date.now() + dias * 24 * 60 * 60 * 1000;
    return new Date(limite ? Math.min(normal, limite.getTime()) : normal).toISOString();
  }
}

/**
 * SHA-256, e não scrypt: o valor guardado é uma cadeia aleatória de 256 bits gerada pelo servidor,
 * não uma senha escolhida por gente — não há dicionário para atacar, e um scrypt por renovação
 * custaria ~100ms num caminho que roda a cada 15 minutos por sessão aberta.
 */
function hashDoRefresh(token: unknown): string {
  // `unknown` pelo mesmo motivo de `comparePasswords`: um corpo sem `refreshToken` chegava aqui
  // como `undefined`, e `createHash().update(undefined)` lança — 500 em `POST /auth/refresh` e em
  // `POST /auth/logout`. O hash de uma cadeia vazia não casa com linha nenhuma (todo refresh token
  // é 32 bytes aleatórios), então `refresh` recusa com "sessão inválida" e `logout` continua sendo
  // o no-op idempotente que promete ser.
  return createHash("sha256")
    .update(typeof token === "string" ? token : "")
    .digest("hex");
}
