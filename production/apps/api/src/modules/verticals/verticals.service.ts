import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { chaveDoNome, withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { PresalesTemporalClientService } from "../presales/presales-temporal-client.service.js";
import type { CreateVerticalDto, UpdateVerticalDto } from "./dto/vertical.dto.js";
import { listarSubverticais, listarVerticais } from "./vertical-choice.js";

/** Limites que o contrato com o CMPCP garante. */
export const MAXIMO_DE_VERTICAIS = 200;
export const MAXIMO_DE_SUBVERTICAIS = 2000;

type Tabela = "verticals" | "subverticals";

/**
 * O texto antigo de cada oportunidade sem vertical: a coluna `vertical`; se vazia, a vertical da
 * última demanda enviada.
 */
async function textosAntigos(trx: Transaction<Database>) {
  const r = await sql<{ id: string; texto: string }>`
    select o.id, coalesce(nullif(btrim(o.vertical), ''), d.texto) as texto
      from opportunities o
      left join lateral (
        select nullif(btrim(p.sheet->>'vertical'), '') as texto
          from presales_demands p
         where p.opportunity_id = o.id and nullif(btrim(p.sheet->>'vertical'), '') is not null
         order by p.sent_at desc nulls last
         limit 1
      ) d on true
     where o.vertical_id is null and o.deleted_at is null
       and coalesce(nullif(btrim(o.vertical), ''), d.texto) is not null
  `.execute(trx);
  return r.rows;
}

@Injectable()
export class VerticalsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(PresalesTemporalClientService) private readonly temporal: PresalesTemporalClientService,
  ) {}

  async list(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const subs = await listarSubverticais(trx);
      const usados = await this.usados(trx);
      return (await listarVerticais(trx)).map((v) => ({
        ...v,
        used: usados.has(v.id),
        subverticals: subs
          .filter((s) => s.verticalId === v.id)
          .map(({ id, name, isActive, sortOrder }) => ({
            id,
            name,
            isActive,
            sortOrder,
            used: usados.has(id),
          })),
      }));
    });
  }

  /** Quantas oportunidades apontam para cada item (tela de cadastro, só administrador). */
  async uso(tenantContext: TenantContext): Promise<Record<string, number>> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const r = await sql<{ id: string; n: string }>`
        select vertical_id as id, count(*) as n from opportunities
         where vertical_id is not null and deleted_at is null group by vertical_id
        union all
        select subvertical_id, count(*) from opportunities
         where subvertical_id is not null and deleted_at is null group by subvertical_id
      `.execute(trx);
      return Object.fromEntries(r.rows.map((x) => [x.id, Number(x.n)]));
    });
  }

  private async usados(trx: Transaction<Database>): Promise<Set<string>> {
    const r = await sql<{ id: string }>`
      select id from verticals where first_used_at is not null
      union all select id from subverticals where first_used_at is not null
    `.execute(trx);
    return new Set(r.rows.map((x) => x.id));
  }

  async create(tenantContext: TenantContext, dto: CreateVerticalDto, verticalId?: string) {
    const tabela: Tabela = verticalId ? "subverticals" : "verticals";
    const criada = await this.gravar(tenantContext, async (trx) => {
      if (verticalId) await this.exigir(trx, "verticals", verticalId);
      const total = await trx
        .selectFrom(tabela)
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .executeTakeFirstOrThrow();
      const limite = verticalId ? MAXIMO_DE_SUBVERTICAIS : MAXIMO_DE_VERTICAIS;
      if (Number(total.n) >= limite) {
        throw new BadRequestException(`limite de ${limite} itens atingido`);
      }
      const base = {
        organization_id: tenantContext.organizationId,
        name: dto.name,
        name_key: chaveDoNome(dto.name),
        sort_order: Number(total.n),
      };
      if (verticalId) {
        return trx
          .insertInto("subverticals")
          .values({ ...base, vertical_id: verticalId })
          .returning(["id", "name", "is_active as isActive"])
          .executeTakeFirstOrThrow();
      }
      return trx
        .insertInto("verticals")
        .values(base)
        .returning(["id", "name", "is_active as isActive"])
        .executeTakeFirstOrThrow();
    });
    return criada;
  }

  async update(
    tenantContext: TenantContext,
    dto: UpdateVerticalDto,
    verticalId: string,
    subverticalId?: string,
  ) {
    const tabela: Tabela = subverticalId ? "subverticals" : "verticals";
    const mudancas = {
      ...(dto.name !== undefined ? { name: dto.name, name_key: chaveDoNome(dto.name) } : {}),
      ...(dto.isActive !== undefined ? { is_active: dto.isActive } : {}),
      ...(dto.sortOrder !== undefined ? { sort_order: dto.sortOrder } : {}),
    };
    if (Object.keys(mudancas).length === 0) throw new BadRequestException("nada a alterar");
    return this.gravar(tenantContext, async (trx) => {
      await this.exigir(trx, tabela, subverticalId ?? verticalId, subverticalId && verticalId);
      return trx
        .updateTable(tabela)
        .set(mudancas)
        .where("id", "=", subverticalId ?? verticalId)
        .returning(["id", "name", "is_active as isActive"])
        .executeTakeFirstOrThrow();
    });
  }

  async remove(tenantContext: TenantContext, verticalId: string, subverticalId?: string) {
    const tabela: Tabela = subverticalId ? "subverticals" : "verticals";
    await this.gravar(tenantContext, async (trx) => {
      await this.exigir(trx, tabela, subverticalId ?? verticalId, subverticalId && verticalId);
      await trx
        .deleteFrom(tabela)
        .where("id", "=", subverticalId ?? verticalId)
        .execute();
    });
  }

  /** O que há de texto antigo nas oportunidades, com contagem e se há item de nome igual. */
  async pendentes(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const ativos = new Set(
        (await listarVerticais(trx)).filter((v) => v.isActive).map((v) => chaveDoNome(v.name)),
      );
      const grupos = new Map<string, { text: string; count: number; matches: boolean }>();
      for (const { texto } of await textosAntigos(trx)) {
        const chave = chaveDoNome(texto);
        const grupo = grupos.get(chave) ?? { text: texto, count: 0, matches: ativos.has(chave) };
        grupo.count += 1;
        grupos.set(chave, grupo);
      }
      return [...grupos.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
    });
  }

  /**
   * "Ligar" de uma linha dos textos antigos: o administrador escolhe o item para aquele texto
   * (nome igual já vem selecionado na tela). Só quem está sem vertical.
   */
  async ligarTexto(tenantContext: TenantContext, texto: string, verticalId: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const vertical = await trx
        .selectFrom("verticals")
        .select("is_active")
        .where("id", "=", verticalId)
        .executeTakeFirst();
      if (!vertical) throw new NotFoundException("item não encontrado");
      if (!vertical.is_active) throw new BadRequestException("esta vertical está desativada");
      return { linked: await this.ligarNa(trx, texto, verticalId) };
    });
  }

  private async ligarNa(trx: Transaction<Database>, texto: string, verticalId: string) {
    const chave = chaveDoNome(texto);
    const ids = (await textosAntigos(trx))
      .filter((o) => chaveDoNome(o.texto) === chave)
      .map((o) => o.id);
    if (ids.length === 0) return 0;
    const r = await trx
      .updateTable("opportunities")
      .set({ vertical_id: verticalId })
      .where("id", "in", ids)
      .where("vertical_id", "is", null)
      .executeTakeFirst();
    return Number(r.numUpdatedRows);
  }

  /**
   * "Ligar": só nome igual (sem acento, caixa e espaços), só quem está sem vertical, sem
   * sinônimo nem IA. Uma transação por vertical; cada oportunidade ligada passa pela trilha.
   */
  async ligar(tenantContext: TenantContext) {
    const verticais = await withTenant(this.db, tenantContext, listarVerticais);
    let ligadas = 0;
    for (const vertical of verticais.filter((v) => v.isActive)) {
      ligadas += await withTenant(this.db, tenantContext, (trx) =>
        this.ligarNa(trx, vertical.name, vertical.id),
      );
    }
    return { linked: ligadas };
  }

  private async exigir(
    trx: Transaction<Database>,
    tabela: Tabela,
    id: string,
    verticalId?: string,
  ): Promise<void> {
    const achado =
      tabela === "verticals"
        ? await trx.selectFrom("verticals").select("id").where("id", "=", id).executeTakeFirst()
        : await trx
            .selectFrom("subverticals")
            .select("id")
            .where("id", "=", id)
            .where("vertical_id", "=", verticalId ?? "")
            .executeTakeFirst();
    if (!achado) throw new NotFoundException("item não encontrado");
  }

  /** Grava, traduz as recusas do banco e, depois do commit, manda a lista ao CMPCP. */
  private async gravar<T>(
    tenantContext: TenantContext,
    fn: (trx: Transaction<Database>) => Promise<T>,
  ): Promise<T> {
    let resultado: T;
    try {
      resultado = await withTenant(this.db, tenantContext, fn);
    } catch (erro) {
      const { code, constraint } = erro as { code?: string; constraint?: string };
      if (code === "23505") throw new ConflictException("já existe um item com este nome");
      if (constraint === "vertical_catalog_em_uso" || code === "23503") {
        throw new ConflictException("item já usado não se exclui; desative-o");
      }
      throw erro;
    }
    void this.temporal.sincronizarCatalogo(tenantContext.organizationId);
    return resultado;
  }
}
