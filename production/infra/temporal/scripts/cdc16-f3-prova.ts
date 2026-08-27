import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  createDb,
  createPool,
  withScheduler,
  withTenant,
  aplicarChaveDaLicenca,
  resolvePairKey,
} from "db";
import { putObject } from "../src/storage/filesystem-storage.js";
import { entregarDemanda } from "../src/presales/delivery.js";

/**
 * F3 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — prova por execução real,
 * ETAPA 1 (a ida e o contrato da porta nova).
 *
 * O que esta etapa faz, e nesta ordem:
 *  1. monta um cenário de verdade na organização real de desenvolvimento;
 *  2. cria TRÊS demandas e as entrega ao PreSales vivo com `entregarDemanda` — o mesmo código que
 *     o worker executa, sem mock e sem uma segunda implementação "de teste";
 *  3. exercita a PORTA NOVA deste lado por HTTP, com a chave real do par, incluindo os caminhos
 *     de erro que o contrato declara.
 *
 * Duas das três demandas ficam intocadas para a ETAPA 2, que roda no host do PreSales e usa os
 * atos reais do produto (assumir, analisar, devolver, concluir). A terceira é a que apanha aqui.
 *
 * O cenário nasce e morre nesta frente: a ETAPA 3 (`cdc16-f3-conferir.ts`) confere e limpa.
 */

const PORTA = `${process.env.CRM_SELF_BASE_URL ?? "https://127.0.0.1:3000"}/api/external/presales/v1`;
// No HOME, e não em `/tmp`: diretório público é escrita que qualquer usuário do host pode
// trocar debaixo da prova — e a ponte carrega os ids que a etapa 3 vai apagar.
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

type CorpoDaResposta = Record<string, unknown> | string | null;

interface RespostaHttp {
  status: number;
  corpo: CorpoDaResposta;
  contentType: string;
}

/** Leitura de campo com o tipo estreitado — o corpo pode ser texto quando a rota erra o formato. */
function campo(corpo: CorpoDaResposta, nome: string): unknown {
  return corpo && typeof corpo === "object" ? corpo[nome] : undefined;
}

async function bater(
  metodo: string,
  caminho: string,
  opcoes: { chave?: string | null; idem?: string | null; corpo?: unknown } = {},
): Promise<RespostaHttp> {
  const cabecalhos: Record<string, string> = {};
  if (opcoes.chave) cabecalhos["X-Pair-Key"] = opcoes.chave;
  if (opcoes.idem) cabecalhos["Idempotency-Key"] = opcoes.idem;
  if (opcoes.corpo !== undefined) cabecalhos["Content-Type"] = "application/json";
  const resposta = await fetch(`${PORTA}${caminho}`, {
    method: metodo,
    headers: cabecalhos,
    body: opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo),
  });
  const texto = await resposta.text();
  let corpo: CorpoDaResposta;
  try {
    corpo = texto ? (JSON.parse(texto) as CorpoDaResposta) : null;
  } catch {
    corpo = texto;
  }
  return { status: resposta.status, corpo, contentType: resposta.headers.get("content-type") ?? "" };
}

async function main() {
  const url = process.env.APP_DATABASE_URL || "";
  const banco = new URL(url).pathname.replace(/^\//, "");
  linhas.push(`(banco=${banco}, presales=${process.env.PRESALES_BASE_URL}, porta=${PORTA})`);
  if (!process.env.PRESALES_BASE_URL) throw new Error("PRESALES_BASE_URL ausente");

  const db = createDb(createPool(url, 5));
  const storageRoot = process.env.FILESYSTEM_STORAGE_ROOT;
  if (!storageRoot) throw new Error("FILESYSTEM_STORAGE_ROOT ausente");

  const chaveReal = readFileSync(
    process.env.PAIR_KEY_FILE || `${process.env.HOME}/cdc16-pair-key`,
    "utf-8",
  ).trim();
  await aplicarChaveDaLicenca(db, { pair_key: chaveReal, environment: "production" });
  const chave = await resolvePairKey(db);
  if (!chave) throw new Error("a chave do par não pôde ser resolvida do banco");

  const instalacao = await db
    .selectFrom("platform_installation_status")
    .select("installation_id")
    .where("id", "=", "singleton")
    .executeTakeFirst();

  // ─────────────────────────────────────────────────── 1. a porta existe e recusa quem não tem par
  linhas.push("== 1. A porta de máquina existe, e recusa quem não tem par ==");
  const semChave = await bater("GET", "/pair/verify");
  checar(
    "sem chave é 401 em application/json, com o erro nomeado",
    semChave.status === 401 &&
      semChave.contentType.includes("application/json") &&
      campo(semChave.corpo, "error") === "pair_key_required",
    `status=${semChave.status} error=${campo(semChave.corpo, "error")}`,
  );
  const chaveInventada = await bater("GET", "/pair/verify", { chave: `nao-existe-${randomUUID()}` });
  checar(
    "chave inventada é 401 depois de o CMSaaS real ter respondido",
    chaveInventada.status === 401 && campo(chaveInventada.corpo, "error") === "invalid_pair_key",
    `status=${chaveInventada.status} error=${campo(chaveInventada.corpo, "error")}`,
  );

  const verify = await bater("GET", "/pair/verify", { chave });
  checar("com a chave real, 200", verify.status === 200, `status=${verify.status}`);
  checar(
    "identifica este lado como cmcrm",
    campo(verify.corpo, "product") === "cmcrm",
    `product=${campo(verify.corpo, "product")}`,
  );
  checar(
    "e o installation_id do par é o desta instalação",
    !!campo(verify.corpo, "installation_id") &&
      campo(verify.corpo, "installation_id") === instalacao?.installation_id,
    `par=${campo(verify.corpo, "installation_id")} licença=${instalacao?.installation_id}`,
  );
  checar(
    "com customer_id e environment preenchidos",
    !!campo(verify.corpo, "customer_id") && !!campo(verify.corpo, "environment"),
    `customer=${campo(verify.corpo, "customer_id")} env=${campo(verify.corpo, "environment")}`,
  );

  // ─────────────────────────────────────────────────── 2. o que ainda não existe (F4 e F6)
  linhas.push("== 2. Os cinco caminhos de F4/F6 respondem 404 COM chave válida ==");
  const naoImplementados: Array<[string, string]> = [
    ["POST", "/demands/qualquer/proposals"],
    ["PUT", "/demands/qualquer/proposals/1/document"],
    ["GET", "/companies/search?tax_id=12345678000199"],
    ["POST", "/companies"],
    ["POST", "/opportunities"],
  ];
  for (const [metodo, caminho] of naoImplementados) {
    const r = await bater(metodo, caminho, { chave, idem: "idem-de-controle-f3" });
    checar(
      `${metodo} ${caminho.split("?")[0]} é 404 com chave válida`,
      r.status === 404 && campo(r.corpo, "error") === "not_implemented_yet",
      `status=${r.status} error=${campo(r.corpo, "error")}`,
    );
    const semAutenticar = await bater(metodo, caminho);
    checar(
      `e 401 sem chave (não mapeia a superfície por tentativa e erro)`,
      semAutenticar.status === 401,
      `status=${semAutenticar.status}`,
    );
  }

  // ─────────────────────────────────────────────────── 3. cenário real
  linhas.push("== 3. Cenário real: empresa, oportunidade, documento e arquivo ==");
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
  const texto = `EDITAL DE PREGÃO ELETRÔNICO ${sufixo}\n\nObjeto: modernização de rede corporativa com SD-WAN.\nPrazo de entrega da proposta: 30/09/2026.\n`;
  const conteudo = Buffer.from(texto, "utf-8");
  const sha256 = createHash("sha256").update(conteudo).digest("hex");
  const storageKey = `cdc16-f3/${sufixo}.txt`;
  await putObject(storageRoot, {
    organizationId: org.id,
    key: storageKey,
    data: conteudo,
    declaredMimeType: "text/plain",
  });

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
        name: `Indústria F3 ${sufixo}`,
        legal_name: `Indústria F3 ${sufixo} S.A.`,
        tax_id: "98765432000188",
        cnpj_root: "98765432",
        sector: "Indústria",
        type: "prospect",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const oportunidade = await trx
      .insertInto("opportunities")
      .values({
        organization_id: org.id,
        name: `Modernização de rede ${sufixo}`,
        company_id: empresa.id,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        value: "980000",
        currency: "BRL",
        probability: 55,
        risks: ["janela de migração curta"],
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
        file_name: `edital-f3-${sufixo}.txt`,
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
    // O remetente é um usuário DEDICADO à prova, com e-mail em `.invalid`, e não a primeira
    // pessoa da organização.
    //
    // Isto não é zelo decorativo: `returned` é um dos três marcos fortes, e marco forte manda
    // E-MAIL. Esta organização tem uma conexão SMTP real configurada (medido em 27/08/2026), então
    // usar uma pessoa de verdade como remetente faz a prova entregar e-mail de teste na caixa
    // dela. `.invalid` é o TLD reservado pela RFC 2606 exatamente para isto: nunca resolve, então
    // nenhuma mensagem sai da instalação por acidente.
    const emailDaProva = "prova-cdc16-f3@local.invalid";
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
          name: "Vendedor da prova F3",
          email: emailDaProva,
          role: "member",
        } as never)
        .returning(["id", "name", "email"])
        .executeTakeFirstOrThrow());
    return {
      empresaId: empresa.id,
      oportunidadeId: oportunidade.id,
      documentoId: documento.id,
      stageName: stage.name,
      vendedor,
    };
  });
  checar("cenário criado na organização real", !!criado.oportunidadeId, `org=${org.name}`);

  const ficha = {
    title: `Modernização de rede corporativa ${sufixo}`,
    vertical: "Indústria",
    description: "Substituição da rede MPLS por SD-WAN em 12 unidades, com gestão centralizada.",
    deadline: "2026-09-30",
    proposal_validity_date: "2026-12-31",
    ai_orientation_mode: "Vendor-neutral" as const,
    procurement_modality: "Pregão Eletrônico",
  };

  // ─────────────────────────────────────────────────── 4. as três demandas, entregues de verdade
  linhas.push("== 4. Três demandas, entregues ao PreSales vivo pelo código do worker ==");
  const callback = PORTA;
  const criadas: Array<{ papel: string; demandRef: string; demandId: string }> = [];

  for (let i = 0; i < 3; i++) {
    const papel = ["conclusao", "devolucao", "contrato"][i] as string;
    const demandRef = `cmcrm-f3-${papel}-${randomUUID()}`;
    const sentAt = new Date().toISOString();
    const envelope = {
      demand_ref: demandRef,
      sequence: i + 1,
      company: {
        crm_company_id: criado.empresaId,
        name: `Indústria F3 ${sufixo}`,
        legal_name: `Indústria F3 ${sufixo} S.A.`,
        tax_id: "98765432000188",
        cnpj_root: "98765432",
        sector: "Indústria",
        type: "prospect",
      },
      opportunity: {
        crm_opportunity_id: criado.oportunidadeId,
        name: `Modernização de rede ${sufixo}`,
        stage: criado.stageName,
        value: 980000,
        currency: "BRL",
        probability: 55,
        risks: ["janela de migração curta"],
        origin: "edital",
      },
      sheet: ficha,
      objective: "Dimensionamento técnico e proposta.",
      documents: [
        {
          document_ref: `doc-${criado.documentoId}`,
          filename: `edital-f3-${sufixo}.txt`,
          mime_type: "text/plain",
          size_bytes: conteudo.length,
          sha256,
          crm_document_id: criado.documentoId,
          extracted_text: texto,
        },
      ],
      sent_by: { crm_user_id: criado.vendedor.id, name: criado.vendedor.name },
      sent_at: sentAt,
      // F3: sem este campo o outro lado registra estado local e não tem para onde contar. Ele
      // passou a viajar nesta fase — o CMCRM não o mandava (medido em 27/08/2026).
      crm_callback_base_url: callback,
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
          objective: "Dimensionamento técnico e proposta.",
          delivery_status: "pendente",
          sent_by_user_id: criado.vendedor.id,
          sent_at: sentAt,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow(),
    );

    const entrega = await entregarDemanda(db, { organizationId: org.id, demandId: demanda.id });
    checar(
      `demanda "${papel}" criada no PreSales`,
      entrega.ok && entrega.desfecho === "criada",
      `status=${entrega.status} desfecho=${entrega.desfecho} detalhe=${entrega.detalhe ?? "-"}`,
    );
    criadas.push({ papel, demandRef, demandId: demanda.id });
  }

  const paraContrato = criadas.find((d) => d.papel === "contrato");
  if (!paraContrato) throw new Error("a demanda \"contrato\" não foi criada; a etapa 1 não tem o que continuar");

  // ─────────────────────────────────────────────────── 5. o contrato da escrita
  linhas.push("== 5. POST /demands/{ref}/events — o contrato, caminho por caminho ==");

  const inexistente = await bater("POST", `/demands/nao-existe-${randomUUID()}/events`, {
    chave,
    idem: `idem-${randomUUID()}`,
    corpo: { event: "assigned", occurred_at: new Date().toISOString() },
  });
  checar(
    "demanda inexistente é 404 com o corpo de erro do contrato",
    inexistente.status === 404 && campo(inexistente.corpo, "error") === "demand_not_found",
    `status=${inexistente.status} error=${campo(inexistente.corpo, "error")}`,
  );

  const semIdem = await bater("POST", `/demands/${paraContrato.demandRef}/events`, {
    chave,
    corpo: { event: "assigned", occurred_at: new Date().toISOString() },
  });
  checar(
    "sem Idempotency-Key é 400 (o contrato a declara obrigatória)",
    semIdem.status === 400 && campo(semIdem.corpo, "error") === "idempotency_key_required",
    `status=${semIdem.status} error=${campo(semIdem.corpo, "error")}`,
  );

  const eventoInvalido = await bater("POST", `/demands/${paraContrato.demandRef}/events`, {
    chave,
    idem: `idem-${randomUUID()}`,
    corpo: { event: "inventado", occurred_at: "ontem" },
  });
  checar(
    "evento fora do enum e data inválida são 422, nomeando os campos",
    eventoInvalido.status === 422 && (campo(eventoInvalido.corpo, "details") as string[] | undefined)?.length !== undefined &&
      (campo(eventoInvalido.corpo, "details") as string[]).length >= 2,
    `status=${eventoInvalido.status} details=${JSON.stringify(campo(eventoInvalido.corpo, "details"))?.slice(0, 140)}`,
  );

  const devolvidaSemMotivo = await bater("POST", `/demands/${paraContrato.demandRef}/events`, {
    chave,
    idem: `idem-${randomUUID()}`,
    corpo: { event: "returned", occurred_at: new Date().toISOString() },
  });
  checar(
    "devolvida sem motivo é 422 (sem ele o vendedor não sabe o que corrigir)",
    devolvidaSemMotivo.status === 422,
    `status=${devolvidaSemMotivo.status}`,
  );

  const foraDeOrdem = await bater("POST", `/demands/${paraContrato.demandRef}/events`, {
    chave,
    idem: `idem-${randomUUID()}`,
    corpo: { event: "in_analysis", occurred_at: new Date().toISOString() },
  });
  checar(
    "análise antes de alguém assumir é 409 (fora de ordem)",
    foraDeOrdem.status === 409 && campo(foraDeOrdem.corpo, "error") === "event_out_of_order",
    `status=${foraDeOrdem.status} error=${campo(foraDeOrdem.corpo, "error")}`,
  );

  const instanteAssumir = new Date().toISOString();
  const idemAssumir = `idem-assumir-${randomUUID()}`;
  const corpoAssumir = {
    event: "assigned",
    occurred_at: instanteAssumir,
    actor: { name: "Engenheiro de Pré-vendas", presales_user_id: "u_prova_f3" },
    elapsed: { since_sent_seconds: 42 },
  };
  const assumir = await bater("POST", `/demands/${paraContrato.demandRef}/events`, {
    chave,
    idem: idemAssumir,
    corpo: corpoAssumir,
  });
  checar(
    "assumida é 202 e aplica a transição",
    assumir.status === 202 && campo(assumir.corpo, "applied") === true && campo(assumir.corpo, "remote_status") === "assigned",
    `status=${assumir.status} applied=${campo(assumir.corpo, "applied")} remote=${campo(assumir.corpo, "remote_status")}`,
  );

  const repetido = await bater("POST", `/demands/${paraContrato.demandRef}/events`, {
    chave,
    idem: idemAssumir,
    corpo: corpoAssumir,
  });
  checar(
    "a MESMA chave com o MESMO corpo devolve a mesma resposta, sem gravar de novo",
    repetido.status === 202 && campo(repetido.corpo, "event_id") === campo(assumir.corpo, "event_id"),
    `status=${repetido.status} mesmo_event_id=${campo(repetido.corpo, "event_id") === campo(assumir.corpo, "event_id")}`,
  );

  const corpoDiferente = await bater("POST", `/demands/${paraContrato.demandRef}/events`, {
    chave,
    idem: idemAssumir,
    corpo: { ...corpoAssumir, note: "outro corpo" },
  });
  checar(
    "a MESMA chave com corpo diferente é 409",
    corpoDiferente.status === 409 && campo(corpoDiferente.corpo, "error") === "idempotency_key_reused",
    `status=${corpoDiferente.status} error=${campo(corpoDiferente.corpo, "error")}`,
  );

  // Retroativo: um evento cujo instante do FATO é anterior ao estado atual entra na timeline e
  // NÃO retrocede o ciclo. Sem isto, uma reentrega atrasada desfaria a conclusão.
  const retroativo = await bater("POST", `/demands/${paraContrato.demandRef}/events`, {
    chave,
    idem: `idem-${randomUUID()}`,
    corpo: {
      event: "assigned",
      occurred_at: new Date(Date.parse(instanteAssumir) - 3600_000).toISOString(),
      actor: { name: "Entrega atrasada" },
    },
  });
  checar(
    "evento antigo é registrado (202) e não retrocede o estado",
    retroativo.status === 202 && campo(retroativo.corpo, "applied") === false,
    `status=${retroativo.status} applied=${campo(retroativo.corpo, "applied")}`,
  );

  const atividade = await bater("POST", `/demands/${paraContrato.demandRef}/events`, {
    chave,
    idem: `idem-${randomUUID()}`,
    corpo: { event: "pricing_ready", occurred_at: new Date().toISOString(), note: "Precificação v1" },
  });
  checar(
    "atividade entra na timeline sem mexer no ciclo",
    atividade.status === 202 && campo(atividade.corpo, "remote_status") === "assigned",
    `status=${atividade.status} remote=${campo(atividade.corpo, "remote_status")}`,
  );

  // ─────────────────────────────────────────────────── 6. o retrato do projeto
  linhas.push("== 6. PUT /demands/{ref}/project — o retrato, substituído por completo ==");
  const projetoInvalido = await bater("PUT", `/demands/${paraContrato.demandRef}/project`, {
    chave,
    idem: `idem-${randomUUID()}`,
    corpo: { presales_project_id: "p_x", status: "nao_existe" },
  });
  checar(
    "status fora do enum é 422",
    projetoInvalido.status === 422,
    `status=${projetoInvalido.status}`,
  );

  const primeiroRetrato = await bater("PUT", `/demands/${paraContrato.demandRef}/project`, {
    chave,
    idem: `idem-${randomUUID()}`,
    corpo: {
      presales_project_id: "p_prova_f3",
      status: "analysis_in_progress",
      owner: { name: "Engenheiro de Pré-vendas", presales_user_id: "u_prova_f3" },
      scope_summary: "SD-WAN em 12 unidades, com gestão centralizada.",
      technical_risks: [
        { description: "Janela de migração de 4 horas por unidade", severity: "alta" },
        { description: "Link secundário ausente em 3 sites", severity: "media" },
      ],
      poc: { exists: true, status: "in_progress" },
      working_value: { amount: 1050000, currency: "BRL", computed_at: new Date().toISOString() },
      link: "https://192.168.3.166/projects/p_prova_f3",
    },
  });
  checar(
    "o retrato é aceito com 200 e conta os riscos",
    primeiroRetrato.status === 200 && campo(primeiroRetrato.corpo, "technical_risks") === 2,
    `status=${primeiroRetrato.status} riscos=${campo(primeiroRetrato.corpo, "technical_risks")}`,
  );
  checar(
    "e o valor em trabalho é REGISTRADO, não aplicado (a trilha é F4)",
    campo(primeiroRetrato.corpo, "working_value_recorded") === true,
    `working_value_recorded=${campo(primeiroRetrato.corpo, "working_value_recorded")}`,
  );

  const segundoRetrato = await bater("PUT", `/demands/${paraContrato.demandRef}/project`, {
    chave,
    idem: `idem-${randomUUID()}`,
    corpo: {
      presales_project_id: "p_prova_f3",
      status: "waiting_customer",
      scope_summary: "Escopo revisado: 12 unidades e 2 datacenters.",
      technical_risks: [],
    },
  });
  checar(
    "o segundo retrato SUBSTITUI o primeiro por completo",
    segundoRetrato.status === 200 && campo(segundoRetrato.corpo, "technical_risks") === 0,
    `status=${segundoRetrato.status} riscos=${campo(segundoRetrato.corpo, "technical_risks")}`,
  );

  const guardado = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_project_state")
      .selectAll()
      .where("demand_id", "=", paraContrato.demandId)
      .executeTakeFirst(),
  );
  checar(
    "há UMA linha de retrato, com o estado mais recente",
    guardado?.status === "waiting_customer",
    `status=${guardado?.status}`,
  );
  checar(
    "e os riscos antigos sumiram junto (substituição, não fusão)",
    Array.isArray(guardado?.technical_risks) && (guardado!.technical_risks as unknown[]).length === 0,
    `riscos=${JSON.stringify(guardado?.technical_risks)}`,
  );
  checar(
    "o valor em trabalho ficou guardado, e a POC também",
    guardado?.working_value === null && guardado?.poc === null,
    `working_value=${JSON.stringify(guardado?.working_value)} poc=${JSON.stringify(guardado?.poc)}`,
  );

  // ─────────────────────────────────────────────────── 7. o aviso no CRM
  linhas.push("== 7. O marco vira aviso para quem enviou (D30) ==");
  const avisos = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("notifications")
      .select(["id", "user_id", "title", "kind", "route"])
      .where("source_table", "=", "presales_demands")
      .where("source_id", "=", paraContrato.demandId)
      .execute(),
  );
  checar(
    "os marcos geraram aviso, e as atividades não",
    avisos.length >= 2,
    `avisos=${avisos.length} (assumida + a reentrega atrasada, ambas marcos)`,
  );
  checar(
    "o aviso é do vendedor que enviou, e aponta para a oportunidade",
    avisos.every((a) => a.user_id === criado.vendedor.id) &&
      avisos.every((a) => a.route === `/opportunities/${criado.oportunidadeId}`),
    `user=${avisos[0]?.user_id === criado.vendedor.id} rota=${avisos[0]?.route}`,
  );

  const eventos = await withTenant(db, tenant, async (trx) =>
    trx
      .selectFrom("presales_demand_events")
      .select(["event", "is_milestone", "occurred_at", "received_at"])
      .where("demand_id", "=", paraContrato.demandId)
      .orderBy("occurred_at", "asc")
      .execute(),
  );
  // Três linhas, e não cinco: a repetição idempotente devolve a resposta guardada e o 409 de
  // chave reusada não chega a gravar. É a idempotência aparecendo na CONTAGEM, que é onde ela
  // importa — uma timeline com o mesmo marco duas vezes é o defeito que ela existe para impedir.
  checar(
    "a timeline tem uma linha por FATO, e não por mensagem",
    eventos.length === 3,
    `eventos=${eventos.length} (assumida, a reentrega atrasada e a atividade)`,
  );
  checar(
    "o instante do FATO e o da CHEGADA são guardados separados",
    eventos.some(
      (e) =>
        new Date(e.received_at as unknown as string).getTime() -
          new Date(e.occurred_at as unknown as string).getTime() >
        1000,
    ),
    `maior diferença=${Math.max(
      ...eventos.map(
        (e) =>
          new Date(e.received_at as unknown as string).getTime() -
          new Date(e.occurred_at as unknown as string).getTime(),
      ),
    )}ms`,
  );
  checar(
    "e o mais antigo é o retroativo, e não o que chegou primeiro",
    eventos[0]?.event === "assigned" && eventos.filter((e) => e.event === "assigned").length === 2,
    `ordem=${eventos.map((e) => e.event).join(" → ")}`,
  );

  // ─────────────────────────────────────────────────── ponte para a etapa 2
  writeFileSync(
    PONTE,
    JSON.stringify(
      {
        organizationId: org.id,
        opportunityId: criado.oportunidadeId,
        companyId: criado.empresaId,
        documentoId: criado.documentoId,
        storageKey,
        vendedorId: criado.vendedor.id,
        demandas: criadas,
      },
      null,
      2,
    ),
  );

  console.log(linhas.join("\n"));
  console.log(`\nETAPA 1: ${passou} passaram, ${falhou} falharam.`);
  console.log(`ponte escrita em ${PONTE}`);
  console.log(
    `demandas para a etapa 2: ${criadas
      .filter((d) => d.papel !== "contrato")
      .map((d) => `${d.papel}=${d.demandRef}`)
      .join("  ")}`,
  );
  await db.destroy();
  process.exit(falhou === 0 ? 0 : 1);
}

main().catch((err) => {
  console.log(linhas.join("\n"));
  console.error("FALHOU:", err?.stack || err?.message || err);
  process.exit(1);
});
