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
import { entregarDemanda } from "../src/presales/delivery.js";

/**
 * F4 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — prova por execução real,
 * ETAPA 1: o contrato da proposta e a trilha de valor, exercitados por HTTP contra a porta viva.
 *
 * O que esta etapa faz, nesta ordem:
 *  1. confere que os DOIS caminhos da F4 deixaram de responder 404 e que os TRÊS da F6 continuam
 *     respondendo — porque "implementei" e "existe pela metade" se parecem quando ninguém mede;
 *  2. monta um cenário real: empresa, oportunidade com valor, e um PRODUTO no catálogo com código,
 *     que é o que faz o casamento de itens (D23) ter contra o que casar;
 *  3. cria duas demandas e as entrega ao PreSales vivo com `entregarDemanda`, o mesmo código que o
 *     worker roda;
 *  4. bate na porta com propostas de verdade e percorre todos os caminhos de erro do contrato;
 *  5. confere o efeito: valor da oportunidade sobrescrito, trilha gravada, itens casados.
 *
 * A segunda demanda fica INTOCADA para a ETAPA 2, que roda no host do PreSales e gera a proposta
 * pelos atos reais do produto. A ETAPA 3 confere e limpa.
 */

const PORTA = `${process.env.CRM_SELF_BASE_URL ?? "https://127.0.0.1:3000"}/api/external/presales/v1`;

/**
 * O endereço que VIAJA no envelope, e que é diferente do endereço por onde este script bate.
 *
 * `PORTA` é local (127.0.0.1) porque a prova roda no mesmo host da API. O `crm_callback_base_url`
 * NÃO pode ser esse: do lado do PreSales, `127.0.0.1` é ELE MESMO, e o guarda de SSRF de lá
 * recusa — corretamente. A F3 pagou exatamente esse acidente, e ele voltou aqui na primeira
 * execução desta prova: o comportamento estava certo e o cenário, errado.
 */
const CALLBACK = `${process.env.CRM_PUBLIC_BASE_URL ?? "https://192.168.3.197:3000"}/api/external/presales/v1`;
const PONTE = process.env.PONTE_F4 ?? `${process.env.HOME}/cdc16-f4-ponte.json`;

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

function campo(corpo: CorpoDaResposta, nome: string): unknown {
  return corpo && typeof corpo === "object" ? corpo[nome] : undefined;
}

async function bater(
  metodo: string,
  caminho: string,
  opcoes: { chave?: string | null; idem?: string | null; corpo?: unknown; binario?: Buffer } = {},
): Promise<RespostaHttp> {
  const cabecalhos: Record<string, string> = {};
  if (opcoes.chave) cabecalhos["X-Pair-Key"] = opcoes.chave;
  if (opcoes.idem) cabecalhos["Idempotency-Key"] = opcoes.idem;
  let corpoEnviado: string | Uint8Array | undefined;
  if (opcoes.binario) {
    cabecalhos["Content-Type"] = "application/octet-stream";
    corpoEnviado = new Uint8Array(opcoes.binario);
  } else if (opcoes.corpo !== undefined) {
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
  return { status: resposta.status, corpo, contentType: resposta.headers.get("content-type") ?? "" };
}

const CODIGO_DO_CATALOGO = `SW24P-${randomUUID().slice(0, 6).toUpperCase()}`;

function propostaBase(sufixo: string, extra: Record<string, unknown> = {}) {
  return {
    presales_proposal_id: `prop_${sufixo}`,
    version: 1,
    status: "approved",
    proposal_type: "commercial",
    total_value: 1_250_000,
    currency: "BRL",
    valid_until: "2026-12-31",
    payment_terms: "30/60/90 dias",
    delivery_terms: "45 dias após o pedido",
    items: [
      {
        // Este casa com o produto do catálogo — é a metade "casada" da D23.
        code: CODIGO_DO_CATALOGO,
        description: "Switch 24 portas PoE",
        quantity: 20,
        unit_price: 50_000,
        discount_percent: 0,
        line_total: 1_000_000,
      },
      {
        // Este NÃO casa: código que o CRM não conhece. Entra solto, com o código guardado.
        code: "PN-QUE-O-CRM-NAO-TEM",
        description: "Serviço de implantação e treinamento",
        quantity: 1,
        unit_price: 250_000,
        discount_percent: 0,
        line_total: 250_000,
      },
    ],
    approval: {
      approved_by: { name: "Ana do Pre-Sales", presales_user_id: "usr_ana" },
      approved_at: "2026-08-27T10:00:00.000Z",
      max_discount_percent: 35,
    },
    link: "https://192.168.3.166/projects/proj-da-prova",
    ...extra,
  };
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

  // ───────────────────────────────── 1. a superfície mudou, e só onde devia
  linhas.push("== 1. Os dois caminhos da F4 existem; os três da F6 continuam não existindo ==");
  const agoraExistem: Array<[string, string]> = [
    ["POST", "/demands/demanda-que-nao-existe/proposals"],
    ["PUT", "/demands/demanda-que-nao-existe/proposals/1/document"],
  ];
  for (const [metodo, caminho] of agoraExistem) {
    const r = await bater(metodo, caminho, {
      chave,
      idem: "idem-de-controle-f4-0001",
      ...(metodo === "PUT" ? { binario: Buffer.from("x") } : { corpo: propostaBase("controle") }),
    });
    checar(
      `${metodo} ${caminho} deixou de ser "não implementado"`,
      r.status === 404 && campo(r.corpo, "error") !== "not_implemented_yet",
      `status=${r.status} error=${campo(r.corpo, "error")}`,
    );
    // 404 continua, mas com OUTRO significado: a demanda é que não existe. É a distinção que
    // separa "a rota não existe" de "a rota existe e o alvo não" — e sem ela um caminho meio
    // implementado passaria por implementado.
    checar(
      `e o 404 dele agora é sobre a DEMANDA, não sobre a rota`,
      String(campo(r.corpo, "error")).includes("not_found"),
      `error=${campo(r.corpo, "error")}`,
    );
  }

  const aindaNaoExistem: Array<[string, string]> = [
    ["GET", "/companies/search?tax_id=12345678000199"],
    ["POST", "/companies"],
    ["POST", "/opportunities"],
  ];
  for (const [metodo, caminho] of aindaNaoExistem) {
    const r = await bater(metodo, caminho, { chave, idem: "idem-de-controle-f4-0002" });
    checar(
      `${metodo} ${caminho.split("?")[0]} é 404 not_implemented_yet (F6)`,
      r.status === 404 && campo(r.corpo, "error") === "not_implemented_yet",
      `status=${r.status} error=${campo(r.corpo, "error")}`,
    );
    const semChave = await bater(metodo, caminho);
    checar(`e 401 sem chave`, semChave.status === 401, `status=${semChave.status}`);
  }

  const semChaveProposta = await bater("POST", "/demands/x/proposals", {
    idem: "idem-de-controle-f4-0003",
    corpo: propostaBase("sem-chave"),
  });
  checar(
    "a proposta também exige o par: 401 sem chave, antes de resolver a rota",
    semChaveProposta.status === 401,
    `status=${semChaveProposta.status}`,
  );

  // ───────────────────────────────── 2. cenário real
  linhas.push("== 2. Cenário real: empresa, oportunidade com valor, e produto no catálogo ==");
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
  const VALOR_DO_VENDEDOR = 980_000;

  const criado = await withTenant(db, tenant, async (trx) => {
    const pipeline = await trx
      .selectFrom("pipelines")
      .select(["id"])
      .limit(1)
      .executeTakeFirstOrThrow();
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
        name: `Indústria F4 ${sufixo}`,
        legal_name: `Indústria F4 ${sufixo} S.A.`,
        tax_id: "11222333000181",
        cnpj_root: "11222333",
        sector: "Indústria",
        type: "prospect",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const oportunidade = await trx
      .insertInto("opportunities")
      .values({
        organization_id: org.id,
        name: `Modernização de rede F4 ${sufixo}`,
        company_id: empresa.id,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        value: String(VALOR_DO_VENDEDOR),
        currency: "BRL",
        probability: 55,
        risks: ["janela de migração curta"],
        origin: "edital",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    // O produto que o item vai casar. Nada é sincronizado (D23) — o catálogo é do CRM, e é
    // justamente por isso que ele precisa existir aqui para o casamento acontecer.
    const produto = await trx
      .insertInto("products")
      .values({
        organization_id: org.id,
        code: CODIGO_DO_CATALOGO,
        name: "Switch 24 portas PoE (catálogo do CRM)",
        unit: "un",
        reference_price: "48000",
        currency: "BRL",
        status: "ativo",
      } as never)
      .returning(["id"])
      .executeTakeFirstOrThrow();

    // Usuário DEDICADO, com e-mail em `.invalid`: `proposal_ready` é marco forte e marco forte
    // manda e-mail — esta organização tem SMTP real configurado.
    const emailDaProva = "prova-cdc16-f4@local.invalid";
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
          name: "Vendedor da prova F4",
          email: emailDaProva,
          role: "member",
        } as never)
        .returning(["id", "name", "email"])
        .executeTakeFirstOrThrow());

    // A ESTIMATIVA do vendedor entra na trilha — sem ela o KPI não tem contra o que comparar.
    await trx
      .insertInto("opportunity_value_trail")
      .values({
        organization_id: org.id,
        opportunity_id: oportunidade.id,
        previous_value: null,
        new_value: String(VALOR_DO_VENDEDOR),
        currency: "BRL",
        source: "vendedor",
        stage_id: stage.id,
        stage_name: stage.name,
        changed_by_user_id: vendedor.id,
        changed_by_name: vendedor.name,
        note: "estimativa do vendedor no envio",
      } as never)
      .execute();

    return {
      empresaId: empresa.id,
      oportunidadeId: oportunidade.id,
      produtoId: produto.id,
      stageName: stage.name,
      vendedor,
    };
  });
  checar(
    "cenário criado na organização real, com produto no catálogo",
    !!criado.oportunidadeId && !!criado.produtoId,
    `org=${org.name} código=${CODIGO_DO_CATALOGO}`,
  );

  const ficha = {
    title: `Modernização de rede corporativa F4 ${sufixo}`,
    vertical: "Indústria",
    description: "Substituição da rede MPLS por SD-WAN em 12 unidades, com gestão centralizada.",
    deadline: "2026-09-30",
    proposal_validity_date: "2026-12-31",
    ai_orientation_mode: "Vendor-neutral" as const,
    procurement_modality: "Pregão Eletrônico",
  };

  // ───────────────────────────────── 3. duas demandas, entregues de verdade
  linhas.push("== 3. Duas demandas, entregues ao PreSales vivo pelo código do worker ==");
  const criadas: Array<{ papel: string; demandRef: string; demandId: string }> = [];
  const papeis = ["contrato", "ponta-a-ponta"];
  for (let i = 0; i < papeis.length; i++) {
    const papel = papeis[i] as string;
    const demandRef = `cmcrm-f4-${papel}-${randomUUID()}`;
    const sentAt = new Date().toISOString();
    // O envelope INTEIRO, no formato que a porta do PreSales exige (contrato
    // `presales-inbound.v1.yaml`). Um envelope vazio faria a entrega ser recusada com 422 — e o
    // que se quer provar aqui é a proposta VOLTANDO de uma demanda que existe dos dois lados.
    const envelope = {
      demand_ref: demandRef,
      sequence: i + 1,
      company: {
        crm_company_id: criado.empresaId,
        name: `Indústria F4 ${sufixo}`,
        legal_name: `Indústria F4 ${sufixo} S.A.`,
        tax_id: "11222333000181",
        cnpj_root: "11222333",
        sector: "Indústria",
        type: "prospect",
      },
      opportunity: {
        crm_opportunity_id: criado.oportunidadeId,
        name: `Modernização de rede F4 ${sufixo}`,
        stage: criado.stageName,
        value: VALOR_DO_VENDEDOR,
        currency: "BRL",
        probability: 55,
        risks: ["janela de migração curta"],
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
  const primeira = criadas[0];
  if (!primeira) throw new Error("nenhuma demanda foi criada; a etapa 1 não tem o que continuar");
  const refContrato = primeira.demandRef;

  // ───────────────────────────────── 4. o contrato da proposta, caminho de erro por caminho de erro
  linhas.push("== 4. O contrato da proposta: cada recusa que a spec declara ==");

  const semIdem = await bater("POST", `/demands/${refContrato}/proposals`, {
    chave,
    corpo: propostaBase(sufixo),
  });
  checar(
    "sem Idempotency-Key é 400 nomeado",
    semIdem.status === 400 && campo(semIdem.corpo, "error") === "idempotency_key_required",
    `status=${semIdem.status} error=${campo(semIdem.corpo, "error")}`,
  );

  const demandaInexistente = await bater("POST", "/demands/dem-nao-existe/proposals", {
    chave,
    idem: `idem-404-${sufixo}`,
    corpo: propostaBase(sufixo),
  });
  checar(
    "demanda inexistente é 404 demand_not_found",
    demandaInexistente.status === 404 &&
      campo(demandaInexistente.corpo, "error") === "demand_not_found",
    `status=${demandaInexistente.status} error=${campo(demandaInexistente.corpo, "error")}`,
  );

  const statusInvalido = await bater("POST", `/demands/${refContrato}/proposals`, {
    chave,
    idem: `idem-422a-${sufixo}`,
    corpo: propostaBase(sufixo, { status: "enviada" }),
  });
  checar(
    "status fora do enum é 422, dizendo quais valem",
    statusInvalido.status === 422 &&
      JSON.stringify(campo(statusInvalido.corpo, "details")).includes("in_approval"),
    `status=${statusInvalido.status}`,
  );

  const dataInvalida = await bater("POST", `/demands/${refContrato}/proposals`, {
    chave,
    idem: `idem-422b-${sufixo}`,
    corpo: propostaBase(sufixo, { valid_until: "2026-13-40" }),
  });
  checar(
    "valid_until que `new Date()` aceitaria calada é 422",
    dataInvalida.status === 422,
    `status=${dataInvalida.status} details=${JSON.stringify(campo(dataInvalida.corpo, "details"))}`,
  );

  const shaInvalido = await bater("POST", `/demands/${refContrato}/proposals`, {
    chave,
    idem: `idem-422c-${sufixo}`,
    corpo: propostaBase(sufixo, {
      document: { filename: "p.pdf", mime_type: "application/pdf", sha256: "curto-demais" },
    }),
  });
  checar(
    "sha256 que não é sha256 é 422",
    shaInvalido.status === 422,
    `status=${shaInvalido.status}`,
  );

  // ───────────────────────────────── 5. a proposta entra, com itens casados e soltos
  linhas.push("== 5. A proposta entra: itens casam por código, e o valor sobrescreve (D21/D23) ==");
  const documento = Buffer.from(
    `PROPOSTA COMERCIAL ${sufixo}\n\nSwitch 24 portas PoE — 20 un\nImplantação e treinamento\n`,
    "utf-8",
  );
  const shaDoDocumento = createHash("sha256").update(documento).digest("hex");
  const corpoV1 = propostaBase(sufixo, {
    document: {
      filename: "proposta-v1.pdf",
      mime_type: "application/pdf",
      size_bytes: documento.length,
      sha256: shaDoDocumento,
    },
  });
  const idemV1 = `idem-v1-${sufixo}`;

  const v1 = await bater("POST", `/demands/${refContrato}/proposals`, {
    chave,
    idem: idemV1,
    corpo: corpoV1,
  });
  checar("proposta registrada com 201", v1.status === 201, `status=${v1.status}`);
  checar(
    "um item casou com o catálogo e um entrou solto (D23)",
    campo(v1.corpo, "items_matched") === 1 && campo(v1.corpo, "items_unmatched") === 1,
    `casados=${campo(v1.corpo, "items_matched")} soltos=${campo(v1.corpo, "items_unmatched")}`,
  );
  checar(
    "a resposta traz a versão DO CONTRATO, que é a que endereça o documento",
    campo(v1.corpo, "version") === 1,
    `version=${campo(v1.corpo, "version")}`,
  );
  checar(
    "e o value_trail_entry_id, porque o valor mudou (D21)",
    typeof campo(v1.corpo, "value_trail_entry_id") === "string",
    `value_trail_entry_id=${campo(v1.corpo, "value_trail_entry_id")}`,
  );
  const crmProposalId = String(campo(v1.corpo, "crm_proposal_id"));

  const repetida = await bater("POST", `/demands/${refContrato}/proposals`, {
    chave,
    idem: idemV1,
    corpo: corpoV1,
  });
  checar(
    "a MESMA chave com o MESMO corpo devolve a resposta guardada, sem gravar de novo",
    repetida.status === 201 && campo(repetida.corpo, "crm_proposal_id") === crmProposalId,
    `status=${repetida.status} mesmo_id=${campo(repetida.corpo, "crm_proposal_id") === crmProposalId}`,
  );

  const chaveReusada = await bater("POST", `/demands/${refContrato}/proposals`, {
    chave,
    idem: idemV1,
    corpo: propostaBase(sufixo, { total_value: 999 }),
  });
  checar(
    "a mesma chave com corpo DIFERENTE é 409 idempotency_key_reused",
    chaveReusada.status === 409 &&
      campo(chaveReusada.corpo, "error") === "idempotency_key_reused",
    `status=${chaveReusada.status} error=${campo(chaveReusada.corpo, "error")}`,
  );

  const versaoConflitante = await bater("POST", `/demands/${refContrato}/proposals`, {
    chave,
    idem: `idem-conflito-${sufixo}`,
    corpo: propostaBase(sufixo, { total_value: 2_000_000 }),
  });
  checar(
    "a mesma VERSÃO com conteúdo diferente é 409 proposal_version_conflict (D22)",
    versaoConflitante.status === 409 &&
      campo(versaoConflitante.corpo, "error") === "proposal_version_conflict",
    `status=${versaoConflitante.status} error=${campo(versaoConflitante.corpo, "error")}`,
  );

  const mesmaVersaoMesmoConteudo = await bater("POST", `/demands/${refContrato}/proposals`, {
    chave,
    idem: `idem-reentrega-${sufixo}`,
    corpo: corpoV1,
  });
  checar(
    "a mesma versão com o MESMO conteúdo e chave nova devolve a proposta que já existe",
    mesmaVersaoMesmoConteudo.status === 201 &&
      campo(mesmaVersaoMesmoConteudo.corpo, "crm_proposal_id") === crmProposalId,
    `status=${mesmaVersaoMesmoConteudo.status}`,
  );

  // ───────────────────────────────── 6. o documento, que sobe separado
  linhas.push("== 6. O documento sobe separado, e o sha256 é a identidade dele ==");
  const bytesErrados = await bater(
    "PUT",
    `/demands/${refContrato}/proposals/1/document`,
    { chave, binario: Buffer.from("conteúdo que não é o declarado") },
  );
  checar(
    "conteúdo que não bate com o sha256 declarado é 422",
    bytesErrados.status === 422 && campo(bytesErrados.corpo, "error") === "sha256_mismatch",
    `status=${bytesErrados.status} error=${campo(bytesErrados.corpo, "error")}`,
  );

  const upload = await bater("PUT", `/demands/${refContrato}/proposals/1/document`, {
    chave,
    binario: documento,
  });
  checar(
    "o conteúdo certo é 201 e fica guardado",
    upload.status === 201 && campo(upload.corpo, "stored") === true,
    `status=${upload.status} stored=${campo(upload.corpo, "stored")}`,
  );

  const uploadRepetido = await bater("PUT", `/demands/${refContrato}/proposals/1/document`, {
    chave,
    binario: documento,
  });
  checar(
    "hash já conhecido devolve 200 sem regravar (a regra do edital da F1)",
    uploadRepetido.status === 200 && campo(uploadRepetido.corpo, "stored") === false,
    `status=${uploadRepetido.status} stored=${campo(uploadRepetido.corpo, "stored")}`,
  );

  const versaoSemDocumento = await bater("POST", `/demands/${refContrato}/proposals`, {
    chave,
    idem: `idem-v2-${sufixo}`,
    corpo: propostaBase(sufixo, {
      presales_proposal_id: `prop_${sufixo}`,
      version: 2,
      total_value: 1_180_000,
      items: [
        {
          code: CODIGO_DO_CATALOGO,
          description: "Switch 24 portas PoE",
          quantity: 20,
          unit_price: 46_500,
          discount_percent: 7,
          line_total: 930_000,
        },
        {
          description: "Serviço de implantação (sem código)",
          quantity: 1,
          unit_price: 250_000,
          line_total: 250_000,
        },
      ],
    }),
  });
  checar(
    "versão 2 é registro NOVO, nunca sobrescrita (D22)",
    versaoSemDocumento.status === 201 &&
      campo(versaoSemDocumento.corpo, "crm_proposal_id") !== crmProposalId,
    `status=${versaoSemDocumento.status} id_novo=${campo(versaoSemDocumento.corpo, "crm_proposal_id") !== crmProposalId}`,
  );
  checar(
    "item sem código nenhum também entra solto",
    campo(versaoSemDocumento.corpo, "items_unmatched") === 1,
    `soltos=${campo(versaoSemDocumento.corpo, "items_unmatched")}`,
  );

  const documentoNaoDeclarado = await bater(
    "PUT",
    `/demands/${refContrato}/proposals/2/document`,
    { chave, binario: documento },
  );
  checar(
    "subir documento para versão que não declarou nenhum é 422",
    documentoNaoDeclarado.status === 422 &&
      campo(documentoNaoDeclarado.corpo, "error") === "document_not_declared",
    `status=${documentoNaoDeclarado.status} error=${campo(documentoNaoDeclarado.corpo, "error")}`,
  );

  const versaoInexistente = await bater(
    "PUT",
    `/demands/${refContrato}/proposals/99/document`,
    { chave, binario: documento },
  );
  checar(
    "documento de versão que não existe é 404 proposal_not_found",
    versaoInexistente.status === 404 &&
      campo(versaoInexistente.corpo, "error") === "proposal_not_found",
    `status=${versaoInexistente.status} error=${campo(versaoInexistente.corpo, "error")}`,
  );

  // ───────────────────────────────── 7. rascunho não mexe no funil
  linhas.push("== 7. Rascunho do outro lado NÃO sobrescreve o valor da oportunidade ==");
  const antesDoRascunho = await withTenant(db, tenant, (trx) =>
    trx
      .selectFrom("opportunities")
      .select(["value"])
      .where("id", "=", criado.oportunidadeId)
      .executeTakeFirstOrThrow(),
  );
  const rascunho = await bater("POST", `/demands/${refContrato}/proposals`, {
    chave,
    idem: `idem-rascunho-${sufixo}`,
    corpo: propostaBase(sufixo, {
      presales_proposal_id: `prop_rascunho_${sufixo}`,
      version: 1,
      status: "draft",
      total_value: 3_000_000,
    }),
  });
  checar("rascunho é registrado (201)", rascunho.status === 201, `status=${rascunho.status}`);
  checar(
    "e NÃO devolve value_trail_entry_id — porque não mudou valor nenhum",
    campo(rascunho.corpo, "value_trail_entry_id") === undefined,
    `value_trail_entry_id=${campo(rascunho.corpo, "value_trail_entry_id")}`,
  );
  const depoisDoRascunho = await withTenant(db, tenant, (trx) =>
    trx
      .selectFrom("opportunities")
      .select(["value"])
      .where("id", "=", criado.oportunidadeId)
      .executeTakeFirstOrThrow(),
  );
  checar(
    "o valor da oportunidade ficou intacto",
    Number(antesDoRascunho.value) === Number(depoisDoRascunho.value),
    `antes=${antesDoRascunho.value} depois=${depoisDoRascunho.value}`,
  );

  // ───────────────────────────────── 8. o retrato do projeto, que a F3 guardava sem aplicar
  linhas.push("== 8. A dívida da F3: o working_value passa a valer, com origem `pricing` ==");
  const retrato = await bater("PUT", `/demands/${refContrato}/project`, {
    chave,
    idem: `idem-projeto-${sufixo}`,
    corpo: {
      presales_project_id: `proj-${sufixo}`,
      status: "analysis_in_progress",
      owner: { name: "Ana do Pre-Sales", presales_user_id: "usr_ana" },
      scope_summary: "SD-WAN em 12 unidades",
      technical_risks: [{ description: "janela curta", severity: "media" }],
      working_value: {
        amount: 1_100_000,
        currency: "BRL",
        computed_at: "2026-08-27T11:00:00.000Z",
      },
    },
  });
  checar("retrato aplicado (200)", retrato.status === 200, `status=${retrato.status}`);
  checar(
    "e agora ele DEVOLVE value_trail_entry_id — o que a F3 declarou como dívida",
    typeof campo(retrato.corpo, "value_trail_entry_id") === "string" &&
      campo(retrato.corpo, "working_value_applied") === true,
    `id=${campo(retrato.corpo, "value_trail_entry_id")} aplicado=${campo(retrato.corpo, "working_value_applied")}`,
  );

  writeFileSync(
    PONTE,
    JSON.stringify(
      {
        organizationId: org.id,
        opportunityId: criado.oportunidadeId,
        companyId: criado.empresaId,
        produtoId: criado.produtoId,
        codigoDoCatalogo: CODIGO_DO_CATALOGO,
        vendedorId: criado.vendedor.id,
        valorDoVendedor: VALOR_DO_VENDEDOR,
        crmProposalIdV1: crmProposalId,
        shaDoDocumento,
        demandas: criadas,
      },
      null,
      2,
    ),
  );

  console.log(linhas.join("\n"));
  console.log(`\nETAPA 1: ${passou} passaram, ${falhou} falharam.`);
  console.log(`ponte escrita em ${PONTE}`);
  console.log(`demanda para a etapa 2: ${criadas[1]?.demandRef ?? "(nenhuma)"}`);
  await db.destroy();
  process.exit(falhou === 0 ? 0 : 1);
}

main().catch((err) => {
  console.log(linhas.join("\n"));
  console.error("FALHOU:", err?.stack || err?.message || err);
  process.exit(1);
});
