import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { sql, type Kysely } from "kysely";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import { completarTrocasAntigas } from "../../../../packages/db/migrations/0298_resposta_fora_da_trilha_e_trocas_antigas.js";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { DbModule } from "../../src/db/db.module.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { PrivacyTemporalClientService } from "../../src/modules/privacy/privacy-temporal-client.service.js";
import { PrivacyModule } from "../../src/modules/privacy/privacy.module.js";
import { TeamInboxService } from "../../src/modules/team-inbox/team-inbox.service.js";
import {
  purgeSubjectAuditTrail,
  runRetentionSweep,
} from "../../../../infra/temporal/src/privacy/retention-sweep.js";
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

/** CMCRM-FECHAREV8: revisão 8, pela rota inteira. Dado fictício. */
const migrator = getMigratorDb();
let retencao: Kysely<Database> | undefined;
let falharOcultacao = false;
let storage: string;
const temporal = {
  purgeSubjectAudit: async (organizationId: string, entityIds: string[], extra: object = {}) => {
    if (falharOcultacao) throw new Error("ocultação fora do ar (teste)");
    retencao ??= createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2));
    return purgeSubjectAuditTrail({
      retentionDb: retencao,
      organizationId,
      entityIds,
      ...extra,
    });
  },
  recordErasure: async () => undefined,
  // A mesma rotina que o worker roda pelo workflow.
  runRetentionSweep: (organizationId: string, actorUserId?: string) =>
    runRetentionSweep({ db: getAppDb(), storageRoot: storage, organizationId, actorUserId }),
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
const comSenha = (motivo: string, extra: object = {}) => ({ motivo, senha: SENHA, ...extra });
const confirmando = (motivo: string) => comSenha(motivo, { confirmaPerdaDaChave: true });

beforeAll(async () => {
  storage = await mkdtemp(join(tmpdir(), "rev8-"));
  org = await createSyntheticOrg("rev8");
  membro = await createSyntheticUser(org, `m-${randomUUID()}@exemplo.invalid`);
  hash = await hashPassword(SENHA);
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
  const logger = { setContext() {}, warn() {}, error() {} };
  app.useGlobalFilters(new AllExceptionsFilter(logger as never));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
}, 90_000);
// Um administrador por caso: o limite de confirmações com senha é por pessoa.
beforeEach(async () => {
  admin = await createSyntheticUser(org, `a-${randomUUID()}@exemplo.invalid`, "org_admin");
  await rodar(sql`update users set password_hash = ${hash} where id = ${admin.id}`);
  const { id } = await um(sql<{ id: string }>`insert into user_sessions
    (organization_id, user_id, refresh_token_hash, expires_at)
    values (${org.id}, ${admin.id}, ${randomUUID()}, now() + interval '1 day') returning id`);
  sessoes.set(admin.id, id);
  quem = admin;
  falharOcultacao = false;
  await rodar(sql`delete from team_letters where organization_id = ${org.id}`);
});
afterAll(async () => {
  await app?.close();
  await deleteSyntheticOrg(org.id);
  await retencao?.destroy();
  await closeTestDbConnections();
  await rm(storage, { recursive: true, force: true });
});

const eventos = async (acao: string, entidade: string) =>
  (
    await sql<{ evento: Record<string, unknown> }>`select changes->'evento' as evento
      from audit_log where organization_id = ${org.id} and action = ${acao}
      and entity_id = ${entidade}`.execute(migrator)
  ).rows.map((r) => r.evento);
const contar = async (q: { execute(d: typeof migrator): Promise<{ rows: { n: string }[] }> }) =>
  Number((await um(q)).n);
const naTrilha = (trecho: string) =>
  contar(sql<{ n: string }>`select count(*)::text n from audit_log
    where organization_id = ${org.id} and position(lower(${trecho}) in lower(changes::text)) > 0`);
const linhasDaTrilha = () =>
  contar(sql<{ n: string }>`select count(*)::text n from audit_log
    where organization_id = ${org.id}`);

/**
 * Carta que não abre com a versão da chave presente no chaveiro (o mesmo que a chave errada
 * recolocada com o mesmo identificador); `versao` troca por uma que o servidor não tem.
 */
async function cartaIlegivel(remetente: SyntheticUser = membro, versao?: string) {
  await new TeamInboxService(getAppDb()).send(tenantOf(org, remetente), {
    peer: admin.id,
    requestId: randomUUID(),
    text: "carta inventada",
  } as never);
  const { id } = await um(sql<{ id: string }>`select id from team_letters
    where organization_id = ${org.id} order by seq desc limit 1`);
  await rodar(sql`update team_letters set envelope = ${randomBytes(60).toString("base64")},
    cifra_chave = coalesce(${versao ?? null}, cifra_chave) where id = ${id}`);
}

async function esquecer(nome: string) {
  const pessoa = await createSyntheticPerson(org, nome, [`${randomUUID()}@exemplo.invalid`]);
  const r = await post("data-subject-requests", {
    kind: "esquecimento",
    subjectType: "pessoa",
    subjectId: pessoa,
  });
  const pedido = r.body.id as string;
  expect((await post(`data-subject-requests/${pedido}/execute`, { senha: SENHA })).status).toBe(
    201,
  );
  const { id: job } = await um(sql<{ id: string }>`select id from erasure_text_jobs
    where subject_id = ${pessoa}`);
  return { pessoa, pedido, job };
}
const trabalho = (job: string) =>
  um(sql<{ status: string; spec: unknown }>`select status, spec from erasure_text_jobs
    where id = ${job}`);

describe("B1: a trilha só diz perda confirmada quando houve o que confirmar", () => {
  it("registro danificado com a caixa marcada e nenhuma chave faltando: false", async () => {
    await cartaIlegivel();
    const { job } = await esquecer("Olinda Seteoito");
    const r = await post(`erasure-jobs/${job}/close`, confirmando("registro_danificado"));
    expect(r.status).toBe(201);
    expect(await eventos("privacy.erasure_closed_unchecked", job)).toEqual([
      { motivo: "registro_danificado", registros: 1, perdaConfirmada: false },
    ]);
  });

  it("chave que falta, por outro motivo: exige e grava true", async () => {
    await cartaIlegivel(membro, "v9");
    const { job } = await esquecer("Perpetua Seteoito");
    const rota = `erasure-jobs/${job}/close`;
    expect((await post(rota, comSenha("registro_danificado"))).body.code).toBe("CHAVE_AUSENTE");
    expect((await post(rota, confirmando("registro_danificado"))).status).toBe(201);
    expect(await eventos("privacy.erasure_closed_unchecked", job)).toEqual([
      { motivo: "registro_danificado", registros: 1, perdaConfirmada: true },
    ]);
  });
});

describe("B4: chave perdida sempre pede confirmação, mesmo sem chave faltando", () => {
  it("esquecimento: sem a confirmação não encerra nem grava nada", async () => {
    await cartaIlegivel();
    const { job } = await esquecer("Quiteria Seteoito");
    const rota = `erasure-jobs/${job}/close`;
    for (const extra of [{}, { confirmaPerdaDaChave: false }]) {
      const r = await post(rota, comSenha("chave_perdida", extra));
      expect(r.status).toBe(409);
      expect(r.body.code).toBe("CHAVE_AUSENTE");
    }
    expect(await eventos("privacy.erasure_closed_unchecked", job)).toEqual([]);
    expect((await trabalho(job)).spec).not.toBeNull();
    expect((await post(rota, confirmando("chave_perdida"))).status).toBe(201);
    expect(await eventos("privacy.erasure_closed_unchecked", job)).toEqual([
      { motivo: "chave_perdida", registros: 1, perdaConfirmada: true },
    ]);
  });

  it("acesso: a mesma regra", async () => {
    const titular = await createSyntheticUser(org, `t-${randomUUID()}@exemplo.invalid`);
    await cartaIlegivel(titular);
    const r = await post("data-subject-requests", {
      kind: "acesso",
      subjectType: "usuario",
      subjectId: titular.id,
    });
    const id = r.body.id as string;
    const base = `data-subject-requests/${id}`;
    expect((await post(`${base}/file`)).status).toBe(201);
    const entrega = { forma: "email", resposta: "Segue o arquivo pedido." };
    expect((await post(`${base}/deliver`, entrega)).status).toBe(201);
    const recusa = await post(`${base}/close`, comSenha("chave_perdida"));
    expect(recusa.status).toBe(409);
    expect(recusa.body.code).toBe("CHAVE_AUSENTE");
    expect(await eventos("privacy.access_closed_unopened", id)).toEqual([]);
    expect((await post(`${base}/close`, confirmando("chave_perdida"))).status).toBe(201);
    expect(await eventos("privacy.access_closed_unopened", id)).toEqual([
      { motivo: "chave_perdida", registros: 1, perdaConfirmada: true },
    ]);
  });
});

/** Troca aberta antes da 0297 que já foi continuada: o valor antigo ficou na trilha. */
async function trocaAntiga(nome: string) {
  await cartaIlegivel();
  const feito = await esquecer(nome);
  await rodar(sql`update erasure_text_jobs set state = state - 'reocultar'
    where id = ${feito.job}`);
  await rodar(sql`delete from erasure_mask_terms where subject_id = ${feito.pessoa}`);
  const titulo = `Ligar para ${nome}`;
  await rodar(sql`insert into tasks (organization_id, title)
    values (${org.id}, ${titulo})`);
  await rodar(sql`update tasks set title = 'Ligar' where organization_id = ${org.id}
    and title = ${titulo}`);
  await migrator.transaction().execute((trx) => completarTrocasAntigas(trx));
  expect(await naTrilha(nome)).toBeGreaterThan(0);
  return feito;
}

describe("B3: encerrar oculta antes, sem apagar linha da trilha", () => {
  it("encerrada direto depois da 0298, o valor antigo sai da trilha", async () => {
    const { job } = await trocaAntiga("Rosalina Seteoito");
    const antes = await linhasDaTrilha();
    const r = await post(`erasure-jobs/${job}/close`, confirmando("chave_perdida"));
    expect(r.status).toBe(201);
    expect(await naTrilha("Rosalina Seteoito")).toBe(0);
    expect(await linhasDaTrilha()).toBeGreaterThan(antes);
    expect(await trabalho(job)).toMatchObject({ status: "concluido", spec: null });
  });

  it("ocultação falha: nada encerra; repetir encerra", async () => {
    const { job } = await trocaAntiga("Severina Seteoito");
    const rota = `erasure-jobs/${job}/close`;
    falharOcultacao = true;
    expect((await post(rota, confirmando("chave_perdida"))).status).toBe(500);
    expect(await trabalho(job)).toMatchObject({ status: "incompleto" });
    expect((await trabalho(job)).spec).not.toBeNull();
    expect(await eventos("privacy.erasure_closed_unchecked", job)).toEqual([]);
    falharOcultacao = false;
    expect((await post(rota, confirmando("chave_perdida"))).status).toBe(201);
    expect(await naTrilha("Severina Seteoito")).toBe(0);
  });

  it("duas pessoas ao mesmo tempo: um encerramento só", async () => {
    const { job } = await trocaAntiga("Tertuliana Seteoito");
    const rota = `erasure-jobs/${job}/close`;
    const duas = await Promise.all([
      post(rota, confirmando("chave_perdida")),
      post(rota, confirmando("chave_perdida")),
    ]);
    expect(duas.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await eventos("privacy.erasure_closed_unchecked", job)).toHaveLength(1);
    expect(await naTrilha("Tertuliana Seteoito")).toBe(0);
  });
});

describe("B2: o expurgo à mão fica na trilha pelo worker", () => {
  it("se a linha da API falha depois de apagar, o retention_purge com o ator já existe", async () => {
    await rodar(sql`insert into data_retention_policies
      (organization_id, data_type, retention_days, enabled)
      values (${org.id}, 'notifications', 1, true)`);
    await rodar(sql`insert into notifications (organization_id, user_id, kind, title, route, created_at)
      values (${org.id}, ${membro.id}, 'privacidade', 'aviso velho', '/app', now() - interval '9 days')`);
    await sql`create function rev8_sem_linha() returns trigger language plpgsql as
      $$ begin raise exception 'trilha indisponível (teste)'; end $$`.execute(migrator);
    await sql`create trigger rev8_sem_linha before insert on audit_log for each row
      when (new.action = 'privacy.retention_run') execute function rev8_sem_linha()`.execute(
      migrator,
    );
    try {
      expect((await post("retention/run", { senha: SENHA })).status).toBe(500);
    } finally {
      await sql`drop trigger rev8_sem_linha on audit_log`.execute(migrator);
      await sql`drop function rev8_sem_linha()`.execute(migrator);
    }
    const linha = await um(sql<{ ator: string; n: string }>`select actor_user_id::text ator,
      changes->'new'->>'deletedCount' n from audit_log
      where organization_id = ${org.id} and action = 'retention_purge'`);
    expect(linha).toEqual({ ator: admin.id, n: "1" });
  });
});
