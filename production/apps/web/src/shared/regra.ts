/*
 * A regra de automação em blocos QUANDO / SE / ENTÃO: catálogo de campos, a frase em português, a
 * ação nos dois sentidos (formulário ↔ `actionPayload`) e os modelos prontos. Tudo sem rede.
 */
import type { AutomationActionType, AutomationTriggerType } from "../api/automations.js";
import type { CustomFieldDefinitionDto, CustomFieldEntityType } from "../api/custom-fields.js";
import { OPPORTUNITY_ORIGINS } from "../api/opportunities.js";
import { DEAL_TYPE_LABEL, type PipelineDto } from "../api/pipelines.js";
import type { VerticalDto } from "../api/verticals.js";
import { DECISION_ROLE_LABEL } from "../pages/people/format.js";
import { legivel } from "./pecas.js";
import {
  pedeDias,
  pedeValor,
  type CampoDeCondicao,
  type Grupo,
  type No,
  type Opcao,
  tipoGravado,
} from "./condicaoCampos.js";
import { avisoDoNumero, escreverNumero, lerNumero } from "./numero.js";
import { textoLegivel, TIPO_DE_EMPRESA_LABEL } from "./rotulos.js";

export const ENTIDADE_LABEL: Record<CustomFieldEntityType, string> = {
  company: "Empresa",
  person: "Pessoa",
  lead: "Lead",
  opportunity: "Negócio (oportunidade)",
};

const UM: Record<CustomFieldEntityType, { um: string; cadastrado: string }> = {
  company: { um: "uma empresa", cadastrado: "cadastrada" },
  person: { um: "uma pessoa", cadastrado: "cadastrada" },
  lead: { um: "um lead", cadastrado: "cadastrado" },
  opportunity: { um: "um negócio", cadastrado: "cadastrado" },
};

export const GATILHO_LABEL: Record<AutomationTriggerType, string> = {
  registro_criado: "for cadastrado",
  mudanca_etapa: "mudar de etapa",
  mudanca_campo: "tiver um campo alterado",
  chegar_data: "chegar a data",
};

export const ACAO_LABEL: Record<AutomationActionType, string> = {
  criar_tarefa: "Criar tarefa",
  notificar: "Avisar no sistema",
  preencher_campo: "Preencher campo personalizado",
  enviar_email: "Enviar e-mail",
  chamar_webhook: "Chamar webhook",
};

export const PRIORIDADES: Opcao[] = [
  { value: "alta", label: "Alta" },
  { value: "media", label: "Média" },
  { value: "baixa", label: "Baixa" },
];

/** Telas para onde o aviso pode levar. */
export const TELAS: Opcao[] = [
  { value: "/app/today", label: "Hoje" },
  { value: "/app/pipeline", label: "Funil" },
  { value: "/app/opportunities", label: "Oportunidades" },
  { value: "/app/companies", label: "Empresas" },
  { value: "/app/people", label: "Pessoas" },
  { value: "/app/leads", label: "Leads" },
  { value: "/app/tasks", label: "Tarefas" },
  { value: "/app/proposals", label: "Propostas" },
];

const opcoes = (mapa: Record<string, string>): Opcao[] =>
  Object.entries(mapa).map(([value, label]) => ({ value, label }));

const NIVEL_MASCULINO = opcoes({ alto: "Alto", medio: "Médio", baixo: "Baixo" });
const NIVEL_FEMININO = opcoes({ alta: "Alta", media: "Média", baixa: "Baixa" });
const ORIGEM_DE_LEAD = opcoes({
  whatsapp: "WhatsApp",
  formulario: "Formulário",
  email: "E-mail",
  evento: "Evento",
  indicacao: "Indicação",
  importacao: "Importação",
  api: "API",
  integracao: "Integração",
  licitacao: "Licitação",
  manual: "Manual",
});
const STATUS_DE_LEAD = opcoes({
  novo: "Novo",
  "em-qualificacao": "Em qualificação",
  qualificado: "Qualificado",
  descartado: "Descartado",
  convertido: "Convertido",
});
const SIM_NAO = opcoes({ true: "Sim", false: "Não" });

export interface ListasDaRegra {
  pessoas: Opcao[];
  funis: PipelineDto[];
  verticais: VerticalDto[];
}

type Extra = Partial<Pick<CampoDeCondicao, "tipo" | "opcoes">>;
const campo = (
  grupo: string,
  field: string,
  artigo: "o" | "a",
  label: string,
  extra: Extra = {},
): CampoDeCondicao => ({ field, label, artigo, grupo, tipo: "texto", ...extra });
const lista = (itens: Opcao[]): Extra => ({ tipo: "lista", opcoes: itens });

const TIPO_DO_PERSONALIZADO = {
  text: "texto",
  number: "numero",
  date: "data",
  boolean: "logico",
  select: "lista",
} as const;

export function campoPersonalizado(definicao: CustomFieldDefinitionDto): CampoDeCondicao {
  const tipo = TIPO_DO_PERSONALIZADO[definicao.fieldType];
  return {
    field: `custom:${definicao.id}`,
    label: definicao.label,
    artigo: "o",
    grupo: "Campos personalizados",
    tipo,
    opcoes:
      tipo === "logico" ? SIM_NAO : definicao.options.map((o) => ({ value: o.id, label: o.label })),
  };
}

/**
 * Só o que o servidor põe no retrato do registro (`AUTOMATION_NATIVE_FIELDS` na API). Etapa e
 * situação do negócio só existem no retrato do gatilho "mudar de etapa".
 */
export function camposDaRegra(
  entidade: CustomFieldEntityType,
  gatilho: AutomationTriggerType,
  listas: ListasDaRegra,
  personalizados: CustomFieldDefinitionDto[],
): CampoDeCondicao[] {
  const responsavel = campo("Pessoas", "owner_user_id", "o", "Responsável", lista(listas.pessoas));
  const variosFunis = listas.funis.length > 1;
  const etapas = listas.funis.flatMap((funil) =>
    funil.stages.map((etapa) => ({
      value: etapa.id,
      label: variosFunis ? `${etapa.name} (${funil.name})` : etapa.name,
    })),
  );
  const nativos: Record<CustomFieldEntityType, () => CampoDeCondicao[]> = {
    company: () => [
      campo("Empresa", "name", "o", "Nome"),
      campo("Empresa", "type", "o", "Tipo", lista(opcoes(TIPO_DE_EMPRESA_LABEL))),
      campo("Empresa", "segment", "o", "Segmento"),
      campo("Empresa", "sector", "o", "Setor"),
      campo("Empresa", "potential", "o", "Potencial", lista(NIVEL_MASCULINO)),
      campo("Empresa", "origin", "a", "Origem"),
      campo("Empresa", "relationship_status", "o", "Relacionamento"),
      campo("Empresa", "is_strategic", "a", "Conta estratégica", {
        tipo: "logico",
        opcoes: SIM_NAO,
      }),
      responsavel,
      campo("Empresa", "domain", "o", "Domínio"),
      campo("Empresa", "tax_id", "o", "CNPJ"),
    ],
    person: () => [
      campo("Pessoa", "name", "o", "Nome"),
      campo("Pessoa", "title", "o", "Cargo"),
      campo("Pessoa", "department", "o", "Departamento"),
      campo("Pessoa", "influence", "a", "Influência", lista(NIVEL_FEMININO)),
      campo("Pessoa", "decision_role", "o", "Papel de decisão", lista(opcoes(DECISION_ROLE_LABEL))),
      responsavel,
      campo(
        "Pessoa",
        "status",
        "a",
        "Situação",
        lista(opcoes({ ativo: "Ativo", inativo: "Inativo" })),
      ),
    ],
    lead: () => [
      campo("Lead", "contact_name", "o", "Contato"),
      campo("Lead", "origin", "a", "Origem", lista(ORIGEM_DE_LEAD)),
      campo("Lead", "channel_handle", "o", "Canal"),
      responsavel,
      campo("Lead", "status", "o", "Status", lista(STATUS_DE_LEAD)),
    ],
    opportunity: () => [
      campo("Negócio", "name", "o", "Nome"),
      ...(gatilho === "mudanca_etapa" || gatilho === "chegar_data"
        ? [
            campo("Negócio", "stage_id", "a", "Etapa", lista(etapas)),
            campo(
              "Negócio",
              "status",
              "a",
              "Situação",
              lista(opcoes({ aberta: "Aberta", ganha: "Ganha", perdida: "Perdida" })),
            ),
          ]
        : []),
      campo(
        "Negócio",
        "vertical_id",
        "a",
        "Vertical",
        lista(listas.verticais.map((v) => ({ value: v.id, label: v.name }))),
      ),
      campo(
        "Negócio",
        "subvertical_id",
        "a",
        "Subvertical",
        lista(
          listas.verticais.flatMap((v) =>
            v.subverticals.map((s) => ({ value: s.id, label: `${s.name} (${v.name})` })),
          ),
        ),
      ),
      campo("Negócio", "deal_type", "o", "Tipo de negócio", lista(opcoes(DEAL_TYPE_LABEL))),
      campo(
        "Negócio",
        "origin",
        "a",
        "Origem",
        lista(
          OPPORTUNITY_ORIGINS.map((value) => ({
            value,
            label: ORIGEM_DE_LEAD.find((o) => o.value === value)?.label ?? textoLegivel(value),
          })),
        ),
      ),
      responsavel,
      campo("Pessoas", "presales_user_id", "o", "Pré-vendas", lista(listas.pessoas)),
      campo("Datas", "expected_close_date", "o", "Fechamento previsto", { tipo: "data" }),
      campo("Datas", "next_action_date", "a", "Próxima ação", { tipo: "data" }),
      campo("Datas", "deadline", "o", "Prazo final", { tipo: "data" }),
      campo("Valores", "value", "o", "Valor", { tipo: "dinheiro" }),
      campo("Valores", "probability", "a", "Probabilidade", { tipo: "percentual" }),
      campo(
        "Valores",
        "currency",
        "a",
        "Moeda",
        lista(opcoes({ BRL: "Real (BRL)", USD: "Dólar (USD)", EUR: "Euro (EUR)" })),
      ),
    ],
  };
  return [...nativos[entidade](), ...personalizados.map(campoPersonalizado)];
}

/* ---- valores e frase ---- */

export function formatarDinheiro(valor: string): string {
  const numero = lerNumero(valor);
  if (valor === "" || !Number.isFinite(numero)) return valor;
  return numero.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function valorPorExtenso(campoDaCondicao: CampoDeCondicao, valor: string): string {
  if (valor === "") return "…";
  if (campoDaCondicao.tipo === "lista" || campoDaCondicao.tipo === "logico") {
    return campoDaCondicao.opcoes?.find((o) => o.value === valor)?.label ?? "um item fora da lista";
  }
  if (campoDaCondicao.tipo === "dinheiro") return formatarDinheiro(valor);
  if (campoDaCondicao.tipo === "percentual") return `${valor.replace(".", ",")}%`;
  if (campoDaCondicao.tipo === "data") return valor.split("-").reverse().join("/");
  if (campoDaCondicao.tipo === "numero") return valor.replace(".", ",");
  return `“${valor}”`;
}

/** "a vertical", "o valor", "o campo Porte". */
function nomeNaFrase(c: CampoDeCondicao): string {
  if (c.field.startsWith("custom:")) return `o campo ${c.label}`;
  return `${c.artigo} ${/^[A-Z]{2}/.test(c.label) ? c.label : c.label.toLowerCase()}`;
}

function dataQueAndaNaFrase(op: string, valor: string): string | null {
  if (op === "today") return "for hoje";
  if (op === "this_week") return "cair nesta semana";
  if (op === "this_month") return "cair neste mês";
  if (!pedeDias(op)) return null;
  const dias = `${valor || "…"} ${valor === "1" ? "dia" : "dias"}`;
  return op === "next_days" ? `estiver nos próximos ${dias}` : `for de há mais de ${dias}`;
}

function clausulaNaFrase(no: No, campos: CampoDeCondicao[]): string {
  if (no.tipo === "grupo") {
    const dentro = grupoNaFrase(no, campos) || "…";
    return `(${dentro})`;
  }
  const c = campos.find((x) => x.field === no.field);
  if (!c) return "…";
  const nome = nomeNaFrase(c);
  if (no.op === "is_null") return `${nome} estiver sem valor`;
  if (no.op === "is_not_null") return `${nome} tiver algum valor`;
  const anda = dataQueAndaNaFrase(no.op, no.value);
  if (anda) return `${nome} ${anda}`;
  const v = valorPorExtenso(c, no.value);
  const data = c.tipo === "data";
  const verbo: Record<string, string> = {
    eq: data ? `for o dia ${v}` : `for ${v}`,
    neq: data ? `não for o dia ${v}` : `não for ${v}`,
    contains: `contiver ${v}`,
    gt: data ? `for depois de ${v}` : `for maior que ${v}`,
    gte: data ? `for a partir de ${v}` : `for ${v} ou mais`,
    lt: data ? `for antes de ${v}` : `for menor que ${v}`,
    lte: data ? `for até ${v}` : `for ${v} ou menos`,
  };
  return `${nome} ${verbo[no.op] ?? "…"}`;
}

export function grupoNaFrase(grupo: Grupo, campos: CampoDeCondicao[]): string {
  return grupo.filhos
    .map((no) => clausulaNaFrase(no, campos))
    .join(grupo.combinador === "all" ? " e " : " ou ");
}

/** Artigo do nome que a pessoa deu ao campo de data ("a Renovação", "o Vencimento"). */
const artigoDe = (rotulo: string): "o" | "a" =>
  /(a|ção|são|dade|gem)$/i.test(rotulo.trim().split(/\s+/)[0] ?? "") ? "a" : "o";

/** `dias` negativo = antes; positivo = depois. */
function dataQueChegaNaFrase(data: CampoDeCondicao | undefined, dias: number | null): string {
  const personalizado = data?.field.startsWith("custom:") ?? false;
  const artigo = data ? (personalizado ? artigoDe(data.label) : data.artigo) : "a";
  const nome = data ? (personalizado ? data.label : data.label.toLowerCase()) : "data";
  if (dias === 0) return `Quando chegar o dia d${artigo} ${nome}`;
  const n = dias === null ? "…" : String(Math.abs(dias));
  const um = n === "1";
  if (dias !== null && dias > 0) {
    const passados = um ? "passar 1 dia" : "passarem " + n + " dias";
    return `Quando ${passados} d${artigo} ${nome}`;
  }
  const faltam = um ? "faltar 1 dia" : "faltarem " + n + " dias";
  return `Quando ${faltam} para ${artigo} ${nome}`;
}

export function quandoNaFrase(
  entidade: CustomFieldEntityType,
  gatilho: AutomationTriggerType,
  campoDoGatilho: CampoDeCondicao | undefined,
  dias: number | null = null,
): string {
  if (gatilho === "chegar_data") return dataQueChegaNaFrase(campoDoGatilho, dias);
  const { um, cadastrado } = UM[entidade];
  if (gatilho === "registro_criado") return `Quando ${um} for ${cadastrado}`;
  if (gatilho === "mudanca_etapa") return `Quando ${um} mudar de etapa`;
  return `Quando ${campoDoGatilho ? nomeNaFrase(campoDoGatilho) : "um campo"} de ${um} mudar`;
}

export function fraseDaRegra(partes: { quando: string; se: string | null; entao: string }): string {
  const se = partes.se ? `se ${partes.se}, ` : "";
  // ação ainda sem texto termina em "…": não se soma o ponto
  const ponto = partes.entao.endsWith("…") ? "" : ".";
  return `${partes.quando}, ${se}${partes.entao}${ponto}`;
}

/* ---- ação ---- */

export interface AcaoForm {
  actionType: AutomationActionType;
  taskTitle: string;
  taskDescription: string;
  taskPriority: string;
  notifyTarget: "fixed" | "org_admins";
  notifyUserId: string;
  notifyTitle: string;
  notifyBody: string;
  notifyRoute: string;
  notifyKind: string;
  fieldDefinitionId: string;
  fieldValue: string;
  emailTo: string;
  emailSubject: string;
  emailBody: string;
  webhookUrl: string;
  webhookSecret: string;
}

export const ACAO_VAZIA: AcaoForm = {
  actionType: "criar_tarefa",
  taskTitle: "",
  taskDescription: "",
  taskPriority: "media",
  notifyTarget: "org_admins",
  notifyUserId: "",
  notifyTitle: "",
  notifyBody: "",
  notifyRoute: "",
  notifyKind: "",
  fieldDefinitionId: "",
  fieldValue: "",
  emailTo: "",
  emailSubject: "",
  emailBody: "",
  webhookUrl: "",
  webhookSecret: "",
};

const texto = (valor: unknown): string => (typeof valor === "string" ? valor : "");

const VALORES_GRAVADOS = [
  "valueText",
  "valueNumber",
  "valueDate",
  "valueBoolean",
  "valueOptionId",
] as const;

export function lerAcao(
  actionType: AutomationActionType,
  payload: Record<string, unknown>,
): AcaoForm {
  const base = { ...ACAO_VAZIA, actionType };
  switch (actionType) {
    case "criar_tarefa":
      return {
        ...base,
        taskTitle: texto(payload.title),
        taskDescription: texto(payload.description),
        taskPriority: texto(payload.priority) || "media",
      };
    case "notificar":
      return {
        ...base,
        notifyTarget: payload.target === "fixed" ? "fixed" : "org_admins",
        notifyUserId: texto(payload.userId),
        notifyTitle: texto(payload.title),
        notifyBody: texto(payload.body),
        notifyRoute: texto(payload.route),
        notifyKind: texto(payload.kind),
      };
    case "preencher_campo": {
      const gravado = VALORES_GRAVADOS.map((chave) => payload[chave]).find(
        (v) => v !== null && v !== undefined,
      );
      const valor = typeof gravado === "number" ? escreverNumero(gravado) : String(gravado ?? "");
      return {
        ...base,
        fieldDefinitionId: texto(payload.fieldDefinitionId),
        fieldValue: payload.valueDate ? valor.slice(0, 10) : valor,
      };
    }
    case "enviar_email":
      return {
        ...base,
        emailTo: texto(payload.to),
        emailSubject: texto(payload.subject),
        emailBody: texto(payload.body),
      };
    case "chamar_webhook":
      return { ...base, webhookUrl: texto(payload.url) };
  }
}

export function gravarAcao(
  acao: AcaoForm,
  campoAlvo: CampoDeCondicao | undefined,
): Record<string, unknown> {
  switch (acao.actionType) {
    case "criar_tarefa":
      return {
        title: acao.taskTitle,
        description: acao.taskDescription || null,
        priority: acao.taskPriority,
      };
    case "notificar":
      return {
        target: acao.notifyTarget,
        userId: acao.notifyTarget === "fixed" ? acao.notifyUserId : null,
        title: acao.notifyTitle,
        body: acao.notifyBody || null,
        route: acao.notifyRoute,
        ...(acao.notifyKind ? { kind: acao.notifyKind } : {}),
      };
    case "preencher_campo": {
      let value: string | number | boolean | null = acao.fieldValue;
      if (value === "") value = null;
      else if (campoAlvo && tipoGravado(campoAlvo.tipo, "eq") === "number")
        value = lerNumero(acao.fieldValue);
      else if (campoAlvo?.tipo === "logico") value = acao.fieldValue === "true";
      return { fieldDefinitionId: acao.fieldDefinitionId, value };
    }
    case "enviar_email":
      return { to: acao.emailTo, subject: acao.emailSubject, body: acao.emailBody };
    case "chamar_webhook":
      return {
        url: acao.webhookUrl,
        ...(acao.webhookSecret ? { secret: acao.webhookSecret } : {}),
      };
  }
}

export interface Pendencia {
  /** `id` do controle na tela. */
  campo: string;
  texto: string;
}

/** Conferência de tela; quem decide é o servidor (`isEmail`). */
function pareceEmail(valor: string): boolean {
  const [usuario, dominio, resto] = valor.split("@");
  if (!usuario || !dominio || resto !== undefined || /\s/.test(valor)) return false;
  const partes = dominio.split(".");
  return partes.length > 1 && partes.every(Boolean);
}

/** O que falta na ação, cada item preso ao campo da tela (o aviso aparece ao sair dele). */
export function faltasDaAcao(
  acao: AcaoForm,
  segredoDefinido: boolean,
  campoAlvo?: CampoDeCondicao,
): Pendencia[] {
  const falta = (campo: string, vazio: boolean, texto: string): Pendencia[] =>
    vazio ? [{ campo, texto }] : [];
  const vazio = (v: string) => v.trim() === "";
  switch (acao.actionType) {
    case "criar_tarefa":
      return falta("auto-task-title", vazio(acao.taskTitle), "Escreva o título da tarefa.");
    case "notificar":
      return [
        ...falta(
          "auto-notify-user",
          acao.notifyTarget === "fixed" && !acao.notifyUserId,
          "Escolha quem será avisado.",
        ),
        ...falta("auto-notify-title", vazio(acao.notifyTitle), "Escreva o título do aviso."),
        ...falta("auto-notify-route", vazio(acao.notifyRoute), "Escolha a tela que o aviso abre."),
      ];
    case "preencher_campo":
      return [
        ...falta("auto-field-id", !acao.fieldDefinitionId, "Escolha o campo a preencher."),
        ...falta(
          "auto-field-value",
          campoAlvo?.tipo === "numero" && avisoDoNumero(acao.fieldValue) !== null,
          "O valor a gravar precisa ser um número, como 1.234,56.",
        ),
      ];
    case "enviar_email":
      return [
        ...falta("auto-email-to", !pareceEmail(acao.emailTo), "Informe um e-mail válido."),
        ...falta("auto-email-subject", vazio(acao.emailSubject), "Escreva o assunto."),
        ...falta("auto-email-body", vazio(acao.emailBody), "Escreva o corpo do e-mail."),
      ];
    case "chamar_webhook":
      return [
        ...falta(
          "auto-webhook-url",
          !/^https?:\/\/\S+$/.test(acao.webhookUrl),
          "Informe o endereço com http:// ou https://.",
        ),
        ...falta(
          "auto-webhook-secret",
          !segredoDefinido && vazio(acao.webhookSecret),
          "Informe o segredo de assinatura.",
        ),
      ];
  }
}

export function acaoNaFrase(
  acao: AcaoForm,
  campoAlvo: CampoDeCondicao | undefined,
  pessoas: Opcao[],
): string {
  switch (acao.actionType) {
    case "criar_tarefa":
      return `criar a tarefa ${legivel(acao.taskTitle).trim() || "…"}`;
    case "notificar": {
      const quem =
        acao.notifyTarget === "org_admins"
          ? "os administradores"
          : (pessoas.find((p) => p.value === acao.notifyUserId)?.label ?? "…");
      return `avisar ${quem}: ${acao.notifyTitle.trim() || "…"}`;
    }
    case "preencher_campo":
      if (!campoAlvo) return "preencher o campo …";
      return acao.fieldValue
        ? `preencher o campo ${campoAlvo.label} com ${valorPorExtenso(campoAlvo, acao.fieldValue)}`
        : `limpar o campo ${campoAlvo.label}`;
    case "enviar_email":
      return `enviar o e-mail “${acao.emailSubject.trim() || "…"}” para ${acao.emailTo.trim() || "…"}`;
    case "chamar_webhook":
      return `chamar o endereço ${acao.webhookUrl.trim() || "…"}`;
  }
}

/** Valor atual de um registro, como veio do teste, na forma que se lê. */
export function valorDoRegistro(
  c: CampoDeCondicao,
  valor: unknown,
  operador: string,
): string | null {
  if (!pedeValor(operador) && valor === null) return null;
  if (valor === null || valor === undefined || valor === "") return "sem valor";
  return valorPorExtenso(c, String(valor));
}

/* ---- modelos ---- */

export interface Modelo {
  id: string;
  titulo: string;
  entityType: CustomFieldEntityType;
  triggerType: AutomationTriggerType;
  triggerField?: string;
  triggerDays?: number;
  /** Campo de data que o modelo escolhe sozinho, se a organização tiver um com esse nome. */
  campoSugerido?: RegExp;
  condition: Record<string, unknown> | null;
  actionType: AutomationActionType;
  actionPayload: Record<string, unknown>;
}

export const MODELOS: Modelo[] = [
  {
    id: "visita",
    titulo: "Negócio avançou e está provável: preparar a visita",
    entityType: "opportunity",
    triggerType: "mudanca_etapa",
    condition: { field: "probability", op: "gte", value: 60 },
    actionType: "criar_tarefa",
    actionPayload: { title: "Preparar a visita técnica", priority: "alta" },
  },
  {
    id: "negocio-grande",
    titulo: "Negócio grande cadastrado: avisar os administradores",
    entityType: "opportunity",
    triggerType: "registro_criado",
    condition: { field: "value", op: "gte", value: 100000 },
    actionType: "notificar",
    actionPayload: {
      target: "org_admins",
      title: "Negócio grande cadastrado",
      route: "/app/opportunities",
    },
  },
  {
    id: "lead-novo",
    titulo: "Lead novo: fazer o primeiro contato",
    entityType: "lead",
    triggerType: "registro_criado",
    condition: null,
    actionType: "criar_tarefa",
    actionPayload: { title: "Fazer o primeiro contato", priority: "alta" },
  },
  {
    id: "renovacao",
    titulo: "Renovação chegando",
    entityType: "opportunity",
    triggerType: "chegar_data",
    triggerDays: -30,
    campoSugerido: /renova/i,
    condition: null,
    actionType: "criar_tarefa",
    actionPayload: { title: "Tratar a renovação com \uE000empresa\uE001", priority: "alta" },
  },
  {
    id: "conta-estrategica",
    titulo: "Empresa virou conta estratégica: planejar a conta",
    entityType: "company",
    triggerType: "mudanca_campo",
    triggerField: "is_strategic",
    condition: { field: "is_strategic", op: "eq", value: true },
    actionType: "criar_tarefa",
    actionPayload: { title: "Montar o plano da conta", priority: "media" },
  },
];
