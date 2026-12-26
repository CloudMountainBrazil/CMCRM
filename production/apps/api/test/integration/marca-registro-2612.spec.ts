import { sql, type Kysely, type Transaction } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { createDb, createPool, criarTrabalhoDeTexto, withTenant, type Database } from "db";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPerson,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";
import {
  purgeSubjectAuditTrail,
  reocultarTrilha,
} from "../../../../infra/temporal/src/privacy/retention-sweep.js";
import { rodarLimpezaDeTexto } from "../../../../infra/temporal/src/privacy/erasure-text-run.js";

/** 0184: o pedido oculta e registra alvo e termos na retenção; o fim da troca usa só o registro. */
const NOME = "Beltrana Ficticia";
const migrator = getMigratorDb();
let retencao: Kysely<Database> | undefined;
const retentionDb = () =>
  (retencao ??= createDb(createPool(process.env.RETENTION_DATABASE_URL!, 2)));
afterAll(async () => {
  await retencao?.destroy();
  await closeTestDbConnections();
}, 60_000);

const purgar = (organizationId: string, entityIds: string[], extra: object = {}) =>
  purgeSubjectAuditTrail({ retentionDb: retentionDb(), organizationId, entityIds, ...extra });
const portas = {
  purgeSubjectAudit: (org: string, ids: string[]) => purgar(org, ids),
  recordErasure: async () => ({ seq: 1, appended: true }),
};
const rodar = (o: SyntheticOrg, jobId: string) =>
  rodarLimpezaDeTexto(getAppDb(), retentionDb, { organizationId: o.id, jobId }, () => {});
const comoPrograma = <T>(o: SyntheticOrg, f: (trx: Transaction<Database>) => Promise<T>) =>
  withTenant(getAppDb(), tenantOf(o), f);
const tarefas = async (o: SyntheticOrg, title: string, n = 1) =>
  (
    await sql<{ id: string }>`insert into tasks (organization_id, title)
      select ${o.id}, ${title} from generate_series(1, ${sql.lit(n)}) returning id`.execute(
      migrator,
    )
  ).rows[0]!.id;
const comNome = async (o: SyntheticOrg) =>
  Number(
    (
      await sql<{ n: string }>`select count(*)::text n from audit_log
        where organization_id = ${o.id} and position(lower(${NOME}) in lower(changes::text)) > 0`.execute(
        migrator,
      )
    ).rows[0]!.n,
  );
const trilha = async (o: SyntheticOrg, entidade?: string) =>
  (
    await sql<{ c: string }>`select changes::text c from audit_log where organization_id = ${o.id}
      and (${entidade ?? null}::text is null or entity_id::text = ${entidade ?? null})
      order by chain_seq`.execute(migrator)
  ).rows.map((r) => r.c);
const registros = async (o: SyntheticOrg) =>
  Number(
    (
      await sql<{ n: string }>`select count(*)::text n from erasure_mask_records
        where organization_id = ${o.id}`.execute(migrator)
    ).rows[0]!.n,
  );
const cadeia = (o: SyntheticOrg) =>
  comoPrograma(o, async (trx) => {
    const r = await sql<{ ok: boolean }>`select ok from audit_chain_verify()`.execute(trx);
    expect(r.rows[0]!.ok).toBe(true);
  });
/** Trabalho gravado direto, sem pedido: o que a conta do programa também consegue fazer. */
const trabalho = (o: SyntheticOrg, pessoa: string) =>
  comoPrograma(o, async (trx) => {
    const j = await criarTrabalhoDeTexto(trx, o.id, {
      kind: "pessoa",
      subjectId: pessoa,
      actorUserId: null,
      ids: { names: [NOME] },
    });
    await sql`update people set anonymized_at = now(), name = 'anonimizado'
      where id = ${pessoa}`.execute(trx);
    return j;
  });

describe("ocultação no pedido, com registro na retenção", () => {
  it("1.100 citações: oculta no pedido, com a troca parada; a linha nova sai no fim", async () => {
    const o = await createSyntheticOrg("registro");
    const outra = await createSyntheticOrg("registro");
    const p = await createSyntheticPerson(o, NOME, []);
    await tarefas(o, `Ligar para ${NOME}.`, 1100);
    const alheia = await tarefas(o, "valor antigo");
    await sql`update tasks set title = 'valor novo' where id = ${alheia}`.execute(migrator);
    await tarefas(outra, `Ligar para ${NOME}.`);
    const alheiaAntes = await trilha(o, alheia);
    const vizinhaAntes = await trilha(outra);
    expect(await comNome(o)).toBeGreaterThan(1100);

    const r = await new PrivacyService(getAppDb(), portas as never).anonymizeContact(
      tenantOf(o),
      "pessoa",
      p,
    );
    const jobId = (r as { textoJobId?: string }).textoJobId!;
    expect(jobId).toBeTruthy();
    // troca parada (nenhum worker rodou): os textos vivos ainda citam, a trilha não
    expect(await comNome(o)).toBe(0);
    expect(await registros(o)).toBe(1);

    for (const ataque of [
      sql`select * from erasure_mask_records`,
      sql`insert into erasure_mask_records default values`,
      sql`update erasure_mask_records set contains = '{valor}'`,
      sql`delete from erasure_mask_records`,
      sql`select audit_log_subject_remask(${jobId}::uuid)`,
      sql`select audit_mask_apply('{}', '{}', '{}', gen_random_uuid(), '{valor}', '{}', '{}')`,
    ]) {
      await expect(comoPrograma(o, (trx) => ataque.execute(trx))).rejects.toThrow(
        /permission denied/,
      );
    }

    const nova = await tarefas(o, `Retornar para ${NOME}.`);
    expect(await comNome(o)).toBe(1);
    expect((await rodar(o, jobId)).status).toBe("concluido");
    expect(await comNome(o)).toBe(0);
    expect((await trilha(o, nova)).join()).not.toContain(NOME);
    expect(await trilha(o, alheia)).toEqual(alheiaAntes);
    expect(await trilha(outra)).toEqual(vizinhaAntes);
    expect(await registros(o)).toBe(0);
    await cadeia(o);
    await cadeia(outra);

    const fim = await trilha(o);
    await purgar(o.id, [p]);
    expect((await rodar(o, jobId)).status).toBe("concluido");
    expect(await trilha(o)).toEqual(fim);
    expect(await registros(o)).toBe(0);
  }, 300_000);

  it("repetir o pedido não esvazia o registro, e a segunda passada não estraga", async () => {
    const o = await createSyntheticOrg("registro");
    const p = await createSyntheticPerson(o, NOME, []);
    const jobId = await trabalho(o, p);
    await purgar(o.id, [p]);
    await purgar(o.id, [p]);
    const nova = await tarefas(o, `Retornar para ${NOME}.`);
    const passada = () =>
      reocultarTrilha({ retentionDb: retentionDb(), organizationId: o.id, jobId });
    await passada();
    expect((await trilha(o, nova)).join()).not.toContain(NOME);
    const depois = await trilha(o);
    await passada();
    expect(await trilha(o)).toEqual(depois);
    await cadeia(o);
  }, 60_000);

  it("sem registro: nada é ocultado e o trabalho falha; o pedido repetido resolve", async () => {
    const o = await createSyntheticOrg("registro");
    const p = await createSyntheticPerson(o, NOME, []);
    const citada = await tarefas(o, `Ligar para ${NOME}.`);
    const jobId = await trabalho(o, p);
    const antes = (await trilha(o, citada))[0];
    await expect(rodar(o, jobId)).rejects.toThrow(/sem registro/);
    expect((await trilha(o, citada))[0]).toBe(antes);
    const status = await sql<{ status: string }>`
      select status from erasure_text_jobs where id = ${jobId}`.execute(migrator);
    expect(status.rows[0]!.status).toBe("falhou");
    await purgar(o.id, [p]);
    expect((await rodar(o, jobId)).status).toBe("concluido");
    expect(await comNome(o)).toBe(0);
    await cadeia(o);
  }, 60_000);
});
