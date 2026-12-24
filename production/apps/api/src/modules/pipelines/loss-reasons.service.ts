import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import type { CreateLossReasonDto, UpdateLossReasonDto } from "./dto/loss-reason.dto.js";

const KIND = "loss_reason";
const COLUNAS = ["id", "label", "is_active as isActive"] as const;

/** Cadastro dos motivos de perda (`taxonomy_terms`, kind 'loss_reason'); auditado por trigger. */
@Injectable()
export class LossReasonsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  list(tenantContext: TenantContext, { todos = false } = {}) {
    return withTenant(this.db, tenantContext, async (trx) => {
      let query = trx.selectFrom("taxonomy_terms").select(COLUNAS).where("kind", "=", KIND);
      if (!todos) query = query.where("is_active", "=", true);
      return query.orderBy("sort_order").orderBy("label").execute();
    });
  }

  create(tenantContext: TenantContext, dto: CreateLossReasonDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      await this.recusarRepetido(trx, dto.label);
      const { ultima } = await trx
        .selectFrom("taxonomy_terms")
        .select((eb) => eb.fn.max("sort_order").as("ultima"))
        .where("kind", "=", KIND)
        .executeTakeFirstOrThrow();
      return trx
        .insertInto("taxonomy_terms")
        .values({
          organization_id: tenantContext.organizationId,
          kind: KIND,
          // O slug não aparece em lugar nenhum (o negócio guarda o nome); só precisa ser único.
          slug: randomUUID(),
          label: dto.label,
          sort_order: (ultima ?? -1) + 1,
          is_system: false,
        })
        .returning(COLUNAS)
        .executeTakeFirstOrThrow();
    });
  }

  update(tenantContext: TenantContext, id: string, dto: UpdateLossReasonDto) {
    return withTenant(this.db, tenantContext, async (trx) => {
      if (dto.label !== undefined) await this.recusarRepetido(trx, dto.label, id);
      const mudancas = {
        ...(dto.label !== undefined ? { label: dto.label } : {}),
        ...(dto.active !== undefined ? { is_active: dto.active } : {}),
      };
      // `set` vazio é erro de sintaxe no Postgres.
      if (Object.keys(mudancas).length === 0) {
        throw new BadRequestException("nada a alterar");
      }
      const termo = await trx
        .updateTable("taxonomy_terms")
        .set(mudancas)
        .where("id", "=", id)
        .where("kind", "=", KIND)
        .returning(COLUNAS)
        .executeTakeFirst();
      if (!termo) throw new NotFoundException("motivo não encontrado");
      return termo;
    });
  }

  /** Negócios já perdidos guardam o texto do motivo: excluir o termo não mexe neles. */
  remove(tenantContext: TenantContext, id: string): Promise<void> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const apagado = await trx
        .deleteFrom("taxonomy_terms")
        .where("id", "=", id)
        .where("kind", "=", KIND)
        .returning("id")
        .executeTakeFirst();
      if (!apagado) throw new NotFoundException("motivo não encontrado");
    });
  }

  private async recusarRepetido(trx: Transaction<Database>, label: string, excetoId?: string) {
    let query = trx
      .selectFrom("taxonomy_terms")
      .select("id")
      .where("kind", "=", KIND)
      .where(sql<boolean>`lower(trim(label)) = lower(${label})`);
    if (excetoId) query = query.where("id", "<>", excetoId);
    if (await query.executeTakeFirst()) {
      throw new ConflictException(`já existe um motivo chamado "${label}"`);
    }
  }
}
