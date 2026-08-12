import type { Transaction } from "kysely";
import type { Database } from "db";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5) — escada de alçadas de uma organização NOVA.
 *
 * Por que isto existe separado da migration 0042: aquela migration semeou as faixas das
 * organizações que já existiam. Sem este seed no bootstrap, **toda organização criada depois
 * dela nasceria sem faixa nenhuma** — e uma organização sem faixas tem teto de auto-aprovação 0
 * (todo desconto precisa de alçada) e `assertCanDecideDiscount()` recusando por "sem alçadas
 * configuradas". Ou seja: reintroduziria o §4.3 item 5 pela porta dos fundos, só para tenants
 * novos, que é a pior classe de bug para se descobrir tarde.
 *
 * **Escada padrão** (decisão do dono do produto, 12/08/2026): 0-15% automático; 15-30% Gestor
 * Comercial em 24h, escalando; 30-50% Diretor Comercial em 48h; acima de 50% bloqueado.
 *
 * ⚠ Diferença deliberada em relação à migration 0042: lá a faixa 1 herdou o teto **que cada
 * organização já praticava** (default histórico 10%), para nenhuma passar a auto-aprovar mais do
 * que antes. Aqui não há histórico a preservar — uma organização nova pode nascer direto no
 * desenho aprovado, com 15%.
 */
export const APPROVAL_TIER_SEEDS = [
  {
    level: 1,
    min_percent: 0,
    max_percent: 15,
    auto_approve: true,
    required_capability: null,
    deadline_hours: null,
  },
  {
    level: 2,
    min_percent: 15,
    max_percent: 30,
    auto_approve: false,
    required_capability: "approvals.decide",
    deadline_hours: 24,
  },
  {
    level: 3,
    min_percent: 30,
    max_percent: 50,
    auto_approve: false,
    required_capability: "approvals.decide.exception",
    deadline_hours: 48,
  },
] as const;

/**
 * Chamado dentro da transação de bootstrap (`POST /organizations/bootstrap`, pool
 * `cmcrm_bootstrap`) — mesma disciplina de `insertSystemProfiles`/`insertAdminUser`/
 * `seedDefaultPipeline`: quem abre a transação é o módulo `organizations`, o formato das linhas
 * é responsabilidade do módulo dono da regra.
 */
export async function insertApprovalTierSeeds(
  trx: Transaction<Database>,
  organizationId: string,
): Promise<void> {
  await trx
    .insertInto("approval_tiers")
    .values(
      APPROVAL_TIER_SEEDS.map((seed) => ({
        organization_id: organizationId,
        level: seed.level,
        min_percent: seed.min_percent,
        max_percent: seed.max_percent,
        auto_approve: seed.auto_approve,
        required_capability: seed.required_capability,
        deadline_hours: seed.deadline_hours,
      })),
    )
    .execute();
}
