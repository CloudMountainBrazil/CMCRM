import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import { runAutomationDateSweep } from "../src/automations/date-sweep.js";
import { runAutomationSweep } from "../src/automations/sweep.js";
import { travarFilaDeAutomacao } from "./helpers/fila-automacao.js";

/**
 * "Quando chegar a data" contra o Postgres de teste, com o papel `cmcrm_app` (RLS). O "agora" é
 * passado à varredura: virada de dia, de mês e de fuso sem relógio falso.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE — abortando.");
}

let db: Kysely<Database>;
let migrator: Kysely<Database>;
const orgs: string[] = [];

let soltarFila: (() => Promise<void>) | undefined;
beforeAll(async () => {
  soltarFila = await travarFilaDeAutomacao();
}, 180_000);
// Registrado primeiro: os ganchos `after*` rodam em ordem inversa, então solta depois da limpeza.
afterAll(async () => {
  await soltarFila?.();
});

beforeAll(() => {
  db = createDb(createPool(process.env.APP_DATABASE_URL!, 4));
  migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});
afterEach(async () => {
  while (orgs.length > 0) {
    const id = orgs.pop()!;
    // o executor de outro arquivo da suíte varre todas as organizações: tirar os pendentes (o
    // update espera quem estiver com a linha) evita deadlock com a exclusão em cascata
    await migrator
      .updateTable("automation_runs")
      .set({ status: "concluido" })
      .where("organization_id", "=", id)
      .where("status", "=", "pendente")
      .execute();
    await migrator.deleteFrom("organizations").where("id", "=", id).execute();
  }
});
afterAll(async () => {
  await db.destroy();
  await migrator.destroy();
});

async function org(timezone = "America/Sao_Paulo"): Promise<string> {
  const id = randomUUID();
  await migrator
    .insertInto("organizations")
    .values({ id, name: "Data (teste)", slug: `data-${id.slice(0, 13)}`, timezone })
    .execute();
  orgs.push(id);
  return id;
}

async function campoData(organizationId: string): Promise<string> {
  const { id } = await migrator
    .insertInto("custom_field_definitions")
    .values({
      organization_id: organizationId,
      entity_type: "company",
      key: "renovacao",
      label: "Renovação",
      field_type: "date",
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return id;
}

async function empresa(organizationId: string, campo: string, data: string): Promise<string> {
  const { id } = await migrator
    .insertInto("companies")
    .values({ organization_id: organizationId, name: `Empresa ${data}` })
    .returning("id")
    .executeTakeFirstOrThrow();
  await migrator
    .insertInto("custom_field_values")
    .values({
      organization_id: organizationId,
      field_definition_id: campo,
      entity_type: "company",
      entity_id: id,
      value_date: data,
    })
    .execute();
  return id;
}

async function regra(
  organizationId: string,
  campo: string,
  offset: number,
  extra: { condition?: unknown; ativada?: string; enabled?: boolean } = {},
): Promise<string> {
  const { id } = await migrator
    .insertInto("automation_rules")
    .values({
      organization_id: organizationId,
      name: "Renovação chegando",
      entity_type: "company",
      trigger_type: "chegar_data",
      trigger_field: `custom:${campo}`,
      trigger_days: offset,
      trigger_activated_at: extra.ativada ?? "2026-01-01T12:00:00Z",
      condition: extra.condition ? JSON.stringify(extra.condition) : null,
      action_type: "criar_tarefa",
      action_payload: JSON.stringify({
        title: "Tratar a renovação",
        priority: "alta",
        description: null,
      }),
      enabled: extra.enabled ?? true,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return id;
}

const disparos = (ruleId: string) =>
  migrator
    .selectFrom("automation_runs")
    .select(["entity_id", "trigger_event", "status"])
    .where("rule_id", "=", ruleId)
    .execute();

const varrer = (quando: string) => runAutomationDateSweep(db, new Date(quando));

describe("varredura do 'chegar a data'", () => {
  it("virada de dia no fuso da empresa: 23h59 ainda não, 00h01 dispara, e só uma vez", async () => {
    const o = await org();
    const campo = await campoData(o);
    await empresa(o, campo, "2026-06-11");
    const r = await regra(o, campo, -30);
    await varrer("2026-05-12T02:59:00Z"); // 11/05 23h59 em São Paulo
    expect(await disparos(r)).toHaveLength(0);
    await varrer("2026-05-12T03:01:00Z"); // 12/05 00h01
    await varrer("2026-05-12T04:01:00Z");
    await varrer("2026-05-14T04:01:00Z");
    expect(await disparos(r)).toHaveLength(1);
  });

  it("virada de mês, antes, no dia e depois", async () => {
    const o = await org();
    const campo = await campoData(o);
    await empresa(o, campo, "2026-03-02");
    const antes = await regra(o, campo, -2); // 28/02
    const noDia = await regra(o, campo, 0); // 02/03
    const depois = await regra(o, campo, 30); // 01/04
    await varrer("2026-02-27T15:00:00Z");
    expect(await disparos(antes)).toHaveLength(0);
    await varrer("2026-02-28T15:00:00Z");
    expect(await disparos(antes)).toHaveLength(1);
    expect(await disparos(noDia)).toHaveLength(0);
    await varrer("2026-03-02T15:00:00Z");
    expect(await disparos(noDia)).toHaveLength(1);
    await varrer("2026-03-31T15:00:00Z");
    expect(await disparos(depois)).toHaveLength(0);
    await varrer("2026-04-01T15:00:00Z");
    expect(await disparos(depois)).toHaveLength(1);
  });

  it("virada de fuso: no mesmo instante, Tóquio já dispara e São Paulo não; cada org só o seu", async () => {
    const tokio = await org("Asia/Tokyo");
    const sp = await org();
    const campoT = await campoData(tokio);
    const campoS = await campoData(sp);
    const empresaT = await empresa(tokio, campoT, "2026-05-12");
    await empresa(sp, campoS, "2026-05-12");
    const rt = await regra(tokio, campoT, 0);
    const rs = await regra(sp, campoS, 0);
    await varrer("2026-05-11T16:00:00Z"); // 12/05 01h em Tóquio; 11/05 13h em São Paulo
    expect((await disparos(rt)).map((d) => d.entity_id)).toEqual([empresaT]);
    expect(await disparos(rs)).toHaveLength(0);
  });

  it("recupera até 3 dias de queda; nunca o 4º nem o que venceu antes de a regra ligar", async () => {
    const o = await org();
    const campo = await campoData(o);
    const tresDias = await empresa(o, campo, "2026-05-09");
    await empresa(o, campo, "2026-05-08");
    const antiga = await regra(o, campo, 0);
    const ligadaOntem = await regra(o, campo, 0, { ativada: "2026-05-11T12:00:00Z" });
    await varrer("2026-05-12T15:00:00Z");
    expect((await disparos(antiga)).map((d) => d.entity_id)).toEqual([tresDias]);
    expect(await disparos(ligadaOntem)).toHaveLength(0);
  });

  it("dois disparos ao mesmo tempo não duplicam; data alterada dispara de novo", async () => {
    const o = await org();
    const campo = await campoData(o);
    const e = await empresa(o, campo, "2026-05-12");
    await empresa(o, campo, "2026-05-12");
    const r = await regra(o, campo, 0);
    await Promise.all([varrer("2026-05-12T15:00:00Z"), varrer("2026-05-12T15:00:00Z")]);
    expect(await disparos(r)).toHaveLength(2);
    await migrator
      .updateTable("custom_field_values")
      .set({ value_date: "2026-05-13" })
      .where("entity_id", "=", e)
      .execute();
    await varrer("2026-05-13T15:00:00Z");
    await varrer("2026-05-13T16:00:00Z");
    expect(await disparos(r)).toHaveLength(3);
  });

  it("base cheia: 50 por varredura, o resto na seguinte", async () => {
    const o = await org();
    const campo = await campoData(o);
    for (let i = 0; i < 60; i++) await empresa(o, campo, "2026-05-12");
    const r = await regra(o, campo, 0);
    await varrer("2026-05-12T15:00:00Z");
    expect(await disparos(r)).toHaveLength(50);
    await varrer("2026-05-12T16:00:00Z");
    expect(await disparos(r)).toHaveLength(60);
  });

  it("pausada não enfileira; arquivada fica de fora; condição vale a da hora da varredura", async () => {
    const o = await org();
    const campo = await campoData(o);
    const viva = await empresa(o, campo, "2026-05-12");
    const arquivada = await empresa(o, campo, "2026-05-12");
    await migrator
      .updateTable("companies")
      .set({ archived_at: "2026-05-01T00:00:00Z" })
      .where("id", "=", arquivada)
      .execute();
    const pausada = await regra(o, campo, 0, { enabled: false });
    const comCondicao = await regra(o, campo, 0, {
      condition: { field: "segment", op: "eq", value: "saude" },
    });
    await varrer("2026-05-12T15:00:00Z");
    expect(await disparos(pausada)).toHaveLength(0);
    expect(await disparos(comCondicao)).toHaveLength(0);
    await migrator
      .updateTable("companies")
      .set({ segment: "saude" })
      .where("id", "=", viva)
      .execute();
    await varrer("2026-05-12T16:00:00Z");
    expect((await disparos(comCondicao)).map((d) => d.entity_id)).toEqual([viva]);
  });

  it("data nativa do negócio: perdido dispara (salvo se o SE excluir), excluído não; a tarefa sai pelo executor atual", async () => {
    const o = await org();
    const dono = await migrator
      .insertInto("users")
      .values({
        organization_id: o,
        email: `dono-${o.slice(0, 8)}@data.test`,
        name: "Dono Fictício",
        role: "org_admin",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const c = await migrator
      .insertInto("companies")
      .values({ organization_id: o, name: "Cliente Fictício" })
      .returning("id")
      .executeTakeFirstOrThrow();
    const funil = await migrator
      .insertInto("pipelines")
      .values({ organization_id: o, name: "Vendas", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow();
    const etapa = await migrator
      .insertInto("stages")
      .values({
        organization_id: o,
        pipeline_id: funil.id,
        key: "proposta",
        name: "Proposta",
        stage_order: 1,
        type: "aberta",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const negocio = async (status: string, excluido: boolean) =>
      (
        await migrator
          .insertInto("opportunities")
          .values({
            organization_id: o,
            company_id: c.id,
            pipeline_id: funil.id,
            stage_id: etapa.id,
            name: `Negócio ${status}`,
            owner_user_id: dono.id,
            status,
            expected_close_date: "2026-05-12",
            deleted_at: excluido ? "2026-05-01T00:00:00Z" : null,
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    const aberta = await negocio("aberta", false);
    const perdida = await negocio("perdida", false);
    await negocio("aberta", true);
    const nova = async (condition: unknown) =>
      (
        await migrator
          .insertInto("automation_rules")
          .values({
            organization_id: o,
            name: "Fechamento",
            entity_type: "opportunity",
            trigger_type: "chegar_data",
            trigger_field: "expected_close_date",
            trigger_days: 0,
            trigger_activated_at: "2026-01-01T12:00:00Z",
            condition: condition ? JSON.stringify(condition) : null,
            action_type: "criar_tarefa",
            action_payload: JSON.stringify({
              title: "Conferir fechamento",
              priority: "alta",
              description: null,
            }),
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    const todas = await nova(null);
    const soAbertas = await nova({
      all: [
        { field: "status", op: "eq", value: "aberta" },
        { field: "expected_close_date", op: "eq", value: "2026-05-12" },
      ],
    });
    await varrer("2026-05-12T15:00:00Z");
    expect((await disparos(todas)).map((d) => d.entity_id).sort()).toEqual(
      [aberta, perdida].sort(),
    );
    expect((await disparos(soAbertas)).map((d) => d.entity_id)).toEqual([aberta]);

    await runAutomationSweep(db);
    const tarefas = await migrator
      .selectFrom("tasks")
      .select(["assignee_user_id", "opportunity_id", "title"])
      .where("organization_id", "=", o)
      .execute();
    expect(tarefas).toHaveLength(3);
    expect(tarefas.every((t) => t.assignee_user_id === dono.id)).toBe(true);
  });
});
