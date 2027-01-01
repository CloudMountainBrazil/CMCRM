import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { cifrarTexto, createDb, createPool, resolvePairKey } from "db";
import { verificarParDoPresales } from "../src/presales/delivery.js";
import { entregarPendentes } from "../src/presales/entregador.js";
import { entregarMensagem } from "../src/presales/messages.js";
import { subirSubstituto, type Substituto } from "./helpers/cmpcp-substituto.js";

vi.mock("db", async (original) => ({
  ...(await original<typeof import("db")>()),
  resolvePairKey: vi.fn(async () => "chave-de-teste"),
}));

/** R10-03: a saída sobrevive a queda e repetir não duplica. O CMPCP é um SUBSTITUTO. */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.");
}
const db = createDb(createPool(process.env.APP_DATABASE_URL, 3));
const migrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
const LOCK_INSTALACAO = 7144001;
const pool = createPool(process.env.APP_DATABASE_URL, 1);

describe("R10: entrega das mensagens ao CMPCP (substituto)", () => {
  let cmpcp: Substituto;
  let conexao: Awaited<ReturnType<typeof pool.connect>>;
  let org: string;
  let oportunidade: string;
  let conversa: string;
  let demanda: string;

  async function mensagem(extra: Record<string, unknown> = {}): Promise<string> {
    const id = randomUUID();
    const { valor, chave } = cifrarTexto(org, "opportunity_messages.body", id, `texto ${id}`);
    await migrator
      .insertInto("opportunity_messages")
      .values({
        id,
        organization_id: org,
        thread_id: conversa,
        opportunity_id: oportunidade,
        demand_id: demanda,
        sender_side: "comercial",
        sender_user_id: null,
        sender_display_name: "Ana",
        body: valor,
        cifra_chave: chave,
        delivery_status: "pendente",
        ...extra,
      } as never)
      .execute();
    return id;
  }
  const linha = (id: string) =>
    migrator
      .selectFrom("opportunity_messages")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
  const entregar = (messageId: string) => entregarMensagem(db, { organizationId: org, messageId });
  /** A fila, com a hora da próxima tentativa já chegada. */
  const filaAgora = async () => {
    await migrator
      .updateTable("presales_update_sends")
      .set({ next_attempt_at: new Date().toISOString() })
      .where("organization_id", "=", org)
      .where("done_at", "is", null)
      .execute();
    await entregarPendentes(db);
  };

  beforeAll(async () => {
    conexao = await pool.connect();
    await conexao.query("select pg_advisory_lock($1)", [LOCK_INSTALACAO]);
    cmpcp = await subirSubstituto("chave-de-teste");
    process.env.PRESALES_BASE_URL = cmpcp.url;
    org = randomUUID();
    oportunidade = randomUUID();
    conversa = randomUUID();
    demanda = randomUUID();
    await migrator
      .insertInto("organizations")
      .values({ id: org, name: "r10 (teste)", slug: `r10-${org.slice(0, 8)}` })
      .execute();
    const { id: empresa } = await migrator
      .insertInto("companies")
      .values({ organization_id: org, name: "Empresa" })
      .returning("id")
      .executeTakeFirstOrThrow();
    const { id: funil } = await migrator
      .insertInto("pipelines")
      .values({ organization_id: org, name: "Funil", is_default: true })
      .returning("id")
      .executeTakeFirstOrThrow();
    const { id: etapa } = await migrator
      .insertInto("stages")
      .values({
        organization_id: org,
        pipeline_id: funil,
        key: "negociacao",
        name: "Negociação",
        stage_order: 1,
        type: "aberta",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await migrator
      .insertInto("opportunities")
      .values({
        id: oportunidade,
        organization_id: org,
        name: "Opp",
        company_id: empresa,
        pipeline_id: funil,
        stage_id: etapa,
      })
      .execute();
    await migrator
      .insertInto("opportunity_message_threads")
      .values({ id: conversa, organization_id: org, opportunity_id: oportunidade })
      .execute();
    await migrator
      .insertInto("presales_demands")
      .values({
        id: demanda,
        organization_id: org,
        opportunity_id: oportunidade,
        company_id: empresa,
        demand_ref: `dem-${demanda}`,
        sequence: 1,
        idempotency_key: `idem-${demanda}`,
        sent_at: new Date().toISOString(),
        envelope: "{}",
        sheet: "{}",
        delivery_status: "entregue",
      } as never)
      .execute();
    await verificarParDoPresales(db);
  }, 400_000);

  afterAll(async () => {
    await cmpcp.fechar();
    await migrator
      .deleteFrom("organizations")
      .where("id", "=", org)
      .execute()
      .catch(() => undefined);
    await db.deleteFrom("platform_presales_pair").where("id", "=", "singleton").execute();
    await conexao.query("select pg_advisory_unlock($1)", [LOCK_INSTALACAO]);
    conexao.release();
    await pool.end();
    await db.destroy();
    await migrator.destroy();
  });

  it("queda depois da gravação no destino: continua pendente, e retomar dá um recibo e uma mensagem", async () => {
    const id = await mensagem();
    cmpcp.modo = "cair_apos_gravar";
    await expect(entregar(id)).rejects.toThrow(/não foi possível falar com o CMPCP/);
    expect((await linha(id)).delivery_status).toBe("pendente");
    expect(cmpcp.mensagens.size).toBe(1);

    cmpcp.modo = "normal";
    expect(await entregar(id)).toBe("entregue");
    const gravada = await linha(id);
    expect(gravada.delivery_status).toBe("entregue");
    expect(gravada.remote_message_id).toBe(cmpcp.mensagens.get(id)!.recibo);
    expect(cmpcp.mensagens.size).toBe(1);
    expect(cmpcp.mensagens.get(id)!.corpo).toMatchObject({
      schema_version: 1,
      body: `texto ${id}`,
      demand_ref: `dem-${demanda}`,
      crm_opportunity_id: oportunidade,
    });
    const antes = cmpcp.pedidos;
    expect(await entregar(id)).toBe("nada");
    expect(cmpcp.pedidos).toBe(antes);
  });

  it("LOTE12 contrato: a mesma mensagem entregue duas vezes ao mesmo tempo e de novo depois não duplica", async () => {
    const id = await mensagem();
    cmpcp.recebidos.length = 0;
    const juntas = await Promise.all([entregar(id), entregar(id)]);
    expect(juntas).toContain("entregue");
    const recibo = cmpcp.mensagens.get(id)!.recibo;
    // Reentrega atrasada: o recibo se perdeu deste lado e a linha voltou a pendente.
    await migrator
      .updateTable("opportunity_messages")
      .set({ delivery_status: "pendente", remote_message_id: null } as never)
      .where("id", "=", id)
      .execute();
    expect(await entregar(id)).toBe("entregue");
    expect((await linha(id)).remote_message_id).toBe(recibo);
    expect([...cmpcp.mensagens.keys()].filter((k) => k === id)).toHaveLength(1);
    expect(cmpcp.recebidos.length).toBeGreaterThanOrEqual(2);
    expect(new Set(cmpcp.recebidos.map((r) => JSON.stringify(r))).size).toBe(1);
    expect(cmpcp.recebidos[0]).toMatchObject({ chave: id, corpo: { message_id: id } });
  });

  it("5xx continua pendente; recusa definitiva vira falhou com motivo legível", async () => {
    const id = await mensagem();
    cmpcp.modo = 503;
    await expect(entregar(id)).rejects.toThrow(/503/);
    expect((await linha(id)).delivery_status).toBe("pendente");
    cmpcp.modo = 409;
    expect(await entregar(id)).toBe("falhou");
    expect((await linha(id)).delivery_error).toBe(
      "O CMPCP recusou a mensagem (código 409). Avise o suporte.",
    );
    cmpcp.modo = "normal";
  });

  it("o que ficou pendente numa queda é reenviado pela conferência; histórico antigo não", async () => {
    const velha = new Date(Date.now() - 120_000).toISOString();
    const parada = await mensagem({ created_at: velha });
    const historico = await mensagem({ created_at: velha, delivery_status: null });
    const recebida = await mensagem({
      created_at: velha,
      sender_side: "presales",
      delivery_status: null,
      remote_message_id: randomUUID(),
      read_at: velha,
    });
    await filaAgora();
    expect((await linha(parada)).delivery_status).toBe("entregue");
    expect(cmpcp.mensagens.has(historico)).toBe(false);
    expect((await linha(recebida)).read_reported_at).not.toBeNull();
    expect(cmpcp.leituras).toContain((await linha(recebida)).remote_message_id);
  });

  it("uma mensagem que não se decifra fica anotada e não segura as outras", async () => {
    const velha = new Date(Date.now() - 180_000).toISOString();
    const ruim = await mensagem({ created_at: velha, cifra_chave: "vsumida" });
    const boa = await mensagem({ created_at: new Date(Date.now() - 120_000).toISOString() });
    await filaAgora();
    expect((await linha(boa)).delivery_status).toBe("entregue");
    expect(await linha(ruim)).toMatchObject({
      delivery_status: "pendente",
      delivery_error: "Não foi possível preparar o envio. Avise quem administra.",
    });
    await migrator.deleteFrom("opportunity_messages").where("id", "=", ruim).execute();
  });

  it("sem anúncio no CMPCP não envia; par desfeito falha com motivo", async () => {
    cmpcp.anuncia = false;
    await verificarParDoPresales(db);
    const semSuporte = await mensagem();
    expect(await entregar(semSuporte)).toBe("falhou");
    expect((await linha(semSuporte)).delivery_error).toMatch(/não recebe mensagens/);

    vi.mocked(resolvePairKey).mockResolvedValue(null);
    const semPar = await mensagem();
    expect(await entregar(semPar)).toBe("falhou");
    expect((await linha(semPar)).delivery_error).toMatch(/foi desfeita/);
    expect(cmpcp.mensagens.has(semPar)).toBe(false);
  });
});
