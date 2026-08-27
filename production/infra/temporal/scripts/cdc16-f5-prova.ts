import "dotenv/config";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  createDb,
  createPool,
  withScheduler,
  withTenant,
  aplicarChaveDaLicenca,
  resolvePairKey,
} from "db";
import { entregarDemanda } from "../src/presales/delivery.js";

/**
 * F5 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — prova por execução real,
 * ETAPA 1: o `due_at` que passa a viajar (D19) e o `sla_breached` que passa a ser emitido.
 *
 * O que esta etapa faz, nesta ordem:
 *  1. exercita o contrato do PRAZO na porta viva: `due_at` válido grava, `due_at` inválido é 422,
 *     evento retroativo NÃO reescreve o prazo, e `sla_breached` é aceito como ATIVIDADE — ele
 *     avisa o vendedor e não move o ciclo da demanda;
 *  2. monta um cenário real (empresa, oportunidade) e cria TRÊS demandas, entregues ao PreSales
 *     vivo pelo mesmo código que o worker roda;
 *  3. deixa a ponte escrita para a ETAPA 2, que roda no host do PreSales e exercita os atos reais
 *     do produto: configurar SLA, estourar prazo, direcionar, reatribuir e aprovar devolução.
 *
 * `sla_breached` já existia no enum do contrato e na porta desde a F3 e NUNCA tinha sido emitido
 * por ninguém. Esta é a fase que passa a emiti-lo, e é por isso que a primeira coisa provada aqui
 * é que ele entra — antes de a F5 do outro lado ter o que mandar.
 */

const PORTA = `${process.env.CRM_SELF_BASE_URL ?? "https://127.0.0.1:3000"}/api/external/presales/v1`;

/**
 * O endereço que VIAJA no envelope. `127.0.0.1` aqui seria o PRÓPRIO PreSales do outro lado, e o
 * guarda de SSRF de lá recusaria — corretamente. A F3 e a F4 pagaram esse acidente, cada uma uma
 * vez; fica escrito para não haver a terceira.
 */
const CALLBACK = `${process.env.CRM_PUBLIC_BASE_URL ?? "https://192.168.3.197:3000"}/api/external/presales/v1`;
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

type CorpoDaResposta = Record<string, unknown> | string | null;
interface RespostaHttp {
  status: number;
  corpo: CorpoDaResposta;
}

function campo(corpo: CorpoDaResposta, nome: string): unknown {
  return corpo && typeof corpo === "object" ? corpo[nome] : undefined;
}

async function bater(
  metodo: string,
  caminho: string,
  opcoes: { chave?: string; idem?: string; corpo?: unknown } = {},
): Promise<RespostaHttp> {
  const cabecalhos: Record<string, string> = {};
  if (opcoes.chave) cabecalhos["X-Pair-Key"] = opcoes.chave;
  if (opcoes.idem) cabecalhos["Idempotency-Key"] = opcoes.idem;
  let corpoEnviado: string | undefined;
  if (opcoes.corpo !== undefined) {
    cabecalhos["Content-Type"] = "application/json";
    corpoEnviado = JSON.stringify(opcoes.corpo);
  }
  const resposta = await fetch(`${PORTA}${caminho}`, {
    method: metodo,
    headers: cabecalhos,
    body: corpoEnviado,
  });
  const texto = await resposta.text();
  let corpo: CorpoDaResposta;
  try {
    corpo = texto ? (JSON.parse(texto) as CorpoDaResposta) : null;
  } catch {
    corpo = texto;
  }
  return { status: resposta.status, corpo };
}

async function main() {
  const url = process.env.APP_DATABASE_URL || "";
  const banco = new URL(url).pathname.replace(/^\//, "");
  linhas.push(`(banco=${banco}, presales=${process.env.PRESALES_BASE_URL}, porta=${PORTA}, callback=${CALLBACK})`);
  if (!process.env.PRESALES_BASE_URL) throw new Error("PRESALES_BASE_URL ausente");

  const db = createDb(createPool(url, 5));

  const chaveReal = readFileSync(
    process.env.PAIR_KEY_FILE || `${process.env.HOME}/cdc16-pair-key`,
    "utf-8",
  ).trim();
  await aplicarChaveDaLicenca(db, { pair_key: chaveReal, environment: "production" });
  const chave = await resolvePairKey(db);
  if (!chave) throw new Error("a chave do par não pôde ser resolvida do banco");

  // ───────────────────────────────── 1. cenário real
  linhas.push("== 1. Cenário real: empresa e oportunidade ==");
  const org = await withScheduler(db, async (trx) =>
    trx.selectFrom("organizations").select(["id", "name"]).orderBy("created_at", "asc").limit(1).executeTakeFirstOrThrow(),
  );
  const tenant = { organizationId: org.id };
  const sufixo = randomUUID().slice(0, 8);

  const criado = await withTenant(db, tenant, async (trx) => {
    const pipeline = await trx.selectFrom("pipelines").select(["id"]).limit(1).executeTakeFirstOrThrow();
    const stage = await trx
      .selectFrom("stages")
      .select(["id", "name"])
      .where("pipeline_id", "=", pipeline.id)
      .orderBy("stage_order", "asc")
      .limit(1)
      .executeTakeFirstOrThrow();
    const empresa = await trx
      .insertInto("companies")
      .values({
        organization_id: org.id,
        name: `Consórcio F5 ${sufixo}`,
        legal_name: `Consórcio F5 ${sufixo} S.A.`,
        tax_id: "44555666000177",
        cnpj_root: "44555666",
        sector: "Serviços",
        type: "prospect",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const oportunidade = await trx
      .insertInto("opportunities")
      .values({
        organization_id: org.id,
        name: `Central de operações F5 ${sufixo}`,
        company_id: empresa.id,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        value: "700000",
        currency: "BRL",
        probability: 40,
        origin: "edital",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    // Usuário DEDICADO, com e-mail em `.invalid`: a organização real tem SMTP configurado, e
    // `returned` é marco forte. A F3 já mandou e-mail de teste para uma pessoa de verdade uma vez.
    const emailDaProva = "prova-cdc16-f5@local.invalid";
    const jaExiste = await trx
      .selectFrom("users")
      .select(["id", "name", "email"])
      .where("email", "=", emailDaProva)
      .executeTakeFirst();
    const vendedor =
      jaExiste ??
      (await trx
        .insertInto("users")
        .values({
          organization_id: org.id,
          name: "Vendedor da prova F5",
          email: emailDaProva,
          role: "member",
        } as never)
        .returning(["id", "name", "email"])
        .executeTakeFirstOrThrow());

    return { empresaId: empresa.id, oportunidadeId: oportunidade.id, stageName: stage.name, vendedor };
  });
  checar("cenário criado na organização real", !!criado.oportunidadeId, `org=${org.name} opp=${criado.oportunidadeId}`);

  // O prazo do edital é PERTO de propósito: é ele que dá peso 3 na régua da carga (D40) e é ele
  // que serve de teto ao prazo da proposta. Um edital em 2027 não exercitaria nem um nem outro.
  const emTresDias = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);
  const ficha = {
    title: `Central de operações integrada F5 ${sufixo}`,
    vertical: "Serviços",
    description: "Sala de operações com videowall, 24 posições e integração com a rede existente.",
    deadline: emTresDias,
    proposal_validity_date: "2026-12-31",
    ai_orientation_mode: "Vendor-neutral" as const,
    procurement_modality: "Pregão Eletrônico",
  };

  // ───────────────────────────────── 2. as demandas, entregues de verdade
  linhas.push("== 2. Cinco demandas, entregues ao PreSales vivo pelo código do worker ==");
  const criadas: Array<{ papel: string; demandRef: string; demandId: string }> = [];
  // Uma por caminho da fase, e nenhuma compartilhada: "prazo" estoura o SLA, "devolucao" percorre
  // pedir/recusar/aprovar, e "direcionamento" é direcionada e depois reatribuída. Reusar a mesma
  // demanda para os três faria o estado de um caminho decidir o resultado do seguinte.
  // Uma demanda por caminho da fase, e nenhuma compartilhada: reusar a mesma para dois caminhos
  // faria o estado deixado por um decidir o resultado do seguinte. "contrato" é a única que esta
  // etapa mexe; as outras quatro ficam INTOCADAS para a ETAPA 2.
  const papeis = ["contrato", "prazo", "devolucao", "direcionamento", "com-gerente"];
  for (let i = 0; i < papeis.length; i++) {
    const papel = papeis[i] as string;
    const demandRef = `cmcrm-f5-${papel}-${randomUUID()}`;
    const sentAt = new Date().toISOString();
    const envelope = {
      demand_ref: demandRef,
      sequence: i + 1,
      company: {
        crm_company_id: criado.empresaId,
        name: `Consórcio F5 ${sufixo}`,
        legal_name: `Consórcio F5 ${sufixo} S.A.`,
        tax_id: "44555666000177",
        cnpj_root: "44555666",
        sector: "Serviços",
        type: "prospect",
      },
      opportunity: {
        crm_opportunity_id: criado.oportunidadeId,
        name: `Central de operações F5 ${sufixo}`,
        stage: criado.stageName,
        value: 700_000,
        currency: "BRL",
        probability: 40,
        origin: "edital",
      },
      sheet: ficha,
      objective: "Dimensionamento técnico e proposta comercial.",
      documents: [],
      sent_by: { crm_user_id: criado.vendedor.id, name: criado.vendedor.name },
      sent_at: sentAt,
      crm_callback_base_url: CALLBACK,
    };

    const demanda = await withTenant(db, tenant, async (trx) =>
      trx
        .insertInto("presales_demands")
        .values({
          organization_id: org.id,
          opportunity_id: criado.oportunidadeId,
          company_id: criado.empresaId,
          demand_ref: demandRef,
          sequence: i + 1,
          idempotency_key: `cmcrm-demand-${demandRef}`,
          envelope: JSON.stringify(envelope),
          sheet: JSON.stringify(ficha),
          objective: "Dimensionamento técnico e proposta comercial.",
          delivery_status: "pendente",
          sent_by_user_id: criado.vendedor.id,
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
  const paraContrato = criadas.find((d) => d.papel === "contrato");
  if (!paraContrato) throw new Error("a demanda de contrato não foi criada; a etapa 1 não tem o que continuar");

  // A entrega guardou o prazo que veio na RESPOSTA da criação. Numa instalação sem SLA (o estado
  // do Demo antes desta prova) ele é nulo — e é isso que a etapa 2 vai fazer deixar de ser.
  const antesDoSla = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demands")
      .select(["remote_due_at"])
      .where("id", "=", paraContrato.demandId)
      .executeTakeFirstOrThrow(),
  );
  linhas.push(`  (remote_due_at na criação: ${antesDoSla.remote_due_at ?? "nulo"})`);

  // ───────────────────────────────── 3. o contrato do prazo, caminho por caminho
  linhas.push("== 3. O contrato do prazo (D19): o que entra, o que é recusado e o que não sobrescreve ==");
  const ref = paraContrato.demandRef;
  const agora = new Date();
  const prazoUm = new Date(agora.getTime() + 4 * 3600_000).toISOString();

  const comPrazo = await bater("POST", `/demands/${encodeURIComponent(ref)}/events`, {
    chave,
    idem: `f5-prazo-1-${randomUUID()}`,
    corpo: {
      event: "assigned",
      occurred_at: agora.toISOString(),
      actor: { name: "Ana da prova F5" },
      due_at: prazoUm,
      elapsed: { since_sent_seconds: 120 },
    },
  });
  checar("evento com due_at é aceito (202)", comPrazo.status === 202, `status=${comPrazo.status}`);

  const gravado = await withTenant(db, tenant, async (trx) =>
    trx.selectFrom("presales_demands").select(["remote_due_at", "remote_status"]).where("id", "=", paraContrato.demandId).executeTakeFirstOrThrow(),
  );
  checar(
    "e o prazo foi GRAVADO em remote_due_at",
    gravado.remote_due_at !== null && new Date(gravado.remote_due_at as unknown as string).toISOString() === prazoUm,
    `remote_due_at=${gravado.remote_due_at}`,
  );

  const ruim = await bater("POST", `/demands/${encodeURIComponent(ref)}/events`, {
    chave,
    idem: `f5-prazo-ruim-${randomUUID()}`,
    corpo: { event: "in_analysis", occurred_at: new Date().toISOString(), due_at: "2026-13-40" },
  });
  checar(
    "due_at que `new Date()` aceitaria calada é 422",
    ruim.status === 422,
    `status=${ruim.status} error=${campo(ruim.corpo, "error")}`,
  );

  // Retroativo: um instante ANTERIOR ao último estado, e SEM prazo — que é como uma reentrega
  // da fila chega, com o envelope congelado de antes. Ele entra na timeline e não pode mexer no
  // ciclo.
  const retroativo = await bater("POST", `/demands/${encodeURIComponent(ref)}/events`, {
    chave,
    idem: `f5-prazo-retro-${randomUUID()}`,
    corpo: {
      event: "assigned",
      occurred_at: new Date(agora.getTime() - 3600_000).toISOString(),
      actor: { name: "Reentrega atrasada" },
    },
  });
  checar("evento retroativo é aceito e registrado", retroativo.status === 202, `status=${retroativo.status}`);
  checar(
    "e NÃO foi aplicado (applied=false)",
    campo(retroativo.corpo, "applied") === false,
    `applied=${campo(retroativo.corpo, "applied")}`,
  );
  const depoisDoRetroativo = await withTenant(db, tenant, async (trx) =>
    trx.selectFrom("presales_demands").select(["remote_due_at"]).where("id", "=", paraContrato.demandId).executeTakeFirstOrThrow(),
  );
  checar(
    "e o prazo continua o que era: um evento sem due_at não apaga o que já valia",
    new Date(depoisDoRetroativo.remote_due_at as unknown as string).toISOString() === prazoUm,
    `remote_due_at=${depoisDoRetroativo.remote_due_at}`,
  );

  // O prazo é um RETRATO, e não um fato preso ao `occurred_at`: um evento cujo fato aconteceu no
  // passado — `sla_breached` é sempre assim — carrega o prazo CORRENTE de quem o mandou, e tem de
  // atualizar a tela. É o oposto da regra do ciclo, de propósito.
  const prazoDois = new Date(agora.getTime() + 9 * 3600_000).toISOString();
  const comPrazoNovo = await bater("POST", `/demands/${encodeURIComponent(ref)}/events`, {
    chave,
    idem: `f5-prazo-2-${randomUUID()}`,
    corpo: {
      event: "pricing_ready",
      occurred_at: new Date(agora.getTime() - 300_000).toISOString(),
      due_at: prazoDois,
    },
  });
  checar("atividade com fato no passado é aceita (202)", comPrazoNovo.status === 202, `status=${comPrazoNovo.status}`);
  const depoisDoPrazoNovo = await withTenant(db, tenant, async (trx) =>
    trx.selectFrom("presales_demands").select(["remote_due_at"]).where("id", "=", paraContrato.demandId).executeTakeFirstOrThrow(),
  );
  checar(
    "e o prazo dela ATUALIZA a tela: due_at é retrato do agora, não fato do passado",
    new Date(depoisDoPrazoNovo.remote_due_at as unknown as string).toISOString() === prazoDois,
    `remote_due_at=${depoisDoPrazoNovo.remote_due_at}`,
  );

  // ───────────────────────────────── 4. sla_breached: entra, avisa e não move o ciclo
  linhas.push("== 4. `sla_breached`, emitido pela primeira vez na vida deste contrato ==");
  const antesDoAviso = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("notifications")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("user_id", "=", criado.vendedor.id)
      .executeTakeFirstOrThrow(),
  );

  const venceu = new Date(agora.getTime() - 600_000).toISOString();
  const estouro = await bater("POST", `/demands/${encodeURIComponent(ref)}/events`, {
    chave,
    idem: `f5-breach-${randomUUID()}`,
    corpo: {
      event: "sla_breached",
      occurred_at: venceu,
      note: "Prazo para iniciar a análise técnica venceu há 10min.",
      due_at: venceu,
    },
  });
  checar("`sla_breached` é aceito (202)", estouro.status === 202, `status=${estouro.status}`);
  checar(
    "e NÃO move o ciclo da demanda: quem estourou o prazo continua onde estava",
    campo(estouro.corpo, "applied") === false && campo(estouro.corpo, "remote_status") === gravado.remote_status,
    `applied=${campo(estouro.corpo, "applied")} remote_status=${campo(estouro.corpo, "remote_status")}`,
  );

  const evento = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_events")
      .select(["event", "is_milestone", "note"])
      .where("demand_id", "=", paraContrato.demandId)
      .where("event", "=", "sla_breached")
      .executeTakeFirstOrThrow(),
  );
  checar(
    "entrou na timeline como MARCO (o padrão do contrato para ele)",
    evento.is_milestone === true,
    `is_milestone=${evento.is_milestone} note=${evento.note}`,
  );

  const depoisDoAviso = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("notifications")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("user_id", "=", criado.vendedor.id)
      .executeTakeFirstOrThrow(),
  );
  checar(
    "e o vendedor foi avisado no CRM",
    Number(depoisDoAviso.n) > Number(antesDoAviso.n),
    `avisos ${antesDoAviso.n} -> ${depoisDoAviso.n}`,
  );

  // ───────────────────────────────── 5. a média da equipe existe e é agregada
  linhas.push("== 5. A média da equipe (D20), agregada e nunca por pessoa ==");
  const eventosComMedida = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_events")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("event", "=", "assigned")
      .where("elapsed_since_sent_seconds", "is not", null)
      .executeTakeFirstOrThrow(),
  );
  checar(
    "há eventos `assigned` com medição para a média usar",
    Number(eventosComMedida.n) > 0,
    `eventos=${eventosComMedida.n}`,
  );

  writeFileSync(
    PONTE,
    JSON.stringify(
      {
        organizationId: org.id,
        opportunityId: criado.oportunidadeId,
        companyId: criado.empresaId,
        vendedorId: criado.vendedor.id,
        deadlineDoEdital: emTresDias,
        prazoDoContrato: prazoUm,
        demandas: criadas,
      },
      null,
      2,
    ),
  );

  console.log(linhas.join("\n"));
  console.log(`\nETAPA 1: ${passou} passaram, ${falhou} falharam.`);
  console.log(`ponte escrita em ${PONTE}`);
  for (const d of criadas) console.log(`  ${d.papel}: ${d.demandRef}`);
  await db.destroy();
  process.exit(falhou === 0 ? 0 : 1);
}

main().catch((err) => {
  console.log(linhas.join("\n"));
  console.error("FALHOU:", err?.stack || err?.message || err);
  process.exit(1);
});
