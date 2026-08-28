import "dotenv/config";
import { readFileSync } from "node:fs";
import { createDb, createPool, withTenant } from "db";

/**
 * F7 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — prova por execução real,
 * ETAPA 3: o efeito DESTE lado, lido do banco.
 *
 * Lido do BANCO, e não da resposta HTTP que a etapa 2 já viu: uma porta pode responder 202 e não
 * gravar nada, e é exatamente esse o defeito que uma conferência pela própria resposta nunca pega.
 * Mesma disciplina das etapas 3 da F3, da F4, da F5 e da F6.
 *
 *   npx tsx scripts/cdc16-f7-conferir.ts
 */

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

const PONTE = process.env.PONTE_F7 ?? `${process.env.HOME}/cdc16-f7-ponte.json`;

async function main() {
  const ponte = JSON.parse(readFileSync(PONTE, "utf-8")) as {
    organizationId: string;
    refCiclo: string;
    demandIdCiclo: string;
    refPerdida: string;
    demandIdPerdida: string;
    gerente: { id: string; name: string };
  };
  const db = createDb(createPool(process.env.APP_DATABASE_URL || "", 5));
  const tenant = { organizationId: ponte.organizationId };
  linhas.push(`(ponte=${PONTE}, ciclo=${ponte.refCiclo})`);

  // ── 1. O cancelamento que nasceu AQUI (D18) ────────────────────────────────
  linhas.push("== 1. o cancelamento pedido, aprovado e confirmado, lido do banco ==");
  const pedidos = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_cancellations")
      .select([
        "id",
        "status",
        "approver_kind as approverKind",
        "approver_user_id as approverUserId",
        "decided_by_user_id as decidedBy",
        "outcome",
        "sent_at as sentAt",
        "send_error as sendError",
        "acknowledged_at as acknowledgedAt",
        "justification",
      ])
      .where("demand_id", "=", ponte.demandIdPerdida)
      .orderBy("created_at", "asc")
      .execute(),
  );
  checar(
    "os DOIS pedidos ficaram registrados: o recusado e o aprovado",
    pedidos.length === 2,
    `pedidos=${pedidos.length} status=${pedidos.map((p) => p.status).join(",")}`,
  );
  const recusado = pedidos.find((p) => p.status === "recusado");
  const aprovado = pedidos.find((p) => p.status === "aprovado");
  checar(
    "o recusado guarda o veredito e NUNCA foi mandado ao PreSales",
    Boolean(recusado) && recusado?.sentAt === null && recusado?.outcome === null,
    `sent_at=${recusado?.sentAt} outcome=${recusado?.outcome}`,
  );
  checar(
    "o aprovado nomeia o GERENTE DA EQUIPE como aprovador, e foi ele quem decidiu",
    aprovado?.approverKind === "team_manager" && aprovado?.decidedBy === ponte.gerente.id,
    `régua=${aprovado?.approverKind} decidiu=${aprovado?.decidedBy === ponte.gerente.id ? "o gerente" : aprovado?.decidedBy}`,
  );
  checar(
    "e ele foi entregue, com desfecho `cancelled` e sem erro",
    Boolean(aprovado?.sentAt) && aprovado?.outcome === "cancelled" && !aprovado?.sendError,
    `outcome=${aprovado?.outcome} erro=${aprovado?.sendError ?? "-"}`,
  );
  checar(
    "e CONFIRMADO pelo pré-vendas: `acknowledged_at` é o que separa 'aprovado' de 'acabou'",
    Boolean(aprovado?.acknowledgedAt),
    `acknowledged_at=${aprovado?.acknowledgedAt}`,
  );

  // ── 2. Os dois `cancellation_ack`, e a diferença entre eles ───────────────
  linhas.push("== 2. os dois cancellation_ack, e por que um tem ator e o outro não ==");
  const eventos = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_events")
      .select(["demand_id as demandId", "event", "is_milestone as isMilestone", "actor_name as actorName", "note", "occurred_at as occurredAt"])
      .where("demand_id", "in", [ponte.demandIdCiclo, ponte.demandIdPerdida])
      .where("event", "=", "cancellation_ack")
      .execute(),
  );
  const daFila = eventos.find((e) => e.demandId === ponte.demandIdPerdida);
  const doEncerramento = eventos.find((e) => e.demandId === ponte.demandIdCiclo);
  checar("os dois chegaram", eventos.length === 2, `eventos=${eventos.length}`);
  checar(
    "os dois entraram como MARCO — é o terceiro marco forte do §2.8, e o único que ninguém tinha visto sair",
    daFila?.isMilestone === true && doEncerramento?.isMilestone === true,
    `fila=${daFila?.isMilestone} encerramento=${doEncerramento?.isMilestone}`,
  );
  checar(
    "o da FILA vem SEM ator: ninguém do outro lado agiu, a porta executou o que este lado mandou",
    !daFila?.actorName,
    `ator=${daFila?.actorName ?? "(nenhum)"} nota=${(daFila?.note ?? "").slice(0, 50)}`,
  );
  checar(
    "o do ENCERRAMENTO vem COM ator: alguém de lá decidiu parar, e a timeline diz quem",
    Boolean(doEncerramento?.actorName),
    `ator=${doEncerramento?.actorName} nota=${(doEncerramento?.note ?? "").slice(0, 60)}`,
  );

  // ── 3. O ciclo das duas demandas ─────────────────────────────────────────
  linhas.push("== 3. o ciclo das duas demandas, e a atualização pós-envio ==");
  const demandas = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demands")
      .select(["id", "demand_ref as demandRef", "remote_status as remoteStatus", "remote_pending_updates as pendentes", "last_patch_at as lastPatchAt"])
      .where("id", "in", [ponte.demandIdCiclo, ponte.demandIdPerdida])
      .execute(),
  );
  const ciclo = demandas.find((d) => d.id === ponte.demandIdCiclo);
  const perdida = demandas.find((d) => d.id === ponte.demandIdPerdida);
  checar(
    "as duas terminaram em `cancelled` — por caminhos diferentes",
    ciclo?.remoteStatus === "cancelled" && perdida?.remoteStatus === "cancelled",
    `ciclo=${ciclo?.remoteStatus} perdida=${perdida?.remoteStatus}`,
  );
  checar(
    "a demanda do ciclo recebeu a atualização da PERDA (D29), e o CRM guardou quando",
    Boolean(ciclo?.lastPatchAt),
    `last_patch=${ciclo?.lastPatchAt}`,
  );
  checar(
    "a já cancelada NUNCA recebeu atualização: o CRM nem tentou, porque o ciclo dela era terminal",
    perdida?.lastPatchAt === null,
    `last_patch=${perdida?.lastPatchAt}`,
  );

  // ── 4. O aviso no sino ────────────────────────────────────────────────────
  linhas.push("== 4. o aviso ao vendedor e ao aprovador ==");
  const avisos = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("notifications")
      .select(["title", "user_id as userId", "source_table as sourceTable"])
      .where("source_table", "=", "presales_demand_cancellations")
      .execute(),
  );
  checar(
    "o pedido avisou o aprovador, e a decisão avisou quem pediu",
    avisos.length >= 3,
    `avisos=${avisos.length} títulos=${[...new Set(avisos.map((a) => a.title))].join(" | ")}`,
  );
  checar(
    "e ao menos um foi para o GERENTE, que é quem tinha de decidir",
    avisos.some((a) => a.userId === ponte.gerente.id),
    `gerente avisado=${avisos.some((a) => a.userId === ponte.gerente.id)}`,
  );

  await db.destroy();
}

main()
  .then(() => {
    console.log(linhas.join("\n"));
    console.log(`\n== F7 etapa 3 (CMCRM, lido do banco): ${passou} OK, ${falhou} FALHA ==`);
    process.exit(falhou === 0 ? 0 : 1);
  })
  .catch((err) => {
    console.log(linhas.join("\n"));
    console.error("\nERRO:", err);
    process.exit(2);
  });
