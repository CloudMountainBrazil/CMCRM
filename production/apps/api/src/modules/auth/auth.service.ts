import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import type { Kysely, Transaction } from "kysely";
import { withAuth, withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { PasswordPolicyService } from "../password-policy/password-policy.service.js";
import {
  mensagemDeViolacao,
  senhaExpirada,
  violacoesDaPolitica,
} from "../password-policy/password-policy.core.js";
import { comparePasswords, hashPassword } from "./password-hash.js";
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
 * Hash descartável, de uma senha que ninguém tem, para o caso "e-mail não existe".
 *
 * Sem ele, uma tentativa com e-mail inexistente responde em ~1ms e uma com e-mail real responde
 * em ~100ms (o custo do scrypt) — a diferença é medível pela rede e transforma o login num
 * verificador de e-mails cadastrados. Gerado uma vez no boot, nunca comparado com sucesso.
 */
const HASH_DE_COMPARACAO_FALSA = "scrypt$00000000000000000000000000000000$" + "0".repeat(128);

const MOTIVOS_DE_REVOGACAO = {
  logout: "logout",
  rotacao: "rotacao",
  trocaDeSenha: "troca-de-senha",
  desativacao: "desativacao",
  reusoDetectado: "reuso-detectado",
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
  ) {}

  // ---------------------------------------------------------------------------------------
  // Login
  // ---------------------------------------------------------------------------------------

  async login(
    email: string,
    senha: string,
    meta: MetadadosDaRequisicao = {},
  ): Promise<SessaoEmitida> {
    const normalizado = email.trim().toLowerCase();
    const candidatos = await this.candidatosPorEmail(normalizado);

    if (candidatos.length === 0) {
      // Paga o mesmo custo de um scrypt real antes de recusar — ver HASH_DE_COMPARACAO_FALSA.
      await comparePasswords(senha, HASH_DE_COMPARACAO_FALSA);
      throw new UnauthorizedException("e-mail ou senha inválidos");
    }

    const conferidos: UsuarioAutenticavel[] = [];
    for (const candidato of candidatos) {
      if (await comparePasswords(senha, candidato.password_hash)) conferidos.push(candidato);
    }

    if (conferidos.length === 0) throw new UnauthorizedException("e-mail ou senha inválidos");
    if (conferidos.length > 1) {
      this.logger.error(
        `login ambíguo: ${conferidos.length} contas com o mesmo e-mail e a mesma senha em organizações diferentes (${conferidos.map((c) => c.organization_id).join(", ")})`,
      );
      throw new UnauthorizedException("e-mail ou senha inválidos");
    }

    const usuario = conferidos[0]!;
    if (STATUS_BLOQUEADOS.has(usuario.status)) {
      // Só chega aqui quem ACERTOU a senha, então dizer o motivo não conta nada a um estranho —
      // e dizer "senha inválida" a quem digitou a senha certa manda a pessoa procurar o problema
      // no lugar errado.
      throw new UnauthorizedException("acesso desativado — procure o administrador da organização");
    }

    return this.abrirSessao(usuario, meta);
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
        .where("email", "=", email)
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

  // ---------------------------------------------------------------------------------------
  // Sessão: abrir, renovar, encerrar
  // ---------------------------------------------------------------------------------------

  private async abrirSessao(
    usuario: UsuarioAutenticavel,
    meta: MetadadosDaRequisicao,
  ): Promise<SessaoEmitida> {
    const refreshToken = randomBytes(32).toString("base64url");
    const sessao = await this.db
      .insertInto("user_sessions")
      .values({
        organization_id: usuario.organization_id,
        user_id: usuario.id,
        refresh_token_hash: hashDoRefresh(refreshToken),
        expires_at: this.vencimentoDoRefresh(),
        user_agent: meta.userAgent ?? null,
        ip: meta.ip ?? null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    return this.emitirResposta(usuario, sessao.id, refreshToken);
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
      .select(["id", "organization_id", "user_id", "expires_at", "revoked_at", "revoked_reason"])
      .where("refresh_token_hash", "=", hashDoRefresh(refreshToken))
      .executeTakeFirst();

    if (!linha) throw new UnauthorizedException("sessão inválida");

    if (linha.revoked_at) {
      if (linha.revoked_reason === MOTIVOS_DE_REVOGACAO.rotacao) {
        this.logger.warn(
          `refresh token já rotacionado reapresentado (sessão ${linha.id}) — revogando todas as sessões do usuário`,
        );
        await this.revogarSessoesDoUsuario(linha.user_id, MOTIVOS_DE_REVOGACAO.reusoDetectado);
      }
      throw new UnauthorizedException("sessão encerrada");
    }

    if (new Date(linha.expires_at).getTime() <= Date.now()) {
      throw new UnauthorizedException("sessão expirada");
    }

    const usuario = await this.lerUsuario({ organizationId: linha.organization_id }, linha.user_id);
    if (!usuario) throw new UnauthorizedException("sessão inválida");
    if (STATUS_BLOQUEADOS.has(usuario.status)) {
      await this.revogarSessoesDoUsuario(usuario.id, MOTIVOS_DE_REVOGACAO.desativacao);
      throw new UnauthorizedException("acesso desativado — procure o administrador da organização");
    }

    const novoRefresh = randomBytes(32).toString("base64url");
    const agora = new Date().toISOString();
    const nova = await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable("user_sessions")
        .set({
          revoked_at: agora,
          revoked_reason: MOTIVOS_DE_REVOGACAO.rotacao,
          last_used_at: agora,
        })
        .where("id", "=", linha.id)
        .where("revoked_at", "is", null)
        .execute();
      return trx
        .insertInto("user_sessions")
        .values({
          organization_id: linha.organization_id,
          user_id: linha.user_id,
          refresh_token_hash: hashDoRefresh(novoRefresh),
          expires_at: this.vencimentoDoRefresh(),
          user_agent: meta.userAgent ?? null,
          ip: meta.ip ?? null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
    });

    return this.emitirResposta(usuario, nova.id, novoRefresh);
  }

  /**
   * Sem `deleteFrom`: a linha fica com `revoked_at`, para "esta sessão foi encerrada" ser
   * distinguível de "esta sessão nunca existiu". Idempotente e silencioso — um logout com token
   * desconhecido responde a mesma coisa que um logout de verdade, porque a alternativa seria
   * dizer a um estranho quais tokens existem.
   */
  async logout(refreshToken: string): Promise<void> {
    const agora = new Date().toISOString();
    await this.db
      .updateTable("user_sessions")
      .set({ revoked_at: agora, revoked_reason: MOTIVOS_DE_REVOGACAO.logout })
      .where("refresh_token_hash", "=", hashDoRefresh(refreshToken))
      .where("revoked_at", "is", null)
      .execute();
  }

  /**
   * Corta o acesso de alguém em todas as sessões abertas — o que `detachUserFromOrganization`
   * fazia chamando `logoutUser` no realm. Chamado ao desativar/remover um usuário, ao trocar a
   * senha (as outras sessões caem) e ao detectar reuso de refresh token.
   *
   * `user_sessions` não tem RLS (ver migration 0084), então isto roda fora de `withTenant`; o
   * recorte é o `user_id`, que quem chama já resolveu dentro do tenant.
   */
  async revogarSessoesDoUsuario(userId: string, motivo: string, exceto?: string): Promise<void> {
    let consulta = this.db
      .updateTable("user_sessions")
      .set({ revoked_at: new Date().toISOString(), revoked_reason: motivo })
      .where("user_id", "=", userId)
      .where("revoked_at", "is", null);
    if (exceto) consulta = consulta.where("id", "!=", exceto);
    await consulta.execute();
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
    if (!(await comparePasswords(senhaAtual, usuario.password_hash))) {
      throw new BadRequestException("a senha atual não confere");
    }
    if (senhaAtual === senhaNova) {
      throw new BadRequestException("a senha nova é igual à atual");
    }
    await this.definirSenha(tenantContext, usuario, senhaNova, {
      exigirTrocaDepois: false,
      manterSessao: sessaoAtual,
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
    tenantContext: Pick<TenantContext, "organizationId">,
    usuario: { id: string; organization_id: string },
    senhaNova: string,
    opcoes: { exigirTrocaDepois: boolean; manterSessao?: string } = {
      exigirTrocaDepois: false,
    },
  ): Promise<void> {
    const politica = await this.politicas.lerPolitica({
      organizationId: tenantContext.organizationId,
    });

    const violacoes = violacoesDaPolitica(senhaNova, politica);
    if (violacoes.length > 0) throw new BadRequestException(mensagemDeViolacao(violacoes));

    if (await this.senhaJaFoiUsada(tenantContext, usuario.id, senhaNova)) {
      throw new BadRequestException(
        `A senha não pode ser uma das últimas ${politica.historico_de_reuso} já usadas nesta conta.`,
      );
    }

    const hash = await hashPassword(senhaNova);
    const agora = new Date().toISOString();

    await withTenant(this.db, { organizationId: tenantContext.organizationId }, async (trx) => {
      await trx
        .updateTable("users")
        .set({
          password_hash: hash,
          password_changed_at: agora,
          must_change_password: opcoes.exigirTrocaDepois,
        })
        .where("id", "=", usuario.id)
        .execute();
      await this.registrarNoHistorico(trx, usuario, hash, politica.historico_de_reuso);
    });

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
        .where("email", "=", email)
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

  private vencimentoDoRefresh(): string {
    const bruto = Number.parseInt(process.env.AUTH_REFRESH_TOKEN_TTL_DAYS ?? "", 10);
    const dias = Math.min(90, Math.max(1, Number.isFinite(bruto) ? bruto : 30));
    return new Date(Date.now() + dias * 24 * 60 * 60 * 1000).toISOString();
  }
}

/**
 * SHA-256, e não scrypt: o valor guardado é uma cadeia aleatória de 256 bits gerada pelo servidor,
 * não uma senha escolhida por gente — não há dicionário para atacar, e um scrypt por renovação
 * custaria ~100ms num caminho que roda a cada 15 minutos por sessão aberta.
 */
function hashDoRefresh(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
