import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { DbModule } from "../../src/db/db.module.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";

describe("busca de oportunidades: todas as palavras primeiro", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let service: OpportunitiesService;
  let fechar: () => Promise<void>;

  beforeAll(async () => {
    org = await createSyntheticOrg("busca-palavras");
    admin = await createSyntheticUser(org, "admin@busca-palavras.test", "org_admin");
    const modulo = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
      ],
    }).compile();
    await modulo.init();
    fechar = () => modulo.close();
    service = modulo.get(OpportunitiesService);
    const etapa = await createSyntheticPipelineStage(org);
    const empresa = await createSyntheticCompany(org, "Saneamento Sul");
    for (const nome of [
      "Monitoramento de elevatórias",
      "Monitoramento de reservatórios",
      "Monitoramento de estações",
    ]) {
      await createSyntheticOpportunity(org, empresa, etapa, nome);
    }
  }, 30000);

  afterAll(async () => {
    await fechar?.();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("casando todas as palavras, vêm só elas; sem acento também", async () => {
    for (const q of ["Monitoramento de elevatórias", "elevatorias monitoramento"]) {
      const achadas = await service.list(tenantOf(org, admin), admin.email, q);
      expect(achadas.map((o) => o.name)).toEqual(["Monitoramento de elevatórias"]);
    }
  });

  it("sem ninguém com todas, continua o aproximado", async () => {
    const achadas = await service.list(
      tenantOf(org, admin),
      admin.email,
      "Monitoramento de elevatoria X",
    );
    expect(achadas.length).toBeGreaterThan(0);
  });
});
