import "dotenv/config";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { createDb, createPool, withScheduler, withTenant, aplicarChaveDaLicenca, resolvePairKey } from "db";

/**
 * F6 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — prova por execução real,
 * ETAPA 1: o CAMINHO SECUNDÁRIO na porta viva, com a chave real do par.
 *
 * Os três caminhos que a F3 e a F4 provaram responder 404 `not_implemented_yet` passam a existir,
 * e a superfície da spec fecha em oito de oito. O que esta etapa exercita, nesta ordem:
 *
 *  1. a RESOLUÇÃO DA ORGANIZAÇÃO, que é a decisão de segurança da fase: sem `demand_ref`, quem
 *     diz de que organização se trata é o cabeçalho `X-Crm-Organization-Id`, conferido contra as
 *     que já exerceram o par;
 *  2. a busca de empresa, caminho de erro por caminho de erro;
 *  3. a criação de empresa, com o dedup por CNPJ que a idempotência por chave de mensagem NÃO
 *     cobre;
 *  4. a criação de oportunidade, com dono e sem dono, e a demanda ESPELHO que ela cria;
 *  5. a prova de que o curinga continua respondendo 404 ao que a spec não declara.
 *
 * Não há mock em lugar nenhum: a porta é a viva, a chave é a real e o banco é o de
 * desenvolvimento.
 */

const PORTA = `${process.env.CRM_SELF_BASE_URL ?? "https://127.0.0.1:3000"}/api/external/presales/v1`;
const PREFIXO = process.env.PREFIXO_F6 ?? "cdc16-f6";
const PONTE = process.env.PONTE_F6 ?? `${process.env.HOME}/cdc16-f6-ponte.json`;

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

type CorpoDaResposta = Record<string, unknown> | string | null;
interface RespostaHttp {
  status: number;
  corpo: CorpoDaResposta;
}

function campo(corpo: CorpoDaResposta, nome: string): unknown {
  return corpo && typeof corpo === "object" ? (corpo as Record<string, unknown>)[nome] : undefined;
}

async function bater(
  metodo: string,
  caminho: string,
  opcoes: { chave?: string; idem?: string; org?: string; corpo?: unknown } = {},
): Promise<RespostaHttp> {
  const cabecalhos: Record<string, string> = {};
  if (opcoes.chave) cabecalhos["X-Pair-Key"] = opcoes.chave;
  if (opcoes.idem) cabecalhos["Idempotency-Key"] = opcoes.idem;
  if (opcoes.org) cabecalhos["X-Crm-Organization-Id"] = opcoes.org;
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
  linhas.push(`(banco=${banco}, porta=${PORTA}, prefixo=${PREFIXO})`);
  const db = createDb(createPool(url, 5));

  const chaveReal = readFileSync(
    process.env.PAIR_KEY_FILE || `${process.env.HOME}/cdc16-pair-key`,
    "utf-8",
  ).trim();
  await aplicarChaveDaLicenca(db, { pair_key: chaveReal, environment: "production" });
  const chave = await resolvePairKey(db);
  if (!chave) throw new Error("a chave do par não pôde ser resolvida do banco");

  const sufixo = randomUUID().slice(0, 8);
  // CNPJs de teste com dígito verificador válido — o contrato os exige, e um número inventado
  // seria recusado com 422, que é o comportamento certo e não o cenário que se quer aqui.
  const CNPJ_MATRIZ = "04252011000110";
  const CNPJ_FILIAL = "04252011000229";

  // ─────────────────────────────── 1. a resolução da organização
  linhas.push("== 1. A organização, sem `demand_ref` para derivá-la ==");

  const verify = await bater("GET", "/pair/verify", { chave });
  const orgs = campo(verify.corpo, "organizations") as Array<{ id: string; name: string }> | undefined;
  checar("pair/verify devolve as organizações do par", Array.isArray(orgs) && orgs.length > 0,
    `status=${verify.status} organizações=${orgs?.length ?? 0}`);
  if (!orgs || orgs.length === 0) throw new Error("nenhuma organização elegível — o par nunca carregou demanda");

  // A que tem mais demandas é a que de fato usa o par. Escolhida pelo BANCO, e não pelo nome:
  // um nome fixo aqui quebraria na próxima instalação.
  const maisUsada = await withScheduler(db, (trx) =>
    trx
      .selectFrom("presales_demands")
      .select(["organization_id"])
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .groupBy("organization_id")
      .orderBy("n", "desc")
      .limit(1)
      .executeTakeFirstOrThrow(),
  );
  const ORG = maisUsada.organization_id;
  linhas.push(`  (organização da prova: ${ORG})`);

  const semChave = await bater("GET", "/companies/search?name=teste");
  checar("busca SEM chave é 401, antes de resolver a rota", semChave.status === 401,
    `status=${semChave.status} erro=${String(campo(semChave.corpo, "error"))}`);

  const semOrg = await bater("GET", "/companies/search?name=teste", { chave });
  checar("com mais de uma elegível e SEM cabeçalho, a porta RECUSA em vez de escolher",
    semOrg.status === 409 && campo(semOrg.corpo, "error") === "organization_required",
    `status=${semOrg.status} erro=${String(campo(semOrg.corpo, "error"))}`);

  const orgInventada = await bater("GET", "/companies/search?name=teste", {
    chave,
    org: "00000000-0000-0000-0000-000000000000",
  });
  checar("organização inventada é 403", orgInventada.status === 403 &&
    campo(orgInventada.corpo, "error") === "organization_not_enabled",
    `status=${orgInventada.status} erro=${String(campo(orgInventada.corpo, "error"))}`);

  // A que EXISTE e nunca exerceu o par tem de responder IGUAL à inventada: distinguir as duas
  // devolveria, um id por vez, o mapa das organizações desta instalação.
  const naoElegivel = await withScheduler(db, (trx) =>
    trx
      .selectFrom("organizations")
      .select(["id"])
      .where(({ not, exists, selectFrom }) =>
        not(exists(selectFrom("presales_demands").select("id").whereRef("presales_demands.organization_id", "=", "organizations.id"))),
      )
      .limit(1)
      .executeTakeFirst(),
  );
  if (naoElegivel) {
    const r = await bater("GET", "/companies/search?name=teste", { chave, org: naoElegivel.id });
    checar("organização que EXISTE e não exerceu o par responde igual à inventada",
      r.status === orgInventada.status && campo(r.corpo, "error") === campo(orgInventada.corpo, "error"),
      `status=${r.status} erro=${String(campo(r.corpo, "error"))} (existente ${naoElegivel.id})`);
  }

  // ─────────────────────────────── 2. o cenário
  linhas.push("== 2. Cenário real montado no banco ==");
  const tenant = { organizationId: ORG };
  const cenario = await withTenant(db, tenant, async (trx) => {
    const usuario = await trx.selectFrom("users").select(["id", "name"]).limit(1).executeTakeFirst();
    const comDono = await trx
      .insertInto("companies")
      .values({
        organization_id: ORG,
        name: `${PREFIXO} Matriz ${sufixo}`,
        legal_name: `${PREFIXO} Matriz ${sufixo} S.A.`,
        tax_id: CNPJ_MATRIZ,
        cnpj_root: CNPJ_MATRIZ.slice(0, 8),
        sector: "Serviços",
        type: "prospect",
        owner_user_id: usuario?.id ?? null,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const semDono = await trx
      .insertInto("companies")
      .values({
        organization_id: ORG,
        name: `${PREFIXO} Sem dono ${sufixo}`,
        tax_id: CNPJ_FILIAL,
        cnpj_root: CNPJ_FILIAL.slice(0, 8),
        sector: "Serviços",
        type: "prospect",
        owner_user_id: null,
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    const pipeline = await trx.selectFrom("pipelines").select(["id"]).limit(1).executeTakeFirstOrThrow();
    const stage = await trx
      .selectFrom("stages").select(["id"]).where("pipeline_id", "=", pipeline.id)
      .where("is_active", "=", true).orderBy("stage_order", "asc").limit(1).executeTakeFirstOrThrow();
    const aberta = await trx
      .insertInto("opportunities")
      .values({
        organization_id: ORG,
        name: `${PREFIXO} Oportunidade aberta ${sufixo}`,
        company_id: comDono.id,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        value: "123456",
        currency: "BRL",
        owner_user_id: usuario?.id ?? null,
        last_contact_at: new Date().toISOString(),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    return { usuario, comDono: comDono.id, semDono: semDono.id, aberta: aberta.id };
  });
  checar("cenário montado", Boolean(cenario.comDono && cenario.semDono),
    `empresa com dono=${cenario.comDono} sem dono=${cenario.semDono}`);

  // ─────────────────────────────── 3. a busca
  linhas.push("== 3. GET /companies/search ==");

  const semCriterio = await bater("GET", "/companies/search", { chave, org: ORG });
  checar("sem critério nenhum é 422", semCriterio.status === 422, `status=${semCriterio.status}`);

  const nomeCurto = await bater("GET", "/companies/search?name=SA", { chave, org: ORG });
  checar("nome com menos de 3 caracteres é 422 (contra varredura)", nomeCurto.status === 422,
    `status=${nomeCurto.status} details=${JSON.stringify(campo(nomeCurto.corpo, "details"))}`);

  const porCnpj = await bater("GET", `/companies/search?tax_id=${CNPJ_MATRIZ}`, { chave, org: ORG });
  const candidatas = campo(porCnpj.corpo, "candidates") as Array<Record<string, unknown>> | undefined;
  const primeira = candidatas?.[0];
  checar("CNPJ exato casa com confiança 1",
    porCnpj.status === 200 && campo(porCnpj.corpo, "match_kind") === "exact_tax_id" &&
    candidatas?.length === 1 && primeira?.crm_company_id === cenario.comDono &&
    primeira?.confidence === 1,
    `match=${String(campo(porCnpj.corpo, "match_kind"))} n=${candidatas?.length} conf=${String(primeira?.confidence)}`);

  const abertasDaPrimeira = primeira?.open_opportunities as Array<Record<string, unknown>> | undefined;
  checar("a candidata traz as OPORTUNIDADES ABERTAS, que é o que evita a segunda",
    Array.isArray(abertasDaPrimeira) &&
    abertasDaPrimeira.some((o) => o.crm_opportunity_id === cenario.aberta),
    `abertas=${JSON.stringify(abertasDaPrimeira)}`);

  checar("a candidata traz o DONO, que decide se a oportunidade nasce na fila",
    Boolean(primeira?.owner),
    `owner=${JSON.stringify(primeira?.owner)}`);

  const porCnpjFormatado = await bater("GET", `/companies/search?tax_id=${encodeURIComponent("04.252.011/0001-10")}`, { chave, org: ORG });
  const cf = campo(porCnpjFormatado.corpo, "candidates") as Array<Record<string, unknown>> | undefined;
  checar("CNPJ FORMATADO acha o mesmo cadastro que o cru",
    porCnpjFormatado.status === 200 && cf?.[0]?.crm_company_id === cenario.comDono,
    `n=${cf?.length}`);

  const porRaiz = await bater("GET", `/companies/search?cnpj_root=${CNPJ_MATRIZ.slice(0, 8)}`, { chave, org: ORG });
  const cr = campo(porRaiz.corpo, "candidates") as Array<Record<string, unknown>> | undefined;
  checar("a raiz acha MATRIZ E FILIAL, e diz que foi por raiz",
    porRaiz.status === 200 && campo(porRaiz.corpo, "match_kind") === "cnpj_root" && (cr?.length ?? 0) >= 2,
    `match=${String(campo(porRaiz.corpo, "match_kind"))} n=${cr?.length}`);

  const porNome = await bater("GET", `/companies/search?name=${encodeURIComponent(`${PREFIXO} Matriz ${sufixo}`)}`, { chave, org: ORG });
  const cn = campo(porNome.corpo, "candidates") as Array<Record<string, unknown>> | undefined;
  checar("por nome NUNCA devolve confiança 1 — sempre volta para confirmação humana",
    porNome.status === 200 && campo(porNome.corpo, "match_kind") === "name_candidates" &&
    (cn?.length ?? 0) >= 1 && Number(cn?.[0]?.confidence) < 1,
    `match=${String(campo(porNome.corpo, "match_kind"))} conf=${String(cn?.[0]?.confidence)}`);

  const semNada = await bater("GET", `/companies/search?tax_id=99999999999999`, { chave, org: ORG });
  checar("nada encontrado é 200 com `none`, e não 404",
    semNada.status === 200 && campo(semNada.corpo, "match_kind") === "none" &&
    (campo(semNada.corpo, "candidates") as unknown[]).length === 0,
    `status=${semNada.status} match=${String(campo(semNada.corpo, "match_kind"))}`);

  // ─────────────────────────────── 4. a criação de empresa
  linhas.push("== 4. POST /companies ==");

  const semIdem = await bater("POST", "/companies", { chave, org: ORG, corpo: { name: "X" } });
  checar("sem Idempotency-Key é 400", semIdem.status === 400 &&
    campo(semIdem.corpo, "error") === "idempotency_key_required", `status=${semIdem.status}`);

  const cnpjRuim = await bater("POST", "/companies", {
    chave, org: ORG, idem: `f6-ruim-${sufixo}`, corpo: { name: "X", tax_id: "123" },
  });
  checar("CNPJ que não é CNPJ é 422", cnpjRuim.status === 422,
    `status=${cnpjRuim.status} details=${JSON.stringify(campo(cnpjRuim.corpo, "details"))}`);

  const CNPJ_NOVO = "05570714000159";
  const corpoNovo = { name: `${PREFIXO} Nova ${sufixo}`, tax_id: CNPJ_NOVO, sector: "Tecnologia" };
  const idemNovo = `f6-nova-${sufixo}`;
  const criada = await bater("POST", "/companies", { chave, org: ORG, idem: idemNovo, corpo: corpoNovo });
  const idNovo = campo(criada.corpo, "crm_company_id") as string | undefined;
  checar("empresa criada em 201, sem `deduplicated_into`",
    criada.status === 201 && Boolean(idNovo) && campo(criada.corpo, "deduplicated_into") === undefined,
    `status=${criada.status} id=${idNovo}`);

  const repetida = await bater("POST", "/companies", { chave, org: ORG, idem: idemNovo, corpo: corpoNovo });
  checar("a MESMA chave com o MESMO corpo devolve a mesma resposta, sem criar de novo",
    repetida.status === 201 && campo(repetida.corpo, "crm_company_id") === idNovo,
    `status=${repetida.status} id=${String(campo(repetida.corpo, "crm_company_id"))}`);

  const conflito = await bater("POST", "/companies", {
    chave, org: ORG, idem: idemNovo, corpo: { ...corpoNovo, name: "outro nome" },
  });
  checar("a mesma chave com corpo DIFERENTE é 409", conflito.status === 409 &&
    campo(conflito.corpo, "error") === "idempotency_key_reused", `status=${conflito.status}`);

  // O caso que a idempotência por chave de mensagem NÃO cobre: duas pessoas subindo o mesmo
  // edital, cada uma com a sua chave, no mesmo CNPJ.
  const outraChamada = await bater("POST", "/companies", {
    chave, org: ORG, idem: `f6-outra-${sufixo}`,
    corpo: { name: `${PREFIXO} Nome diferente ${sufixo}`, tax_id: CNPJ_NOVO },
  });
  checar("CHAVE DIFERENTE e MESMO CNPJ não cria a segunda empresa — devolve `deduplicated_into`",
    outraChamada.status === 201 && campo(outraChamada.corpo, "deduplicated_into") === idNovo &&
    campo(outraChamada.corpo, "crm_company_id") === idNovo,
    `status=${outraChamada.status} dedup=${String(campo(outraChamada.corpo, "deduplicated_into"))}`);

  const semCnpj1 = await bater("POST", "/companies", {
    chave, org: ORG, idem: `f6-sc1-${sufixo}`, corpo: { name: `${PREFIXO} Sem CNPJ ${sufixo}` },
  });
  const semCnpj2 = await bater("POST", "/companies", {
    chave, org: ORG, idem: `f6-sc2-${sufixo}`, corpo: { name: `${PREFIXO} Sem CNPJ ${sufixo}` },
  });
  checar("SEM CNPJ não há chave natural, e duas chamadas criam duas empresas (decisão, não falha)",
    semCnpj1.status === 201 && semCnpj2.status === 201 &&
    campo(semCnpj1.corpo, "crm_company_id") !== campo(semCnpj2.corpo, "crm_company_id"),
    `a=${String(campo(semCnpj1.corpo, "crm_company_id"))} b=${String(campo(semCnpj2.corpo, "crm_company_id"))}`);

  const nascida = await withTenant(db, tenant, (trx) =>
    trx.selectFrom("companies").select(["origin", "cnpj_root", "owner_user_id", "sector"])
      .where("id", "=", idNovo!).executeTakeFirstOrThrow());
  checar("a empresa nasce com origem `presales`, raiz derivada e SEM dono",
    nascida.origin === "presales" && nascida.cnpj_root === CNPJ_NOVO.slice(0, 8) && nascida.owner_user_id === null,
    `origin=${nascida.origin} raiz=${nascida.cnpj_root} dono=${String(nascida.owner_user_id)}`);

  // ─────────────────────────────── 5. a criação de oportunidade
  linhas.push("== 5. POST /opportunities ==");

  const oppSemIdem = await bater("POST", "/opportunities", {
    chave, org: ORG, corpo: { crm_company_id: cenario.comDono, name: "X", presales_project_id: "p" },
  });
  checar("sem Idempotency-Key é 400", oppSemIdem.status === 400, `status=${oppSemIdem.status}`);

  const empresaInexistente = await bater("POST", "/opportunities", {
    chave, org: ORG, idem: `f6-404-${sufixo}`,
    corpo: { crm_company_id: "00000000-0000-0000-0000-000000000000", name: "X", presales_project_id: "p" },
  });
  checar("empresa inexistente é 404", empresaInexistente.status === 404 &&
    campo(empresaInexistente.corpo, "error") === "company_not_found", `status=${empresaInexistente.status}`);

  const dataRuim = await bater("POST", "/opportunities", {
    chave, org: ORG, idem: `f6-data-${sufixo}`,
    corpo: { crm_company_id: cenario.comDono, name: "X", presales_project_id: "p", expected_close_date: "2026-13-40" },
  });
  checar("data que `new Date()` aceitaria calada é 422", dataRuim.status === 422,
    `status=${dataRuim.status} details=${JSON.stringify(campo(dataRuim.corpo, "details"))}`);

  const PROJ_COM_DONO = `${PREFIXO}-proj-dono-${sufixo}`;
  const comDono = await bater("POST", "/opportunities", {
    chave, org: ORG, idem: `opp-${PROJ_COM_DONO}`,
    corpo: {
      crm_company_id: cenario.comDono,
      name: `${PREFIXO} Edital com dono ${sufixo}`,
      presales_project_id: PROJ_COM_DONO,
      value: 250000,
      expected_close_date: "2026-11-30",
      created_by: { name: "Marina do Pré-vendas", presales_user_id: "u-presales-1" },
    },
  });
  checar("a oportunidade nasce COM O DONO DA EMPRESA (D13)",
    comDono.status === 201 && campo(comDono.corpo, "unassigned") === false &&
    Boolean(campo(comDono.corpo, "owner")),
    `status=${comDono.status} unassigned=${String(campo(comDono.corpo, "unassigned"))} owner=${JSON.stringify(campo(comDono.corpo, "owner"))}`);
  const refComDono = campo(comDono.corpo, "demand_ref") as string | undefined;
  checar("a resposta traz o `demand_ref` da demanda espelho", Boolean(refComDono), `ref=${refComDono}`);

  const PROJ_SEM_DONO = `${PREFIXO}-proj-semdono-${sufixo}`;
  const semDonoOpp = await bater("POST", "/opportunities", {
    chave, org: ORG, idem: `opp-${PROJ_SEM_DONO}`,
    corpo: {
      crm_company_id: cenario.semDono,
      name: `${PREFIXO} Edital sem dono ${sufixo}`,
      presales_project_id: PROJ_SEM_DONO,
      value: 90000,
    },
  });
  checar("sem dono da empresa, a oportunidade nasce SEM DONO — e diz isso (D13)",
    semDonoOpp.status === 201 && campo(semDonoOpp.corpo, "unassigned") === true &&
    campo(semDonoOpp.corpo, "owner") === undefined,
    `status=${semDonoOpp.status} unassigned=${String(campo(semDonoOpp.corpo, "unassigned"))}`);

  const oppRepetida = await bater("POST", "/opportunities", {
    chave, org: ORG, idem: `opp-${PROJ_COM_DONO}`,
    corpo: {
      crm_company_id: cenario.comDono,
      name: `${PREFIXO} Edital com dono ${sufixo}`,
      presales_project_id: PROJ_COM_DONO,
      value: 250000,
      expected_close_date: "2026-11-30",
      created_by: { name: "Marina do Pré-vendas", presales_user_id: "u-presales-1" },
    },
  });
  checar("a retentativa devolve a MESMA oportunidade, e não abre a segunda no funil",
    oppRepetida.status === 201 &&
    campo(oppRepetida.corpo, "crm_opportunity_id") === campo(comDono.corpo, "crm_opportunity_id"),
    `id=${String(campo(oppRepetida.corpo, "crm_opportunity_id"))}`);

  // ─────────────────────────────── 6. o efeito no banco
  linhas.push("== 6. O que ficou no banco ==");
  const idOppComDono = campo(comDono.corpo, "crm_opportunity_id") as string;
  const idOppSemDono = campo(semDonoOpp.corpo, "crm_opportunity_id") as string;

  const efeito = await withTenant(db, tenant, async (trx) => {
    const o1 = await trx.selectFrom("opportunities")
      .select(["owner_user_id", "origin", "value", "currency", "expected_close_date", "presales_user_id", "stage_id"])
      .where("id", "=", idOppComDono).executeTakeFirstOrThrow();
    const o2 = await trx.selectFrom("opportunities").select(["owner_user_id", "origin"])
      .where("id", "=", idOppSemDono).executeTakeFirstOrThrow();
    const historico = await trx.selectFrom("opportunity_stage_history")
      .select(["from_stage_id", "to_stage_id", "changed_by_user_id"])
      .where("opportunity_id", "=", idOppComDono).execute();
    const trilha = await trx.selectFrom("opportunity_value_trail")
      .select(["new_value", "source", "changed_by_user_id"])
      .where("opportunity_id", "=", idOppComDono).execute();
    const espelho = await trx.selectFrom("presales_demands")
      .select(["demand_ref", "source", "delivery_status", "remote_status", "remote_project_id", "sent_by_user_id", "opportunity_id"])
      .where("demand_ref", "=", refComDono!).executeTakeFirstOrThrow();
    const espelhos = await trx.selectFrom("presales_demands").select(["id"])
      .where("opportunity_id", "=", idOppComDono).execute();
    return { o1, o2, historico, trilha, espelho, espelhos };
  });

  checar("a oportunidade com dono guardou o dono da EMPRESA",
    efeito.o1.owner_user_id === cenario.usuario?.id && efeito.o1.origin === "presales",
    `dono=${String(efeito.o1.owner_user_id)} origem=${efeito.o1.origin}`);
  checar("a oportunidade sem dono ficou mesmo sem dono no banco",
    efeito.o2.owner_user_id === null, `dono=${String(efeito.o2.owner_user_id)}`);
  const primeiroHistorico = efeito.historico[0];
  checar("o histórico de etapa nasceu com ATOR VAZIO (D34: ninguém daqui agiu)",
    efeito.historico.length === 1 && primeiroHistorico?.from_stage_id === null &&
    primeiroHistorico?.changed_by_user_id === null,
    `n=${efeito.historico.length} ator=${String(primeiroHistorico?.changed_by_user_id)}`);
  const primeiraTrilha = efeito.trilha[0];
  checar("a trilha de valor recebeu o valor inicial, também sem ator",
    efeito.trilha.length === 1 && Number(primeiraTrilha?.new_value) === 250000 &&
    primeiraTrilha?.changed_by_user_id === null,
    `n=${efeito.trilha.length} valor=${String(primeiraTrilha?.new_value)}`);
  checar("a demanda ESPELHO existe, marcada como tal e sem remetente",
    efeito.espelho.source === "presales" && efeito.espelho.delivery_status === "espelho" &&
    efeito.espelho.remote_status === "assigned" &&
    efeito.espelho.remote_project_id === PROJ_COM_DONO &&
    efeito.espelho.sent_by_user_id === null,
    `source=${efeito.espelho.source} entrega=${efeito.espelho.delivery_status} remoto=${efeito.espelho.remote_status}`);
  checar("a retentativa não criou uma SEGUNDA demanda espelho",
    efeito.espelhos.length === 1, `n=${efeito.espelhos.length}`);

  // ─────────────────────────────── 7. o retorno pela demanda espelho
  linhas.push("== 7. O `demand_ref` da espelho é endereço de verdade ==");
  const evento = await bater("POST", `/demands/${refComDono}/events`, {
    chave, idem: `f6-ev-${sufixo}`,
    corpo: {
      event: "in_analysis",
      occurred_at: new Date().toISOString(),
      actor: { name: "Marina do Pré-vendas", presales_user_id: "u-presales-1" },
    },
  });
  checar("um marco entra pela demanda espelho — é o que faz o retorno existir para o caminho secundário",
    evento.status === 202 || evento.status === 200,
    `status=${evento.status} corpo=${JSON.stringify(evento.corpo)}`);

  const naTimeline = await withTenant(db, tenant, (trx) =>
    trx.selectFrom("presales_demand_events")
      .innerJoin("presales_demands", "presales_demands.id", "presales_demand_events.demand_id")
      .select(["presales_demand_events.event"])
      .where("presales_demands.demand_ref", "=", refComDono!).execute());
  checar("e ele aparece na timeline da oportunidade",
    naTimeline.some((e) => e.event === "in_analysis"),
    `eventos=${naTimeline.map((e) => e.event).join(",")}`);

  // ─────────────────────────────── 8. a superfície fechada
  linhas.push("== 8. Os oito caminhos, e o que continua não existindo ==");
  const inventado = await bater("GET", "/caminho/que/nao/existe", { chave, org: ORG });
  checar("caminho fora da spec responde 404 `not_implemented_yet` com chave válida",
    inventado.status === 404 && campo(inventado.corpo, "error") === "not_implemented_yet",
    `status=${inventado.status} erro=${String(campo(inventado.corpo, "error"))}`);
  const inventadoSemChave = await bater("GET", "/caminho/que/nao/existe");
  checar("e 401 sem chave, antes de resolver a rota",
    inventadoSemChave.status === 401, `status=${inventadoSemChave.status}`);

  const empresaSemChave = await bater("POST", "/companies", { org: ORG, idem: `x${sufixo}`, corpo: { name: "X" } });
  const oppSemChave = await bater("POST", "/opportunities", { org: ORG, idem: `x${sufixo}`, corpo: {} });
  checar("os dois caminhos de escrita novos também respondem 401 sem chave",
    empresaSemChave.status === 401 && oppSemChave.status === 401,
    `companies=${empresaSemChave.status} opportunities=${oppSemChave.status}`);

  // ─────────────────────────────── ponte para a etapa 2
  writeFileSync(
    PONTE,
    JSON.stringify(
      {
        organizationId: ORG,
        prefixo: PREFIXO,
        sufixo,
        empresaComDono: cenario.comDono,
        empresaSemDono: cenario.semDono,
        oportunidadeAberta: cenario.aberta,
        cnpjMatriz: CNPJ_MATRIZ,
        criadoEm: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  linhas.push(`  (ponte escrita em ${PONTE})`);

  await db.destroy();
}

main()
  .then(() => {
    console.log(linhas.join("\n"));
    console.log(`\n== F6 etapa 1: ${passou} OK, ${falhou} FALHA ==`);
    process.exit(falhou === 0 ? 0 : 1);
  })
  .catch((err) => {
    console.log(linhas.join("\n"));
    console.error("\nERRO:", err);
    process.exit(2);
  });
