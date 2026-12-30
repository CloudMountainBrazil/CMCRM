import { createHash, randomBytes } from "node:crypto";
import { BadRequestException, Inject, Injectable, Logger } from "@nestjs/common";
import { withTenant, type Database, type TenantContext } from "db";
import { sql, type Kysely } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  enviarPelaOrganizacao,
  lerServidorDeEnvio,
  type ServidorDeEnvio,
} from "../integrations/custom-email/envio-organizacao.js";
import {
  lerEstadoDeContaGerida,
  mestreDesligadoSemJanela,
} from "../cmiam-integration/managed-account.js";
import { AuditEventService } from "../audit/audit-event.service.js";
import { AuthService } from "./auth.service.js";
import {
  hashChave,
  RateLimitCountersService,
  tooManyRequests,
} from "./rate-limit-counters.service.js";

export const VALIDADE_DA_RECUPERACAO_MINUTOS = 30;
export const VALIDADE_DO_CONVITE_HORAS = 24;
export const MENSAGEM_LINK_SEM_VALOR =
  "Este link não vale mais. Peça outro na tela de entrada ou fale com quem administra o CMCRM.";

const JANELA_MS = 15 * 60_000;
const MAX_PEDIDOS_POR_CONTA = 3;
const MAX_PEDIDOS_POR_IP = 10;
const MAX_TENTATIVAS_DE_LINK_POR_IP = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Finalidade = "recuperacao" | "convite";

interface Conta {
  id: string;
  organization_id: string;
  email: string;
  name: string;
}

/** A situação da conta que cada finalidade exige: convite não redefine conta ativa, e vice-versa. */
const SITUACAO_EXIGIDA: Record<Finalidade, string> = {
  recuperacao: "ativo",
  convite: "convite-pendente",
};

const hashDe = (valor: string) => createHash("sha256").update(valor).digest("hex");

function enderecoDaTela(): string {
  const primeiro = (process.env.WEB_ORIGIN ?? "http://localhost:5173").split(",")[0]!.trim();
  return new URL(primeiro).origin;
}

function escaparHtml(valor: string): string {
  return valor
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * R1-06 — recuperação de senha e convite por link, só para conta com senha do próprio CMCRM.
 *
 * Conta administrada pelo CMIaM não entra aqui: a recuperação dela é no provedor. O link leva o
 * segredo no fragmento (`#`), que o navegador não manda ao servidor nem aos registros do proxy; só
 * o hash é guardado; nada daqui escreve link, token ou senha em registro.
 */
@Injectable()
export class RecuperacaoService {
  private readonly logger = new Logger(RecuperacaoService.name);
  private readonly pendentes = new Set<Promise<void>>();

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(RateLimitCountersService) private readonly contadores: RateLimitCountersService,
    @Inject(AuditEventService) private readonly auditoria: AuditEventService,
  ) {}

  /** Há servidor de envio em alguma organização da instalação? Não diz nada sobre conta nenhuma. */
  async situacao(): Promise<{ porEmail: boolean }> {
    const linha = await this.db
      .selectFrom("installation_outbound_mail")
      .select("connection_id")
      .limit(1)
      .executeTakeFirst();
    return { porEmail: linha !== undefined };
  }

  /**
   * A resposta sai antes de qualquer consulta sobre a conta, para o tempo ser o mesmo exista ou
   * não. O limite conta o e-mail DIGITADO, existente ou não.
   */
  async solicitar(email: string, ip: string | null | undefined): Promise<void> {
    const normalizado = typeof email === "string" ? email.trim().toLowerCase() : "";
    await this.limitar("recuperar_conta", hashChave(normalizado), MAX_PEDIDOS_POR_CONTA);
    if (ip) await this.limitar("recuperar_ip", ip, MAX_PEDIDOS_POR_IP);
    const tarefa = this.processar(normalizado)
      .catch((erro: unknown) => {
        this.logger.error(
          `recuperação de senha: o envio falhou (${erro instanceof Error ? erro.name : "erro"})`,
        );
      })
      .finally(() => this.pendentes.delete(tarefa));
    this.pendentes.add(tarefa);
  }

  /** Para o teste esperar o trabalho que corre depois da resposta. */
  async aguardarPendentes(): Promise<void> {
    await Promise.all(this.pendentes);
  }

  private async limitar(escopo: string, chave: string, maximo: number): Promise<void> {
    const estado = await this.contadores.hit(escopo, chave, JANELA_MS);
    if (estado.count > maximo) {
      throw tooManyRequests("muitas tentativas", estado.retryAfterSeconds);
    }
  }

  private async processar(email: string): Promise<void> {
    if (!email) return;
    for (const conta of await this.auth.contasPorEmail(email)) {
      if (conta.status !== SITUACAO_EXIGIDA.recuperacao) continue;
      if (await this.contaDoCmiam(conta.organization_id, conta.id)) continue;
      const servidor = await lerServidorDeEnvio(this.db, conta.organization_id);
      if (!servidor) continue;
      await this.enviarLink(servidor, conta, "recuperacao", conta.id);
    }
  }

  private async contaDoCmiam(organizationId: string, userId: string): Promise<boolean> {
    const estado = await lerEstadoDeContaGerida(this.db, organizationId, userId);
    return estado.gerida || (await mestreDesligadoSemJanela(this.db, organizationId, userId));
  }

  /** Convite por e-mail, pedido pelo administrador para quem ainda não entrou. */
  async convidar(tenantContext: TenantContext, userId: string): Promise<{ enviadoPara: string }> {
    const conta = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("users")
        .select(["id", "organization_id", "email", "name", "status"])
        .where("id", "=", userId)
        .executeTakeFirst(),
    );
    if (!conta) throw new BadRequestException("usuário não encontrado");
    if (conta.status !== SITUACAO_EXIGIDA.convite) {
      throw new BadRequestException("Convite só vale para quem ainda não entrou no CMCRM.");
    }
    if (await this.contaDoCmiam(conta.organization_id, conta.id)) {
      throw new BadRequestException("Esta conta é administrada pelo CMIaM: convide por lá.");
    }
    const servidor = await lerServidorDeEnvio(this.db, conta.organization_id);
    if (!servidor) {
      throw new BadRequestException(
        "Configure o servidor de envio em Administração > Integrações, ou entregue a senha provisória.",
      );
    }
    await this.limitar("convite_conta", conta.id, MAX_PEDIDOS_POR_CONTA);
    try {
      await this.enviarLink(servidor, conta, "convite", tenantContext.actorUserId ?? conta.id);
    } catch (erro) {
      this.logger.error(`convite: o envio falhou (${erro instanceof Error ? erro.name : "erro"})`);
      throw new BadRequestException(
        "O convite não saiu. Teste o servidor de envio e tente de novo.",
      );
    }
    return { enviadoPara: conta.email };
  }

  private async enviarLink(
    servidor: ServidorDeEnvio,
    conta: Conta,
    finalidade: Finalidade,
    ator: string,
  ): Promise<void> {
    const token = `${conta.organization_id}.${randomBytes(32).toString("base64url")}`;
    const validadeMs =
      finalidade === "convite"
        ? VALIDADE_DO_CONVITE_HORAS * 3_600_000
        : VALIDADE_DA_RECUPERACAO_MINUTOS * 60_000;
    const tenant = { organizationId: conta.organization_id, actorUserId: ator };
    await withTenant(this.db, tenant, async (trx) => {
      // Dois pedidos ao mesmo tempo não podem deixar dois links vivos.
      await sql`select pg_advisory_xact_lock(hashtext(${conta.id}))`.execute(trx);
      await trx
        .updateTable("account_access_links")
        .set({ revoked_at: sql<string>`now()` })
        .where("user_id", "=", conta.id)
        .where("used_at", "is", null)
        .where("revoked_at", "is", null)
        .execute();
      await trx
        .insertInto("account_access_links")
        .values({
          organization_id: conta.organization_id,
          user_id: conta.id,
          purpose: finalidade,
          token_hash: hashDe(token),
          email_hash: hashDe(conta.email.toLowerCase()),
          expires_at: new Date(Date.now() + validadeMs).toISOString(),
          created_at: new Date().toISOString(),
        })
        .execute();
    });

    const link = `${enderecoDaTela()}/redefinir-senha#${finalidade}=${token}`;
    const titulo = finalidade === "convite" ? "Seu acesso ao CMCRM" : "Redefinir a senha do CMCRM";
    const abertura =
      finalidade === "convite"
        ? "Você recebeu um convite para o CMCRM. Abra o link para criar a sua senha."
        : "Recebemos um pedido para redefinir a sua senha. Abra o link para criar uma nova.";
    const prazo =
      finalidade === "convite"
        ? `O link vale por ${VALIDADE_DO_CONVITE_HORAS} horas e só funciona uma vez.`
        : `O link vale por ${VALIDADE_DA_RECUPERACAO_MINUTOS} minutos e só funciona uma vez. Se não foi você, ignore este e-mail.`;
    await enviarPelaOrganizacao(servidor, {
      to: conta.email,
      subject: titulo,
      text: `Olá, ${conta.name}.\n\n${abertura}\n\n${link}\n\n${prazo}`,
      html: `<p>Olá, ${escaparHtml(conta.name)}.</p><p>${abertura}</p><p><a href="${escaparHtml(link)}">${titulo}</a></p><p>${prazo}</p>`,
    });
    await this.auditoria.registrar(
      { organizationId: conta.organization_id, actorUserId: ator === conta.id ? null : ator },
      {
        action: "auth.local.access_link_sent",
        entityTable: "users",
        entityId: conta.id,
        detalhes: { finalidade },
      },
    );
  }

  /**
   * Troca a senha com o link. A marca de uso é um `update` condicional: de dois cliques ao mesmo
   * tempo, um só passa. Senha recusada pela política devolve o link para nova tentativa.
   */
  async redefinir(token: string, senhaNova: string, ip: string | null | undefined): Promise<void> {
    if (ip) await this.limitar("link_ip", ip, MAX_TENTATIVAS_DE_LINK_POR_IP);
    const semValor = () => new BadRequestException(MENSAGEM_LINK_SEM_VALOR);
    const texto = typeof token === "string" ? token : "";
    const organizationId = texto.split(".")[0] ?? "";
    if (!UUID.test(organizationId)) throw semValor();

    const tenant = { organizationId };
    const link = await withTenant(this.db, tenant, (trx) =>
      trx
        .selectFrom("account_access_links as l")
        .innerJoin("users as u", "u.id", "l.user_id")
        .select([
          "l.id",
          "l.purpose",
          "l.email_hash",
          "u.id as userId",
          "u.email",
          "u.status",
          sql<boolean>`u.password_changed_at is null or u.password_changed_at <= l.created_at`.as(
            "senhaIntacta",
          ),
        ])
        .where("l.token_hash", "=", hashDe(texto))
        .executeTakeFirst(),
    );
    if (
      !link ||
      link.status !== SITUACAO_EXIGIDA[link.purpose] ||
      link.email_hash !== hashDe(link.email.toLowerCase()) ||
      !link.senhaIntacta ||
      (await this.contaDoCmiam(organizationId, link.userId))
    ) {
      throw semValor();
    }

    const marcado = await withTenant(this.db, tenant, (trx) =>
      trx
        .updateTable("account_access_links")
        .set({ used_at: sql<string>`now()` })
        .where("id", "=", link.id)
        .where("used_at", "is", null)
        .where("revoked_at", "is", null)
        .where("expires_at", ">", sql<Date>`now()`)
        .returning("id")
        .executeTakeFirst(),
    );
    if (!marcado) throw semValor();

    try {
      await this.auth.definirSenha(
        { organizationId, actorUserId: link.userId },
        { id: link.userId, organization_id: organizationId },
        senhaNova,
        { exigirTrocaDepois: false, aceitarConvite: link.purpose === "convite" },
      );
    } catch (erro) {
      if (erro instanceof BadRequestException) {
        await withTenant(this.db, tenant, (trx) =>
          trx
            .updateTable("account_access_links")
            .set({ used_at: null })
            .where("id", "=", link.id)
            .execute(),
        );
      }
      throw erro;
    }
    await this.contadores.zerarContaDeLogin(link.email.toLowerCase());
  }
}
