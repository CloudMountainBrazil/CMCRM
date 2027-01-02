import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aplicarChaveDaLicenca, createPool } from "db";
import { config } from "dotenv";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  type SyntheticOrg,
} from "../../../apps/api/test/helpers/test-db.js";
import { avisarResponsaveis } from "../src/presales/aviso-cmpcp-fora.js";
import { verificarParDoPresales } from "../src/presales/delivery.js";
import { entregarPendentes } from "../src/presales/entregador.js";

/** CMCRM-LOTE23 (D2): com o CMPCP fora, o responsável é avisado uma vez, e de novo na entrega. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

let fora = false;
let servidor: Server;

describe("LOTE23: aviso ao responsável", () => {
  let org: SyntheticOrg;
  let opportunityId: string;
  let responsavel: string;
  let demandId: string;
  let conexaoDoLock: Awaited<ReturnType<ReturnType<typeof createPool>["connect"]>>;
  const db = () => getMigratorDb();

  beforeAll(async () => {
    servidor = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        const verificacao = (req.url ?? "").endsWith("/pair/verify");
        const status = verificacao ? 200 : fora ? 503 : req.method === "PATCH" ? 202 : 200;
        res.writeHead(status, { "content-type": "application/json", connection: "close" });
        res.end(
          JSON.stringify(
            verificacao
              ? {
                  installation_id: "i",
                  customer_id: "c",
                  environment: "development",
                  product: "presales",
                  queue_enabled: true,
                }
              : { demand_ref: "x", status: "queued" },
          ),
        );
      });
    });
    await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
    process.env.PRESALES_BASE_URL = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
    org = await createSyntheticOrg("lote23-aviso");
    responsavel = (await createSyntheticUser(org, `dono@${org.slug}.test`, "member")).id;
    const stage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa 23");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Negócio 23");
    await db()
      .updateTable("opportunities")
      .set({ owner_user_id: responsavel })
      .where("id", "=", opportunityId)
      .execute();
    conexaoDoLock = await createPool(process.env.MIGRATOR_DATABASE_URL!, 1).connect();
    await conexaoDoLock.query("select pg_advisory_lock($1)", [7144001]);
    await aplicarChaveDaLicenca(getAppDb(), {
      pair_key: "fleet_pair_TESTE_dddddddddddddddddddddddddddddddddddddddd",
      environment: "development",
    });
    expect((await verificarParDoPresales(getAppDb())).ok).toBe(true);
    demandId = (
      await db()
        .insertInto("presales_demands")
        .values({
          organization_id: org.id,
          opportunity_id: opportunityId,
          demand_ref: "L23-1",
          sequence: 1,
          idempotency_key: "lote23-demanda-1",
          envelope: JSON.stringify({ sheet: {} }),
          sheet: JSON.stringify({ title: "Prova" }),
          delivery_status: "entregue",
          sent_at: new Date().toISOString(),
          sent_by_user_id: responsavel,
        } as never)
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
  }, 300_000);

  afterAll(async () => {
    await getAppDb().deleteFrom("platform_presales_pair").where("id", "=", "singleton").execute();
    await conexaoDoLock.query("select pg_advisory_unlock($1)", [7144001]);
    conexaoDoLock.release();
    servidor.closeAllConnections();
    await new Promise((ok) => servidor.close(ok));
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const avisos = async () =>
    (
      await db()
        .selectFrom("notifications")
        .select(["source_table", "user_id"])
        .where("organization_id", "=", org.id)
        .orderBy("created_at", "asc")
        .execute()
    ).map((a) => [a.source_table, a.user_id]);

  async function tentarAgora() {
    await sql`update presales_update_sends set next_attempt_at = now()
               where organization_id = ${org.id} and done_at is null`.execute(db());
    await entregarPendentes(getAppDb(), () => {});
  }

  it("avisa na terceira falha, uma vez, e de novo só quando entrega", async () => {
    fora = true;
    await db()
      .insertInto("presales_update_sends")
      .values({
        organization_id: org.id,
        demand_id: demandId,
        grupo: `demanda:${demandId}`,
        idempotency_key: "lote23-atualizacao",
        body: JSON.stringify({ note: "mudou" }),
      })
      .execute();

    await tentarAgora();
    await tentarAgora();
    expect(await avisos()).toEqual([]);
    await tentarAgora();
    expect(await avisos()).toEqual([["cmpcp_fora", responsavel]]);

    await tentarAgora();
    // Dois workers olhando ao mesmo tempo.
    await Promise.all([
      avisarResponsaveis(getAppDb(), org.id),
      avisarResponsaveis(getAppDb(), org.id),
    ]);
    expect(await avisos()).toHaveLength(1);

    fora = false;
    await tentarAgora();
    await tentarAgora();
    expect(await avisos()).toEqual([
      ["cmpcp_fora", responsavel],
      ["cmpcp_entregue", responsavel],
    ]);
  });

  it("LOTE24: sem responsável, avisa o gestor da equipe; sem gestor, o administrador", async () => {
    await db().deleteFrom("notifications").where("organization_id", "=", org.id).execute();
    const gestor = (await createSyntheticUser(org, `gestor@${org.slug}.test`, "member")).id;
    const admin = (await createSyntheticUser(org, `admin@${org.slug}.test`, "org_admin")).id;
    const equipe = await db()
      .insertInto("teams")
      .values({ organization_id: org.id, name: "Equipe 24", manager_user_id: gestor })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db()
      .updateTable("users")
      .set({ team_id: equipe.id })
      .where("id", "=", responsavel)
      .execute();
    await db()
      .updateTable("opportunities")
      .set({ owner_user_id: null })
      .where("id", "=", opportunityId)
      .execute();
    const destinos = async () =>
      (
        await db()
          .selectFrom("notifications")
          .select(["source_table", "user_id", "route"])
          .where("organization_id", "=", org.id)
          .orderBy("created_at", "asc")
          .execute()
      ).map((a) => [a.source_table, a.user_id, a.route]);
    const parar = async (chave: string) =>
      db()
        .insertInto("presales_update_sends")
        .values({
          organization_id: org.id,
          demand_id: demandId,
          grupo: `demanda:${demandId}`,
          idempotency_key: chave,
          body: JSON.stringify({ note: "mudou" }),
          attempts: 3,
          send_error: "O CMPCP está fora do ar ou sem rede.",
        } as never)
        .execute();
    const fila = "/app/opportunities/sem-dono";

    await parar("lote24-com-gestor");
    await Promise.all([
      avisarResponsaveis(getAppDb(), org.id),
      avisarResponsaveis(getAppDb(), org.id),
    ]);
    expect(await destinos()).toEqual([["cmpcp_fora", gestor, fila]]);

    // Sem gestor: o administrador. Parado de vez também avisa.
    await db().deleteFrom("notifications").where("organization_id", "=", org.id).execute();
    await db()
      .updateTable("teams")
      .set({ manager_user_id: null })
      .where("id", "=", equipe.id)
      .execute();
    await sql`update presales_update_sends set stopped_at = now(), attempts = 0, send_error = null
               where organization_id = ${org.id} and done_at is null`.execute(db());
    await avisarResponsaveis(getAppDb(), org.id);
    await avisarResponsaveis(getAppDb(), org.id);
    expect(await destinos()).toEqual([["cmpcp_fora", admin, fila]]);
  });
});
