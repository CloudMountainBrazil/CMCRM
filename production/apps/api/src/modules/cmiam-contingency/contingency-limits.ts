import { randomInt } from "node:crypto";
import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import type { Database } from "db";
import { sql, type Kysely } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import { CMIAM_CONTINGENCY_OPTIONS, type ContingencyOptions } from "./contingency-options.js";

/**
 * F3 do CMIaM, C-2a — os limites do login de contingência NO POSTGRES (doc 02 §6; o limitador do
 * login comum é por processo). Tabela `iam_contingency_limit` (migration 0129), janela fixa de 15 min
 * por (`scope`, `key`), incremento ATÔMICO (`insert ... on conflict do update`): duas tentativas
 * simultâneas, de dois processos, nunca perdem uma contagem.
 *
 * - `ip`: TENTATIVAS (qualquer resultado). Acima de `ipMax` → 429. Só vale com o IP real
 *   (`TRUSTED_PROXIES`, bloco F).
 * - `identifier_ip`: FALHAS do PAR (identificador normalizado, IP), exista a conta ou não. A partir do
 *   limiar o par fica em espera por 1 s a 30 s (`blocked_until`, dobrando a cada falha): a tentativa
 *   que chega antes é recusada NA HORA com 429 + Retry-After, sem segurar a requisição nem gastar
 *   scrypt. Não é bloqueio da conta: quem erra senha de um administrador só atrasa o PRÓPRIO IP
 *   (o contador por identificador puro deixava qualquer um travar o login alheio, e o limiar da
 *   organização caía junto).
 * - `start_ip`: pedidos de `GET /auth/cmiam/start` por IP, em janela de 1 min.
 * - `global`: FALHAS da organização. Acima de `globalFailures` → alerta crítico (uma vez por janela)
 *   e o limiar por identificador cai para 3.
 *
 * `key` do par é o HMAC (chave própria, `ContingencyLimitKey`) de identificador e IP — nunca o e-mail —, do
 * IP é o próprio IP, do global é a organização. Linhas vencidas são podadas de vez em quando, no mesmo caminho de escrita.
 */
export interface ContagemDaJanela {
  count: number;
  /** Segundos até a janela virar. */
  retryAfterSeconds: number;
}

@Injectable()
export class ContingencyLimits {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(CMIAM_CONTINGENCY_OPTIONS) private readonly options: ContingencyOptions,
  ) {}

  private async incrementar(
    scope: string,
    key: string,
    janelaMs: number = this.options.windowMs,
  ): Promise<ContagemDaJanela> {
    const janelaS = janelaMs / 1000;
    const { rows } = await sql<{ count: number; restante: number }>`
      insert into iam_contingency_limit as l (scope, key, window_start, count)
      values (${scope}, ${key}, now(), 1)
      on conflict (scope, key) do update set
        count = case when l.window_start <= now() - make_interval(secs => ${janelaS}) then 1 else l.count + 1 end,
        window_start = case when l.window_start <= now() - make_interval(secs => ${janelaS}) then now() else l.window_start end
      returning l.count,
        greatest(1, ceil(extract(epoch from (l.window_start + make_interval(secs => ${janelaS}) - now()))))::int as restante
    `.execute(this.db);
    if (randomInt(100) === 0) {
      // Poda oportunista: nada vence depois de duas janelas.
      await sql`delete from iam_contingency_limit where window_start < now() - make_interval(secs => ${janelaS * 2})`
        .execute(this.db)
        .catch(() => undefined);
    }
    const linha = rows[0]!;
    return { count: Number(linha.count), retryAfterSeconds: Number(linha.restante) };
  }

  /** Conta uma tentativa do IP; acima do teto, 429 com `retryAfterSeconds`. */
  async registrarTentativaDoIp(ip: string): Promise<void> {
    const { count, retryAfterSeconds } = await this.incrementar("ip", ip);
    if (count > this.options.ipMax) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `muitas tentativas de entrada — tente novamente em ${retryAfterSeconds}s`,
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Conta um `start` do IP na janela de 1 min. `excedido` = acima do teto; `contagem` é a do IP na janela. */
  async contarInicioDoIp(
    ip: string,
  ): Promise<{ excedido: boolean; contagem: number; retryAfterSeconds: number }> {
    const { count, retryAfterSeconds } = await this.incrementar(
      "start_ip",
      ip,
      this.options.startWindowMs,
    );
    return {
      excedido: count > this.options.startIpMax,
      contagem: count,
      retryAfterSeconds,
    };
  }

  /** O teto de `start` por IP (para a auditoria amostrar a cada múltiplo dele). */
  get tetoDeInicioPorIp(): number {
    return this.options.startIpMax;
  }

  /** Segundos que o par (identificador, IP) ainda precisa esperar, ou `null` se já pode tentar. */
  async esperaDoPar(chaveDoPar: string): Promise<number | null> {
    const linha = await sql<{ restante: number }>`
      select ceil(extract(epoch from (blocked_until - now())))::int as restante
        from iam_contingency_limit
       where scope = 'identifier_ip' and key = ${chaveDoPar} and blocked_until > now()
    `.execute(this.db);
    const restante = linha.rows[0]?.restante;
    return restante === undefined ? null : Math.max(1, Number(restante));
  }

  /** Limiar de falhas por identificador, que cai quando o global já estourou. */
  limiarDoIdentificador(falhasGlobais: number): number {
    return falhasGlobais > this.options.globalFailures
      ? this.options.idThresholdUnderAlert
      : this.options.idThreshold;
  }

  /** Espera (ms) do par depois de `falhas` falhas; zero abaixo do limiar. 1 s, 2 s, 4 s... até o teto. */
  esperaMs(falhasDoPar: number, limiar: number): number {
    if (falhasDoPar < limiar) return 0;
    const segundos = Math.min(this.options.maxDelaySeconds, 2 ** (falhasDoPar - limiar));
    return segundos * 1000;
  }

  /**
   * Registra UMA falha do par (identificador, IP) e a falha global de cada organização com o
   * verificador aberto. Devolve em quais o limiar global estourou nesta falha (o alerta sai uma vez)
   * e arma a espera do par quando ele passou do limiar.
   */
  async registrarFalha(
    chaveDoPar: string,
    organizationIds: readonly string[],
  ): Promise<{ globaisQueCruzaram: string[] }> {
    const globaisQueCruzaram: string[] = [];
    let globalMaisAlto = 0;
    for (const organizationId of organizationIds) {
      const global = await this.incrementar("global", organizationId);
      globalMaisAlto = Math.max(globalMaisAlto, global.count);
      if (global.count === this.options.globalFailures + 1) globaisQueCruzaram.push(organizationId);
    }
    const par = await this.incrementar("identifier_ip", chaveDoPar);
    const espera = this.esperaMs(par.count, this.limiarDoIdentificador(globalMaisAlto)) / 1000;
    if (espera > 0) {
      await sql`
        update iam_contingency_limit
           set blocked_until = now() + make_interval(secs => ${espera})
         where scope = 'identifier_ip' and key = ${chaveDoPar}
      `.execute(this.db);
    }
    return { globaisQueCruzaram };
  }

  /** Acerto: zera o contador do par (o global e o IP seguem a janela). */
  async zerarPar(chaveDoPar: string): Promise<void> {
    await this.db
      .deleteFrom("iam_contingency_limit")
      .where("scope", "=", "identifier_ip")
      .where("key", "=", chaveDoPar)
      .execute();
  }
}
