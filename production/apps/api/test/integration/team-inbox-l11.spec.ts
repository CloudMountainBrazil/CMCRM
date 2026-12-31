import { randomBytes, randomUUID } from "node:crypto";
import { type ExecutionContext, ValidationPipe } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { sql } from "kysely";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cifrarTexto, scrubSubjectFreeText, TEXTO_ILEGIVEL, withTenant } from "db";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { AtendimentoTitularService } from "../../src/modules/privacy/atendimento-titular.service.js";
import { PreviaService } from "../../src/modules/privacy/previa.service.js";
import { TeamInboxModule } from "../../src/modules/team-inbox/team-inbox.module.js";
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

/** L11: R11-01, 02, 03, 05, 06 e R5-14 nas mensagens da equipe. */
const migrator = getMigratorDb();
let org: SyntheticOrg;
let other: SyntheticOrg;
let admin: SyntheticUser;
let ana: SyntheticUser;
let bia: SyntheticUser;
let caio: SyntheticUser;
let fora: SyntheticUser;
let app: NestFastifyApplication;
const actors = new Map<string, { user: SyntheticUser; org: SyntheticOrg }>();

beforeAll(async () => {
  org = await createSyntheticOrg("l11");
  other = await createSyntheticOrg("l11-outra");
  admin = await createSyntheticUser(org, `admin-${randomUUID()}@l11.test`, "org_admin");
  ana = await createSyntheticUser(org, `ana-${randomUUID()}@l11.test`);
  bia = await createSyntheticUser(org, `bia-${randomUUID()}@l11.test`);
  caio = await createSyntheticUser(org, `caio-${randomUUID()}@l11.test`);
  fora = await createSyntheticUser(other, `fora-${randomUUID()}@l11.test`, "org_admin");
  for (const user of [admin, ana, bia, caio]) actors.set(user.id, { user, org });
  actors.set(fora.id, { user: fora, org: other });

  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      TeamInboxModule,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate: (context: ExecutionContext) => {
        const req = context.switchToHttp().getRequest();
        const actor = actors.get(String(req.headers["x-actor"]));
        if (!actor) return false;
        req.tenantContext = {
          organizationId: actor.org.id,
          userId: actor.user.id,
          actorUserId: actor.user.id,
        };
        req.authClaims = { email: actor.user.email, sub: actor.user.id };
        return true;
      },
    })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await deleteSyntheticOrg(org.id);
  await deleteSyntheticOrg(other.id);
  await closeTestDbConnections();
});

const http = () => request(app.getHttpServer());
const post = (who: SyntheticUser, path: string, body: object) =>
  http().post(`/team-inbox${path}`).set("x-actor", who.id).send(body);
const send = (who: SyntheticUser, target: object, text: string, requestId = randomUUID()) =>
  post(who, "/send", { ...target, text, requestId });
const find = (who: SyntheticUser, target: object, extra: object = {}) =>
  post(who, "/find", { ...target, ...extra });
const texts = async (who: SyntheticUser, target: object, extra: object = {}) =>
  (await find(who, target, extra).expect(200)).body.rows.map((r: { text: string }) => r.text);
const overview = async (who: SyntheticUser) =>
  (await http().get("/team-inbox").set("x-actor", who.id).expect(200)).body;
/** O que o banco devolve a um ator, sem nenhum filtro da aplicação: só o RLS. */
const visible = (who: SyntheticUser, o: SyntheticOrg = org) =>
  withTenant(
    getAppDb(),
    tenantOf(o, who),
    async (trx) => (await trx.selectFrom("team_letters").select("id").execute()).length,
  );
async function group(owner: SyntheticUser, name: string, members: SyntheticUser[]) {
  const res = await post(owner, "/groups", { name, members: members.map((m) => m.id) }).expect(201);
  return res.body.id as string;
}
const members = (who: SyntheticUser, id: string, change: object) =>
  post(who, `/groups/${id}/members`, change);

describe("isolamento", () => {
  it("conversa a dois: só os dois leem; administrador e outra organização não", async () => {
    await send(ana, { peer: bia.id }, "segredo da Ana e da Bia").expect(201);
    expect(await texts(bia, { peer: ana.id })).toEqual(["segredo da Ana e da Bia"]);
    expect(await texts(admin, { peer: ana.id })).toEqual([]);
    expect(await texts(admin, { peer: bia.id })).toEqual([]);
    expect(await visible(admin)).toBe(0);
    expect(await visible(caio)).toBe(0);
    expect(await visible(fora, other)).toBe(0);
    await find(fora, { peer: ana.id }).expect(404);
    await send(fora, { peer: ana.id }, "invasão").expect(404);
    await send(ana, { peer: fora.id }, "vazamento").expect(404);
  });

  it("grupos: um não vê o outro, e o administrador de fora não entra sozinho", async () => {
    const g1 = await group(ana, "Grupo um", [bia]);
    const g2 = await group(caio, "Grupo dois", [bia]);
    await send(ana, { group: g1 }, "só do um").expect(201);
    await send(caio, { group: g2 }, "só do dois").expect(201);
    expect(await texts(bia, { group: g1 })).toEqual(["só do um"]);
    expect(await texts(bia, { group: g2 })).toEqual(["só do dois"]);
    for (const intruso of [admin, caio, fora]) {
      await find(intruso, { group: g1 }).expect(404);
      await send(intruso, { group: g1 }, "intromissão").expect(404);
      await members(intruso, g1, { add: [intruso.id] }).expect(404);
    }
    expect((await overview(admin)).groups).toEqual([]);
    // Nem por gravação direta: o RLS recusa a entrada de quem não é o dono.
    await expect(
      withTenant(getAppDb(), tenantOf(org, admin), (trx) =>
        trx
          .insertInto("team_group_members")
          .values({ organization_id: org.id, group_id: g1, user_id: admin.id })
          .execute(),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("quem entra lê dali em diante; quem sai não lê mais; a posse passa adiante", async () => {
    const id = await group(ana, "Entradas", [bia]);
    await send(ana, { group: id }, "antes da entrada").expect(201);
    await members(bia, id, { add: [caio.id] }).expect(403);
    await members(ana, id, { add: [caio.id] }).expect(204);
    await send(bia, { group: id }, "depois da entrada").expect(201);
    expect(await texts(caio, { group: id })).toEqual(["depois da entrada"]);
    expect(await texts(caio, { group: id }, { query: "antes" })).toEqual([]);
    await members(caio, id, { remove: [bia.id] }).expect(403);
    await members(ana, id, { remove: [caio.id] }).expect(204);
    await find(caio, { group: id }).expect(404);
    await members(ana, id, { remove: [ana.id] }).expect(204);
    const g = (await overview(bia)).groups.find((x: { id: string }) => x.id === id);
    expect(g.canManage).toBe(true);
  });

  it("destino duplo ou vazio e rota sem sessão são recusados", async () => {
    await send(ana, {}, "sem destino").expect(400);
    await send(ana, { peer: bia.id, group: randomUUID() }, "dois destinos").expect(400);
    const lista = await http().get("/team-inbox");
    const busca = await http().post("/team-inbox/find").send({ peer: bia.id });
    expect([lista.status, busca.status]).toEqual([403, 403]);
  });
});

describe("colega desativado (R11-02)", () => {
  it("o outro lê e busca; não envia; o desativado perde o acesso", async () => {
    const saiu = await createSyntheticUser(org, `saiu-${randomUUID()}@l11.test`);
    actors.set(saiu.id, { user: saiu, org });
    await send(saiu, { peer: ana.id }, "recado antes de sair").expect(201);
    await migrator
      .updateTable("users")
      .set({ status: "inativo" })
      .where("id", "=", saiu.id)
      .execute();
    expect(await texts(ana, { peer: saiu.id }, { query: "recado" })).toEqual([
      "recado antes de sair",
    ]);
    const person = (await overview(ana)).people.find((p: { id: string }) => p.id === saiu.id);
    expect(person.active).toBe(false);
    expect((await overview(bia)).people.map((p: { id: string }) => p.id)).not.toContain(saiu.id);
    await send(ana, { peer: saiu.id }, "tarde demais").expect(404);
    await find(saiu, { peer: ana.id }).expect(403);
    await http().get("/team-inbox").set("x-actor", saiu.id).expect(403);
  });
});

describe("cifra (R11-03)", () => {
  const MARCA = "MARCA-l11-texto-que-nao-pode-vazar";

  it("o texto não fica em claro no banco, na trilha, no aviso nem no log", async () => {
    const saida: string[] = [];
    const originais = [process.stdout.write, process.stderr.write] as const;
    const capturar = ((chunk: unknown) => {
      saida.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    process.stdout.write = capturar;
    process.stderr.write = capturar;
    const requestId = randomUUID();
    try {
      await send(ana, { peer: bia.id }, MARCA, requestId).expect(201);
      await send(ana, { peer: bia.id }, `${MARCA} outro`, requestId).expect(409);
      await find(bia, { peer: ana.id }, { query: MARCA }).expect(200);
      await send(ana, { peer: randomUUID() }, MARCA).expect(404);
    } finally {
      [process.stdout.write, process.stderr.write] = originais;
    }
    const dump = await sql<{ t: string }>`
      select coalesce(string_agg(x, ' '), '') as t from (
        select to_jsonb(l)::text as x from team_letters l where organization_id = ${org.id}
        union all select to_jsonb(a)::text from audit_log a where organization_id = ${org.id}
        union all select to_jsonb(n)::text from notifications n where organization_id = ${org.id}
      ) s`.execute(migrator);
    const tudo = `${dump.rows[0]!.t}\n${saida.join("")}`;
    expect(tudo).toContain("team_letters");
    for (const forma of [MARCA, Buffer.from(MARCA).toString("base64").slice(0, 24)]) {
      expect(tudo).not.toContain(forma);
    }
  });

  it("chave própria por versão: gira sem perder o histórico; sem a chave não sai texto", async () => {
    const original = process.env.MESSAGE_ENCRYPTION_KEYS!;
    const id = await group(ana, "Rotação", [bia]);
    await send(ana, { group: id }, "antiga").expect(201);
    const nova = `n2:${randomBytes(32).toString("base64")}`;
    try {
      process.env.MESSAGE_ENCRYPTION_KEYS = `${nova},${original}`;
      await send(ana, { group: id }, "nova").expect(201);
      expect(await texts(bia, { group: id })).toEqual(["antiga", "nova"]);
      process.env.MESSAGE_ENCRYPTION_KEYS = nova;
      // A linha da chave perdida aparece marcada; a outra continua legível.
      const res = await find(bia, { group: id }).expect((r) => expect(r.status).toBeLessThan(300));
      expect(JSON.stringify(res.body)).not.toMatch(/antiga|envelope|MESSAGE_/);
      expect(await texts(bia, { group: id })).toEqual([TEXTO_ILEGIVEL, "nova"]);
      process.env.MESSAGE_ENCRYPTION_KEYS = "";
      await find(bia, { group: id }).expect(503);
    } finally {
      // A chave nova fica no chaveiro: há mensagem dela no banco, e a ocultação abre todas.
      process.env.MESSAGE_ENCRYPTION_KEYS = `${original},${nova}`;
    }
  });
});

describe("concorrência", () => {
  it("duas mensagens simultâneas ficam as duas; o mesmo pedido duas vezes fica uma", async () => {
    const id = await group(ana, "Ao mesmo tempo", [bia]);
    await Promise.all([
      send(ana, { group: id }, "da Ana").expect(201),
      send(bia, { group: id }, "da Bia").expect(201),
    ]);
    const requestId = randomUUID();
    const [a, b] = await Promise.all([
      send(ana, { group: id }, "repetida", requestId),
      send(ana, { group: id }, "repetida", requestId),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.id).toBe(b.body.id);
    expect((await texts(bia, { group: id })).sort()).toEqual(["da Ana", "da Bia", "repetida"]);
  });
});

describe("1.000 mensagens com busca", () => {
  let id: string;
  beforeAll(async () => {
    id = await group(ana, "Volume", [bia]);
    await migrator
      .insertInto("team_letters")
      .values(
        Array.from({ length: 1000 }, (_, i) => {
          const texto = `mensagem ${i}${i === 0 ? " agulha única" : ""}${i % 10 === 0 ? " dezena" : ""}`;
          const rowId = randomUUID();
          const { valor, chave } = cifrarTexto(org.id, "team_letters.envelope", rowId, texto);
          return {
            id: rowId,
            organization_id: org.id,
            sender: ana.id,
            group_id: id,
            request_id: randomUUID(),
            envelope: valor,
            cifra_chave: chave,
          };
        }),
      )
      .execute();
  });

  it("acha a mais antiga na primeira resposta, sem página vazia no caminho", async () => {
    const res = await find(bia, { group: id }, { query: "AGULHA unica" }).expect(200);
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.before).toBeNull();
  });

  it.each([
    ["dezena", 100, [40, 40, 20]],
    [undefined, 1000, Array.from({ length: 25 }, () => 40)],
  ])("pagina a busca %s sem vazio nem repetição", async (query, total, paginas) => {
    const vistos = new Set<string>();
    const tamanhos: number[] = [];
    let before: string | undefined;
    do {
      const res = await find(bia, { group: id }, { query, before }).expect(200);
      tamanhos.push(res.body.rows.length);
      for (const r of res.body.rows) vistos.add(r.id);
      before = res.body.before ?? undefined;
    } while (before);
    expect(tamanhos).toEqual(paginas);
    expect(vistos.size).toBe(total);
  });

  it("sem resultado, responde vazio e sem oferecer mais", async () => {
    const res = await find(bia, { group: id }, { query: "inexistente" }).expect(200);
    expect(res.body).toEqual({ rows: [], before: null });
  });
});

describe("privacidade (R11-05 e R11-06)", () => {
  it("a ocultação troca o citado no grupo e na conversa, antes e depois; o homônimo fica", async () => {
    const id = await group(ana, "Citações", [bia]);
    await send(ana, { group: id }, "Ligar para Zuleica Onze Prado hoje").expect(201);
    await send(ana, { peer: bia.id }, "Zuleica Onze Prado pediu; Zuleica Lima não").expect(201);
    await withTenant(getAppDb(), tenantOf(org, admin), (trx) =>
      scrubSubjectFreeText(trx, org.id, { names: ["Zuleica Onze Prado"], emails: [] }),
    );
    expect(await texts(bia, { group: id })).toEqual(["Ligar para [removido] hoje"]);
    const dois = await texts(bia, { peer: ana.id }, { query: "Zuleica" });
    expect(dois).toEqual(["[removido] pediu; Zuleica Lima não"]);
    // Menção não dá acesso a quem pediu a troca.
    await find(admin, { group: id }).expect(404);
  });

  it("o arquivo do funcionário traz o que ele escreveu, sem a fala do colega", async () => {
    await send(caio, { peer: admin.id }, "escrito pelo Caio").expect(201);
    await send(admin, { peer: caio.id }, "resposta que não é do Caio").expect(201);
    const pedido = await sql<{ id: string }>`
      insert into data_subject_requests (organization_id, kind, subject_type, subject_id, subject_label, status)
      values (${org.id}, 'acesso', 'usuario', ${caio.id}, 'x', 'pendente') returning id`.execute(
      migrator,
    );
    const arquivo = await new AtendimentoTitularService(getAppDb()).preparar(
      tenantOf(org, admin),
      pedido.rows[0]!.id,
    );
    expect(arquivo.conteudo).toContain("escrito pelo Caio");
    expect(arquivo.conteudo).not.toContain("resposta que não é do Caio");
    expect(arquivo.conteudo).not.toContain("segredo da Ana e da Bia");
  });

  it("a prévia da retenção conta as mensagens sem abrir nenhuma ao administrador", async () => {
    const previa = await new PreviaService(getAppDb()).prazo(
      tenantOf(org, admin),
      "team_letters",
      1,
      Date.now() + 3 * 86_400_000,
    );
    expect(previa.quantidade).toBeGreaterThan(1000);
    expect(await visible(admin)).toBeLessThan(10);
  });
});
