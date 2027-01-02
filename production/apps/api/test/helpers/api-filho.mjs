/**
 * LOTE25: um processo de verdade da API (módulo de leads e o ponto único da criação), a partir do
 * código compilado. `DEPOIS_DE_GRAVAR=travar|falhar` age depois do commit da criação.
 */
import "reflect-metadata";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ConfigModule } from "@nestjs/config";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { ValidationPipe } from "@nestjs/common";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";

const dist = (arquivo) => import(pathToFileURL(path.join(process.env.API_DIST, arquivo)).href);
const { DbModule } = await dist("db/db.module.js");
const { LeadsModule } = await dist("modules/leads/leads.module.js");
const { LeadsService } = await dist("modules/leads/leads.service.js");
const { JwtAuthGuard } = await dist("modules/identity/infrastructure/jwt-auth.guard.js");
const { CriacaoSemRepetirInterceptor } = await dist(
  "modules/shared/criacao-sem-repetir.interceptor.js",
);

const { ORG_ID, USER_ID, DEPOIS_DE_GRAVAR } = process.env;
const ref = await Test.createTestingModule({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    EventEmitterModule.forRoot(),
    DbModule,
    LeadsModule,
  ],
  providers: [{ provide: APP_INTERCEPTOR, useClass: CriacaoSemRepetirInterceptor }],
})
  .overrideGuard(JwtAuthGuard)
  .useValue({
    canActivate: (context) => {
      const req = context.switchToHttp().getRequest();
      req.tenantContext = { organizationId: ORG_ID, userId: USER_ID, actorUserId: USER_ID };
      req.authClaims = { email: process.env.USER_EMAIL, sub: USER_ID };
      return true;
    },
  })
  .compile();

if (DEPOIS_DE_GRAVAR) {
  const leads = ref.get(LeadsService, { strict: false });
  const criar = leads.create.bind(leads);
  leads.create = async (...args) => {
    await criar(...args);
    if (DEPOIS_DE_GRAVAR === "falhar") throw new Error("falha depois do commit");
    process.send({ gravou: true });
    return new Promise(() => {});
  };
}

const app = ref.createNestApplication(new FastifyAdapter());
app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
await app.listen(0, "127.0.0.1");
process.send({ porta: app.getHttpServer().address().port });
process.on("disconnect", () => process.exit(0));
