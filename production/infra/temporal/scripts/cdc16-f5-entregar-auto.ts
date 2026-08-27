import "dotenv/config";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createDb, createPool, withTenant } from "db";
import { entregarDemanda } from "../src/presales/delivery.js";

/**
 * F5 do doc 16 — prova por execução real, ETAPA 1b: mais UMA demanda, entregue depois.
 *
 * Existe porque a distribuição automática (D16, política `automatico`) acontece no ATO DA
 * CHEGADA. Provar que ela funciona exige uma demanda entregue DEPOIS de a política ser ligada, e
 * quem entrega demanda é o CRM — não dá para o outro lado inventar uma.
 *
 * O caminho alternativo seria criar essa demanda pela porta de máquina de dentro do PreSales, com
 * a chave do par. Funcionaria, e mentiria por omissão: o CRM não conheceria essa demanda, o
 * `assigned` de volta receberia 404 e a metade que importa — o vendedor ver a demanda ser
 * assumida em dois segundos — não seria exercitada.
 */

const CALLBACK = `${process.env.CRM_PUBLIC_BASE_URL ?? "https://192.168.3.197:3000"}/api/external/presales/v1`;
const PONTE = process.env.PONTE_F5 ?? `${process.env.HOME}/cdc16-f5-ponte.json`;

async function main() {
  const url = process.env.APP_DATABASE_URL || "";
  const db = createDb(createPool(url, 5));
  const ponte = JSON.parse(readFileSync(PONTE, "utf-8"));
  const tenant = { organizationId: ponte.organizationId as string };

  const demandRef = `cmcrm-f5-automatica-${randomUUID()}`;
  const sentAt = new Date().toISOString();
  const sequencia = (ponte.demandas?.length ?? 0) + 1;

  const empresa = await withTenant(db, tenant, async (trx) =>
    trx.selectFrom("companies").select(["id", "name", "legal_name", "tax_id", "cnpj_root"]).where("id", "=", ponte.companyId).executeTakeFirstOrThrow(),
  );
  const oportunidade = await withTenant(db, tenant, async (trx) =>
    trx.selectFrom("opportunities").select(["id", "name"]).where("id", "=", ponte.opportunityId).executeTakeFirstOrThrow(),
  );

  const ficha = {
    title: `Demanda distribuída automaticamente (${demandRef.slice(-8)})`,
    vertical: "Serviços",
    description: "Demanda criada para provar a distribuição automática por menor carga (D40).",
    // Prazo LONGE: esta demanda não é a urgente do cenário — a urgência está na que a Ana segura,
    // e é ela que faz a régua da D40 escolher o Bruno.
    deadline: new Date(Date.now() + 45 * 86400_000).toISOString().slice(0, 10),
    proposal_validity_date: "2026-12-31",
    ai_orientation_mode: "Vendor-neutral" as const,
  };

  const envelope = {
    demand_ref: demandRef,
    sequence: sequencia,
    company: {
      crm_company_id: empresa.id,
      name: empresa.name,
      legal_name: empresa.legal_name,
      tax_id: empresa.tax_id,
      cnpj_root: empresa.cnpj_root,
    },
    opportunity: { crm_opportunity_id: oportunidade.id, name: oportunidade.name, currency: "BRL", value: 700_000 },
    sheet: ficha,
    objective: "Distribuição automática.",
    documents: [],
    sent_by: { crm_user_id: ponte.vendedorId, name: "Vendedor da prova F5" },
    sent_at: sentAt,
    crm_callback_base_url: CALLBACK,
  };

  const demanda = await withTenant(db, tenant, async (trx) =>
    trx
      .insertInto("presales_demands")
      .values({
        organization_id: tenant.organizationId,
        opportunity_id: oportunidade.id,
        company_id: empresa.id,
        demand_ref: demandRef,
        sequence: sequencia,
        idempotency_key: `cmcrm-demand-${demandRef}`,
        envelope: JSON.stringify(envelope),
        sheet: JSON.stringify(ficha),
        objective: "Distribuição automática.",
        delivery_status: "pendente",
        sent_by_user_id: ponte.vendedorId,
        sent_at: sentAt,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow(),
  );

  const entrega = await entregarDemanda(db, { organizationId: tenant.organizationId, demandId: demanda.id });
  const depois = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demands")
      .select(["remote_status", "remote_assigned_to", "remote_due_at"])
      .where("id", "=", demanda.id)
      .executeTakeFirstOrThrow(),
  );

  ponte.demandas = [...(ponte.demandas ?? []), { papel: "automatica", demandRef, demandId: demanda.id }];
  ponte.automatica = { demandRef, demandId: demanda.id };
  writeFileSync(PONTE, JSON.stringify(ponte, null, 2));

  const ok = entrega.ok && entrega.desfecho === "criada";
  console.log(`ETAPA 1b: entrega=${entrega.desfecho} status=${entrega.status} detalhe=${entrega.detalhe ?? "-"}`);
  // A RESPOSTA da criação já traz o efeito da distribuição: o outro lado assumiu antes de
  // responder, e é isso que a coluna do CRM guarda sem esperar evento nenhum.
  console.log(`  remote_status=${depois.remote_status} assumida_por=${depois.remote_assigned_to} due_at=${depois.remote_due_at}`);
  console.log(`  ref=${demandRef}`);
  await db.destroy();
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error("FALHOU:", err?.stack || err?.message || err);
  process.exit(1);
});
