import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { BadRequestException } from "@nestjs/common";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { IntegrationCatalogService } from "../../src/modules/integrations/integration-catalog.service.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  withTenant,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";
import { validar } from "../helpers/mini-json-schema.js";

/**
 * CMPEX F7, K1-CRM-B — o outbox de eventos de venda (migration 0161), provado contra o banco real:
 * gravado na MESMA transação do fato, revisão contígua por oportunidade, bytes congelados e
 * conformes ao CMCRM.v2, repetição neutra, aditivo ignorado, organização sem CMPEX intocada e a
 * opção "ganha exige proposta aceita" (C13, bloqueada sem par — L8).
 */
const aqui = path.dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(
  readFileSync(
    path.resolve(aqui, "../../../../../docs/tecnico/cmpex/CMCRM.v2.schema.json"),
    "utf8",
  ),
) as Record<string, unknown>;

interface Envelope {
  evento: string;
  revisao: string;
  correlacao: string;
  ocorrido_em: string;
  tipo: string;
  organizacao: string;
  versao_esquema: string;
  dados: Record<string, string | null>;
}

// Chave de cifra dos segredos de integração só para este processo de teste.
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

describe("CMPEX F7 — outbox de eventos de venda (0161)", () => {
  let org: SyntheticOrg;
  let outraOrg: SyntheticOrg;
  let admin: SyntheticUser;
  let dono2: SyntheticUser;
  let companyId: string;
  let pipelineId: string;
  const etapa = { a1: "", a2: "", ganha: "", perdida: "" };
  let service: OpportunitiesService;
  let app: NestFastifyApplication;
  const db = () => getMigratorDb();

  async function ligar(orgId: string, config: Record<string, unknown> = {}) {
    await db()
      .insertInto("integration_settings")
      .values({
        organization_id: orgId,
        integration_key: "cmpex",
        enabled: true,
        config: JSON.stringify({
          pairId: "par-teste",
          eventsUrl: "https://cmpex.sim.example.net",
          ...config,
        }),
      })
      .execute();
  }

  async function novaOportunidade(nome: string, value = "150000"): Promise<string> {
    const o = await db()
      .insertInto("opportunities")
      .values({
        organization_id: org.id,
        name: nome,
        company_id: companyId,
        pipeline_id: pipelineId,
        stage_id: etapa.a1,
        owner_user_id: admin.id,
        value,
        expected_close_date: "2026-12-30",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return o.id;
  }

  async function eventos(opportunityId: string) {
    const linhas = await db()
      .selectFrom("cmpex_outbox")
      .select([
        "event_type",
        "revision",
        "payload_bytes",
        "payload_sha256",
        "state",
        "occurred_at",
        "event_id",
      ])
      .where("opportunity_id", "=", opportunityId)
      .orderBy("revision", "asc")
      .execute();
    return linhas.map((l) => ({
      ...l,
      revision: Number(l.revision),
      env: JSON.parse((l.payload_bytes as unknown as Buffer).toString("utf8")) as Envelope,
    }));
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("cmpex-outbox");
    outraOrg = await createSyntheticOrg("cmpex-outbox-b");
    admin = await createSyntheticUser(org, "admin@cmpex-outbox.test", "org_admin");
    dono2 = await createSyntheticUser(org, "vendedor@cmpex-outbox.test", "member");
    companyId = await createSyntheticCompany(org, "Cliente CMPEX", { taxId: "12345678000195" });
    const pipeline = await db()
      .insertInto("pipelines")
      .values({ organization_id: org.id, name: "Funil CMPEX", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow();
    pipelineId = pipeline.id;
    let ordem = 1;
    for (const [chave, tipo] of [
      ["a1", "aberta"],
      ["a2", "aberta"],
      ["ganha", "ganha"],
      ["perdida", "perdida"],
    ] as const) {
      const s = await db()
        .insertInto("stages")
        .values({
          organization_id: org.id,
          pipeline_id: pipelineId,
          key: chave,
          name: `Etapa ${chave}`,
          stage_order: ordem++,
          type: tipo,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      etapa[chave] = s.id;
    }
    await ligar(org.id);
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(OpportunitiesService);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outraOrg.id);
    await closeTestDbConnections();
  });

  it("moveStage para ganha grava o evento na MESMA transação: mesmo instante da linha de histórico, bytes conformes ao v2", async () => {
    const op = await novaOportunidade("Venda ganha");
    await service.moveStage(tenantOf(org, admin), admin.email, op, { stageId: etapa.ganha });
    const [ev] = await eventos(op);
    expect(ev?.event_type).toBe("opportunity.won");
    expect(ev?.revision).toBe(1);
    expect(ev?.env.dados).toMatchObject({
      oportunidade: op,
      revisao: "1",
      cliente: companyId,
      moeda: "BRL",
      valor: "150000.00",
      situacao: "ganha",
      documento: "12345678000195",
      pais: "BR",
      etapa: etapa.ganha,
      etapa_tipo: "ganha",
    });
    expect(ev?.env.versao_esquema).toBe("2.0");
    expect(ev?.env.organizacao).toBe(org.slug);
    expect(validar(schema, ev?.env)).toEqual([]);
    // O fato e a linha nascem juntos: `now()` da transação é o `changed_at` do histórico.
    const hist = await db()
      .selectFrom("opportunity_stage_history")
      .select("changed_at")
      .where("opportunity_id", "=", op)
      .where("to_stage_id", "=", etapa.ganha)
      .executeTakeFirstOrThrow();
    expect(new Date(ev!.occurred_at).getTime()).toBe(new Date(hist.changed_at).getTime());
    // Bytes congelados: o sha256 gravado é o dos bytes.
    expect(ev?.payload_sha256).toBe(
      createHash("sha256")
        .update(ev!.payload_bytes as unknown as Buffer)
        .digest("hex"),
    );
  });

  it("transação desfeita não deixa evento nem queima número de revisão (revisão contígua)", async () => {
    const op = await novaOportunidade("Rollback");
    await expect(
      withTenant(db(), tenantOf(org, admin), async (trx) => {
        await trx
          .updateTable("opportunities")
          .set({ stage_id: etapa.a2 })
          .where("id", "=", op)
          .execute();
        throw new Error("desfaz");
      }),
    ).rejects.toThrow("desfaz");
    expect(await eventos(op)).toHaveLength(0);

    await service.moveStage(tenantOf(org, admin), admin.email, op, { stageId: etapa.a2 });
    await withTenant(db(), tenantOf(org, admin), (trx) =>
      trx.updateTable("opportunities").set({ value: "200000" }).where("id", "=", op).execute(),
    );
    await withTenant(db(), tenantOf(org, admin), (trx) =>
      trx
        .updateTable("opportunities")
        .set({ owner_user_id: dono2.id })
        .where("id", "=", op)
        .execute(),
    );
    const evs = await eventos(op);
    expect(evs.map((e) => [e.revision, e.event_type])).toEqual([
      [1, "opportunity.stage_changed"],
      [2, "opportunity.value_changed"],
      [3, "opportunity.owner_changed"],
    ]);
    expect(evs[0]?.env.dados).toMatchObject({
      etapa: etapa.a2,
      etapa_tipo: "aberta",
      situacao: "alterada",
    });
    expect(evs[2]?.env.dados.dono).toBe(dono2.id);
    for (const e of evs) expect(validar(schema, e.env)).toEqual([]);
  });

  it("vários efeitos na mesma transação: revisões consecutivas em ordem fixa e UMA correlação", async () => {
    const op = await novaOportunidade("Vários efeitos");
    await withTenant(db(), tenantOf(org, admin), (trx) =>
      trx
        .updateTable("opportunities")
        .set({ stage_id: etapa.a2, value: "1", owner_user_id: dono2.id })
        .where("id", "=", op)
        .execute(),
    );
    const evs = await eventos(op);
    expect(evs.map((e) => e.event_type)).toEqual([
      "opportunity.stage_changed",
      "opportunity.value_changed",
      "opportunity.owner_changed",
    ]);
    expect(new Set(evs.map((e) => e.env.correlacao)).size).toBe(1);
    expect(evs.map((e) => e.env.dados.revisao)).toEqual(["1", "2", "3"]);
  });

  it("repetição neutra: gravar o mesmo estado de novo não emite evento", async () => {
    const op = await novaOportunidade("Repetição");
    await withTenant(db(), tenantOf(org, admin), (trx) =>
      trx
        .updateTable("opportunities")
        .set({ stage_id: etapa.a1, value: "150000", owner_user_id: admin.id })
        .where("id", "=", op)
        .execute(),
    );
    expect(await eventos(op)).toHaveLength(0);
  });

  it("perder, reabrir e arquivar geram lost, reopened e archived; o arquivado não emite mais nada", async () => {
    const op = await novaOportunidade("Ciclo");
    await service.moveStage(tenantOf(org, admin), admin.email, op, {
      stageId: etapa.perdida,
      outcomeReason: "preço acima do orçamento",
    });
    await service.moveStage(tenantOf(org, admin), admin.email, op, { stageId: etapa.a1 });
    await service.remove(tenantOf(org, admin), op);
    await withTenant(db(), tenantOf(org, admin), (trx) =>
      trx.updateTable("opportunities").set({ value: "3" }).where("id", "=", op).execute(),
    );
    const evs = await eventos(op);
    expect(evs.map((e) => [e.event_type, e.env.dados.situacao])).toEqual([
      ["opportunity.lost", "perdida"],
      ["opportunity.reopened", "reaberta"],
      ["opportunity.archived", "arquivada"],
    ]);
    for (const e of evs) expect(validar(schema, e.env)).toEqual([]);
  });

  it("transferência em massa de dono: um evento owner_changed por oportunidade, cada uma na sua revisão", async () => {
    const a = await novaOportunidade("Massa A");
    const b = await novaOportunidade("Massa B");
    await withTenant(db(), tenantOf(org, admin), (trx) =>
      trx
        .updateTable("opportunities")
        .set({ owner_user_id: dono2.id })
        .where("id", "in", [a, b])
        .execute(),
    );
    for (const op of [a, b]) {
      const evs = await eventos(op);
      expect(evs.map((e) => [e.revision, e.event_type])).toEqual([
        [1, "opportunity.owner_changed"],
      ]);
    }
  });

  it("proposta aceita (PreSales) emite proposal.accepted com a trinca; num ganho com várias, vale a aceita mais recente (L9)", async () => {
    const op = await novaOportunidade("Com propostas");
    const demanda = await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: op,
        company_id: companyId,
        demand_ref: "DEMO-27",
        sequence: 1,
        idempotency_key: `idem-${randomUUID()}`,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({}),
        sheet: JSON.stringify({}),
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();

    async function aceitar(presalesId: string, versao: number): Promise<void> {
      // Como a porta do PreSales: proposta e proveniência na MESMA transação (o gatilho é adiado).
      await withTenant(db(), tenantOf(org, admin), async (trx) => {
        const p = await trx
          .insertInto("proposals")
          .values({
            organization_id: org.id,
            opportunity_id: op,
            status: "aceita",
            total_value: "99.00",
            currency: "BRL",
          })
          .returning("id")
          .executeTakeFirstOrThrow();
        await trx
          .insertInto("presales_proposal_provenance")
          .values({
            organization_id: org.id,
            proposal_id: p.id,
            demand_id: demanda.id,
            presales_proposal_id: presalesId,
            presales_version: versao,
            presales_status: "accepted",
          } as never)
          .execute();
      });
    }
    await aceitar("PRO-23", 1);
    await new Promise((r) => setTimeout(r, 20));
    await aceitar("PRO-24", 2);
    await service.moveStage(tenantOf(org, admin), admin.email, op, { stageId: etapa.ganha });

    const evs = await eventos(op);
    expect(evs.map((e) => e.event_type)).toEqual([
      "proposal.accepted",
      "proposal.accepted",
      "opportunity.won",
    ]);
    expect(evs[0]?.env.dados).toMatchObject({
      proposta: "PRO-23",
      revisao_proposta: "1",
      demanda: "DEMO-27",
      situacao: "proposta_aceita",
    });
    expect(evs[2]?.env.dados).toMatchObject({
      proposta: "PRO-24",
      revisao_proposta: "2",
      demanda: "DEMO-27",
    });
    for (const e of evs) expect(validar(schema, e.env)).toEqual([]);
  });

  it("o conteúdo do evento é imutável: só o estado de entrega muda", async () => {
    const op = await novaOportunidade("Imutável");
    await service.moveStage(tenantOf(org, admin), admin.email, op, { stageId: etapa.ganha });
    await expect(
      sql`update cmpex_outbox set payload_bytes = '\x7b7d'::bytea where opportunity_id = ${op}`.execute(
        db(),
      ),
    ).rejects.toThrow(/imutavel/);
    await db()
      .updateTable("cmpex_outbox")
      .set({ state: "sent", delivered_at: new Date().toISOString() })
      .where("opportunity_id", "=", op)
      .execute();
  });

  it("organização sem CMPEX (ou desligada) não grava nada; oportunidade de aditivo é ignorada", async () => {
    // outra organização, sem a integração
    const company = await createSyntheticCompany(outraOrg, "Cliente sem CMPEX");
    const p = await db()
      .insertInto("pipelines")
      .values({ organization_id: outraOrg.id, name: "F", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow();
    const s1 = await db()
      .insertInto("stages")
      .values({
        organization_id: outraOrg.id,
        pipeline_id: p.id,
        key: "x",
        name: "x",
        stage_order: 1,
        type: "aberta",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const s2 = await db()
      .insertInto("stages")
      .values({
        organization_id: outraOrg.id,
        pipeline_id: p.id,
        key: "g",
        name: "g",
        stage_order: 2,
        type: "ganha",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const o = await db()
      .insertInto("opportunities")
      .values({
        organization_id: outraOrg.id,
        name: "sem",
        company_id: company,
        pipeline_id: p.id,
        stage_id: s1.id,
        value: "5",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db()
      .updateTable("opportunities")
      .set({ stage_id: s2.id, status: "ganha" })
      .where("id", "=", o.id)
      .execute();
    expect(await eventos(o.id)).toHaveLength(0);
    // desligar na organização com CMPEX
    await db()
      .updateTable("integration_settings")
      .set({ enabled: false })
      .where("organization_id", "=", org.id)
      .execute();
    const op = await novaOportunidade("Desligada");
    await db()
      .updateTable("opportunities")
      .set({ stage_id: etapa.a2 })
      .where("id", "=", op)
      .execute();
    expect(await eventos(op)).toHaveLength(0);
    await db()
      .updateTable("integration_settings")
      .set({ enabled: true })
      .where("organization_id", "=", org.id)
      .execute();
    // aditivo: ganha direto e muda de valor; nada sai
    const ad = await db()
      .insertInto("opportunities")
      .values({
        organization_id: org.id,
        name: "Aditivo",
        company_id: companyId,
        pipeline_id: pipelineId,
        stage_id: etapa.ganha,
        status: "ganha",
        value: "10",
        kind: "addendum",
        origin_opportunity_id: op,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db().updateTable("opportunities").set({ value: "11" }).where("id", "=", ad.id).execute();
    expect(await eventos(ad.id)).toHaveLength(0);
  });

  describe("C13/L8 — 'ganha exige proposta aceita'", () => {
    it("ligada, recusa o ganho sem proposta aceita e aceita com ela; desligada (padrão) não muda nada", async () => {
      const op = await novaOportunidade("Exige aceita");
      await db()
        .updateTable("integration_settings")
        .set({
          config: JSON.stringify({
            pairId: "par-teste",
            eventsUrl: "https://cmpex.sim.example.net",
            wonRequiresAcceptedProposal: true,
          }),
        })
        .where("organization_id", "=", org.id)
        .execute();
      await expect(
        service.moveStage(tenantOf(org, admin), admin.email, op, { stageId: etapa.ganha }),
      ).rejects.toThrow(/exige uma proposta aceita/);
      expect(
        (
          await db()
            .selectFrom("opportunities")
            .select("status")
            .where("id", "=", op)
            .executeTakeFirstOrThrow()
        ).status,
      ).toBe("aberta");
      await db()
        .insertInto("proposals")
        .values({
          organization_id: org.id,
          opportunity_id: op,
          status: "aceita",
          total_value: "1.00",
        })
        .execute();
      await service.moveStage(tenantOf(org, admin), admin.email, op, { stageId: etapa.ganha });
      // desligada de novo
      await db()
        .updateTable("integration_settings")
        .set({
          config: JSON.stringify({
            pairId: "par-teste",
            eventsUrl: "https://cmpex.sim.example.net",
          }),
        })
        .where("organization_id", "=", org.id)
        .execute();
      const livre = await novaOportunidade("Livre");
      await service.moveStage(tenantOf(org, admin), admin.email, livre, { stageId: etapa.ganha });
    });

    it("a opção NÃO liga sem par com o PreSales (bloqueio por organização) e o endereço precisa ser https/FQDN", async () => {
      const catalogo = new IntegrationCatalogService(getMigratorDb() as never);
      const base = { pairId: "par-teste", eventsUrl: "https://cmpex.sim.example.net" };
      await expect(
        catalogo.configureGeneric(tenantOf(org, admin), admin.email, "cmpex", true, {
          ...base,
          wonRequiresAcceptedProposal: true,
        }),
      ).rejects.toThrow(/par do PreSales ativo/);
      await expect(
        catalogo.configureGeneric(tenantOf(org, admin), admin.email, "cmpex", true, {
          ...base,
          eventsUrl: `${"http"}://10.0.0.5/x`,
        }),
      ).rejects.toThrow(BadRequestException);
      // sem a opção, a configuração é aceita e o segredo vai cifrado (nunca em config)
      // A3: o endereço do par é só o endereço; caminho embutido é recusado (o caminho é fixo).
      await expect(
        catalogo.configureGeneric(tenantOf(org, admin), admin.email, "cmpex", true, {
          ...base,
          eventsUrl: "https://cmpex.sim.example.net/events",
        }),
      ).rejects.toThrow(BadRequestException);
      // A4: a chave de saída não é campo da tela (vem da licença assinada); a configuração é aceita.
      await catalogo.configureGeneric(tenantOf(org, admin), admin.email, "cmpex", true, base);
      const linha = await db()
        .selectFrom("integration_settings")
        .select(["config", "secret_ciphertext"])
        .where("organization_id", "=", org.id)
        .where("integration_key", "=", "cmpex")
        .executeTakeFirstOrThrow();
      expect(linha.secret_ciphertext).toBeNull();
    });
  });

  it("migration 0161: tabelas com RLS forçada e sem DELETE para o papel da aplicação", async () => {
    const r = await sql<{ relname: string; force: boolean }>`
      select relname, relforcerowsecurity as force from pg_class
       where relname in ('cmpex_outbox', 'cmpex_opportunity_revisions')`.execute(db());
    expect(r.rows).toHaveLength(2);
    expect(r.rows.every((x) => x.force)).toBe(true);
    const g = await sql<{ n: string }>`
      select count(*)::text as n from information_schema.role_table_grants
       where table_name in ('cmpex_outbox', 'cmpex_opportunity_revisions')
         and grantee = 'cmcrm_app' and privilege_type in ('DELETE', 'TRUNCATE')`.execute(db());
    expect(g.rows[0]?.n).toBe("0");
  });
});
