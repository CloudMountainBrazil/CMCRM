import { createHash, randomInt } from "node:crypto";
import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import { CROCKFORD_ALPHABET, constantTimeEqual, storedVerifierValue } from "@cmiam/product-sdk";
import { sql, type Kysely, type Transaction } from "kysely";
import { withTenant, type Database } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { readIntegrationMode } from "../cmiam-integration/integration-mode.js";
import { lerEstadoDaLigacao } from "../cmiam-login/cmiam-link-state.js";
import { pepperOuNull } from "./contingency-codes.js";
import { gravarEventoDeContingencia } from "./contingency-events.js";
import { CMIAM_CONTINGENCY_GATE, type CmiamContingencyGate } from "./contingency-gate.js";
import { CMIAM_CONTINGENCY_OPTIONS, type ContingencyOptions } from "./contingency-options.js";
import { ContingencyPeppers } from "./contingency-peppers.js";

/** `user_sessions.auth_method` da sessão aberta por uma liberação temporária (doc 02 §9 e §11). */
export const AUTH_METHOD_GRANT = "cmiam_grant";

export type GrantType = "mfa_waiver" | "no_credential";
export const GRANT_TYPES: readonly GrantType[] = ["mfa_waiver", "no_credential"];
const PREFIXO_DA_LIBERACAO = "LIB";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `LIB-XXXX-XXXX-XXXX-XXXX`: 16 caracteres Crockford (80 bits do CSPRNG). Mostrado UMA vez. */
export function novoCodigoDeLiberacao(): { exibido: string; normalizado: string } {
  let normalizado = "";
  for (let i = 0; i < 16; i++)
    normalizado += CROCKFORD_ALPHABET[randomInt(CROCKFORD_ALPHABET.length)];
  const grupos = normalizado.match(/.{4}/g) as string[];
  return { exibido: `${PREFIXO_DA_LIBERACAO}-${grupos.join("-")}`, normalizado };
}

/** Corpo de 16 caracteres que nunca é aceito: dá ao formato inválido o custo de um código errado. */
const CODIGO_DE_LIBERACAO_FALSO = "0000000000000000";

/** Mesma regra do código de contingência (sem espaço e hífen, maiúsculas, I/L→1, O→0), com o prefixo `LIB`. */
export function normalizarCodigoDeLiberacao(entrada: unknown): string | null {
  if (typeof entrada !== "string" || entrada.length > 64) return null;
  const limpo = entrada.replace(/[ -]/g, "").replace(/[a-z]/g, (c) => c.toUpperCase());
  if (!limpo.startsWith(PREFIXO_DA_LIBERACAO)) return null;
  const corpo = limpo.slice(PREFIXO_DA_LIBERACAO.length).replace(/[IL]/g, "1").replace(/O/g, "0");
  return corpo.length === 16 && [...corpo].every((c) => CROCKFORD_ALPHABET.includes(c))
    ? corpo
    : null;
}

/** `HMAC-SHA-256(pepper, SHA-256("cmcrm-grant-v1|" || org || "|" || usuário || "|" || código normalizado))`. */
export function macDaLiberacao(
  pepper: Uint8Array,
  organizationId: string,
  localUserId: string,
  normalizado: string,
): Buffer {
  const h = createHash("sha256")
    .update(`cmcrm-grant-v1|${organizationId}|${localUserId}|${normalizado}`)
    .digest();
  return Buffer.from(storedVerifierValue(pepper, new Uint8Array(h)));
}

export interface AtorDaLiberacao {
  organizationId: string;
  userId: string;
  /** `user_sessions.id` do token (claim `sid`). */
  sid: string | undefined;
}

export type RespostaDaLiberacao =
  | {
      status: 201 | 200;
      corpo: { grant_id: string; grant_code: string; grant_type: GrantType; expires_at: string };
    }
  | { status: 202; corpo: { grant_id: string; status: "awaiting_approval"; expires_at: string } };

/** O filtro global só devolve `message`: o código vai na frente dela, estável para quem consome a rota. */
function erro(status: HttpStatus, codigo: string, mensagem: string): HttpException {
  return new HttpException(
    { statusCode: status, error: codigo, message: `${codigo}: ${mensagem}` },
    status,
  );
}

/**
 * F4 do CMIaM, C6 — a liberação temporária pelo administrador LOCAL (doc 02 §9; regra 9 do plano).
 * Não há rota no CMIaM: `grants` e `grants/{id}/approve` são deste produto, e `iam_temporary_access`
 * é a única fonte. Condições de §9, todas conferidas aqui:
 *
 *  1. estado da ligação com o verificador aberto (`CmiamContingencyGate.verifierOpen`), senão 409;
 *  2. quem libera é `org_admin` ativo;  3. a SESSÃO dele não nasceu de liberação (uma não gera outra);
 *  4. ninguém libera a si mesmo;  5. alvo com vínculo ativo, conta ativa e sem recusa durável;
 *  6. `reason` de 10 a 500 caracteres;  7. 10 liberações por administrador por hora, contadas no PEDIDO
 *     (sob `pg_advisory_xact_lock`, para pedidos simultâneos não furarem o teto);
 *  8. `no_credential` proibido quando o alvo tem permissão igual ou maior: aqui quem libera é `org_admin`,
 *     o topo, então o alvo `org_admin` (igual) só recebe `mfa_waiver`.
 *
 * Alvo administrador: 202 `awaiting_approval`, `code_mac` NULO (CHECK) até um SEGUNDO administrador, diferente
 * de quem libera e do alvo, chamar `approve`; a pendência vence junto com o `grant_code` (`expires_at`).
 * P06: `grant_issued` uma vez quando o `grant_code` nasce (no `approve` para alvo administrador) e
 * `grant_used` no uso, na mesma transação do efeito. O código nunca é registrado, auditado nem repetido.
 */
@Injectable()
export class ContingencyGrants {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CMIAM_CONTINGENCY_GATE) private readonly gate: CmiamContingencyGate,
    @Inject(ContingencyPeppers) private readonly peppers: ContingencyPeppers,
    @Inject(CMIAM_CONTINGENCY_OPTIONS) private readonly options: ContingencyOptions,
  ) {}

  private agora(): Date {
    return new Date(this.options.now());
  }

  /** Passos 1 a 3 comuns a `grants` e `approve`. */
  private async exigirContingenciaEAdministrador(ator: AtorDaLiberacao): Promise<void> {
    const { organizationId } = ator;
    if ((await readIntegrationMode(this.db, organizationId)) !== "managed") {
      throw erro(HttpStatus.NOT_FOUND, "NOT_FOUND", "integração não gerida");
    }
    if (!(await this.gate.verifierOpen(organizationId))) {
      throw erro(HttpStatus.CONFLICT, "contingency_closed", "a contingência não está aberta");
    }
    const admin = await withTenant(this.db, { organizationId }, async (trx) => {
      const usuario = await trx
        .selectFrom("users")
        .select(["role", "status"])
        .where("id", "=", ator.userId)
        .executeTakeFirst();
      const sessao = ator.sid
        ? await trx
            .selectFrom("user_sessions")
            .select("auth_method")
            .where("id", "=", ator.sid)
            .executeTakeFirst()
        : undefined;
      return { usuario, metodo: sessao?.auth_method ?? null };
    });
    if (admin.usuario?.role !== "org_admin" || admin.usuario.status !== "ativo") {
      throw erro(
        HttpStatus.FORBIDDEN,
        "ACTOR_NOT_ADMIN",
        "apenas administrador ativo libera acesso",
      );
    }
    if (admin.metodo === AUTH_METHOD_GRANT) {
      throw erro(
        HttpStatus.FORBIDDEN,
        "GRANT_SESSION_CANNOT_GRANT",
        "uma sessão aberta por liberação não pode liberar outra conta",
      );
    }
  }

  /** O alvo existe, está ativo, tem vínculo ativo e nenhuma recusa durável (condição 5). */
  private async lerAlvo(trx: Transaction<Database>, organizationId: string, localUserId: string) {
    const alvo = await trx
      .selectFrom("users as u")
      .innerJoin("iam_account_link as l", (join) =>
        join
          .onRef("l.local_user_id", "=", "u.id")
          .onRef("l.organization_id", "=", "u.organization_id"),
      )
      .select(["u.id", "u.role", "u.status", "l.external_id"])
      .where("u.id", "=", localUserId)
      .where("l.status", "=", "active")
      .executeTakeFirst();
    if (!alvo || alvo.status !== "ativo") return null;
    if (await this.gate.refusalActive(organizationId, localUserId)) return null;
    return alvo;
  }

  /** O que a tela de usuários precisa: a contingência está aberta e o que aguarda 2º aprovador. */
  async situacao(organizationId: string, viewerUserId: string) {
    const aberta =
      (await readIntegrationMode(this.db, organizationId)) === "managed" &&
      (await this.gate.verifierOpen(organizationId));
    if (!aberta) return { open: false, pending: [] };
    const linhas = await withTenant(this.db, { organizationId }, (trx) =>
      trx
        .selectFrom("iam_temporary_access")
        .select(["id", "local_user_id", "granted_by_local_user_id", "expires_at"])
        .where("target_is_admin", "=", true)
        .where("code_mac", "is", null)
        .where("revoked_at", "is", null)
        .where("used_at", "is", null)
        .where("expires_at", ">", this.agora())
        .orderBy("created_at", "desc")
        .execute(),
    );
    return {
      open: true,
      pending: linhas.map((l) => ({
        id: l.id,
        localUserId: l.local_user_id,
        grantedByUserId: l.granted_by_local_user_id,
        // Mesma recusa de `aprovar`: nem quem pediu nem o alvo dão a segunda assinatura.
        viewerCanApprove:
          viewerUserId !== l.granted_by_local_user_id && viewerUserId !== l.local_user_id,
        expiresAt: new Date(l.expires_at).toISOString(),
      })),
    };
  }

  async criar(ator: AtorDaLiberacao, corpo: unknown): Promise<RespostaDaLiberacao> {
    await this.exigirContingenciaEAdministrador(ator);
    const { organizationId } = ator;
    const b = (typeof corpo === "object" && corpo !== null ? corpo : {}) as Record<string, unknown>;
    const chaves = Object.keys(b);
    const tipo = b["grant_type"];
    const alvoId = b["local_user_id"];
    const motivo = b["reason"];
    if (
      chaves.some((k) => !["local_user_id", "grant_type", "reason"].includes(k)) ||
      typeof alvoId !== "string" ||
      !UUID.test(alvoId) ||
      typeof tipo !== "string" ||
      !GRANT_TYPES.includes(tipo as GrantType) ||
      typeof motivo !== "string" ||
      [...motivo].length < 10 ||
      [...motivo].length > 500
    ) {
      throw erro(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "corpo inválido");
    }
    if (alvoId === ator.userId) {
      throw erro(HttpStatus.FORBIDDEN, "SELF_GRANT_FORBIDDEN", "ninguém libera a si mesmo");
    }
    const grantType = tipo as GrantType;
    const expiraEm = new Date(this.agora().getTime() + this.options.grantCodeMinutes * 60_000);

    return withTenant(
      this.db,
      { organizationId, actorService: "cmiam-contingency", actorUserId: ator.userId },
      async (trx) => {
        const alvo = await this.lerAlvo(trx, organizationId, alvoId);
        if (!alvo) {
          throw erro(
            HttpStatus.UNPROCESSABLE_ENTITY,
            "GRANT_TARGET_INVALID",
            "o alvo não pode receber liberação",
          );
        }
        const alvoAdmin = alvo.role === "org_admin";
        if (grantType === "no_credential" && alvoAdmin) {
          throw erro(
            HttpStatus.UNPROCESSABLE_ENTITY,
            "NO_CREDENTIAL_NOT_ALLOWED",
            "sem credencial é proibido para alvo com permissão igual ou maior que a de quem libera",
          );
        }
        await sql`select pg_advisory_xact_lock(hashtext(${"cmcrm-grant:" + ator.userId}))`.execute(
          trx,
        );
        const janela = new Date(this.agora().getTime() - 3_600_000);
        const recentes = await trx
          .selectFrom("iam_temporary_access")
          .select(sql<string>`count(*)`.as("n"))
          .where("granted_by_local_user_id", "=", ator.userId)
          .where("created_at", ">", janela)
          .executeTakeFirstOrThrow();
        if (Number(recentes.n) >= this.options.grantsPerHour) {
          throw new HttpException(
            {
              statusCode: HttpStatus.TOO_MANY_REQUESTS,
              error: "RATE_LIMITED",
              message: "RATE_LIMITED: limite de liberações por hora atingido",
              retryAfterSeconds: 60,
            },
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }

        const base = {
          organization_id: organizationId,
          local_user_id: alvoId,
          grant_type: grantType,
          granted_by_local_user_id: ator.userId,
          target_is_admin: alvoAdmin,
          reason: motivo,
          expires_at: expiraEm.toISOString(),
          created_at: this.agora().toISOString(),
        };
        if (alvoAdmin) {
          const pendente = await trx
            .insertInto("iam_temporary_access")
            .values(base)
            .returning("id")
            .executeTakeFirstOrThrow();
          await this.auditar(
            trx,
            organizationId,
            ator.userId,
            "cmiam.contingency.grant_requested",
            pendente.id,
            {
              grant_type: grantType,
              local_user_id: alvoId,
              awaiting_approval: true,
            },
          );
          return {
            status: 202,
            corpo: {
              grant_id: pendente.id,
              status: "awaiting_approval",
              expires_at: expiraEm.toISOString(),
            },
          } as const;
        }
        const codigo = novoCodigoDeLiberacao();
        const pepper = this.peppers.current();
        const linha = await trx
          .insertInto("iam_temporary_access")
          .values({
            ...base,
            code_mac: macDaLiberacao(pepper.bytes, organizationId, alvoId, codigo.normalizado),
            pepper_id: pepper.id,
          })
          .returning("id")
          .executeTakeFirstOrThrow();
        await this.registrarEmissao(trx, organizationId, alvoId, linha.id, ator.userId, grantType);
        return {
          status: 201,
          corpo: {
            grant_id: linha.id,
            grant_code: codigo.exibido,
            grant_type: grantType,
            expires_at: expiraEm.toISOString(),
          },
        } as const;
      },
    );
  }

  async aprovar(
    ator: AtorDaLiberacao,
    grantId: string,
    corpo: unknown,
  ): Promise<RespostaDaLiberacao> {
    await this.exigirContingenciaEAdministrador(ator);
    const { organizationId } = ator;
    const vazio =
      typeof corpo === "object" &&
      corpo !== null &&
      !Array.isArray(corpo) &&
      Object.keys(corpo).length === 0;
    if (!vazio || typeof grantId !== "string" || !UUID.test(grantId)) {
      throw erro(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "corpo inválido");
    }

    return withTenant(
      this.db,
      { organizationId, actorService: "cmiam-contingency", actorUserId: ator.userId },
      async (trx) => {
        const grant = await trx
          .selectFrom("iam_temporary_access")
          .select([
            "id",
            "local_user_id",
            "grant_type",
            "granted_by_local_user_id",
            "code_mac",
            "target_is_admin",
            "expires_at",
            "revoked_at",
            "used_at",
          ])
          .where("id", "=", grantId)
          .forUpdate()
          .executeTakeFirst();
        if (!grant) throw erro(HttpStatus.NOT_FOUND, "GRANT_NOT_FOUND", "liberação não encontrada");
        if (
          grant.code_mac !== null ||
          !grant.target_is_admin ||
          grant.revoked_at !== null ||
          grant.used_at !== null ||
          new Date(grant.expires_at).getTime() <= this.agora().getTime()
        ) {
          throw erro(HttpStatus.CONFLICT, "GRANT_NOT_PENDING", "não há aprovação pendente");
        }
        if (ator.userId === grant.granted_by_local_user_id) {
          throw erro(
            HttpStatus.FORBIDDEN,
            "SELF_APPROVAL_FORBIDDEN",
            "quem libera não aprova a própria liberação",
          );
        }
        if (ator.userId === grant.local_user_id) {
          throw erro(
            HttpStatus.FORBIDDEN,
            "TARGET_APPROVAL_FORBIDDEN",
            "o alvo não aprova a própria liberação",
          );
        }
        const alvo = await this.lerAlvo(trx, organizationId, grant.local_user_id);
        if (!alvo) {
          throw erro(
            HttpStatus.UNPROCESSABLE_ENTITY,
            "GRANT_TARGET_INVALID",
            "o alvo não pode receber liberação",
          );
        }
        const codigo = novoCodigoDeLiberacao();
        const pepper = this.peppers.current();
        await trx
          .updateTable("iam_temporary_access")
          .set({
            code_mac: macDaLiberacao(
              pepper.bytes,
              organizationId,
              grant.local_user_id,
              codigo.normalizado,
            ),
            pepper_id: pepper.id,
            second_approver_local_user_id: ator.userId,
            approved_at: this.agora().toISOString(),
          })
          .where("id", "=", grantId)
          .execute();
        await this.registrarEmissao(
          trx,
          organizationId,
          grant.local_user_id,
          grantId,
          ator.userId,
          grant.grant_type as GrantType,
        );
        return {
          status: 200,
          corpo: {
            grant_id: grantId,
            grant_code: codigo.exibido,
            grant_type: grant.grant_type as GrantType,
            expires_at: new Date(grant.expires_at).toISOString(),
          },
        } as const;
      },
    );
  }

  /** `grant_issued` (P06) e a auditoria, na transação em que o `grant_code` nasceu. */
  private async registrarEmissao(
    trx: Transaction<Database>,
    organizationId: string,
    alvoId: string,
    grantId: string,
    atorId: string,
    tipo: GrantType,
  ): Promise<void> {
    const epoca = await this.epocaDoAlvo(trx, alvoId);
    const eventId = await gravarEventoDeContingencia(trx, {
      organizationId,
      localUserId: alvoId,
      kind: "grant_issued",
      identityEpoch: epoca,
    });
    await this.auditar(trx, organizationId, atorId, "cmiam.contingency.grant_issued", grantId, {
      grant_type: tipo,
      local_user_id: alvoId,
      contingency_event_id: eventId,
    });
  }

  private async epocaDoAlvo(trx: Transaction<Database>, localUserId: string): Promise<string> {
    const l = await trx
      .selectFrom("iam_account_link")
      .select("last_known_epoch")
      .where("local_user_id", "=", localUserId)
      .where("status", "=", "active")
      .executeTakeFirst();
    const epoca = BigInt(l?.last_known_epoch ?? 0);
    return (epoca >= 1n ? epoca : 1n).toString();
  }

  private async auditar(
    trx: Transaction<Database>,
    organizationId: string,
    atorId: string,
    acao: string,
    grantId: string,
    mudancas: Record<string, string | boolean>,
  ): Promise<void> {
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: organizationId,
        actor_user_id: atorId,
        action: acao,
        entity_table: "iam_temporary_access",
        entity_id: grantId,
        changes: JSON.stringify(mudancas),
        actor_service: "cmiam-contingency",
      })
      .execute();
  }

  /**
   * Uso da liberação no login (doc 02 §4, passo 7a, e §9). Um UPDATE atômico por `id` marca `used_at`
   * só se ela ainda vale (não usada, não revogada, não vencida, com código); na MESMA transação grava
   * o `grant_used` de P06, cujo id vira `user_sessions.contingency_event_id`. `null` = recusa
   * uniforme. `tipo` é o que o corpo do login implica: só `grant_code` → `no_credential`; senha
   * conferida + `grant_code` → `mfa_waiver`.
   */
  async consumir(p: {
    organizationId: string;
    localUserId: string;
    tipo: GrantType;
    codigo: unknown;
    /** Só gasta o custo (leituras e MACs), sem consumir nada: a cobertura da senha errada (F7, M2). */
    semConsumir?: boolean;
  }): Promise<{ eventId: string; grantId: string } | null> {
    // Formato inválido (inclusive um CRM-...) percorre o MESMO caminho de um código errado, com um
    // código que nunca confere: o relógio não separa "formato errado" de "código errado" (F7, M2).
    const normalizado = normalizarCodigoDeLiberacao(p.codigo);
    const valido = normalizado !== null && !p.semConsumir;
    const procurado = normalizado ?? CODIGO_DE_LIBERACAO_FALSO;
    const estado = await lerEstadoDaLigacao(this.db, p.organizationId);
    return withTenant(
      this.db,
      { organizationId: p.organizationId, actorService: "cmiam-contingency" },
      async (trx) => {
        const agora = this.agora().toISOString();
        const abertas = await trx
          .selectFrom("iam_temporary_access")
          .select(["id", "code_mac", "pepper_id"])
          .where("local_user_id", "=", p.localUserId)
          .where("grant_type", "=", p.tipo)
          .where("code_mac", "is not", null)
          .where("used_at", "is", null)
          .where("revoked_at", "is", null)
          .where("expires_at", ">", this.agora())
          .execute();
        let alvo: string | null = null;
        for (const aberta of abertas) {
          const pepper = aberta.pepper_id ? pepperOuNull(this.peppers, aberta.pepper_id) : null;
          if (!pepper || !aberta.code_mac) continue;
          const mac = macDaLiberacao(pepper, p.organizationId, p.localUserId, procurado);
          if (constantTimeEqual(new Uint8Array(mac), new Uint8Array(aberta.code_mac)))
            alvo = aberta.id;
        }
        if (!alvo || !valido) return null;
        const gasta = await trx
          .updateTable("iam_temporary_access")
          .set({ used_at: agora })
          .where("id", "=", alvo)
          .where("used_at", "is", null)
          .where("revoked_at", "is", null)
          .where("expires_at", ">", this.agora())
          .returning("id")
          .executeTakeFirst();
        if (!gasta) return null;
        const eventId = await gravarEventoDeContingencia(trx, {
          organizationId: p.organizationId,
          localUserId: p.localUserId,
          kind: "grant_used",
          identityEpoch: await this.epocaDoAlvo(trx, p.localUserId),
          estado,
        });
        return { eventId, grantId: gasta.id };
      },
    );
  }

  /**
   * Retorno ao normal (doc 02 §12, passo 1): as liberações não usadas da organização expiram. As
   * sessões nascidas de liberação são revogadas por `AuthService` (quem chama). Devolve quantas expiraram.
   */
  async expirarNaoUsadas(organizationId: string): Promise<number> {
    const linhas = await withTenant(
      this.db,
      { organizationId, actorService: "cmiam-contingency" },
      (trx) =>
        trx
          .updateTable("iam_temporary_access")
          .set({ revoked_at: this.agora().toISOString() })
          .where("organization_id", "=", organizationId)
          .where("used_at", "is", null)
          .where("revoked_at", "is", null)
          .returning("id")
          .execute(),
    );
    return linhas.length;
  }
}
