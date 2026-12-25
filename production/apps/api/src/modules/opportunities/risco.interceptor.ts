import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import { map, type Observable } from "rxjs";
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
export function comRisco(resposta: unknown, agora = new Date()): unknown {
  if (Array.isArray(resposta)) return resposta.map((item) => comRisco(item, agora));
  if (!ehOportunidade(resposta)) return resposta;
  const desde = resposta.stageChangedAt;
  const daysInStage = desde ? (agora.getTime() - new Date(desde).getTime()) / 86_400_000 : null;
  const riskSeverity =
    resposta.status === "aberta"
      ? assessOpportunityRisk({ ...resposta, daysInStage }, agora).severity
      : null;
  return { ...resposta, riskSeverity };
}

@Injectable()
export class RiscoInterceptor implements NestInterceptor {
  intercept(_contexto: ExecutionContext, proximo: CallHandler): Observable<unknown> {
    return proximo.handle().pipe(map((resposta) => comRisco(resposta)));
  }
}
