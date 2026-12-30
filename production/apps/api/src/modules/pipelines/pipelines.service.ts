import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { withTenant, type Database, type DealType, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import type { CreatePipelineDto } from "./dto/create-pipeline.dto.js";
import type { CreateStageDto } from "./dto/create-stage.dto.js";
import type { UpdatePipelineDto } from "./dto/update-pipeline.dto.js";
import type { UpdateStageDto } from "./dto/update-stage.dto.js";

const PIPELINE_COLUMNS = [
  "id",
  "name",
  "is_default as isDefault",
  "deal_type as dealType",
  "created_at as createdAt",
] as const;

const STAGE_COLUMNS = [
  "id",
  "pipeline_id as pipelineId",
  "key",
  "name",
  "stage_order as order",
  "type",
  "tone",
  "description",
  "entry_criteria as entryCriteria",
  "exit_trigger as exitTrigger",
  "suggested_probability as suggestedProbability",
  "requires_next_action as requiresNextAction",
  "requires_expected_close_date as requiresExpectedCloseDate",
  "is_active as isActive",
] as const;

function stageTone(type: string): "success" | "danger" | null {
  if (type === "ganha") return "success";
  if (type === "perdida") return "danger";
  return null;
}

/**
 * Dono de `pipelines`/`stages` (doc 10 §2 item 3). Fase 3: só leitura exposta ao frontend
 * (`GET /pipelines`) — CRUD ficou fora de escopo daquela fase, etapas de organizações novas
 * vinham só do seed fixo (`seedDefaultPipeline`) e qualquer ajuste depois disso era feito via
 * SQL direto (achado registrado na Fase 6/11++ do doc 12).
 *
 * Fase 22 (doc 12 §3/§6): métodos de escrita reais. O proprietário do produto decidiu suportar
 * MÚLTIPLOS pipelines por organização (não só editar o único fixo) — decisão tomada
 * explicitamente antes de implementar, mesmo padrão "não decidir sozinho" da Fase 1. O schema
 * já suportava isso desde a migration 0005 (`opportunities.pipeline_id`, RLS e grants completos
 * em `pipelines`/`stages` para `cmcrm_app`) — nenhuma migration nova foi necessária para
 * multi-pipeline em si, só para a coluna `stages.is_active` (migration 0033, "ativar/desativar
 * etapa"). `OpportunitiesService.resolveDefaultPipelineAndStage()` era dirigido só pelo
 * pipeline com `is_default = true` — criar um pipeline novo não mudava nada.
 *
 * **Fase 5 do doc 14 (escopo 2, D19) desfez isso**: `pipelines.deal_type` (migration 0052)
 * declara qual tipo de negócio o pipeline atende, e `resolvePipelineAndStageFor(dealType)`
 * roteia a oportunidade nova pelo tipo dela. `is_default` continua existindo com um papel
 * menor e bem definido: é o fallback quando o tipo não tem pipeline próprio, e é o pipeline
 * que o Kanban abre por padrão.
 */
@Injectable()
export class PipelinesService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async list(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const pipelines = await trx
        .selectFrom("pipelines")
        .select(PIPELINE_COLUMNS)
        .orderBy("created_at", "asc")
        .execute();
      const stages = await trx
        .selectFrom("stages")
        .select(STAGE_COLUMNS)
        .orderBy("stage_order", "asc")
        .execute();
      return pipelines.map((pipeline) => ({
        ...pipeline,
        stages: stages.filter((stage) => stage.pipelineId === pipeline.id),
      }));
    });
  }

  async createPipeline(tenantContext: TenantContext, dto: CreatePipelineDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      if (dto.dealType) await this.assertDealTypeFree(trx, dto.dealType, null);
      const created = await trx
        .insertInto("pipelines")
        .values({
          organization_id: tenantContext.organizationId,
          name: dto.name,
          is_default: false,
          deal_type: dto.dealType ?? null,
        })
        .returning(PIPELINE_COLUMNS)
        .executeTakeFirstOrThrow();
      return { ...created, stages: [] as unknown[] };
    });
  }

  /**
   * Doc 14 Fase 5 escopo 2: um tipo de negócio tem no máximo um pipeline de destino
   * (`pipelines_org_deal_type_uidx`). A checagem aqui existe para o usuário receber uma
   * mensagem que diz QUAL pipeline já ocupa o tipo, em vez do 23505 cru do Postgres — o
   * índice continua sendo a garantia real contra corrida entre dois admins.
   */
  private async assertDealTypeFree(
    trx: Transaction<Database>,
    dealType: DealType,
    exceptPipelineId: string | null,
  ): Promise<void> {
    let query = trx
      .selectFrom("pipelines")
      .select(["id", "name"])
      .where("deal_type", "=", dealType);
    if (exceptPipelineId) query = query.where("id", "<>", exceptPipelineId);
    const taken = await query.executeTakeFirst();
    if (taken) {
      throw new ConflictException(
        `o tipo de negócio já é atendido pelo pipeline "${taken.name}" — remova o tipo dele antes`,
      );
    }
  }

  /**
   * Nome e/ou tipo de negócio. Trocar o tipo NÃO move oportunidade nenhuma: as que já estão
   * neste pipeline continuam onde estão (mesma regra da migração declarada na 0052) — o tipo
   * decide apenas para onde vão as PRÓXIMAS.
   */
  async updatePipeline(tenantContext: TenantContext, pipelineId: string, dto: UpdatePipelineDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      await this.requirePipeline(trx, pipelineId);
      if (dto.dealType) await this.assertDealTypeFree(trx, dto.dealType, pipelineId);
      const patch = {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.dealType !== undefined ? { deal_type: dto.dealType } : {}),
      };
      if (Object.keys(patch).length === 0) {
        return trx
          .selectFrom("pipelines")
          .select(PIPELINE_COLUMNS)
          .where("id", "=", pipelineId)
          .executeTakeFirstOrThrow();
      }
      return trx
        .updateTable("pipelines")
        .set(patch)
        .where("id", "=", pipelineId)
        .returning(PIPELINE_COLUMNS)
        .executeTakeFirstOrThrow();
    });
  }

  /** Só um pipeline por organização pode ser `is_default` — troca é atômica dentro da mesma transação. */
  async setDefaultPipeline(tenantContext: TenantContext, pipelineId: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      await this.requirePipeline(trx, pipelineId);
      await trx
        .updateTable("pipelines")
        .set({ is_default: false })
        .where("organization_id", "=", tenantContext.organizationId)
        .where("is_default", "=", true)
        .execute();
      return trx
        .updateTable("pipelines")
        .set({ is_default: true })
        .where("id", "=", pipelineId)
        .returning(PIPELINE_COLUMNS)
        .executeTakeFirstOrThrow();
    });
  }

  /** Nova etapa sempre entra depois da última etapa 'aberta' e antes de qualquer 'ganha'/'perdida' — mesma posição do wireframe (`a tela navegável de validação do Gate E (.../AdminPipelinesPage.tsx)`). */
  async createStage(tenantContext: TenantContext, pipelineId: string, dto: CreateStageDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      await this.requirePipeline(trx, pipelineId);
      await this.assertStageNameFree(trx, pipelineId, dto.name, null);
      const siblings = await trx
        .selectFrom("stages")
        .select(["stage_order as order", "type"])
        .where("pipeline_id", "=", pipelineId)
        .orderBy("stage_order", "asc")
        .execute();
      const openStages = siblings.filter((stage) => stage.type === "aberta");
      const insertOrder = (openStages.at(-1)?.order ?? 0) + 1;
      await trx
        .updateTable("stages")
        .set({ stage_order: sql`stage_order + 1` })
        .where("pipeline_id", "=", pipelineId)
        .where("stage_order", ">=", insertOrder)
        .execute();

      const type = dto.type ?? "aberta";
      const key = await this.uniqueStageKey(trx, pipelineId, dto.name);
      return trx
        .insertInto("stages")
        .values({
          organization_id: tenantContext.organizationId,
          pipeline_id: pipelineId,
          key,
          name: dto.name,
          stage_order: insertOrder,
          type,
          tone: stageTone(type),
          entry_criteria: dto.entryCriteria ?? null,
          exit_trigger: dto.exitTrigger ?? null,
          suggested_probability: dto.suggestedProbability ?? null,
        })
        .returning(STAGE_COLUMNS)
        .executeTakeFirstOrThrow();
    });
  }

  /** Reordenar não passa por aqui — ver `reorderStage` (renumera `stage_order` de todo o pipeline, evita duplicidade/gap). */
  async updateStage(tenantContext: TenantContext, stageId: string, dto: UpdateStageDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const stage = await this.requireStage(trx, stageId);
      if (dto.type !== undefined) await this.assertStageTypeChange(trx, stageId, dto.type);
      if (dto.name !== undefined) {
        await this.assertStageNameFree(trx, stage.pipelineId, dto.name, stageId);
      }
      const patch = {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.type !== undefined ? { type: dto.type, tone: stageTone(dto.type) } : {}),
        ...(dto.entryCriteria !== undefined ? { entry_criteria: dto.entryCriteria } : {}),
        ...(dto.exitTrigger !== undefined ? { exit_trigger: dto.exitTrigger } : {}),
        ...(dto.suggestedProbability !== undefined
          ? { suggested_probability: dto.suggestedProbability }
          : {}),
      };
      if (Object.keys(patch).length === 0) {
        return trx
          .selectFrom("stages")
          .select(STAGE_COLUMNS)
          .where("id", "=", stageId)
          .executeTakeFirstOrThrow();
      }
      return trx
        .updateTable("stages")
        .set(patch)
        .where("id", "=", stageId)
        .returning(STAGE_COLUMNS)
        .executeTakeFirstOrThrow();
    });
  }

  /** Renumera `stage_order` 1..N do pipeline inteiro — nunca aceita um valor de ordem "solto" que possa colidir/deixar buraco. */
  async reorderStage(tenantContext: TenantContext, stageId: string, targetOrder: number) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const stage = await this.requireStage(trx, stageId);
      // Achado BAIXO da revisão de segurança da Fase 22 (doc 12 §6): `FOR UPDATE` trava as linhas
      // do pipeline até o fim da transação — dois `org_admin` reordenando o mesmo pipeline ao
      // mesmo tempo serializam em vez de produzir `stage_order` duplicado/fora de sequência.
      const siblings = await trx
        .selectFrom("stages")
        .select(["id"])
        .where("pipeline_id", "=", stage.pipelineId)
        .orderBy("stage_order", "asc")
        .forUpdate()
        .execute();
      const orderedIds = siblings.map((row) => row.id).filter((id) => id !== stageId);
      const clampedIndex = Math.min(Math.max(targetOrder - 1, 0), orderedIds.length);
      orderedIds.splice(clampedIndex, 0, stageId);
      for (let index = 0; index < orderedIds.length; index += 1) {
        await trx
          .updateTable("stages")
          .set({ stage_order: index + 1 })
          .where("id", "=", orderedIds[index]!)
          .execute();
      }
      return trx
        .selectFrom("stages")
        .select(STAGE_COLUMNS)
        .where("pipeline_id", "=", stage.pipelineId)
        .orderBy("stage_order", "asc")
        .execute();
    });
  }

  /**
   * Desativar não apaga nem esconde a etapa: `OpportunitiesService.resolveDefaultPipelineAndStage`/
   * `moveStage` passam a recusar `is_active = false` como destino de oportunidade NOVA ou movida
   * manualmente; oportunidades já paradas nela continuam visíveis e podem sair normalmente.
   */
  async setStageActive(tenantContext: TenantContext, stageId: string, active: boolean) {
    return withTenant(this.db, tenantContext, async (trx) => {
      await this.requireStage(trx, stageId);
      return trx
        .updateTable("stages")
        .set({ is_active: active })
        .where("id", "=", stageId)
        .returning(STAGE_COLUMNS)
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * CMCRM-042 (QA E2E 08/11/2026): `key` (derivada do nome) sempre acha uma variante livre
   * anexando sufixo numérico — sem esta checagem, o NOME exibido no Kanban podia se repetir
   * dentro do mesmo pipeline mesmo com `key`s diferentes. Comparação por `lower(trim(...))`,
   * mesmo critério da migration 0106 (unicidade real) — mensagem em português, não o 23505
   * cru do Postgres.
   */
  private async assertStageNameFree(
    trx: Transaction<Database>,
    pipelineId: string,
    name: string,
    exceptStageId: string | null,
  ): Promise<void> {
    let query = trx
      .selectFrom("stages")
      .select(["id"])
      .where("pipeline_id", "=", pipelineId)
      .where(sql<boolean>`lower(trim(name)) = lower(trim(${name}))`);
    if (exceptStageId) query = query.where("id", "<>", exceptStageId);
    const taken = await query.executeTakeFirst();
    if (taken) {
      throw new ConflictException(`este pipeline já tem uma etapa chamada "${name.trim()}"`);
    }
  }

  /**
   * CMCRM-042: exclusão REAL (não "Desativar", que já existe em `setStageActive` e só bloqueia
   * entrada de oportunidade NOVA). Guarda de "em uso" conta TODA oportunidade com
   * `stage_id = stageId` — inclusive já excluída logicamente (D-EXCLUIR-OPORTUNIDADE,
   * `deleted_at` preenchido): a FK de `opportunities.stage_id` para `stages.id` não sabe de
   * exclusão lógica, e um `DELETE` aqui sem contar essas linhas levaria o Postgres a recusar
   * com "update or delete... violates foreign key constraint" (23503) — um 500 sobre um erro
   * que o próprio produto deveria ter visto e explicado antes.
   */
  async removeStage(tenantContext: TenantContext, stageId: string): Promise<void> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const stage = await trx
        .selectFrom("stages")
        .select(["id", "pipeline_id as pipelineId", "stage_order as order"])
        .where("id", "=", stageId)
        .executeTakeFirst();
      if (!stage) throw new NotFoundException("etapa não encontrada");

      const emUso = await trx
        .selectFrom("opportunities")
        .select((eb) => eb.fn.countAll<string>().as("total"))
        .where("stage_id", "=", stageId)
        .executeTakeFirstOrThrow();
      const total = Number(emUso.total);
      if (total > 0) {
        throw new ConflictException(
          `não é possível excluir — ${total} oportunidade(s) estão nesta etapa (desative em vez de excluir)`,
        );
      }

      await trx.deleteFrom("stages").where("id", "=", stageId).execute();
      // Fecha o buraco na sequência — mesma disciplina de `reorderStage` (nunca deixa gap).
      await trx
        .updateTable("stages")
        .set({ stage_order: sql`stage_order - 1` })
        .where("pipeline_id", "=", stage.pipelineId)
        .where("stage_order", ">", stage.order)
        .execute();
    });
  }

  /**
   * CMCRM-042: mesma exclusão real para pipeline. "Em uso" aqui é contado por
   * `opportunities.pipeline_id` (sincronizado com `stage_id` por `moveStage`/`reroute` —
   * mesmo achado MÉDIO documentado nesses dois métodos), cobre toda etapa do pipeline sem
   * precisar de um JOIN. Zero oportunidades → apaga as etapas (nenhuma FK as protege, acabou
   * de confirmar) e o pipeline, na mesma transação.
   */
  async removePipeline(tenantContext: TenantContext, pipelineId: string): Promise<void> {
    return withTenant(this.db, tenantContext, async (trx) => {
      await this.requirePipeline(trx, pipelineId);
      const emUso = await trx
        .selectFrom("opportunities")
        .select((eb) => eb.fn.countAll<string>().as("total"))
        .where("pipeline_id", "=", pipelineId)
        .executeTakeFirstOrThrow();
      const total = Number(emUso.total);
      if (total > 0) {
        throw new ConflictException(
          `não é possível excluir — ${total} oportunidade(s) usam este pipeline`,
        );
      }
      await trx.deleteFrom("stages").where("pipeline_id", "=", pipelineId).execute();
      await trx.deleteFrom("pipelines").where("id", "=", pipelineId).execute();
    });
  }

  private async requirePipeline(trx: Transaction<Database>, pipelineId: string): Promise<void> {
    const row = await trx
      .selectFrom("pipelines")
      .select(["id"])
      .where("id", "=", pipelineId)
      .executeTakeFirst();
    if (!row) throw new NotFoundException("pipeline não encontrado");
  }

  private async requireStage(
    trx: Transaction<Database>,
    stageId: string,
  ): Promise<{ id: string; pipelineId: string }> {
    const row = await trx
      .selectFrom("stages")
      .select(["id", "pipeline_id as pipelineId"])
      .where("id", "=", stageId)
      .executeTakeFirst();
    if (!row) throw new NotFoundException("etapa não encontrada");
    return row;
  }

  /**
   * R4-9E: metas e relatórios leem o histórico pelo tipo da etapa. Trocar o tipo de uma etapa já
   * usada reescreveria vendas passadas (e deixaria negócio "ganho" parado em etapa aberta).
   */
  private async assertStageTypeChange(
    trx: Transaction<Database>,
    stageId: string,
    type: string,
  ): Promise<void> {
    const atual = await trx
      .selectFrom("stages")
      .select("type")
      .where("id", "=", stageId)
      .executeTakeFirstOrThrow();
    if (atual.type === type) return;
    const { rows } = await sql<{ usada: boolean }>`
      select exists (select 1 from opportunities where stage_id = ${stageId})
          or exists (select 1 from opportunity_stage_history
                      where to_stage_id = ${stageId} or from_stage_id = ${stageId}) as usada
    `.execute(trx);
    if (rows[0]?.usada) {
      throw new ConflictException(
        "esta etapa já tem histórico de negócios e não muda de tipo, para não recalcular vendas passadas. Crie uma etapa nova e mova os negócios",
      );
    }
  }

  private async uniqueStageKey(
    trx: Transaction<Database>,
    pipelineId: string,
    name: string,
  ): Promise<string> {
    const base =
      name
        .toLowerCase()
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "") || "etapa";
    let candidate = base;
    let suffix = 2;
    for (;;) {
      const exists = await trx
        .selectFrom("stages")
        .select("id")
        .where("pipeline_id", "=", pipelineId)
        .where("key", "=", candidate)
        .executeTakeFirst();
      if (!exists) return candidate;
      candidate = `${base}-${suffix}`;
      suffix += 1;
      if (suffix > 999)
        throw new BadRequestException("não foi possível gerar uma chave única para a etapa");
    }
  }

  /**
   * Seed real do pipeline fixo "Vendas Diretas" (7 etapas, `o pacote de dados mockados do Gate E/
   * src/fixtures/pipeline.ts`) para uma organização nova — chamado por
   * `OrganizationsService.bootstrap()` dentro da MESMA transação (`trx` do pool
   * `cmcrm_bootstrap`, migration 0005 concede `insert` em `pipelines`/`stages` a esse role,
   * mesmo padrão de privilégio mínimo já usado para `organizations`/`users`/`teams` na Fase
   * 1). Organizações criadas ANTES desta fase foram seedadas uma vez pela própria migration
   * 0005 (loop sobre `organizations` existentes) — este método nunca roda para elas de novo.
   */
  async seedDefaultPipeline(trx: Transaction<Database>, organizationId: string): Promise<void> {
    // Achado 1.2 item 3 (doc 10 §6, repetido aqui): `INSERT ... RETURNING` exige privilégio
    // SELECT no Postgres além de INSERT — `cmcrm_bootstrap` só tem INSERT (privilégio
    // mínimo, migration 0005), então o id é gerado no lado da aplicação (mesmo padrão já
    // usado por `OrganizationsService.bootstrap` para `organizationId`), nunca via
    // `.returning()`.
    const { randomUUID } = await import("node:crypto");
    const pipelineId = randomUUID();
    await trx
      .insertInto("pipelines")
      .values({
        id: pipelineId,
        organization_id: organizationId,
        name: "Vendas Diretas",
        is_default: true,
        // Doc 14 Fase 5: organização nova já nasce com destino para "nova venda" — sem isto,
        // toda organização criada depois da migration 0052 cairia no caminho de fallback
        // (mesma classe de bug da migration 0046/§4.3 item 23: seed no bootstrap E backfill).
        deal_type: "nova_venda",
      })
      .execute();

    const stages: Array<{
      key: string;
      name: string;
      order: number;
      type: string;
      tone: string | null;
      probability: number;
      requiresNextAction: boolean;
      requiresExpectedCloseDate: boolean;
    }> = [
      {
        key: "novo-lead",
        name: "Novo Lead",
        order: 1,
        type: "aberta",
        tone: null,
        probability: 10,
        requiresNextAction: false,
        requiresExpectedCloseDate: false,
      },
      {
        key: "qualificacao",
        name: "Qualificação",
        order: 2,
        type: "aberta",
        tone: null,
        probability: 25,
        requiresNextAction: false,
        requiresExpectedCloseDate: false,
      },
      {
        key: "diagnostico",
        name: "Diagnóstico",
        order: 3,
        type: "aberta",
        tone: null,
        probability: 45,
        requiresNextAction: false,
        requiresExpectedCloseDate: false,
      },
      {
        key: "proposta-enviada",
        name: "Proposta Enviada",
        order: 4,
        type: "aberta",
        tone: null,
        probability: 60,
        requiresNextAction: false,
        requiresExpectedCloseDate: false,
      },
      {
        key: "negociacao",
        name: "Negociação",
        order: 5,
        type: "aberta",
        tone: null,
        probability: 80,
        requiresNextAction: true,
        requiresExpectedCloseDate: true,
      },
      {
        key: "ganhas",
        name: "Ganha",
        order: 6,
        type: "ganha",
        tone: "success",
        probability: 100,
        requiresNextAction: false,
        requiresExpectedCloseDate: false,
      },
      {
        key: "perdidas",
        name: "Perdida",
        order: 7,
        type: "perdida",
        tone: "danger",
        probability: 0,
        requiresNextAction: false,
        requiresExpectedCloseDate: false,
      },
    ];

    await trx
      .insertInto("stages")
      .values(
        stages.map((stage) => ({
          organization_id: organizationId,
          pipeline_id: pipelineId,
          key: stage.key,
          name: stage.name,
          stage_order: stage.order,
          type: stage.type,
          tone: stage.tone,
          suggested_probability: stage.probability,
          requires_next_action: stage.requiresNextAction,
          requires_expected_close_date: stage.requiresExpectedCloseDate,
        })),
      )
      .execute();
  }
}
