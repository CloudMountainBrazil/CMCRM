import "dotenv/config";
import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { createDb, createPool, withTenant } from "db";
import { E2E_TEST_PASSWORD } from "./helpers/test-credentials.js";

/**
 * Fase 7 (doc 10 §3) — Google Workspace/Microsoft 365 real (ADR 0008/0009). Credencial real
 * ausente em todo o ecossistema (reconfirmado nesta fase, mesmo protocolo das Fases 5/6): os
 * 2 primeiros critérios de validação da fase ("conectar uma conta real", "receber um e-mail
 * real") ficam bloqueados — não simulados (doc 00 §5 regra 7), apenas não exercitados aqui. O
 * 3º critério ("ver renovação sobreviver a um restart do worker") NÃO depende de nenhuma
 * credencial — é mecânica pura do Temporal (o servidor persiste o timer, não o worker) — e é
 * provado de ponta a ponta no segundo teste abaixo, com o worker de verdade morto e
 * reiniciado no meio do teste.
 */
const stamp = Date.now();
const apiBase = process.env.CMCRM_API_URL_BASE ?? "http://localhost:3000/api";
const temporalDir = fileURLToPath(new URL("../../infra/temporal", import.meta.url));

async function bootstrapOrg(request: import("@playwright/test").APIRequestContext, label: string) {
  const adminEmail = `admin@${label}-${stamp}.test`;
  const adminPassword = E2E_TEST_PASSWORD;
  const orgDisplayName = `${label} ${stamp}`;
  const response = await request.post(`${apiBase}/organizations/bootstrap`, {
    data: {
      admin: { nomeCompleto: `Admin ${label}`, email: adminEmail, senha: adminPassword },
      organization: { nomeExibicao: orgDisplayName, razaoSocial: `${orgDisplayName} Ltda`, cnpj: "55.666.777/0001-88", pais: "Brasil", fusoHorario: "America/Sao_Paulo", moeda: "BRL" },
      teams: [{ nome: "Equipe Base E2E" }],
    },
  });
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { organizationId: string };
  return { adminEmail, adminPassword, organizationId: body.organizationId };
}

test("Integrações mostra status real desconectado e erro real ao tentar conectar sem credencial", async ({ page, request }) => {
  const { adminEmail, adminPassword } = await bootstrapOrg(request, "fase7-integrations-e2e");

  await page.goto("/login");
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/realms\/cmcrm\/protocol\/openid-connect\/auth/);
  await page.locator("#username").fill(adminEmail);
  await page.locator("#kc-login").click();
  await page.locator("#password").fill(adminPassword);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/app$/);

  await page.goto("/app/admin/integrations");

  const googleCard = page.getByTestId("integration-google");
  const microsoftCard = page.getByTestId("integration-microsoft");
  await expect(googleCard).toContainText("Desconectado");
  await expect(microsoftCard).toContainText("Desconectado");

  // Chamada real ao backend (`POST /integrations/google/connect`) — sem
  // GOOGLE_OAUTH_CLIENT_ID/SECRET/REDIRECT_URI reais em `apps/api/.env`, o backend responde
  // 400 real (ADR 0008) e o frontend mostra a mensagem real, nunca finge sucesso nem navega
  // para lugar nenhum.
  await googleCard.getByRole("button", { name: "Conectar" }).click();
  await expect(googleCard).toContainText("GOOGLE_OAUTH_CLIENT_ID", { timeout: 10_000 });

  // Microsoft exige o Tenant ID antes do redirect (ADR 0009 §4.1) — diálogo real.
  await microsoftCard.getByRole("button", { name: "Conectar" }).click();
  await page.getByLabel("Tenant ID").fill("11111111-2222-3333-4444-555555555555");
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(microsoftCard).toContainText("MS_OAUTH_CLIENT_ID", { timeout: 10_000 });
});

test("renovação real de watch do Google sobrevive a um restart real do worker do Temporal", async ({ request }) => {
  const { organizationId } = await bootstrapOrg(request, "fase7-watch-restart-e2e");

  // Conexão 'conectado' inserida diretamente (mesmo padrão de backdate direto do Postgres já
  // usado em `sla-reassignment.spec.ts`, Fase 3, via o MESMO `withTenant()`/pool `cmcrm_app`
  // da aplicação, nunca um bypass de RLS): não há credencial real para percorrer o fluxo
  // OAuth completo, mas o mecanismo de renovação (workflow real do Temporal) é exatamente o
  // mesmo com ou sem token real por trás — o que este teste prova é a DURABILIDADE do timer,
  // não a chamada real à Gmail API (essa fica com o registro real de erro, ver abaixo).
  const db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  const connectionId = randomUUID();
  await withTenant(db, { organizationId }, async (trx) => {
    await trx
      .insertInto("integration_connections")
      .values({ id: connectionId, organization_id: organizationId, provider: "google", status: "conectado", account_email: `watch-restart-e2e-${stamp}@example.com` })
      .execute();
    await trx
      .insertInto("integration_watches")
      .values([
        { id: randomUUID(), organization_id: organizationId, connection_id: connectionId, resource: "gmail" },
        { id: randomUUID(), organization_id: organizationId, connection_id: connectionId, resource: "google_calendar" },
      ])
      .execute();
  });

  // Inicia o workflow real de renovação — próximo ciclo do Gmail agendado para ~12s à frente
  // (tempo viável em CI, mesmo espírito de antecipar um timer real já usado por
  // `trigger-sweep-now`, Fase 3).
  execFileSync("pnpm", ["start:google-watch-renewal", organizationId, connectionId, "12"], { cwd: temporalDir, stdio: "inherit" });

  // Achado real desta fase: a cmdline do processo do worker (via `tsx`) NÃO contém o caminho
  // do diretório do projeto (`ps`/`/proc/<pid>/cmdline` mostram só `node ... src/worker.ts`,
  // o cwd fica de fora) — um padrão de `pkill -f` como `infra-temporal/.*worker.ts` NUNCA
  // casa com nenhum processo real, o que faria este teste passar com o worker ANTIGO ainda
  // vivo (falso positivo, só descoberto rodando de verdade, não no typecheck). `pgrep -f
  // 'src/worker.ts'` captura o PID real antes de matar, para provar depois que o worker que
  // executou a renovação é um PROCESSO DIFERENTE, não apenas "algum worker" continuou de pé.
  function listWorkerPids(): string[] {
    try {
      return execFileSync("pgrep", ["-f", "src/worker.ts"]).toString().trim().split("\n").filter(Boolean);
    } catch {
      return []; // pgrep sai com status 1 quando não encontra nenhum processo — não é erro aqui.
    }
  }

  const pidsBefore = listWorkerPids();
  expect(pidsBefore.length, "esperava encontrar o processo real do worker de dev antes de matá-lo").toBeGreaterThan(0);

  // Mata de verdade TODOS os processos do worker (a árvore real é sh -> tsx/cli.mjs ->
  // node com preflight/loader — os 3 níveis têm `src/worker.ts` na própria cmdline) ANTES do
  // timer disparar. O timer de `sleep()` é persistido pelo SERVIDOR Temporal (Postgres do
  // Temporal), não pela memória do worker — é isso que sobrevive.
  execFileSync("pkill", ["-9", "-f", "src/worker.ts"]);

  await expect
    .poll(() => listWorkerPids().length, { message: "processo antigo do worker não terminou a tempo", timeout: 10_000 })
    .toBe(0);

  // Reinicia o worker de verdade — processo novo, mesmo comando de produção
  // (`pnpm worker`), destacado do processo do teste.
  const restarted = spawn("pnpm", ["worker"], { cwd: temporalDir, detached: true, stdio: "ignore" });
  restarted.unref();

  // Confirma via Postgres (nunca lendo stdout do worker) que a Activity de renovação rodou
  // DEPOIS do restart: sem credencial real, ela não consegue renovar de verdade, mas grava um
  // erro real e visível em `last_renewal_error` — é exatamente esse registro, ocorrendo só
  // depois do timer disparar num worker que só existe desde o restart, que prova a
  // sobrevivência.
  await expect
    .poll(
      async () => {
        return withTenant(db, { organizationId }, (trx) =>
          trx.selectFrom("integration_watches").select(["last_renewal_error as lastRenewalError"]).where("connection_id", "=", connectionId).where("resource", "=", "gmail").executeTakeFirst(),
        ).then((row) => row?.lastRenewalError ?? null);
      },
      { message: "renovação real via Temporal não rodou depois do restart do worker", timeout: 30_000 },
    )
    .not.toBeNull();

  // Prova final: o worker que executou a renovação é um PROCESSO DIFERENTE do original —
  // não apenas "algum worker" sobreviveu por outro motivo (ex. `pkill` ter falhado
  // silenciosamente de novo, mesmo achado real que motivou o `listWorkerPids()` acima).
  const pidsAfter = listWorkerPids();
  expect(pidsAfter.length, "worker novo não subiu depois do restart").toBeGreaterThan(0);
  expect(pidsAfter.some((pid) => pidsBefore.includes(pid)), "PID do worker depois do restart é o MESMO de antes — o processo antigo não morreu de verdade").toBe(false);

  await db.destroy();

  // Limpeza real de higiene (doc 12 Fase 16, achado real): este teste inicia um workflow de
  // "renovação para sempre" (`googleWatchRenewalWorkflow`) e, sem isto, ele ficava rodando
  // órfão indefinidamente contra uma conexão de teste sem credencial real — dezenas
  // acumuladas de execuções passadas, combinadas com um bug real de backoff (corrigido na
  // mesma fase), sobrecarregaram o host. Melhor esforço: não falha o teste se a limpeza
  // falhar, já que não faz parte do critério real de validação da renovação em si.
  try {
    execFileSync("pnpm", ["terminate-workflow", `google-watch-renewal-${connectionId}`], { cwd: temporalDir, stdio: "inherit" });
  } catch (err) {
    console.warn(`[integrations.spec.ts] não foi possível encerrar o workflow de teste (melhor esforço): ${err instanceof Error ? err.message : String(err)}`);
  }
});
