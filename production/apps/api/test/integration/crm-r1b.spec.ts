import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { DbModule } from "../../src/db/db.module.js";
import { LeadsModule } from "../../src/modules/leads/leads.module.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import { SearchService } from "../../src/modules/search/search.service.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-R1b (11/12/2026) — lead anonimizado (LGPD) fora da lista de leads e da busca global, como a
 * pessoa (CRM-RES-A); texto livre (valor de campo personalizado) sai; a linha e a trilha ficam.
 */
const temporalFalso = {
  purgeSubjectAudit: async () => ({ auditEntriesDeleted: 0 }),
  recordErasure: async () => undefined,
};

describe("CRM-R1b", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let leads: LeadsService;

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-r1b");
    admin = await createSyntheticUser(org, "admin@crm-r1b.test", "org_admin");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        LeadsModule,
      ],
    }).compile();
    leads = moduleRef.get(LeadsService, { strict: false });
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("lead anonimizado some da lista e da busca; pessoa segue fora; linha, texto livre e trilha", async () => {
    const db = getMigratorDb();
    const lead = await db
      .insertInto("leads")
      .values({
        organization_id: org.id,
        contact_name: "Beltrana Resb",
        origin: "manual",
        channel_handle: "beltrana.resb@exemplo.invalid",
        message: "quero proposta, falar com Beltrana Resb",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const pessoa = await db
      .insertInto("people")
      .values({ organization_id: org.id, name: "Ciclana Resb" })
      .returning("id")
      .executeTakeFirstOrThrow();
    const def = await db
      .insertInto("custom_field_definitions")
      .values({
        organization_id: org.id,
        entity_type: "lead",
        key: "obs_resb",
        label: "Obs",
        field_type: "text",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .insertInto("custom_field_values")
      .values({
        organization_id: org.id,
        field_definition_id: def.id,
        entity_type: "lead",
        entity_id: lead.id,
        value_text: "telefone pessoal da Beltrana [HML78]",
      })
      .execute();

    const ctx = tenantOf(org, admin);
    const search = new SearchService(getAppDb());
    const ids = async () =>
      ((await leads.list(ctx, admin.email)) as Array<{ id: string }>).map((l) => l.id);
    expect(await ids()).toContain(lead.id);

    const privacy = new PrivacyService(getAppDb(), temporalFalso as never);
    await privacy.anonymizeContact(ctx, "lead", lead.id);
    await privacy.anonymizeContact(ctx, "pessoa", pessoa.id);

    expect(await ids()).not.toContain(lead.id);
    const achados = (await search.search(ctx, admin.email, "Titular anonimizado")).map((r) => r.id);
    expect(achados).not.toContain(lead.id);
    expect(achados).not.toContain(pessoa.id);
    const people = new PeopleService(getAppDb(), {} as never);
    expect(((await people.list(ctx)) as Array<{ id: string }>).map((p) => p.id)).not.toContain(
      pessoa.id,
    );

    // a linha fica, anonimizada; o texto livre sai
    const linha = await db
      .selectFrom("leads")
      .select(["anonymized_at", "message", "channel_handle"])
      .where("id", "=", lead.id)
      .executeTakeFirstOrThrow();
    expect(linha.anonymized_at).not.toBeNull();
    expect(linha.message).toBeNull();
    const valor = await db
      .selectFrom("custom_field_values")
      .select("value_text")
      .where("entity_id", "=", lead.id)
      .executeTakeFirstOrThrow();
    expect(valor.value_text).toBeNull();

    // trilha do pedido de titular intacta
    const pedidos = await sql<{ n: string }>`
      select count(*)::text n from data_subject_requests
      where organization_id = ${org.id} and subject_id = ${lead.id}`.execute(db);
    expect(Number(pedidos.rows[0]!.n)).toBeGreaterThanOrEqual(1);
  });
});
