import "dotenv/config";
import { readFileSync } from "node:fs";
import { createDb, createPool, withScheduler, withTenant } from "db";

/**
 * F6 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — prova por execução real,
 * ETAPA 3: o EFEITO deste lado, lido do BANCO e não da resposta HTTP.
 *
 * A etapa 2 rodou no host do PreSales e afirmou o que a resposta HTTP dizia. Esta lê o que ficou
 * gravado aqui — que é a única forma de saber se o outro lado escreveu no lugar certo. É a mesma
 * divisão que a F3, a F4 e a F5 usaram.
 */

const PONTE = process.env.PONTE_F6 ?? `${process.env.HOME}/cdc16-f6-ponte.json`;
const PREFIXO_PRESALES = "prova-cdc16-f6-";

let passou = 0;
let falhou = 0;
const linhas: string[] = [];

function checar(rotulo: string, condicao: boolean, detalhe: string) {
  if (condicao) {
    passou++;
    linhas.push(`  OK    ${rotulo} — ${detalhe}`);
  } else {
    falhou++;
    linhas.push(`  FALHA ${rotulo} — ${detalhe}`);
  }
}

async function main() {
  const url = process.env.APP_DATABASE_URL || "";
  const db = createDb(createPool(url, 5));
  const ponte = JSON.parse(readFileSync(PONTE, "utf-8")) as { organizationId: string; prefixo: string };
  const tenant = { organizationId: ponte.organizationId };
  linhas.push(`(org=${ponte.organizationId})`);

  // ── 1. o que o caminho secundário criou aqui
  linhas.push("== 1. O que o pré-vendas criou deste lado ==");
  const criadas = await withTenant(db, tenant, (trx) =>
    trx
      .selectFrom("opportunities")
      .leftJoin("companies", "companies.id", "opportunities.company_id")
      .select([
        "opportunities.id as id",
        "opportunities.name as name",
        "opportunities.owner_user_id as ownerUserId",
        "opportunities.origin as origin",
        "opportunities.status as status",
        "companies.name as companyName",
        "companies.origin as companyOrigin",
      ])
      .where("opportunities.origin", "=", "presales")
      .where("opportunities.name", "like", `${PREFIXO_PRESALES}%`)
      .execute(),
  );
  checar(
    "as oportunidades do caminho secundário existem, com origem `presales`",
    criadas.length >= 2,
    `n=${criadas.length} nomes=${criadas.map((o) => o.name).join(" | ")}`,
  );
  checar(
    "todas nasceram SEM DONO — a empresa criada pelo pré-vendas não tem responsável (D13)",
    criadas.every((o) => o.ownerUserId === null),
    `donos=${criadas.map((o) => String(o.ownerUserId)).join(",")}`,
  );
  checar(
    "e a empresa delas também nasceu com origem `presales`",
    criadas.every((o) => o.companyOrigin === "presales"),
    `origens=${criadas.map((o) => String(o.companyOrigin)).join(",")}`,
  );

  // ── 2. a fila de sem dono
  linhas.push("== 2. A fila de oportunidades sem dono ==");
  const naFila = await withTenant(db, tenant, (trx) =>
    trx
      .selectFrom("opportunities")
      .select(["id", "name"])
      .where("owner_user_id", "is", null)
      .where("status", "=", "aberta")
      .execute(),
  );
  checar(
    "elas aparecem na fila — sem isto, `sem dono` seria uma oportunidade perdida no banco",
    criadas.every((o) => naFila.some((f) => f.id === o.id)),
    `fila=${naFila.length} das quais desta prova=${criadas.filter((o) => naFila.some((f) => f.id === o.id)).length}`,
  );

  // ── 3. a demanda espelho recebeu o retorno
  linhas.push("== 3. O retorno chegou pela demanda espelho ==");
  const espelhos = await withTenant(db, tenant, (trx) =>
    trx
      .selectFrom("presales_demands")
      .select([
        "id",
        "demand_ref as demandRef",
        "source",
        "delivery_status as deliveryStatus",
        "remote_status as remoteStatus",
        "remote_project_id as remoteProjectId",
        "sent_by_user_id as sentByUserId",
      ])
      .where("source", "=", "presales")
      .execute(),
  );
  checar(
    "as demandas espelho estão marcadas como tais, e sem entrega nenhuma a fazer",
    espelhos.length >= 2 &&
      espelhos.every((d) => d.deliveryStatus === "espelho" && d.sentByUserId === null),
    `n=${espelhos.length} entregas=${[...new Set(espelhos.map((d) => d.deliveryStatus))].join(",")}`,
  );
  const concluida = espelhos.find((d) => d.remoteStatus === "completed");
  checar(
    "uma delas percorreu o ciclo até `completed`, empurrada do PreSales pela rede",
    Boolean(concluida),
    `estados=${espelhos.map((d) => d.remoteStatus).join(",")}`,
  );
  if (concluida) {
    const eventos = await withTenant(db, tenant, (trx) =>
      trx
        .selectFrom("presales_demand_events")
        .select(["event", "occurred_at as occurredAt", "actor_name as actorName", "is_milestone as isMilestone"])
        .where("demand_id", "=", concluida.id)
        .orderBy("occurred_at", "asc")
        .execute(),
    );
    checar(
      "e o marco entrou na timeline da oportunidade, com autor e o instante do FATO",
      eventos.some((e) => e.event === "completed" && Boolean(e.actorName)),
      `eventos=${eventos.map((e) => `${e.event}(${e.actorName ?? "sem autor"})`).join(" ")}`,
    );
  }

  // ── 4. o dedup por CNPJ não deixou duas empresas
  linhas.push("== 4. O dedup por CNPJ ==");
  const porCnpj = await withTenant(db, tenant, (trx) =>
    trx
      .selectFrom("companies")
      .select(["id", "name", "tax_id as taxId"])
      .where("origin", "=", "presales")
      .where("name", "like", `${PREFIXO_PRESALES}%`)
      .execute(),
  );
  const agrupadas = new Map<string, number>();
  for (const c of porCnpj) {
    const d = (c.taxId ?? "").replace(/\D/g, "");
    if (d.length === 14) agrupadas.set(d, (agrupadas.get(d) ?? 0) + 1);
  }
  checar(
    "nenhum CNPJ tem duas empresas — a chave natural fez o dedup que a chave de mensagem não faria",
    [...agrupadas.values()].every((n) => n === 1),
    `cnpjs=${[...agrupadas.entries()].map(([k, v]) => `${k}:${v}`).join(" ")}`,
  );

  // ── 5. nada vazou para fora da organização
  linhas.push("== 5. Nada foi escrito fora da organização declarada ==");
  const foraDaOrg = await withScheduler(db, (trx) =>
    trx
      .selectFrom("companies")
      .select(["id", "organization_id as organizationId", "name"])
      .where("name", "like", `${PREFIXO_PRESALES}%`)
      .where("organization_id", "!=", ponte.organizationId)
      .execute(),
  );
  checar(
    "nenhuma empresa da prova nasceu em outra organização desta instalação",
    foraDaOrg.length === 0,
    `fora=${foraDaOrg.length}`,
  );

  await db.destroy();
}

main()
  .then(() => {
    console.log(linhas.join("\n"));
    console.log(`\n== F6 etapa 3: ${passou} OK, ${falhou} FALHA ==`);
    process.exit(falhou === 0 ? 0 : 1);
  })
  .catch((err) => {
    console.log(linhas.join("\n"));
    console.error("\nERRO:", err);
    process.exit(2);
  });
