import { createHash, randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { Observable, fromEvent, merge, interval } from "rxjs";
import { filter, map } from "rxjs/operators";
import { gerarTextoViaGateway } from "ai-gateway";
import {
  avaliarEstadoDoPar,
  lerEstadoDoPar,
  resolveCmsaasApiKey,
  resolvePairKey,
  impressaoDaChaveDoPar,
  withTenant,
  type Database,
  type PresalesPairState,
  type TenantContext,
  reservadorDeSaldoDeIa,
  arquivoLiberado,
  linkDoPar,
} from "db";
import { ConfigService } from "@nestjs/config";
import { KYSELY_DB } from "../../db/db.module.js";
import { PairKeyVerifierService } from "../presales-inbound/pair-key-verifier.service.js";
import { assertOpportunityVisible } from "../permissions/opportunity-scope.js";
import { requireEnv } from "../../config/require-env.js";
import { PresalesTemporalClientService } from "./presales-temporal-client.service.js";
import {
  CAMPOS_DO_EDITAL,
  faltamNaFicha,
  normalizarFichaDaIa,
  PROMPT_DA_FICHA,
  resolverValoresPorPrecedencia,
  type CampoDoEdital,
  type ProjectSheet,
} from "./presales-sheet.js";
import { listarVerticais, verticalParaEnvio } from "../verticals/vertical-choice.js";
import { calcularMediaDaEquipe, type EventoParaMedia } from "./presales-response-times.js";
import {
  chaveDaAtualizacao,
  comMargemDoEnvio,
  demandasAtualizaveis,
  camposLimpos,
  novoIdDePedido,
  resolverLiderDireto,
  retratoDaOportunidade,
} from "./presales-lifecycle.js";
import { previaComercial } from "./presales-comercial.js";
import { conferirSelecao, documentosQueQuemLeAlcanca } from "./presales-selecao.js";
import {
  procurarConfirmacao,
  validarConfirmacao,
  type DemandaJaConfirmada,
} from "./presales-confirmacao.js";
import {
  decidirMovimentoAoDespachar,
  ETAPA_AO_DESPACHAR,
  resolverEtapaPorChave,
} from "../opportunities/pipeline-routing.js";

/**
 * F2 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (ADR 0014) — o envio da
 * oportunidade para a fila de pré-vendas.
 *
 * ## O que este serviço decide, e o que ele não decide
 *
 * Ele decide se a ficha está completa (D09) e monta o envelope que vai viajar. Ele **não** decide
 * se a integração existe: isso é estado do par, declarado no CMSaaS e lido da licença assinada
 * (D01/D39). E ele não fala com o PreSales — quem faz isso é o worker, porque a entrega é em
 * segundo plano com retentativa (D10) e o vendedor não pode ficar preso a uma barra de progresso
 * enquanto três editais de 20 MB sobem.
 */

/** Texto extraído por documento. Teto por documento, e o corte é DECLARADO no próprio texto. */
const TETO_DE_TEXTO_POR_DOCUMENTO = 300_000;

export interface DocumentoElegivel {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string | null;
  status: string;
  extractedChars: number;
  /** Falso quando falta hash ou texto: o contrato exige `sha256`, então sem ele não viaja. */
  enviavel: boolean;
  motivo: string | null;
}

export interface RascunhoDaFicha {
  sheet: Partial<ProjectSheet>;
  faltando: string[];
  documentos: DocumentoElegivel[];
  /** Quanto de texto a IA leu, para a tela poder dizer que a leitura foi de fato sobre o edital. */
  caracteresLidos: number;
  custoUsd: number | null;
  aviso: string | null;
}

/**
 * O endereço em que o PreSales chama de volta (F3).
 *
 * Vazio quando a instalação não declarou nenhum — e vazio é a resposta honesta: o campo não viaja,
 * o PreSales registra o estado local do jeito que já registrava e nada é entregue a um endereço
 * imaginado.
 *
 * Achado real (23/09/2026, na demonstração): `WEB_ORIGIN` é lista — aceita várias origens de CORS
 * de propósito (`main.ts`) — mas o fallback usava a string INTEIRA como se fosse uma única URL.
 * Com uma origem só configurada isso funcionava por acidente; bastou configurar `WEB_ORIGIN` com
 * duas (CORS normal e documentado) para o PreSales gravar "origemA,origemB/api/..." como endereço
 * de retorno e descartar todo evento de proposta em silêncio, de forma assíncrona, sem que o
 * CMCRM percebesse. Corrigido: do fallback só sai a PRIMEIRA origem da lista, e o resultado é
 * validado como URL única e bem formada — se não for, o envio falha aqui, de forma visível, em
 * vez de gravar um endereço que só vai falhar depois, no outro sistema.
 */
export function enderecoDeRetorno(): string {
  const declarado = (process.env.CRM_PUBLIC_BASE_URL ?? "").trim();
  const primeiraOrigemWeb = (process.env.WEB_ORIGIN ?? "").split(",")[0]?.trim() ?? "";
  let raiz = declarado || primeiraOrigemWeb;
  while (raiz.endsWith("/")) raiz = raiz.slice(0, -1);
  if (!raiz) return "";
  if (!ehUrlUnicaValida(raiz)) {
    throw new UnprocessableEntityException(
      `o endereço de retorno desta instalação está malformado ("${raiz}"). Configure ` +
        `CRM_PUBLIC_BASE_URL com uma única URL pública (ex.: https://crm.empresa.com); ` +
        `não use WEB_ORIGIN para isso quando houver mais de uma origem de CORS.`,
    );
  }
  return `${raiz}/api/external/presales/v1`;
}

function ehUrlUnicaValida(valor: string): boolean {
  if (valor.includes(",")) return false;
  try {
    const url = new URL(valor);
    return (url.protocol === "http:" || url.protocol === "https:") && url.host.length > 0;
  } catch {
    return false;
  }
}

/** `deadline` volta do Postgres como `Date` (coluna `date`); o resto da ficha usa texto "AAAA-MM-DD" — mesma conversão de `opportunity-enrichment-suggestions.service.ts::dataParaTexto`. */
function dataParaTexto(data: Date): string {
  return data.toISOString().slice(0, 10);
}

/**
 * Fase 2, tarefa C10 (ADR 0015 §3) — a leitura do cache já resolvido pelo pipeline automático
 * (`proposeOpportunityEnrichmentActivity`). Nunca escreve em `opportunity_enrichment_suggestions`
 * nem em `opportunities` — é só leitura (a escrita é da C2).
 *
 * Integração CMI1 (ligação C2 → C10): também lê as 5 colunas aprovadas de `opportunities`
 * (migration 0092) e entrega os dois conjuntos para `resolverValoresPorPrecedencia` decidir —
 * ver o comentário dela para a precedência completa.
 */
export async function valoresSugeridosDaOportunidade(
  db: Kysely<Database>,
  tenantContext: TenantContext,
  opportunityId: string,
  /** R4-3-008: sugestão tirada de arquivo não marcado não entra na ficha. */
  documentIds: string[] = [],
): Promise<{
  valores: Partial<Pick<ProjectSheet, CampoDoEdital>>;
  existeSugestaoDoEdital: boolean;
}> {
  const { linhas, oportunidade } = await withTenant(db, tenantContext, async (trx) => {
    const linhas = await trx
      .selectFrom("opportunity_enrichment_suggestions")
      .select(["field", "value", "status", "created_at as createdAt"])
      .where("opportunity_id", "=", opportunityId)
      .where((eb) =>
        eb.or([
          eb("document_id", "is", null),
          ...(documentIds.length > 0 ? [eb("document_id", "in", documentIds)] : []),
        ]),
      )
      .execute();
    // Ligação C2 → C10 (integração CMI1): o valor já aprovado na oportunidade (migration 0092,
    // só escrito por `OpportunityEnrichmentSuggestionsService.decide()`/`.desfazer()`) vence
    // qualquer sugestão — ver o comentário de `resolverValoresPorPrecedencia`.
    const oportunidade = await trx
      .selectFrom("opportunities")
      .select([
        "vertical",
        "description",
        "deadline",
        "procurement_modality",
        "procurement_subtype",
      ])
      .where("id", "=", opportunityId)
      .where("deleted_at", "is", null)
      .executeTakeFirst();
    return { linhas, oportunidade };
  });
  const valoresAprovados: Partial<Record<CampoDoEdital, string | null>> = {};
  if (oportunidade) {
    for (const campo of CAMPOS_DO_EDITAL) {
      const valor = oportunidade[campo];
      valoresAprovados[campo] = valor instanceof Date ? dataParaTexto(valor) : valor;
    }
  }
  return resolverValoresPorPrecedencia(linhas, valoresAprovados);
}

/** D18: decide o líder direto que o pedido nomeou, ou um administrador. */
function podeDecidirCancelamento(
  decisor: { id: string; role: string },
  approverUserId: string | null,
): boolean {
  return decisor.id === approverUserId || decisor.role === "org_admin";
}

/** Por que o arquivo não vai junto. A IA só é citada quando a falha foi dela. */
export function motivoDaFalha(erro: string | null): string {
  const quem = /\bIA\b|provedor escolhido/.test(erro ?? "")
    ? "a IA não conseguiu ler este arquivo"
    : "não foi possível ler este arquivo";
  return `${quem}, por isso ele não vai junto; abra Documentos e tente de novo`;
}

@Injectable()
export class PresalesService {
  private readonly logger = new Logger(PresalesService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(PresalesTemporalClientService) private readonly temporal: PresalesTemporalClientService,
    @Inject(EventEmitter2) private readonly eventos: EventEmitter2,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(PairKeyVerifierService) private readonly parVerificador: PairKeyVerifierService,
  ) {}

  /**
   * O estado do par, como a tela precisa vê-lo.
   *
   * Lido do banco, e não da rede: quem verifica a porta é o worker, depois de cada heartbeat e no
   * instante em que uma chave nova chega. Uma chamada HTTP ao outro produto a cada carregamento de
   * oportunidade transformaria uma oscilação de rede dele numa lentidão do CRM inteiro.
   */
  async status(): Promise<PresalesPairState & { integrado: boolean; motivo: string | null }> {
    const estado = await lerEstadoDoPar(this.db);
    // U-CRMB-25 (QA F2, 08/11/2026, CMCRM-035): a conta de "integrado"/`motivo` morava só
    // aqui — extraída para `avaliarEstadoDoPar()` (packages/db) para a aba "Outras
    // integrações" poder mostrar o MESMO par técnico sem reimplementar a conta.
    return { ...estado, ...avaliarEstadoDoPar(estado) };
  }

  /**
   * O `pair_id` do CMSaaS para a chave em uso. Falha fechada (503): enviar sem saber a qual par a
   * demanda pertence recriaria a demanda sem par que esta regra existe para acabar.
   */
  private async resolverPairId(): Promise<string> {
    const chave = await resolvePairKey(this.db);
    if (!chave) {
      throw new BadRequestException("Nenhum par com o CMPCP está ativo nesta instalação.");
    }
    const v = await this.parVerificador.verificar(chave);
    if (!v.ok) {
      throw new ServiceUnavailableException(
        "Não foi possível confirmar o par com o CMPCP agora; tente de novo em instantes.",
      );
    }
    return v.pair.pairId;
  }

  /** Dispara a verificação no worker e devolve o estado já atualizado. */
  async verificarAgora(): Promise<
    PresalesPairState & { integrado: boolean; motivo: string | null }
  > {
    await this.temporal.verificarPar();
    return this.status();
  }

  /**
   * A leitura do edital pela IA do CRM (D09/D36).
   *
   * O texto vem do que a ingestão do documento já extraiu (`document_chunks`): a extração do PDF
   * **não** se repete aqui, e é a mesma decisão que faz o texto viajar pronto para o PreSales.
   */
  async rascunharFicha(
    tenantContext: TenantContext,
    opportunityId: string,
    /** R4-3-008: a IA lê só estes arquivos. Sem escolha, não lê nenhum. */
    escolha: { viewerEmail: string; documentIds: string[] } = { viewerEmail: "", documentIds: [] },
  ): Promise<RascunhoDaFicha> {
    const contexto = await this.carregarContexto(tenantContext, opportunityId);
    const { oportunidade, documentos } = contexto;
    const marcados = new Set(escolha.documentIds);
    if (marcados.size > 0) {
      const alcance = await withTenant(this.db, tenantContext, (trx) =>
        documentosQueQuemLeAlcanca(trx, escolha.viewerEmail, opportunityId),
      );
      const disponiveis = new Set(
        documentos.filter((d) => d.enviavel && alcance.has(d.id)).map((d) => d.id),
      );
      if ([...marcados].some((id) => !disponiveis.has(id))) {
        throw new UnprocessableEntityException(
          "a escolha inclui um arquivo que não está disponível nesta oportunidade: abra o envio de novo e confira",
        );
      }
    }
    const textos = contexto.textos.filter((t) => marcados.has(t.documentId));

    // 0174: a vertical já escolhida na oportunidade vence o texto da IA e o texto antigo.
    const escolhida = await withTenant(this.db, tenantContext, async (trx) =>
      trx
        .selectFrom("opportunities")
        .innerJoin("verticals", "verticals.id", "opportunities.vertical_id")
        .leftJoin("subverticals", "subverticals.id", "opportunities.subvertical_id")
        .select([
          "verticals.id as verticalId",
          "verticals.name as vertical",
          "subverticals.id as subverticalId",
          "subverticals.name as subvertical",
        ])
        .where("opportunities.id", "=", opportunityId)
        .executeTakeFirst(),
    );
    const catalogo: Partial<ProjectSheet> = escolhida
      ? {
          vertical: escolhida.vertical,
          vertical_id: escolhida.verticalId,
          ...(escolhida.subverticalId
            ? {
                subvertical: escolhida.subvertical!,
                subvertical_id: escolhida.subverticalId,
              }
            : {}),
        }
      : {};

    // Fase 2, C10 (ADR 0015 §3): se o edital já foi lido pelo pipeline automático, a ficha herda
    // o resultado já extraído em vez de pagar a mesma leitura de novo a cada abertura da tela.
    const { valores, existeSugestaoDoEdital } = await valoresSugeridosDaOportunidade(
      this.db,
      tenantContext,
      opportunityId,
      [...marcados],
    );
    if (existeSugestaoDoEdital) {
      const sheet: Partial<ProjectSheet> = { title: oportunidade.name, ...valores, ...catalogo };
      return {
        sheet,
        faltando: faltamNaFicha(sheet),
        documentos,
        caracteresLidos: 0,
        custoUsd: null,
        aviso:
          "Vertical, descrição, prazo de entrega, modalidade e subtipo vieram das sugestões já extraídas do edital, sem nova chamada à IA. Validade da proposta e orientação de marca não vêm do edital — preencha à mão.",
      };
    }

    const caracteresLidos = textos.reduce((soma, t) => soma + t.texto.length, 0);

    if (caracteresLidos === 0) {
      // Sem texto não há o que extrair, e chamar a IA aqui gastaria dinheiro para receber campos
      // vazios com aparência de resposta. O vendedor preenche a ficha à mão, que é um caminho
      // legítimo — D09 exige ficha completa, não ficha feita por IA.
      return {
        sheet: { title: oportunidade.name, ...catalogo },
        faltando: faltamNaFicha({ title: oportunidade.name, ...catalogo }),
        documentos,
        caracteresLidos: 0,
        custoUsd: null,
        aviso:
          marcados.size === 0
            ? "Nenhum arquivo marcado: nada foi lido pela IA. Marque os arquivos e peça o preenchimento, ou preencha à mão."
            : "Os arquivos marcados não têm texto extraído — preencha a ficha à mão.",
      };
    }

    // 25/12/2026: falha da IA não é erro da rota. A lista de documentos vem nesta resposta; sem
    // ela, a janela não deixa escolher o que vai nem enviar a ficha preenchida à mão.
    const semIa = (motivo: string): RascunhoDaFicha => {
      const sheet: Partial<ProjectSheet> = { title: oportunidade.name, ...catalogo };
      return {
        sheet,
        faltando: faltamNaFicha(sheet),
        documentos,
        caracteresLidos: 0,
        custoUsd: null,
        aviso: `${motivo} — preencha a ficha manualmente`,
      };
    };

    const { apiKey } = await resolveCmsaasApiKey(this.db);
    if (!apiKey) {
      return semIa(
        "A leitura do edital por IA está indisponível (a chave da instalação no CMSaaS não está configurada)",
      );
    }

    const conteudo = textos.map((t) => `--- documento: ${t.fileName} ---\n${t.texto}`).join("\n\n");
    const nomes = await withTenant(this.db, tenantContext, async (trx) =>
      (await listarVerticais(trx)).filter((v) => v.isActive).map((v) => v.name),
    );
    const listaDeVerticais = nomes.length
      ? `\nPara \`vertical\`, quando um destes nomes servir, use-o exatamente: ${nomes.join("; ")}.`
      : "";
    const prompt = `${PROMPT_DA_FICHA}${listaDeVerticais}\n\nOportunidade: "${oportunidade.name}"\nEmpresa: "${oportunidade.companyName ?? ""}"\n\n${conteudo}`;
    // R2-08: reabrir a mesma ficha (mesmos documentos e dados) não cobra de novo.
    const conteudoHash = createHash("sha256").update(prompt).digest("hex");
    const jaLida = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("ai_runs")
        .select("output")
        .where("agent_key", "=", "sistema:ficha-presales")
        .where("target_id", "=", opportunityId)
        .where("status", "=", "concluido")
        .where(sql<boolean>`output->>'conteudoHash' = ${conteudoHash}`)
        .orderBy("created_at", "desc")
        .limit(1)
        .executeTakeFirst(),
    );
    const guardada = (jaLida?.output as { sheet?: Partial<ProjectSheet> } | null)?.sheet;
    if (guardada) {
      const sheet = { ...guardada, ...catalogo };
      return {
        sheet,
        faltando: faltamNaFicha(sheet),
        documentos,
        caracteresLidos,
        custoUsd: null,
        aviso: "Estes documentos já foram lidos pela IA; nenhuma nova cobrança.",
      };
    }

    const resultado = await gerarTextoViaGateway(
      {
        baseUrl: requireEnv(this.config, "CMSAAS_BASE_URL"),
        apiKey,
        // D16: há um vendedor parado na tela esperando a ficha. Falha vira mensagem legível, não
        // exceção crua, e nunca uma retentativa silenciosa que o deixe olhando para um spinner.
        natureza: "sincrono",
        reservarSaldo: reservadorDeSaldoDeIa(this.db, tenantContext.organizationId, {
          operacao: `ficha:${opportunityId}:${conteudoHash.slice(0, 16)}`,
        }),
      },
      {
        taskType: "sistema:ficha-presales",
        prompt,
        json: true,
      },
      { agentKey: "sistema:ficha-presales", triggerType: "user" },
    );

    if (!resultado.ok) {
      return semIa(`A IA não conseguiu ler o edital agora (${resultado.motivo})`);
    }

    let bruto: Record<string, unknown>;
    try {
      bruto = JSON.parse(resultado.dados.text || "{}") as Record<string, unknown>;
    } catch {
      bruto = {};
    }
    const sheet = normalizarFichaDaIa(bruto);
    if (!sheet.title) sheet.title = oportunidade.name;
    Object.assign(sheet, catalogo);

    // Ledger local de custo/rastreabilidade (mesmo padrão de `LeadsService.getScoreExplanation`)
    // — só quando a IA é realmente chamada; o caminho de cache acima não grava nada, de propósito,
    // para a prova "ai_runs antes/depois" (delta 0 com sugestão, delta 1 sem) se sustentar.
    //
    // r6f: `cost_usd` é o `billed_cost_usd` que o proxy devolveu (antes ficava nulo e o gasto não
    // entrava no acumulador de orçamento), `pricing_source = 'proxy'` marca que a MESMA chamada já
    // está no faturado do CMSaaS (o card não a soma de novo) e o custo entra no acumulador.
    await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .insertInto("ai_runs")
        .values({
          id: randomUUID(),
          organization_id: tenantContext.organizationId,
          agent_key: "sistema:ficha-presales",
          trigger_type: "manual",
          mode: "real",
          target_type: "opportunity",
          target_id: opportunityId,
          status: "concluido",
          output: JSON.stringify({
            caracteresLidos,
            custoUsd: resultado.custoCobradoUsd,
            conteudoHash,
            sheet,
          }),
          cost_usd: String(resultado.custoCobradoUsd),
          pricing_source: "proxy",
          origin: "proxy",
          finished_at: new Date().toISOString(),
        })
        .execute();
    });

    return {
      sheet,
      faltando: faltamNaFicha(sheet),
      documentos,
      caracteresLidos,
      custoUsd: resultado.custoCobradoUsd,
      aviso: null,
    };
  }

  /**
   * CRM-E passo 0: as rotas de PreSales que chegam por id de oportunidade (ou de demanda) só abrem
   * para quem enxerga a oportunidade — fora do recorte do Executivo/Visualizador é 404, como em
   * `GET /opportunities/:id`. O recorte é o MESMO de `OpportunitiesService` (`opportunity-scope.ts`).
   */
  /** A tela de envio: só os arquivos de quem lê, e os campos comerciais que vão junto. */
  async paraQuemLe(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
    rascunho: RascunhoDaFicha,
  ) {
    const alcance = await withTenant(this.db, tenantContext, (trx) =>
      documentosQueQuemLeAlcanca(trx, viewerEmail, opportunityId),
    );
    const { oportunidade } = await this.carregarContexto(tenantContext, opportunityId);
    return {
      ...rascunho,
      documentos: rascunho.documentos.filter((d) => alcance.has(d.id)),
      comercial: previaComercial(oportunidade),
      // O envio confirmado a partir desta prévia só vale se nenhum outro tiver saído depois.
      ultimaSequencia: await withTenant(this.db, tenantContext, async (trx) => {
        const ultima = await trx
          .selectFrom("presales_demands")
          .select("sequence")
          .where("opportunity_id", "=", opportunityId)
          .orderBy("sequence", "desc")
          .limit(1)
          .executeTakeFirst();
        return ultima?.sequence ?? 0;
      }),
    };
  }

  async assertOportunidadeVisivel(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
  ): Promise<void> {
    await withTenant(this.db, tenantContext, (trx) =>
      assertOpportunityVisible(trx, viewerEmail, opportunityId),
    );
  }

  /** Idem, partindo do id da demanda: a visibilidade é a da oportunidade a que ela pertence. */
  async assertDemandaVisivel(
    tenantContext: TenantContext,
    viewerEmail: string,
    demandId: string,
  ): Promise<void> {
    await withTenant(this.db, tenantContext, async (trx) => {
      const demanda = await trx
        .selectFrom("presales_demands")
        .select(["opportunity_id as opportunityId"])
        .where("id", "=", demandId)
        .executeTakeFirst();
      if (!demanda) throw new NotFoundException("demanda não encontrada");
      if (demanda.opportunityId) {
        try {
          await assertOpportunityVisible(trx, viewerEmail, demanda.opportunityId);
        } catch (error) {
          if (error instanceof NotFoundException) {
            throw new NotFoundException("demanda não encontrada");
          }
          throw error;
        }
      }
    });
  }

  /** O histórico de demandas da oportunidade (D26): várias, com ordem e estado de cada uma. */
  /**
   * Demanda em "Entregando" (ou arquivo "aguardando" numa entregue) sem execução viva não anda
   * mais sozinha: vira falha, com motivo, para a tela oferecer o Reenviar. Nada é reenviado aqui.
   */
  private async liberarEntregasParadas(tenantContext: TenantContext, opportunityId: string) {
    const suspeitas = await withTenant(this.db, tenantContext, async (trx) =>
      trx
        .selectFrom("presales_demands as dem")
        .select(["dem.id", "dem.delivery_status as deliveryStatus"])
        .where("dem.opportunity_id", "=", opportunityId)
        .where((eb) =>
          eb.or([
            eb("dem.delivery_status", "=", "entregando"),
            eb.and([
              eb("dem.delivery_status", "=", "entregue"),
              eb.exists(
                eb
                  .selectFrom("presales_demand_documents as d")
                  .select("d.id")
                  .whereRef("d.demand_id", "=", "dem.id")
                  .where("d.upload_status", "=", "pendente"),
              ),
            ]),
          ]),
        )
        .execute(),
    );
    for (const demanda of suspeitas) {
      if ((await this.temporal.entregaEmAndamento(demanda.id)) !== false) continue;
      // O filtro pelo estado protege a entrega que terminou entre a leitura e esta gravação.
      await withTenant(this.db, tenantContext, async (trx) => {
        if (demanda.deliveryStatus === "entregando") {
          await trx
            .updateTable("presales_demands")
            .set({
              delivery_status: "falhou",
              delivery_error: "O envio parou sem a confirmação do CMPCP. Use Reenviar.",
            })
            .where("id", "=", demanda.id)
            .where("delivery_status", "=", "entregando")
            .execute();
          return;
        }
        await trx
          .updateTable("presales_demand_documents")
          .set({
            upload_status: "falhou",
            upload_error: "O arquivo não chegou ao CMPCP: o envio parou. Use Reenviar arquivo.",
          })
          .where("demand_id", "=", demanda.id)
          .where("upload_status", "=", "pendente")
          .execute();
      });
    }
  }

  async listarDemandas(tenantContext: TenantContext, opportunityId: string, viewerEmail?: string) {
    await this.liberarEntregasParadas(tenantContext, opportunityId);
    const lista = await this.lerDemandas(tenantContext, opportunityId, viewerEmail);
    return Promise.all(
      lista.map(async (d) => ({
        ...d,
        proximaTentativa: ["pendente", "entregando"].includes(d.deliveryStatus)
          ? await this.temporal.tentativaDaEntrega(d.id)
          : null,
      })),
    );
  }

  private async lerDemandas(
    tenantContext: TenantContext,
    opportunityId: string,
    viewerEmail?: string,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = viewerEmail
        ? await trx
            .selectFrom("users")
            .select(["id", "role"])
            .where("email", "=", viewerEmail)
            .executeTakeFirst()
        : undefined;
      const demandas = await trx
        .selectFrom("presales_demands")
        .leftJoin("users", "users.id", "presales_demands.sent_by_user_id")
        .select([
          "presales_demands.id",
          "presales_demands.demand_ref as demandRef",
          "presales_demands.sequence",
          "presales_demands.delivery_status as deliveryStatus",
          "presales_demands.delivery_error as deliveryError",
          "presales_demands.delivery_attempts as deliveryAttempts",
          "presales_demands.delivered_at as deliveredAt",
          "presales_demands.remote_status as remoteStatus",
          "presales_demands.remote_assigned_to as remoteAssignedTo",
          "presales_demands.remote_assigned_at as remoteAssignedAt",
          "presales_demands.remote_project_id as remoteProjectId",
          "presales_demands.remote_returned_reason as remoteReturnedReason",
          "presales_demands.remote_due_at as remoteDueAt",
          "presales_demands.remote_state_at as remoteStateAt",
          "presales_demands.sheet",
          "presales_demands.objective",
          "presales_demands.sent_at as sentAt",
          // Demanda enviada pelo CRM: nome do usuário. Demanda espelho (criada pelo PreSales,
          // `sent_by_user_id` nulo -- D34): o nome do ator que o PreSales mandou em `created_by`,
          // guardado no envelope. Sem isso a aba mostrava "Por —" (QA F4, INT-014).
          sql<
            string | null
          >`coalesce(users.name, presales_demands.envelope->'created_by'->>'name')`.as(
            "sentByName",
          ),
        ])
        .where("presales_demands.opportunity_id", "=", opportunityId)
        .orderBy("presales_demands.sequence", "desc")
        .execute();

      if (demandas.length === 0) return [];
      const docs = await trx
        .selectFrom("presales_demand_documents")
        .select([
          "id",
          "demand_id as demandId",
          "document_ref as documentRef",
          "filename",
          "mime_type as mimeType",
          "size_bytes as sizeBytes",
          "sha256",
          "upload_status as uploadStatus",
          "upload_error as uploadError",
          "uploaded_at as uploadedAt",
        ])
        .where(
          "demand_id",
          "in",
          demandas.map((d) => d.id),
        )
        .execute();

      // F3 (D30): a timeline e o retrato do projeto vêm JUNTO da demanda, na mesma consulta.
      // Uma rota separada faria a tela pedir duas vezes a mesma coisa e mostrar um painel meio
      // carregado enquanto a segunda resposta não chega — e o painel só faz sentido inteiro.
      const eventos = await trx
        .selectFrom("presales_demand_events")
        .select([
          "id",
          "demand_id as demandId",
          "event",
          "occurred_at as occurredAt",
          "received_at as receivedAt",
          "is_milestone as isMilestone",
          "actor_name as actorName",
          "note",
          "reason",
          "elapsed_since_sent_seconds as elapsedSinceSentSeconds",
          "elapsed_since_assigned_seconds as elapsedSinceAssignedSeconds",
          "details",
        ])
        .where(
          "demand_id",
          "in",
          demandas.map((d) => d.id),
        )
        // Pelo instante do FATO, não pelo da chegada: é o que a timeline precisa mostrar, e o que
        // faz um evento atrasado aparecer no lugar certo da história em vez de no fim dela.
        .orderBy("occurred_at", "desc")
        .execute();

      const retratos = await trx
        .selectFrom("presales_demand_project_state")
        .select([
          "demand_id as demandId",
          "presales_project_id as presalesProjectId",
          "status",
          "owner_name as ownerName",
          "scope_summary as scopeSummary",
          "technical_risks as technicalRisks",
          "poc",
          "working_value as workingValue",
          "link",
          "applied_at as appliedAt",
        ])
        .where(
          "demand_id",
          "in",
          demandas.map((d) => d.id),
        )
        .execute();

      // F7 (D18): os pedidos de cancelamento vêm junto, pela mesma razão da timeline — o painel
      // só faz sentido inteiro, e quem aprova precisa ver o pedido no mesmo lugar em que vê a
      // demanda.
      const cancelamentos = await trx
        .selectFrom("presales_demand_cancellations as c")
        .leftJoin("users as solicitante", "solicitante.id", "c.requested_by_user_id")
        .leftJoin("users as aprovador", "aprovador.id", "c.approver_user_id")
        .leftJoin("users as decisor", "decisor.id", "c.decided_by_user_id")
        .select([
          "c.id as id",
          "c.demand_id as demandId",
          "c.justification as justification",
          "c.status as status",
          "c.approver_kind as approverKind",
          "c.approver_user_id as approverUserId",
          "c.requested_by_user_id as requestedById",
          "c.decided_by_user_id as decidedById",
          "c.outcome as outcome",
          "c.sent_at as sentAt",
          "c.send_error as sendError",
          "c.acknowledged_at as acknowledgedAt",
          "c.decided_at as decidedAt",
          "c.decision_note as decisionNote",
          "c.created_at as createdAt",
          "solicitante.name as requestedByName",
          "aprovador.name as approverName",
          "decisor.name as decidedByName",
        ])
        .where(
          "c.demand_id",
          "in",
          demandas.map((d) => d.id),
        )
        .orderBy("c.created_at", "desc")
        .execute();

      const pediuAlgum =
        !!viewer &&
        cancelamentos.some((c) => c.status === "pendente" && c.requestedById === viewer.id);
      const decideOProprio =
        pediuAlgum && (await resolverLiderDireto(trx, viewer.id)).userId === viewer.id;

      // LOTE17: atualização que o CMPCP não confirmou (queda) ou recusou.
      const naoEnviadas = await trx
        .selectFrom("presales_update_sends")
        .select(["demand_id as demandId", "send_error as erro"])
        .where(
          "demand_id",
          "in",
          demandas.map((d) => d.id),
        )
        .where("sent_at", "is", null)
        .where("send_error", "is not", null)
        .orderBy("created_at", "desc")
        .execute();

      return demandas.map((d) => ({
        ...d,
        atualizacaoNaoEnviada: naoEnviadas.find((u) => u.demandId === d.id)?.erro ?? null,
        documentos: docs.filter((doc) => doc.demandId === d.id),
        // `details` (migration 0121) só vai quando existe: o tipo do front é `details?:`, e um
        // `null` em cima dele quebraria `Object.entries(evento.details)` em quem o lê sem guarda.
        eventos: eventos
          .filter((e) => e.demandId === d.id)
          .map(({ details, ...resto }) => (details ? { ...resto, details } : resto)),
        projeto: retratoComLinkDoPar(retratos.find((r) => r.demandId === d.id)),
        cancelamentos: cancelamentos
          .filter((c) => c.demandId === d.id)
          .map(({ requestedById, decidedById, ...c }, i, daDemanda) => ({
            ...c,
            // Só o pedido aprovado mais novo, que falhou e não foi executado lá.
            podeReenviar:
              c.status === "aprovado" &&
              !!c.sendError &&
              !c.outcome &&
              !c.acknowledgedAt &&
              !["returned", "cancelled", "completed"].includes(d.remoteStatus ?? "") &&
              !daDemanda.slice(0, i).some((n) => n.status === "aprovado"),
            approverIsRequester: c.approverUserId === requestedById,
            selfDecided: !!decidedById && decidedById === requestedById,
            viewerCanDecide:
              !!viewer &&
              (viewer.id === requestedById
                ? decideOProprio
                : podeDecidirCancelamento(viewer, c.approverUserId)),
          })),
      }));
    });
  }

  /**
   * F12 do doc 16 (doc 06 §6.5 do CMCRM: SSE é o padrão para status/notificação) — o primeiro
   * canal de push da API. A aba PreSales assina este fluxo em vez de fazer polling, e continua
   * recebendo depois que a entrega termina — que é justamente o ponto cego que a F8 mediu (o
   * polling antigo desligava quando a entrega acabava, exatamente quando o trabalho técnico do
   * outro lado começa).
   *
   * O payload que atravessa este canal é só o sinal (organização, oportunidade, demanda, motivo)
   * — nunca o estado em si. Quem recebe o sinal refaz a leitura tenant-scoped de sempre
   * (`listarDemandas`), que é a única fonte de verdade auditada para dado sensível (margem,
   * proposta). Um canal de fan-out em memória não é o lugar de decidir isolamento de tenant duas
   * vezes; a filtragem abaixo é defesa em profundidade, não a fronteira real — a fronteira real é
   * a confirmação de acesso à oportunidade, feita ANTES de abrir o stream.
   */
  async streamOportunidade(
    tenantContext: TenantContext,
    opportunityId: string,
  ): Promise<Observable<{ data: unknown }>> {
    const existe = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("opportunities")
        .select("id")
        .where("id", "=", opportunityId)
        .where("deleted_at", "is", null)
        .executeTakeFirst(),
    );
    if (!existe) {
      throw new NotFoundException({
        error: "opportunity_not_found",
        message: "Nenhuma oportunidade com este id nesta organização.",
      });
    }

    type SinalDeMudanca = {
      organizationId: string;
      opportunityId: string;
      demandId: string;
      reason: "event" | "project" | "proposal" | "document";
    };

    const sinais = fromEvent<SinalDeMudanca>(this.eventos, "presales.demand.updated").pipe(
      filter(
        (sinal) =>
          sinal.organizationId === tenantContext.organizationId &&
          sinal.opportunityId === opportunityId,
      ),
      map((sinal) => ({ data: sinal })),
    );

    // Heartbeat a cada 20s: mantém a conexão viva através de qualquer proxy intermediário que
    // derrube stream ocioso, e dá ao cliente um jeito rápido de perceber uma conexão morta —
    // sem heartbeat, a única forma de notar seria um `presales.demand.updated` que nunca chega.
    const heartbeat = interval(20_000).pipe(map(() => ({ data: { type: "ping" as const } })));

    return merge(sinais, heartbeat);
  }

  /**
   * F12 do doc 16 — o lado que RECEBE o canal interno worker→API (o outro lado é
   * `infra/temporal/src/presales/notify-api-of-delivery-change.ts`). `WorkerSecretGuard`, no
   * controller, já garantiu que quem chamou é o próprio worker; aqui só reemite localmente, no
   * mesmo `EventEmitter2` que `streamOportunidade` escuta — a demanda dessa organização recebe
   * o sinal sem precisar de mais uma leitura de banco só para confirmar o que o worker já sabe.
   */
  notificarMudancaDaDemandaInterna(sinal: {
    organizationId: string;
    opportunityId: string;
    demandId: string;
    reason: "delivering" | "delivered" | "failed";
  }): void {
    this.eventos.emit("presales.demand.updated", sinal);
  }

  /**
   * A média da equipe de pré-vendas (D20), sobre as demandas desta organização.
   *
   * Uma janela, e não "sempre": uma média de dois anos de histórico responde a pergunta errada
   * — o vendedor quer saber quanto a equipe está levando AGORA, para calibrar o que promete ao
   * cliente. 180 dias por padrão, pelo mesmo motivo do KPI da trilha de valor: o ciclo deste
   * negócio é medido em meses.
   *
   * O recorte por PESSOA não existe aqui e não deve existir (D20) — ver o cabeçalho de
   * `presales-response-times.ts`.
   */
  async mediasDeResposta(tenantContext: TenantContext, dias: number) {
    const janela = Number.isFinite(dias) && dias > 0 && dias <= 1095 ? dias : 180;
    const desde = new Date(Date.now() - janela * 24 * 60 * 60 * 1000).toISOString();

    const eventos = await withTenant(this.db, tenantContext, async (trx) =>
      trx
        .selectFrom("presales_demand_events")
        .select([
          "demand_id as demandId",
          "event",
          "occurred_at as occurredAt",
          "elapsed_since_sent_seconds as elapsedSinceSentSeconds",
          "elapsed_since_assigned_seconds as elapsedSinceAssignedSeconds",
        ])
        .where("occurred_at", ">=", new Date(desde))
        .where("event", "in", ["assigned", "in_analysis", "completed"])
        .execute(),
    );

    return {
      days: janela,
      since: desde,
      ...calcularMediaDaEquipe(
        eventos.map((e) => ({
          demandId: e.demandId,
          event: e.event,
          occurredAt: new Date(e.occurredAt as unknown as string).toISOString(),
          elapsedSinceSentSeconds: e.elapsedSinceSentSeconds,
          elapsedSinceAssignedSeconds: e.elapsedSinceAssignedSeconds,
        })) as EventoParaMedia[],
      ),
    };
  }

  /**
   * Cria a demanda e entrega em segundo plano (D10).
   *
   * A ordem importa: a demanda é gravada ANTES de o workflow começar. Se o Temporal estiver fora
   * do ar, o pedido do vendedor não se perde — ele fica `pendente` e visível, e reenviar é um
   * botão. O contrário (disparar e gravar depois) produziria demanda entregue do outro lado sem
   * registro nenhum deste.
   */
  async criarDemanda(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
    corpo: {
      sheet: ProjectSheet;
      objective?: string;
      documentIds?: string[];
      documentHashes?: Record<string, string>;
      marginPercent?: number;
      clientRequestId?: string;
      baseSequence?: number;
    },
  ) {
    await this.assertOportunidadeVisivel(tenantContext, viewerEmail, opportunityId);
    const confirmacao = validarConfirmacao(corpo);
    // A repetição é reconhecida antes de qualquer conferência: se o arquivo mudou ou o par caiu
    // depois do primeiro envio, quem repete recebe a demanda que já existe, não uma recusa.
    const { existente: repetida } = await withTenant(this.db, tenantContext, (trx) =>
      procurarConfirmacao(trx, viewerEmail, opportunityId, confirmacao),
    );
    if (repetida) return this.devolverRepetida(tenantContext, repetida);

    const estado = await this.status();
    if (!estado.integrado) {
      throw new BadRequestException(
        estado.motivo ?? "a integração com o CMPCP não está ativa nesta instalação",
      );
    }
    // CRM-Q3 (a): a demanda nasce amarrada ao par que a carrega. O `pair_id` é o que o CMSaaS
    // declara para a chave em uso — sem ele a demanda ficaria legada (sem par) e voltaria a ser
    // lida por qualquer par.
    const pairId = await this.resolverPairId();
    const fingerprint = await this.impressaoDaChave();

    // 0174: a vertical é obrigatória só aqui; vem do catálogo e grava na oportunidade. Vem antes
    // de `faltamNaFicha` para a ficha sem o campo herdar a da oportunidade.
    const vertical = await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .selectFrom("opportunities")
        .select("id")
        .where("id", "=", opportunityId)
        .where("deleted_at", "is", null)
        .executeTakeFirstOrThrow(() => new NotFoundException("oportunidade não encontrada"));
      const escolhida = await verticalParaEnvio(trx, opportunityId, corpo.sheet);
      const par = await trx
        .selectFrom("vertical_catalog_state")
        .select("peer_supports as peerSupports")
        .executeTakeFirst();
      return { ...escolhida, peerSupports: par?.peerSupports === true };
    });
    const fichaBase = { ...corpo.sheet };
    delete fichaBase.vertical_id;
    delete fichaBase.subvertical;
    delete fichaBase.subvertical_id;
    const sheet: ProjectSheet = {
      ...fichaBase,
      vertical: vertical.vertical,
      // CMPCP antigo recebe exatamente o que recebia (contrato §6).
      ...(vertical.peerSupports
        ? {
            vertical_id: vertical.verticalId,
            ...(vertical.subverticalId
              ? {
                  subvertical: vertical.subvertical!,
                  subvertical_id: vertical.subverticalId,
                }
              : {}),
          }
        : {}),
    };

    const faltando = faltamNaFicha(sheet);
    if (faltando.length > 0) {
      // D09, e é aqui que ela se cumpre: a recusa acontece antes de existir demanda, e não como
      // um 422 do outro lado depois de o vendedor achar que enviou.
      throw new UnprocessableEntityException(
        `a ficha está incompleta: falta ${faltando.join(", ")}`,
      );
    }

    const { oportunidade, documentos, textos } = await this.carregarContexto(
      tenantContext,
      opportunityId,
    );
    const alcance = await withTenant(this.db, tenantContext, (trx) =>
      documentosQueQuemLeAlcanca(trx, viewerEmail, opportunityId),
    );
    const escolhidos = conferirSelecao(
      documentos,
      alcance,
      corpo.documentIds,
      corpo.documentHashes,
    );

    // Calculado ANTES da transação, pelo mesmo motivo do D09 acima: um endereço de retorno
    // malformado tem que barrar o envio antes de a demanda existir, não depois — do contrário o
    // envelope vai para o PreSales com um `crm_callback_base_url` que só vai falhar lá, de forma
    // assíncrona e silenciosa.
    const callbackBaseUrl = enderecoDeRetorno();

    const criada = await withTenant(this.db, tenantContext, async (trx) => {
      // Um envio por vez em cada oportunidade: a segunda transação só passa daqui depois do
      // commit da primeira, e então enxerga a demanda dela.
      await trx
        .selectFrom("opportunities")
        .select("id")
        .where("id", "=", opportunityId)
        .forUpdate()
        .execute();
      const { existente, ultima } = await procurarConfirmacao(
        trx,
        viewerEmail,
        opportunityId,
        confirmacao,
      );
      if (existente) return { existente, criada: null };

      const autor = await trx
        .selectFrom("users")
        .select(["id", "name", "email"])
        .where("email", "=", viewerEmail)
        .executeTakeFirst();

      const sequence = ultima + 1;

      // `demand_ref` é gerado aqui e é o endereço nos dois lados. Prefixo legível de propósito: ele
      // aparece em log dos dois produtos, e um UUID cru não diz de onde veio.
      const demandRef = `cmcrm-${sequence}-${randomUUID()}`;
      // Estável por demanda, nunca regerada: é ela que torna a retentativa segura, e trocá-la
      // faria o outro lado abrir uma SEGUNDA demanda para o mesmo pedido.
      const idempotencyKey = `cmcrm-demand-${demandRef}`;
      const sentAt = new Date().toISOString();

      const declaracoes = escolhidos.map((doc) => {
        const texto = textos.find((t) => t.documentId === doc.id);
        return {
          document_ref: `doc-${doc.id}`,
          filename: doc.fileName,
          mime_type: doc.mimeType,
          size_bytes: doc.sizeBytes,
          sha256: doc.sha256 as string,
          crm_document_id: doc.id,
          ...(texto?.texto ? { extracted_text: texto.texto } : {}),
        };
      });

      // O endereço PÚBLICO desta instalação (`callbackBaseUrl`, calculado antes da transação —
      // ver comentário acima) é o que o PreSales chama de volta; o caminho é fixo (`servers.url`
      // da spec `cmcrm-inbound.v1.yaml`).
      const envelope = {
        demand_ref: demandRef,
        sequence,
        company: {
          crm_company_id: oportunidade.companyId,
          name: oportunidade.companyName ?? "",
          ...(oportunidade.companyLegalName ? { legal_name: oportunidade.companyLegalName } : {}),
          ...(oportunidade.companyTaxId ? { tax_id: oportunidade.companyTaxId } : {}),
          ...(oportunidade.companyCnpjRoot ? { cnpj_root: oportunidade.companyCnpjRoot } : {}),
          ...(oportunidade.companySector ? { sector: oportunidade.companySector } : {}),
          ...(oportunidade.companySegment ? { segment: oportunidade.companySegment } : {}),
          ...(oportunidade.companyType ? { type: oportunidade.companyType } : {}),
        },
        opportunity: {
          crm_opportunity_id: oportunidade.id,
          name: oportunidade.name,
          deal_type: oportunidade.dealType,
          stage: oportunidade.stageName ?? undefined,
          value: oportunidade.value == null ? undefined : Number(oportunidade.value),
          currency: oportunidade.currency ?? "BRL",
          probability: oportunidade.probability ?? undefined,
          // O CRM não tem coluna de margem (medido em 27/08/2026): o número viaja quando o
          // vendedor o informa no formulário, e fica ausente quando não. Um zero fabricado seria
          // pior do que a ausência — do outro lado ele pareceria margem medida.
          ...(typeof corpo.marginPercent === "number"
            ? { margin_percent: corpo.marginPercent }
            : {}),
          ...(oportunidade.expectedCloseDate
            ? {
                expected_close_date: new Date(oportunidade.expectedCloseDate as unknown as string)
                  .toISOString()
                  .slice(0, 10),
              }
            : {}),
          risks: oportunidade.risks ?? [],
          ...(oportunidade.origin ? { origin: oportunidade.origin } : {}),
        },
        sheet,
        ...(corpo.objective ? { objective: corpo.objective } : {}),
        documents: declaracoes,
        // D32: id e nome de quem enviou, e nada de contato pessoal. O e-mail é opcional no
        // contrato e fica de fora — o PreSales não cria conta a partir dele (D34), e mandá-lo
        // seria dado pessoal viajando sem uso.
        sent_by: { crm_user_id: autor?.id ?? "desconhecido", name: autor?.name ?? viewerEmail },
        sent_at: sentAt,
        // F3: onde o PreSales devolve os eventos. O contrato da porta oposta declara este campo
        // desde a F1, e o CMCRM nunca o preencheu — medido em 27/08/2026, ao abrir a F3: sem ele
        // o outro lado registra estado local e não tem para onde contar.
        //
        // É configuração de IMPLANTAÇÃO, e não algo que o CMSaaS entregue: ele não guarda URL de
        // instalação nenhuma (§8, item 7 — o mesmo motivo pelo qual `PRESALES_BASE_URL` mora no
        // `.env` daqui). Ausente quando não configurada, e o campo simplesmente não viaja: uma
        // URL inventada faria o PreSales tentar entregar para um endereço que não existe e
        // registrar falhas de rede por conta própria.
        ...(callbackBaseUrl ? { crm_callback_base_url: callbackBaseUrl } : {}),
      };

      const demanda = await trx
        .insertInto("presales_demands")
        .values({
          organization_id: tenantContext.organizationId,
          opportunity_id: opportunityId,
          company_id: oportunidade.companyId,
          demand_ref: demandRef,
          pair_id: pairId,
          sequence,
          idempotency_key: idempotencyKey,
          envelope: JSON.stringify(envelope),
          sheet: JSON.stringify(sheet),
          objective: corpo.objective ?? null,
          delivery_status: "pendente",
          sent_by_user_id: autor?.id ?? null,
          sent_at: sentAt,
          client_request_id: confirmacao.requestId,
          confirmation_digest: confirmacao.digest,
          delivery_key_fingerprint: fingerprint,
        })
        .returning(["id", "demand_ref as demandRef", "sequence"])
        .executeTakeFirstOrThrow();

      /*
       * A ETAPA da oportunidade, movida pelo PRÓPRIO despacho — sentido oposto ao de
       * `ETAPA_DO_EVENTO` em `presales-inbound.service.ts`, que trata dos eventos que CHEGAM do
       * PreSales. Mesmas três guardas (comentário em `decidirMovimentoAoDespachar`): nunca
       * retrocede, nunca troca de pipeline, e etapa ausente em pipeline customizado não é erro —
       * o despacho segue normalmente sem mover nada.
       */
      const etapaCorrente = await trx
        .selectFrom("opportunities")
        .innerJoin("stages", "stages.id", "opportunities.stage_id")
        .select([
          "opportunities.pipeline_id as pipelineId",
          "opportunities.stage_id as stageId",
          "stages.stage_order as stageOrder",
        ])
        .where("opportunities.id", "=", opportunityId)
        .where("opportunities.deleted_at", "is", null)
        .executeTakeFirst();
      if (etapaCorrente) {
        const destino = await resolverEtapaPorChave(
          trx,
          etapaCorrente.pipelineId,
          ETAPA_AO_DESPACHAR,
        );
        const novaEtapa = decidirMovimentoAoDespachar(etapaCorrente.stageOrder, destino);
        if (novaEtapa) {
          await trx
            .updateTable("opportunities")
            .set({ stage_id: novaEtapa })
            .where("id", "=", opportunityId)
            .execute();
          await trx
            .insertInto("opportunity_stage_history")
            .values({
              organization_id: tenantContext.organizationId,
              opportunity_id: opportunityId,
              from_stage_id: etapaCorrente.stageId,
              to_stage_id: novaEtapa,
              // Sem usuário aqui seria errado: ao contrário do evento do PreSales (D34), o
              // despacho tem uma pessoa autenticada — é o próprio vendedor que enviou o projeto.
              changed_by_user_id: autor?.id ?? null,
            })
            .execute();
        }
      }

      const docsGravados = [];
      for (const doc of escolhidos) {
        const texto = textos.find((t) => t.documentId === doc.id);
        const gravado = await trx
          .insertInto("presales_demand_documents")
          .values({
            organization_id: tenantContext.organizationId,
            demand_id: demanda.id,
            document_id: doc.id,
            document_ref: `doc-${doc.id}`,
            filename: doc.fileName,
            mime_type: doc.mimeType,
            size_bytes: doc.sizeBytes,
            sha256: doc.sha256 as string,
            extracted_chars: texto?.texto.length ?? 0,
            upload_status: "pendente",
          })
          .returning(["id"])
          .executeTakeFirstOrThrow();
        docsGravados.push(gravado.id);
      }

      return {
        existente: null,
        criada: {
          id: demanda.id,
          demandRef: demanda.demandRef,
          sequence: demanda.sequence,
          docsGravados,
        },
      };
    });
    if (criada.existente) return this.devolverRepetida(tenantContext, criada.existente);
    return this.iniciarEntrega(tenantContext, criada.criada!);
  }

  private async impressaoDaChave(): Promise<string | null> {
    const chave = await resolvePairKey(this.db);
    return chave ? impressaoDaChaveDoPar(chave) : null;
  }

  /**
   * A demanda que a confirmação já criou. Se ficou "pendente", o processo pode ter caído entre o
   * commit e o disparo: dispara de novo (o id do workflow é o da demanda, e a entrega usa a mesma
   * chave de idempotência, então o CMPCP segue com um pedido só).
   */
  private async devolverRepetida(tenantContext: TenantContext, demanda: DemandaJaConfirmada) {
    const docs = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("presales_demand_documents")
        .select("id")
        .where("demand_id", "=", demanda.id)
        .execute(),
    );
    const criada = { ...demanda, docsGravados: docs.map((d) => d.id) };
    if (demanda.pendente) return this.iniciarEntrega(tenantContext, criada);
    return {
      id: demanda.id,
      demandRef: demanda.demandRef,
      sequence: demanda.sequence,
      documentos: docs.length,
    };
  }

  private async iniciarEntrega(
    tenantContext: TenantContext,
    criada: { id: string; demandRef: string; sequence: number; docsGravados: string[] },
  ) {
    // O workflow começa DEPOIS do commit, e nunca dentro dele: uma activity que rode antes do
    // commit lê um banco onde a demanda ainda não existe e devolve "demanda não encontrada" —
    // uma falha que só aparece sob carga, e some quando alguém vai reproduzir.
    //
    // Gravar primeiro e disparar depois também é o que preserva o pedido do vendedor quando o
    // Temporal está fora do ar: a demanda fica `pendente`, visível na tela, e reenviar é um botão.
    try {
      await this.temporal.entregarDemanda({
        organizationId: tenantContext.organizationId,
        demandId: criada.id,
        demandDocumentIds: criada.docsGravados,
      });
    } catch (erro) {
      this.logger.error(
        `cdc16-f2: falha ao iniciar a entrega da demanda ${criada.demandRef}: ${erro instanceof Error ? erro.message : String(erro)}`,
      );
      await withTenant(this.db, tenantContext, async (trx) => {
        await trx
          .updateTable("presales_demands")
          .set({
            delivery_error: "não foi possível iniciar a entrega em segundo plano — use Reenviar",
          })
          .where("id", "=", criada.id)
          .execute();
      });
    }

    return {
      id: criada.id,
      demandRef: criada.demandRef,
      sequence: criada.sequence,
      documentos: criada.docsGravados.length,
    };
  }

  /**
   * Reenvio manual, confirmado por quem pede: mesma demanda, mesma chave de idempotência, mesmo
   * envelope. A trilha guarda quem confirmou (a gravação roda com o usuário no contexto).
   */
  async reenviar(tenantContext: TenantContext, demandId: string, confirmed?: boolean) {
    if (confirmed !== true) {
      throw new BadRequestException("confirme o reenvio ao CMPCP");
    }
    const demanda = await withTenant(this.db, tenantContext, async (trx) =>
      trx
        .selectFrom("presales_demands")
        .select([
          "id",
          "delivery_status as deliveryStatus",
          "discarded_at as discardedAt",
          "pair_id as pairId",
        ])
        .where("id", "=", demandId)
        .executeTakeFirst(),
    );
    if (!demanda) throw new NotFoundException("demanda não encontrada");
    if (demanda.discardedAt) {
      throw new ConflictException(
        "Esta demanda foi descartada porque citava uma pessoa eliminada. Envie uma nova.",
      );
    }
    if (demanda.pairId && demanda.pairId !== (await this.resolverPairId())) {
      throw new ConflictException(
        "esta demanda é de outro par com o CMPCP e não pode ser reenviada: envie uma nova",
      );
    }
    const fingerprint = await this.impressaoDaChave();

    const docs = await withTenant(this.db, tenantContext, async (trx) =>
      trx
        .selectFrom("presales_demand_documents")
        .select(["id"])
        .where("demand_id", "=", demandId)
        .where("upload_status", "!=", "ja_existia")
        .execute(),
    );

    const entregue = demanda.deliveryStatus === "entregue";
    // Os arquivos voltam a "pendente" ANTES de a entrega começar: a tela muda na hora, e um envio
    // rápido não é sobrescrito depois.
    const retomados = await withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .updateTable("presales_demands")
        .set({
          delivery_status: entregue ? "entregue" : "pendente",
          delivery_error: null,
          ...(fingerprint ? { delivery_key_fingerprint: fingerprint } : {}),
        })
        .where("id", "=", demandId)
        .execute();
      if (!entregue) return [];
      const linhas = await trx
        .updateTable("presales_demand_documents")
        .set({ upload_status: "pendente", upload_error: null })
        .where("demand_id", "=", demandId)
        .where("upload_status", "=", "falhou")
        .returning("id")
        .execute();
      return linhas.map((l) => l.id);
    });

    try {
      await this.temporal.entregarDemanda({
        organizationId: tenantContext.organizationId,
        demandId,
        demandDocumentIds: docs.map((d) => d.id),
      });
    } catch (erro) {
      if (retomados.length > 0) {
        await withTenant(this.db, tenantContext, async (trx) => {
          await trx
            .updateTable("presales_demand_documents")
            .set({
              upload_status: "falhou",
              upload_error:
                "O arquivo não chegou ao CMPCP: não foi possível iniciar o reenvio. Use Reenviar arquivo.",
            })
            .where("id", "in", retomados)
            .where("upload_status", "=", "pendente")
            .execute();
        });
      }
      throw erro;
    }
    return { ok: true };
  }

  /**
   * LOTE17: o mesmo pedido de cancelamento, já aprovado, de novo. Mesma identidade: a demanda no
   * CMPCP; cancelar o que já está cancelado devolve o mesmo 200.
   */
  async reenviarCancelamento(
    tenantContext: TenantContext,
    viewerEmail: string,
    cancellationId: string,
  ) {
    const pedido = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("presales_demand_cancellations as c")
        .innerJoin("presales_demands as d", "d.id", "c.demand_id")
        .select([
          "c.demand_id as demandId",
          "c.decided_at as decidedAt",
          "d.remote_status as remoteStatus",
        ])
        .where("c.id", "=", cancellationId)
        .executeTakeFirst(),
    );
    if (!pedido) throw new NotFoundException("pedido de cancelamento não encontrado");
    await this.assertDemandaVisivel(tenantContext, viewerEmail, pedido.demandId);
    if (["returned", "cancelled", "completed"].includes(pedido.remoteStatus ?? "")) {
      throw new ConflictException("Esta demanda já foi encerrada no CMPCP.");
    }
    const retomado = await withTenant(this.db, tenantContext, async (trx) => {
      const maisNovo = await trx
        .selectFrom("presales_demand_cancellations")
        .select("id")
        .where("demand_id", "=", pedido.demandId)
        .where("status", "=", "aprovado")
        .where("decided_at", ">", pedido.decidedAt as never)
        .executeTakeFirst();
      if (maisNovo) return false;
      // A posse pela própria gravação: duplo clique, só o primeiro segue.
      const r = await trx
        .updateTable("presales_demand_cancellations")
        .set({ send_error: null, sent_at: null })
        .where("id", "=", cancellationId)
        .where("status", "=", "aprovado")
        .where("send_error", "is not", null)
        .where("outcome", "is", null)
        .where("acknowledged_at", "is", null)
        .executeTakeFirst();
      return r.numUpdatedRows > 0n;
    });
    if (!retomado) {
      throw new ConflictException("Não há envio deste cancelamento para repetir.");
    }
    try {
      await this.temporal.cancelarDemanda({
        organizationId: tenantContext.organizationId,
        cancellationId,
      });
    } catch (erro) {
      await this.anotarCancelamentoNaoIniciado(tenantContext, cancellationId);
      throw erro;
    }
    return { ok: true };
  }

  private async anotarCancelamentoNaoIniciado(tenantContext: TenantContext, id: string) {
    await withTenant(this.db, tenantContext, (trx) =>
      trx
        .updateTable("presales_demand_cancellations")
        .set({ send_error: "o envio ao CMPCP não começou" })
        .where("id", "=", id)
        .execute(),
    );
  }

  /** LOTE17: as atualizações que não chegaram, na ordem em que nasceram, com a mesma chave e corpo. */
  async reenviarAtualizacoes(tenantContext: TenantContext, demandId: string) {
    const presas = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .updateTable("presales_update_sends")
        .set({ send_error: null, refused: false })
        .where("demand_id", "=", demandId)
        .where("sent_at", "is", null)
        .where("send_error", "is not", null)
        .returning(["idempotency_key as idempotencyKey", "body as corpo", "created_at as criada"])
        .execute(),
    );
    if (presas.length === 0) {
      throw new ConflictException("Não há atualização para enviar de novo.");
    }
    presas.sort((a, b) => a.criada.getTime() - b.criada.getTime());
    for (const { idempotencyKey, corpo } of presas) {
      try {
        await this.temporal.atualizarDemanda({
          organizationId: tenantContext.organizationId,
          demandId,
          idempotencyKey,
          corpo,
        });
      } catch (erro) {
        await withTenant(this.db, tenantContext, (trx) =>
          trx
            .updateTable("presales_update_sends")
            .set({ send_error: "o envio ao CMPCP não começou" })
            .where("demand_id", "=", demandId)
            .where("sent_at", "is", null)
            .execute(),
        );
        throw erro;
      }
    }
    return { ok: true };
  }

  /** Lê o estado atual da demanda no PreSales (reconciliação — a F3 troca isto por evento). */
  async reconciliar(tenantContext: TenantContext, demandId: string) {
    return this.temporal.reconciliar({ organizationId: tenantContext.organizationId, demandId });
  }

  // -------------------------------------------------------------------------------------------

  // ═══ F7 — o ciclo de vida (D18, D27, D29) ══════════════════════════════════

  /**
   * O vendedor pede o cancelamento da demanda; o LÍDER DIRETO decide (D18).
   *
   * O pedido nasce `pendente` e não sai daqui: nada é mandado ao PreSales antes da aprovação.
   * Contar ao outro lado um cancelamento que o líder ainda pode recusar tiraria alguém do
   * trabalho por um fato que talvez nunca aconteça — é a mesma decisão que o PreSales tomou ao
   * NÃO empurrar `returned` enquanto a devolução espera o gerente dele.
   */
  async pedirCancelamento(
    tenantContext: TenantContext,
    viewerEmail: string,
    demandId: string,
    justification: string,
  ) {
    const texto = (justification ?? "").trim();
    if (texto.length < 10) {
      // A mesma régua que o outro lado exige no contrato (`minLength: 10`). Recusar aqui é o que
      // impede o pedido de nascer, ser aprovado por alguém e só então ser recusado lá.
      throw new UnprocessableEntityException(
        "a justificativa do cancelamento precisa ter ao menos 10 caracteres",
      );
    }

    return withTenant(this.db, tenantContext, async (trx) => {
      const demanda = await trx
        .selectFrom("presales_demands")
        .select([
          "id",
          "opportunity_id as opportunityId",
          "delivery_status as deliveryStatus",
          "remote_status as remoteStatus",
          "source",
        ])
        .where("id", "=", demandId)
        .executeTakeFirst();
      if (!demanda) throw new NotFoundException("demanda não encontrada");
      // CRM-RES-A: a demanda ESPELHO (criada pelo PreSales) também pode ser cancelada — só que
      // o cancelamento fecha AQUI (ver `decidirCancelamento`); o pedido e a aprovação do líder são os mesmos.
      if (demanda.deliveryStatus !== "entregue" && demanda.deliveryStatus !== "espelho") {
        throw new ConflictException({
          statusCode: 409,
          error: "demand_not_delivered",
          message: `esta demanda está em '${demanda.deliveryStatus}' e não chegou ao CMPCP: não há o que cancelar lá`,
        });
      }
      if (
        demanda.remoteStatus &&
        ["returned", "cancelled", "completed"].includes(demanda.remoteStatus)
      ) {
        throw new ConflictException({
          statusCode: 409,
          error: "demand_closed",
          message: `esta demanda já está em '${demanda.remoteStatus}' no CMPCP: não há mais o que cancelar`,
        });
      }

      // Cancelamento já aprovado está a caminho ou com quem assumiu: um segundo pedido só vale
      // quando o envio ao CMPCP falhou. O aberto (`pendente`) é do índice único, logo abaixo.
      const aprovado = await trx
        .selectFrom("presales_demand_cancellations")
        .select("id")
        .where("demand_id", "=", demanda.id)
        .where("status", "=", "aprovado")
        .where("send_error", "is", null)
        .executeTakeFirst();
      if (aprovado) {
        throw new ConflictException({
          statusCode: 409,
          error: "cancellation_approved",
          message: "o cancelamento desta demanda já foi aprovado e está sendo encaminhado",
        });
      }

      const solicitante = await trx
        .selectFrom("users")
        .select(["id", "name"])
        .where("email", "=", viewerEmail)
        .executeTakeFirst();
      if (!solicitante) throw new NotFoundException("usuário não encontrado nesta organização");

      const lider = await resolverLiderDireto(trx, solicitante.id);
      if (!lider.userId) {
        // Sem líder e sem administrador, a D18 não tem como se cumprir. Recusar é melhor do que
        // aprovar sozinho: "sempre com aprovação do líder direto" não admite exceção silenciosa.
        throw new BadRequestException(
          "não há líder direto nem administrador nesta organização para aprovar o cancelamento",
        );
      }

      const id = novoIdDePedido();
      try {
        await trx
          .insertInto("presales_demand_cancellations")
          .values({
            id,
            organization_id: tenantContext.organizationId,
            demand_id: demanda.id,
            opportunity_id: demanda.opportunityId,
            requested_by_user_id: solicitante.id,
            justification: texto,
            status: "pendente",
            approver_user_id: lider.userId,
            approver_kind: lider.kind,
          })
          .execute();
      } catch (err) {
        // O índice único PARCIAL da 0078 é quem decide, e não a leitura acima: dois cliques no
        // mesmo segundo passariam por qualquer leitura-antes-de-escrever.
        const codigo = (err as { code?: string })?.code;
        if (codigo === "23505") {
          throw new BadRequestException(
            "já existe um pedido de cancelamento aguardando decisão nesta demanda",
          );
        }
        throw err;
      }

      const quemPediu = solicitante.name ?? "Um vendedor";
      // Quem é o próprio aprovador já está na tela do pedido: não se avisa.
      if (lider.userId !== solicitante.id) {
        await this.avisar(trx, tenantContext.organizationId, lider.userId, {
          title: "Cancelamento de demanda aguardando sua aprovação",
          body: `${quemPediu} pediu o cancelamento de uma demanda do CMPCP: ${texto}`,
          opportunityId: demanda.opportunityId,
          sourceId: id,
        });
      }

      return {
        id,
        status: "pendente",
        approver: { id: lider.userId, name: lider.name, kind: lider.kind },
      };
    });
  }

  /**
   * O líder direto decide. Aprovado, o cancelamento vai ao PreSales pelo worker.
   *
   * Quem decide é o aprovador RESOLVIDO no momento do pedido — ou um administrador, que é a saída
   * para o pedido cujo aprovador saiu da empresa. Um pedido que ninguém pode decidir é um pedido
   * que fica aberto para sempre, e o vendedor não teria a quem recorrer.
   */
  async decidirCancelamento(
    tenantContext: TenantContext,
    viewerEmail: string,
    cancellationId: string,
    decisao: { aprovado: boolean; note?: string },
  ) {
    // CRM-RES-A: demanda espelho nunca chegou ao PreSales — aprovado, o cancelamento fecha só aqui.
    let cancelamentoLocal = false;
    await withTenant(this.db, tenantContext, async (trx) => {
      const linha = await trx
        .selectFrom("presales_demand_cancellations")
        .select([
          "id",
          "demand_id as demandId",
          "opportunity_id as opportunityId",
          "status",
          "approver_user_id as approverUserId",
          "requested_by_user_id as requestedBy",
        ])
        .where("id", "=", cancellationId)
        .executeTakeFirst();
      const demandaDoPedido = linha
        ? await trx
            .selectFrom("presales_demands")
            .select("delivery_status as deliveryStatus")
            .where("id", "=", linha.demandId)
            .executeTakeFirst()
        : undefined;
      cancelamentoLocal = demandaDoPedido?.deliveryStatus === "espelho";
      if (!linha) throw new NotFoundException("pedido de cancelamento não encontrado");
      if (linha.status !== "pendente") {
        throw new BadRequestException(`este pedido já foi ${linha.status}`);
      }

      const decisor = await trx
        .selectFrom("users")
        .select(["id", "name", "role"])
        .where("email", "=", viewerEmail)
        .executeTakeFirst();
      if (!decisor) throw new NotFoundException("usuário não encontrado nesta organização");
      // O próprio pedido só se decide quando, AGORA, não há mais ninguém habilitado.
      const pode =
        decisor.id === linha.requestedBy
          ? (await resolverLiderDireto(trx, decisor.id)).userId === decisor.id
          : podeDecidirCancelamento(decisor, linha.approverUserId);
      if (!pode) {
        throw new BadRequestException(
          "só o líder direto que o pedido nomeou, ou um administrador que não o pediu, pode decidir",
        );
      }

      const gravado = await trx
        .updateTable("presales_demand_cancellations")
        .set({
          status: decisao.aprovado ? "aprovado" : "recusado",
          decided_by_user_id: decisor.id,
          decided_at: new Date().toISOString(),
          decision_note: decisao.note?.trim() || null,
        })
        .where("id", "=", cancellationId)
        .where("status", "=", "pendente")
        .executeTakeFirst();
      // Duas pessoas ao mesmo tempo: só a primeira decide, avisa e manda ao CMPCP.
      if (gravado.numUpdatedRows === 0n) {
        throw new BadRequestException("este pedido já foi decidido");
      }

      if (decisao.aprovado && cancelamentoLocal) {
        const agora = new Date().toISOString();
        await trx
          .updateTable("presales_demands")
          .set({ remote_status: "cancelled", remote_state_at: agora })
          .where("id", "=", linha.demandId)
          .execute();
        await trx
          .updateTable("presales_demand_cancellations")
          .set({ outcome: "cancelled", acknowledged_at: agora })
          .where("id", "=", cancellationId)
          .execute();
      }

      if (linha.requestedBy && linha.requestedBy !== decisor.id) {
        const motivoDaRecusa = decisao.note ? `: ${decisao.note}` : ".";
        const quemDecidiu = decisor.name ?? "O líder";
        await this.avisar(trx, tenantContext.organizationId, linha.requestedBy, {
          title: decisao.aprovado ? "Cancelamento aprovado" : "Cancelamento recusado",
          body: decisao.aprovado
            ? cancelamentoLocal
              ? `${quemDecidiu} aprovou o cancelamento; a demanda foi encerrada no CRM.`
              : `${quemDecidiu} aprovou o cancelamento; o CMPCP foi avisado.`
            : `${quemDecidiu} recusou o cancelamento${motivoDaRecusa}`,
          opportunityId: linha.opportunityId,
          sourceId: cancellationId,
        });
      }

      return linha;
    });

    if (decisao.aprovado && !cancelamentoLocal) {
      // Só agora sai daqui — e sai pelo worker, com retentativa: o PreSales pode estar fora do ar,
      // e a decisão do líder não pode depender disso.
      try {
        await this.temporal.cancelarDemanda({
          organizationId: tenantContext.organizationId,
          cancellationId,
        });
      } catch (erro) {
        // Sem o envio na fila, a falha fica no pedido e a tela oferece enviar de novo.
        await this.anotarCancelamentoNaoIniciado(tenantContext, cancellationId);
        throw erro;
      }
    }

    return { id: cancellationId, status: decisao.aprovado ? "aprovado" : "recusado" };
  }

  /**
   * A oportunidade mudou depois do envio: o PreSales é AVISADO (D27), e a perda é um caso disto
   * (D29).
   *
   * Nunca lança para quem chamou. Quem chama é o fluxo do CRM — mover a oportunidade de etapa,
   * editar o valor —, e esse trabalho não pode falhar porque a integração está fora do ar. É a
   * mesma regra que atravessa a frente inteira, e o preço é dito em voz alta: com o PreSales
   * inalcançável, o worker retenta; esgotadas as tentativas, a atualização não chega e o
   * pré-vendas continua com o retrato anterior, que é o que ele tinha antes de qualquer coisa.
   */
  async avisarMudancaDaOportunidade(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
    nota: string,
  ): Promise<void> {
    try {
      const alvos = await demandasAtualizaveis(this.db, tenantContext, opportunityId);
      if (alvos.length === 0) return;

      const contexto = await withTenant(this.db, tenantContext, async (trx) => {
        const oportunidade = await trx
          .selectFrom("opportunities")
          .leftJoin("stages", "stages.id", "opportunities.stage_id")
          .select([
            "opportunities.id",
            "opportunities.name",
            "opportunities.deal_type as dealType",
            "opportunities.value",
            "opportunities.currency",
            "opportunities.probability",
            "opportunities.expected_close_date as expectedCloseDate",
            "opportunities.risks",
            "opportunities.origin",
            "stages.name as stageName",
          ])
          .where("opportunities.id", "=", opportunityId)
          .executeTakeFirst();
        const autor = await trx
          .selectFrom("users")
          .select(["id", "name"])
          .where("email", "=", viewerEmail)
          .executeTakeFirst();
        return { oportunidade, autor };
      });
      if (!contexto.oportunidade) return;

      const agora = new Date();
      const corpo = {
        opportunity: retratoDaOportunidade(contexto.oportunidade as never),
        ...(contexto.autor
          ? { changed_by: { crm_user_id: contexto.autor.id, name: contexto.autor.name ?? "CRM" } }
          : {}),
        changed_at: agora.toISOString(),
        note: nota,
      };

      // R2-03: só quem anunciou suporte recebe a limpeza explícita.
      const { demandClearSupported } = await lerEstadoDoPar(this.db);
      for (const alvo of alvos) {
        const limpar = demandClearSupported
          ? await withTenant(this.db, tenantContext, (trx) =>
              camposLimpos(trx, opportunityId, corpo.opportunity, alvo),
            )
          : [];
        const idempotencyKey = chaveDaAtualizacao(alvo.id, agora);
        const corpoDoAlvo = {
          ...comMargemDoEnvio(corpo, alvo.margemDoEnvio),
          ...(limpar.length > 0 ? { opportunity_clear: limpar } : {}),
        };
        // LOTE17: a fila antes do disparo. Se o disparo ou o CMPCP falharem, o pedido continua aqui.
        await withTenant(this.db, tenantContext, (trx) =>
          trx
            .insertInto("presales_update_sends")
            .values({
              organization_id: tenantContext.organizationId,
              demand_id: alvo.id,
              idempotency_key: idempotencyKey,
              body: JSON.stringify(corpoDoAlvo),
            })
            .onConflict((oc) => oc.columns(["organization_id", "idempotency_key"]).doNothing())
            .execute(),
        );
        await this.temporal.atualizarDemanda({
          organizationId: tenantContext.organizationId,
          demandId: alvo.id,
          idempotencyKey,
          corpo: corpoDoAlvo,
        });
      }
    } catch (err) {
      this.logger.warn(
        `cdc16 F7: falha ao avisar o CMPCP sobre a mudança da oportunidade ${opportunityId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /** Um aviso no sino, no mesmo formato que a porta de entrada já usa desde a F3. */
  private async avisar(
    trx: Transaction<Database>,
    organizationId: string,
    userId: string,
    aviso: { title: string; body: string; opportunityId: string; sourceId: string },
  ): Promise<void> {
    await trx
      .insertInto("notifications")
      .values({
        organization_id: organizationId,
        user_id: userId,
        kind: "presales_demand",
        title: aviso.title,
        body: aviso.body,
        route: `/app/opportunities/${aviso.opportunityId}`,
        source_table: "presales_demand_cancellations",
        source_id: aviso.sourceId,
      })
      .execute();
  }

  private async carregarContexto(tenantContext: TenantContext, opportunityId: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const oportunidade = await trx
        .selectFrom("opportunities")
        .innerJoin("companies", "companies.id", "opportunities.company_id")
        .leftJoin("stages", "stages.id", "opportunities.stage_id")
        .select([
          "opportunities.id",
          "opportunities.name",
          "opportunities.company_id as companyId",
          "opportunities.deal_type as dealType",
          "opportunities.value",
          "opportunities.currency",
          "opportunities.probability",
          "opportunities.expected_close_date as expectedCloseDate",
          "opportunities.risks",
          "opportunities.origin",
          "stages.name as stageName",
          "companies.name as companyName",
          "companies.legal_name as companyLegalName",
          "companies.tax_id as companyTaxId",
          "companies.cnpj_root as companyCnpjRoot",
          "companies.sector as companySector",
          "companies.segment as companySegment",
          "companies.type as companyType",
        ])
        .where("opportunities.id", "=", opportunityId)
        .where("opportunities.deleted_at", "is", null)
        .executeTakeFirst();
      if (!oportunidade) throw new NotFoundException("oportunidade não encontrada");

      const linhas = await trx
        .selectFrom("documents")
        .select([
          "id",
          "file_name as fileName",
          "declared_mime_type as declaredMimeType",
          "detected_mime_type as detectedMimeType",
          "size_bytes as sizeBytes",
          "checksum_sha256 as sha256",
          "status",
          "scan_verdict as scanVerdict",
          "error_message as errorMessage",
        ])
        .where("opportunity_id", "=", opportunityId)
        .orderBy("created_at", "asc")
        .execute();

      const textos: { documentId: string; fileName: string; texto: string }[] = [];
      const documentos: DocumentoElegivel[] = [];
      for (const linha of linhas) {
        const pedacos = await trx
          .selectFrom("document_chunks")
          .select(["text"])
          .where("document_id", "=", linha.id)
          .orderBy("chunk_index", "asc")
          .execute();
        let texto = pedacos.map((p) => p.text).join("\n");
        if (texto.length > TETO_DE_TEXTO_POR_DOCUMENTO) {
          // Corte DECLARADO dentro do próprio texto: um corte silencioso faria o pré-vendas
          // analisar meio edital sem saber que era meio.
          texto = `${texto.slice(0, TETO_DE_TEXTO_POR_DOCUMENTO)}\n\n[texto truncado pelo CRM em ${TETO_DE_TEXTO_POR_DOCUMENTO} caracteres — o arquivo completo está anexado a esta demanda]`;
        }
        if (texto && linha.errorMessage?.includes("baixa confiança")) {
          texto = `[leitura com baixa confiança: confira no arquivo original]\n\n${texto}`;
        }
        if (texto) textos.push({ documentId: linha.id, fileName: linha.fileName, texto });

        let motivo: string | null = null;
        if (!linha.sha256) motivo = "ainda sem hash — o processamento do documento não terminou";
        else if (linha.status === "infectado" || linha.scanVerdict === "infected")
          motivo = "reprovado no antivírus";
        else if (linha.status === "falha") motivo = motivoDaFalha(linha.errorMessage);
        else if (linha.status !== "processado" || !arquivoLiberado(linha))
          motivo = "aguardando a verificação do antivírus";
        documentos.push({
          id: linha.id,
          fileName: linha.fileName,
          mimeType: linha.detectedMimeType ?? linha.declaredMimeType,
          sizeBytes: Number(linha.sizeBytes),
          sha256: linha.sha256,
          status: linha.status,
          extractedChars: texto.length,
          enviavel: motivo === null,
          motivo,
        });
      }
      return { oportunidade, documentos, textos };
    });
  }
}

/** O link do projeto nunca sai como endereço de rede interna (`linkDoPar`). */
function retratoComLinkDoPar<T extends { link: string | null }>(retrato: T | undefined): T | null {
  return retrato ? { ...retrato, link: linkDoPar(retrato.link) } : null;
}
