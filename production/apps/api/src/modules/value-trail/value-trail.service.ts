import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { whereOpportunityNotDeleted, withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { assertOpportunityVisible } from "../permissions/opportunity-scope.js";
import { assertValorLivre } from "./value-lock.js";

/**
 * F4 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — a TRILHA DE VALOR (D21).
 *
 * ## Por que existe, e por que não são duas colunas
 *
 * A D21 decidiu que o valor vindo do PreSales **sobrescreve** o da oportunidade. Sobrescrever é a
 * escolha barata e perigosa: sem rastro, ninguém consegue mais dizer o que o vendedor tinha
 * estimado, e a pergunta que dá dinheiro ("nossa estimativa em Qualificação costuma errar quanto?")
 * fica sem resposta para sempre. Duas colunas — "valor do vendedor" e "valor do PreSales" — seriam
 * a alternativa óbvia e resolveriam só o caso de HOJE: no dia em que uma terceira fonte escrever
 * valor, seriam três colunas, e nenhuma delas guardaria a ORDEM em que as coisas aconteceram.
 *
 * A trilha resolve os dois: o valor corrente continua sendo um só (`opportunities.value`, uma
 * fonte, sem ambiguidade para quem soma pipeline) e cada mudança vira linha, com a origem e a
 * etapa do funil daquele instante.
 *
 * ## O que este serviço NÃO faz
 *
 * Não decide se o valor deve mudar (fora a trava da proposta liberada, `value-lock.ts`). Quem decide é quem chama — a edição da oportunidade, o retrato
 * do projeto, a proposta que chega. Este serviço aplica e registra, na mesma transação, porque um
 * valor aplicado sem linha na trilha é exatamente o que a D21 existe para impedir; e uma linha sem
 * o valor aplicado seria uma medição de algo que não aconteceu.
 */

export type OrigemDoValor = "vendedor" | "ia" | "pricing" | "proposal";

export interface MudancaDeValor {
  opportunityId: string;
  novoValor: number;
  moeda?: string;
  origem: OrigemDoValor;
  usuarioId?: string | null;
  nome?: string | null;
  demandId?: string | null;
  proposalId?: string | null;
  nota?: string | null;
  /**
   * O instante do FATO. Ausente = agora.
   *
   * Um instante anterior ao da última linha da trilha grava a linha e NÃO substitui o valor
   * corrente: fato atrasado é fato, mas não é notícia nova.
   */
  ocorridoEm?: string | null;
}

export type SituacaoDoImposto = "incluido" | "nao_incluido" | "nao_informado";

export interface LinhaDaTrilha {
  /** R2-07: só quando a mudança trocou a moeda; `previousValue` está nela. */
  previousCurrency: string | null;
  /** R2-07: só em linha de proposta. Os três casos são distintos; `null` = não é proposta. */
  taxStatus: SituacaoDoImposto | null;
  id: string;
  previousValue: number | null;
  newValue: number;
  currency: string;
  source: OrigemDoValor;
  stageName: string | null;
  changedByName: string | null;
  proposalId: string | null;
  demandId: string | null;
  note: string | null;
  occurredAt: string;
}

/** Uma etapa do funil, com o que a trilha mediu nela. */
export interface LinhaDoKpi {
  chave: string;
  rotulo: string;
  /** Quantas oportunidades tiveram valor estimado por gente E depois corrigido por pricing/proposta. */
  oportunidades: number;
  /** Soma dos valores estimados (origem `vendedor`/`ia`) que foram depois corrigidos. */
  estimado: number;
  /** Soma dos valores que os corrigiram (origem `pricing`/`proposal`). */
  realizado: number;
  /** `realizado / estimado - 1`, em pontos percentuais. Null quando o estimado é zero. */
  desvioPercentual: number | null;
}

export interface KpiDeValor {
  desde: string;
  porEtapa: LinhaDoKpi[];
  porVendedor: LinhaDoKpi[];
  /** Pares (estimativa, correção) medidos. Zero significa "ainda não há o que comparar". */
  paresMedidos: number;
}

/** As origens que representam um palpite humano/da IA, e as que representam a conta feita. */
const ESTIMATIVA: ReadonlySet<OrigemDoValor> = new Set<OrigemDoValor>(["vendedor", "ia"]);

/** Uma linha da trilha, reduzida ao que o emparelhamento precisa. */
export interface LinhaParaKpi {
  opportunity_id: string;
  new_value: string | number;
  source: string;
  stage_id: string | null;
  stage_name: string | null;
  changed_by_user_id: string | null;
  changed_by_name: string | null;
}

export interface ParDeValor {
  estimado: number;
  realizado: number;
  etapaChave: string;
  etapaRotulo: string;
  vendedorChave: string;
  vendedorRotulo: string;
}

/**
 * O emparelhamento, separado do banco de propósito — é a regra do KPI, e ela precisa ser provável
 * caso a caso sem subir Postgres.
 *
 * Um par é: a ÚLTIMA estimativa humana/da IA de uma oportunidade, e a PRIMEIRA correção vinda da
 * conta (`pricing`, `proposal`) que veio DEPOIS dela. Não é "todo valor contra todo valor": um
 * vendedor que corrige o próprio palpite três vezes antes de o pré-vendas responder não errou três
 * vezes — errou uma, e a que vale é a que estava valendo quando a conta chegou.
 *
 * A etapa e o vendedor do par são os da ESTIMATIVA. É a estimativa que está sendo medida; atribuir
 * o desvio à etapa em que a resposta chegou responderia a pergunta errada ("em que etapa o
 * pré-vendas costuma responder?").
 *
 * Espera as linhas ordenadas por (oportunidade, instante crescente).
 */
export function emparelharEstimativas(linhas: readonly LinhaParaKpi[]): ParDeValor[] {
  const encontrados: ParDeValor[] = [];
  let oportunidadeAtual: string | null = null;
  let aberta: LinhaParaKpi | null = null;

  for (const l of linhas) {
    if (l.opportunity_id !== oportunidadeAtual) {
      oportunidadeAtual = l.opportunity_id;
      aberta = null;
    }
    const origem = l.source as OrigemDoValor;
    if (ESTIMATIVA.has(origem)) {
      aberta = l;
      continue;
    }
    if (!aberta) continue;
    encontrados.push({
      estimado: Number(aberta.new_value),
      realizado: Number(l.new_value),
      etapaChave: aberta.stage_id ?? "sem-etapa",
      etapaRotulo: aberta.stage_name ?? "Sem etapa",
      vendedorChave: aberta.changed_by_user_id ?? "sem-autor",
      vendedorRotulo: aberta.changed_by_name ?? "Sem autor registrado",
    });
    // Fechado: a próxima correção da mesma oportunidade só conta se houver uma estimativa NOVA
    // entre as duas. Sem isso, uma proposta revisada contaria como um segundo erro do vendedor.
    aberta = null;
  }
  return encontrados;
}

/** A agregação por chave, também pura: é ela que produz o desvio percentual que a tela mostra. */
export function agruparPares(
  pares: readonly ParDeValor[],
  chave: (p: ParDeValor) => string,
  rotulo: (p: ParDeValor) => string,
): LinhaDoKpi[] {
  const mapa = new Map<string, LinhaDoKpi>();
  for (const p of pares) {
    const k = chave(p);
    const atual = mapa.get(k) ?? {
      chave: k,
      rotulo: rotulo(p),
      oportunidades: 0,
      estimado: 0,
      realizado: 0,
      desvioPercentual: null,
    };
    atual.oportunidades += 1;
    atual.estimado += p.estimado;
    atual.realizado += p.realizado;
    mapa.set(k, atual);
  }
  return [...mapa.values()]
    .map((l) => ({
      ...l,
      estimado: Math.round(l.estimado * 100) / 100,
      realizado: Math.round(l.realizado * 100) / 100,
      desvioPercentual:
        l.estimado === 0 ? null : Math.round((l.realizado / l.estimado - 1) * 1000) / 10,
    }))
    .sort((a, b) => b.oportunidades - a.oportunidades || a.rotulo.localeCompare(b.rotulo));
}

function situacaoDoImposto(origem: string, incluido: boolean | null): SituacaoDoImposto | null {
  if (origem !== "proposal") return null;
  if (incluido === true) return "incluido";
  return incluido === false ? "nao_incluido" : "nao_informado";
}

@Injectable()
export class ValueTrailService {
  private readonly logger = new Logger(ValueTrailService.name);

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /**
   * Aplica o valor à oportunidade e grava a linha, DENTRO da transação de quem chamou.
   *
   * Devolve o id da linha, que é o `value_trail_entry_id` que o contrato manda devolver quando o
   * valor mudou — e devolve `null` quando o valor NÃO mudou, que é a outra metade da mesma frase:
   * o contrato diz "presente quando o valor mudou", então ausente tem de significar "não mudou", e
   * não "não sei".
   */
  async registrarNaTransacao(
    trx: Transaction<Database>,
    organizationId: string,
    mudanca: MudancaDeValor,
  ): Promise<string | null> {
    const oportunidade = await trx
      .selectFrom("opportunities")
      .leftJoin("stages", "stages.id", "opportunities.stage_id")
      .select([
        "opportunities.id as id",
        "opportunities.value as value",
        "opportunities.currency as currency",
        "opportunities.stage_id as stageId",
        "stages.name as stageName",
      ])
      .where("opportunities.id", "=", mudanca.opportunityId)
      .$call(whereOpportunityNotDeleted)
      .executeTakeFirst();
    if (!oportunidade) return null;

    const anterior = oportunidade.value === null ? null : Number(oportunidade.value);
    const novo = Math.round(mudanca.novoValor * 100) / 100;
    // Comparação em centavos, e não em ponto flutuante: `numeric` do Postgres volta como texto e
    // `1234.5 !== 1234.50` seria uma mudança fantasma toda vez que alguém salvasse a oportunidade
    // sem tocar no valor — enchendo a trilha de linhas que não mediram nada.
    // R2-07: o mesmo número em OUTRA moeda é outra quantia, e entra na trilha.
    const moedaAnterior = (oportunidade.currency ?? "BRL").toUpperCase();
    const moeda = (mudanca.moeda ?? moedaAnterior).toUpperCase();
    const trocouMoeda = anterior !== null && moeda !== moedaAnterior;
    if (!trocouMoeda && anterior !== null && Math.round(anterior * 100) === Math.round(novo * 100))
      return null;
    if (mudanca.origem !== "proposal") await assertValorLivre(trx, mudanca.opportunityId);

    const ocorridoEm = mudanca.ocorridoEm ?? new Date().toISOString();

    /*
     * Um fato ANTIGO entra na trilha e NÃO retrocede o valor corrente.
     *
     * É a mesma regra que a F3 escreveu para a timeline ("o instante do fato, não o da chegada"),
     * e ela vale aqui pelo mesmo motivo: a entrega é em segundo plano, com retentativa, e nada
     * garante que os fatos cheguem na ordem em que aconteceram. Se a ordem de CHEGADA mandasse,
     * uma precificação de uma hora atrás, reentregue depois da proposta assinada, jogaria o valor
     * da oportunidade de volta para o número antigo — e o funil do vendedor andaria para trás
     * sozinho.
     *
     * A linha é gravada de qualquer jeito: o fato aconteceu, e a trilha é o registro dos fatos. O
     * que ela não faz é reescrever o presente com um passado que chegou atrasado.
     */
    const maisRecente = await trx
      .selectFrom("opportunity_value_trail")
      .select(["occurred_at"])
      .where("opportunity_id", "=", mudanca.opportunityId)
      .orderBy("occurred_at", "desc")
      .limit(1)
      .executeTakeFirst();
    const retroativo =
      !!maisRecente &&
      new Date(ocorridoEm).getTime() <
        new Date(maisRecente.occurred_at as unknown as string).getTime();

    // A nota diz, na própria linha, que este fato chegou tarde — sem isso alguém lendo a trilha
    // veria uma mudança que não bate com o valor corrente e concluiria que há defeito.
    const AVISO_RETROATIVO =
      "fato anterior ao último registrado; entrou na trilha e não substituiu o valor corrente";
    let nota: string | null = mudanca.nota ?? null;
    if (trocouMoeda) nota = [nota, `moeda anterior ${moedaAnterior}`].filter(Boolean).join(" — ");
    if (retroativo) nota = nota ? `${nota} — ${AVISO_RETROATIVO}` : AVISO_RETROATIVO;

    // O NOME é o que o relatório lê, e ele precisa sobreviver ao usuário ser desativado ou
    // removido (`changed_by_user_id` é `on delete set null`). Quem passa só o id não precisa saber
    // disso: o nome é resolvido aqui, uma vez, no instante do fato.
    let nome = mudanca.nome ?? null;
    if (!nome && mudanca.usuarioId) {
      const u = await trx
        .selectFrom("users")
        .select("name")
        .where("id", "=", mudanca.usuarioId)
        .executeTakeFirst();
      nome = u?.name ?? null;
    }

    if (!retroativo) {
      await trx
        .updateTable("opportunities")
        .set({ value: novo, currency: moeda })
        .where("id", "=", mudanca.opportunityId)
        .execute();
    }

    const linha = await trx
      .insertInto("opportunity_value_trail")
      .values({
        organization_id: organizationId,
        opportunity_id: mudanca.opportunityId,
        previous_value: anterior,
        new_value: novo,
        currency: moeda,
        source: mudanca.origem,
        stage_id: oportunidade.stageId ?? null,
        stage_name: oportunidade.stageName ?? null,
        changed_by_user_id: mudanca.usuarioId ?? null,
        changed_by_name: nome,
        presales_demand_id: mudanca.demandId ?? null,
        proposal_id: mudanca.proposalId ?? null,
        note: nota,
        occurred_at: ocorridoEm,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();

    return linha.id;
  }

  /**
   * A PRIMEIRA linha da trilha: a oportunidade nasceu já com um valor.
   *
   * Método próprio, e não `registrarNaTransacao`, porque a linha aqui não corrige coisa alguma —
   * `previous_value` é nulo e nada precisa ser aplicado, já que o `insert` acabou de gravar o
   * valor. Sem ela, uma oportunidade criada com estimativa e corrigida depois pelo pré-vendas não
   * teria estimativa nenhuma contra a qual comparar, e o KPI nasceria vazio na instalação que mais
   * o usaria.
   *
   * Valor zero não vira linha: "criei sem preencher o valor" não é uma estimativa.
   */
  async registrarValorInicialNaTransacao(
    trx: Transaction<Database>,
    organizationId: string,
    entrada: {
      opportunityId: string;
      valor: number;
      moeda?: string | null;
      usuarioId?: string | null;
      stageId?: string | null;
    },
  ): Promise<string | null> {
    const valor = Math.round(entrada.valor * 100) / 100;
    if (valor <= 0) return null;

    const etapa = entrada.stageId
      ? await trx
          .selectFrom("stages")
          .select("name")
          .where("id", "=", entrada.stageId)
          .executeTakeFirst()
      : undefined;

    let nome: string | null = null;
    if (entrada.usuarioId) {
      const u = await trx
        .selectFrom("users")
        .select("name")
        .where("id", "=", entrada.usuarioId)
        .executeTakeFirst();
      nome = u?.name ?? null;
    }

    const linha = await trx
      .insertInto("opportunity_value_trail")
      .values({
        organization_id: organizationId,
        opportunity_id: entrada.opportunityId,
        previous_value: null,
        new_value: valor,
        currency: (entrada.moeda ?? "BRL").toUpperCase(),
        source: "vendedor",
        stage_id: entrada.stageId ?? null,
        stage_name: etapa?.name ?? null,
        changed_by_user_id: entrada.usuarioId ?? null,
        changed_by_name: nome,
        note: "valor declarado na criação da oportunidade",
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    return linha.id;
  }

  /** A mesma coisa, abrindo a própria transação — para quem chama de fora de uma. */
  async registrar(tenantContext: TenantContext, mudanca: MudancaDeValor): Promise<string | null> {
    return withTenant(this.db, tenantContext, (trx) =>
      this.registrarNaTransacao(trx, tenantContext.organizationId, mudanca),
    );
  }

  /**
   * Registra sem deixar a falha derrubar quem chamou.
   *
   * Usado no caminho de edição da oportunidade, que já respondeu ao usuário: perder a linha da
   * trilha é ruim, mas fazer a edição falhar por causa dela seria pior — e o log diz o que faltou.
   */
  async registrarSemQuebrar(
    tenantContext: TenantContext,
    mudanca: MudancaDeValor,
  ): Promise<string | null> {
    try {
      return await this.registrar(tenantContext, mudanca);
    } catch (err) {
      this.logger.warn(
        `cdc16 F4: falha ao registrar a trilha de valor da oportunidade ${mudanca.opportunityId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  async listarDaOportunidade(
    tenantContext: TenantContext,
    opportunityId: string,
    limite = 50,
    /**
     * CRM-E passo 0: quando vem de rota HTTP, a trilha só abre para quem enxerga a oportunidade
     * (fora do recorte = 404). Chamadas internas (sem viewer) seguem como antes.
     */
    viewerEmail?: string,
  ): Promise<LinhaDaTrilha[]> {
    const linhas = await withTenant(this.db, tenantContext, async (trx) => {
      if (viewerEmail) await assertOpportunityVisible(trx, viewerEmail, opportunityId);
      return trx
        .selectFrom("opportunity_value_trail as t")
        .leftJoin("presales_proposal_provenance as p", "p.proposal_id", "t.proposal_id")
        .select([
          "t.id",
          "t.previous_value",
          "t.new_value",
          "t.currency",
          "t.source",
          "t.stage_name",
          "t.changed_by_name",
          "t.proposal_id",
          "t.presales_demand_id",
          "t.note",
          "t.occurred_at",
          "p.tax_included",
        ])
        .where("t.opportunity_id", "=", opportunityId)
        .orderBy("t.occurred_at", "desc")
        .limit(Math.min(Math.max(limite, 1), 200))
        .execute();
    });

    return linhas.map((l) => ({
      id: l.id,
      previousValue: l.previous_value === null ? null : Number(l.previous_value),
      newValue: Number(l.new_value),
      currency: l.currency,
      previousCurrency: /moeda anterior ([A-Z]{3})/.exec(l.note ?? "")?.[1] ?? null,
      taxStatus: situacaoDoImposto(l.source, l.tax_included),
      source: l.source as OrigemDoValor,
      stageName: l.stage_name,
      changedByName: l.changed_by_name,
      proposalId: l.proposal_id,
      demandId: l.presales_demand_id,
      note: l.note,
      occurredAt: new Date(l.occurred_at as unknown as string).toISOString(),
    }));
  }

  /**
   * O KPI de estimativa contra realidade (D21), por etapa e por vendedor.
   *
   * ## O que é comparado com o quê
   *
   * Um par é: a ÚLTIMA estimativa humana/da IA (`vendedor`, `ia`) de uma oportunidade, e a
   * PRIMEIRA correção vinda da conta (`pricing`, `proposal`) que veio DEPOIS dela. Não é "todo
   * valor contra todo valor": um vendedor que corrige o próprio palpite três vezes antes de o
   * pré-vendas responder não errou três vezes — errou uma, e a que vale é a que estava valendo
   * quando a conta chegou.
   *
   * A etapa e o vendedor do par são os da ESTIMATIVA, não os da correção. É a estimativa que está
   * sendo medida; atribuir o desvio à etapa em que a resposta chegou responderia a pergunta errada
   * ("em que etapa o pré-vendas costuma responder?").
   *
   * Sem par, a oportunidade não entra em lugar nenhum — e `paresMedidos: 0` é a resposta honesta
   * de uma instalação que ainda não acumulou história, em vez de uma tabela de zeros que parece
   * uma medição.
   */
  async kpi(tenantContext: TenantContext, desdeIso: string): Promise<KpiDeValor> {
    const pares = await withTenant(this.db, tenantContext, async (trx) => {
      const linhas = await trx
        .selectFrom("opportunity_value_trail")
        .select([
          "opportunity_id",
          "new_value",
          "source",
          "stage_id",
          "stage_name",
          "changed_by_user_id",
          "changed_by_name",
          "occurred_at",
        ])
        .where("occurred_at", ">=", desdeIso as never)
        .orderBy("opportunity_id")
        .orderBy("occurred_at", "asc")
        .execute();
      return linhas;
    });

    const encontrados = emparelharEstimativas(pares as unknown as LinhaParaKpi[]);

    return {
      desde: desdeIso,
      paresMedidos: encontrados.length,
      porEtapa: agruparPares(
        encontrados,
        (p) => p.etapaChave,
        (p) => p.etapaRotulo,
      ),
      porVendedor: agruparPares(
        encontrados,
        (p) => p.vendedorChave,
        (p) => p.vendedorRotulo,
      ),
    };
  }
}
