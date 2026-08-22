import { Inject, Injectable } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { withTenant, type Database, type PipelineHealthMetrics, type TenantContext } from "db";
import { toDateOnly } from "../../common/date-only.js";
import { TREND_WINDOW_DAYS } from "../../common/trend-window.js";
import { KYSELY_DB } from "../../db/db.module.js";
import type { HealthSeriesPoint } from "../analytics/registry-summary.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";

export interface HealthSeriesRead {
  /**
   * `true` quando o perfil do viewer tem recorte e a série **não** pode ser servida. Não é um
   * erro: a resposta continua trazendo o valor de hoje, que é o mesmo número que a lista da
   * tela já mostra. O que fica de fora é o agregado histórico da organização.
   */
  restricted: boolean;
  points: HealthSeriesPoint[];
}

/**
 * **Leitura da série diária de saúde/qualidade, com o recorte de perfil junto** — doc 21 Fase 2.
 *
 * Existe para que nenhuma rota nova precise lembrar de repetir a checagem do achado M1 da
 * revisão de segurança da Fase 5: `pipeline_health_snapshots` é um agregado da ORGANIZAÇÃO
 * inteira (é o que faz sentido comparar entre dias), e servi-lo a quem enxerga só a própria
 * carteira entrega número que essa pessoa não deveria somar — foi assim que um `pre-vendas`
 * que via 0 oportunidades leu o valor total do pipeline aberto da organização.
 *
 * `AnalyticsService.healthTrend` já fazia a checagem à mão. Aqui ela vira a única porta: quem
 * quiser a série passa por este serviço e recebe `restricted` junto com os pontos, em vez de
 * poder esquecer a linha e vazar em silêncio.
 *
 * A regra de escopo continua morando em `OpportunitiesService.viewerHasScopeRestriction` — não
 * é reimplementada aqui, que é o que faria as duas divergirem depois.
 */
@Injectable()
export class HealthSeriesService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
  ) {}

  /**
   * `somenteAteOntem` existe por um defeito concreto, e não por gosto.
   *
   * Quem compõe uma faixa mede o valor de HOJE ao vivo, no banco, e usa os snapshots só para o
   * passado — a série final é `[...snapshots, valorDeHoje]`. Se a varredura diária já rodou, o
   * snapshot de hoje está entre eles, e o último ponto aparece DUAS vezes: a linha ganha um
   * degrau final que não existe, e a base de comparação anda um dia.
   *
   * `GET /analytics/health-trend` não tem esse problema porque não acrescenta nada: ele exibe a
   * série de snapshots pura, e para ele o ponto de hoje é legítimo. Por isso o corte é opcional,
   * e não o comportamento único.
   */
  async read(
    tenantContext: TenantContext,
    viewerEmail: string,
    days = TREND_WINDOW_DAYS,
    opcoes: { somenteAteOntem?: boolean } = {},
  ): Promise<HealthSeriesRead> {
    const restricted = await this.opportunities.viewerHasScopeRestriction(
      tenantContext,
      viewerEmail,
    );
    if (restricted) return { restricted: true, points: [] };

    return withTenant(this.db, tenantContext, async (trx) => {
      const rows = await trx
        .selectFrom("pipeline_health_snapshots")
        .select(["captured_on as capturedOn", "metrics"])
        .$if(Boolean(opcoes.somenteAteOntem), (qb) =>
          qb.where(sql<boolean>`captured_on < current_date`),
        )
        .orderBy("captured_on", "desc")
        .limit(Math.min(Math.max(Number.isFinite(days) ? days : TREND_WINDOW_DAYS, 1), 365))
        .execute();
      // `desc` + `reverse()` para pegar os N mais RECENTES e ainda entregá-los em ordem
      // cronológica — que é a ordem em que a série é desenhada.
      const points = rows
        .map((row) => ({
          capturedOn: toDateOnly(row.capturedOn),
          metrics: row.metrics as unknown as PipelineHealthMetrics,
        }))
        .reverse();
      return { restricted: false, points };
    });
  }
}
