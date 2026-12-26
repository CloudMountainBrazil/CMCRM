import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { rodarTrabalhoDeTexto, withTenant } from "db";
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

/** Os quatro defeitos do esquecimento (comparacoes/cmcrm-f65ca895.md, 2 a 5). */
const NOME = "Maria Silva";
const migrator = getMigratorDb();
const orgs: string[] = [];
const VOLUME = Number(process.env.ESQUECIMENTO_VOLUME ?? 10_000);

afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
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
    expect(antes!.registros).toBeGreaterThanOrEqual(1500);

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
