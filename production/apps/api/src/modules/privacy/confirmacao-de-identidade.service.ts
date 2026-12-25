import { BadRequestException, HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { comparePasswords } from "../auth/password-hash.js";
import { RateLimitBucketStore } from "../shared/rate-limit-bucket-store.js";

/** Por quanto tempo, depois de entrar pelo CMIaM, a pessoa ainda conta como conferida. */
export const JANELA_DA_ENTRADA_MS = 10 * 60 * 1000;

export interface SituacaoDaConfirmacao {
  /** `senha`: digitar a própria senha. `entrada`: ter entrado há pouco pelo CMIaM. */
  modo: "senha" | "entrada";
  /** Só no modo `entrada`: a entrada ainda é recente. */
  confirmada: boolean;
}

function recusa(code: string, message: string): HttpException {
  // 403 e não 401: a sessão continua válida; a tela não pode derrubar a pessoa.
  return new HttpException(
    { statusCode: HttpStatus.FORBIDDEN, code, message },
    HttpStatus.FORBIDDEN,
  );
}

/**
 * Confirmação de identidade antes de ação sem volta. Conta com senha própria digita a senha.
 * Conta que entra pelo CMIaM não tem senha aqui: vale ter entrado há menos de 10 minutos, contados
 * da PRIMEIRA sessão daquele `cmiam_sid` (a renovação cria linha nova e não zera o relógio).
 */
@Injectable()
export class ConfirmacaoDeIdentidadeService {
  private readonly tentativas = new RateLimitBucketStore();

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private async sessao(tenantContext: TenantContext, sid: string | undefined) {
    const linha = sid
      ? await this.db
          .selectFrom("user_sessions")
          .select(["user_id", "cmiam_sid", "auth_method", "created_at"])
          .where("id", "=", sid)
          .where("organization_id", "=", tenantContext.organizationId)
          .executeTakeFirst()
      : undefined;
    if (!linha || linha.user_id !== tenantContext.actorUserId) {
      throw recusa("IDENTITY_UNCONFIRMED", "Saia e entre de novo para confirmar quem você é.");
    }
    if (linha.auth_method) {
      throw recusa(
        "IDENTITY_UNCONFIRMED",
        "Esta ação não é permitida numa sessão de contingência. Entre pelo caminho normal.",
      );
    }
    return linha;
  }

  private async entradaRecente(userId: string, cmiamSid: string, agora: number): Promise<boolean> {
    const primeira = await this.db
      .selectFrom("user_sessions")
      .select("created_at")
      .where("user_id", "=", userId)
      .where("cmiam_sid", "=", cmiamSid)
      .orderBy("created_at", "asc")
      .limit(1)
      .executeTakeFirst();
    if (!primeira) return false;
    return agora - new Date(primeira.created_at).getTime() <= JANELA_DA_ENTRADA_MS;
  }

  async situacao(
    tenantContext: TenantContext,
    sid: string | undefined,
    agora = Date.now(),
  ): Promise<SituacaoDaConfirmacao> {
    const s = await this.sessao(tenantContext, sid);
    if (!s.cmiam_sid) return { modo: "senha", confirmada: false };
    return {
      modo: "entrada",
      confirmada: await this.entradaRecente(s.user_id, s.cmiam_sid, agora),
    };
  }

  async exigir(
    tenantContext: TenantContext,
    sid: string | undefined,
    senha: string | undefined,
    agora = Date.now(),
  ): Promise<void> {
    const s = await this.sessao(tenantContext, sid);
    if (s.cmiam_sid) {
      if (await this.entradaRecente(s.user_id, s.cmiam_sid, agora)) return;
      throw recusa(
        "REAUTH_REQUIRED",
        "Sua entrada foi há mais de 10 minutos. Saia, entre de novo e repita a ação.",
      );
    }
    if (!senha) throw new BadRequestException("Digite a sua senha para confirmar.");
    this.tentativas.consume(
      `confirmacao:${s.user_id}`,
      15 * 60 * 1000,
      10,
      "Muitas confirmações seguidas",
      agora,
    );
    const usuario = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("users")
        .select("password_hash")
        .where("id", "=", s.user_id)
        .executeTakeFirst(),
    );
    if (!(await comparePasswords(senha, usuario?.password_hash ?? null))) {
      throw recusa("WRONG_PASSWORD", "A senha não confere.");
    }
  }
}
