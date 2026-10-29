import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { hasCapability } from "../permissions/capability.js";
import { OpportunitiesService } from "./opportunities.service.js";

/** Mesmos nomes de `ProjectSheet` (`apps/api/.../presales-sheet.ts`), ver migration 0086/0092. */
const SCALAR_FIELDS = [
  "vertical",
  "description",
  "deadline",
  "procurement_modality",
  "procurement_subtype",
] as const;
type ScalarField = (typeof SCALAR_FIELDS)[number];
function isScalarField(field: string): field is ScalarField {
  return (SCALAR_FIELDS as readonly string[]).includes(field);
}

interface OpportunityScalarFields {
  vertical: string | null;
  description: string | null;
  deadline: Date | null;
  procurement_modality: string | null;
  procurement_subtype: string | null;
}

function dataParaTexto(data: Date): string {
  return data.toISOString().slice(0, 10);
}

/** Lê o valor ATUAL de um campo escalar, já como texto (mesmo formato de `suggestion.value`). */
function lerCampoEscalar(atual: OpportunityScalarFields, field: ScalarField): string | null {
  switch (field) {
    case "vertical":
      return atual.vertical;
    case "description":
      return atual.description;
    case "deadline":
      return atual.deadline ? dataParaTexto(atual.deadline) : null;
    case "procurement_modality":
      return atual.procurement_modality;
    case "procurement_subtype":
      return atual.procurement_subtype;
  }
}

/**
 * Grava um campo escalar em `opportunities`. Switch explícito, não `{ [field]: value }`: o
 * nome da coluna nunca é construído por indexação dinâmica (mesma disciplina de todo o resto
 * do `OpportunitiesService`, que também não aceita nome de coluna como entrada).
 */
async function escreverCampoEscalar(
  trx: Transaction<Database>,
  opportunityId: string,
  field: ScalarField,
  value: string | null,
): Promise<void> {
  switch (field) {
    case "vertical":
      await trx
        .updateTable("opportunities")
        .set({ vertical: value })
        .where("id", "=", opportunityId)
        .execute();
      return;
    case "description":
      await trx
        .updateTable("opportunities")
        .set({ description: value })
        .where("id", "=", opportunityId)
        .execute();
      return;
    case "deadline":
      await trx
        .updateTable("opportunities")
        .set({ deadline: value })
        .where("id", "=", opportunityId)
        .execute();
      return;
    case "procurement_modality":
      await trx
        .updateTable("opportunities")
        .set({ procurement_modality: value })
        .where("id", "=", opportunityId)
        .execute();
      return;
    case "procurement_subtype":
      await trx
        .updateTable("opportunities")
        .set({ procurement_subtype: value })
        .where("id", "=", opportunityId)
        .execute();
      return;
  }
}

export interface EnrichmentSuggestionDto {
  id: string;
  field: string;
  value: string;
  currentValue: string | string[] | null;
  status: string;
  source: string;
  model: string | null;
  documentId: string | null;
  aiRunId: string | null;
  previousValue: string | null;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface EnrichmentSuggestionsListDto {
  canDecide: boolean;
  suggestions: EnrichmentSuggestionDto[];
}

interface SuggestionRow {
  id: string;
  opportunity_id: string;
  document_id: string | null;
  field: string;
  value: string;
  source: string;
  model: string | null;
  status: string;
  reviewed_by_user_id: string | null;
  reviewed_at: Date | null;
  ai_run_id: string | null;
  previous_value: string | null;
  created_at: Date;
}

function paraDto(row: SuggestionRow): EnrichmentSuggestionDto {
  return {
    id: row.id,
    field: row.field,
    value: row.value,
    currentValue: null,
    status: row.status,
    source: row.source,
    model: row.model,
    documentId: row.document_id,
    aiRunId: row.ai_run_id,
    previousValue: row.previous_value,
    reviewedByUserId: row.reviewed_by_user_id,
    reviewedAt: row.reviewed_at ? row.reviewed_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  };
}

/**
 * Fase 2 do roadmap, tarefa C2 — revisão e aplicação do enriquecimento da oportunidade por
 * edital (`opportunity_enrichment_suggestions`, migration 0086/0087/0092; análise completa em
 * `/tmp/obra-f2/C2-analise.md`). Dona SÓ da decisão (aceitar/rejeitar/desfazer) — nunca da
 * inserção: quem insere é `proposeOpportunityEnrichmentActivity` (`infra/temporal/src/
 * activities.ts`) e `EnrichmentService.proposeIrregularRegistrationRisk`
 * (`apps/api/.../enrichment.service.ts`), nenhum dos dois é dono desta classe.
 *
 * Nunca usa `OpportunitiesService.update()` para aplicar o valor aprovado: aquele método abre
 * a PRÓPRIA transação e dispara `avisarMudancaDaOportunidade` (aviso ao Pre-Sales, fora do
 * escopo desta fase — ver mapa funcional item (a)). A regra 11 deste contrato exige UMA
 * transação (UPDATE em `opportunities` + status da sugestão) — por isso o UPDATE em
 * `opportunities` é feito aqui, direto, na mesma transação de `decide()`/`desfazer()`.
 */
@Injectable()
export class OpportunityEnrichmentSuggestionsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
  ) {}

  /** Mesmo padrão de `ApprovalsService.resolveActor` — fail-closed se o e-mail do token não bate com nenhum usuário da organização. */
  private async resolveActor(
    trx: Transaction<Database>,
    email: string,
  ): Promise<{ userId: string }> {
    const user = await trx
      .selectFrom("users")
      .select(["id"])
      .where("email", "=", email)
      .executeTakeFirst();
    if (!user) throw new NotFoundException("usuário autenticado não encontrado na organização");
    return { userId: user.id };
  }

  /**
   * Lista TODAS as sugestões da oportunidade, qualquer status — a tela mostra pendente,
   * aceita (com desfazer), rejeitada e superada, não só a fila do que falta decidir.
   * `canDecide`: mesma capacidade de `BusinessWriteGuard` (decisão do dono C2-2) — calculada
   * aqui porque a sessão do front (`useSession.ts`) não expõe a capacidade do usuário logado;
   * a tela usa este campo para esconder os botões de decisão, em vez de deixar clicar e
   * descobrir por um 403 que não pode.
   */
  async list(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
  ): Promise<EnrichmentSuggestionsListDto> {
    // 404 (não 403) para quem está fora do escopo de visibilidade da oportunidade — mesma
    // regra de qualquer outra sub-tela dela (stakeholders, produtos, trilha de valor). Leitura
    // pura: não precisa da mesma transação do que segue.
    await this.opportunities.findById(tenantContext, viewerEmail, opportunityId);

    const [rows, atual, canDecide] = await Promise.all([
      withTenant(this.db, tenantContext, (trx) =>
        trx
          .selectFrom("opportunity_enrichment_suggestions")
          .selectAll()
          .where("opportunity_id", "=", opportunityId)
          .orderBy("field", "asc")
          .orderBy("created_at", "desc")
          .execute(),
      ),
      withTenant(this.db, tenantContext, (trx) =>
        trx
          .selectFrom("opportunities")
          .select([
            "vertical",
            "description",
            "deadline",
            "procurement_modality",
            "procurement_subtype",
            "risks",
          ])
          .where("id", "=", opportunityId)
          .executeTakeFirstOrThrow(),
      ),
      hasCapability(this.db, tenantContext, viewerEmail, "business.write"),
    ]);

    return {
      canDecide,
      suggestions: rows.map((row) => {
        const dto = paraDto(row);
        if (row.field === "risks") {
          dto.currentValue = atual.risks;
        } else if (isScalarField(row.field)) {
          dto.currentValue = lerCampoEscalar(atual, row.field);
        }
        return dto;
      }),
    };
  }

  /**
   * Decisão do dono C2-3: aceitar grava o valor anterior para desfazer; campo já preenchido
   * sempre exige decisão explícita (nunca aplica por omissão — não há caminho de "ignorar
   * silenciosamente"). Decisão C2-2: quem decide é quem já edita a oportunidade —
   * `assertEditableInTransaction` é a MESMA checagem de escopo de `OpportunitiesService.
   * update()` (perfil Gestor/Pré-vendas só na própria equipe/vínculo, não só a capacidade
   * `business.write`), rodando na MESMA transação do UPDATE.
   */
  async decide(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
    suggestionId: string,
    decision: "aceito" | "rejeitado",
  ): Promise<EnrichmentSuggestionDto> {
    return withTenant(this.db, tenantContext, async (trx) => {
      await this.opportunities.assertEditableInTransaction(trx, viewerEmail, opportunityId);
      const actor = await this.resolveActor(trx, viewerEmail);

      const suggestion = await trx
        .selectFrom("opportunity_enrichment_suggestions")
        .selectAll()
        .where("id", "=", suggestionId)
        .where("opportunity_id", "=", opportunityId)
        .executeTakeFirst();
      if (!suggestion) throw new NotFoundException("sugestão não encontrada");
      // 409, não 400: o estado mudou debaixo do pé de quem decidiu (outra aba decidiu
      // primeiro, ou uma sugestão nova superou esta) — nunca aplicar uma decisão sobre uma
      // sugestão que não está mais pendente.
      if (suggestion.status !== "sugerido") {
        throw new ConflictException(`sugestão já decidida (status atual: ${suggestion.status})`);
      }

      let previousValue: string | null = null;

      if (decision === "aceito") {
        if (suggestion.field === "risks") {
          const opportunity = await trx
            .selectFrom("opportunities")
            .select(["risks"])
            .where("id", "=", opportunityId)
            .executeTakeFirstOrThrow();
          const risks = Array.isArray(opportunity.risks) ? opportunity.risks : [];
          // Decisão do dono: aplicar ADICIONA ao array, nunca substitui (mesmo invariante de
          // `executeMarkOpportunityAtRisk`) — sem duplicar se o item já estiver lá.
          if (!risks.includes(suggestion.value)) {
            await trx
              .updateTable("opportunities")
              .set({ risks: [...risks, suggestion.value] })
              .where("id", "=", opportunityId)
              .execute();
          }
          // `previous_value` fica null para `risks`: o "anterior" é o array sem este item,
          // recomputável a partir do próprio `suggestion.value` no desfazer — nunca um escalar.
        } else if (isScalarField(suggestion.field)) {
          const opportunity = await trx
            .selectFrom("opportunities")
            .select([
              "vertical",
              "description",
              "deadline",
              "procurement_modality",
              "procurement_subtype",
            ])
            .where("id", "=", opportunityId)
            .executeTakeFirstOrThrow();
          previousValue = lerCampoEscalar(opportunity, suggestion.field);
          await escreverCampoEscalar(trx, opportunityId, suggestion.field, suggestion.value);
        } else {
          // Nunca deveria acontecer — só os dois caminhos de inserção escrevem `field`, e os
          // dois só usam os 5 escalares + `risks`. Falha alto e claro em vez de aplicar um
          // UPDATE sobre um nome de campo não catalogado.
          throw new ConflictException(`campo de sugestão desconhecido: ${suggestion.field}`);
        }
      }

      const atualizado = await trx
        .updateTable("opportunity_enrichment_suggestions")
        .set({
          status: decision,
          reviewed_by_user_id: actor.userId,
          reviewed_at: new Date().toISOString(),
          previous_value: previousValue,
        })
        .where("id", "=", suggestionId)
        .returningAll()
        .executeTakeFirstOrThrow();

      return paraDto(atualizado);
    });
  }

  /**
   * Desfazer (decisão C2-3; mecanismo equivalente a `previousValue`/`ai_action_undo_log` de
   * `update_lead_field` — ver `/tmp/obra-f2/C2-analise.md`, seção "Como volta atrás"). Só
   * reverte uma sugestão `aceito`; ao desfazer, a sugestão volta a `sugerido` e reentra na
   * revisão (nenhuma outra `sugerido` do mesmo campo pode coexistir vinda do fluxo normal,
   * porque toda nova inserção já supera a anterior antes de chegar a `aceito`).
   */
  async desfazer(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
    suggestionId: string,
  ): Promise<EnrichmentSuggestionDto> {
    return withTenant(this.db, tenantContext, async (trx) => {
      await this.opportunities.assertEditableInTransaction(trx, viewerEmail, opportunityId);

      const suggestion = await trx
        .selectFrom("opportunity_enrichment_suggestions")
        .selectAll()
        .where("id", "=", suggestionId)
        .where("opportunity_id", "=", opportunityId)
        .executeTakeFirst();
      if (!suggestion) throw new NotFoundException("sugestão não encontrada");
      if (suggestion.status !== "aceito") {
        throw new ConflictException(
          `só é possível desfazer uma sugestão aceita (status atual: ${suggestion.status})`,
        );
      }

      if (suggestion.field === "risks") {
        const opportunity = await trx
          .selectFrom("opportunities")
          .select(["risks"])
          .where("id", "=", opportunityId)
          .executeTakeFirstOrThrow();
        const risks = Array.isArray(opportunity.risks) ? opportunity.risks : [];
        // Achado BAIXA da revisão de segurança (Fase 2, C2B): `filter` removeria QUALQUER
        // ocorrência igual a `suggestion.value`, não só a que esta aprovação acrescentou. Conta
        // antes de agir: 0 (já removido) ou >1 (ambíguo, não dá para saber qual é a desta
        // aprovação) recusam com 409, mesma régua do ramo escalar abaixo — só remove quando há
        // exatamente UMA ocorrência para remover.
        const ocorrencias = risks.filter((risco) => risco === suggestion.value).length;
        if (ocorrencias !== 1) {
          throw new ConflictException(
            ocorrencias === 0
              ? `o risco "${suggestion.value}" já não consta na oportunidade (foi removido depois da aprovação); desfazer não se aplica mais`
              : `o risco "${suggestion.value}" aparece mais de uma vez na oportunidade; não é possível saber qual ocorrência é a desta aprovação, desfazer não se aplica`,
          );
        }
        const indice = risks.indexOf(suggestion.value);
        await trx
          .updateTable("opportunities")
          .set({ risks: [...risks.slice(0, indice), ...risks.slice(indice + 1)] })
          .where("id", "=", opportunityId)
          .execute();
      } else if (isScalarField(suggestion.field)) {
        // Achado MÉDIA da revisão de segurança (Fase 2, C2B): restaurar `previous_value` sem
        // checar o valor atual sobrescrevia em silêncio uma edição humana feita depois da
        // aprovação (ex.: aceitar sugestão de `description`, alguém edita o campo pela tela
        // normal, e só então clica "desfazer" na sugestão antiga). Só restaura se o campo ainda
        // estiver EXATAMENTE como a aprovação deixou (`suggestion.value`) — mesma régua de
        // `undoStageChange`/`undoRiskMark` em `ai-actions.service.ts`.
        const opportunity = await trx
          .selectFrom("opportunities")
          .select([
            "vertical",
            "description",
            "deadline",
            "procurement_modality",
            "procurement_subtype",
          ])
          .where("id", "=", opportunityId)
          .executeTakeFirstOrThrow();
        if (lerCampoEscalar(opportunity, suggestion.field) !== suggestion.value) {
          throw new ConflictException(
            `o campo "${suggestion.field}" foi alterado depois da aprovação; desfazer não se aplica mais`,
          );
        }
        await escreverCampoEscalar(trx, opportunityId, suggestion.field, suggestion.previous_value);
      }

      const atualizado = await trx
        .updateTable("opportunity_enrichment_suggestions")
        .set({
          status: "sugerido",
          reviewed_by_user_id: null,
          reviewed_at: null,
          previous_value: null,
        })
        .where("id", "=", suggestionId)
        .returningAll()
        .executeTakeFirstOrThrow();

      return paraDto(atualizado);
    });
  }
}
