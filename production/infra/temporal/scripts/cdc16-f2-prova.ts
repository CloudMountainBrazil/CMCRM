import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createDb, createPool, withScheduler, withTenant, aplicarChaveDaLicenca, lerEstadoDoPar, resolvePairKey, type Database } from "db";
import { putObject } from "../src/storage/filesystem-storage.js";
import { entregarDemanda, subirDocumento, reconciliarDemanda, verificarParDoPresales } from "../src/presales/delivery.js";
import { lerDemanda, criarDemanda, subirConteudo } from "../src/presales/port-client.js";

/**
 * F2 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — prova por execução real.
 *
 * Fala com o **PreSales vivo** (a porta que a F1 publicou em 27/08), com a chave real do par,
 * usando o MESMO código que o worker executa: `entregarDemanda`, `subirDocumento` e
 * `reconciliarDemanda` de `src/presales/delivery.ts`. Não há mock, e não há uma segunda
 * implementação "de teste" do envio — provar uma cópia provaria a cópia.
 *
 * O cenário nasce e morre aqui: empresa, oportunidade, documento e o arquivo no storage são
 * criados com ids próprios e removidos no fim, dentro da organização real de desenvolvimento.
 */

const BASE_ESPERADA = process.env.PRESALES_BASE_URL;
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
  const banco = new URL(url).pathname.replace(/^\//, "");
  linhas.push(`(banco=${banco}, presales=${BASE_ESPERADA})`);
  if (!BASE_ESPERADA) throw new Error("PRESALES_BASE_URL ausente — a prova precisa do endereço real");

  const db = createDb(createPool(url, 5));
  const storageRoot = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!storageRoot) throw new Error("FILESYSTEM_STORAGE_ROOT ausente");

  // ------------------------------------------------------------------ 1. a chave, pelo caminho real
  linhas.push("== 1. A chave do par entra pelo caminho da licença (D39) ==");
  const chaveReal = readFileSync(process.env.PAIR_KEY_FILE || `${process.env.HOME}/cdc16-pair-key`, "utf-8").trim();

  // Sem chave nenhuma primeiro: é o estado de quem não tem par, e o que ele produz importa.
  await aplicarChaveDaLicenca(db, {});
  const semChave = await lerEstadoDoPar(db);
  checar("sem par, o estado não tem chave", semChave.hasKey === false, `hasKey=${semChave.hasKey}`);
  checar("e o envio não tem como acontecer", (await resolvePairKey(db)) === null, "resolvePairKey devolveu null");

  // Agora a licença traz a chave — é literalmente o objeto que `runCmsaasHeartbeat` passa depois de
  // a assinatura Ed25519 ter verificado.
  const aplicada = await aplicarChaveDaLicenca(db, { pair_key: chaveReal, environment: "development" });
  checar("a chave da licença é guardada", aplicada.estado === "recebida", `estado=${aplicada.estado}`);
  const comChave = await lerEstadoDoPar(db);
  checar("o estado passa a ter chave", comChave.hasKey === true, `hint=${comChave.keyHint}`);
  checar("a chave guardada é a mesma, decifrada", (await resolvePairKey(db)) === chaveReal, "igualdade byte a byte");
  checar("a chave NÃO fica em claro no banco", await chaveNaoEstaEmClaro(db, chaveReal), "coluna cifrada conferida");
  checar("a mesma chave de novo não é 'recebida' outra vez", (await aplicarChaveDaLicenca(db, { pair_key: chaveReal, environment: "development" })).estado === "mantida", "idempotente");

  // ------------------------------------------------------------------ 2. o par, contra o PreSales vivo
  linhas.push("== 2. O par verificado contra a porta viva (F1) ==");
  const verificacao = await verificarParDoPresales(db);
  checar("pair/verify responde 200", verificacao.status === 200, `status=${verificacao.status} erro=${verificacao.erro ?? "-"}`);
  checar("a fila do outro lado está de pé", verificacao.queueEnabled === true, `queue_enabled=${verificacao.queueEnabled}`);
  const estado = await lerEstadoDoPar(db);
  checar("o retrato do outro lado foi guardado", estado.presalesInstallationId === "inst_presales_dev", `installation=${estado.presalesInstallationId}`);
  checar("o cruzamento de ambientes é derivado dos dois lados (D03)", estado.crossEnvironment === (estado.environment !== estado.presalesEnvironment), `local=${estado.environment} remoto=${estado.presalesEnvironment} cruzado=${estado.crossEnvironment}`);

  // ------------------------------------------------------------------ 3. a ficha (D09)
  // A ficha e suas recusas são provadas onde a decisão mora: `test/unit/presales-sheet.spec.ts`
  // (13 casos) e a prova de serviço, que roda a IA real. Aqui ela é só o conteúdo que viaja —
  // importar a definição da API para dentro do worker atravessaria a fronteira dos pacotes.
  const fichaCompleta = {
    title: "Registro de preços para solução de videomonitoramento",
    vertical: "Governo",
    description: "Fornecimento, instalação e manutenção de solução de videomonitoramento urbano, com central de operações.",
    deadline: "2026-09-30",
    proposal_validity_date: "2026-12-31",
    ai_orientation_mode: "Vendor-neutral" as const,
    procurement_modality: "Pregão Eletrônico",
    procurement_subtype: "Registro de Preços",
  };

  // ------------------------------------------------------------------ 4. cenário real no banco
  linhas.push("== 4. Cenário real: empresa, oportunidade, documento e arquivo ==");
  // `organizations` tem RLS: sem GUC nenhum a consulta volta vazia, e não é erro de dado — é o
  // isolamento funcionando. O caminho legítimo de quem precisa varrer tenants é o de scheduler,
  // que é o mesmo que a varredura de SLA e o expurgo já usam.
  const org = await withScheduler(db, async (trx) =>
    trx.selectFrom("organizations").select(["id", "name"]).orderBy("created_at", "asc").limit(1).executeTakeFirstOrThrow(),
  );
  const tenant = { organizationId: org.id };
  const sufixo = randomUUID().slice(0, 8);
  const conteudo = Buffer.from(
    `EDITAL DE PREGÃO ELETRÔNICO ${sufixo}\n\nObjeto: registro de preços para solução de videomonitoramento urbano.\nPrazo de entrega da proposta: 30/09/2026.\nValidade da proposta: 90 dias.\n`,
    "utf-8",
  );
  const sha256 = createHash("sha256").update(conteudo).digest("hex");
  const storageKey = `cdc16-f2/${sufixo}.txt`;
  await putObject(storageRoot, { organizationId: org.id, key: storageKey, data: conteudo, declaredMimeType: "text/plain" });

  const criado = await withTenant(db, tenant, async (trx) => {
    const pipeline = await trx.selectFrom("pipelines").select(["id"]).limit(1).executeTakeFirstOrThrow();
    const stage = await trx.selectFrom("stages").select(["id", "name"]).where("pipeline_id", "=", pipeline.id).orderBy("stage_order", "asc").limit(1).executeTakeFirstOrThrow();
    const empresa = await trx
      .insertInto("companies")
      .values({
        organization_id: org.id,
        name: `Prefeitura de Prova ${sufixo}`,
        legal_name: `Município de Prova ${sufixo}`,
        tax_id: "12345678000199",
        cnpj_root: "12345678",
        sector: "Governo",
        type: "orgao-publico",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const oportunidade = await trx
      .insertInto("opportunities")
      .values({
        organization_id: org.id,
        name: `Videomonitoramento ${sufixo}`,
        company_id: empresa.id,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        value: "450000",
        currency: "BRL",
        probability: 60,
        risks: ["prazo curto"],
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
        file_name: `edital-${sufixo}.txt`,
        storage_key: storageKey,
        declared_mime_type: "text/plain",
        detected_mime_type: "text/plain",
        size_bytes: conteudo.length,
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
        end_offset: conteudo.length,
        text: conteudo.toString("utf-8"),
        embedding_model: "prova",
        embedding: `[${new Array(1536).fill(0).join(",")}]` as never,
      })
      .execute();
    return { empresaId: empresa.id, oportunidadeId: oportunidade.id, documentoId: documento.id, stageName: stage.name };
  });
  checar("cenário criado na organização real", !!criado.oportunidadeId, `org=${org.name}`);

  // ------------------------------------------------------------------ 5. a demanda, e a entrega real
  linhas.push("== 5. A entrega, contra o PreSales vivo ==");
  const demandRef = `cmcrm-1-${randomUUID()}`;
  const idempotencyKey = `cmcrm-demand-${demandRef}`;
  const sentAt = new Date().toISOString();
  const envelope = {
    demand_ref: demandRef,
    sequence: 1,
    company: {
      crm_company_id: criado.empresaId,
      name: `Prefeitura de Prova ${sufixo}`,
      legal_name: `Município de Prova ${sufixo}`,
      tax_id: "12345678000199",
      cnpj_root: "12345678",
      sector: "Governo",
      type: "orgao-publico",
    },
    opportunity: {
      crm_opportunity_id: criado.oportunidadeId,
      name: `Videomonitoramento ${sufixo}`,
      stage: criado.stageName,
      value: 450000,
      currency: "BRL",
      probability: 60,
      margin_percent: 18.5,
      risks: ["prazo curto"],
      origin: "edital",
    },
    sheet: fichaCompleta,
    objective: "Precisamos do dimensionamento técnico e da proposta.",
    documents: [
      {
        document_ref: `doc-${criado.documentoId}`,
        filename: `edital-${sufixo}.txt`,
        mime_type: "text/plain",
        size_bytes: conteudo.length,
        sha256,
        crm_document_id: criado.documentoId,
        extracted_text: conteudo.toString("utf-8"),
      },
    ],
    sent_by: { crm_user_id: "prova", name: "Prova da F2" },
    sent_at: sentAt,
  };

  const demanda = await withTenant(db, tenant, async (trx) =>
    trx
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: criado.oportunidadeId,
        company_id: criado.empresaId,
        demand_ref: demandRef,
        sequence: 1,
        idempotency_key: idempotencyKey,
        envelope: JSON.stringify(envelope),
        sheet: JSON.stringify(fichaCompleta),
        objective: "Precisamos do dimensionamento técnico e da proposta.",
        delivery_status: "pendente",
        sent_at: sentAt,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow(),
  );
  const demandaDoc = await withTenant(db, tenant, async (trx) =>
    trx
      .insertInto("presales_demand_documents")
      .values({
        organization_id: org.id,
        demand_id: demanda.id,
        document_id: criado.documentoId,
        document_ref: `doc-${criado.documentoId}`,
        filename: `edital-${sufixo}.txt`,
        mime_type: "text/plain",
        size_bytes: conteudo.length,
        sha256,
        extracted_chars: conteudo.length,
        upload_status: "pendente",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow(),
  );

  const entrega = await entregarDemanda(db, { organizationId: org.id, demandId: demanda.id });
  checar("a demanda foi CRIADA no PreSales", entrega.ok && entrega.desfecho === "criada", `status=${entrega.status} desfecho=${entrega.desfecho} detalhe=${entrega.detalhe ?? "-"}`);
  const apos = await withTenant(db, tenant, async (trx) =>
    trx.selectFrom("presales_demands").select(["delivery_status", "delivered_at", "remote_status", "delivery_attempts"]).where("id", "=", demanda.id).executeTakeFirstOrThrow(),
  );
  checar("o estado local vira 'entregue'", apos.delivery_status === "entregue", `delivery_status=${apos.delivery_status}`);
  checar("e o estado REMOTO é o da fila sem dono", apos.remote_status === "queued", `remote_status=${apos.remote_status}`);

  linhas.push("== 6. A retentativa é segura: mesma chave, mesmo corpo (D10) ==");
  await withTenant(db, tenant, async (trx) => {
    await trx.updateTable("presales_demands").set({ delivery_status: "pendente" }).where("id", "=", demanda.id).execute();
  });
  const reentrega = await entregarDemanda(db, { organizationId: org.id, demandId: demanda.id });
  checar("reenviar devolve 200, e não cria outra demanda", reentrega.ok && reentrega.status === 200 && reentrega.desfecho === "ja_existia", `status=${reentrega.status} desfecho=${reentrega.desfecho}`);

  const chave = (await resolvePairKey(db))!;
  const corpoDiferente = await criarDemanda(chave, idempotencyKey, JSON.stringify({ ...envelope, sent_at: new Date().toISOString() }));
  checar("a MESMA chave com corpo diferente é 409", corpoDiferente.status === 409, `status=${corpoDiferente.status}`);

  linhas.push("== 7. Ficha incompleta: o outro lado recusa com 422 e diz o que falta ==");
  const refIncompleta = `cmcrm-x-${randomUUID()}`;
  const incompleta = await criarDemanda(chave, `cmcrm-demand-${refIncompleta}`, JSON.stringify({
    ...envelope,
    demand_ref: refIncompleta,
    sheet: { title: "Sem o resto", vertical: "Governo" },
    documents: [],
  }));
  checar("ficha incompleta é 422", incompleta.status === 422, `status=${incompleta.status}`);
  checar("e o 422 nomeia os campos que faltam", Array.isArray(incompleta.corpo?.details) && incompleta.corpo!.details!.length > 0, `details=${JSON.stringify(incompleta.corpo?.details)?.slice(0, 120)}`);

  linhas.push("== 8. O upload do binário, um a um (D11) ==");
  const upload = await subirDocumento(db, { organizationId: org.id, demandDocumentId: demandaDoc.id });
  checar("o conteúdo sobe e é aceito (201)", upload.ok && upload.desfecho === "enviado", `status=${upload.status} desfecho=${upload.desfecho} detalhe=${upload.detalhe ?? "-"}`);

  const reenvioMesmoConteudo = await subirConteudo(chave, demandRef, `doc-${criado.documentoId}`, conteudo);
  checar("o mesmo conteúdo de novo devolve 200 sem regravar", reenvioMesmoConteudo.status === 200, `status=${reenvioMesmoConteudo.status}`);

  const hashErrado = await subirConteudo(chave, demandRef, `doc-${criado.documentoId}`, Buffer.from("conteúdo trocado", "utf-8"));
  checar("conteúdo que não bate com o sha256 declarado é 422", hashErrado.status === 422, `status=${hashErrado.status}`);

  const naoDeclarado = await subirConteudo(chave, demandRef, "doc-inexistente", conteudo);
  checar("documento não declarado é 404", naoDeclarado.status === 404, `status=${naoDeclarado.status}`);

  linhas.push("== 9. O que o outro lado guardou é o que foi enviado ==");
  const remota = await lerDemanda(chave, demandRef);
  checar("a demanda existe lá, pelo demand_ref gerado aqui", remota.status === 200 && remota.corpo?.demand_ref === demandRef, `status=${remota.status} ref=${remota.corpo?.demand_ref}`);
  checar("está na fila, sem dono", remota.corpo?.status === "queued", `status=${remota.corpo?.status}`);
  checar("e ainda sem projeto (o projeto nasce ao ser assumida)", !remota.corpo?.presales_project_id, `project=${remota.corpo?.presales_project_id ?? "nenhum"}`);
  // due_at não vem preenchido: o SLA é a F5, e afirmar prazo aqui seria inventar.
  checar("due_at continua vazio (o SLA é a F5)", !remota.corpo?.due_at, `due_at=${remota.corpo?.due_at ?? "vazio"}`);

  const rec = await reconciliarDemanda(db, { organizationId: org.id, demandId: demanda.id });
  checar("a reconciliação lê o estado real", rec.ok && rec.remoteStatus === "queued", `remoteStatus=${rec.remoteStatus}`);

  linhas.push("== 10. Sem par, não se manda nada ==");
  await aplicarChaveDaLicenca(db, { environment: "development" });
  const semPar = await lerEstadoDoPar(db);
  checar("a chave sai quando a licença deixa de trazê-la", semPar.hasKey === false, `hasKey=${semPar.hasKey} removida_em=${semPar.keyRemovedAt}`);
  checar("e o retrato da fila some junto", semPar.queueEnabled === null, `queue_enabled=${semPar.queueEnabled}`);
  const refSemPar = `cmcrm-y-${randomUUID()}`;
  const demandaSemPar = await withTenant(db, tenant, async (trx) =>
    trx
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: criado.oportunidadeId,
        company_id: criado.empresaId,
        demand_ref: refSemPar,
        sequence: 2,
        idempotency_key: `cmcrm-demand-${refSemPar}`,
        envelope: JSON.stringify({ ...envelope, demand_ref: refSemPar, sequence: 2 }),
        sheet: JSON.stringify(fichaCompleta),
        delivery_status: "pendente",
        sent_at: new Date().toISOString(),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow(),
  );
  const tentativaSemPar = await entregarDemanda(db, { organizationId: org.id, demandId: demandaSemPar.id });
  checar("a entrega sem par falha, e diz por quê", !tentativaSemPar.ok && tentativaSemPar.desfecho === "sem_par", `desfecho=${tentativaSemPar.desfecho}`);

  // Devolve a chave: o host de desenvolvimento continua integrado depois da prova.
  await aplicarChaveDaLicenca(db, { pair_key: chaveReal, environment: "development" });

  // ------------------------------------------------------------------ limpeza
  await withTenant(db, tenant, async (trx) => {
    await trx.deleteFrom("presales_demand_documents").where("demand_id", "in", [demanda.id, demandaSemPar.id]).execute();
    await trx.deleteFrom("presales_demands").where("id", "in", [demanda.id, demandaSemPar.id]).execute();
    await trx.deleteFrom("document_chunks").where("document_id", "=", criado.documentoId).execute();
    await trx.deleteFrom("documents").where("id", "=", criado.documentoId).execute();
    await trx.deleteFrom("opportunities").where("id", "=", criado.oportunidadeId).execute();
    await trx.deleteFrom("companies").where("id", "=", criado.empresaId).execute();
  });

  console.log(linhas.join("\n"));
  console.log(`\n${passou} conferências passaram, ${falhou} falharam.`);
  console.log(`A demanda ${demandRef} fica na fila do PreSales de propósito: é a prova viva do envio.`);
  await db.destroy();
  process.exit(falhou === 0 ? 0 : 1);
}

/** A coluna guarda ciphertext, e nunca a chave: quem lê o banco não encontra a chave por busca. */
async function chaveNaoEstaEmClaro(db: ReturnType<typeof createDb>, chave: string): Promise<boolean> {
  const linha = await (db as unknown as import("kysely").Kysely<Database>)
    .selectFrom("platform_presales_pair")
    .select(["pair_key_encrypted"])
    .where("id", "=", "singleton")
    .executeTakeFirst();
  const cifrada = linha?.pair_key_encrypted ?? "";
  // O formato de `integrations-security` é `iv:authTag:ciphertext`, tudo em base64 (o `v1:` do
  // CMSaaS é outro esquema, de outro repositório): três partes, e a chave em lugar nenhum delas.
  const partes = cifrada.split(":");
  return partes.length === 3 && partes.every((p) => p.length > 0) && !cifrada.includes(chave);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
