import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
  Inject,
} from "@nestjs/common";
import { diaDaOrganizacao, fusoDaOrganizacao, withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { mergeMap, type Observable } from "rxjs";
import { KYSELY_DB } from "../../db/db.module.js";
import { assessOpportunityRisk, type RiskInput } from "../analytics/risk-assessment.js";

type Lida = Omit<RiskInput, "daysInStage"> & {
  status: string;
  stageChangedAt: Date | string | null;
};

const ehOportunidade = (v: unknown): v is Lida =>
  typeof v === "object" && v !== null && "stageChangedAt" in v;

/**
 * Comparação de 24/12: o selo do cartão usava uma regra e o contador "Em risco" outra. Toda
 * oportunidade que sai daqui leva a MESMA severidade do contador; fechada não tem risco.
 */
export function comRisco(
  resposta: unknown,
  agora = new Date(),
  hoje = diaDaOrganizacao(null, agora),
): unknown {
  if (Array.isArray(resposta)) return resposta.map((item) => comRisco(item, agora, hoje));
  if (!ehOportunidade(resposta)) return resposta;
  const desde = resposta.stageChangedAt;
  const daysInStage = desde ? (agora.getTime() - new Date(desde).getTime()) / 86_400_000 : null;
  const riskSeverity =
    resposta.status === "aberta"
      ? assessOpportunityRisk({ ...resposta, daysInStage }, agora, hoje).severity
      : null;
  return { ...resposta, riskSeverity };
}

@Injectable()
export class RiscoInterceptor implements NestInterceptor {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  intercept(contexto: ExecutionContext, proximo: CallHandler): Observable<unknown> {
    const { tenantContext } = contexto.switchToHttp().getRequest();
    return proximo.handle().pipe(
      mergeMap(async (resposta) => {
        const temOportunidade = Array.isArray(resposta)
          ? resposta.some(ehOportunidade)
          : ehOportunidade(resposta);
        if (!temOportunidade) return resposta;
        const agora = new Date();
        const fuso = await withTenant(this.db, tenantContext, (trx) =>
          fusoDaOrganizacao(trx, tenantContext.organizationId),
        );
        return comRisco(resposta, agora, diaDaOrganizacao(fuso, agora));
      }),
    );
  }
}
