import "dotenv/config";
import { createDb, createPool, withScheduler, withTenant } from "db";
import {
  buildLatestProposalSummary,
  buildPresalesProposalSummary,
  PADRAO_RESUMO_CRU_DO_PRESALES,
  PADRAO_RESUMO_MOEDA_DUPLICADA,
} from "../src/modules/proposals/proposal-summary.js";

/**
 * CMCRM-F4-006 (QA F4, 11/11/2026) — refaz `opportunities.latest_proposal_summary` gravado com a
 * moeda duplicada ("Proposta v3 • Rascunho • BRL R$ 2.400,80").
 *
 * ## Por que existe
 *
 * O resumo é TEXTO GRAVADO, não recalculado na leitura: `ProposalsService` o escreve em
 * `opportunities` quando a proposta é criada, enviada ou muda de status. O conserto da F4-006
 * corrigiu o formatador, mas só vale para a próxima escrita — oportunidades cuja proposta não
 * mudou desde então continuam com o texto antigo.
 *
 * ## O que faz
 *
 * Só toca oportunidades cujo resumo casa com `PADRAO_RESUMO_MOEDA_DUPLICADA` (proposta do CRM)
 * ou com `PADRAO_RESUMO_CRU_DO_PRESALES` ("BRL 2400.80 • Pre-Sales", proposta do Pre-Sales, que
 * regrava com `buildPresalesProposalSummary`, mantendo a origem). Para cada uma, lê
 * a proposta da versão citada no próprio texto (mesma oportunidade) e regrava o resumo com
 * `buildLatestProposalSummary` — a MESMA função do serviço. Sem proposta correspondente, não
 * toca e avisa. Não altera nenhuma outra coluna.
 *
 * ## Uso (roda com a role da APLICAÇÃO, `APP_DATABASE_URL` do .env do app; a RLS recorta cada tenant)
 *
 *   # ensaio (padrão): conta e mostra o que mudaria, não altera nada
 *   pnpm --filter api exec tsx scripts/refazer-resumo-de-proposta.ts
 *   # execução
 *   pnpm --filter api exec tsx scripts/refazer-resumo-de-proposta.ts --apply
 *
 * Idempotente: depois do --apply o texto novo não casa mais com o padrão, e o ensaio seguinte
 * devolve 0. Não há migration.
 */

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  console.log(
    apply ? "=== EXECUÇÃO (--apply) ===" : "=== ENSAIO (sem --apply, nada é alterado) ===",
  );

  const connectionString = process.env.APP_DATABASE_URL;
  if (!connectionString) throw new Error("ABORTADO: APP_DATABASE_URL ausente no ambiente");

  const db = createDb(createPool(connectionString, 1));
  try {
    // Única leitura cross-tenant: `organizations.id`. Todo o resto roda em `withTenant()`.
    const orgs = await withScheduler(db, (trx) =>
      trx.selectFrom("organizations").select("id").execute(),
    );

    let candidatos = 0;
    let refeitos = 0;
    let semProposta = 0;

    for (const org of orgs) {
      await withTenant(db, { organizationId: org.id }, async (trx) => {
        const linhas = await trx
          .selectFrom("opportunities")
          .select(["id", "latest_proposal_summary"])
          .where("latest_proposal_summary", "like", "Proposta v%")
          .execute();

        for (const linha of linhas) {
          const antigo = linha.latest_proposal_summary ?? "";
          const crudoDoPresales = PADRAO_RESUMO_CRU_DO_PRESALES.exec(antigo);
          const casou = crudoDoPresales ?? PADRAO_RESUMO_MOEDA_DUPLICADA.exec(antigo);
          if (!casou) continue;
          candidatos += 1;

          const proposta = await trx
            .selectFrom("proposals")
            .select(["status", "currency", "total_value"])
            .where("opportunity_id", "=", linha.id)
            .where("version", "=", Number(casou[1]))
            .executeTakeFirst();
          if (!proposta) {
            semProposta += 1;
            console.log(`  [sem proposta] oportunidade ${linha.id}: v${casou[1]} não encontrada`);
            continue;
          }

          const montar = crudoDoPresales
            ? buildPresalesProposalSummary
            : buildLatestProposalSummary;
          const novo = montar(
            Number(casou[1]),
            proposta.status,
            proposta.currency,
            Number(proposta.total_value),
          );
          console.log(`  ${linha.id}\n    antes: ${antigo}\n    depois: ${novo}`);
          if (apply) {
            await trx
              .updateTable("opportunities")
              .set({ latest_proposal_summary: novo })
              .where("id", "=", linha.id)
              .execute();
          }
          refeitos += 1;
        }
      });
    }

    console.log(
      `organizações varridas: ${orgs.length} | com o padrão antigo: ${candidatos} | ` +
        `${apply ? "regravados" : "seriam regravados"}: ${refeitos} | sem proposta: ${semProposta}`,
    );
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
