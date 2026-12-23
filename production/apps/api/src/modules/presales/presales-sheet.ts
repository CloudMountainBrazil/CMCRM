/**
 * F2 do doc 16, D09 — a ficha que o PreSales exige para abrir um projeto, e que o CRM não tinha.
 *
 * A lista de campos NÃO é escolha deste módulo: ela é `ProjectSheet` de
 * `docs/cdc/16-contratos/presales-inbound.v1.yaml`, e o `required` de lá é o que decide o que
 * impede o envio. Repetido aqui em TypeScript porque o CMCRM não gera cliente a partir daquela
 * spec (a decisão do ADR 0011 vale para a porta do CMCRM, não para esta), e um desvio silencioso
 * viraria 422 na cara do vendedor — que é o pior lugar para descobrir divergência de contrato.
 */

export const MODOS_DE_ORIENTACAO = [
  "Vendor-neutral",
  "Preferred manufacturer",
  "Mandatory manufacturer",
  "Existing customer standard",
  "Free AI recommendation",
] as const;
export type ModoDeOrientacao = (typeof MODOS_DE_ORIENTACAO)[number];

export const IDIOMAS = ["Portuguese", "English", "Spanish"] as const;
export type IdiomaDaFicha = (typeof IDIOMAS)[number];

export interface ProjectSheet {
  title: string;
  vertical: string;
  /** 0174: identificadores e subvertical; só viajam ao CMPCP que já aceitou a lista. */
  vertical_id?: string;
  subvertical?: string;
  subvertical_id?: string;
  description: string;
  /** Prazo de entrega da proposta/edital, em `YYYY-MM-DD`. */
  deadline: string;
  proposal_validity_date: string;
  output_language?: IdiomaDaFicha;
  proposal_language?: IdiomaDaFicha;
  ai_orientation_mode: ModoDeOrientacao;
  ai_orientation_text?: string;
  procurement_modality?: string;
  procurement_subtype?: string;
}

/** Exatamente o `required` do contrato — a lista que decide se o envio é liberado. */
export const CAMPOS_OBRIGATORIOS: (keyof ProjectSheet)[] = [
  "title",
  "vertical",
  "description",
  "deadline",
  "proposal_validity_date",
  "ai_orientation_mode",
];

const ROTULOS: Record<string, string> = {
  title: "título",
  vertical: "vertical",
  description: "descrição",
  deadline: "prazo de entrega",
  proposal_validity_date: "validade da proposta",
  ai_orientation_mode: "orientação de marca",
};

const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * O que falta para a ficha poder viajar. Devolve rótulos legíveis porque quem lê é o vendedor, na
 * tela, e não o log: "falta a validade da proposta" resolve; "proposal_validity_date: required"
 * manda ele perguntar para alguém.
 */
export function faltamNaFicha(sheet: Partial<ProjectSheet> | null | undefined): string[] {
  if (!sheet) return CAMPOS_OBRIGATORIOS.map((c) => ROTULOS[c] ?? c);
  const faltando: string[] = [];
  for (const campo of CAMPOS_OBRIGATORIOS) {
    const valor = sheet[campo];
    if (typeof valor !== "string" || valor.trim().length === 0)
      faltando.push(ROTULOS[campo] ?? campo);
  }
  // Uma data mal formada é tão bloqueante quanto uma data ausente: o outro lado recusa as duas
  // com 422, e recusar aqui é o que mantém a promessa de "ficha incompleta não envia" (D09).
  for (const campo of ["deadline", "proposal_validity_date"] as const) {
    const valor = sheet[campo];
    if (typeof valor === "string" && valor.trim() && !DATA_ISO.test(valor.trim())) {
      faltando.push(`${ROTULOS[campo]} (data em formato inválido — use AAAA-MM-DD)`);
    }
  }
  if (
    sheet.ai_orientation_mode &&
    !MODOS_DE_ORIENTACAO.includes(sheet.ai_orientation_mode as ModoDeOrientacao)
  ) {
    faltando.push("orientação de marca (valor fora da lista aceita pelo PreSales)");
  }
  return faltando;
}

/**
 * Normaliza o que a IA propôs para o formato do contrato, descartando o que não serve.
 *
 * A IA erra de formas previsíveis — devolve a data por extenso, inventa um modo de orientação que
 * não existe, escreve o idioma em português. Corrigir aqui é melhor do que confiar no prompt:
 * prompt é pedido, isto é garantia. O que não dá para normalizar vira campo vazio, que o vendedor
 * preenche — e não um palpite disfarçado de extração.
 */
export function normalizarFichaDaIa(bruto: Record<string, unknown>): Partial<ProjectSheet> {
  const texto = (v: unknown): string | undefined => {
    if (typeof v !== "string") return undefined;
    const limpo = v.trim();
    return limpo.length > 0 && limpo.toLowerCase() !== "null" ? limpo : undefined;
  };
  const data = (v: unknown): string | undefined => {
    const t = texto(v);
    if (!t) return undefined;
    if (DATA_ISO.test(t)) return t;
    // `2026-08-27T00:00:00Z` e afins: fica a parte civil, que é o que o contrato pede. Nada de
    // `new Date(...)` sobre texto livre — "27/08/2026" viraria um instante em UTC e, no fuso
    // local, o dia anterior.
    const m = /^(\d{4}-\d{2}-\d{2})T/.exec(t);
    return m ? m[1] : undefined;
  };
  const idioma = (v: unknown): IdiomaDaFicha | undefined => {
    const t = texto(v)?.toLowerCase();
    if (!t) return undefined;
    if (t.startsWith("port") || t.startsWith("pt")) return "Portuguese";
    if (t.startsWith("eng") || t.startsWith("ing") || t.startsWith("en")) return "English";
    if (t.startsWith("esp") || t.startsWith("spa") || t.startsWith("es")) return "Spanish";
    return undefined;
  };
  const modo = (v: unknown): ModoDeOrientacao | undefined => {
    const t = texto(v);
    if (!t) return undefined;
    const achado = MODOS_DE_ORIENTACAO.find((m) => m.toLowerCase() === t.toLowerCase());
    return achado;
  };

  const ficha: Partial<ProjectSheet> = {};
  const title = texto(bruto.title);
  if (title) ficha.title = title;
  const vertical = texto(bruto.vertical);
  if (vertical) ficha.vertical = vertical;
  const description = texto(bruto.description);
  if (description) ficha.description = description;
  const deadline = data(bruto.deadline);
  if (deadline) ficha.deadline = deadline;
  const validade = data(bruto.proposal_validity_date);
  if (validade) ficha.proposal_validity_date = validade;
  const saida = idioma(bruto.output_language);
  if (saida) ficha.output_language = saida;
  const proposta = idioma(bruto.proposal_language);
  if (proposta) ficha.proposal_language = proposta;
  const orientacao = modo(bruto.ai_orientation_mode);
  if (orientacao) ficha.ai_orientation_mode = orientacao;
  const orientacaoTexto = texto(bruto.ai_orientation_text);
  if (orientacaoTexto) ficha.ai_orientation_text = orientacaoTexto;
  const modalidade = texto(bruto.procurement_modality);
  if (modalidade) ficha.procurement_modality = modalidade;
  const subtipo = texto(bruto.procurement_subtype);
  if (subtipo) ficha.procurement_subtype = subtipo;
  return ficha;
}

/**
 * Os 5 campos de `ProjectSheet` que o enriquecimento automático por edital cobre (ADR 0015 §2) —
 * exatamente o recorte que `opportunity_enrichment_suggestions.field` grava. Os outros campos da
 * ficha (`proposal_validity_date`, `output_language`, `proposal_language`, `ai_orientation_mode`,
 * `ai_orientation_text`) são preferência do vendedor sobre a proposta a escrever, não fato que o
 * edital declara (mesmo ADR) — por desenho, nenhuma sugestão os alimenta.
 */
export const CAMPOS_DO_EDITAL = [
  "vertical",
  "description",
  "deadline",
  "procurement_modality",
  "procurement_subtype",
] as const;
export type CampoDoEdital = (typeof CAMPOS_DO_EDITAL)[number];
const CAMPOS_DO_EDITAL_SET: ReadonlySet<string> = new Set(CAMPOS_DO_EDITAL);

/** O que a precedência precisa de cada linha de `opportunity_enrichment_suggestions` — não a tabela inteira. */
export interface SugestaoDeCampo {
  field: string;
  value: string;
  status: string;
  createdAt: Date;
}

/**
 * Peso de cada status na disputa por campo — maior vence. Qualquer status fora deste mapa
 * (`rejeitado`, e qualquer status futuro que a Fase 2 venha a introduzir, ex. `superada`) vale 0:
 * nunca alimenta a ficha, o mesmo tratamento de "não existe sugestão para este campo".
 */
const PRIORIDADE_DA_SUGESTAO: Record<string, number> = { aceito: 2, sugerido: 1 };

/**
 * Resolve, por campo do edital, qual valor vence (Fase 2, C10 + ligação C2→C10 na integração
 * CMI1): valor já gravado na coluna de `opportunities` (aprovado pela C2, `decide()`/
 * `desfazer()` em `opportunity-enrichment-suggestions.service.ts`) > `aceito` mais recente >
 * `sugerido` mais recente (`superada`/`rejeitado`/status desconhecido não contam) > nenhuma.
 *
 * A coluna vence incondicionalmente quando preenchida porque ela é o estado VIVO do campo — a
 * própria C2 trata assim em `desfazer()`, que só desfaz se a coluna ainda estiver EXATAMENTE
 * como a aprovação deixou. A linha de sugestão `aceito` é um registro histórico congelado no
 * instante da aprovação: pode ter ficado para trás se o `desfazer` rodou (a coluna volta ao
 * `previous_value`, mas a sugestão `aceito` original — se outra existir no histórico — não
 * reflete isso) ou se um edital novo foi reaprovado depois. `superada` nunca supera uma
 * `aceito` (o supersede em `activities.ts`/`enrichment.service.ts` só atinge linhas
 * `sugerido`), mas comparar direto contra a coluna cobre os casos daqui para frente sem
 * depender dessa garantia se ela mudar.
 *
 * Função pura — sem I/O, de propósito, para o teste da precedência não depender de mock de
 * banco; quem lê o banco (`valoresSugeridosDaOportunidade` em `presales.service.ts`) busca as
 * linhas de sugestão E as colunas aprovadas, e entrega os dois aqui.
 */
export function resolverValoresPorPrecedencia(
  sugestoes: SugestaoDeCampo[],
  valoresAprovados: Partial<Record<CampoDoEdital, string | null>> = {},
): {
  valores: Partial<Pick<ProjectSheet, CampoDoEdital>>;
  existeSugestaoDoEdital: boolean;
} {
  const relevantes = sugestoes.filter((s) => CAMPOS_DO_EDITAL_SET.has(s.field));
  const melhores = new Map<string, { value: string; prioridade: number; createdAt: Date }>();
  for (const sugestao of relevantes) {
    const prioridade = PRIORIDADE_DA_SUGESTAO[sugestao.status] ?? 0;
    if (prioridade === 0) continue;
    const atual = melhores.get(sugestao.field);
    if (
      !atual ||
      prioridade > atual.prioridade ||
      (prioridade === atual.prioridade && sugestao.createdAt > atual.createdAt)
    ) {
      melhores.set(sugestao.field, {
        value: sugestao.value,
        prioridade,
        createdAt: sugestao.createdAt,
      });
    }
  }
  const valores: Partial<Pick<ProjectSheet, CampoDoEdital>> = {};
  let existeAprovado = false;
  for (const campo of CAMPOS_DO_EDITAL) {
    const aprovado = valoresAprovados[campo];
    if (aprovado != null && aprovado !== "") {
      valores[campo] = aprovado;
      existeAprovado = true;
      continue;
    }
    const melhor = melhores.get(campo);
    if (melhor) valores[campo] = melhor.value;
  }
  return { valores, existeSugestaoDoEdital: relevantes.length > 0 || existeAprovado };
}

export const PROMPT_DA_FICHA =
  "Você lê editais e documentos de licitação/compra em português do Brasil e extrai uma ficha técnica para a equipe de pré-vendas. " +
  "Responda SÓ com um objeto JSON, sem texto em volta, com estas chaves: " +
  '{"title": string, "vertical": string, "description": string, "deadline": "AAAA-MM-DD", "proposal_validity_date": "AAAA-MM-DD", ' +
  '"output_language": "Portuguese"|"English"|"Spanish", "proposal_language": "Portuguese"|"English"|"Spanish", ' +
  '"ai_orientation_mode": "Vendor-neutral"|"Preferred manufacturer"|"Mandatory manufacturer"|"Existing customer standard"|"Free AI recommendation", ' +
  '"ai_orientation_text": string, "procurement_modality": string, "procurement_subtype": string}. ' +
  "Regras: `title` é o objeto da contratação em uma linha; `vertical` é o setor do comprador (ex.: Saúde, Educação, Governo, Energia); " +
  "`description` resume em até 5 frases o que precisa ser entregue; `deadline` é a data limite de entrega da proposta e " +
  "`proposal_validity_date` é a data até quando a proposta deve permanecer válida; `ai_orientation_mode` diz se o edital exige marca " +
  "específica (Mandatory manufacturer), prefere uma (Preferred manufacturer), exige neutralidade (Vendor-neutral), pede compatibilidade " +
  "com o parque existente (Existing customer standard) ou deixa livre (Free AI recommendation), e `ai_orientation_text` traz o trecho que " +
  "sustenta essa leitura; `procurement_modality` é a modalidade (ex.: Pregão Eletrônico, Concorrência, Dispensa) e `procurement_subtype` o " +
  "critério de julgamento ou subtipo (ex.: Menor Preço, Técnica e Preço, Registro de Preços). " +
  "Use null em qualquer campo que o texto não sustente. NUNCA invente data: sem data no texto, devolva null — o vendedor preenche.";
