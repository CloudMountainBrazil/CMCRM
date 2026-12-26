import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { PrivacyTemporalClientService } from "../../src/modules/privacy/privacy-temporal-client.service.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPerson,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * Prova com Temporal, worker e banco de verdade (o worker é outro processo, derrubado com SIGKILL).
 * Fora da suíte: precisa de um servidor Temporal. PROVA_TEMPORAL=1 TEMPORAL_ADDRESS=host:porta.
 */
const NOME = "Maria Silva";
const PADRAO = `%${NOME}%`;
const migrator = getMigratorDb();
const orgs: string[] = [];
const workers: ChildProcess[] = [];
const livro = mkdtempSync(path.join(tmpdir(), "livro-2612-"));
const chave = randomBytes(32).toString("hex");
const temporalDir = fileURLToPath(new URL("../../../../infra/temporal", import.meta.url));

function subirWorker(): ChildProcess {
  const w = spawn(process.execPath, ["--import", "tsx", "src/worker.ts"], {
    cwd: temporalDir,
    detached: true,
    stdio: "ignore",
    env: { ...process.env, ERASURE_LEDGER_DIR: livro, ERASURE_LEDGER_HMAC_KEY: chave },
  });
  workers.push(w);
  return w;
}
const derrubar = (w: ChildProcess) => {
  try {
    process.kill(-w.pid!, "SIGKILL");
  } catch {
    /* já saiu */
  }
};

afterAll(async () => {
  workers.forEach(derrubar);
  rmSync(livro, { recursive: true, force: true });
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
}, 300_000);

const um = async <T>(q: Promise<{ rows: T[] }>) => (await q).rows[0]!;
const contar = async (org: string, trecho: string) =>
  Number(
    (
      await um(
        sql<{ n: string }>`select count(*)::text n from tasks
          where organization_id = ${org} and position(${trecho} in title) > 0`.execute(migrator),
      )
    ).n,
  );
const trabalho = (org: string) =>
  um(
    sql<{ status: string; feitos: number; n: number }>`
      select status, coalesce((state->>'feitos')::int, 0) feitos,
        (count(*) over ())::int n
      from erasure_text_jobs where organization_id = ${org}`.execute(migrator),
  );
const ate = async (cond: () => Promise<boolean>, prazo = 240_000) => {
  const fim = Date.now() + prazo;
  while (!(await cond())) {
    if (Date.now() > fim) throw new Error("prazo esgotado esperando o worker");
    await new Promise((r) => setTimeout(r, 25));
  }
};

describe.skipIf(!process.env.PROVA_TEMPORAL)("troca em segundo plano com Temporal real", () => {
  it.each([
    { n: 1001, queda: false },
    { n: 10_000, queda: true },
    { n: 40_000, queda: false },
  ])(
    "$n registros (worker derrubado: $queda)",
    async ({ n, queda }) => {
      const o = await createSyntheticOrg("prova2612");
      orgs.push(o.id);
      const pessoa = await createSyntheticPerson(o, NOME, []);
      await sql`insert into tasks (organization_id, title)
        select ${o.id}, 'Ligar para Maria Silva.' from generate_series(1, ${n}::int)`.execute(
        migrator,
      );
      let worker = subirWorker();
      const ctx = tenantOf(o);
      const temporal = new PrivacyTemporalClientService();
      const svc = new PrivacyService(getAppDb(), temporal);
      const pedido = await svc.createDataSubjectRequest(ctx, {
        kind: "esquecimento",
        subjectType: "pessoa",
        subjectId: pessoa,
      });
      // Worker de pé antes de cronometrar, como na instalação (a partida dele não é da requisição).
      await temporal.readErasureLedger(new Date());
      const desde = (await um(sql<{ t: Date }>`select clock_timestamp() t`.execute(migrator))).t;
      let t = Date.now();
      const resposta = await svc.executeForgetRequest(ctx, pedido.id);
      const requisicao = Date.now() - t;
      expect(resposta.status).toBe("pendente");

      t = Date.now();
      if (!queda) {
        // Pedido repetido com a troca andando: responde e não abre outro trabalho.
        const r0 = Date.now();
        await svc.executeForgetRequest(ctx, pedido.id);
        console.log(`PROVA ${n}: repetição ${Date.now() - r0} ms`);
        expect((await trabalho(o.id)).n).toBe(1);
      }
      if (queda) {
        await ate(async () => (await trabalho(o.id)).feitos > 0);
        derrubar(worker);
        await new Promise((r) => setTimeout(r, 2000));
        const meio = await trabalho(o.id);
        const trocados = await contar(o.id, "[removido]");
        console.log(`PROVA queda: ${trocados} de ${n} trocados, status ${meio.status}`);
        expect(meio.status).not.toBe("concluido");
        expect(trocados).toBeGreaterThan(0);
        expect(trocados).toBeLessThan(n);
        // Pedido repetido com o worker fora: não abre outro trabalho.
        // A repetição precisa do worker para a purga: dispara com ele fora e religa em seguida.
        const repetido = svc.executeForgetRequest(ctx, pedido.id);
        worker = subirWorker();
        await repetido;
        expect((await trabalho(o.id)).n).toBe(1);
      }
      await ate(async () => (await trabalho(o.id)).status === "concluido");
      const fundo = Date.now() - t;

      const [troca] = await svc.listarTrocas(ctx);
      expect(await contar(o.id, "[removido]")).toBe(n);
      expect(await contar(o.id, NOME)).toBe(0);
      expect(troca!.trocas).toContainEqual({ lugar: "Tarefas", vezes: n });
      expect(troca!.feitos).toBe(n);
      expect((await trabalho(o.id)).n).toBe(1);
      const nova = await um(
        sql<{ n: number }>`select count(*)::int n from audit_log
          where organization_id = ${o.id} and created_at >= ${desde}
            and changes::text ilike ${PADRAO}`.execute(migrator),
      );
      console.log(`PROVA ${n}: nome na trilha nova ${nova.n}`);
      expect(nova.n).toBe(0);
      const st = await um(
        sql<{ status: string }>`
          select status from data_subject_requests where id = ${pedido.id}`.execute(migrator),
      );
      expect(st.status).toBe("concluido");
      console.log(`PROVA ${n}: requisição ${requisicao} ms, fundo ${fundo} ms, trocados ${n}`);
      derrubar(worker);
      await temporal.onModuleDestroy();
    },
    600_000,
  );
});
