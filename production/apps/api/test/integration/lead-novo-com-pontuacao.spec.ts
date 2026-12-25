import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { DbModule } from "../../src/db/db.module.js";
import { LeadsModule } from "../../src/modules/leads/leads.module.js";
import { LeadsService } from "../../src/modules/leads/leads.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

describe("lead novo já vem com a pontuação", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let leads: LeadsService;
  let fechar: () => Promise<void>;

  beforeAll(async () => {
    org = await createSyntheticOrg("lead-pontuacao");
    admin = await createSyntheticUser(org, "admin@lead-pontuacao.test", "org_admin");
    const modulo = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        LeadsModule,
      ],
    }).compile();
    await modulo.init();
    fechar = () => modulo.close();
    leads = modulo.get(LeadsService);
  }, 30000);

  afterAll(async () => {
    await fechar?.();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("a resposta da criação traz pontuação e faixa, sem precisar recarregar", async () => {
    const criado = await leads.create(
      tenantOf(org, admin),
      { contactName: "Pessoa", origin: "site", channelHandle: "p@exemplo.invalid" },
      admin.email,
    );
    expect(typeof (criado as { score?: number }).score).toBe("number");
    expect((criado as { scoreSeverity?: string }).scoreSeverity).toBeTruthy();
  });
});
