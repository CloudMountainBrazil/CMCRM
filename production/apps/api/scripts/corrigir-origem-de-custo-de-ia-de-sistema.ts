import "dotenv/config";
import { createDb, createPool, withScheduler, withTenant } from "db";

/**
 * f4-cmcrm-r6i (11/11/2026) — troca `ai_runs.pricing_source` de catalog para proxy nas
 * execuções de SISTEMA do worker (embeddings, edital, transcrição, briefing, OCR de CNPJ).
 *
 * ## Por que existe
 *
 * O worker gravava essas linhas com catalog embora o `cost_usd` já fosse o `billed_cost_usd` do
 * proxy do CMSaaS. O cartão de billing relê `ai_runs` e soma catalog em `ownKeyEstimated` E o
 * mesmo valor em `platformBilled` (contagem dupla, INT-008). O conserto do código só vale para
 * linhas novas; as antigas continuam dobrando no período vigente.
 *
 * ## Como se sabe que a chamada foi pelo proxy
 *
 * Desde o cdc14-fase4 (commit 009c1894, 24/08/2026) `opcoesDoGateway()` é o único caminho dessas
 * atividades e LANÇA sem a chave da instalação — não há credencial própria do cliente. Logo, toda
 * linha `agent_key like sistema:%` com `pricing_source = catalog` criada a partir dessa data
 * passou pelo proxy. Antes dela a chamada ia direto ao provedor e catalog era verdade: por isso
 * o corte por data (`--desde`, padrão 2026-08-24) em vez de trocar tudo.
 *
 * Só altera `pricing_source`. `cost_usd` já é o faturado e não muda.
 *
 * ## Uso (role da APLICAÇÃO, `APP_DATABASE_URL` do .env; a RLS recorta cada tenant)
 *
 *   # ensaio (padrão): conta e lista, não altera nada
 *   pnpm --filter api exec tsx scripts/corrigir-origem-de-custo-de-ia-de-sistema.ts
 *   # execução
 *   pnpm --filter api exec tsx scripts/corrigir-origem-de-custo-de-ia-de-sistema.ts --apply
 *
 * Idempotente: depois do --apply nenhuma linha casa mais com catalog e o ensaio devolve 0.
 * Não há migration.
 */

const DESDE_PADRAO = "2026-08-24";

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const idx = process.argv.indexOf("--desde");
  const desde = idx >= 0 ? process.argv[idx + 1] : DESDE_PADRAO;
  if (!desde || !/^\d{4}-\d{2}-\d{2}$/.test(desde))
    throw new Error("ABORTADO: --desde exige AAAA-MM-DD");
  console.log(
    apply ? "=== EXECUÇÃO (--apply) ===" : "=== ENSAIO (sem --apply, nada é alterado) ===",
  );
  console.log(`corte: created_at >= ${desde}`);

  const connectionString = process.env.APP_DATABASE_URL;
  if (!connectionString) throw new Error("ABORTADO: APP_DATABASE_URL ausente no ambiente");

  const db = createDb(createPool(connectionString, 1));
  try {
    // Única leitura cross-tenant: `organizations.id`. Todo o resto roda em `withTenant()`.
    const orgs = await withScheduler(db, (trx) =>
      trx.selectFrom("organizations").select("id").execute(),
    );

    let candidatas = 0;
    let custo = 0;
    for (const org of orgs) {
      await withTenant(db, { organizationId: org.id }, async (trx) => {
        const linhas = await trx
          .selectFrom("ai_runs")
          .select(["id", "agent_key", "cost_usd"])
          .where("agent_key", "like", "sistema:%")
          .where("pricing_source", "=", "catalog")
          .where("created_at", ">=", new Date(`${desde}T00:00:00Z`))
          .execute();
        for (const l of linhas) {
          console.log(`  ${l.id} ${l.agent_key} cost_usd=${l.cost_usd}`);
          candidatas += 1;
          custo += Number(l.cost_usd ?? 0);
        }
        if (apply && linhas.length > 0) {
          await trx
            .updateTable("ai_runs")
            .set({ pricing_source: "proxy" })
            .where(
              "id",
              "in",
              linhas.map((l) => l.id),
            )
            .where("pricing_source", "=", "catalog")
            .execute();
        }
      });
    }
    console.log(
      `organizações: ${orgs.length} | linhas catalog->proxy ${apply ? "trocadas" : "a trocar"}: ${candidatas} | custo coberto: US$ ${custo.toFixed(6)}`,
    );
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
