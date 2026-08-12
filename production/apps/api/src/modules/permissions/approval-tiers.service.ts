import { BadRequestException, ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { CAPABILITY_KEYS, type CapabilityKey } from "./capability.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5) — **alçadas de aprovação com faixas, níveis,
 * prazo e escalonamento**, e a correção da pendência §4.3 item 5.
 *
 * O beco sem saída que isto desfaz: um item de proposta só entrava na fila de aprovação por
 * exceder `organizations.discount_approval_threshold_percent`, e `markItemDiscountApproved`
 * recusava aprovar qualquer item acima desse **mesmo** teto (fix de CMCRM-P4-001). Só era
 * possível rejeitar. Aquele fix estava certo — ele apenas constatou que não existia segunda
 * alçada. Agora existe: `approval_tiers` (migration 0042) diz, por faixa de desconto, **quem**
 * pode decidir (uma capability real, aplicada por guard) e **em quanto tempo**.
 *
 * Este serviço vive em `permissions` de propósito: alçada é autorização por valor, a mesma
 * classe de decisão que o `CAPABILITY_CATALOG` já governa — e tanto `proposals` quanto
 * `approvals` já importam `PermissionsModule` pelos guards, então não cria aresta nova de
 * dependência entre módulos (doc 10 §2 item 3).
 */

export interface ApprovalTier {
  level: number;
  minPercent: number;
  maxPercent: number;
  autoApprove: boolean;
  requiredCapability: CapabilityKey | null;
  deadlineHours: number | null;
}

@Injectable()
export class ApprovalTiersService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /** Faixas da organização, em ordem de nível. */
  async list(tenantContext: TenantContext): Promise<ApprovalTier[]> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const rows = await trx
        .selectFrom("approval_tiers")
        .select([
          "level",
          "min_percent as minPercent",
          "max_percent as maxPercent",
          "auto_approve as autoApprove",
          "required_capability as requiredCapability",
          "deadline_hours as deadlineHours",
        ])
        .orderBy("level", "asc")
        .execute();

      return rows.map((row) => ({
        level: row.level,
        minPercent: Number(row.minPercent),
        maxPercent: Number(row.maxPercent),
        autoApprove: row.autoApprove,
        requiredCapability: (row.requiredCapability as CapabilityKey | null) ?? null,
        deadlineHours: row.deadlineHours,
      }));
    });
  }

  /**
   * Teto de auto-aprovação: `max_percent` da faixa automática. É o substituto exato do antigo
   * `organizations.discount_approval_threshold_percent` — abaixo disto não há aprovação, acima
   * há.
   *
   * Uma organização sem faixa automática (o admin pode desligá-la) tem teto **0**: todo desconto
   * passa por alçada. Isso é mais restritivo que o comportamento antigo, e deliberado — a
   * ausência de faixa automática só pode significar "nada se aprova sozinho".
   */
  async autoApproveCeiling(tenantContext: TenantContext): Promise<number> {
    const tiers = await this.list(tenantContext);
    const auto = tiers.find((tier) => tier.autoApprove);
    return auto ? auto.maxPercent : 0;
  }

  /**
   * Faixa que cobre um percentual de desconto, ou `null` quando **nenhuma** cobre (acima da
   * última faixa). `null` significa bloqueado: não existe alçada para aquele desconto, e o
   * chamador precisa recusar a operação em vez de deixar passar.
   *
   * Faixas são semi-abertas — `(minPercent, maxPercent]` — para que o teto de uma faixa seja
   * exatamente o piso da seguinte sem sobreposição: com 0-10 / 10-30, um desconto de 10% é
   * auto-aprovado (cabe na primeira) e 10,01% já exige a segunda.
   */
  resolveTier(tiers: ApprovalTier[], discountPercent: number): ApprovalTier | null {
    return (
      tiers.find(
        (tier) => discountPercent > tier.minPercent && discountPercent <= tier.maxPercent,
      ) ??
      // Desconto zero (ou negativo, que os DTOs já recusam) cai na faixa automática.
      (discountPercent <= 0 ? (tiers.find((tier) => tier.autoApprove) ?? null) : null)
    );
  }

  /** Maior desconto que alguma alçada consegue aprovar. Acima disto, é bloqueado. */
  ceilingOf(tiers: ApprovalTier[]): number {
    return tiers.reduce((max, tier) => Math.max(max, tier.maxPercent), 0);
  }

  /**
   * Verifica se o usuário pode decidir um desconto de `discountPercent` — o coração da correção
   * do §4.3 item 5.
   *
   * Três resultados possíveis, todos explícitos:
   * - a faixa é automática → não há o que decidir (`BadRequestException`: o item não deveria
   *   estar na fila);
   * - nenhuma faixa cobre → bloqueado, com o teto real na mensagem;
   * - a faixa exige uma capability → só passa quem a tem (ou `org_admin`, papel estrutural).
   *
   * Repete deliberadamente a lógica de leitura de capability de `assertCapability()` em vez de
   * chamá-la: aquela função resolve o usuário a partir do `request` HTTP, e este caminho é
   * chamado de dentro de serviços (`ApprovalsService`/`ProposalsService`) que já têm o e-mail do
   * ator em mãos e nem sempre têm o request.
   */
  async assertCanDecideDiscount(
    tenantContext: TenantContext,
    viewerEmail: string,
    discountPercent: number,
  ): Promise<ApprovalTier> {
    const tiers = await this.list(tenantContext);
    if (tiers.length === 0) {
      throw new BadRequestException(
        "a organização não tem alçadas de aprovação configuradas — configure em Administração > Regras comerciais",
      );
    }

    const tier = this.resolveTier(tiers, discountPercent);
    if (!tier) {
      throw new ForbiddenException(
        `desconto de ${discountPercent}% está acima da última alçada configurada ` +
          `(${this.ceilingOf(tiers)}%) — nenhuma alçada pode aprovar este valor. ` +
          `Ajuste as faixas em Administração > Regras comerciais ou reduza o desconto.`,
      );
    }
    if (tier.autoApprove) {
      throw new BadRequestException(
        `desconto de ${discountPercent}% está na faixa de aprovação automática ` +
          `(até ${tier.maxPercent}%) e não precisa de decisão`,
      );
    }

    const capability = tier.requiredCapability;
    if (!capability || !CAPABILITY_KEYS.includes(capability)) {
      // O check `approval_tiers_capability_matches_mode` da migration 0042 impede isto no
      // banco; se acontecer, é dado corrompido e negar é a única resposta segura (fail-closed,
      // mesma postura de `assertCapability`).
      throw new ForbiddenException(
        `a faixa de alçada ${tier.level} não declara uma capacidade válida de aprovação`,
      );
    }

    const allowed = await withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select(["users.role", "users.status", "permission_profiles.capabilities as capabilities"])
        .where("users.email", "=", viewerEmail)
        .executeTakeFirst();
      if (!user) return false;
      if (user.status === "inativo" || user.status === "removido") return false;
      if (user.role === "org_admin") return true;
      const capabilities = Array.isArray(user.capabilities) ? user.capabilities : [];
      return capabilities.includes(capability);
    });

    if (!allowed) {
      throw new ForbiddenException(
        `desconto de ${discountPercent}% exige a alçada de nível ${tier.level} ` +
          `(capacidade "${capability}") — seu perfil não a possui`,
      );
    }

    return tier;
  }

  /**
   * Prazo absoluto de uma faixa, para gravar em `approvals.deadline_at` na criação.
   * `null` quando a faixa não tem prazo (não escalona por tempo).
   */
  deadlineFor(tier: ApprovalTier, from: Date = new Date()): string | null {
    if (tier.deadlineHours === null) return null;
    return new Date(from.getTime() + tier.deadlineHours * 3_600_000).toISOString();
  }

  /**
   * Substitui a escada inteira. **A validação de conjunto é o ponto deste método** — sem ela, um
   * administrador conseguiria recriar exatamente a pendência §4.3 item 5 pela tela: uma faixa
   * cuja capacidade ninguém tem, um vão entre faixas onde nenhum desconto é decidível, ou nenhuma
   * faixa automática com a segunda começando acima de zero.
   *
   * Regras verificadas, todas com mensagem acionável:
   * 1. ordenada e **contígua** — o `maxPercent` de cada faixa é o `minPercent` da seguinte;
   * 2. começa em 0 (senão descontos pequenos não caem em faixa nenhuma);
   * 3. `maxPercent > minPercent` em cada faixa (o banco também exige, via check);
   * 4. **no máximo uma** faixa automática, e se existir tem de ser a primeira (uma faixa
   *    automática no meio da escada significaria "acima de X precisa de aprovação, acima de Y
   *    não", que não é uma alçada);
   * 5. faixa não-automática exige uma capability do catálogo — e o catálogo só contém chaves com
   *    enforcement real, então isto garante que a faixa é decidível por alguém.
   *
   * Escrito numa transação e com `delete` + `insert` em vez de diff por faixa: a escada é uma
   * unidade, e substituir por inteiro evita estados intermediários que violariam as constraints.
   */
  async replace(
    tenantContext: TenantContext,
    input: Array<{
      minPercent: number;
      maxPercent: number;
      autoApprove: boolean;
      requiredCapability?: string | null;
      deadlineHours?: number | null;
    }>,
  ): Promise<ApprovalTier[]> {
    const sorted = [...input].sort((a, b) => a.minPercent - b.minPercent);

    if (sorted[0]!.minPercent !== 0) {
      throw new BadRequestException(
        `a primeira faixa tem de começar em 0% (recebida: ${sorted[0]!.minPercent}%) — ` +
          `senão descontos abaixo disso não cairiam em nenhuma alçada`,
      );
    }

    for (const [index, tier] of sorted.entries()) {
      if (tier.maxPercent <= tier.minPercent) {
        throw new BadRequestException(
          `faixa ${index + 1}: o teto (${tier.maxPercent}%) tem de ser maior que o piso (${tier.minPercent}%)`,
        );
      }
      const next = sorted[index + 1];
      if (next && next.minPercent !== tier.maxPercent) {
        throw new BadRequestException(
          `faixa ${index + 2} começa em ${next.minPercent}% mas a anterior termina em ` +
            `${tier.maxPercent}% — as faixas têm de ser contíguas, sem vão nem sobreposição`,
        );
      }
      if (tier.autoApprove) {
        if (index !== 0) {
          throw new BadRequestException(
            `só a primeira faixa pode ser de aprovação automática (recebida na faixa ${index + 1})`,
          );
        }
        if (tier.requiredCapability) {
          throw new BadRequestException(
            "uma faixa de aprovação automática não pode exigir capacidade de aprovação",
          );
        }
      } else {
        const capability = tier.requiredCapability;
        if (!capability || !CAPABILITY_KEYS.includes(capability)) {
          throw new BadRequestException(
            `faixa ${index + 1}: exige uma capacidade de aprovação válida ` +
              `(recebida: ${capability ?? "nenhuma"}). Sem isso, nenhum perfil poderia decidir ` +
              `nesta faixa — o defeito que as alçadas em faixas existem para corrigir.`,
          );
        }
      }
    }

    if (sorted.filter((tier) => tier.autoApprove).length > 1) {
      throw new BadRequestException("no máximo uma faixa pode ser de aprovação automática");
    }

    await withTenant(this.db, tenantContext, async (trx) => {
      await trx.deleteFrom("approval_tiers").execute();
      await trx
        .insertInto("approval_tiers")
        .values(
          sorted.map((tier, index) => ({
            organization_id: tenantContext.organizationId,
            level: index + 1,
            min_percent: tier.minPercent,
            max_percent: tier.maxPercent,
            auto_approve: tier.autoApprove,
            required_capability: tier.autoApprove ? null : (tier.requiredCapability ?? null),
            deadline_hours: tier.autoApprove ? null : (tier.deadlineHours ?? null),
          })),
        )
        .execute();
    });

    return this.list(tenantContext);
  }
}
