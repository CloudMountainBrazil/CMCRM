import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { passosDaAcao, pedidoMaximo, pedirTeto } from "ai-gateway";
import {
  peekBudgetUsage,
  resolveCmsaasApiKey,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import type { Kysely } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";

export interface AvisoDeCustoDto {
  disponivel: boolean;
  mensagem: string;
  maximoUsd: number | null;
  maximoBrl: number | null;
}

const VALIDADE_MS = 60_000;

const indisponivel = (mensagem: string): AvisoDeCustoDto => ({
  disponivel: false,
  mensagem,
  maximoUsd: null,
  maximoBrl: null,
});

const emDinheiro = (valor: number) => {
  const casas = valor < 0.01 ? 4 : 2;
  // Arredonda para cima: o aviso nunca promete menos que o máximo.
  const fator = 10 ** casas;
  return (Math.ceil(valor * fator - 1e-9) / fator).toLocaleString("pt-BR", {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  });
};

/**
 * O custo máximo real de um botão, antes do clique: soma dos tetos do CMSaaS para o pior caso de
 * cada chamada que a ação pode gerar. Pedir teto não gasta IA e não envia conteúdo.
 */
@Injectable()
export class AiCostNoticeService {
  private readonly guardado = new Map<
    string,
    { ate: number; soma: number; maior: number; ptax: number | null }
  >();

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  async aviso(tenantContext: TenantContext, acao: string): Promise<AvisoDeCustoDto> {
    const passos = passosDaAcao(acao);
    if (!passos) throw new NotFoundException("ação de IA desconhecida");
    const { ligada, saldo } = await withTenant(this.db, tenantContext, async (trx) => {
      const org = await trx
        .selectFrom("organizations")
        .select(["ai_enabled", "ai_monthly_budget_usd as limite"])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();
      const uso = await peekBudgetUsage(trx, tenantContext.organizationId);
      return { ligada: org.ai_enabled, saldo: Number(org.limite) - uso.usageUsd };
    });
    if (!ligada) return indisponivel("A IA está desativada nesta organização.");

    let teto = this.guardado.get(acao);
    if (!teto || teto.ate < Date.now()) {
      const { apiKey } = await resolveCmsaasApiKey(this.db);
      const baseUrl = this.config.get<string>("CMSAAS_BASE_URL");
      if (!apiKey || !baseUrl)
        return indisponivel(
          "A IA está indisponível: a chave da instalação no CMSaaS não está configurada.",
        );
      let soma = 0;
      let maior = 0;
      let ptax: number | null = null;
      for (const passo of passos) {
        const r = await pedirTeto({ baseUrl, apiKey }, pedidoMaximo(passo));
        if (r.tipo === "recusa") return indisponivel(r.motivo);
        if (r.tipo === "indisponivel")
          return indisponivel(
            "Não foi possível saber o custo máximo agora, por isso a ação de IA não é oferecida. Tente de novo em instantes.",
          );
        soma += r.teto.maxUsd * passo.chamadas;
        maior = Math.max(maior, r.teto.maxUsd);
        ptax = r.teto.ptax ?? ptax;
      }
      teto = { ate: Date.now() + VALIDADE_MS, soma, maior, ptax };
      this.guardado.set(acao, teto);
    }
    // Basta a primeira chamada não caber para a ação não sair.
    if (teto.maior > saldo + 1e-9)
      return indisponivel(
        `O saldo de IA do ciclo não cobre o custo máximo desta ação (US$ ${emDinheiro(teto.maior)} por chamada). Fale com o administrador.`,
      );
    const brl = teto.ptax === null ? null : teto.soma * teto.ptax;
    return {
      disponivel: true,
      mensagem:
        `Usa IA e pode custar até US$ ${emDinheiro(teto.soma)}` +
        (brl === null ? "" : ` (cerca de R$ ${emDinheiro(brl)}, sem garantia de câmbio)`) +
        ". A cobrança é pelo uso real.",
      maximoUsd: teto.soma,
      maximoBrl: brl,
    };
  }
}
