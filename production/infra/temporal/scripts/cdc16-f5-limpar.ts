import "dotenv/config";
import { createDb, createPool } from "db";

/**
 * Limpeza do cenário da prova da F5, do lado do CMCRM.
 *
 * Por PREFIXO do `demand_ref`, e não pela ponte: a prova da F5 rodou mais de uma vez enquanto os
 * defeitos que ela pegou eram corrigidos, e cada execução criou um cenário próprio. A ponte
 * aponta só para o último; o prefixo pega todos. Nunca por data — a fila tem demandas de outra
 * origem, e apagar "tudo de hoje" levaria junto trabalho de outra pessoa.
 *
 * Roda com o papel do MIGRADOR, e não com o da aplicação: `opportunity_value_trail` é append-only
 * por desenho (a 0076 concede só `select, insert` a `cmcrm_app`), e é exatamente isso que se quer
 * que aconteça com qualquer código de produto que tente apagar uma linha da trilha.
 */
const PREFIXO = process.env.PREFIXO_F5 ?? "cmcrm-f5-";
const url = process.env.MIGRATOR_DATABASE_URL;
if (!url) throw new Error("MIGRATOR_DATABASE_URL ausente");
const db = createDb(createPool(url, 5));

const demandas = await db
  .selectFrom("presales_demands")
  .select(["id", "demand_ref", "opportunity_id", "company_id"])
  .where("demand_ref", "like", `${PREFIXO}%`)
  .execute();
console.log(`demandas da prova encontradas: ${demandas.length}`);

for (const d of demandas) {
  await db.deleteFrom("presales_proposal_provenance").where("demand_id", "=", d.id).execute();
  await db.deleteFrom("presales_demand_events").where("demand_id", "=", d.id).execute();
  await db.deleteFrom("presales_demand_project_state").where("demand_id", "=", d.id).execute();
  await db.deleteFrom("presales_demand_documents").where("demand_id", "=", d.id).execute();
  await db.deleteFrom("notifications").where("source_id", "=", d.id).execute();
  await db.deleteFrom("presales_demands").where("id", "=", d.id).execute();
}

const oportunidades = [...new Set(demandas.map((d) => d.opportunity_id).filter(Boolean))] as string[];
const empresas = [...new Set(demandas.map((d) => d.company_id).filter(Boolean))] as string[];

for (const opp of oportunidades) {
  await db.deleteFrom("opportunity_value_trail").where("opportunity_id", "=", opp).execute();
  const props = await db.selectFrom("proposals").select("id").where("opportunity_id", "=", opp).execute();
  for (const p of props) {
    await db.deleteFrom("proposal_items").where("proposal_id", "=", p.id).execute();
    await db.deleteFrom("proposals").where("id", "=", p.id).execute();
  }
  await db.deleteFrom("opportunities").where("id", "=", opp).execute();
}
for (const empresa of empresas) {
  await db.deleteFrom("companies").where("id", "=", empresa).execute();
}

// O usuário dedicado, com e-mail em `.invalid` (RFC 2606, que nunca resolve).
const removidos = await db
  .deleteFrom("users")
  .where("email", "=", "prova-cdc16-f5@local.invalid")
  .executeTakeFirst();

console.log(
  `cenário removido: ${demandas.length} demandas, ${oportunidades.length} oportunidades, ${empresas.length} empresas, ${Number(removidos.numDeletedRows ?? 0)} usuário(s)`,
);
await db.destroy();
