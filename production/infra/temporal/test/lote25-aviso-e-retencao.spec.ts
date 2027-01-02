import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aplicarChaveDaLicenca, createPool, withTenant } from "db";
import { config } from "dotenv";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeTestDbConnections,
  assignProfileBySlug,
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
import { lerEnvios, reabrirEnvios } from "../../../apps/api/src/modules/presales/envios.js";
import { avisarResponsaveis } from "../src/presales/aviso-cmpcp-fora.js";
import { verificarParDoPresales } from "../src/presales/delivery.js";
import { apagarEnviosAntigos } from "../src/presales/entregador.js";

/**
 * CMCRM-LOTE25: responsável desativado conta como sem responsável (M1), o nome só vai a quem vê o
 * negócio (Bd) e o retrato do envio parado sai da fila em 90 dias (Be).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

let servidor: Server;

describe("LOTE25: aviso e retenção", () => {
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
        const status = 200;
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
    org = await createSyntheticOrg("lote25-aviso");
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
          demand_ref: "L25-1",
          sequence: 1,
          idempotency_key: "lote25-demanda-1",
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

  let gestor: string;
  let admin: string;
  let equipe: string;

  const destinos = async () =>
    await db()
      .selectFrom("notifications")
      .select(["user_id", "body", "route"])
      .where("organization_id", "=", org.id)
      .orderBy("created_at", "asc")
      .execute();
  const limpar = () =>
    db().deleteFrom("notifications").where("organization_id", "=", org.id).execute();
  const situacao = (id: string, status: string) =>
    db().updateTable("users").set({ status }).where("id", "=", id).execute();
  const enfileirar = (chave: string, extra: Record<string, unknown>) =>
    db()
      .insertInto("presales_update_sends")
      .values({
        organization_id: org.id,
        demand_id: demandId,
        grupo: `demanda:${demandId}`,
        idempotency_key: chave,
        body: JSON.stringify({ note: "mudou" }),
        ...extra,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
  const falhando = { attempts: 3, send_error: "O CMPCP está fora do ar ou sem rede." };
  const avisar = () => avisarResponsaveis(getAppDb(), org.id);

  it("dono desativado: o gestor ativo é avisado, uma vez; sem ele, o administrador", async () => {
    gestor = (await createSyntheticUser(org, `gestor@${org.slug}.test`, "member")).id;
    await assignProfileBySlug(org, gestor, "gestor-comercial");
    admin = (await createSyntheticUser(org, `admin@${org.slug}.test`, "org_admin")).id;
    equipe = (
      await db()
        .insertInto("teams")
        .values({ organization_id: org.id, name: "Equipe 25", manager_user_id: gestor })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    await db()
      .updateTable("users")
      .set({ team_id: equipe })
      .where("id", "=", responsavel)
      .execute();
    await situacao(responsavel, "inativo");
    await enfileirar("l25-falha", falhando);
    await Promise.all([avisar(), avisar()]);
    await avisar();
    const d = await destinos();
    expect(d.map((x) => [x.user_id, x.route])).toEqual([[gestor, "/app/opportunities/sem-dono"]]);
    expect(d[0]!.body).toContain('"Negócio 23"');
    expect(d[0]!.body).toContain("O responsável está desativado.");

    await limpar();
    await situacao(gestor, "inativo");
    await sql`update presales_update_sends set stopped_at = now(), attempts = 0, send_error = null
               where organization_id = ${org.id}`.execute(db());
    await avisar();
    await avisar();
    const parado = await destinos();
    expect(parado.map((x) => x.user_id)).toEqual([admin]);
    expect(parado[0]!.body).toContain("parou");
  });

  it("registro antigo: aviso que só o desativado recebeu não cala quem está ativo", async () => {
    await limpar();
    await db()
      .insertInto("notifications")
      .values({
        organization_id: org.id,
        user_id: responsavel,
        kind: "presales_demand",
        title: "O CMPCP não está recebendo",
        body: "antigo",
        route: "/app/today",
        source_table: "cmpcp_fora",
        source_id: opportunityId,
      })
      .execute();
    await avisar();
    await avisar();
    expect((await destinos()).map((x) => x.user_id)).toEqual([responsavel, admin]);
  });

  it("gestor que não vê o negócio recebe o aviso sem o nome", async () => {
    await limpar();
    await situacao(gestor, "ativo");
    // Perfil "só o próprio": não vê o negócio de outro, nem usa a fila.
    await assignProfileBySlug(org, gestor, "visualizador");
    await avisar();
    const d = await destinos();
    expect(d.map((x) => x.user_id)).toEqual([gestor]);
    expect(d[0]!.body).not.toContain("Negócio 23");
    expect(d[0]!.body).toContain("de um negócio");
  });

  it("envio parado há mais de 90 dias perde o retrato, e o registro de que parou fica", async () => {
    await sql`delete from presales_update_sends where organization_id = ${org.id}`.execute(db());
    const dias = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    const velho = await enfileirar("l25-velho", { stopped_at: dias(91), send_error: "recusado" });
    const novo = await enfileirar("l25-novo", { stopped_at: dias(89), send_error: "recusado" });
    const trilha = async () =>
      (
        await sql<{ n: number }>`select count(*)::int as n from audit_log
          where organization_id = ${org.id}`.execute(db())
      ).rows[0]!.n;
    const antes = await trilha();
    await apagarEnviosAntigos(getAppDb(), () => {});
    const linhas = await db()
      .selectFrom("presales_update_sends")
      .select(["id", "body", "stopped_at", "done_at", "send_error"])
      .where("organization_id", "=", org.id)
      .execute();
    const de = (id: string) => linhas.find((l) => l.id === id)!;
    expect(de(velho.id).body).toBeNull();
    expect(de(velho.id).stopped_at).not.toBeNull();
    expect(de(velho.id).done_at).toBeNull();
    expect(de(velho.id).send_error).toBe("recusado");
    expect(de(novo.id).body).not.toBeNull();
    expect(await trilha()).toBeGreaterThanOrEqual(antes);

    const tenant = { organizationId: org.id };
    const tela = await withTenant(getAppDb(), tenant, (trx) => lerEnvios(trx));
    const item = tela.find((e) => e.id === velho.id)!;
    expect(item.podeEnviarDeNovo).toBe(false);
    expect(item.motivo).toContain("apagado depois de 90 dias");
    await withTenant(getAppDb(), tenant, (trx) => reabrirEnvios(trx, { id: velho.id }));
    const depois = await db()
      .selectFrom("presales_update_sends")
      .select("stopped_at")
      .where("id", "=", velho.id)
      .executeTakeFirstOrThrow();
    expect(depois.stopped_at).not.toBeNull();
  });
});
