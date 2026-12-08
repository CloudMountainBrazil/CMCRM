import { HttpException, HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import { checkVerifier, VerifierError } from "@cmiam/product-sdk";
import { withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import { lerEstadoDaLigacao } from "../cmiam-login/cmiam-link-state.js";
import { comparePasswords } from "../auth/password-hash.js";
import { consumirCodigoDeContingencia } from "./contingency-codes.js";
import { CMIAM_CONTINGENCY_GATE, type CmiamContingencyGate } from "./contingency-gate.js";
import { AUTH_METHOD_GRANT, ContingencyGrants } from "./contingency-grants.js";
import { ContingencyLimitKey } from "./contingency-limit-key.js";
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
  | { aberta: true; ok: true; eventId: string; sessaoAte: Date; metodo: MetodoDaContingencia };

/** Como a sessão limitada nasceu: pelo verificador (e código de MFA) ou por liberação temporária (sem renovação). */
export type MetodoDaContingencia = "contingency" | "grant";

/**
 * O que o corpo do login traz além de e-mail e senha (F4, C6): `codigoContingencia` é o CRM-... do MFA;
 * `codigoLiberacao` é o `grant_code` da liberação temporária (sozinho = `no_credential`; com a senha = `mfa_waiver`).
 */
export interface SegundoFatorDoLogin {
  codigoContingencia?: string;
  codigoLiberacao?: string;
}

/** A tentativa de UMA requisição de login: o par (identificador, IP) e as organizações com o verificador aberto. */
export interface TentativaDeContingencia {
  chave: string;
  abertas: ReadonlySet<string>;
}

const STATUS_QUE_ENTRAM = new Set(["ativo", "convite-pendente"]);

/** Senha sem valor, só para gastar o scrypt real quando não há senha a conferir (liberação inválida). */
const SENHA_DESCARTADA = "descartada-sem-valor";

/**
 * F3 do CMIaM, C-2a — o login de contingência pelo FORMULÁRIO LOCAL (decisão do master; nenhuma
 * tela nova). Chamado por `AuthService.login` para a conta GERIDA (organização `managed` + vínculo
 * ativo), no lugar do "compara contra null" de sempre, e SÓ age com o verificador aberto pelo
 * estado da ligação (`CmiamContingencyGate`, C-1). Passos do doc 02 §4, na ordem:
 *
 *   3. estado: `verifierOpen` (CONTINGENCY, DECLARED, SERVICE_REFUSED ou licença suspensa; nunca
 *      após recusa da pessoa, nunca em ANOMALY/NORMAL/DEGRADING/RECOVERING);
 *   4. limites por IP, por par (identificador, IP) e global (Postgres): `abrir`, UMA vez por requisição de
 *      login, igual para conta inexistente, local e gerida (mesmo contador de IP, mesma espera);
 *   6. recusa durável vigente → nega;
 *   7. conta ativa → senão nega;
 *   8. verificador presente, não vencido, `identity_epoch >= last_known_epoch`, pepper conhecido →
 *      senão CAMINHO NEGATIVO: o scrypt FALSO do login local (`comparePasswords(senha, null)`, o mesmo
 *      custo da conta inexistente e da local, sem os 128 MiB do verificador), nega;
 *   9. `checkVerifier` do SDK (scrypt, tempo constante), com concorrência 2, fila 10 e 429 próprios;
 *  10. MFA: a conta com `mfa_required` só entra com um código CRM-... (consumo atômico, `code_id` e
 *      evento `contingency_code_used` na mesma transação) ou com uma liberação `mfa_waiver`; sem um dos
 *      dois é NEGADA, nunca aberta sem o segundo fator (F4, C6);
 *  7a. corpo só com `grant_code`: liberação `no_credential` no lugar de senha e MFA (doc 02 §4);
 *  11. sessão de contingência (o chamador abre) e auditoria. A sessão nascida de liberação dura 1 h e não renova.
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
    @Inject(ContingencyLimitKey) private readonly chaves: ContingencyLimitKey,
    @Inject(ContingencyGrants) private readonly grants: ContingencyGrants,
  ) {}

  /** Caminho negativo: o scrypt falso do login local — mesmo custo do e-mail inexistente e da conta local. */
  private async negativo(senha: string): Promise<null> {
    await comparePasswords(senha, null);
    return null;
  }

  /**
   * Abre a tentativa de login de UMA requisição (passo 4): só existe quando o verificador de ao menos
   * uma das organizações dadas está aberto; senão devolve `null` e nada é contado. Conta UMA tentativa
   * do IP (429 acima do teto) e recusa NA HORA, com 429 + `retryAfterSeconds`, o par (identificador,
   * IP) que ainda está na espera progressiva — sem segurar a requisição e sem gastar scrypt. Serve
   * ao e-mail inexistente, à conta local e à gerida do MESMO jeito: nada aqui depende de a conta existir.
   */
  async abrir(
    organizationIds: readonly string[],
    identificador: string,
    ip: string | null | undefined,
  ): Promise<TentativaDeContingencia | null> {
    const abertas = new Set<string>();
    for (const organizationId of new Set(organizationIds)) {
      if (await this.gate.verifierOpen(organizationId)) abertas.add(organizationId);
    }
    if (abertas.size === 0) return null;

    const ipDaTentativa = ip ?? "desconhecido";
    await this.limits.registrarTentativaDoIp(ipDaTentativa);
    const chave = this.chaves.hmac("par", identificador, ipDaTentativa);
    const espera = await this.limits.esperaDoPar(chave);
    if (espera !== null) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `muitas tentativas de entrada — tente novamente em ${espera}s`,
          retryAfterSeconds: espera,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return { chave, abertas };
  }

  /** Falha de entrada na requisição: conta no par e no global de cada organização aberta; alerta se cruzou. */
  async registrarFalha(tentativa: TentativaDeContingencia): Promise<void> {
    const { globaisQueCruzaram } = await this.limits.registrarFalha(tentativa.chave, [
      ...tentativa.abertas,
    ]);
    for (const organizationId of globaisQueCruzaram)
      await this.alertarFalhasGlobais(organizationId);
  }

  /** Acerto: o par zera (o global e o IP seguem a janela). */
  async registrarAcerto(tentativa: TentativaDeContingencia): Promise<void> {
    await this.limits.zerarPar(tentativa.chave);
  }

  /**
   * Conta gerida tentando entrar com senha (passos 6 a 11). `aberta: false` = o verificador desta
   * organização está fechado (ou a requisição não abriu tentativa): quem chama segue o caminho normal.
   * Não conta nada: contagem de falha e acerto é da requisição (`registrarFalha`/`registrarAcerto`).
   */
  async conferir(
    candidato: CandidatoDeContingencia,
    tentativa: TentativaDeContingencia | null,
    senha: string,
    segundoFator: SegundoFatorDoLogin = {},
  ): Promise<ResultadoDaContingencia> {
    if (!tentativa?.abertas.has(candidato.organization_id)) return { aberta: false };
    const resultado =
      senha === "" && segundoFator.codigoLiberacao !== undefined
        ? await this.verificarSemCredencial(candidato, segundoFator.codigoLiberacao)
        : await this.verificar(candidato, senha, segundoFator);
    if (!resultado) return { aberta: true, ok: false };
    return { aberta: true, ok: true, ...resultado };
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
              route: "/app/admin/users",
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

  /** Material utilizável da conta (passo 8) ou `null`: ausente, vencido ou epoch velho. `mfa_required` vai junto. */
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

  /**
   * O scrypt real do verificador (passo 9), com a concorrência da casa. Fila cheia vira 429; erro de
   * senha inválida para o SDK (`VerifierError`) sobe para quem chama tratar como senha errada.
   */
  private async executarVerificador(
    material: NonNullable<Awaited<ReturnType<CmiamContingencyService["lerMaterial"]>>>,
    pepper: Uint8Array,
    senha: string,
  ): Promise<boolean> {
    try {
      return await this.concurrency.run(() =>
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
      throw err;
    }
  }

  /**
   * Liberação `no_credential` inválida: paga o MESMO scrypt real de uma senha errada (F7, §5.7 —
   * `grant_code` inválido não pode ser mais rápido que as outras falhas). Conta sem verificador, ou
   * sem pepper, cai no scrypt falso de sempre.
   */
  private async recusaComCustoDoVerificador(candidato: CandidatoDeContingencia): Promise<null> {
    const material = await this.lerMaterial(candidato);
    const pepper = material ? this.pepperDe(material.pepper_id) : null;
    if (!material || !pepper) return this.negativo("");
    try {
      await this.executarVerificador(material, pepper, SENHA_DESCARTADA);
    } catch (err) {
      if (!(err instanceof VerifierError)) throw err;
    }
    return null;
  }

  /** Fim da sessão nascida de liberação: 1 h, e o `refresh` a recusa (doc 02 §9). */
  private sessaoDaLiberacao(): Date {
    return new Date(this.options.now() + this.options.grantSessionMinutes * 60_000);
  }

  /**
   * Passo 7a: `grant_code` sem senha (`no_credential`). Conta ativa, vínculo ativo e sem recusa durável;
   * a liberação é consumida de forma atômica e o `grant_used` de P06 nasce na mesma transação. Recusa
   * paga o mesmo scrypt falso do caminho negativo.
   */
  private async verificarSemCredencial(
    candidato: CandidatoDeContingencia,
    codigo: string,
  ): Promise<{ eventId: string; sessaoAte: Date; metodo: MetodoDaContingencia } | null> {
    const organizationId = candidato.organization_id;
    if (candidato.status !== "ativo") return this.negativo("");
    if (await this.gate.refusalActive(organizationId, candidato.id)) return this.negativo("");
    const vinculo = await withTenant(this.db, { organizationId }, (trx) =>
      trx
        .selectFrom("iam_account_link")
        .select("external_id")
        .where("local_user_id", "=", candidato.id)
        .where("status", "=", "active")
        .executeTakeFirst(),
    );
    if (!vinculo) return this.negativo("");
    const usada = await this.grants.consumir({
      organizationId,
      localUserId: candidato.id,
      tipo: "no_credential",
      codigo,
    });
    if (!usada) return this.recusaComCustoDoVerificador(candidato);
    await this.auditarEntrada(organizationId, candidato.id, usada.eventId, AUTH_METHOD_GRANT);
    return { eventId: usada.eventId, sessaoAte: this.sessaoDaLiberacao(), metodo: "grant" };
  }

  /**
   * Passo 10: o segundo fator da conta com `mfa_required`. Primeiro o código CRM-... (nunca o de outro
   * produto: `normalizeContingencyCode` o recusa como a um código errado); se não servir, a liberação
   * `mfa_waiver`. Devolve `null` quando nenhum vale.
   */
  private async segundoFatorDaConta(
    candidato: CandidatoDeContingencia,
    externalId: string,
    segundoFator: SegundoFatorDoLogin,
    semConsumir = false,
  ): Promise<{ tipo: "codigo" } | { tipo: "liberacao"; eventId: string } | null> {
    const organizationId = candidato.organization_id;
    if (segundoFator.codigoContingencia !== undefined) {
      const consumido = await consumirCodigoDeContingencia(this.db, this.peppers, {
        organizationId,
        localUserId: candidato.id,
        externalId,
        codigo: segundoFator.codigoContingencia,
        estado: await lerEstadoDaLigacao(this.db, organizationId),
        semConsumir,
      });
      if (consumido) return { tipo: "codigo" };
    }
    if (segundoFator.codigoLiberacao !== undefined) {
      const usada = await this.grants.consumir({
        organizationId,
        localUserId: candidato.id,
        tipo: "mfa_waiver",
        codigo: segundoFator.codigoLiberacao,
        semConsumir,
      });
      if (usada) return { tipo: "liberacao", eventId: usada.eventId };
    }
    return null;
  }

  /**
   * Toda recusa de `verificar` termina aqui (F7, M2): o scrypt que cabe ao caso e, depois dele, o MESMO
   * trabalho do segundo fator que a senha certa com código errado paga (leitura dos códigos livres, os
   * MACs, a consulta de liberação), com `semConsumir` — nada é gasto e nada é gravado. Sem isso o relógio
   * separava "senha certa" de "senha errada". Conta sem verificador não tem `externalId`: usa um vazio.
   */
  private async recusar(
    candidato: CandidatoDeContingencia,
    externalId: string | null,
    segundoFator: SegundoFatorDoLogin,
    scrypt: () => Promise<unknown>,
  ): Promise<null> {
    await scrypt();
    try {
      await this.segundoFatorDaConta(candidato, externalId ?? "", segundoFator, true);
    } catch (err) {
      this.logger.error(
        `cobertura do segundo fator falhou: ${err instanceof Error ? err.name : "erro"}`,
      );
    }
    return null;
  }

  /** Auditoria do login de contingência (só ids e o método). */
  private async auditarEntrada(
    organizationId: string,
    userId: string,
    eventId: string,
    authMethod: string,
  ): Promise<void> {
    await withTenant(this.db, { organizationId }, async (trx) => {
      await trx
        .insertInto("audit_log")
        .values({
          organization_id: organizationId,
          actor_user_id: userId,
          action: "cmiam.contingency.login",
          entity_table: "iam_contingency_credential",
          entity_id: userId,
          changes: JSON.stringify({ contingency_event_id: eventId, auth_method: authMethod }),
        })
        .execute();
    });
  }

  /** Passos 6 a 11. `null` = recusa genérica (já pagou o scrypt falso do caminho negativo, ou o real). */
  private async verificar(
    candidato: CandidatoDeContingencia,
    senha: string,
    segundoFator: SegundoFatorDoLogin,
  ): Promise<{ eventId: string; sessaoAte: Date; metodo: MetodoDaContingencia } | null> {
    const organizationId = candidato.organization_id;
    const falso = () => this.negativo(senha);
    if (!STATUS_QUE_ENTRAM.has(candidato.status))
      return this.recusar(candidato, null, segundoFator, falso);
    if (await this.gate.refusalActive(organizationId, candidato.id))
      return this.recusar(candidato, null, segundoFator, falso);

    const material = await this.lerMaterial(candidato);
    if (!material) return this.recusar(candidato, null, segundoFator, falso);
    const externalId = material.external_id;
    const pepper = this.pepperDe(material.pepper_id);
    if (!pepper) return this.recusar(candidato, externalId, segundoFator, falso);
    let confere: boolean;
    try {
      confere = await this.executarVerificador(material, pepper, senha);
    } catch (err) {
      // Senha vazia, grande demais ou com surrogate isolado: é só uma senha errada.
      if (err instanceof VerifierError)
        return this.recusar(candidato, externalId, segundoFator, falso);
      throw err;
    }
    if (!confere) return this.recusar(candidato, externalId, segundoFator, async () => undefined);

    // Passo 10: o segundo fator vem DEPOIS do scrypt (só quem acertou a senha gasta código).
    if (material.mfa_required) {
      // Código AUSENTE: recusa depois do mesmo scrypt real de uma senha errada. Antes ele saía antes
      // do verificador (caminho barato) e o relógio dizia que a conta pedia segundo fator (F7, §5.7).
      if (
        segundoFator.codigoContingencia === undefined &&
        segundoFator.codigoLiberacao === undefined
      ) {
        return null;
      }
      const segundo = await this.segundoFatorDaConta(candidato, material.external_id, segundoFator);
      if (!segundo) return null;
      if (segundo.tipo === "liberacao") {
        await this.auditarEntrada(organizationId, candidato.id, segundo.eventId, AUTH_METHOD_GRANT);
        return { eventId: segundo.eventId, sessaoAte: this.sessaoDaLiberacao(), metodo: "grant" };
      }
    }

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
      metodo: "contingency",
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
