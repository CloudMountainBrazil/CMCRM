import "dotenv/config";
import { readFileSync } from "node:fs";
import { createDb, createPool } from "db";

/**
 * Limpeza do cenário da prova da F4.
 *
 * Roda com o papel do MIGRADOR, e não com o da aplicação, por um motivo que é o próprio desenho:
 * `opportunity_value_trail` é append-only — a migration 0076 não cria policy de update nem de
 * delete e concede só `select, insert` a `cmcrm_app`. Uma limpeza que passasse pelo papel da
 * aplicação encontraria "permission denied", que é exatamente o que se quer que aconteça com
 * qualquer código de produto que tente apagar uma linha da trilha.
 */
const arquivoDaPonte = process.argv[2];
if (!arquivoDaPonte) throw new Error("uso: cdc16-f4-limpar.ts <arquivo-da-ponte.json>");
const ponte = JSON.parse(readFileSync(arquivoDaPonte, "utf-8"));
const url = process.env.MIGRATOR_DATABASE_URL;
if (!url) throw new Error("MIGRATOR_DATABASE_URL ausente");
const db = createDb(createPool(url, 5));

const ids = (ponte.demandas ?? []).map((d: { demandId: string }) => d.demandId);
for (const id of ids) {
  await db.deleteFrom("presales_proposal_provenance").where("demand_id", "=", id).execute();
  await db.deleteFrom("presales_demand_events").where("demand_id", "=", id).execute();
  await db.deleteFrom("presales_demand_project_state").where("demand_id", "=", id).execute();
  await db.deleteFrom("presales_demand_documents").where("demand_id", "=", id).execute();
  await db.deleteFrom("notifications").where("source_id", "=", id).execute();
  await db.deleteFrom("presales_demands").where("id", "=", id).execute();
}
await db
  .deleteFrom("opportunity_value_trail")
  .where("opportunity_id", "=", ponte.opportunityId)
  .execute();
const props = await db
  .selectFrom("proposals")
  .select("id")
  .where("opportunity_id", "=", ponte.opportunityId)
  .execute();
for (const p of props) {
  await db.deleteFrom("proposal_items").where("proposal_id", "=", p.id).execute();
  await db.deleteFrom("proposals").where("id", "=", p.id).execute();
}
await db.deleteFrom("opportunities").where("id", "=", ponte.opportunityId).execute();
await db.deleteFrom("companies").where("id", "=", ponte.companyId).execute();
if (ponte.produtoId) await db.deleteFrom("products").where("id", "=", ponte.produtoId).execute();
if (ponte.vendedorId) await db.deleteFrom("users").where("id", "=", ponte.vendedorId).execute();
console.log(`cenário removido: ${ids.length} demandas, ${props.length} propostas`);
await db.destroy();
