import path from "node:path";
import { fileURLToPath } from "node:url";
import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { createDb, createPool, criarTrabalhoDeTexto, withTenant } from "db";
import { config } from "dotenv";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticPerson,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../../../apps/api/test/helpers/test-db.js";
import { limparTextoDoEsquecimentoActivity } from "../src/activities.js";
import { avisarTrocaParada } from "../src/privacy/erasure-text-run.js";
import { purgeSubjectAuditTrail } from "../src/privacy/retention-sweep.js";

/** O workflow e a atividade que a API inicia existem no worker e concluem o trabalho. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
const workflowsPath = fileURLToPath(new URL("../src/workflows.ts", import.meta.url));

/** Trabalho como o do esquecimento: enfileira e anonimiza. */
async function novoTrabalho(org: Awaited<ReturnType<typeof createSyntheticOrg>>): Promise<string> {
  const pessoa = await createSyntheticPerson(org, "Maria Silva", []);
  const jobId = await withTenant(getAppDb(), tenantOf(org), async (trx) => {
    const jobId = await criarTrabalhoDeTexto(trx, org.id, {
      kind: "pessoa",
      subjectId: pessoa,
      actorUserId: null,
      ids: { names: ["Maria Silva"] },
    });
    await sql`update people set anonymized_at = now(), name = 'anonimizado'
      where id = ${pessoa}`.execute(trx);
    return jobId;
  });
  // O pedido oculta a trilha e deixa o registro que a passada do fim usa.
  const retentionDb = createDb(createPool(process.env.RETENTION_DATABASE_URL!, 1));
  await purgeSubjectAuditTrail({ retentionDb, organizationId: org.id, entityIds: [pessoa] });
  await retentionDb.destroy();
  return jobId;
}

describe("erasureTextWorkflow", () => {
  let env: TestWorkflowEnvironment;
  let org: SyntheticOrg;
  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createTimeSkipping();
    org = await createSyntheticOrg("esqwf");
  }, 300_000);
  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await env?.teardown();
    await closeTestDbConnections();
  });

  it("troca tarefas e a nota do histórico de valor, e conclui", async () => {
    const migrator = getMigratorDb();
    const empresa = await createSyntheticCompany(org, "Empresa sintética");
    const etapa = await createSyntheticPipelineStage(org);
    const negocio = await createSyntheticOpportunity(org, empresa, etapa, "Negócio sintético");
    await sql`insert into tasks (organization_id, title)
      values (${org.id}, 'Ligar para Maria Silva.')`.execute(migrator);
    await sql`insert into opportunity_value_trail (organization_id, opportunity_id, new_value,
        source, note)
      values (${org.id}, ${negocio}, 1, 'vendedor', 'Falar com Maria Silva.')`.execute(migrator);
    const jobId = await novoTrabalho(org);
    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: "test-erasure-text",
      workflowsPath,
      activities: { limparTextoDoEsquecimentoActivity },
    });
    const r = await worker.runUntil(
      env.client.workflow.execute("erasureTextWorkflow", {
        workflowId: `erasure-text-${jobId}`,
        taskQueue: "test-erasure-text",
        args: [{ organizationId: org.id, jobId }],
      }),
    );
    expect(r).toEqual({ status: "concluido" });
    const restam = await sql<{ n: string }>`
      select ((select count(*) from tasks
          where organization_id = ${org.id} and title like '%Maria Silva%')
        + (select count(*) from opportunity_value_trail
          where organization_id = ${org.id} and note like '%Maria Silva%'))::text n`.execute(
      migrator,
    );
    expect(restam.rows[0]!.n).toBe("0");
  }, 120_000);

  it("trabalho parado avisa os administradores uma vez só", async () => {
    const migrator = getMigratorDb();
    const jobId = await novoTrabalho(org);
    await sql`update erasure_text_jobs set status = 'incompleto' where id = ${jobId}`.execute(
      migrator,
    );
    let avisos = 0;
    for (let i = 0; i < 3; i++) {
      await avisarTrocaParada(getAppDb(), { organizationId: org.id, jobId }, async () => {
        avisos++;
      });
    }
    expect(avisos).toBe(1);
  });
});
