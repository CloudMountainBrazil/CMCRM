import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import {
  contarDemandasQueCitam,
  createDb,
  createPool,
  type Database,
  marcarAvisoDeParada,
  repetirTrabalhoDeTexto,
  rodarTrabalhoDeTexto,
  withTenant,
} from "db";
import { HealthReadinessService } from "../../src/modules/health/health-readiness.service.js";
import { NotificationsService } from "../../src/modules/notifications/notifications.service.js";
import { PreviaService } from "../../src/modules/privacy/previa.service.js";
import { PrivacyController } from "../../src/modules/privacy/privacy.controller.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import { eraseUserAccount } from "../../src/modules/users-teams/erase-user.js";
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
} from "../helpers/test-db.js";
import { purgeSubjectAuditTrail } from "../../../../infra/temporal/src/privacy/retention-sweep.js";
import { rodarLimpezaDeTexto } from "../../../../infra/temporal/src/privacy/erasure-text-run.js";

/** Os quatro defeitos do esquecimento (comparacoes/cmcrm-f65ca895.md, 2 a 5). */
const NOME = "Maria Silva";
const migrator = getMigratorDb();
const orgs: string[] = [];
const VOLUME = Number(process.env.ESQUECIMENTO_VOLUME ?? 10_000);

afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await retencao?.destroy();
  await closeTestDbConnections();
}, 300_000);

async function novaOrg(): Promise<SyntheticOrg> {
  const org = await createSyntheticOrg("esq2612");
  orgs.push(org.id);
  return org;
}
const tarefas = async (org: string, titulo: string, n = 1) => {
  await sql`insert into tasks (organization_id, title)
    select ${org}, ${titulo} from generate_series(1, ${n}::int)`.execute(migrator);
};
const contar = async (org: string, trecho: string) =>
  Number(
    (
      await sql<{ n: string }>`select count(*)::text n from tasks
        where organization_id = ${org} and position(${trecho} in title) > 0`.execute(migrator)
    ).rows[0]!.n,
  );
const service = () => new PrivacyService(getAppDb(), {} as never);
const esquecer = (o: SyntheticOrg, id: string) =>
  withTenant(getAppDb(), tenantOf(o), (trx) => service().anonymizePerson(trx, id));

/** A purga e o trabalho do worker de verdade, com o papel de retenção. */
let retencao: Kysely<Database> | undefined;
const retentionDb = () =>
  (retencao ??= createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2)));
const purgar = (organizationId: string, entityIds: string[], extra: object = {}) =>
  purgeSubjectAuditTrail({ retentionDb: retentionDb(), organizationId, entityIds, ...extra });
const rodarNoWorker = (organizationId: string, jobId: string) =>
  rodarLimpezaDeTexto(getAppDb(), retentionDb, { organizationId, jobId }, () => {});

describe("1. nome parcial e homônimo", () => {
  it("não corta um nome maior escrito no texto, e conta a dúvida", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, []);
    await tarefas(o.id, "Ligar para Maria Silva Santos");
    await tarefas(o.id, "Ana Maria Silva pediu retorno");
    await tarefas(o.id, "ligar para maria silva santos");
    await tarefas(o.id, "Ligar para Maria Silva amanhã");
    const r = await esquecer(o, id);
    expect(await contar(o.id, "Maria Silva Santos")).toBe(1);
    expect(await contar(o.id, "Ana Maria Silva")).toBe(1);
    expect(await contar(o.id, "maria silva santos")).toBe(1);
    expect(await contar(o.id, "[removido] amanhã")).toBe(1);
    expect(r.podeFicar.join(" ")).toContain("pode ser de outra pessoa");
  });

  it("com um cadastro de nome maior, o nome não é trocado", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, []);
    await createSyntheticPerson(o, "Maria Silva Santos", []);
    await tarefas(o.id, "Ligar para Maria Silva");
    const r = await esquecer(o, id);
    expect(await contar(o.id, NOME)).toBe(1);
    expect(r.podeFicar.join(" ")).toContain("nome maior");
  });
});

describe("2. demanda ainda não entregue ao CMPCP", () => {
  it("o corpo do reenvio não muda; muda quando a entrega é confirmada", async () => {
    const o = await novaOrg();
    const u = await createSyntheticUser(o, `u-${randomUUID()}@exemplo.invalid`);
    await sql`update users set name = ${NOME} where id = ${u.id}`.execute(migrator);
    const id = randomUUID();
    const envelope = { sent_by: { name: NOME }, resto: "fica" };
    await migrator.transaction().execute(async (trx) => {
      // Só a linha da demanda interessa; o negócio não é criado.
      await sql`set local session_replication_role = replica`.execute(trx);
      await sql`insert into presales_demands (id, organization_id, opportunity_id, demand_ref,
          idempotency_key, envelope, delivery_status, sequence, sheet, sent_at)
        values (${id}, ${o.id}, ${randomUUID()}, ${`D-${id.slice(0, 8)}`}, ${randomUUID()},
          ${JSON.stringify(envelope)}::jsonb, 'falhou', 1, '{}'::jsonb, now())`.execute(trx);
    });
    const ler = async () =>
      (
        await sql<{ e: typeof envelope }>`
          select envelope e from presales_demands where id = ${id}`.execute(migrator)
      ).rows[0]!.e;
    await withTenant(getAppDb(), tenantOf(o), (trx) =>
      eraseUserAccount(trx, {
        organizationId: o.id,
        userId: u.id,
        actorUserId: null,
        replacementManagerId: null,
      }),
    );
    expect(await ler()).toEqual(envelope);
    await withTenant(getAppDb(), tenantOf(o), (trx) =>
      sql`update presales_demands set delivery_status = 'entregue' where id = ${id}`.execute(trx),
    );
    expect(await ler()).toEqual({ sent_by: { name: "[removido]" }, resto: "fica" });
  });
});

describe("3 e 4. volume em segundo plano", () => {
  const preparar = async (n: number) => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, []);
    await tarefas(o.id, "Ligar para Maria Silva.", n);
    return { o, id };
  };

  it("texto salvo durante a troca não fica com o nome", async () => {
    const { o, id } = await preparar(1500);
    const r = (await esquecer(o, id)) as { textoJobId?: string; trocas: unknown[] };
    expect(r.textoJobId).toBeTruthy();
    expect(r.trocas).toEqual([]);
    let gravou: Promise<unknown> | undefined;
    const job = await rodarTrabalhoDeTexto(getAppDb(), o.id, r.textoJobId!, {
      lote: 200,
      // Outra pessoa salva no meio: uma linha já trocada volta a citar e outra nasce citando.
      aCadaLote: () => {
        gravou ??= Promise.all([
          sql`update tasks set title = 'Retornar, Maria Silva.' where id =
            (select id from tasks where organization_id = ${o.id} order by id limit 1)`.execute(
            migrator,
          ),
          tarefas(o.id, "Cobrar Maria Silva."),
        ]);
      },
    });
    await gravou;
    expect(job?.status).toBe("concluido");
    expect(await contar(o.id, NOME)).toBe(0);
  }, 120_000);

  it(`${VOLUME} registros: a requisição volta logo, retoma após falha e não duplica`, async () => {
    const { o, id } = await preparar(VOLUME);
    let t = Date.now();
    const r = (await esquecer(o, id)) as { textoJobId?: string };
    const requisicao = Date.now() - t;
    console.log(`volume ${VOLUME}: requisição ${requisicao} ms`);
    expect(requisicao).toBeLessThan(30_000);
    expect(r.textoJobId).toBeTruthy();

    let lotes = 0;
    await expect(
      rodarTrabalhoDeTexto(getAppDb(), o.id, r.textoJobId!, {
        aCadaLote: () => {
          if (++lotes === 25) throw new Error("queda simulada");
        },
      }),
    ).rejects.toThrow("queda simulada");
    const parado = await sql<{ status: string; finished_at: Date | null }>`
      select status, finished_at from erasure_text_jobs where id = ${r.textoJobId!}`.execute(
      migrator,
    );
    expect(parado.rows[0]).toEqual({ status: "falhou", finished_at: null });

    t = Date.now();
    const job = await rodarTrabalhoDeTexto(getAppDb(), o.id, r.textoJobId!);
    console.log(`volume ${VOLUME}: requisição ${requisicao} ms, fundo ${Date.now() - t} ms`);
    expect(job?.status).toBe("concluido");
    expect(job?.restam).toEqual([]);
    expect(job?.trocas).toContainEqual({ lugar: "Tarefas", vezes: VOLUME });
    expect(await contar(o.id, "[removido]")).toBe(VOLUME);
    const de_novo = await rodarTrabalhoDeTexto(getAppDb(), o.id, r.textoJobId!);
    expect(de_novo?.trocas).toEqual(job?.trocas);
  }, 1_500_000);
});

describe("5. o que a tela lê pelas rotas", () => {
  const temporal = {
    purgeSubjectAudit: async () => ({ auditEntriesDeleted: 0 }),
    recordErasure: async () => undefined,
  };
  const svc = () => new PrivacyService(getAppDb(), temporal as never);
  const pedir = async (n: number) => {
    const o = await novaOrg();
    const pessoa = await createSyntheticPerson(o, NOME, []);
    await tarefas(o.id, "Ligar para Maria Silva.", n);
    await tarefas(o.id, "Ana Maria Silva pediu retorno");
    const ctx = tenantOf(o);
    const pedido = await svc().createDataSubjectRequest(ctx, {
      kind: "esquecimento",
      subjectType: "pessoa",
      subjectId: pessoa,
    });
    await svc().executeForgetRequest(ctx, pedido.id);
    return { o, ctx, pedido };
  };

  it("em andamento, parado e concluído; repetir não abre outro", async () => {
    const { o, ctx, pedido } = await pedir(1500);
    const [antes] = await svc().listarTrocas(ctx);
    expect(antes).toMatchObject({
      status: "pendente",
      parado: false,
      feitos: 0,
      pedidoId: pedido.id,
    });
    // Quem conta é o worker: a requisição só enfileira.
    expect(antes!.registros).toBe(0);

    await svc().executeForgetRequest(ctx, pedido.id);
    expect(await svc().listarTrocas(ctx)).toHaveLength(1);

    let lotes = 0;
    await expect(
      rodarTrabalhoDeTexto(getAppDb(), o.id, antes!.id, {
        lote: 200,
        aCadaLote: () => {
          if (++lotes === 25) throw new Error("queda simulada");
        },
      }),
    ).rejects.toThrow("queda simulada");
    const [caiu] = await svc().listarTrocas(ctx);
    expect(caiu).toMatchObject({ status: "falhou", parado: true });
    expect(caiu!.registros).toBeGreaterThanOrEqual(1500);

    await rodarTrabalhoDeTexto(getAppDb(), o.id, antes!.id);
    const [fim] = await svc().listarTrocas(ctx);
    expect(fim).toMatchObject({ status: "concluido", parado: false, feitos: 1500 });
    expect(fim!.duvidas).toContainEqual({ lugar: "Tarefas", vezes: 1 });
    await expect(svc().continuarTroca(ctx, antes!.id)).rejects.toThrow("Não há troca pendente");
  }, 120_000);

  it("só o administrador da organização lê e continua", () => {
    for (const nome of ["andamentoDaTroca", "continuarTroca", "executeRequest"] as const) {
      const guards = Reflect.getMetadata("__guards__", PrivacyController.prototype[nome]) as Array<{
        name: string;
      }>;
      expect(guards.map((g) => g.name)).toEqual(["JwtAuthGuard", "OrgAdminGuard"]);
    }
  });

  it("outra organização não vê o trabalho", async () => {
    const { ctx } = await pedir(1100);
    const outra = await novaOrg();
    expect(await svc().listarTrocas(tenantOf(outra))).toEqual([]);
    expect(await svc().listarTrocas(ctx)).toHaveLength(1);
  }, 60_000);
});

describe("o nome não fica no resultado nem na trilha do pedido", () => {
  it("com dúvida: a prévia mostra o trecho; o gravado só diz lugar e contagem", async () => {
    const o = await novaOrg();
    const pessoa = await createSyntheticPerson(o, NOME, []);
    await tarefas(o.id, "Ligar para Ana Maria Silva");
    const ctx = tenantOf(o);
    const temporal = {
      purgeSubjectAudit: async () => ({ auditEntriesDeleted: 0 }),
      recordErasure: async () => undefined,
    };
    const svc = new PrivacyService(getAppDb(), temporal as never);
    const pedido = await svc.createDataSubjectRequest(ctx, {
      kind: "esquecimento",
      subjectType: "pessoa",
      subjectId: pessoa,
    });
    const previa = await new PreviaService(getAppDb()).esquecimento(ctx, pedido.id);
    expect(previa.podeFicar?.join(" ")).toContain("Ana Maria Silva");

    await svc.executeForgetRequest(ctx, pedido.id);
    const gravado = await sql<{ r: string }>`
      select result::text r from data_subject_requests where id = ${pedido.id}`.execute(migrator);
    expect(gravado.rows[0]!.r).toContain("pode ser de outra pessoa");
    expect(gravado.rows[0]!.r).not.toContain("Maria Silva");
    const trilha = await sql<{ t: string }>`
      select to_jsonb(a)::text t from audit_log a
      where organization_id = ${o.id} and entity_table = 'data_subject_requests'`.execute(migrator);
    expect(trilha.rows.length).toBeGreaterThan(0);
    expect(trilha.rows.map((l) => l.t).join()).not.toContain("Maria Silva");
  });
});

describe("demanda que citava a pessoa", () => {
  const demanda = async (org: string, envelope: unknown, status: string) => {
    const id = randomUUID();
    await migrator.transaction().execute(async (trx) => {
      await sql`set local session_replication_role = replica`.execute(trx);
      await sql`insert into presales_demands (id, organization_id, opportunity_id, demand_ref,
          idempotency_key, envelope, delivery_status, sequence, sheet, sent_at)
        values (${id}, ${org}, ${randomUUID()}, ${`D-${id.slice(0, 8)}`}, ${randomUUID()},
          ${JSON.stringify(envelope)}::jsonb, ${status}, 1, '{}'::jsonb, now())`.execute(trx);
    });
    return id;
  };

  it("conta só as que citam, avisa na remoção e descarta a que falhou", async () => {
    const o = await novaOrg();
    const u = await createSyntheticUser(o, `u-${randomUUID()}@exemplo.invalid`);
    await sql`update users set name = ${NOME} where id = ${u.id}`.execute(migrator);
    const falhou = await demanda(o.id, { sent_by: { name: NOME } }, "falhou");
    await demanda(o.id, { sent_by: { name: "Outra Pessoa" } }, "falhou");
    const ctx = tenantOf(o);
    const n = await withTenant(getAppDb(), ctx, (trx) =>
      contarDemandasQueCitam(trx, o.id, { names: [NOME] }),
    );
    expect(n).toBe(1);
    await withTenant(getAppDb(), ctx, (trx) =>
      eraseUserAccount(trx, {
        organizationId: o.id,
        userId: u.id,
        actorUserId: null,
        replacementManagerId: null,
      }),
    );
    const svc = service();
    const retidas = await svc.listarDemandasRetidas(ctx);
    expect(retidas).toMatchObject([{ id: falhou, podeDescartar: true }]);
    await expect(svc.descartarDemanda(tenantOf(await novaOrg()), falhou)).rejects.toThrow();
    await svc.descartarDemanda(ctx, falhou);
    const r = await sql<{ e: string; d: Date | null }>`
      select envelope::text e, discarded_at d from presales_demands
      where id = ${falhou}`.execute(migrator);
    expect(r.rows[0]!.e).not.toContain(NOME);
    expect(r.rows[0]!.d).not.toBeNull();
    expect(await svc.listarDemandasRetidas(ctx)).toEqual([]);
  });
});

describe("sobras", () => {
  it("prenome em minúsculas antes do nome é dúvida, não corte", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, []);
    await tarefas(o.id, "falar com ana maria silva");
    await tarefas(o.id, "falar com maria silva amanhã");
    await esquecer(o, id);
    expect(await contar(o.id, "ana maria silva")).toBe(1);
    expect(await contar(o.id, "com [removido] amanhã")).toBe(1);
  });
});

/** Linhas da trilha nascidas depois da marca que ainda citam o nome. */
const nomeNaTrilhaNova = async (org: string, desde: Date) =>
  (
    await sql<{ n: number; atos: number }>`
      select count(*) filter (where changes::text ilike ${`%${NOME}%`})::int n,
        count(*) filter (where entity_table = 'tasks' and action = 'update')::int atos
      from audit_log where organization_id = ${org} and created_at >= ${desde}`.execute(migrator)
  ).rows[0]!;
const agora = async () =>
  (await sql<{ t: Date }>`select clock_timestamp() t`.execute(migrator)).rows[0]!.t;

describe("6. a trilha que a troca grava fica sem o nome depois da purga", () => {
  it.each([
    { caminho: "na requisição", n: 3 },
    { caminho: "em segundo plano", n: 1001 },
  ])(
    "$caminho",
    async ({ n }) => {
      const o = await novaOrg();
      const id = await createSyntheticPerson(o, NOME, []);
      await tarefas(o.id, "Ligar para Maria Silva.", n);
      const desde = await agora();
      await esquecer(o, id);
      const job = await sql<{ id: string }>`
        select id from erasure_text_jobs where organization_id = ${o.id}`.execute(migrator);
      expect(job.rows).toHaveLength(n > 1000 ? 1 : 0);
      await purgar(o.id, [id]); // o pedido: oculta e deixa o registro
      for (const j of job.rows) await rodarNoWorker(o.id, j.id);
      expect(await contar(o.id, NOME)).toBe(0);
      const trilha = await nomeNaTrilhaNova(o.id, desde);
      // O ato fica (uma linha por registro trocado); a identificação não.
      expect(trilha.atos).toBeGreaterThanOrEqual(n);
      // A própria pessoa é anonimizada fora da troca: a ocultação da requisição cobre essa linha.
      const restantes = await sql<{ entity_table: string }>`
        select distinct entity_table from audit_log where organization_id = ${o.id}
          and created_at >= ${desde} and changes::text ilike ${`%${NOME}%`}
          and entity_table <> 'people'`.execute(migrator);
      expect(restantes.rows).toEqual([]);
    },
    300_000,
  );
});

describe("laudo e7104aef: homônimo com volume, trilha do cadastro e trabalho parado", () => {
  const temporal = {
    purgeSubjectAudit: async (org: string, ids: string[]) => purgar(org, ids),
    recordErasure: async () => undefined,
  };
  const svc = () => new PrivacyService(getAppDb(), temporal as never);

  it("homônimo com 40 mil citações sem e-mail nem telefone: a requisição só enfileira", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, []);
    await createSyntheticPerson(o, NOME, []);
    await tarefas(o.id, "Ligar para Maria Silva.", 40_000);
    const t = Date.now();
    const r = (await esquecer(o, id)) as { textoJobId?: string; trocas: unknown[] };
    console.log(`homônimo 40000: requisição ${Date.now() - t} ms`);
    expect(r.textoJobId).toBeTruthy();
    expect(r.trocas).toEqual([]);
    expect(await contar(o.id, NOME)).toBe(40_000);
  }, 900_000);

  const EMAIL = "maria.laudo@exemplo.invalid";
  const FONE = "11987654321";
  const idsDaTrilha = async (org: string) =>
    (
      await sql<{ id: string }>`
        select id::text from audit_log where organization_id = ${org}`.execute(migrator)
    ).rows.map((r) => r.id);
  const novasDaTrilha = async (org: string, antes: string[]) =>
    (
      await sql<{ id: string; t: string }>`
        select id::text, to_jsonb(a)::text t from audit_log a
        where organization_id = ${org}`.execute(migrator)
    ).rows.filter((r) => !antes.includes(r.id));
  const citam = (linhas: Array<{ t: string }>, ...dados: string[]) => {
    expect(linhas.length).toBeGreaterThan(0);
    return linhas.filter((l) => dados.some((d) => l.t.includes(d)));
  };

  it.each(["pedido", "direta"])(
    "anonimização (%s): a linha nova da trilha fica sem nome, e-mail e telefone",
    async (modo) => {
      const o = await novaOrg();
      const pessoa = await createSyntheticPerson(o, NOME, [EMAIL]);
      await sql`update people set phones = array[${FONE}] where id = ${pessoa}`.execute(migrator);
      // Volume acima do limite: o trabalho fica para o worker, que aqui não roda.
      await tarefas(o.id, "Ligar para Maria Silva.", 1100);
      const ctx = tenantOf(o);
      const pedido =
        modo === "pedido"
          ? await svc().createDataSubjectRequest(ctx, {
              kind: "esquecimento",
              subjectType: "pessoa",
              subjectId: pessoa,
            })
          : null;
      const antes = await idsDaTrilha(o.id);
      if (pedido) await svc().executeForgetRequest(ctx, pedido.id);
      else await svc().anonymizeContact(ctx, "pessoa", pessoa);
      const job = await sql<{ id: string }>`
        select id from erasure_text_jobs where organization_id = ${o.id}`.execute(migrator);
      for (const j of job.rows) await rodarNoWorker(o.id, j.id);
      expect(citam(await novasDaTrilha(o.id, antes), NOME, EMAIL, FONE)).toEqual([]);
    },
    120_000,
  );

  it("anonimização de lead: a linha nova da trilha fica sem nome e e-mail", async () => {
    const o = await novaOrg();
    const id = randomUUID();
    await sql`insert into leads (id, organization_id, channel_handle, contact_name)
      values (${id}, ${o.id}, ${EMAIL}, ${NOME})`.execute(migrator);
    const antes = await idsDaTrilha(o.id);
    await svc().anonymizeContact(tenantOf(o), "lead", id);
    expect(citam(await novasDaTrilha(o.id, antes), NOME, EMAIL)).toEqual([]);
  });

  it("remoção de usuário: a linha nova da trilha fica sem o dado dele", async () => {
    const o = await novaOrg();
    const u = await createSyntheticUser(o, EMAIL);
    await sql`update users set name = ${NOME} where id = ${u.id}`.execute(migrator);
    const antes = await idsDaTrilha(o.id);
    await withTenant(getAppDb(), tenantOf(o), (trx) =>
      eraseUserAccount(trx, {
        organizationId: o.id,
        userId: u.id,
        actorUserId: null,
        replacementManagerId: null,
      }),
    );
    await purgar(o.id, [u.id], { localUserIds: [u.id] });
    expect(citam(await novasDaTrilha(o.id, antes), NOME, EMAIL)).toEqual([]);
  });

  const enfileirar = async () => {
    const o = await novaOrg();
    const pessoa = await createSyntheticPerson(o, NOME, []);
    await tarefas(o.id, "Ligar para Maria Silva.", 1100);
    const r = (await esquecer(o, pessoa)) as { textoJobId?: string };
    return { o, jobId: r.textoJobId! };
  };

  it("a segunda falha do mesmo trabalho avisa de novo", async () => {
    const { o, jobId } = await enfileirar();
    const falhar = () =>
      sql`update erasure_text_jobs set status = 'falhou' where id = ${jobId}`.execute(migrator);
    const marcar = () =>
      withTenant(getAppDb(), tenantOf(o), (trx) => marcarAvisoDeParada(trx, jobId));
    await falhar();
    expect(await marcar()).toBe(true);
    expect(await marcar()).toBe(false);
    await withTenant(getAppDb(), tenantOf(o), (trx) => repetirTrabalhoDeTexto(trx, jobId));
    await falhar();
    expect(await marcar()).toBe(true);
  }, 60_000);

  it("parado sem worker: quem lê o sino avisa o administrador, uma vez", async () => {
    const { o, jobId } = await enfileirar();
    const email = `adm-${randomUUID()}@exemplo.invalid`;
    const u = await createSyntheticUser(o, email);
    await sql`update users set role = 'org_admin' where id = ${u.id}`.execute(migrator);
    const sino = async () => (
      await new NotificationsService(getAppDb()).list(tenantOf(o), email),
      avisos()
    );
    const avisos = async () =>
      Number(
        (
          await sql<{ n: string }>`select count(*)::text n from notifications
            where user_id = ${u.id} and source_id = ${jobId}`.execute(migrator)
        ).rows[0]!.n,
      );
    const envelhecer = () =>
      sql`update erasure_text_jobs set updated_at = now() - interval '11 minutes'
        where id = ${jobId}`.execute(migrator);
    expect(await sino()).toBe(0);
    await envelhecer();
    expect(await sino()).toBe(1);
    expect(await sino()).toBe(1);
    // Retomado e parado de novo (worker ainda fora): o relógio conta da retomada.
    await withTenant(getAppDb(), tenantOf(o), (trx) => repetirTrabalhoDeTexto(trx, jobId));
    expect(await sino()).toBe(1);
    await sql`update erasure_text_jobs set state = jsonb_set(state, '{retomadoEm}',
      to_jsonb(now() - interval '11 minutes')) where id = ${jobId}`.execute(migrator);
    expect(await sino()).toBe(2);
  }, 60_000);
});

describe("laudo 2674a17b: contato compartilhado, vigia sem o sino e marca na trilha", () => {
  const GERAL = "(11) 3333-4444";
  const duas = async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, []);
    const outra = await createSyntheticPerson(o, "Joana Prado", []);
    const meu = `meu-${randomUUID()}@exemplo.invalid`;
    await sql`update people set phones = ${[GERAL]}::text[], emails = ${[meu]}::text[]
      where id = ${id}`.execute(migrator);
    await sql`update people set phones = ${["11 3333 4444"]}::text[] where id = ${outra}`.execute(
      migrator,
    );
    return { o, id, outra, meu };
  };

  it("telefone que outra pessoa também tem fica; o que é só do titular sai", async () => {
    const { o, id, outra, meu } = await duas();
    const recado = `Recado no ${GERAL}`;
    await sql`update people set notes = ${recado} where id = ${outra}`.execute(migrator);
    await tarefas(o.id, `Retornar no ${GERAL}`);
    await tarefas(o.id, `Escrever para ${meu}`);
    const pedido = await new PrivacyService(getAppDb(), {} as never).createDataSubjectRequest(
      tenantOf(o),
      { kind: "esquecimento", subjectType: "pessoa", subjectId: id },
    );
    const previa = await new PreviaService(getAppDb()).esquecimento(tenantOf(o), pedido.id);
    expect(previa.podeFicar.join(" ")).toContain("outro cadastro também tem");
    expect(previa.podeFicar.join(" ")).toContain("CPF");
    const r = await esquecer(o, id);
    expect(await contar(o.id, GERAL)).toBe(1);
    expect(await contar(o.id, meu)).toBe(0);
    const n = await sql<{ notes: string }>`select notes from people where id = ${outra}`.execute(
      migrator,
    );
    expect(n.rows[0]!.notes).toBe(recado);
    expect(r.podeFicar.join(" ")).toContain("outro cadastro também tem");
    const dele = await sql<{
      phones: string[];
    }>`select phones from people where id = ${id}`.execute(migrator);
    expect(dele.rows[0]!.phones).toEqual([]);
  });

  it.each([1_001, 10_000, 40_000])(
    "telefone compartilhado em %i registros: a requisição só enfileira e o texto fica",
    async (n) => {
      const { o, id } = await duas();
      await tarefas(o.id, `Retornar no ${GERAL}`, n);
      const inicio = performance.now();
      const r = (await esquecer(o, id)) as { textoJobId?: string };
      const ms = Math.round(performance.now() - inicio);
      console.log(`compartilhado ${n}: requisicao ${ms} ms`);
      expect(r.textoJobId).toBeTruthy();
      await rodarTrabalhoDeTexto(getAppDb(), o.id, r.textoJobId!);
      expect(await contar(o.id, GERAL)).toBe(n);
    },
    600_000,
  );

  it("a rotina de saúde da API avisa o trabalho parado sem ninguém abrir o sino", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, []);
    await tarefas(o.id, "Ligar para Maria Silva.", 1001);
    const u = await createSyntheticUser(o, `adm-${randomUUID()}@exemplo.invalid`);
    await sql`update users set role = 'org_admin' where id = ${u.id}`.execute(migrator);
    const r = (await esquecer(o, id)) as { textoJobId?: string };
    await sql`update erasure_text_jobs set updated_at = now() - interval '11 minutes'
      where id = ${r.textoJobId!}`.execute(migrator);
    const vigia = new HealthReadinessService(getAppDb(), {} as never);
    await vigia.vigiarTrocasParadas();
    await vigia.vigiarTrocasParadas();
    const avisos = await sql<{ n: number }>`select count(*)::int n from notifications
      where user_id = ${u.id} and source_id = ${r.textoJobId!}`.execute(migrator);
    expect(avisos.rows[0]!.n).toBe(1);
  }, 60_000);

  it("a linha da troca nasce inteira e a cadeia da trilha confere depois do esquecimento", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, []);
    await tarefas(o.id, "Ligar para Maria Silva.", 3);
    const desde = await agora();
    await esquecer(o, id);
    // Sem máscara na inserção: a linha nasce inteira e quem oculta é a retenção, depois.
    const marcas = await sql<{ n: string }>`select count(*)::text n from audit_log
      where organization_id = ${o.id} and created_at >= ${desde} and entity_table = 'tasks'
        and changes ? 'ocultado'`.execute(migrator);
    expect(marcas.rows[0]!.n).toBe("0");
    const cadeia = await withTenant(getAppDb(), tenantOf(o), (trx) =>
      sql<{ ok: boolean; checked: string; reason: string | null }>`
        select ok, checked, reason from audit_chain_verify()`.execute(trx),
    );
    console.log(`cadeia: ${JSON.stringify(cadeia.rows[0])}`);
    expect(cadeia.rows[0]!.ok).toBe(true);
    expect(Number(cadeia.rows[0]!.checked)).toBeGreaterThan(3);
  }, 60_000);
});
