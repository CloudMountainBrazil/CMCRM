import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { NestFactory } from "@nestjs/core";
import { createDb, createPool, withScheduler, withTenant, aplicarChaveDaLicenca } from "db";
import { putObject } from "../../../infra/temporal/src/storage/filesystem-storage.js";
import { AppModule } from "../src/app.module.js";
import { PresalesService } from "../src/modules/presales/presales.service.js";

/**
 * F2 do doc 16 — prova por execução real da CAMADA DE SERVIÇO do envio.
 *
 * O que esta prova acrescenta à `infra/temporal/scripts/cdc16-f2-prova.ts` (que exercita o
 * transporte): o caminho que o vendedor percorre. `PresalesService` de verdade, dentro de um
 * contexto Nest de verdade, com a IA real do CMSaaS lendo o texto do documento (D09) e o Temporal
 * de verdade entregando ao PreSales vivo (D10). O que fica de fora, e está declarado no §10: o
 * guard HTTP (JWT do Keycloak) e a tela.
 *
 * A organização e o pipeline são os reais do ambiente de desenvolvimento; empresa, oportunidade e
 * documento nascem e morrem aqui.
 */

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

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const url = process.env.APP_DATABASE_URL || "";
  const storageRoot = process.env.FILESYSTEM_STORAGE_ROOT!;
  const db = createDb(createPool(url, 5));
  const chaveReal = readFileSync(
    process.env.PAIR_KEY_FILE || `${process.env.HOME}/cdc16-pair-key`,
    "utf-8",
  ).trim();
  await aplicarChaveDaLicenca(db, { pair_key: chaveReal, environment: "development" });

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  const presales = app.get(PresalesService);

  linhas.push("== 1. O estado do par, como a tela o recebe ==");
  // Chave recém-entregue ainda não tem retrato do outro lado: no produto, quem verifica é a
  // activity de heartbeat no instante em que a chave chega. Aqui é o mesmo caminho, pelo botão
  // "verificar agora" — que roda o workflow de verdade, no worker de verdade.
  const verificado = await presales.verificarAgora();
  checar(
    "a verificação sob demanda roda no worker e volta com a fila de pé",
    verificado.queueEnabled === true,
    `queue_enabled=${verificado.queueEnabled} motivo=${verificado.motivo ?? "-"}`,
  );
  const status = await presales.status();
  checar(
    "a integração está ativa",
    status.integrado === true,
    `integrado=${status.integrado} motivo=${status.motivo ?? "-"}`,
  );
  checar(
    "a chave aparece só pelo final, nunca inteira",
    !!status.keyHint && !JSON.stringify(status).includes(chaveReal),
    `hint=${status.keyHint}`,
  );
  checar(
    "o par cruzado é marcado (D03)",
    status.crossEnvironment === (status.environment !== status.presalesEnvironment),
    `local=${status.environment} remoto=${status.presalesEnvironment}`,
  );

  // ---------------------------------------------------------------- cenário
  const org = await withScheduler(db, async (trx) =>
    trx
      .selectFrom("organizations")
      .select(["id", "name"])
      .orderBy("created_at", "asc")
      .limit(1)
      .executeTakeFirstOrThrow(),
  );
  const tenant = { organizationId: org.id };
  const sufixo = randomUUID().slice(0, 8);
  const edital = Buffer.from(
    [
      `PREGÃO ELETRÔNICO Nº 41/2026 — PROCESSO ${sufixo}`,
      "MUNICÍPIO DE PROVA — SECRETARIA MUNICIPAL DE SAÚDE",
      "",
      "1. DO OBJETO",
      "Registro de preços para aquisição, instalação e manutenção de solução de monitoramento de",
      "pacientes para a rede municipal de saúde, incluindo centrais de monitoramento e treinamento.",
      "",
      "2. DO PRAZO",
      "A proposta deverá ser entregue até 30/09/2026, e permanecerá válida por 90 (noventa) dias",
      "contados da data de sua apresentação, ou seja, até 29/12/2026.",
      "",
      "3. DO CRITÉRIO DE JULGAMENTO",
      "Modalidade: Pregão Eletrônico, na forma de Registro de Preços. Critério: MENOR PREÇO POR LOTE.",
      "",
      "4. DA MARCA",
      "É vedada a indicação de marca. As especificações são de referência e admite-se equivalente",
      "de qualquer fabricante, desde que atendidas as características mínimas do Anexo I.",
    ].join("\n"),
    "utf-8",
  );
  const sha256 = createHash("sha256").update(edital).digest("hex");
  const storageKey = `cdc16-f2-servico/${sufixo}.txt`;
  await putObject(storageRoot, {
    organizationId: org.id,
    key: storageKey,
    data: edital,
    declaredMimeType: "text/plain",
  });

  const cenario = await withTenant(db, tenant, async (trx) => {
    const pipeline = await trx
      .selectFrom("pipelines")
      .select(["id"])
      .limit(1)
      .executeTakeFirstOrThrow();
    const stage = await trx
      .selectFrom("stages")
      .select(["id"])
      .where("pipeline_id", "=", pipeline.id)
      .orderBy("stage_order", "asc")
      .limit(1)
      .executeTakeFirstOrThrow();
    const usuario = await trx
      .selectFrom("users")
      .select(["id", "email", "name"])
      .limit(1)
      .executeTakeFirstOrThrow();
    const empresa = await trx
      .insertInto("companies")
      .values({
        organization_id: org.id,
        name: `Município de Prova ${sufixo}`,
        legal_name: `Prefeitura Municipal de Prova ${sufixo}`,
        tax_id: "98765432000188",
        cnpj_root: "98765432",
        sector: "Saúde",
        type: "orgao-publico",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const oportunidade = await trx
      .insertInto("opportunities")
      .values({
        organization_id: org.id,
        name: `Monitoramento de pacientes ${sufixo}`,
        company_id: empresa.id,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        owner_user_id: usuario.id,
        value: "780000",
        currency: "BRL",
        probability: 45,
        risks: ["exige amostra", "prazo curto"],
        origin: "edital",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const documento = await trx
      .insertInto("documents")
      .values({
        organization_id: org.id,
        company_id: empresa.id,
        opportunity_id: oportunidade.id,
        file_name: `edital-saude-${sufixo}.txt`,
        storage_key: storageKey,
        declared_mime_type: "text/plain",
        detected_mime_type: "text/plain",
        size_bytes: edital.length,
        checksum_sha256: sha256,
        status: "processado",
        scan_verdict: "clean",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("document_chunks")
      .values({
        organization_id: org.id,
        document_id: documento.id,
        chunk_index: 0,
        page: 1,
        start_offset: 0,
        end_offset: edital.length,
        text: edital.toString("utf-8"),
        embedding_model: "prova",
        embedding: `[${new Array(1536).fill(0).join(",")}]` as never,
      })
      .execute();
    return {
      empresaId: empresa.id,
      oportunidadeId: oportunidade.id,
      documentoId: documento.id,
      email: usuario.email,
    };
  });

  linhas.push("== 2. A IA do CRM lê o edital e propõe a ficha (D09/D36) ==");
  const rascunho = await presales.rascunharFicha(tenant, cenario.oportunidadeId, {
    viewerEmail: cenario.email,
    documentIds: [cenario.documentoId],
  });
  checar(
    "a IA leu o texto já extraído, e não o PDF de novo",
    rascunho.caracteresLidos === edital.toString("utf-8").length,
    `caracteres=${rascunho.caracteresLidos}`,
  );
  checar(
    "a chamada foi bilhetada pelo CMSaaS",
    typeof rascunho.custoUsd === "number",
    `custo=US$ ${rascunho.custoUsd}`,
  );
  checar("propôs a vertical", !!rascunho.sheet.vertical, `vertical=${rascunho.sheet.vertical}`);
  checar(
    "achou o prazo de entrega no texto",
    rascunho.sheet.deadline === "2026-09-30",
    `deadline=${rascunho.sheet.deadline}`,
  );
  checar(
    "achou a validade da proposta",
    rascunho.sheet.proposal_validity_date === "2026-12-29",
    `validade=${rascunho.sheet.proposal_validity_date}`,
  );
  checar(
    "leu a vedação de marca como neutralidade",
    rascunho.sheet.ai_orientation_mode === "Vendor-neutral",
    `modo=${rascunho.sheet.ai_orientation_mode}`,
  );
  checar(
    "identificou a modalidade",
    /preg[ãa]o/i.test(rascunho.sheet.procurement_modality ?? ""),
    `modalidade=${rascunho.sheet.procurement_modality}`,
  );
  checar(
    "a ficha proposta já está completa",
    rascunho.faltando.length === 0,
    `faltando=${JSON.stringify(rascunho.faltando)}`,
  );
  checar(
    "o documento aparece como enviável, com hash",
    rascunho.documentos.length === 1 &&
      rascunho.documentos[0].enviavel &&
      rascunho.documentos[0].sha256 === sha256,
    `docs=${rascunho.documentos.length}`,
  );

  // A confirmação da tela: arquivos explícitos, o hash conferido, uma chave por confirmação e a
  // última sequência vista.
  const confirmacao = (baseSequence: number) => ({
    documentIds: [cenario.documentoId],
    documentHashes: { [cenario.documentoId]: sha256 },
    clientRequestId: randomUUID(),
    baseSequence,
  });

  linhas.push("== 3. Ficha incompleta não envia (D09) ==");
  let recusou = false;
  let mensagem = "";
  try {
    await presales.criarDemanda(tenant, cenario.email, cenario.oportunidadeId, {
      ...confirmacao(0),
      sheet: { ...(rascunho.sheet as never), proposal_validity_date: "" },
    });
  } catch (e) {
    recusou = true;
    mensagem = e instanceof Error ? e.message : String(e);
  }
  checar("o envio é recusado ANTES de existir demanda", recusou, mensagem.slice(0, 120));
  checar(
    "e a recusa diz o que falta, em português",
    /validade da proposta/.test(mensagem),
    mensagem.slice(0, 120),
  );
  const nenhuma = await presales.listarDemandas(tenant, cenario.oportunidadeId);
  checar(
    "nenhuma demanda foi criada pela tentativa recusada",
    nenhuma.length === 0,
    `demandas=${nenhuma.length}`,
  );

  linhas.push("== 4. O envio: demanda criada aqui, entrega em segundo plano (D10) ==");
  const criada = await presales.criarDemanda(tenant, cenario.email, cenario.oportunidadeId, {
    ...confirmacao(0),
    sheet: rascunho.sheet as never,
    objective: "Precisamos do dimensionamento técnico e da proposta comercial.",
    marginPercent: 22.5,
  });
  checar(
    "a demanda nasce com sequência 1 (D26)",
    criada.sequence === 1,
    `sequence=${criada.sequence}`,
  );
  checar("e leva o documento junto", criada.documentos === 1, `documentos=${criada.documentos}`);

  // O worker é quem entrega. Esperar é a prova de que a entrega NÃO acontece no caminho síncrono.
  let demanda = (await presales.listarDemandas(tenant, cenario.oportunidadeId))[0];
  for (
    let i = 0;
    i < 30 && demanda.deliveryStatus !== "entregue" && demanda.deliveryStatus !== "falhou";
    i++
  ) {
    await espera(1000);
    demanda = (await presales.listarDemandas(tenant, cenario.oportunidadeId))[0];
  }
  checar(
    "o worker entregou de verdade",
    demanda.deliveryStatus === "entregue",
    `delivery_status=${demanda.deliveryStatus} erro=${demanda.deliveryError ?? "-"}`,
  );
  checar(
    "o estado remoto é o da fila sem dono",
    demanda.remoteStatus === "queued",
    `remote_status=${demanda.remoteStatus}`,
  );
  checar(
    "o documento subiu pelo workflow",
    demanda.documentos[0]?.uploadStatus === "enviado" ||
      demanda.documentos[0]?.uploadStatus === "ja_existia",
    `upload=${demanda.documentos[0]?.uploadStatus} erro=${demanda.documentos[0]?.uploadError ?? "-"}`,
  );

  linhas.push("== 5. O que viaja, e o que NÃO viaja (D32/D33) ==");
  const envelope = await withTenant(db, tenant, async (trx) => {
    const linha = await trx
      .selectFrom("presales_demands")
      .select(["envelope"])
      .where("id", "=", criada.id)
      .executeTakeFirstOrThrow();
    return typeof linha.envelope === "string"
      ? JSON.parse(linha.envelope)
      : (linha.envelope as Record<string, unknown>);
  });
  const texto = JSON.stringify(envelope);
  checar(
    "a empresa vai por referência, com CNPJ e raiz",
    envelope.company?.tax_id === "98765432000188" && envelope.company?.cnpj_root === "98765432",
    `cnpj=${envelope.company?.tax_id}`,
  );
  checar(
    "o retrato da oportunidade leva valor e margem",
    envelope.opportunity?.value === 780000 && envelope.opportunity?.margin_percent === 22.5,
    `valor=${envelope.opportunity?.value} margem=${envelope.opportunity?.margin_percent}`,
  );
  checar(
    "leva os riscos e a etapa",
    Array.isArray(envelope.opportunity?.risks) &&
      envelope.opportunity.risks.length === 2 &&
      !!envelope.opportunity?.stage,
    `stage=${envelope.opportunity?.stage}`,
  );
  checar(
    "o texto extraído viaja pronto (D36)",
    envelope.documents?.[0]?.extracted_text?.includes("PREGÃO ELETRÔNICO"),
    `chars=${envelope.documents?.[0]?.extracted_text?.length}`,
  );
  checar(
    "o hash do documento viaja",
    envelope.documents?.[0]?.sha256 === sha256,
    "sha256 conferido",
  );
  checar(
    "quem enviou vai por id e nome",
    !!envelope.sent_by?.crm_user_id && !!envelope.sent_by?.name,
    `quem=${envelope.sent_by?.name}`,
  );
  // D32: nenhum contato pessoal. A conferência é sobre o envelope inteiro, e não sobre o bloco da
  // empresa — um e-mail que vazasse por `sent_by` também seria contato pessoal viajando.
  checar(
    "NENHUM e-mail viaja no envelope (D32)",
    !/@/.test(texto),
    "nenhuma arroba no corpo inteiro",
  );
  checar(
    "nenhuma pessoa de contato viaja (D32)",
    !texto.includes('"people"') && !texto.includes('"contacts"'),
    "sem bloco de contatos",
  );

  linhas.push("== 6. Reenviar não duplica, e a segunda demanda é a de número 2 (D26) ==");
  await presales.reenviar(tenant, criada.id, true);
  await espera(3000);
  const apos = await presales.listarDemandas(tenant, cenario.oportunidadeId);
  checar("continua havendo UMA demanda", apos.length === 1, `demandas=${apos.length}`);
  checar(
    "e ela segue entregue",
    apos[0].deliveryStatus === "entregue",
    `status=${apos[0].deliveryStatus}`,
  );

  const segunda = await presales.criarDemanda(tenant, cenario.email, cenario.oportunidadeId, {
    ...confirmacao(1),
    sheet: { ...(rascunho.sheet as never), title: `${rascunho.sheet.title} — segundo envio` },
  });
  checar(
    "a segunda demanda da MESMA oportunidade é a 2",
    segunda.sequence === 2,
    `sequence=${segunda.sequence}`,
  );
  checar("com demand_ref próprio", segunda.demandRef !== criada.demandRef, "referências distintas");
  await espera(8000);
  const duas = await presales.listarDemandas(tenant, cenario.oportunidadeId);
  checar(
    "o histórico mostra as duas, a mais nova primeiro",
    duas.length === 2 && duas[0].sequence === 2,
    `sequencias=${duas.map((d) => d.sequence).join(",")}`,
  );

  // ---------------------------------------------------------------- limpeza
  await withTenant(db, tenant, async (trx) => {
    const ids = duas.map((d) => d.id);
    await trx.deleteFrom("presales_demand_documents").where("demand_id", "in", ids).execute();
    await trx.deleteFrom("presales_demands").where("id", "in", ids).execute();
    await trx
      .deleteFrom("document_chunks")
      .where("document_id", "=", cenario.documentoId)
      .execute();
    await trx.deleteFrom("documents").where("id", "=", cenario.documentoId).execute();
    await trx.deleteFrom("opportunities").where("id", "=", cenario.oportunidadeId).execute();
    await trx.deleteFrom("companies").where("id", "=", cenario.empresaId).execute();
  });

  console.log(linhas.join("\n"));
  console.log(`\n${passou} conferências passaram, ${falhou} falharam.`);
  await app.close();
  await db.destroy();
  process.exit(falhou === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
