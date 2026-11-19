import { createHmac } from "node:crypto";
import { HttpException, HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import { checkVerifier, VerifierError } from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import { organizacaoLigada } from "../cmiam-login/cmiam-login.config.js";
import { CMIAM_CONTINGENCY_GATE, type CmiamContingencyGate } from "./contingency-gate.js";
import { ContingencyLimits } from "./contingency-limits.js";
import { CMIAM_CONTINGENCY_OPTIONS, type ContingencyOptions } from "./contingency-options.js";
import { ContingencyPeppers } from "./contingency-peppers.js";
import { VerifierBusyError, VerifierConcurrency } from "./verifier-concurrency.js";

/** `user_sessions.auth_method` da sessão aberta por este verificador. */
export const AUTH_METHOD_CONTINGENCY = "cmiam_contingency";

export interface CandidatoDeContingencia {
  id: string;
  organization_id: string;
  status: string;
}

/** `aberta: false` = o verificador está fechado: quem chama segue o caminho normal (recusa de conta gerida). */
export type ResultadoDaContingencia =
  | { aberta: false }
  | { aberta: true; ok: false }
  | { aberta: true; ok: true; eventId: string; sessaoAte: Date };

const STATUS_QUE_ENTRAM = new Set(["ativo", "convite-pendente"]);

/**
 * F3 do CMIaM, C-2a — o login de contingência pelo FORMULÁRIO LOCAL (decisão do master; nenhuma
 * tela nova). Chamado por `AuthService.login` para a conta GERIDA (organização `managed` + vínculo
 * ativo), no lugar do "compara contra null" de sempre, e SÓ age com o verificador aberto pelo
 * estado da ligação (`CmiamContingencyGate`, C-1). Passos do doc 02 §4, na ordem:
 *
 *   3. estado: `verifierOpen` (CONTINGENCY, DECLARED, SERVICE_REFUSED ou licença suspensa; nunca
 *      após recusa da pessoa, nunca em ANOMALY/NORMAL/DEGRADING/RECOVERING);
 *   4. limites por IP, identificador e global (Postgres);
 *   6. recusa durável vigente → nega;
 *   7. conta ativa → senão nega;
 *   8. verificador presente, não vencido, `identity_epoch >= last_known_epoch`, pepper conhecido →
 *      senão CAMINHO NEGATIVO: atraso calibrado, SEM scrypt, nega;
 *   9. `checkVerifier` do SDK (scrypt, tempo constante), com concorrência 2, fila 10 e 429 próprios;
 *  10. MFA: sem os códigos de contingência (F4) a conta com `mfa_required` é NEGADA, nunca aberta
 *      sem o segundo fator;
 *  11. sessão de contingência (o chamador abre) e auditoria.
 *
 * Todas as negativas terminam na MESMA recusa do login local ("e-mail ou senha inválidos"), com
 * custo parecido: nada aqui diz qual passo falhou. O que o corpo nunca carrega: senha, `h`, salt,
 * pepper. O log leva só nomes de erro.
 */
@Injectable()
export class CmiamContingencyService {
  private readonly logger = new Logger("CmiamContingency");

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CMIAM_CONTINGENCY_GATE) private readonly gate: CmiamContingencyGate,
    @Inject(ContingencyPeppers) private readonly peppers: ContingencyPeppers,
    @Inject(ContingencyLimits) private readonly limits: ContingencyLimits,
    @Inject(VerifierConcurrency) private readonly concurrency: VerifierConcurrency,
    @Inject(CMIAM_CONTINGENCY_OPTIONS) private readonly options: ContingencyOptions,
  ) {}

  /** HMAC do e-mail normalizado: o contador nunca guarda o e-mail. */
  private chaveDoIdentificador(identificador: string): string {
    const segredo = process.env.AUTH_JWT_SECRET ?? "";
    return createHmac("sha256", segredo)
      .update(`cmiam-contingency-id-v1|${identificador}`)
      .digest("hex");
  }

  /** Caminho negativo: atraso calibrado, SEM scrypt de 128 MiB (não gasta a capacidade dos logins reais). */
  private async negativo(): Promise<null> {
    await this.options.sleep(this.options.negativeDelayMs);
    return null;
  }

  /**
   * Conta gerida tentando entrar com senha. Devolve `aberta: false` sem tocar em contador nem
   * credencial quando o verificador está fechado.
   */
  async conferir(
    candidato: CandidatoDeContingencia,
    identificador: string,
    senha: string,
    ip: string | null | undefined,
  ): Promise<ResultadoDaContingencia> {
    const organizationId = candidato.organization_id;
    if (!(await this.gate.verifierOpen(organizationId))) return { aberta: false };

    await this.limits.registrarTentativaDoIp(ip ?? "desconhecido");
    const chave = this.chaveDoIdentificador(identificador);
    await this.atrasarSeNecessario(chave, organizationId);

    const resultado = await this.verificar(candidato, senha);
    if (!resultado) {
      await this.registrarFalha(chave, organizationId);
      return { aberta: true, ok: false };
    }
    await this.limits.zerarIdentificador(chave);
    return { aberta: true, ok: true, ...resultado };
  }

  /**
   * E-mail que não resolve nenhuma conta, com a instalação ligada a uma organização cujo verificador
   * está aberto: o identificador inexistente leva o MESMO atraso e o MESMO contador (doc 02 §6,
   * "exista ou não"). Com o verificador fechado (o tempo todo, fora de uma queda), não faz nada.
   */
  async recusarSemConta(identificador: string, ip: string | null | undefined): Promise<void> {
    const organizationId = organizacaoLigada();
    if (!organizationId || !(await this.gate.verifierOpen(organizationId))) return;
    await this.limits.registrarTentativaDoIp(ip ?? "desconhecido");
    const chave = this.chaveDoIdentificador(identificador);
    await this.atrasarSeNecessario(chave, organizationId);
    await this.negativo();
    await this.registrarFalha(chave, organizationId);
  }

  private async atrasarSeNecessario(chave: string, organizationId: string): Promise<void> {
    const falhas = await this.limits.falhas(chave, organizationId);
    const atraso = this.limits.atrasoMs(
      falhas.identifier,
      this.limits.limiarDoIdentificador(falhas.global),
    );
    if (atraso > 0) await this.options.sleep(atraso);
  }

  private async registrarFalha(chave: string, organizationId: string): Promise<void> {
    const { globalCruzou } = await this.limits.registrarFalha(chave, organizationId);
    if (globalCruzou) await this.alertarFalhasGlobais(organizationId);
  }

  /** Alerta crítico (doc 02 §6): o sino de cada administrador ativo, uma vez por janela. */
  private async alertarFalhasGlobais(organizationId: string): Promise<void> {
    try {
      await withTenant(this.db, { organizationId }, async (trx) => {
        const admins = await trx
          .selectFrom("users")
          .select("id")
          .where("role", "=", "org_admin")
          .where("status", "=", "ativo")
          .execute();
        if (admins.length === 0) return;
        await trx
          .insertInto("notifications")
          .values(
            admins.map((admin) => ({
              organization_id: organizationId,
              user_id: admin.id,
              kind: "cmiam_acesso_administrativo",
              title: "Muitas falhas no login de contingência",
              body: `Mais de ${this.options.globalFailures} tentativas de entrada recusadas em ${Math.round(this.options.windowMs / 60000)} minutos durante a contingência do login único. O limite por conta caiu para ${this.options.idThresholdUnderAlert} falhas.`,
              route: "/admin/users",
              source_table: "iam_contingency_limit",
              source_id: organizationId,
            })),
          )
          .execute();
      });
    } catch {
      this.logger.error(`não consegui gravar o alerta de falhas globais (org ${organizationId})`);
    }
  }

  /** Material utilizável da conta (passo 8) ou `null`: ausente, vencido, epoch velho ou com MFA exigida. */
  private async lerMaterial(candidato: CandidatoDeContingencia) {
    const material = await withTenant(
      this.db,
      { organizationId: candidato.organization_id },
      (trx) =>
        trx
          .selectFrom("iam_account_link as l")
          .innerJoin("iam_contingency_credential as c", (join) =>
            join
              .onRef("c.local_user_id", "=", "l.local_user_id")
              .onRef("c.organization_id", "=", "l.organization_id"),
          )
          .select([
            "l.external_id",
            "l.last_known_epoch",
            "c.alg",
            "c.salt",
            "c.verifier_mac",
            "c.pepper_id",
            "c.identity_epoch",
            "c.mfa_required",
            "c.expires_at",
          ])
          .where("l.local_user_id", "=", candidato.id)
          .where("l.status", "=", "active")
          .executeTakeFirst(),
    );
    if (!material) return null;
    if (new Date(material.expires_at).getTime() <= this.options.now()) return null;
    if (BigInt(material.identity_epoch) < BigInt(material.last_known_epoch ?? 0)) return null;
    // Sem os códigos de contingência (F4) não há segundo fator a pedir: recusa em vez de abrir sem ele.
    if (material.mfa_required) return null;
    return material;
  }

  /** O pepper com que o verificador foi gravado, ou `null` (arquivo ilegível ou id que este servidor não tem). */
  private pepperDe(id: string): Uint8Array | null {
    try {
      return this.peppers.byId(id);
    } catch (err) {
      this.logger.error(`pepper indisponível: ${err instanceof Error ? err.name : "erro"}`);
      return null;
    }
  }

  /** Passos 6 a 11. `null` = recusa genérica (já pagou o atraso do caminho negativo, ou o scrypt real). */
  private async verificar(
    candidato: CandidatoDeContingencia,
    senha: string,
  ): Promise<{ eventId: string; sessaoAte: Date } | null> {
    const organizationId = candidato.organization_id;
    if (!STATUS_QUE_ENTRAM.has(candidato.status)) return this.negativo();
    if (await this.gate.refusalActive(organizationId, candidato.id)) return this.negativo();

    const material = await this.lerMaterial(candidato);
    if (!material) return this.negativo();
    const pepper = this.pepperDe(material.pepper_id);
    if (!pepper) return this.negativo();

    let confere: boolean;
    try {
      confere = await this.concurrency.run(() =>
        checkVerifier({
          password: senha,
          product: "cmcrm",
          externalId: material.external_id,
          stored: {
            alg: material.alg,
            salt: new Uint8Array(material.salt),
            value: new Uint8Array(material.verifier_mac),
          },
          pepper,
        }),
      );
    } catch (err) {
      if (err instanceof VerifierBusyError) {
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            message: "verificador ocupado — tente novamente em instantes",
            retryAfterSeconds: 2,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      // Senha vazia, grande demais ou com surrogate isolado: é só uma senha errada.
      if (err instanceof VerifierError) return this.negativo();
      throw err;
    }
    if (!confere) return null;

    const eventId = await this.gate.registerLogin(
      organizationId,
      candidato.id,
      material.identity_epoch,
    );
    await withTenant(this.db, { organizationId }, async (trx) => {
      await trx
        .updateTable("iam_contingency_credential")
        .set({ last_used_at: new Date(this.options.now()).toISOString() })
        .where("local_user_id", "=", candidato.id)
        .execute();
      await trx
        .insertInto("audit_log")
        .values({
          organization_id: organizationId,
          actor_user_id: candidato.id,
          action: "cmiam.contingency.login",
          entity_table: "iam_contingency_credential",
          entity_id: candidato.id,
          changes: JSON.stringify({
            contingency_event_id: eventId,
            auth_method: AUTH_METHOD_CONTINGENCY,
          }),
        })
        .execute();
    });
    return {
      eventId,
      sessaoAte: new Date(this.options.now() + this.options.sessionHours * 3_600_000),
    };
  }

  /**
   * `refresh()` de sessão de contingência: só renova com o verificador ainda aberto. Fora disso
   * (`RECOVERING` em diante, `ANOMALY`) a primeira renovação exige prova nova do CMIaM (doc 02 §11),
   * ou seja, login normal.
   */
  async sessaoPodeRenovar(organizationId: string): Promise<boolean> {
    return this.gate.verifierOpen(organizationId);
  }

  /** Teto da sessão limitada: o menor entre o vencimento da linha anterior e agora + limite (doc 02 §11). */
  tetoDaSessao(vencimentoAnterior: Date): Date {
    return new Date(
      Math.min(
        vencimentoAnterior.getTime(),
        this.options.now() + this.options.sessionHours * 3_600_000,
      ),
    );
  }
}
