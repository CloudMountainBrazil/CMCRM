import { createHash } from "node:crypto";
import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { withTenant, type Database, type TenantContext } from "db";
import type { Kysely } from "kysely";
import { KYSELY_DB } from "../../db/db.module.js";
import { CompaniesService } from "../companies/companies.service.js";
import { EconomicGroupsService } from "../economic-groups/economic-groups.service.js";
import { PeopleService } from "../people/people.service.js";
import { prepararFoto } from "./photo-image.js";

export const TIPOS_COM_FOTO = ["person", "company", "economic-group"] as const;
export type TipoComFoto = (typeof TIPOS_COM_FOTO)[number];

const COLUNA = {
  person: "person_id",
  company: "company_id",
  "economic-group": "economic_group_id",
} as const;

/**
 * Dono de `record_photos`. Quem vê ou muda a foto é quem vê ou muda o cadastro: toda operação
 * passa antes pela leitura do módulo dono (404 para quem não alcança).
 */
@Injectable()
export class RecordPhotosService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(EconomicGroupsService) private readonly groups: EconomicGroupsService,
  ) {}

  private async alcanca(
    tenantContext: TenantContext,
    viewerEmail: string,
    tipo: TipoComFoto,
    id: string,
    leitura: boolean,
  ): Promise<void> {
    if (tipo === "person") await this.people.findById(tenantContext, id, viewerEmail);
    else if (tipo === "company") {
      await this.companies.findById(tenantContext, id, viewerEmail, { read: leitura });
    } else await this.groups.findById(tenantContext, viewerEmail, id);
  }

  async ler(
    tenantContext: TenantContext,
    viewerEmail: string,
    tipo: TipoComFoto,
    id: string,
    tamanho: "full" | "thumb",
  ): Promise<Buffer | null> {
    await this.alcanca(tenantContext, viewerEmail, tipo, id, true);
    const linha = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("record_photos")
        .select(tamanho === "thumb" ? "thumb as dados" : "image as dados")
        .where(COLUNA[tipo], "=", id)
        .executeTakeFirst(),
    );
    return linha ? Buffer.from(linha.dados, "base64") : null;
  }

  /** O arquivo é conferido antes de tocar no banco: se não servir, a foto anterior fica. */
  async gravar(
    tenantContext: TenantContext,
    viewerEmail: string,
    tipo: TipoComFoto,
    id: string,
    arquivo: Buffer,
  ): Promise<void> {
    await this.alcanca(tenantContext, viewerEmail, tipo, id, false);
    const { image, thumb } = await prepararFoto(arquivo);
    const valores = {
      image: image.toString("base64"),
      thumb: thumb.toString("base64"),
      sha256: createHash("sha256").update(image).digest("hex"),
      size_bytes: image.length,
      updated_by_user_id: tenantContext.userId ?? null,
      updated_at: new Date().toISOString(),
    };
    await withTenant(this.db, tenantContext, async (trx) => {
      if (tipo === "person") {
        const pessoa = await trx
          .selectFrom("people")
          .select("anonymized_at")
          .where("id", "=", id)
          .forUpdate()
          .executeTakeFirst();
        if (pessoa?.anonymized_at) {
          throw new BadRequestException("os dados desta pessoa já foram eliminados");
        }
      }
      await trx
        .insertInto("record_photos")
        .values({
          organization_id: tenantContext.organizationId,
          [COLUNA[tipo]]: id,
          ...valores,
        })
        .onConflict((oc) => oc.column(COLUNA[tipo]).doUpdateSet(valores))
        .execute();
    });
  }

  async remover(
    tenantContext: TenantContext,
    viewerEmail: string,
    tipo: TipoComFoto,
    id: string,
  ): Promise<void> {
    await this.alcanca(tenantContext, viewerEmail, tipo, id, false);
    await withTenant(this.db, tenantContext, (trx) =>
      trx.deleteFrom("record_photos").where(COLUNA[tipo], "=", id).execute(),
    );
  }
}
