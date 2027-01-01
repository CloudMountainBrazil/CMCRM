/** LOTE20: a falha de envio é lida só pelo administrador, e só a da própria organização. */
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { IdentityModule } from "../../src/modules/identity/identity.module.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  limparContadoresDeLimite,
  type SyntheticOrg,
} from "../helpers/test-db.js";

const SENHA = "Senha-De-Partida#2026";
const ROTA = "/presales/envios/falhas";

describe("LOTE20: GET /presales/envios/falhas", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let app: NestFastifyApplication;
  const http = () => request(app.getHttpServer());

  async function entrar(daOrg: SyntheticOrg, papel: "org_admin" | "member") {
    const user = await createSyntheticUser(daOrg, `${papel}@${daOrg.slug}.test`, papel);
    await app
      .get(AuthService)
      .definirSenha(
        { organizationId: daOrg.id },
        { id: user.id, organization_id: daOrg.id },
        SENHA,
      );
    const r = await http()
      .post("/auth/login")
      .send({ email: user.email, senha: SENHA })
      .expect(200);
    return { Authorization: `Bearer ${r.body.accessToken as string}` };
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("lote20-falha");
    outra = await createSyntheticOrg("lote20-falha-b");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        AuthModule,
        IdentityModule,
        PresalesModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await limparContadoresDeLimite();
    await getMigratorDb()
      .insertInto("presales_envio_falhas")
      .values({ organization_id: org.id, rotina: "envios" })
      .execute();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outra.id);
    await closeTestDbConnections();
  });

  it("sem login 401, vendedor 403, administrador vê só a sua", async () => {
    await http().get(ROTA).expect(401);
    await http()
      .get(ROTA)
      .set(await entrar(org, "member"))
      .expect(403);
    const minha = await http()
      .get(ROTA)
      .set(await entrar(org, "org_admin"))
      .expect(200);
    expect(minha.body).toEqual([
      { oQue: expect.stringMatching(/envios ao CMPCP/), desde: expect.any(String) },
    ]);
    const alheia = await http()
      .get(ROTA)
      .set(await entrar(outra, "org_admin"))
      .expect(200);
    expect(alheia.body).toEqual([]);
  });
});
