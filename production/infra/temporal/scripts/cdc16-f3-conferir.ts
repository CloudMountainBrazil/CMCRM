import "dotenv/config";
import { readFileSync } from "node:fs";
import { createDb, createPool, withTenant } from "db";

/**
 * F3 do doc 16 — prova por execução real, ETAPA 3: o que o CRM guardou, e a limpeza.
 *
 * Roda depois da etapa 2 e olha para o resultado do lado de cá: a timeline montada pelos eventos
 * que o PreSales empurrou de verdade, o retrato do projeto, o ciclo da demanda e os avisos. O que
 * a etapa 2 provou foi a SAÍDA (o outro lado respondeu 202); o que esta prova é o EFEITO.
 *
 * No fim, apaga o cenário que a etapa 1 criou — empresa, oportunidade, documento e demandas.
 */

// Mesmo caminho que a etapa 1 escreve — no HOME, e nao em diretorio publico.
const PONTE = process.env.PONTE_F3 ?? `${process.env.HOME}/cdc16-f3-ponte.json`;
let passou = 0;
let falhou = 0;
const linhas: string[] = [];

function checar(rotulo: string, condicao: boolean, detalhe: string) {
  if (condicao) {
    passou++;
    linhas.push(`  OK   ${rotulo} — ${detalhe}`);
  } else {
    falhou++;
    linhas.push(`  FALHA ${rotulo} — ${detalhe}`);
  }
}

async function main() {
  const ponte = JSON.parse(readFileSync(PONTE, "utf-8")) as {
    organizationId: string;
    opportunityId: string;
    companyId: string;
    documentoId: string;
    vendedorId: string;
    demandas: Array<{ papel: string; demandRef: string; demandId: string }>;
  };
  const db = createDb(createPool(process.env.APP_DATABASE_URL || "", 5));
  const tenant = { organizationId: ponte.organizationId };
  const conclusao = ponte.demandas.find((d) => d.papel === "conclusao")!;
  const devolucao = ponte.demandas.find((d) => d.papel === "devolucao")!;

  // ─────────────────────────────────────────────── 1. o ciclo da demanda, movido de fora
  linhas.push("== 1. O ciclo da demanda no CRM foi movido pelos eventos do PreSales ==");
  const demandas = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demands")
      .select([
        "id",
        "demand_ref",
        "remote_status",
        "remote_assigned_to",
        "remote_assigned_at",
        "remote_project_id",
        "remote_returned_reason",
        "remote_state_at",
      ])
      .where(
        "id",
        "in",
        ponte.demandas.map((d) => d.demandId),
      )
      .execute(),
  );
  const daConclusao = demandas.find((d) => d.id === conclusao.demandId);
  const daDevolucao = demandas.find((d) => d.id === devolucao.demandId);

  checar(
    "a demanda concluída está em `completed`",
    daConclusao?.remote_status === "completed",
    `remote_status=${daConclusao?.remote_status}`,
  );
  checar(
    "com quem assumiu, e o projeto do outro lado",
    !!daConclusao?.remote_assigned_to && !!daConclusao?.remote_project_id,
    `assumiu=${daConclusao?.remote_assigned_to} projeto=${daConclusao?.remote_project_id}`,
  );
  checar(
    "a demanda devolvida está em `returned`, com o motivo",
    daDevolucao?.remote_status === "returned" && !!daDevolucao?.remote_returned_reason,
    `remote_status=${daDevolucao?.remote_status} motivo=${String(daDevolucao?.remote_returned_reason).slice(0, 50)}...`,
  );

  // ─────────────────────────────────────────────── 2. a timeline
  linhas.push("== 2. A timeline detalhada (D30) ==");
  const eventos = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_events")
      .select([
        "demand_id",
        "event",
        "is_milestone",
        "actor_name",
        "reason",
        "occurred_at",
        "received_at",
        "elapsed_since_sent_seconds",
      ])
      .where(
        "demand_id",
        "in",
        ponte.demandas.map((d) => d.demandId),
      )
      .orderBy("occurred_at", "asc")
      .execute(),
  );
  const daConclusaoEventos = eventos.filter((e) => e.demand_id === conclusao.demandId);
  checar(
    "a demanda concluída tem a história inteira, na ordem do fato",
    daConclusaoEventos.map((e) => e.event).join(",") === "assigned,in_analysis,completed",
    `ordem=${daConclusaoEventos.map((e) => e.event).join(" → ")}`,
  );
  checar(
    "todos os três são marcos, e todos têm autor",
    daConclusaoEventos.every((e) => e.is_milestone) && daConclusaoEventos.every((e) => !!e.actor_name),
    `marcos=${daConclusaoEventos.filter((e) => e.is_milestone).length}/${daConclusaoEventos.length} autores=${daConclusaoEventos.map((e) => e.actor_name).join(", ")}`,
  );
  checar(
    "a medição de tempo de resposta veio do outro lado (D20)",
    daConclusaoEventos.some((e) => typeof e.elapsed_since_sent_seconds === "number"),
    `since_sent=${daConclusaoEventos.map((e) => e.elapsed_since_sent_seconds).join(",")}`,
  );
  const devolvido = eventos.find((e) => e.demand_id === devolucao.demandId && e.event === "returned");
  checar(
    "a devolução chegou com o motivo escrito",
    !!devolvido?.reason,
    `motivo=${String(devolvido?.reason).slice(0, 60)}...`,
  );

  // ─────────────────────────────────────────────── 3. o retrato do projeto
  linhas.push("== 3. O retrato do projeto vinculado (D25) ==");
  const retrato = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_project_state")
      .selectAll()
      .where("demand_id", "=", conclusao.demandId)
      .executeTakeFirst(),
  );
  checar(
    "o retrato do projeto chegou e é o do projeto real",
    !!retrato && retrato.presales_project_id === daConclusao?.remote_project_id,
    `projeto=${retrato?.presales_project_id} status=${retrato?.status} dono=${retrato?.owner_name}`,
  );
  checar(
    "e ele acompanhou o projeto até o fim",
    retrato?.status === "completed",
    `status=${retrato?.status}`,
  );

  // ─────────────────────────────────────────────── 4. os avisos
  linhas.push("== 4. Os avisos dentro do CRM (D30) ==");
  const avisos = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("notifications")
      .select(["user_id", "title", "body", "route"])
      .where("source_table", "=", "presales_demands")
      .where(
        "source_id",
        "in",
        ponte.demandas.map((d) => d.demandId),
      )
      .execute(),
  );
  checar(
    "cada marco virou um aviso para o vendedor que enviou",
    avisos.length >= 4 && avisos.every((a) => a.user_id === ponte.vendedorId),
    `avisos=${avisos.length} todos_do_vendedor=${avisos.every((a) => a.user_id === ponte.vendedorId)}`,
  );
  checar(
    "e o aviso da devolução carrega o motivo no corpo",
    avisos.some((a) => a.title.includes("devolveu") && !!a.body),
    `títulos=${avisos.map((a) => a.title.slice(0, 28)).join(" | ")}`,
  );

  // O e-mail do marco forte é provado em `apps/api/scripts/cdc16-f3-prova-email.ts`: o serviço
  // é do NestJS e usa decoradores de parâmetro, que o esbuild do worker não transforma — importá-lo
  // aqui quebra em tempo de carga, e não em tempo de teste.

  // ─────────────────────────────────────────────── 6. limpeza
  linhas.push("== 6. Limpeza: o cenário da prova sai do banco ==");
  const antes = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demands")
      .select(({ fn }) => fn.countAll<string>().as("n"))
      .executeTakeFirstOrThrow(),
  );
  await withTenant(db, tenant, async (trx) => {
    const ids = ponte.demandas.map((d) => d.demandId);
    await trx.deleteFrom("notifications").where("source_id", "in", ids).execute();
    await trx.deleteFrom("presales_demand_events").where("demand_id", "in", ids).execute();
    await trx.deleteFrom("presales_demand_project_state").where("demand_id", "in", ids).execute();
    await trx.deleteFrom("presales_demand_documents").where("demand_id", "in", ids).execute();
    await trx.deleteFrom("presales_inbound_idempotency").execute();
    await trx.deleteFrom("presales_demands").where("id", "in", ids).execute();
    await trx.deleteFrom("document_chunks").where("document_id", "=", ponte.documentoId).execute();
    await trx.deleteFrom("documents").where("id", "=", ponte.documentoId).execute();
    await trx.deleteFrom("opportunities").where("id", "=", ponte.opportunityId).execute();
    await trx.deleteFrom("companies").where("id", "=", ponte.companyId).execute();
    // O usuário dedicado sai junto: ele existe só para ser o destinatário dos avisos da prova.
    await trx.deleteFrom("users").where("email", "=", "prova-cdc16-f3@local.invalid").execute();
  });
  const depois = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demands")
      .select(({ fn }) => fn.countAll<string>().as("n"))
      .executeTakeFirstOrThrow(),
  );
  checar(
    "as três demandas da prova saíram, e as demais ficaram",
    Number(antes.n) - Number(depois.n) === 3,
    `antes=${antes.n} depois=${depois.n}`,
  );

  console.log(linhas.join("\n"));
  console.log(`\nETAPA 3: ${passou} passaram, ${falhou} falharam.`);
  await db.destroy();
  process.exit(falhou === 0 ? 0 : 1);
}

main().catch((err) => {
  console.log(linhas.join("\n"));
  console.error("FALHOU:", err?.stack || err?.message || err);
  process.exit(1);
});
