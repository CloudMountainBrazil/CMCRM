import { randomBytes, randomUUID } from "node:crypto";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { sql, type Kysely } from "kysely";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import { completarTrocasAntigas } from "../../../../packages/db/migrations/0298_resposta_fora_da_trilha_e_trocas_antigas.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { DbModule } from "../../src/db/db.module.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { PrivacyTemporalClientService } from "../../src/modules/privacy/privacy-temporal-client.service.js";
import { PrivacyModule } from "../../src/modules/privacy/privacy.module.js";
import { TeamInboxService } from "../../src/modules/team-inbox/team-inbox.service.js";
import { purgeSubjectAuditTrail } from "../../../../infra/temporal/src/privacy/retention-sweep.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** CMCRM-FECHAREV7: revisão 7, pela rota inteira. Dado fictício. */
const migrator = getMigratorDb();
let retencao: Kysely<Database> | undefined;
function bancoDaRetencao() {
  retencao ??= createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2));
  return retencao;
}
const temporal = {
  purgeSubjectAudit: (organizationId: string, entityIds: string[], extra: object = {}) =>
    purgeSubjectAuditTrail({
      retentionDb: bancoDaRetencao(),
      organizationId,
      entityIds,
      ...extra,
    }),
  recordErasure: async () => undefined,
};
const SENHA = "Senha-descartavel-do-teste-0001!";

let org: SyntheticOrg;
let admin: SyntheticUser;
let membro: SyntheticUser;
let app: NestFastifyApplication;
let quem: SyntheticUser;
const sessoes = new Map<string, string>();
let hash = "";

const rodar = (q: { execute(d: typeof migrator): Promise<unknown> }) => q.execute(migrator);
const um = async <T>(q: { execute(d: typeof migrator): Promise<{ rows: T[] }> }) =>
  (await q.execute(migrator)).rows[0]!;
const http = () => request(app.getHttpAdapter().getInstance().server);
const post = (url: string, corpo: object = {}) => http().post(`/privacy/${url}`).send(corpo);
const comSenha = (motivo: unknown, extra: object = {}) => ({ motivo, senha: SENHA, ...extra });

/** Senha e sessão. O limite de confirmações é por pessoa: cada bloco usa um administrador seu. */
async function comSessao(u: SyntheticUser) {
  await rodar(sql`update users set password_hash = ${hash} where id = ${u.id}`);
  const { id } = await um(sql<{ id: string }>`insert into user_sessions
    (organization_id, user_id, refresh_token_hash, expires_at)
    values (${org.id}, ${u.id}, ${randomUUID()}, now() + interval '1 day') returning id`);
  sessoes.set(u.id, id);
}
async function outroAdmin() {
  quem = await createSyntheticUser(org, `a-${randomUUID()}@exemplo.invalid`, "org_admin");
  await comSessao(quem);
}

beforeAll(async () => {
  org = await createSyntheticOrg("rev7");
  admin = await createSyntheticUser(org, `a-${randomUUID()}@exemplo.invalid`, "org_admin");
  membro = await createSyntheticUser(org, `m-${randomUUID()}@exemplo.invalid`);
  hash = await hashPassword(SENHA);
  for (const u of [admin, membro]) await comSessao(u);
  const guard = {
    canActivate: (context: ExecutionContext) => {
      const req = context.switchToHttp().getRequest();
      req.tenantContext = { organizationId: org.id, userId: quem.id, actorUserId: quem.id };
      req.authClaims = { email: quem.email, sub: quem.id, sid: sessoes.get(quem.id) };
      return true;
    },
  };
  const modulo = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      PrivacyModule,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(guard)
    .overrideProvider(PrivacyTemporalClientService)
    .useValue(temporal)
    .compile();
  app = modulo.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  // O mesmo filtro do main.ts: é ele que decide o que do erro chega à tela.
  const logger = { setContext() {}, warn() {}, error() {} };
  app.useGlobalFilters(new AllExceptionsFilter(logger as never));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  quem = admin;
}, 90_000);
afterAll(async () => {
  await app?.close();
  await deleteSyntheticOrg(org.id);
  await retencao?.destroy();
  await closeTestDbConnections();
});

const eventos = async (acao: string, entidade: string) =>
  (
    await sql<{ evento: Record<string, unknown> }>`select changes->'evento' as evento
      from audit_log where organization_id = ${org.id} and action = ${acao}
      and entity_id = ${entidade}`.execute(migrator)
  ).rows.map((r) => r.evento);
const naTrilha = async (trecho: string) =>
  Number(
    (
      await um(sql<{ n: string }>`select count(*)::text n from audit_log
        where organization_id = ${org.id} and position(lower(${trecho}) in lower(changes::text)) > 0`)
    ).n,
  );

/** Carta da equipe que não abre; `chave` troca a versão por uma que o servidor não tem. */
async function cartaIlegivel(remetente: SyntheticUser = membro, chave?: string) {
  await new TeamInboxService(getAppDb()).send(tenantOf(org, remetente), {
    peer: admin.id,
    requestId: randomUUID(),
    text: "carta inventada",
  } as never);
  const { id } = await um(sql<{ id: string }>`select id from team_letters
    where organization_id = ${org.id} order by seq desc limit 1`);
  await rodar(sql`update team_letters set envelope = ${randomBytes(60).toString("base64")},
    cifra_chave = coalesce(${chave ?? null}, cifra_chave) where id = ${id}`);
  return id;
}
const apagarCarta = (id: string) => rodar(sql`delete from team_letters where id = ${id}`);

async function pedir(kind: "esquecimento" | "acesso", tipo: "pessoa" | "usuario", id: string) {
  const r = await post("data-subject-requests", { kind, subjectType: tipo, subjectId: id });
  expect(r.status).toBe(201);
  return r.body.id as string;
}
async function esquecer(nome: string) {
  const pessoa = await createSyntheticPerson(org, nome, [`${randomUUID()}@exemplo.invalid`]);
  const pedido = await pedir("esquecimento", "pessoa", pessoa);
  const r = await post(`data-subject-requests/${pedido}/execute`, { senha: SENHA });
  expect(r.status).toBe(201);
  const { id: job } = await um(sql<{ id: string }>`select id from erasure_text_jobs
    where subject_id = ${pessoa}`);
  return { pessoa, pedido, job };
}

describe("encerrar a troca pela rota: papel, senha, motivo de lista, trilha só do ato", () => {
  it("recusa membro, senha errada e motivo livre; nada entra na trilha", async () => {
    const carta = await cartaIlegivel();
    const { pedido, job } = await esquecer("Hortensia Seterev");
    expect(await eventos("privacy.forget", pedido)).toHaveLength(1);
    const rota = `erasure-jobs/${job}/close`;

    quem = membro;
    expect((await post(rota, comSenha("chave_perdida"))).status).toBe(403);
    quem = admin;
    expect((await post(rota, { motivo: "chave_perdida", senha: "errada" })).status).toBe(403);
    expect((await post(rota, { motivo: "chave_perdida" })).status).toBe(400);
    for (const livre of ["Hortensia pediu", "CPF 123.456.789-09 sem chave", ""]) {
      expect((await post(rota, comSenha(livre))).status).toBe(400);
    }
    expect((await post(rota.toUpperCase(), comSenha("chave_perdida"))).status).toBe(404);
    expect(await eventos("privacy.erasure_closed_unchecked", job)).toEqual([]);

    const feito = await post(rota, comSenha("registro_danificado"));
    expect(feito.status).toBe(201);
    expect(feito.body.ressalva).toContain("1 registro(s) não puderam ser abertos");
    expect(feito.body.ressalva).toContain("Mensagens da equipe (1)");
    expect(feito.body.ressalva).not.toContain("Hortensia");
    expect(await eventos("privacy.erasure_closed_unchecked", job)).toEqual([
      { motivo: "registro_danificado", registros: 1, perdaConfirmada: false },
    ]);
    const troca = (await http().get("/privacy/erasure-jobs")).body.find(
      (t: { id: string }) => t.id === job,
    );
    expect(troca.ressalva).toBe(feito.body.ressalva);
    const linha = (await http().get("/privacy/data-subject-requests")).body.find(
      (p: { id: string }) => p.id === pedido,
    );
    expect(linha.ressalva).toBe(feito.body.ressalva);

    // Troca já concluída: 409, sem segundo "encerrada sem conferir".
    expect((await post(rota, comSenha("chave_perdida"))).status).toBe(409);
    expect((await post(`erasure-jobs/${job}/resume`)).status).toBe(404);
    expect(await eventos("privacy.erasure_closed_unchecked", job)).toHaveLength(1);
    expect(await eventos("privacy.erasure_resumed", job)).toEqual([]);
    expect(await naTrilha("Hortensia")).toBe(0);
    await apagarCarta(carta);
  });

  it("chave fora do chaveiro: só encerra com a perda confirmada", async () => {
    const carta = await cartaIlegivel(membro, "v9");
    const { job } = await esquecer("Iracema Seterev");
    const recusa = await post(`erasure-jobs/${job}/close`, comSenha("chave_perdida"));
    expect(recusa.status).toBe(409);
    expect(recusa.body.code).toBe("CHAVE_AUSENTE");
    expect(await eventos("privacy.erasure_closed_unchecked", job)).toEqual([]);
    expect(
      (await um(sql<{ spec: unknown }>`select spec from erasure_text_jobs where id = ${job}`)).spec,
    ).not.toBeNull();
    const feito = await post(
      `erasure-jobs/${job}/close`,
      comSenha("chave_perdida", { confirmaPerdaDaChave: true }),
    );
    expect(feito.status).toBe(201);
    expect(await eventos("privacy.erasure_closed_unchecked", job)).toEqual([
      { motivo: "chave_perdida", registros: 1, perdaConfirmada: true },
    ]);
    await apagarCarta(carta);
  });
});

describe("acesso: a trilha nasce com o ato e a resposta não vai para ela", () => {
  beforeAll(outroAdmin);
  it("recusas não deixam linha; o fim traz a ressalva", async () => {
    const titular = await createSyntheticUser(org, `t-${randomUUID()}@exemplo.invalid`);
    const carta = await cartaIlegivel(titular);
    const id = await pedir("acesso", "usuario", titular.id);
    const base = `data-subject-requests/${id}`;
    const entrega = { forma: "email", resposta: "Segue, Josefina Seterev, o seu arquivo." };

    expect((await post(`${base}/deliver`, entrega)).status).toBe(400);
    expect((await post(`${base}/close`, comSenha("chave_perdida"))).status).toBe(409);
    expect((await post(`data-subject-requests/${randomUUID()}/file`)).status).toBe(404);
    for (const acao of ["privacy.subject_delivered", "privacy.access_closed_unopened"]) {
      expect(await eventos(acao, id)).toEqual([]);
    }

    expect((await post(`${base}/file`)).status).toBe(201);
    expect((await post(`${base}/deliver`, entrega)).status).toBe(201);
    expect(await eventos("privacy.subject_export", id)).toHaveLength(1);
    expect(await eventos("privacy.subject_delivered", id)).toEqual([{ forma: "email" }]);
    // A resposta é texto livre: fica no pedido, nunca na trilha.
    expect(await naTrilha("Josefina Seterev")).toBe(0);

    const feito = await post(`${base}/close`, comSenha("registro_danificado"));
    expect(feito.status).toBe(201);
    expect(feito.body.ressalva).toContain("o arquivo que entregamos não traz 1 registro(s)");
    expect(await eventos("privacy.access_closed_unopened", id)).toEqual([
      { motivo: "registro_danificado", registros: 1, perdaConfirmada: false },
    ]);
    expect((await post(`${base}/close`, comSenha("registro_danificado"))).status).toBe(400);
    expect(await eventos("privacy.access_closed_unopened", id)).toHaveLength(1);
    await apagarCarta(carta);
  });

  it("responsável inválido, demanda inexistente e anonimização recusada não deixam linha", async () => {
    const id = await pedir("acesso", "usuario", membro.id);
    const rota = `data-subject-requests/${id}/responsible`;
    expect((await post(rota, { responsibleUserId: randomUUID() })).status).toBe(400);
    expect(await eventos("privacy.request_assigned", id)).toEqual([]);
    expect((await post(rota, { responsibleUserId: admin.id })).status).toBe(201);
    expect(await eventos("privacy.request_assigned", id)).toHaveLength(1);

    const sem = randomUUID();
    expect((await post(`erasure-demands/${sem}/discard`)).status).toBe(404);
    expect(await eventos("privacy.erasure_demand_discarded", sem)).toEqual([]);
    const corpo = { subjectType: "pessoa", subjectId: sem, senha: SENHA };
    expect((await post("anonymize", corpo)).status).toBe(404);
    expect(await eventos("privacy.anonymize", sem)).toEqual([]);
    const pessoa = await createSyntheticPerson(org, "Lindalva Seterev", []);
    expect((await post("anonymize", { ...corpo, subjectId: pessoa })).status).toBe(201);
    expect(await eventos("privacy.anonymize", pessoa)).toHaveLength(1);
  });
});

describe("a troca que continua oculta o que grava", () => {
  beforeAll(outroAdmin);
  it("aberta antes da 0297 (sem reocultar nem termos): os dois saem do spec", async () => {
    const carta = await cartaIlegivel();
    const { pessoa, job } = await esquecer("Marilene Seterev");
    await rodar(sql`update erasure_text_jobs set state = state - 'reocultar' where id = ${job}`);
    await rodar(sql`delete from erasure_mask_terms where subject_id = ${pessoa}`);
    await rodar(sql`insert into tasks (organization_id, title)
      values (${org.id}, 'Ligar para Marilene Seterev')`);
    await migrator.transaction().execute((trx) => completarTrocasAntigas(trx));

    expect((await post(`erasure-jobs/${job}/resume`)).status).toBe(201);
    expect(await naTrilha("Marilene Seterev")).toBe(0);
    expect(await eventos("privacy.erasure_resumed", job)).toHaveLength(1);
    await apagarCarta(carta);
  });

  it("sobrou citação depois das três voltas: fica incompleta, mas com a trilha oculta", async () => {
    const carta = await cartaIlegivel();
    const { job } = await esquecer("Noemia Seterev");
    await rodar(sql`insert into tasks (organization_id, title)
      values (${org.id}, 'Visitar Noemia Seterev')`);
    // Alguém grava o nome de novo a cada troca.
    await sql`create function rev7_teimoso() returns trigger language plpgsql as
      $$ begin new.title := old.title; return new; end $$`.execute(migrator);
    await sql`create trigger rev7_teimoso before update on tasks for each row
      when (old.title = 'Visitar Noemia Seterev') execute function rev7_teimoso()`.execute(
      migrator,
    );
    try {
      const r = await post(`erasure-jobs/${job}/resume`);
      expect(r.body.status).toBe("incompleto");
      expect(r.body.restam).toEqual([{ lugar: "Tarefas", vezes: 1 }]);
      // A criação da tarefa e as três trocas gravaram o nome na trilha: tudo ocultado.
      expect(await naTrilha("Noemia Seterev")).toBe(0);
    } finally {
      await sql`drop trigger rev7_teimoso on tasks`.execute(migrator);
      await sql`drop function rev7_teimoso()`.execute(migrator);
      await apagarCarta(carta);
    }
  });
});
