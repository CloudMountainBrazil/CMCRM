import { fileURLToPath } from "node:url";
import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { slaSweepWorkflow } from "../src/workflows.js";

/**
 * Primeiro teste automatizado de `infra/temporal` (R11 na matriz de riscos — este pacote
 * nunca teve teste formal). `slaSweepWorkflow` (src/workflows.ts) foi escolhido por ser o
 * mais simples do catálogo (uma única activity, `retry: { maximumAttempts: 3 }`) e por já
 * ter uma garantia de durabilidade documentada no próprio comentário do código-fonte ("se
 * `runSlaSweep` falhar, o Temporal tenta de novo sozinho, sem try/catch manual") — esta
 * suíte prova essa garantia de verdade, não só lê o comentário.
 *
 * `TestWorkflowEnvironment.createTimeSkipping()` sobe um servidor Temporal efêmero real
 * (não mock) isolado do Temporal de dev (`cmcrm-prod-temporal`, porta 7233/namespace
 * `default`) — cada teste usa sua própria task queue, sem tocar em nada real.
 */
// Aponta para o .ts fonte, não um .js compilado — o bundler do @temporalio/worker usa
// esbuild internamente e resolve TypeScript direto (mesmo arquivo que o worker de produção
// usa via tsx, worker.ts: workflowsPath aponta pro .ts em dev, só produção usa dist/).
const workflowsPath = fileURLToPath(new URL("../src/workflows.ts", import.meta.url));

describe("slaSweepWorkflow: retry e falha real via Temporal (não mock)", () => {
  let env: TestWorkflowEnvironment;

  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createTimeSkipping();
    // 300s (era 120s): o binario do Temporal test server e baixado do zero a cada run (sem
    // cache no runner "quality", capacity:1 compartilhado entre produtos) — 120s estourava
    // sob contencao, sem nenhum erro de rede real (achado real na Fase 8, PR#21).
  }, 300_000);

  afterAll(async () => {
    await env?.teardown();
  });

  it("activity falha 2x e sucede na 3ª tentativa: workflow completa com o resultado real da 3ª chamada", async () => {
    let attempts = 0;
    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: "test-sla-sweep-retry-ok",
      workflowsPath,
      activities: {
        runSlaSweep: async () => {
          attempts += 1;
          if (attempts < 3) {
            throw new Error(`Postgres momentaneamente indisponível (tentativa ${attempts})`);
          }
          return { reassigned: 2, closed: 1 };
        },
      },
    });

    const result = await worker.runUntil(
      env.client.workflow.execute(slaSweepWorkflow, {
        workflowId: "test-sla-sweep-retry-ok",
        taskQueue: "test-sla-sweep-retry-ok",
      }),
    );

    expect(attempts).toBe(3);
    expect(result).toEqual({ reassigned: 2, closed: 1 });
  });

  it("activity falha sempre: esgota as 3 tentativas do retry policy real e falha visivelmente (nunca trava o worker, nunca tenta pra sempre)", async () => {
    let attempts = 0;
    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: "test-sla-sweep-retry-exhausted",
      workflowsPath,
      activities: {
        runSlaSweep: async () => {
          attempts += 1;
          throw new Error("falha permanente simulada");
        },
      },
    });

    await expect(
      worker.runUntil(
        env.client.workflow.execute(slaSweepWorkflow, {
          workflowId: "test-sla-sweep-retry-exhausted",
          taskQueue: "test-sla-sweep-retry-exhausted",
        }),
      ),
    ).rejects.toThrow();

    // retry.maximumAttempts: 3 (src/workflows.ts) — se um dia alguém mudar essa política sem
    // querer, este número muda e o teste quebra (é o objetivo: proteção de regressão real).
    expect(attempts).toBe(3);
  });

  it("execução com o MESMO workflowId enquanto a primeira ainda roda é rejeitada pelo Temporal (idempotência de disparo, nunca 2 sweeps concorrentes do mesmo ciclo)", async () => {
    let started = 0;
    const worker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: "test-sla-sweep-dedup",
      workflowsPath,
      activities: {
        runSlaSweep: async () => {
          started += 1;
          await new Promise((resolve) => setTimeout(resolve, 500));
          return { reassigned: 0, closed: 0 };
        },
      },
    });

    await worker.runUntil(async () => {
      const first = await env.client.workflow.start(slaSweepWorkflow, {
        workflowId: "test-sla-sweep-dedup-1",
        taskQueue: "test-sla-sweep-dedup",
      });
      await expect(
        env.client.workflow.start(slaSweepWorkflow, {
          workflowId: "test-sla-sweep-dedup-1",
          taskQueue: "test-sla-sweep-dedup",
        }),
      ).rejects.toThrow(/already started/i);
      await first.result();
    });

    expect(started).toBe(1);
  });
});
