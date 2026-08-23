import { IsIn, IsOptional } from "class-validator";
import type { AiUsageGroupBy } from "../cmsaas-usage.client.js";

export const AI_USAGE_GROUP_BY: AiUsageGroupBy[] = ["user", "agent", "task", "trigger", "provider"];

/**
 * A API roda com `forbidNonWhitelisted: true` (`main.ts`), então um `groupBy` fora da lista já
 * é recusado aqui com 400 — antes de virar uma chamada ao CMSaaS que só voltaria com 400
 * também, e com a mensagem de outro serviço. `user` é o recorte padrão: é a pergunta que
 * motiva a tela ("quem gastou"), e é o único cujos identificadores precisam ser traduzidos
 * para nome de pessoa.
 */
export class AiUsageQueryDto {
  @IsIn(AI_USAGE_GROUP_BY)
  @IsOptional()
  groupBy?: AiUsageGroupBy;
}
