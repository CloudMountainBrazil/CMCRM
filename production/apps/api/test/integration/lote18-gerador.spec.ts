import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { aplicarChaveDaLicenca, createPool } from "db";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * LOTE18 — gerador com semente: sorteia atos, queda do CMPCP, resposta perdida, queda do
 * Temporal, queda do worker e dois entregadores contra um CMPCP de teste que guarda o que aplicou.
 * Confere: cada ato aplicado uma vez, na ordem, estado final igual ao último ato, nada preso.
 *
 * Os atos entram pelos serviços da API; só a ENTREGA muda por versão, e por isso o arquivo roda
 * também sobre 9e9fdfc6 (workflows reais num Temporal de teste + rotinas do sinal de vida).
 */
const src = (p: string) =>
  fileURLToPath(new URL(`../../../../infra/temporal/src/${p}`, import.meta.url));
const NOVO = existsSync(src("presales/entregador.ts"));
const FILA_TEMPORAL = "gerador-lote18";
process.env.TEMPORAL_TASK_QUEUE = FILA_TEMPORAL;
process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");

/* ── CMPCP de teste ─────────────────────────────────────────────────────────────────────────── */
interface Estado {
  demandas: Set<string>;
  /** Valor da oportunidade que ficou valendo em cada demanda. */
  valor: Map<string, number>;
  mensagens: { demanda: string; id: string; texto: string }[];
  canceladas: string[];
  chaves: Set<string>;
}
let cmpcp: Estado;
const zerar = () =>
  (cmpcp = {
    demandas: new Set(),
    valor: new Map(),
    mensagens: [],
    canceladas: [],
    chaves: new Set(),
  });
type Falha = "nenhuma" | "fora" | "503" | "resposta-perdida";
type Decidir = (metodo: string, url: string, corpo: Record<string, unknown>) => Falha;
const semFalha: Decidir = (_metodo, _url, _corpo) => "nenhuma";
let decidir: Decidir = semFalha;
let servidor: Server;

function novoCmpcp(): Server {
  return createServer((req, res) => {
    const partes: Buffer[] = [];
    req.on("data", (p: Buffer) => partes.push(p));
    req.on("end", () => {
      const url = req.url ?? "";
      const metodo = req.method ?? "";
      const corpo = JSON.parse(Buffer.concat(partes).toString() || "{}") as Record<string, never>;
      const json = (status: number, c: unknown) => {
        res.writeHead(status, { "content-type": "application/json", connection: "close" });
        res.end(JSON.stringify(c));
      };
      if (url.endsWith("/pair/verify")) {
        return json(200, {
          installation_id: "i",
          customer_id: "c",
          environment: "development",
          product: "presales",
          queue_enabled: true,
          demand_messages_version: 1,
        });
      }
      const falha = decidir(metodo, url, corpo);
      if (falha === "fora") return void req.socket.destroy();
      if (falha === "503") return json(503, { error: "unavailable" });
      const responder = (status: number, c: unknown) =>
        falha === "resposta-perdida" ? void req.socket.destroy() : json(status, c);
      const ref = decodeURIComponent(/demands\/([^/]+)/.exec(url)?.[1] ?? "");
      const chave = String(req.headers["idempotency-key"] ?? "");
      if (metodo === "POST" && url.endsWith("/demands")) {
        cmpcp.demandas.add(String(corpo.demand_ref));
        return responder(201, { demand_ref: corpo.demand_ref, status: "queued" });
      }
      if (metodo === "GET") return responder(200, { demand_ref: ref, status: "queued" });
      if (metodo === "PUT") return responder(200, { applied: true });
      if (!cmpcp.demandas.has(ref)) return responder(404, { error: "demand_not_found" });
      if (metodo === "PATCH") {
        if (cmpcp.canceladas.includes(ref)) return responder(409, { error: "demand_closed" });
        if (!cmpcp.chaves.has(chave)) {
          cmpcp.chaves.add(chave);
          const o = corpo.opportunity as { probability?: number };
          if (o.probability !== undefined) cmpcp.valor.set(ref, o.probability);
        }
        return responder(202, { pending_updates: 1 });
      }
      if (url.endsWith("/cancel")) {
        if (!cmpcp.canceladas.includes(ref)) cmpcp.canceladas.push(ref);
        return responder(200, { outcome: "cancelled" });
      }
      if (url.endsWith("/messages")) {
        if (!cmpcp.mensagens.some((m) => m.id === chave)) {
          cmpcp.mensagens.push({ demanda: ref, id: chave, texto: String(corpo.body) });
        }
        return responder(201, { message_id: chave, receipt_id: `r-${chave}` });
      }
      return responder(200, {});
    });
  });
}

/* ── A entrega, por versão ──────────────────────────────────────────────────────────────────── */
interface Entrega {
  demandaCriada(organizationId: string, demandId: string): Promise<void>;
  temporal(noAr: boolean): void;
  /** Trabalha um pouco com o mundo como está (falhas e tudo). */
  andar(): Promise<void>;
  /** CMPCP e Temporal de volta: roda até não ter mais o que fazer sozinho. */
  assentar(organizationId: string, cmsaasNoAr: boolean): Promise<void>;
  fim(): Promise<void>;
}

async function entregaNova(): Promise<Entrega> {
  const { entregarPendentes } = (await import(src("presales/entregador.ts"))) as {
    entregarPendentes: (db: unknown) => Promise<void>;
  };
  const doisEntregadores = () =>
    Promise.all([entregarPendentes(getAppDb()), entregarPendentes(getAppDb())]);
  /** A hora chegou, e a posse de um worker que caiu venceu. */
  const passarOTempo = (organizationId: string) =>
    sql`update presales_update_sends set next_attempt_at = now(), locked_until = null
        where organization_id = ${organizationId} and done_at is null`.execute(getMigratorDb());
  return {
    demandaCriada: async () => undefined,
    temporal: () => undefined,
    andar: async () => {
      await doisEntregadores();
    },
    assentar: async (organizationId) => {
      for (let i = 0; i < 4; i++) {
        await passarOTempo(organizationId);
        await doisEntregadores();
      }
    },
    fim: async () => undefined,
  };
}

async function entregaAntiga(): Promise<Entrega> {
  // Os pacotes de teste do Temporal são dependência do worker, não da API.
  const doWorker = createRequire(src("worker.ts"));
  const { TestWorkflowEnvironment } = (await import(
    doWorker.resolve("@temporalio/testing")
  )) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { Worker } = (await import(doWorker.resolve("@temporalio/worker"))) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { WorkflowClient } = await import("@temporalio/client");
  const env = await TestWorkflowEnvironment.createTimeSkipping();
  process.env.TEMPORAL_ADDRESS =
    (env as unknown as { address?: string }).address ??
    (env.connection as unknown as { options: { address: string } }).options.address;
  const worker = await Worker.create({
    connection: env.nativeConnection,
    taskQueue: FILA_TEMPORAL,
    workflowsPath: src("workflows.ts"),
    activities: (await import(src("activities.ts"))) as object,
  });
  const rodando = worker.run();
  const iniciados = new Set<string>();
  let noAr = true;
  const original = WorkflowClient.prototype.start;
  const interceptar = () =>
    vi.spyOn(WorkflowClient.prototype, "start").mockImplementation(async function (
      this: InstanceType<typeof WorkflowClient>,
      tipo,
      opcoes,
    ) {
      if (!noAr) throw new Error("Temporal fora");
      iniciados.add(opcoes.workflowId);
      return original.call(this, tipo as never, opcoes as never) as never;
    });
  interceptar();
  const pendentes = (await import(src("presales/pendentes.ts"))) as Record<
    string,
    (db: unknown, avisar: () => void) => Promise<void>
  >;
  const mensagens = (await import(src("presales/messages.ts"))) as Record<
    string,
    (db: unknown) => Promise<number>
  >;
  const { PresalesTemporalClientService } =
    await import("../../src/modules/presales/presales-temporal-client.service.js");
  const cliente = new PresalesTemporalClientService() as unknown as {
    entregarDemanda(i: object): Promise<void>;
  };
  const terminarWorkflows = async () => {
    const lista = [...iniciados];
    iniciados.clear();
    for (const id of lista) {
      await env.client.workflow
        .getHandle(id)
        .result()
        .catch(() => undefined);
    }
  };
  return {
    demandaCriada: async (organizationId, demandId) => {
      await cliente
        .entregarDemanda({ organizationId, demandId, demandDocumentIds: [] })
        .catch(() => undefined);
    },
    temporal: (v) => {
      noAr = v;
    },
    andar: async () => {
      await new Promise((ok) => setTimeout(ok, 150));
      interceptar();
    },
    assentar: async (organizationId, cmsaasNoAr) => {
      await terminarWorkflows();
      // As rotinas de reenvio moram no sinal de vida: sem o CMSaaS ele volta antes delas.
      if (!cmsaasNoAr) return;
      for (let i = 0; i < 3; i++) {
        for (const tabela of ["presales_update_sends", "opportunity_messages"]) {
          await sql`update ${sql.table(tabela)} set created_at = now() - interval '1 hour' + (created_at - now()) / 1000
              where organization_id = ${organizationId}`.execute(getMigratorDb());
        }
        await sql`update presales_demand_cancellations set decided_at = now() - interval '1 hour'
            where organization_id = ${organizationId}`.execute(getMigratorDb());
        await pendentes.reenviarEnviosPresos!(getAppDb(), () => undefined);
        await mensagens.reenviarMensagensPendentes!(getAppDb()).catch(() => 0);
      }
    },
    fim: async () => {
      worker.shutdown();
      await rodando;
      await env.teardown();
    },
  };
}

/* ── O mundo e os atos ──────────────────────────────────────────────────────────────────────── */
function sorteio(semente: number) {
  let s = semente;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

let entrega: Entrega;
let moduleRef: Awaited<ReturnType<ReturnType<typeof Test.createTestingModule>["compile"]>>;
let conexaoDoLock: Awaited<ReturnType<ReturnType<typeof createPool>["connect"]>>;
let atos: {
  oportunidades: { update(...a: unknown[]): Promise<unknown> };
  presales: {
    pedirCancelamento(...a: unknown[]): Promise<{ id: string }>;
    decidirCancelamento(...a: unknown[]): Promise<unknown>;
  };
  mensagens: { sendComercialMessage(...a: unknown[]): Promise<unknown> };
};

interface Mundo {
  org: SyntheticOrg;
  admin: SyntheticUser;
  vendedor: SyntheticUser;
  oportunidade: string;
  empresa: string;
  demandas: { id: string; ref: string; esperado?: number }[];
  mensagens: Map<string, string[]>;
  cancelada?: string;
  valor: number;
}

async function novoMundo(nome: string): Promise<Mundo> {
  const org = await createSyntheticOrg(nome);
  const admin = await createSyntheticUser(org, `a-${org.slug}@teste.invalid`, "org_admin");
  const vendedor = await createSyntheticUser(org, `v-${org.slug}@teste.invalid`, "org_admin");
  const etapa = await createSyntheticPipelineStage(org);
  const empresa = await createSyntheticCompany(org, "Empresa Gerador");
  const oportunidade = await createSyntheticOpportunity(org, empresa, etapa, "Gerador");
  return {
    org,
    admin,
    vendedor,
    oportunidade,
    empresa,
    demandas: [],
    mensagens: new Map(),
    valor: 0,
  };
}

const ctx = (m: Mundo) => ({ organizationId: m.org.id, actorUserId: m.vendedor.id });

async function criarDemanda(m: Mundo, jaEntregue = false) {
  const ref = `G-${randomUUID()}`;
  const n = m.demandas.length + 1;
  const { id } = await getMigratorDb()
    .insertInto("presales_demands")
    .values({
      organization_id: m.org.id,
      opportunity_id: m.oportunidade,
      demand_ref: ref,
      sequence: n,
      idempotency_key: `gerador-${ref}`,
      envelope: JSON.stringify({ demand_ref: ref }),
      sheet: "{}",
      delivery_status: jaEntregue ? "entregue" : "pendente",
      sent_at: new Date().toISOString(),
      sent_by_user_id: m.vendedor.id,
    } as never)
    .returning("id")
    .executeTakeFirstOrThrow();
  m.demandas.push({ id, ref });
  if (jaEntregue) cmpcp.demandas.add(ref);
  else await entrega.demandaCriada(m.org.id, id);
}

async function editar(m: Mundo) {
  m.valor = (m.valor % 99) + 1;
  await atos.oportunidades.update(ctx(m), m.vendedor.email, m.oportunidade, {
    probability: m.valor,
  });
  for (const d of m.demandas) d.esperado = m.valor;
}

async function escrever(m: Mundo, demanda: Mundo["demandas"][number]) {
  const estado = await getMigratorDb()
    .selectFrom("presales_demands")
    .select("delivery_status")
    .where("id", "=", demanda.id)
    .executeTakeFirstOrThrow();
  // A tela só deixa escrever em demanda entregue.
  if (estado.delivery_status !== "entregue") return;
  const lista = m.mensagens.get(demanda.ref) ?? [];
  const texto = `mensagem ${lista.length + 1}`;
  await atos.mensagens.sendComercialMessage(ctx(m), m.vendedor.email, m.oportunidade, {
    body: texto,
    demandId: demanda.id,
    messageId: randomUUID(),
  });
  m.mensagens.set(demanda.ref, [...lista, texto]);
}

async function cancelar(m: Mundo, demanda: Mundo["demandas"][number]) {
  const estado = await getMigratorDb()
    .selectFrom("presales_demands")
    .select("delivery_status")
    .where("id", "=", demanda.id)
    .executeTakeFirstOrThrow();
  if (estado.delivery_status !== "entregue") return;
  const { id } = await atos.presales.pedirCancelamento(
    ctx(m),
    m.vendedor.email,
    demanda.id,
    "cliente desistiu do projeto",
  );
  await atos.presales
    .decidirCancelamento({ organizationId: m.org.id, actorUserId: m.admin.id }, m.admin.email, id, {
      aprovado: true,
    })
    .catch(() => undefined);
  m.cancelada = demanda.ref;
}

function conferir(m: Mundo, quando: string) {
  for (const d of m.demandas) {
    expect(cmpcp.demandas.has(d.ref), `${quando}: demanda não chegou`).toBe(true);
    const enviadas = m.mensagens.get(d.ref) ?? [];
    const aplicadas = cmpcp.mensagens.filter((x) => x.demanda === d.ref).map((x) => x.texto);
    expect(aplicadas, `${quando}: mensagens, uma vez e em ordem`).toEqual(enviadas);
    if (d.ref !== m.cancelada && d.esperado !== undefined) {
      expect(cmpcp.valor.get(d.ref), `${quando}: valor final é o do último ato`).toBe(d.esperado);
    }
  }
  if (m.cancelada) {
    expect(cmpcp.canceladas, `${quando}: cancelamento, uma vez`).toContain(m.cancelada);
  }
}

describe(`LOTE18: gerador de envios (${NOVO ? "fila única" : "código anterior"})`, () => {
  const mundos: Mundo[] = [];
  const mundo = async (nome: string) => {
    const m = await novoMundo(nome);
    mundos.push(m);
    return m;
  };

  beforeAll(async () => {
    servidor = novoCmpcp();
    await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
    process.env.PRESALES_BASE_URL = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
    conexaoDoLock = await createPool(process.env.MIGRATOR_DATABASE_URL!, 1).connect();
    await conexaoDoLock.query("select pg_advisory_lock($1)", [7144001]);
    await aplicarChaveDaLicenca(getAppDb(), {
      pair_key: "fleet_pair_TESTE_dddddddddddddddddddddddddddddddddddddddd",
      environment: "development",
    });
    const delivery = (await import(src("presales/delivery.ts"))) as {
      verificarParDoPresales(db: unknown): Promise<{ ok: boolean }>;
    };
    expect((await delivery.verificarParDoPresales(getAppDb())).ok).toBe(true);
    entrega = NOVO ? await entregaNova() : await entregaAntiga();

    const { DbModule } = await import("../../src/db/db.module.js");
    const { OpportunitiesModule } =
      await import("../../src/modules/opportunities/opportunities.module.js");
    const { OpportunitiesService } =
      await import("../../src/modules/opportunities/opportunities.service.js");
    const { PresalesService } = await import("../../src/modules/presales/presales.service.js");
    const { OpportunityMessagingModule } =
      await import("../../src/modules/opportunity-messaging/opportunity-messaging.module.js");
    const { OpportunityMessagingService } =
      await import("../../src/modules/opportunity-messaging/opportunity-messaging.service.js");
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
        OpportunityMessagingModule,
      ],
    }).compile();
    atos = {
      oportunidades: moduleRef.get(OpportunitiesService, { strict: false }) as never,
      presales: moduleRef.get(PresalesService, { strict: false }) as never,
      mensagens: moduleRef.get(OpportunityMessagingService, { strict: false }) as never,
    };
  }, 300_000);

  beforeEach(() => {
    zerar();
    decidir = semFalha;
    entrega.temporal(true);
  });

  afterAll(async () => {
    await entrega?.fim();
    await getAppDb().deleteFrom("platform_presales_pair").where("id", "=", "singleton").execute();
    await conexaoDoLock.query("select pg_advisory_unlock($1)", [7144001]);
    conexaoDoLock.release();
    for (const m of mundos) await deleteSyntheticOrg(m.org.id);
    servidor.closeAllConnections();
    await new Promise((ok) => servidor.close(ok));
    await closeTestDbConnections();
  }, 120_000);

  it("M1: a atualização velha não passa por cima da nova", async () => {
    const m = await mundo("gerador-m1");
    await criarDemanda(m, true);
    // A primeira não chega na primeira vez; a segunda chega, mas a resposta se perde (REV17 M1).
    const vistas = new Set<number>();
    decidir = (metodo, _url, corpo) => {
      const p = (corpo.opportunity as { probability?: number } | undefined)?.probability;
      if (metodo !== "PATCH" || p === undefined || vistas.has(p)) return "nenhuma";
      vistas.add(p);
      return p === 1 ? "503" : "resposta-perdida";
    };
    await editar(m);
    await entrega.andar();
    await editar(m);
    await entrega.andar();
    await entrega.assentar(m.org.id, true);
    conferir(m, "M1");
  }, 120_000);

  it("M2: um item preso não segura os outros", async () => {
    const m = await mundo("gerador-m2");
    await criarDemanda(m, true);
    await criarDemanda(m, true);
    const presa = m.demandas[0]!.ref;
    decidir = () => "fora";
    await editar(m);
    // Queda longa; depois o CMPCP volta, menos para uma das demandas.
    await entrega.assentar(m.org.id, false);
    decidir = (_metodo, url) => (url.includes(presa) ? "503" : "nenhuma");
    await entrega.assentar(m.org.id, true);
    expect(cmpcp.valor.get(m.demandas[1]!.ref), "a outra demanda chegou").toBe(m.valor);
  }, 120_000);

  it("M3: Temporal fora entre gravar e disparar não perde nenhuma demanda", async () => {
    const m = await mundo("gerador-m3");
    await criarDemanda(m, true);
    await criarDemanda(m, true);
    entrega.temporal(false);
    await editar(m);
    entrega.temporal(true);
    await entrega.assentar(m.org.id, true);
    conferir(m, "M3");
  }, 120_000);

  it("M4: o reenvio não depende do CMSaaS", async () => {
    const m = await mundo("gerador-m4");
    await criarDemanda(m, true);
    decidir = () => "fora";
    await editar(m);
    await entrega.assentar(m.org.id, false);
    decidir = semFalha;
    await entrega.assentar(m.org.id, false);
    conferir(m, "M4");
  }, 120_000);

  it.each([11, 22, 33, 44, 55, 66, 77, 88])(
    "semente %i: cada ato uma vez, estado final igual ao último, nada preso",
    async (semente) => {
      const r = sorteio(semente);
      const m = await mundo(`gerador-${semente}`);
      await criarDemanda(m, true);
      const caos = (): Falha => {
        const x = r();
        return x < 0.55 ? "nenhuma" : x < 0.7 ? "503" : x < 0.85 ? "resposta-perdida" : "fora";
      };
      let cmpcpFora = false;
      decidir = () => (cmpcpFora ? "fora" : caos());
      const alguma = () => m.demandas[Math.floor(r() * m.demandas.length)]!;
      for (let passo = 0; passo < 14; passo++) {
        const x = r();
        if (x < 0.3) await editar(m);
        else if (x < 0.5) await escrever(m, alguma());
        else if (x < 0.57 && m.demandas.length < 3) await criarDemanda(m);
        else if (x < 0.64) cmpcpFora = !cmpcpFora;
        else if (x < 0.7) entrega.temporal(r() < 0.5);
        else if (x < 0.75 && NOVO) {
          // Worker caiu com o item na mão: a posse fica até vencer.
          await sql`update presales_update_sends set locked_until = now() + interval '3 minutes'
              where organization_id = ${m.org.id} and done_at is null`.execute(getMigratorDb());
        } else await entrega.andar();
      }
      await cancelar(m, alguma());
      entrega.temporal(true);
      decidir = semFalha;
      await entrega.assentar(m.org.id, r() < 0.5);
      conferir(m, `semente ${semente}`);
    },
    180_000,
  );
});
