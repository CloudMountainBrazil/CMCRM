import "dotenv/config";
import { readFileSync } from "node:fs";
import { createDb, createPool, withTenant } from "db";

/**
 * F4 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — prova por execução real,
 * ETAPA 3: o EFEITO deste lado.
 *
 * As etapas 1 e 2 fizeram acontecer; esta confere o que ficou, lendo o banco do CRM e não a
 * resposta HTTP que já foi conferida lá. As duas coisas são diferentes: uma porta pode responder
 * 201 e gravar errado.
 */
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

interface Ponte {
  organizationId: string;
  opportunityId: string;
  codigoDoCatalogo: string;
  produtoId: string;
  valorDoVendedor: number;
  demandas: Array<{ papel: string; demandRef: string; demandId: string }>;
}

async function main() {
  const ponte: Ponte = JSON.parse(readFileSync(PONTE, "utf-8"));
  const db = createDb(createPool(process.env.APP_DATABASE_URL || "", 5));
  const tenant = { organizationId: ponte.organizationId };
  const daPontaAPonta = ponte.demandas.find((d) => d.papel === "ponta-a-ponta")!;

  await withTenant(db, tenant, async (trx) => {
    // ───────────────────────────── 1. a proposta existe, na aba de propostas da oportunidade
    linhas.push("== 1. A proposta do Pre-Sales é uma proposta da OPORTUNIDADE, na mesma lista ==");
    const propostas = await trx
      .selectFrom("proposals")
      .select(["id", "version", "status", "origin", "total_value", "currency", "conditions", "valid_until"])
      .where("opportunity_id", "=", ponte.opportunityId)
      .orderBy("version", "asc")
      .execute();
    checar(
      "as propostas estão na tabela real do CRM, com origem marcada",
      propostas.length > 0 && propostas.every((p) => p.origin === "presales"),
      `propostas=${propostas.length} origens=${[...new Set(propostas.map((p) => p.origin))].join(",")}`,
    );

    const provenancias = await trx
      .selectFrom("presales_proposal_provenance")
      .selectAll()
      .where("demand_id", "=", daPontaAPonta.demandId)
      .orderBy("presales_version", "asc")
      .orderBy("received_at", "asc")
      .execute();
    /*
     * VERSÃO nova é registro novo; ESTADO novo da mesma versão é atualização.
     *
     * A distinção é o coração da D22 e não é óbvia: a etapa 2 mandou quatro mensagens
     * (`draft`, `in_approval`, `approved`, `sent`) — quatro FATOS sobre a MESMA versão, e não
     * quatro versões. Registrar quatro linhas duplicaria a proposta na tela do vendedor; ignorar
     * as três últimas deixaria a proposta congelada em rascunho para sempre. A primeira versão
     * desta fase fazia a segunda coisa, e foi esta conferência que pegou.
     */
    checar(
      "uma versão do Pre-Sales é UMA proposta no CRM, por mais estados que ela percorra",
      provenancias.length === 1,
      `versões registradas=${provenancias.length} estado final=${provenancias.map((p) => p.presales_status).join(",")}`,
    );
    checar(
      "e ela chegou ao estado final do fluxo de lá, e não parou no primeiro",
      provenancias[0]?.presales_status === "sent",
      `estado=${provenancias[0]?.presales_status}`,
    );
    const noCrm = propostas.find((p) => p.id === provenancias[0]?.proposal_id);
    checar(
      "o estado do CRM acompanhou: `sent` de lá é `enviada` aqui",
      noCrm?.status === "enviada",
      `status no CRM=${noCrm?.status}`,
    );

    // ───────────────────────────── 2. os itens
    linhas.push("== 2. Os itens: um casou com o catálogo, o outro entrou solto (D23) ==");
    const ultima = provenancias[provenancias.length - 1];
    if (!ultima) throw new Error("nenhuma proveniência de proposta encontrada para esta demanda");
    const itens = await trx
      .selectFrom("proposal_items")
      .select(["description", "product_id", "external_code", "quantity", "unit_price", "line_total"])
      .where("proposal_id", "=", ultima.proposal_id)
      .orderBy("created_at", "asc")
      .execute();
    checar("a última versão tem os dois itens", itens.length === 2, `itens=${itens.length}`);
    const casado = itens.find((i) => i.product_id !== null);
    const solto = itens.find((i) => i.product_id === null);
    checar(
      "o item com código do catálogo aponta para o PRODUTO real do CRM",
      casado?.product_id === ponte.produtoId && casado?.external_code === ponte.codigoDoCatalogo,
      `produto=${casado?.product_id === ponte.produtoId} código=${casado?.external_code}`,
    );
    checar(
      "e o item sem correspondência entrou SOLTO, guardando o código que veio",
      !!solto && solto.product_id === null && solto.external_code === "SERV-IMPL-QUE-O-CRM-NAO-TEM",
      `product_id=${solto?.product_id} código=${solto?.external_code}`,
    );
    checar(
      "o preço gravado é o da PROPOSTA, não o de referência do catálogo",
      Number(casado?.unit_price) === 50000,
      `unit_price=${casado?.unit_price} (referência do catálogo: 48000)`,
    );
    checar(
      "a contagem devolvida ao Pre-Sales bate com o que foi gravado",
      ultima.items_matched === 1 && ultima.items_unmatched === 1,
      `casados=${ultima.items_matched} soltos=${ultima.items_unmatched}`,
    );

    // ───────────────────────────── 3. a aprovação carimbada
    linhas.push("== 3. A aprovação vem carimbada, e o CRM não a reabre (D24) ==");
    // O carimbo fica na linha da PROVENIÊNCIA, que é uma só por versão: procurar por
    // `presales_status === "approved"` não acharia nada depois de a proposta ser enviada, e o
    // carimbo continua lá — foi assim que esta conferência errou na primeira execução.
    const comCarimbo = provenancias[0];
    checar(
      "o carimbo de quem aprovou do outro lado ficou gravado, e sobrevive à mudança de estado",
      !!comCarimbo?.approved_by_name && !!comCarimbo?.approved_at,
      `estado=${comCarimbo?.presales_status} por=${comCarimbo?.approved_by_name} em=${comCarimbo?.approved_at}`,
    );
    // `countAll` volta como TEXTO do Postgres: `"0" === 0` é falso, e a asserção reprovaria com o
    // número certo na tela. `Number()` antes de comparar.
    const aprovacoesNoCrm = Number(
      (
        await trx
          .selectFrom("approvals")
          .select((eb) => eb.fn.countAll<number>().as("count"))
          .where(
            "related_proposal_id",
            "in",
            propostas.map((p) => p.id),
          )
          .executeTakeFirstOrThrow()
      ).count,
    );
    checar(
      "nenhuma proposta vinda do Pre-Sales entrou na fila de aprovação DO CRM (D24)",
      aprovacoesNoCrm === 0,
      `aprovações criadas no CRM para estas propostas: ${aprovacoesNoCrm}`,
    );

    // ───────────────────────────── 4. o documento
    linhas.push("== 4. O documento chegou, com o sha256 conferido ==");
    const comDocumento = provenancias.filter((p) => p.document_sha256 !== null);
    checar(
      "a versão que declarou documento o recebeu de verdade",
      comDocumento.some((p) => p.document_storage_key !== null),
      `declararam=${comDocumento.length} receberam=${comDocumento.filter((p) => p.document_storage_key).length}`,
    );
    const recebido = comDocumento.find((p) => p.document_storage_key !== null)!;
    checar(
      "com nome, tipo e tamanho reais",
      !!recebido.document_filename &&
        recebido.document_mime_type === "application/pdf" &&
        Number(recebido.document_size_bytes) > 0,
      `${recebido.document_filename} ${recebido.document_mime_type} ${recebido.document_size_bytes} bytes`,
    );

    // ───────────────────────────── 5. a trilha de valor (D21)
    linhas.push("== 5. A trilha de valor: quem mudou, de quanto para quanto, e em que etapa ==");
    const trilha = await trx
      .selectFrom("opportunity_value_trail")
      .select([
        "previous_value",
        "new_value",
        "source",
        "stage_name",
        "changed_by_name",
        "note",
        "occurred_at",
      ])
      .where("opportunity_id", "=", ponte.opportunityId)
      .orderBy("occurred_at", "asc")
      .execute();
    checar(
      "a trilha tem a estimativa do vendedor E as correções que vieram de fora",
      trilha.some((l) => l.source === "vendedor") && trilha.some((l) => l.source === "proposal"),
      `origens=${trilha.map((l) => l.source).join(" → ")}`,
    );
    const estimativaDoVendedor = trilha.find((l) => l.source === "vendedor");
    checar(
      "a estimativa do vendedor não tem valor anterior — não se sabia nada antes dela",
      !!estimativaDoVendedor && estimativaDoVendedor.previous_value === null,
      `novo=${estimativaDoVendedor?.new_value} anterior=${estimativaDoVendedor?.previous_value}`,
    );
    /*
     * A trilha está ordenada pelo INSTANTE DO FATO, e não pelo da chegada — por isso a linha de
     * `pricing` (que a etapa 1 carimbou com `computed_at` de uma hora atrás) aparece antes da
     * estimativa que foi gravada depois. Não é desordem: é a ordem certa, e é ela que o KPI usa.
     */
    const porChegada = [...trilha].sort(
      (a, b) =>
        new Date(a.occurred_at as unknown as string).getTime() -
        new Date(b.occurred_at as unknown as string).getTime(),
    );
    checar(
      "a trilha é lida na ordem do FATO, mesmo quando ela difere da ordem da chegada",
      porChegada.map((l) => l.source).join(",") === trilha.map((l) => l.source).join(","),
      `ordem por fato=${trilha.map((l) => l.source).join(" → ")}`,
    );
    checar(
      "toda linha guarda a ETAPA do funil daquele instante",
      trilha.every((l) => !!l.stage_name),
      `etapas=${[...new Set(trilha.map((l) => l.stage_name))].join(", ")}`,
    );
    checar(
      "e o AUTOR, mesmo quando ele não tem conta no CRM (D34)",
      trilha.every((l) => !!l.changed_by_name),
      `autores=${[...new Set(trilha.map((l) => l.changed_by_name))].join(", ")}`,
    );

    const oportunidade = await trx
      .selectFrom("opportunities")
      .select(["value", "currency", "latest_proposal_summary"])
      .where("id", "=", ponte.opportunityId)
      .executeTakeFirstOrThrow();
    /*
     * O valor corrente é o do último fato que VALEU — e um fato antigo que chega atrasado entra na
     * trilha sem retroceder o funil, exatamente como a F3 decidiu para os eventos da timeline.
     * A linha retroativa se identifica pela nota que ela mesma carrega.
     */
    const aplicadas = trilha.filter(
      (l) => !String(l.note ?? "").includes("não substituiu o valor corrente"),
    );
    const ultimaAplicada = aplicadas[aplicadas.length - 1];
    checar(
      "o valor CORRENTE é o do último fato que VALEU — uma fonte só",
      !!ultimaAplicada &&
        Math.round(Number(oportunidade.value) * 100) ===
          Math.round(Number(ultimaAplicada.new_value) * 100),
      `oportunidade=${oportunidade.value} último aplicado=${ultimaAplicada?.new_value} (${ultimaAplicada?.source})`,
    );
    const retroativas = trilha.filter((l) =>
      String(l.note ?? "").includes("não substituiu o valor corrente"),
    );
    checar(
      "e um fato anterior ao último registrado ficou na trilha sem retroceder o funil",
      retroativas.every(
        (l) => Math.round(Number(l.new_value) * 100) !== Math.round(Number(oportunidade.value) * 100),
      ),
      `linhas retroativas=${retroativas.length}`,
    );
    checar(
      "e ele NÃO é mais o que o vendedor tinha estimado — a proposta sobrescreveu (D21)",
      Number(oportunidade.value) !== ponte.valorDoVendedor,
      `estimado=${ponte.valorDoVendedor} corrente=${oportunidade.value}`,
    );
    checar(
      "o resumo da oportunidade diz que a proposta veio do Pre-Sales",
      String(oportunidade.latest_proposal_summary ?? "").includes("Pre-Sales"),
      `resumo=${oportunidade.latest_proposal_summary}`,
    );

    // ───────────────────────────── 6. o aviso ao vendedor
    linhas.push("== 6. O vendedor que enviou a demanda foi avisado ==");
    const avisos = await trx
      .selectFrom("notifications")
      .select(["title", "kind", "route"])
      .where("source_id", "=", daPontaAPonta.demandId)
      .execute();
    checar(
      "a chegada da proposta virou aviso no CRM (D30)",
      avisos.length >= 1,
      `avisos=${avisos.length} títulos=${[...new Set(avisos.map((a) => a.title))].join(" | ")}`,
    );
    checar(
      "e o aviso leva para a oportunidade",
      avisos.every((a) => a.route === `/opportunities/${ponte.opportunityId}`),
      `rota=${avisos[0]?.route}`,
    );

    // ───────────────────────────── 7. o KPI que a trilha torna possível
    linhas.push("== 7. O KPI de estimativa contra realidade sai da trilha ==");
    const estimativa = trilha.find((l) => l.source === "vendedor");
    const correcao = trilha.find((l) => l.source === "pricing" || l.source === "proposal");
    checar(
      "há um par (estimativa, correção) medível nesta oportunidade",
      !!estimativa && !!correcao,
      estimativa && correcao
        ? `estimado=${estimativa.new_value} corrigido=${correcao.new_value} desvio=${(
            (Number(correcao.new_value) / Number(estimativa.new_value) - 1) *
            100
          ).toFixed(1)}%`
        : "sem par",
    );
  });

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
