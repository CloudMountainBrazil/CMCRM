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
 * - `identifier`: FALHAS por identificador normalizado, exista ou não. A partir do limiar vira atraso
 *   progressivo de 1 s a 30 s por tentativa; NÃO há bloqueio (travar a conta de um administrador com
 *   senhas erradas seria o ataque).
 * - `global`: FALHAS da organização. Acima de `globalFailures` → alerta crítico (uma vez por janela)
 *   e o limiar por identificador cai para 3.
 *
 * `key` do identificador é HMAC do e-mail (nunca o e-mail), do IP é o próprio IP, do global é a
 * organização. Linhas vencidas são podadas de vez em quando, no mesmo caminho de escrita.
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

  private async incrementar(scope: string, key: string): Promise<ContagemDaJanela> {
    const janelaS = this.options.windowMs / 1000;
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

  private async ler(scope: string, key: string): Promise<number> {
    const janelaS = this.options.windowMs / 1000;
    const linha = await this.db
      .selectFrom("iam_contingency_limit")
      .select("count")
      .where("scope", "=", scope)
      .where("key", "=", key)
      .where(sql<boolean>`window_start > now() - make_interval(secs => ${janelaS})`)
      .executeTakeFirst();
    return linha ? Number(linha.count) : 0;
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

  /** Falhas já contadas para o identificador e para a organização, na janela. */
  async falhas(
    identifierKey: string,
    organizationId: string,
  ): Promise<{ identifier: number; global: number }> {
    const [identifier, global] = await Promise.all([
      this.ler("identifier", identifierKey),
      this.ler("global", organizationId),
    ]);
    return { identifier, global };
  }

  /** Limiar de falhas por identificador, que cai quando o global já estourou. */
  limiarDoIdentificador(falhasGlobais: number): number {
    return falhasGlobais > this.options.globalFailures
      ? this.options.idThresholdUnderAlert
      : this.options.idThreshold;
  }

  /** Atraso progressivo (ms) para `falhas` já contadas; zero abaixo do limiar. 1 s, 2 s, 4 s... até o teto. */
  atrasoMs(falhasDoIdentificador: number, limiar: number): number {
    if (falhasDoIdentificador < limiar) return 0;
    const segundos = Math.min(this.options.maxDelaySeconds, 2 ** (falhasDoIdentificador - limiar));
    return segundos * 1000;
  }

  /** Registra uma falha; devolve `true` quando ESTA falha atravessa o limiar global (o alerta sai uma vez). */
  async registrarFalha(
    identifierKey: string,
    organizationId: string,
  ): Promise<{ globalCruzou: boolean }> {
    await this.incrementar("identifier", identifierKey);
    const global = await this.incrementar("global", organizationId);
    return { globalCruzou: global.count === this.options.globalFailures + 1 };
  }

  /** Acerto: zera o contador do identificador (o global e o IP seguem a janela). */
  async zerarIdentificador(identifierKey: string): Promise<void> {
    await this.db
      .deleteFrom("iam_contingency_limit")
      .where("scope", "=", "identifier")
      .where("key", "=", identifierKey)
      .execute();
  }
}
