import { BadRequestException, ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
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
   * do §4.3 item 5, **estendido na Fase 8 (doc 14 §8.2, D30)** com a hierarquia real.
   *
   * Resultados possíveis, todos explícitos:
   * - nenhuma faixa cobre → bloqueado, com o teto real na mensagem;
   * - a faixa é automática → não há o que decidir (`BadRequestException`: o item não deveria
   *   estar na fila);
   * - a organização desligou aprovação acima do teto (migration 0063) → bloqueado para todo
   *   mundo, inclusive `org_admin` — "só rejeitando", como antes da Fase 3;
   * - a faixa exige uma capability, mas **quem decide não é mais "qualquer usuário que a
   *   tenha"** — é sempre o gestor real do vendedor que criou a proposta
   *   (`teams.manager_user_id`, resolvido aqui a partir de `proposalCreatedByUserId`), E esse
   *   gestor precisa ter a capacidade da faixa. `org_admin` continua passando sempre (papel
   *   estrutural, mesma postura de `assertCapability`).
   *
   * ⚠ **Limitação conhecida, decidida e registrada no fechamento da Fase 8**: `teams` não tem
   * `parent_team_id` (sem hierarquia recursiva). Se o gestor direto não tiver a capacidade da
   * faixa em que o desconto caiu, não existe hoje um "gestor do gestor" para escalonar — a
   * mensagem de erro correspondente é explícita sobre isso, em vez de um 403 genérico.
   *
   * `proposalCreatedByUserId` é `proposals.created_by_user_id` (o vendedor que criou a
   * proposta, nunca `responsible_user_id` — a proposta pode ter sido reatribuída depois da
   * criação, mas quem decide continua ligado a quem a criou, por decisão explícita do dono do
   * produto no prompt de abertura desta fase). `null` só ocorre em fixture de teste que insere
   * a proposta direto no banco (a API real sempre grava o criador) — nesse caso ninguém além de
   * `org_admin` decide, porque não há vendedor para resolver o gestor de.
   */
  async assertCanDecideDiscount(
    tenantContext: TenantContext,
    viewerEmail: string,
    discountPercent: number,
    proposalCreatedByUserId: string | null,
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

    const escalationEnabled = await withTenant(this.db, tenantContext, async (trx) => {
      const org = await trx
        .selectFrom("organizations")
        .select("discount_escalation_enabled as discountEscalationEnabled")
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();
      return org.discountEscalationEnabled;
    });
    if (!escalationEnabled) {
      throw new ForbiddenException(
        "aprovação de desconto acima do teto está desligada nesta organização — só é possível " +
          "rejeitar (capando de volta ao teto de auto-aprovação). Peça ao Administrador da " +
          "Organização para habilitar em Administração > Regras comerciais.",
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

    const { viewer, managerUserId } = await withTenant(this.db, tenantContext, async (trx) => {
      const viewerRow = await trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select([
          "users.id",
          "users.role",
          "users.status",
          "permission_profiles.capabilities as capabilities",
        ])
        .where("users.email", "=", viewerEmail)
        .executeTakeFirst();

      const resolvedManagerId = await this.resolveDirectManagerId(trx, proposalCreatedByUserId);
      return { viewer: viewerRow, managerUserId: resolvedManagerId };
    });

    if (!viewer || viewer.status === "inativo" || viewer.status === "removido") {
      throw new ForbiddenException("usuário autenticado não encontrado ou desativado");
    }
    if (viewer.role === "org_admin") {
      return tier;
    }

    if (!managerUserId) {
      throw new ForbiddenException(
        "o vendedor que criou esta proposta não tem um gestor configurado — atribua um gestor " +
          "à equipe dele em Administração > Equipes, ou peça ao Administrador da Organização " +
          "para decidir.",
      );
    }
    if (viewer.id !== managerUserId) {
      throw new ForbiddenException(
        "só o gestor direto do vendedor que criou a proposta pode decidir este item " +
          "(ou o Administrador da Organização).",
      );
    }

    const capabilities = Array.isArray(viewer.capabilities) ? viewer.capabilities : [];
    if (!capabilities.includes(capability)) {
      throw new ForbiddenException(
        `você é o gestor deste vendedor, mas seu perfil não tem a alçada exigida por este ` +
          `valor de desconto ("${capability}") — e a organização não tem hoje uma hierarquia ` +
          `de equipes para escalonar a um gestor acima de você (limitação conhecida, ` +
          `registrada no fechamento da Fase 8). Ajuste seu perfil de acesso ou peça ao ` +
          `Administrador da Organização para decidir.`,
      );
    }

    return tier;
  }

  /**
   * Gestor direto do vendedor (`teams.manager_user_id` da equipe dele). `null` quando não há
   * vendedor, equipe ou gestor configurado. Fonte única para decidir, rejeitar e notificar.
   */
  async resolveDirectManagerId(
    trx: Transaction<Database>,
    createdByUserId: string | null,
  ): Promise<string | null> {
    if (!createdByUserId) return null;
    const creator = await trx
      .selectFrom("users")
      .select("team_id")
      .where("id", "=", createdByUserId)
      .executeTakeFirst();
    if (!creator?.team_id) return null;
    const team = await trx
      .selectFrom("teams")
      .select("manager_user_id")
      .where("id", "=", creator.team_id)
      .executeTakeFirst();
    return team?.manager_user_id ?? null;
  }

  /**
   * S-CRM-03 (dono, 06/12/2026): REJEITAR item de desconto exige a mesma identidade de quem
   * aprova — o gestor direto do vendedor que criou a proposta, ou o Administrador da
   * Organização. Não olha a faixa nem a capacidade da faixa: rejeitar capa o desconto e não
   * depende da alçada que o valor exigiria.
   */
  async assertIsDeciderFor(
    tenantContext: TenantContext,
    viewerEmail: string,
    proposalCreatedByUserId: string | null,
  ): Promise<void> {
    const { viewer, managerUserId } = await withTenant(this.db, tenantContext, async (trx) => {
      const viewerRow = await trx
        .selectFrom("users")
        .select(["id", "role", "status"])
        .where("email", "=", viewerEmail)
        .executeTakeFirst();
      return {
        viewer: viewerRow,
        managerUserId: await this.resolveDirectManagerId(trx, proposalCreatedByUserId),
      };
    });
    if (!viewer || viewer.status === "inativo" || viewer.status === "removido") {
      throw new ForbiddenException("usuário autenticado não encontrado ou desativado");
    }
    if (viewer.role === "org_admin") return;
    if (!managerUserId || viewer.id !== managerUserId) {
      throw new ForbiddenException(
        "só o gestor direto do vendedor que criou a proposta pode decidir este item " +
          "(ou o Administrador da Organização).",
      );
    }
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
