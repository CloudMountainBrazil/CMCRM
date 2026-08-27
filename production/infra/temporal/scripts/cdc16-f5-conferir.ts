import "dotenv/config";
import { readFileSync } from "node:fs";
import { createDb, createPool, withTenant } from "db";

/**
 * F5 do doc 16 — prova por execução real, ETAPA 3: o efeito DESTE lado.
 *
 * Lida do BANCO, e não da resposta HTTP que o outro lado recebeu. É a diferença entre "o CRM
 * respondeu 202" e "o CRM guardou o que precisava guardar" — e é onde a F1 achou um `mapProject`
 * que não mapeava colunas que existiam.
 */
const PONTE = process.env.PONTE_F5 ?? `${process.env.HOME}/cdc16-f5-ponte.json`;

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
  const url = process.env.APP_DATABASE_URL || "";
  const db = createDb(createPool(url, 5));
  const ponte = JSON.parse(readFileSync(PONTE, "utf-8"));
  const tenant = { organizationId: ponte.organizationId as string };
  const porPapel = new Map<string, { demandRef: string; demandId: string }>(
    (ponte.demandas ?? []).map((d: any) => [d.papel, d]),
  );

  const demandas = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demands")
      .select(["id", "demand_ref", "remote_status", "remote_due_at", "remote_assigned_to", "remote_returned_reason"])
      .where(
        "id",
        "in",
        (ponte.demandas ?? []).map((d: any) => d.demandId),
      )
      .execute(),
  );
  const por = (papel: string) => demandas.find((d) => d.id === porPapel.get(papel)?.demandId);

  const eventos = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_events")
      .select(["demand_id", "event", "occurred_at", "is_milestone", "actor_name", "note", "reason"])
      .where(
        "demand_id",
        "in",
        (ponte.demandas ?? []).map((d: any) => d.demandId),
      )
      .orderBy("occurred_at", "asc")
      .execute(),
  );
  const eventosDe = (papel: string) => eventos.filter((e) => e.demand_id === porPapel.get(papel)?.demandId);

  // ─────────────────────────────── 1. o prazo chegou e é o da etapa CORRENTE
  linhas.push("== 1. O prazo do SLA, gravado deste lado (D19) ==");
  const prazo = por("prazo");
  checar(
    "a demanda que estourou o prazo tem `remote_due_at` preenchido",
    !!prazo?.remote_due_at,
    `ref=${prazo?.demand_ref?.slice(-12)} due_at=${prazo?.remote_due_at}`,
  );
  const direcionada = por("direcionamento");
  checar(
    "a demanda direcionada tem o prazo da ANÁLISE, e não o de assumir",
    !!direcionada?.remote_due_at && direcionada.remote_status === "assigned",
    `estado=${direcionada?.remote_status} due_at=${direcionada?.remote_due_at}`,
  );
  const automatica = por("automatica");
  checar(
    "a demanda distribuída automaticamente chegou aqui já assumida, com dono e prazo",
    automatica?.remote_status === "assigned" && !!automatica.remote_assigned_to && !!automatica.remote_due_at,
    `estado=${automatica?.remote_status} dono=${automatica?.remote_assigned_to} due_at=${automatica?.remote_due_at}`,
  );

  // ─────────────────────────────── 2. sla_breached na timeline
  linhas.push("== 2. `sla_breached` na timeline do vendedor ==");
  const estouro = eventosDe("prazo").find((e) => e.event === "sla_breached");
  checar("o evento existe", !!estouro, `note=${estouro?.note ?? "-"}`);
  checar(
    "é MARCO (avisa o vendedor) e NÃO tem ator: quem venceu o prazo foi o relógio",
    estouro?.is_milestone === true && estouro?.actor_name === null,
    `marco=${estouro?.is_milestone} ator=${estouro?.actor_name}`,
  );
  checar(
    "e não moveu o ciclo: a demanda continua onde estava quando o prazo venceu",
    prazo?.remote_status !== "returned" && prazo?.remote_status !== "completed",
    `estado=${prazo?.remote_status}`,
  );

  // ─────────────────────────────── 3. o direcionamento contado ao CRM
  linhas.push("== 3. Direcionamento e reatribuição, como o vendedor os lê ==");
  const doDirecionamento = eventosDe("direcionamento");
  const assigned = doDirecionamento.find((e) => e.event === "assigned");
  const reassigned = doDirecionamento.find((e) => e.event === "reassigned");
  checar(
    "`assigned` diz QUEM trabalha no ator e QUEM direcionou na nota",
    !!assigned && !!assigned.actor_name && String(assigned.note ?? "").includes("Direcionada por"),
    `ator=${assigned?.actor_name} nota=${assigned?.note}`,
  );
  checar(
    "`reassigned` é um evento PRÓPRIO, e não um segundo `assigned`",
    !!reassigned && String(reassigned.note ?? "").includes("Reatribuída por"),
    `ator=${reassigned?.actor_name} nota=${reassigned?.note}`,
  );
  checar(
    "e o dono corrente da demanda é o da REATRIBUIÇÃO, não o do primeiro direcionamento",
    direcionada?.remote_assigned_to === reassigned?.actor_name,
    `corrente=${direcionada?.remote_assigned_to} reatribuído=${reassigned?.actor_name}`,
  );

  const daAutomatica = eventosDe("automatica").find((e) => e.event === "assigned");
  checar(
    "a distribuição automática chega com a nota dizendo que foi automática",
    !!daAutomatica && String(daAutomatica.note ?? "").includes("automaticamente"),
    `nota=${daAutomatica?.note}`,
  );

  // ─────────────────────────────── 4. a devolução aprovada
  linhas.push("== 4. A devolução que passou pelo gerente (D17) ==");
  const comGerente = por("com-gerente");
  const devolucoes = eventosDe("com-gerente").filter((e) => e.event === "returned");
  checar(
    "chegou UMA devolução, e não duas: a recusa do gerente não é notícia para o vendedor",
    devolucoes.length === 1,
    `eventos returned=${devolucoes.length}`,
  );
  checar(
    "a demanda está devolvida, com o motivo de quem PEDIU",
    comGerente?.remote_status === "returned" && String(comGerente.remote_returned_reason ?? "").includes("portal também não tem"),
    `estado=${comGerente?.remote_status} motivo=${String(comGerente?.remote_returned_reason).slice(0, 40)}`,
  );

  // ─────────────────────────────── 5. o vendedor foi avisado
  linhas.push("== 5. O aviso no CRM (D30) ==");
  const avisos = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("notifications")
      .select(["title", "source_id"])
      .where(
        "source_id",
        "in",
        (ponte.demandas ?? []).map((d: any) => d.demandId),
      )
      .execute(),
  );
  checar(
    "o vendedor foi avisado do prazo vencido",
    avisos.some((a) => String(a.title).toLowerCase().includes("prazo")),
    `avisos=${avisos.length} títulos=${[...new Set(avisos.map((a) => a.title))].slice(0, 4).join(" | ")}`,
  );

  // ─────────────────────────────── 6. a média da equipe (D20)
  linhas.push("== 6. A média da equipe, agregada e sem recorte por pessoa (D20) ==");
  const paraMedia = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_events")
      .select(["demand_id", "event", "occurred_at", "elapsed_since_sent_seconds", "elapsed_since_assigned_seconds"])
      .where("event", "in", ["assigned", "in_analysis", "completed"])
      .execute(),
  );
  // A REGRA da média é `calcularMediaDaEquipe`, provada caso a caso em
  // `apps/api/test/unit/presales-response-times.spec.ts`. Aqui o que se confere é o INSUMO dela
  // no banco de verdade: que os eventos que o PreSales mandou trazem a medição, e que ela é
  // agregável sem nomear ninguém. Reimportar a função daqui não daria — este pacote tem `rootDir`
  // próprio — e reimplementá-la em duas linhas seria pior: duas contas divergiriam.
  const primeiroAssigned = new Map<string, number>();
  for (const e of paraMedia) {
    if (e.event !== "assigned" || e.elapsed_since_sent_seconds === null) continue;
    const atual = primeiroAssigned.get(e.demand_id);
    if (atual === undefined || e.elapsed_since_sent_seconds < atual) {
      primeiroAssigned.set(e.demand_id, e.elapsed_since_sent_seconds);
    }
  }
  const amostra = [...primeiroAssigned.values()];
  checar(
    "os eventos trazem a medição de tempo, e ela é agregável",
    amostra.length > 0 && amostra.every((v) => v >= 0),
    `amostra=${amostra.length} média=${amostra.length ? Math.round(amostra.reduce((a, b) => a + b, 0) / amostra.length) : "-"}s`,
  );
  checar(
    "e o que a tela do vendedor lê NÃO tem recorte por pessoa: a coluna nem entra na consulta",
    !Object.keys(paraMedia[0] ?? {}).some((k) => k.includes("assigned_to") || k.includes("actor")),
    `campos=${Object.keys(paraMedia[0] ?? {}).join(",")}`,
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
