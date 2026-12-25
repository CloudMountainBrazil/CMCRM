import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import { sql } from "kysely";
import { resolveCmsaasApiKey, withTenant, type Database, type TenantContext } from "db";
import { ConfigService } from "@nestjs/config";
import { KYSELY_DB } from "../../db/db.module.js";
import { requireEnv } from "../../config/require-env.js";
import { PlatformOperationsService } from "../platform-operations/platform-operations.service.js";
import { relativeDeltaPct, trendOf, type TrendDirection } from "../../common/trend-window.js";
import {
  fetchCmsaasDailySeries,
  fetchCmsaasUsageSummary,
  type AiUsageGroupBy,
  type CmsaasUsageRow,
} from "./cmsaas-usage.client.js";

/**
 * **Consumo de IA por recorte** (doc 19) — o que substitui a antiga tela de "Credenciais de
 * IA". A chave de IA passa a viver no CMSaaS, uma por instalação, com markup e ciclo próprios;
 * a instalação deixa de cadastrar chave e passa a PERGUNTAR quanto gastou, e por quem.
 *
 * ## As duas fontes, e por que elas não são somadas
 *
 * O número de "quanto custou" tem uma fonte só: o CMSaaS, que fatura. Todo valor aqui já vem
 * com markup embutido — não existe custo bruto nem margem nesta resposta, em nível nenhum.
 *
 * Só que hoje o CMSaaS enxerga apenas o que passou pelo `ai-proxy` dele, enquanto quase toda
 * execução de IA do CMCRM ainda roda com credencial da própria organização e é registrada em
 * `ai_runs` (medido em 21/08/2026 no ambiente de dev: 68 chamadas faturadas contra 126
 * execuções locais). Mostrar só o faturado seria dizer que a instalação usou IA seis vezes
 * menos do que usou; somar as duas contagens numa coluna só seria pior, porque assim que o
 * worker passar a rotear pelo CMSaaS a MESMA execução vai existir dos dois lados e a soma
 * viraria contagem dupla — silenciosa, e justamente no momento em que o número passa a
 * importar.
 *
 * Por isso cada linha carrega as duas medidas em campos separados, cada uma com sua origem
 * declarada: `billed*` é o que o CMSaaS faturou, `local*` é o que esta instalação registrou.
 * A coluna de dinheiro existe só do lado faturado. Nada é estimado, nada é inferido, e a soma
 * de `billedCostUsd` das linhas fecha com `totalBilledCostUsd` do ciclo — é o que a prova
 * verifica.
 *
 * ## Chamadas sem pessoa atribuída
 *
 * `key: null` (dos dois lados) é chamada sem atribuição naquela dimensão, e vira uma linha
 * própria — "Automático (sem pessoa)" no recorte de usuário. Ela **nunca** é fundida com uma
 * linha nomeada nem descartada: 66 das 126 execuções locais são assim, e uma tela de consumo
 * que esconde metade do consumo não é uma tela de consumo.
 */

export interface AiUsageRowDto {
  /** Chave crua da origem — `null` quando a chamada não tem atribuição nesta dimensão. */
  key: string | null;
  /** Rótulo pronto para leitura (nome da pessoa quando o identificador opaco resolve). */
  label: string;
  /** Faturado pelo CMSaaS no ciclo, JÁ com markup. `null` = esta linha não existe lá. */
  billedCostUsd: number | null;
  billedCalls: number | null;
  billedInputTokens: number | null;
  billedOutputTokens: number | null;
  /** Execuções registradas em `ai_runs`. Sem valor: o que a instalação paga é o faturado. */
  localRuns: number | null;
  localInputTokens: number | null;
  localOutputTokens: number | null;
}

export type AiUsageCycleSource = "cmsaas" | "heartbeat" | "mes-corrente";

export interface AiUsageDto {
  groupBy: AiUsageGroupBy;
  /** Recorte temporal efetivamente aplicado às DUAS fontes. */
  cycleStart: string | null;
  cycleEnd: string | null;
  cycleSource: AiUsageCycleSource;
  /** Faturado no ciclo (CMSaaS). `null` quando a origem não respondeu — nunca 0 por omissão. */
  totalBilledCostUsd: number | null;
  totalBilledCalls: number | null;
  totalLocalRuns: number;
  rows: AiUsageRowDto[];
  /**
   * doc 21 Fase 2 — a variação do **valor faturado** contra o ciclo anterior já fechado, e a
   * série do ciclo corrente.
   *
   * As duas pontas vêm da MESMA fonte (o CMSaaS, que fatura) e da mesma unidade (dólar já com
   * markup, ciclo a ciclo). É a única comparação legítima nesta faixa: o comentário da faixa em
   * `AdminAiUsagePage.tsx` já registra por que o orçamento **não** serve de base para o
   * faturado — ele é custo estimado por mês-calendário e sem markup, e o faturado é o ciclo com
   * markup. E o número de chamadas faturadas não se compara com execuções locais: são universos
   * distintos, e uma instalação real foi medida com 68 chamadas faturadas contra 0 execuções
   * locais no mesmo recorte. Divergir é o estado normal, não um defeito.
   *
   * `sparkline` é o ACUMULADO do ciclo dia a dia, não o gasto de cada dia: o cartão mostra o
   * total do ciclo, e uma série de gastos diários ao lado de um acumulado leria como se o
   * número do cartão fosse o do último dia. Vazia quando o recorte diário não respondeu.
   */
  billedTrend: {
    value: number | null;
    previous: number | null;
    previousCycleStart: string | null;
    previousCycleEnd: string | null;
    deltaPct?: number;
    trend: TrendDirection;
    sparkline: number[];
  } | null;
  /** `false` = o faturado não pôde ser lido; a tela precisa dizer isso em vez de mostrar zero. */
  cmsaasAvailable: boolean;
  cmsaasError: string | null;
  notes: string[];
}

/** Rótulo da linha sem atribuição, por recorte — cada dimensão tem uma ausência diferente. */
const ROTULO_SEM_CHAVE: Record<AiUsageGroupBy, string> = {
  user: "Automático (sem pessoa)",
  agent: "Sem agente declarado",
  task: "Sem tarefa (agentes e outras chamadas)",
  trigger: "Sem gatilho declarado",
  provider: "Provedor não registrado",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LinhaLocal {
  key: string | null;
  runs: number;
  inputTokens: number;
  outputTokens: number;
}

interface Acumulado {
  key: string | null;
  billedCostUsd: number | null;
  billedCalls: number | null;
  billedInputTokens: number | null;
  billedOutputTokens: number | null;
  localRuns: number | null;
  localInputTokens: number | null;
  localOutputTokens: number | null;
}

/**
 * A variação do valor faturado, e a série acumulada do ciclo (doc 21 Fase 2).
 *
 * **Polaridade `menor-e-melhor`, e não é arbitrário.** Este cartão é dinheiro a pagar, numa tela
 * de administração de custo cujo próprio subtítulo é "quanto esta instalação consumiu". Subir é
 * o que exige olhar; por isso a alta sai em vermelho e a queda em verde. É a mesma disciplina do
 * tempo médio de resposta no Meu Dia — a direção é a leitura de negócio do indicador, nunca o
 * sinal do número.
 *
 * A série é o ACUMULADO dia a dia dentro do ciclo, porque o valor do cartão é o total do ciclo:
 * desenhar o gasto de cada dia ao lado de um acumulado faria a linha terminar num patamar que
 * não é o número exibido.
 */
function montarVariacaoFaturada(
  valor: number | null,
  anterior: { cycle_start: string; cycle_end: string; total_billed_cost_usd: number } | null,
  serie: { ok: boolean; summary?: { rows: CmsaasUsageRow[] } },
): AiUsageDto["billedTrend"] {
  if (valor === null) return null;
  const previous = anterior ? Number(anterior.total_billed_cost_usd) : null;
  const deltaPct = relativeDeltaPct(valor, previous);
  let acumulado = 0;
  const sparkline =
    serie.ok && serie.summary
      ? serie.summary.rows.map((linha) => {
          acumulado += Number(linha.billed_cost_usd ?? 0);
          // 6 casas: o mesmo arredondamento que a Fase 1 do doc 19 fixou para não fazer a soma
          // das linhas divergir do total do ciclo.
          return Math.round(acumulado * 1_000_000) / 1_000_000;
        })
      : [];
  return {
    value: valor,
    previous,
    previousCycleStart: anterior?.cycle_start ?? null,
    previousCycleEnd: anterior?.cycle_end ?? null,
    deltaPct,
    trend: trendOf(deltaPct, "menor-e-melhor"),
    // Uma linha só não é série: seria uma reta afirmando estabilidade a partir de uma medição.
    sparkline: sparkline.length >= 2 ? sparkline : [],
  };
}

@Injectable()
export class AiUsageService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(PlatformOperationsService)
    private readonly platformOperations: PlatformOperationsService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  async getUsage(tenantContext: TenantContext, groupBy: AiUsageGroupBy): Promise<AiUsageDto> {
    // O DTO da rota ja recusa recorte fora da lista, mas ele e a unica barreira: um chamador
    // interno nao passa por pipe. Sem esta checagem, um recorte desconhecido nao falha aqui —
    // ele vira `COLUNA_LOCAL[recorte] === undefined`, monta um `group by undefined` e estoura
    // la embaixo como 500 sem nome, que e o pior lugar para descobrir o erro.
    if (!(groupBy in COLUNA_LOCAL)) {
      throw new BadRequestException(`recorte de consumo de IA desconhecido: ${groupBy}`);
    }

    const baseUrl = requireEnv(this.config, "CMSAAS_BASE_URL");
    // Fase 2 de `fleet-manager:docs/cdc/14`, item 6 (D8): terceiro e último ponto que lia a chave
    // de `process.env`. Os outros dois estão no worker Temporal (`activities.ts`, heartbeat e
    // ai-proxy). Eram dois processos, cada um com o seu `.env`: trocar a chave exigia editar dois
    // arquivos e reiniciar os dois, e esquecer um deixava metade da instalação autenticando com a
    // chave antiga, sem erro visível até a velha ser revogada. Agora o banco é a fonte única.
    const { apiKey } = await resolveCmsaasApiKey(this.db);

    const semChave = {
      ok: false as const,
      httpStatus: 0,
      message:
        "Esta instalação não tem a chave do CMSaaS configurada, então o consumo faturado não pode ser lido.",
    };
    // As duas leituras em paralelo: o recorte que a tela escolheu e a série diária do ciclo.
    // Uma requisição a mais por carregamento, e não por troca de aba — a série não muda com o
    // recorte. Se a série falhar sozinha, o cartão perde a linha e mantém o número.
    const [remoto, serieDiaria] = apiKey
      ? await Promise.all([
          fetchCmsaasUsageSummary({ baseUrl, apiKey }, groupBy),
          fetchCmsaasDailySeries({ baseUrl, apiKey }),
        ])
      : [semChave, semChave];

    const snapshot = await this.platformOperations.getIaKbBillingSnapshot();
    const ciclo = resolverCiclo(remoto.ok ? remoto.summary : null, snapshot.ia_kb_billing);

    return withTenant(this.db, tenantContext, async (trx) => {
      const janela = resolverJanela(ciclo);
      const locais = await this.lerLocais(trx, groupBy, janela);
      const totalLocalRuns = await this.contarTotalLocal(trx, janela);

      const linhasRemotasCruas: CmsaasUsageRow[] = remoto.ok ? remoto.summary.rows : [];
      const idsPorNome =
        groupBy === "user"
          ? await this.resolverIdsPorNome(
              trx,
              linhasRemotasCruas.map((l) => l.key),
            )
          : new Map<string, string>();
      const acumulados = new Map<string, Acumulado>();
      for (const linha of linhasFaturadas(groupBy, linhasRemotasCruas, idsPorNome)) {
        acumulados.set(chaveDoMapa(linha.key), {
          key: linha.key,
          billedCostUsd: Number(linha.billed_cost_usd ?? 0),
          billedCalls: Number(linha.calls ?? 0),
          billedInputTokens: Number(linha.input_tokens ?? 0),
          billedOutputTokens: Number(linha.output_tokens ?? 0),
          localRuns: null,
          localInputTokens: null,
          localOutputTokens: null,
        });
      }

      for (const linha of locais) {
        const id = chaveDoMapa(linha.key);
        const existente = acumulados.get(id);
        if (existente) {
          existente.localRuns = linha.runs;
          existente.localInputTokens = linha.inputTokens;
          existente.localOutputTokens = linha.outputTokens;
        } else {
          acumulados.set(id, {
            key: linha.key,
            billedCostUsd: null,
            billedCalls: null,
            billedInputTokens: null,
            billedOutputTokens: null,
            localRuns: linha.runs,
            localInputTokens: linha.inputTokens,
            localOutputTokens: linha.outputTokens,
          });
        }
      }

      const rotulos = await this.resolverRotulos(
        trx,
        groupBy,
        [...acumulados.values()].map((a) => a.key),
      );

      const rows: AiUsageRowDto[] = [...acumulados.values()]
        .map((a) => ({
          ...a,
          label: a.key === null ? ROTULO_SEM_CHAVE[groupBy] : (rotulos.get(a.key) ?? a.key),
        }))
        .sort(ordenarPorRelevancia);

      const faturadoAgora = remoto.ok ? Number(remoto.summary.total_billed_cost_usd ?? 0) : null;
      const anterior = remoto.ok ? (remoto.summary.previous_cycle ?? null) : null;

      return {
        groupBy,
        cycleStart: janela.inicio,
        cycleEnd: janela.fim,
        cycleSource: janela.origem,
        totalBilledCostUsd: remoto.ok ? Number(remoto.summary.total_billed_cost_usd ?? 0) : null,
        totalBilledCalls: remoto.ok ? Number(remoto.summary.total_calls ?? 0) : null,
        totalLocalRuns,
        rows,
        billedTrend: montarVariacaoFaturada(faturadoAgora, anterior, serieDiaria),
        cmsaasAvailable: remoto.ok,
        cmsaasError: remoto.ok ? null : remoto.message,
        notes: montarNotas(groupBy, remoto.ok, totalLocalRuns, janela.origem),
      } satisfies AiUsageDto;
    });
  }

  /**
   * O complemento local. Recorte temporal IDÊNTICO ao do faturado (mesma janela) — comparar
   * duas medidas de períodos diferentes na mesma linha é o jeito mais rápido de publicar dois
   * números que nunca fecham.
   */
  private async lerLocais(
    trx: Kysely<Database>,
    groupBy: AiUsageGroupBy,
    janela: Janela,
  ): Promise<LinhaLocal[]> {
    const chave = COLUNA_LOCAL[groupBy];
    let query = trx
      .selectFrom("ai_runs")
      .select([
        chave,
        sql<number>`count(*)::int`.as("runs"),
        sql<number>`coalesce(sum(tokens_input), 0)::int`.as("inputTokens"),
        sql<number>`coalesce(sum(tokens_output), 0)::int`.as("outputTokens"),
      ])
      .where(sql<boolean>`started_at >= ${janela.inicio}::timestamptz`)
      .where(sql<boolean>`started_at < ${janela.fim}::timestamptz`)
      .groupBy(chave);

    // `task` só existe localmente para as execuções de SISTEMA, cujo `agent_key` reservado
    // (`sistema:<tarefa>`, migration 0039) codifica a tarefa — é literalmente o mesmo conceito
    // que o `task_type` do CMSaaS, e é o que o worker vai mandar quando rotear por lá. As
    // execuções de agente de catálogo não têm tarefa: elas aparecem no recorte "agente", e
    // inventar uma tarefa para elas encheria este recorte de uma dimensão que não existe.
    if (groupBy === "task") {
      query = query.where(sql<boolean>`agent_key like 'sistema:%'`);
    }

    const rows = await query.execute();
    return rows.map((r) => {
      const bruta = (r as Record<string, unknown>)[chave];
      const key = bruta === null || bruta === undefined ? null : String(bruta);
      return {
        // No recorte por tarefa a chave local é o sufixo de `sistema:<tarefa>` — a tarefa em si,
        // que é o que o CMSaaS chama de `task_type`.
        key: key !== null && groupBy === "task" ? key.slice("sistema:".length) : key,
        runs: r.runs,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
      };
    });
  }

  /**
   * Total de execuções locais no ciclo, INDEPENDENTE do recorte da aba (CMCRM-057): antes os
   * cartões do topo liam a soma de `lerLocais()`, que no recorte "tarefa" já vem filtrada só
   * para `sistema:*` — por isso o cartão "execuções registradas" caía para 0 ao trocar de aba,
   * quando as mesmas execuções continuavam lá, só fora do filtro daquele recorte. Os cartões
   * do topo respondem "quanto esta instalação rodou no ciclo", não "quanto rodou NESTE
   * recorte" — por isso contam à parte, sem filtro de dimensão nenhum.
   */
  private async contarTotalLocal(trx: Kysely<Database>, janela: Janela): Promise<number> {
    const linha = await trx
      .selectFrom("ai_runs")
      .select(sql<number>`count(*)::int`.as("total"))
      .where(sql<boolean>`started_at >= ${janela.inicio}::timestamptz`)
      .where(sql<boolean>`started_at < ${janela.fim}::timestamptz`)
      .executeTakeFirstOrThrow();
    return linha.total;
  }

  /**
   * CMCRM-036 (QA F2, 08/11/2026): no recorte de usuário o CMSaaS identifica quem chamou pelo
   * NOME (`actorRef`, D12, 23/08/2026 — `gateway.ts`), e o local identifica por id
   * (`created_by_user_id`). São strings diferentes para a MESMA pessoa; sem reconciliar, ela
   * abre duas linhas com o mesmo rótulo (uma só com o faturado, outra só com o local) —
   * medido: 10 chamadas faturadas x 6 execuções locais x 7 "acionamentos" na mesma pessoa.
   * Resolve o nome que veio do CMSaaS de volta para o id local, SÓ quando bate com exatamente
   * um usuário desta organização — nome ambíguo (duas pessoas, mesmo nome) ou sem usuário
   * correspondente mantém a chave crua do CMSaaS (o mesmo fallback que a tela já tinha para
   * chave desconhecida), em vez de arriscar fundir a chamada de uma pessoa na linha de outra.
   */
  private async resolverIdsPorNome(
    trx: Kysely<Database>,
    nomesRemotos: (string | null)[],
  ): Promise<Map<string, string>> {
    const nomes = [...new Set(nomesRemotos.filter((n): n is string => n !== null))];
    if (nomes.length === 0) return new Map();

    const users = await trx
      .selectFrom("users")
      .select(["id", "name"])
      .where("name", "in", nomes)
      .execute();
    const idsPorNome = new Map<string, string[]>();
    for (const user of users) {
      idsPorNome.set(user.name, [...(idsPorNome.get(user.name) ?? []), String(user.id)]);
    }

    const resolvido = new Map<string, string>();
    for (const [nome, ids] of idsPorNome) {
      const [unico] = ids;
      if (ids.length === 1 && unico !== undefined) resolvido.set(nome, unico);
    }
    return resolvido;
  }

  /**
   * Resolve o identificador OPACO de ator para o nome da pessoa desta organização. O CMSaaS
   * valida `actor_ref` como identificador opaco (`[A-Za-z0-9._:-]`) e nunca aceita e-mail nem
   * nome com espaço — então o que chega aqui é um id, não um rótulo, e quem sabe traduzi-lo é
   * o CMCRM. Chave que não resolve continua sendo exibida crua: mostrar o identificador que a
   * origem mandou é honesto; inventar "Usuário desconhecido" apaga a única pista de quem foi.
   */
  private async resolverRotulos(
    trx: Kysely<Database>,
    groupBy: AiUsageGroupBy,
    chaves: (string | null)[],
  ): Promise<Map<string, string>> {
    const rotulos = new Map<string, string>();
    if (groupBy !== "user") return rotulos;

    const ids = chaves.filter((c): c is string => c !== null && UUID_RE.test(c));
    if (ids.length === 0) return rotulos;

    const users = await trx
      .selectFrom("users")
      .select(["id", "name"])
      .where("id", "in", ids)
      .execute();
    for (const user of users) {
      rotulos.set(String(user.id), user.name);
    }
    return rotulos;
  }
}

const COLUNA_LOCAL: Record<
  AiUsageGroupBy,
  "created_by_user_id" | "agent_key" | "trigger_type" | "provider"
> = {
  user: "created_by_user_id",
  agent: "agent_key",
  task: "agent_key",
  trigger: "trigger_type",
  provider: "provider",
};

/** Chave do acumulador. A linha sem atribuição tem um balde só dela, que nada mais alcança. */
function chaveDoMapa(key: string | null): string {
  return key === null ? "sem-chave" : `k:${key}`;
}

/**
 * Canonicaliza (ou descarta) uma linha remota ANTES de entrar no acumulador -- as duas causas
 * de CMCRM-036/057 que o merge por igualdade crua de `key` nao resolvia:
 *
 * - `groupBy === "user"`: troca o NOME que o CMSaaS manda (`actorRef`) pelo id local
 *   equivalente, quando `idsPorNome` resolveu um unico usuario para aquele nome -- sem isto a
 *   mesma pessoa abre uma linha por ator remoto E outra por execucao local (CMCRM-036).
 * - `groupBy === "task"`: o `task_type` que o CMSaaS recebe nao e so tarefa de sistema (agente
 *   usa o proprio `agentKey`, e ha chamada avulsa como `analise-ia`). Linha sem o prefixo
 *   `sistema:` nao e tarefa (CMCRM-057), mas E dinheiro faturado: vai para a linha sem tarefa,
 *   para o recorte fechar com o total. Linha COM o prefixo perde o prefixo, como em `lerLocais()`.
 *
 * Exportada para o teste unitario poder exercitar as duas causas sem subir banco nem rede.
 */
export function normalizarLinhaRemota(
  groupBy: AiUsageGroupBy,
  linha: CmsaasUsageRow,
  idsPorNome: Map<string, string>,
): CmsaasUsageRow {
  if (groupBy === "task") {
    if (linha.key === null) return linha;
    if (!linha.key.startsWith("sistema:")) return { ...linha, key: null };
    return { ...linha, key: linha.key.slice("sistema:".length) };
  }
  if (groupBy === "user" && linha.key !== null) {
    const id = idsPorNome.get(linha.key);
    if (id) return { ...linha, key: id };
  }
  return linha;
}

/** As linhas faturadas do recorte, já canonicalizadas. */
export function linhasFaturadas(
  groupBy: AiUsageGroupBy,
  linhas: CmsaasUsageRow[],
  idsPorNome: Map<string, string>,
): CmsaasUsageRow[] {
  // Duas linhas remotas podem cair na mesma chave: somam, nunca uma apaga a outra.
  const porChave = new Map<string, CmsaasUsageRow>();
  for (const crua of linhas) {
    const linha = normalizarLinhaRemota(groupBy, crua, idsPorNome);
    const id = chaveDoMapa(linha.key);
    const soma = porChave.get(id);
    porChave.set(
      id,
      soma
        ? {
            key: linha.key,
            calls: Number(soma.calls ?? 0) + Number(linha.calls ?? 0),
            input_tokens: Number(soma.input_tokens ?? 0) + Number(linha.input_tokens ?? 0),
            output_tokens: Number(soma.output_tokens ?? 0) + Number(linha.output_tokens ?? 0),
            billed_cost_usd: Number(soma.billed_cost_usd ?? 0) + Number(linha.billed_cost_usd ?? 0),
          }
        : linha,
    );
  }
  return [...porChave.values()];
}

interface Janela {
  inicio: string;
  fim: string;
  origem: AiUsageCycleSource;
}

interface CicloParcial {
  inicio: string | null;
  fim: string | null;
  origem: AiUsageCycleSource;
}

interface IaKbBillingRaw {
  cycle_start?: string;
  next_due_date?: string;
}

/**
 * O ciclo do CMSaaS manda, porque é o período que a fatura cobre. Sem ele, o do heartbeat já
 * persistido; sem nenhum dos dois, o mês corrente da organização — o mesmo recorte que o card
 * de billing usa, para as duas telas não discordarem sobre o que é "agora".
 */
function resolverCiclo(
  remoto: { cycle_start: string | null; cycle_end: string | null } | null,
  heartbeat: unknown,
): CicloParcial {
  if (remoto?.cycle_start && remoto.cycle_end) {
    return { inicio: remoto.cycle_start, fim: remoto.cycle_end, origem: "cmsaas" };
  }
  if (heartbeat !== null && typeof heartbeat === "object") {
    const ciclo = heartbeat as IaKbBillingRaw;
    if (ciclo.cycle_start && ciclo.next_due_date) {
      return { inicio: ciclo.cycle_start, fim: ciclo.next_due_date, origem: "heartbeat" };
    }
  }
  return { inicio: null, fim: null, origem: "mes-corrente" };
}

function resolverJanela(ciclo: CicloParcial): Janela {
  if (ciclo.inicio && ciclo.fim) {
    return { inicio: ciclo.inicio, fim: ciclo.fim, origem: ciclo.origem };
  }
  // Sem ciclo recebido: mês civil UTC (a chave do acumulador pode ser de ciclo, `AAAA-MM-DD`, e
  // não serve mais de base para `${chave}-01`).
  const agora = new Date();
  const inicio = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), 1));
  const fim = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() + 1, 1));
  return { inicio: inicio.toISOString(), fim: fim.toISOString(), origem: "mes-corrente" };
}

/**
 * Ordena pelo que a pessoa foi ver: dinheiro faturado primeiro, depois volume registrado. A
 * linha sem atribuição participa da mesma ordenação — ela não é um rodapé, é consumo real e
 * costuma ser a maior linha da tela.
 */
function ordenarPorRelevancia(a: AiUsageRowDto, b: AiUsageRowDto): number {
  const custo = (b.billedCostUsd ?? 0) - (a.billedCostUsd ?? 0);
  if (custo !== 0) return custo;
  const chamadas = (b.billedCalls ?? 0) - (a.billedCalls ?? 0);
  if (chamadas !== 0) return chamadas;
  return (b.localRuns ?? 0) - (a.localRuns ?? 0);
}

function montarNotas(
  groupBy: AiUsageGroupBy,
  cmsaasOk: boolean,
  totalLocalRuns: number,
  origemDoCiclo: AiUsageCycleSource,
): string[] {
  const notas: string[] = [];
  if (!cmsaasOk) {
    notas.push(
      "O valor faturado não pôde ser lido do CMSaaS agora — as execuções registradas por esta instalação continuam abaixo, sem valor associado.",
    );
  }
  if (cmsaasOk && totalLocalRuns > 0) {
    notas.push(
      "As execuções do CMCRM que passam pelo CMSaaS aparecem nas duas colunas (faturado e registrado): são a mesma chamada, e por isso as colunas não são somadas. As que rodam com credencial própria da organização só aparecem nas execuções registradas.",
    );
  }
  if (groupBy === "task") {
    notas.push(
      "No recorte por tarefa, as execuções registradas localmente cobrem só as de sistema (transcrição, briefing, OCR, embeddings) — as de agente aparecem no recorte por agente, e o valor faturado delas fica na linha sem tarefa.",
    );
  }
  if (origemDoCiclo === "mes-corrente") {
    notas.push(
      "Nenhum ciclo de faturamento foi recebido do CMSaaS: o período mostrado é o mês corrente da organização, não um ciclo de fatura.",
    );
  }
  notas.push(
    "As execuções registradas cobrem o período de retenção configurado da organização: execuções mais antigas já foram removidas.",
  );
  return notas;
}
