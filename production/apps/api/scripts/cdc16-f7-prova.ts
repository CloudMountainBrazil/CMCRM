import "dotenv/config";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { NestFactory } from "@nestjs/core";
import { createDb, createPool, withScheduler, withTenant, aplicarChaveDaLicenca } from "db";
import { AppModule } from "../src/app.module.js";
import { PresalesService } from "../src/modules/presales/presales.service.js";
import { OpportunitiesService } from "../src/modules/opportunities/opportunities.service.js";
import { entregarDemanda } from "../../../infra/temporal/src/presales/delivery.js";

/**
 * F7 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — prova por execução real,
 * ETAPA 1: o CICLO DE VIDA do lado do CRM.
 *
 * O que ela exercita, e por que na camada de SERVIÇO e não por HTTP: a alçada da D18 e o aviso da
 * D27/D29 vivem nos serviços, e o que fica de fora — o guard JWT e a tela — é justamente o que o
 * e2e desta fase cobre com login real no Keycloak. Aqui roda o produto: `PresalesService` e
 * `OpportunitiesService` de verdade, dentro de um contexto Nest de verdade, com o Temporal de
 * verdade levando cada chamada ao PreSales VIVO.
 *
 * Sete seções:
 *  1. o cenário real, com EQUIPE e GERENTE — sem eles a D18 não tem o que exercitar;
 *  2. duas demandas, entregues de verdade pelo código do worker;
 *  3. o pedido de cancelamento: a justificativa curta é recusada, o líder direto é RESOLVIDO, e
 *     dois pedidos abertos na mesma demanda não existem;
 *  4. a RECUSA do líder — e nada viaja ao PreSales;
 *  5. a APROVAÇÃO, e o cancelamento chegando ao PreSales pela rede;
 *  6. a oportunidade PERDIDA (D29): avisa, e o ciclo da demanda não se mexe;
 *  7. a ponte para a ETAPA 2, que roda no host do PreSales.
 *
 *   npx tsx scripts/cdc16-f7-prova.ts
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

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PREFIXO = process.env.PREFIXO_F7 ?? "cdc16-f7";
const PONTE = process.env.PONTE_F7 ?? `${process.env.HOME}/cdc16-f7-ponte.json`;
const CALLBACK = `${process.env.CRM_PUBLIC_BASE_URL ?? "https://192.168.3.197:3000"}/api/external/presales/v1`;

async function main() {
  const url = process.env.APP_DATABASE_URL || "";
  const db = createDb(createPool(url, 5));
  linhas.push(
    `(banco=${new URL(url).pathname.slice(1)}, presales=${process.env.PRESALES_BASE_URL}, callback=${CALLBACK})`,
  );
  if (!process.env.PRESALES_BASE_URL) throw new Error("PRESALES_BASE_URL ausente");

  const chaveReal = readFileSync(
    process.env.PAIR_KEY_FILE || `${process.env.HOME}/cdc16-pair-key`,
    "utf-8",
  ).trim();
  await aplicarChaveDaLicenca(db, { pair_key: chaveReal, environment: "development" });

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  const presales = app.get(PresalesService);
  const oportunidades = app.get(OpportunitiesService);

  // ═══ 1. O cenário real, com equipe e gerente ═════════════════════════════
  linhas.push("== 1. cenário real: empresa, oportunidade, vendedor, GERENTE e equipe ==");

  // A organização é escolhida pelo BANCO — a que mais exerceu o par —, e não por nome: um nome
  // fixo aqui quebraria na próxima instalação. É a regra que a F6 escreveu.
  const org = await withScheduler(db, async (trx) => {
    const comDemandas = await trx
      .selectFrom("presales_demands")
      .innerJoin("organizations", "organizations.id", "presales_demands.organization_id")
      .select(["organizations.id as id", "organizations.name as name"])
      .groupBy(["organizations.id", "organizations.name"])
      .orderBy((eb) => eb.fn.count("presales_demands.id"), "desc")
      .limit(1)
      .executeTakeFirst();
    if (comDemandas) return comDemandas;
    return trx
      .selectFrom("organizations")
      .select(["id", "name"])
      .orderBy("created_at", "asc")
      .limit(1)
      .executeTakeFirstOrThrow();
  });
  const tenant = { organizationId: org.id };
  const sufixo = randomUUID().slice(0, 8);

  /*
   * A prova limpa o PRÓPRIO prefixo antes de montar o cenário, e não depois.
   *
   * É a disciplina de `beforeEach` dos testes de banco aplicada a prova de execução real, e a F6
   * a escreveu depois de a segunda execução falhar sobre o cenário da primeira. Por PREFIXO,
   * nunca por data: este banco tem trabalho de outra origem criado no mesmo dia.
   */
  await withTenant(db, tenant, async (trx) => {
    const oportunidades = await trx
      .selectFrom("opportunities")
      .select(["id"])
      .where("name", "like", `${PREFIXO}%`)
      .execute();
    const ids = oportunidades.map((o) => o.id);
    if (ids.length > 0) {
      const demandas = await trx
        .selectFrom("presales_demands")
        .select(["id"])
        .where("opportunity_id", "in", ids)
        .execute();
      const demandIds = demandas.map((d) => d.id);
      if (demandIds.length > 0) {
        await trx
          .deleteFrom("presales_demand_cancellations")
          .where("demand_id", "in", demandIds)
          .execute();
        await trx
          .deleteFrom("presales_demand_events")
          .where("demand_id", "in", demandIds)
          .execute();
        await trx
          .deleteFrom("presales_demand_project_state")
          .where("demand_id", "in", demandIds)
          .execute();
        await trx
          .deleteFrom("presales_demand_documents")
          .where("demand_id", "in", demandIds)
          .execute();
        await trx.deleteFrom("presales_demands").where("id", "in", demandIds).execute();
      }
      // `opportunity_stage_history` e `opportunity_value_trail` NÃO são apagadas aqui: as duas são
      // append-only e não concedem `delete` a `cmcrm_app` — que é exatamente o que se quer que
      // aconteça com qualquer código de produto que tente apagar uma linha delas. O `ON DELETE
      // CASCADE` da oportunidade leva as duas junto, e ele roda com o privilégio da tabela.
      await trx.deleteFrom("opportunities").where("id", "in", ids).execute();
    }
    await trx.deleteFrom("companies").where("name", "like", `${PREFIXO}%`).execute();
    await trx
      .updateTable("users")
      .set({ team_id: null })
      .where("email", "like", `prova-${PREFIXO}-%`)
      .execute();
    await trx.deleteFrom("teams").where("name", "like", `${PREFIXO}%`).execute();
  });

  const cenario = await withTenant(db, tenant, async (trx) => {
    const pipeline = await trx
      .selectFrom("pipelines")
      .select(["id"])
      .limit(1)
      .executeTakeFirstOrThrow();
    const etapas = await trx
      .selectFrom("stages")
      .select(["id", "name", "type"])
      .where("pipeline_id", "=", pipeline.id)
      .orderBy("stage_order", "asc")
      .execute();
    const aberta = etapas.find((e) => e.type === "aberta") ?? etapas[0];
    const perdida = etapas.find((e) => e.type === "perdida");
    if (!aberta) throw new Error("nenhuma etapa aberta no pipeline");

    const empresa = await trx
      .insertInto("companies")
      .values({
        organization_id: org.id,
        name: `${PREFIXO} Consórcio ${sufixo}`,
        legal_name: `${PREFIXO} Consórcio ${sufixo} S.A.`,
        tax_id: "44555666000177",
        cnpj_root: "44555666",
        sector: "Serviços",
        type: "prospect",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    // Usuários DEDICADOS, com e-mail em `.invalid` (RFC 2606, que nunca resolve): a organização
    // real tem SMTP configurado, e `cancellation_ack` é MARCO FORTE — manda e-mail. A F3 já
    // entregou e-mail de teste na caixa de uma pessoa de verdade uma vez, e a regra ficou.
    const pessoas: Record<string, { id: string; name: string; email: string }> = {};
    for (const [papel, nome] of [
      ["vendedor", "Vendedor da prova F7"],
      ["gerente", "Gerente da prova F7"],
    ] as const) {
      const email = `prova-${PREFIXO}-${papel}@local.invalid`;
      const existente = await trx
        .selectFrom("users")
        .select(["id", "name", "email"])
        .where("email", "=", email)
        .executeTakeFirst();
      pessoas[papel] =
        existente ??
        (await trx
          .insertInto("users")
          .values({ organization_id: org.id, name: nome, email, role: "member" } as never)
          .returning(["id", "name", "email"])
          .executeTakeFirstOrThrow());
    }

    const nomeDaEquipe = `${PREFIXO} equipe ${sufixo}`;
    const equipe = await trx
      .insertInto("teams")
      .values({ organization_id: org.id, name: nomeDaEquipe, manager_user_id: pessoas.gerente!.id })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    await trx
      .updateTable("users")
      .set({ team_id: equipe.id })
      .where("id", "=", pessoas.vendedor!.id)
      .execute();

    const oportunidade = await trx
      .insertInto("opportunities")
      .values({
        organization_id: org.id,
        name: `${PREFIXO} Central de operações ${sufixo}`,
        company_id: empresa.id,
        pipeline_id: pipeline.id,
        stage_id: aberta.id,
        owner_user_id: pessoas.vendedor!.id,
        value: "700000",
        currency: "BRL",
        probability: 40,
        origin: "edital",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    return {
      empresaId: empresa.id,
      oportunidadeId: oportunidade.id,
      equipeId: equipe.id,
      stageAberta: aberta,
      stagePerdida: perdida ?? null,
      vendedor: pessoas.vendedor!,
      gerente: pessoas.gerente!,
    };
  });
  checar(
    "cenário criado, com equipe e gerente",
    Boolean(cenario.oportunidadeId && cenario.equipeId),
    `org=${org.name} opp=${cenario.oportunidadeId} gerente=${cenario.gerente.name}`,
  );
  checar(
    "o pipeline tem etapa de PERDA, sem a qual a D29 não pode ser exercitada",
    cenario.stagePerdida !== null,
    `etapa=${cenario.stagePerdida?.name ?? "(nenhuma)"}`,
  );

  // ═══ 2. Duas demandas, entregues de verdade ══════════════════════════════
  linhas.push("== 2. duas demandas, entregues ao PreSales vivo pelo código do worker ==");

  const emTresDias = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);
  const ficha = {
    title: `${PREFIXO} Central de operações ${sufixo}`,
    vertical: "Serviços",
    description: "Sala de operações com videowall, 24 posições e integração com a rede existente.",
    deadline: emTresDias,
    proposal_validity_date: "2026-12-31",
    output_language: "Portuguese" as const,
    proposal_language: "Portuguese" as const,
    ai_orientation_mode: "Vendor-neutral" as const,
    procurement_modality: "Pregão Eletrônico",
  };

  const criadas: Array<{ papel: string; demandRef: string; demandId: string }> = [];
  const papeis = ["ciclo", "perdida"];
  for (let i = 0; i < papeis.length; i++) {
    const papel = papeis[i] as string;
    const demandRef = `${PREFIXO}-${papel}-${randomUUID()}`;
    const sentAt = new Date().toISOString();
    const envelope = {
      demand_ref: demandRef,
      sequence: i + 1,
      company: {
        crm_company_id: cenario.empresaId,
        name: `${PREFIXO} Consórcio ${sufixo}`,
        legal_name: `${PREFIXO} Consórcio ${sufixo} S.A.`,
        tax_id: "44555666000177",
        cnpj_root: "44555666",
        sector: "Serviços",
        type: "prospect",
      },
      opportunity: {
        crm_opportunity_id: cenario.oportunidadeId,
        name: `${PREFIXO} Central de operações ${sufixo}`,
        stage: cenario.stageAberta.name,
        value: 700_000,
        currency: "BRL",
        probability: 40,
        origin: "edital",
      },
      sheet: ficha,
      objective: "Dimensionamento técnico e proposta comercial.",
      documents: [],
      sent_by: { crm_user_id: cenario.vendedor.id, name: cenario.vendedor.name },
      sent_at: sentAt,
      crm_callback_base_url: CALLBACK,
    };

    const demanda = await withTenant(db, tenant, async (trx) =>
      trx
        .insertInto("presales_demands")
        .values({
          organization_id: org.id,
          opportunity_id: cenario.oportunidadeId,
          company_id: cenario.empresaId,
          demand_ref: demandRef,
          sequence: i + 1,
          idempotency_key: `cmcrm-demand-${demandRef}`,
          envelope: JSON.stringify(envelope),
          sheet: JSON.stringify(ficha),
          objective: "Dimensionamento técnico e proposta comercial.",
          delivery_status: "pendente",
          sent_by_user_id: cenario.vendedor.id,
          sent_at: sentAt,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow(),
    );
    const entrega = await entregarDemanda(db, { organizationId: org.id, demandId: demanda.id });
    checar(
      `demanda "${papel}" criada no PreSales vivo`,
      entrega.ok && entrega.desfecho === "criada",
      `ref=${demandRef} status=${entrega.status} desfecho=${entrega.desfecho} detalhe=${entrega.detalhe ?? "-"}`,
    );
    criadas.push({ papel, demandRef, demandId: demanda.id });
  }
  const doCiclo = criadas.find((d) => d.papel === "ciclo")!;
  const daPerda = criadas.find((d) => d.papel === "perdida")!;

  // ═══ 3. O pedido de cancelamento e a alçada (D18) ════════════════════════
  linhas.push("== 3. o pedido de cancelamento, e o líder direto que ele nomeia (D18) ==");

  let recusouCurta = false;
  try {
    await presales.pedirCancelamento(tenant, cenario.vendedor.email, daPerda.demandId, "curto");
  } catch (err) {
    recusouCurta = (err as Error).message.includes("10 caracteres");
  }
  checar(
    "justificativa curta é recusada ANTES de o pedido nascer",
    recusouCurta,
    "mensagem cita os 10 caracteres",
  );

  const pedido = await presales.pedirCancelamento(
    tenant,
    cenario.vendedor.email,
    daPerda.demandId,
    "O cliente cancelou o processo licitatório inteiro.",
  );
  checar(
    "o pedido nomeia o GERENTE DA EQUIPE como aprovador (D18, primeira metade)",
    pedido.approver.id === cenario.gerente.id && pedido.approver.kind === "team_manager",
    `aprovador=${pedido.approver.name} régua=${pedido.approver.kind}`,
  );

  let recusouSegundo = false;
  try {
    await presales.pedirCancelamento(
      tenant,
      cenario.vendedor.email,
      daPerda.demandId,
      "outro pedido, e não deve caber",
    );
  } catch (err) {
    recusouSegundo = (err as Error).message.includes("aguardando decisão");
  }
  checar(
    "dois pedidos abertos na mesma demanda não existem (índice único parcial)",
    recusouSegundo,
    "o segundo é recusado",
  );

  const nadaViajou = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_cancellations")
      .select(["sent_at", "status"])
      .where("id", "=", pedido.id)
      .executeTakeFirstOrThrow(),
  );
  checar(
    "nada foi mandado ao PreSales enquanto o pedido está PENDENTE",
    nadaViajou.sent_at === null && nadaViajou.status === "pendente",
    `status=${nadaViajou.status} sent_at=${nadaViajou.sent_at}`,
  );

  // ═══ 4. A recusa do líder ════════════════════════════════════════════════
  linhas.push("== 4. o líder RECUSA, e o pré-vendas nunca fica sabendo ==");

  let recusouEstranho = false;
  try {
    await presales.decidirCancelamento(tenant, cenario.vendedor.email, pedido.id, {
      aprovado: true,
    });
  } catch (err) {
    recusouEstranho = (err as Error).message.includes("só o líder direto");
  }
  checar(
    "quem não é o líder nem administrador NÃO decide",
    recusouEstranho,
    "recusado com o motivo certo",
  );

  await presales.decidirCancelamento(tenant, cenario.gerente.email, pedido.id, {
    aprovado: false,
    note: "O edital foi só suspenso; vamos aguardar.",
  });
  const depoisDaRecusa = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_cancellations")
      .select(["status", "sent_at", "decided_by_user_id"])
      .where("id", "=", pedido.id)
      .executeTakeFirstOrThrow(),
  );
  checar(
    "recusado, decidido pelo gerente, e NADA viajou",
    depoisDaRecusa.status === "recusado" && depoisDaRecusa.sent_at === null,
    `status=${depoisDaRecusa.status} sent_at=${depoisDaRecusa.sent_at}`,
  );

  // Recusado o primeiro, um pedido NOVO cabe — o índice é parcial exatamente para isto.
  const segundoPedido = await presales.pedirCancelamento(
    tenant,
    cenario.vendedor.email,
    daPerda.demandId,
    "Agora sim: o cliente confirmou que não vai mais contratar.",
  );
  checar(
    "depois da recusa, um pedido NOVO cabe (o índice é parcial de propósito)",
    Boolean(segundoPedido.id) && segundoPedido.id !== pedido.id,
    `novo=${segundoPedido.id}`,
  );

  // ═══ 5. A aprovação, e o cancelamento chegando ao PreSales ═══════════════
  linhas.push("== 5. o líder APROVA, e o cancelamento atravessa a rede ==");

  await presales.decidirCancelamento(tenant, cenario.gerente.email, segundoPedido.id, {
    aprovado: true,
  });

  let entregue:
    | { status: string; sent_at: unknown; outcome: string | null; send_error: string | null }
    | undefined;
  for (let i = 0; i < 30; i++) {
    entregue = await withTenant(db, tenant, async (trx) =>
      trx
        .selectFrom("presales_demand_cancellations")
        .select(["status", "sent_at", "outcome", "send_error"])
        .where("id", "=", segundoPedido.id)
        .executeTakeFirstOrThrow(),
    );
    if (entregue.sent_at) break;
    await espera(1000);
  }
  checar(
    "o worker levou o cancelamento ao PreSales vivo",
    Boolean(entregue?.sent_at) && !entregue?.send_error,
    `outcome=${entregue?.outcome} erro=${entregue?.send_error ?? "-"}`,
  );
  checar(
    "e o desfecho é `cancelled`: a demanda estava na fila, sem dono",
    entregue?.outcome === "cancelled",
    `outcome=${entregue?.outcome}`,
  );

  let ciclo: { remote_status: string | null } | undefined;
  for (let i = 0; i < 30; i++) {
    ciclo = await withTenant(db, tenant, async (trx) =>
      trx
        .selectFrom("presales_demands")
        .select(["remote_status"])
        .where("id", "=", daPerda.demandId)
        .executeTakeFirstOrThrow(),
    );
    if (ciclo.remote_status === "cancelled") break;
    await espera(1000);
  }
  checar(
    "o `cancellation_ack` voltou e moveu o ciclo para `cancelled`",
    ciclo?.remote_status === "cancelled",
    `remote_status=${ciclo?.remote_status}`,
  );

  const ack = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_cancellations")
      .select(["acknowledged_at"])
      .where("id", "=", segundoPedido.id)
      .executeTakeFirstOrThrow(),
  );
  checar(
    "e o pedido ficou marcado como confirmado pelo pré-vendas",
    Boolean(ack.acknowledged_at),
    `acknowledged_at=${ack.acknowledged_at}`,
  );

  const eventoAck = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_events")
      .select(["event", "is_milestone", "actor_name"])
      .where("demand_id", "=", daPerda.demandId)
      .where("event", "=", "cancellation_ack")
      .executeTakeFirst(),
  );
  checar(
    "o cancellation_ack entrou na timeline como MARCO — o terceiro marco forte, emitido pela primeira vez",
    eventoAck?.is_milestone === true,
    `marco=${eventoAck?.is_milestone} ator=${eventoAck?.actor_name ?? "(sem ator: ninguém de lá agiu)"}`,
  );

  // ═══ 6. A oportunidade perdida avisa, e não decide (D29) ═════════════════
  linhas.push("== 6. a oportunidade PERDIDA avisa, e o ciclo da demanda não se mexe (D29) ==");

  if (cenario.stagePerdida) {
    await oportunidades.moveStage(tenant, cenario.vendedor.email, cenario.oportunidadeId, {
      stageId: cenario.stagePerdida.id,
      outcomeReason: "Concorrente venceu por preço.",
    } as never);

    let comAtualizacao:
      | { remote_pending_updates: number; last_patch_at: unknown; remote_status: string | null }
      | undefined;
    for (let i = 0; i < 30; i++) {
      comAtualizacao = await withTenant(db, tenant, async (trx) =>
        trx
          .selectFrom("presales_demands")
          .select(["remote_pending_updates", "last_patch_at", "remote_status"])
          .where("id", "=", doCiclo.demandId)
          .executeTakeFirstOrThrow(),
      );
      if (comAtualizacao.last_patch_at) break;
      await espera(1000);
    }
    checar(
      "a perda virou ATUALIZAÇÃO e o PreSales a aceitou (202)",
      Boolean(comAtualizacao?.last_patch_at),
      `last_patch=${comAtualizacao?.last_patch_at}`,
    );
    checar(
      "e ela NÃO ficou pendente: a demanda está na fila sem dono, e não há a quem perguntar",
      comAtualizacao?.remote_pending_updates === 0,
      `pendentes=${comAtualizacao?.remote_pending_updates}`,
    );
    // O caso oposto — a atualização que ESPERA decisão — é o da ETAPA 2, com a demanda assumida.
    // Afirmar aqui que ela fica pendente seria afirmar sobre um estado que este cenário não tem.
    checar(
      "e o ciclo da demanda NÃO se mexeu: quem assumiu decide encerrar ou concluir",
      comAtualizacao?.remote_status === "queued" || comAtualizacao?.remote_status === null,
      `remote_status=${comAtualizacao?.remote_status}`,
    );

    // A demanda JÁ CANCELADA não recebe atualização: o outro lado responde 409 `demand_closed`, e
    // este lado nem tenta — `demandasAtualizaveis` a exclui pelo `remote_status` terminal.
    const cancelada = await withTenant(db, tenant, async (trx) =>
      trx
        .selectFrom("presales_demands")
        .select(["last_patch_at"])
        .where("id", "=", daPerda.demandId)
        .executeTakeFirstOrThrow(),
    );
    checar(
      "a demanda já cancelada NÃO recebeu a atualização",
      cancelada.last_patch_at === null,
      `last_patch=${cancelada.last_patch_at}`,
    );
  }

  // ═══ 7. A ponte para a ETAPA 2 ═══════════════════════════════════════════
  const ponte = {
    organizationId: org.id,
    organizationName: org.name,
    opportunityId: cenario.oportunidadeId,
    companyId: cenario.empresaId,
    refCiclo: doCiclo.demandRef,
    demandIdCiclo: doCiclo.demandId,
    refPerdida: daPerda.demandRef,
    demandIdPerdida: daPerda.demandId,
    vendedor: cenario.vendedor,
    gerente: cenario.gerente,
    prefixo: PREFIXO,
    sufixo,
  };
  writeFileSync(PONTE, JSON.stringify(ponte, null, 2));
  linhas.push(`== 7. ponte escrita em ${PONTE} (REF_CICLO=${doCiclo.demandRef}) ==`);

  await app.close();
  await db.destroy();
}

main()
  .then(() => {
    console.log(linhas.join("\n"));
    console.log(`\n== F7 etapa 1 (CMCRM): ${passou} OK, ${falhou} FALHA ==`);
    process.exit(falhou === 0 ? 0 : 1);
  })
  .catch((err) => {
    console.log(linhas.join("\n"));
    console.error("\nERRO:", err);
    process.exit(2);
  });
