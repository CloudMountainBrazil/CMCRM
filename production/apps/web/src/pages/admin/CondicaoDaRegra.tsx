import { useAsyncData } from "../../shared/useAsyncData.js";
import { useCustomFieldDefinitions } from "../../shared/CustomFieldsSection.js";
import { condicaoEmFrase } from "../../shared/condicao.js";
import {
  condicaoParaCampos,
  OPERADORES,
  pedeValor,
  type CampoDeCondicao,
  type CondicaoEmCampos,
  type LinhaDeCondicao,
  type Opcao,
} from "../../shared/condicaoCampos.js";
import type { CustomFieldEntityType, CustomFieldDefinitionDto } from "../../api/custom-fields.js";
import type { AutomationTriggerType } from "../../api/automations.js";
import { OPPORTUNITY_ORIGINS } from "../../api/opportunities.js";
import { DEAL_TYPE_LABEL, listPipelines, type PipelineDto } from "../../api/pipelines.js";
import { listUsers } from "../../api/users-teams.js";
import { listVerticals } from "../../api/verticals.js";
import { textoLegivel } from "../../shared/rotulos.js";
import { DECISION_ROLE_LABEL } from "../people/format.js";
import { Button, Field, Input, Select } from "./ui.js";

const opcoes = (mapa: Record<string, string>): Opcao[] =>
  Object.entries(mapa).map(([value, label]) => ({ value, label }));

const NIVEL_MASCULINO = opcoes({ alto: "Alto", medio: "Médio", baixo: "Baixo" });
const NIVEL_FEMININO = opcoes({ alta: "Alta", media: "Média", baixa: "Baixa" });
const TIPO_DE_EMPRESA = opcoes({
  prospect: "Prospect",
  cliente: "Cliente",
  parceiro: "Parceiro",
  distribuidor: "Distribuidor",
  integrador: "Integrador",
  fornecedor: "Fornecedor",
  concorrente: "Concorrente",
  "orgao-publico": "Órgão público",
  inativa: "Inativa",
});
const ORIGEM_DE_LEAD = opcoes({
  whatsapp: "WhatsApp",
  formulario: "Formulário",
  email: "E-mail",
  evento: "Evento",
  indicacao: "Indicação",
  importacao: "Importação",
  api: "API",
  integracao: "Integração",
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

interface ListasDaCondicao {
  pessoas: Opcao[];
  funis: PipelineDto[];
  verticais: Opcao[];
}

const texto = (field: string, label: string): CampoDeCondicao => ({ field, label, tipo: "texto" });
const lista = (field: string, label: string, itens: Opcao[]): CampoDeCondicao => ({
  field,
  label,
  tipo: "lista",
  opcoes: itens,
});

const TIPO_DO_PERSONALIZADO = {
  text: "texto",
  number: "numero",
  date: "data",
  boolean: "logico",
  select: "lista",
} as const;

/**
 * Só o que o servidor põe no retrato do registro (`*_AUTOMATION_NATIVE_FIELDS` na API). Etapa e
 * situação da oportunidade só existem no retrato do gatilho "Mudança de etapa".
 */
function camposDaCondicao(
  entidade: CustomFieldEntityType,
  gatilho: AutomationTriggerType,
  listas: ListasDaCondicao,
  personalizados: CustomFieldDefinitionDto[],
): CampoDeCondicao[] {
  const responsavel = lista("owner_user_id", "Responsável", listas.pessoas);
  const etapas = listas.funis.flatMap((funil) =>
    funil.stages.map((etapa) => ({
      value: etapa.id,
      label: listas.funis.length > 1 ? `${etapa.name} (${funil.name})` : etapa.name,
    })),
  );
  const daMudancaDeEtapa = [
    lista("stage_id", "Etapa", etapas),
    lista("status", "Situação", opcoes({ aberta: "Aberta", ganha: "Ganha", perdida: "Perdida" })),
  ];
  const nativos: Record<CustomFieldEntityType, CampoDeCondicao[]> = {
    company: [
      texto("name", "Nome"),
      lista("type", "Tipo", TIPO_DE_EMPRESA),
      texto("segment", "Segmento"),
      texto("sector", "Setor"),
      lista("potential", "Potencial", NIVEL_MASCULINO),
      texto("origin", "Origem"),
      texto("relationship_status", "Relacionamento"),
      { field: "is_strategic", label: "Conta estratégica", tipo: "logico", opcoes: SIM_NAO },
      responsavel,
      texto("domain", "Domínio"),
      texto("tax_id", "CNPJ"),
    ],
    person: [
      texto("name", "Nome"),
      texto("title", "Cargo"),
      texto("department", "Departamento"),
      lista("influence", "Influência", NIVEL_FEMININO),
      lista("decision_role", "Papel de decisão", opcoes(DECISION_ROLE_LABEL)),
      responsavel,
      lista("status", "Situação", opcoes({ ativo: "Ativo", inativo: "Inativo" })),
    ],
    lead: [
      texto("contact_name", "Contato"),
      lista("origin", "Origem", ORIGEM_DE_LEAD),
      texto("channel_handle", "Canal"),
      responsavel,
      lista("status", "Status", STATUS_DE_LEAD),
    ],
    opportunity: [
      texto("name", "Nome"),
      ...(gatilho === "mudanca_etapa" ? daMudancaDeEtapa : []),
      lista("vertical_id", "Vertical", listas.verticais),
      responsavel,
      lista("presales_user_id", "Pré-vendas", listas.pessoas),
      lista(
        "origin",
        "Origem",
        OPPORTUNITY_ORIGINS.map((value) => ({
          value,
          label: ORIGEM_DE_LEAD.find((o) => o.value === value)?.label ?? textoLegivel(value),
        })),
      ),
      lista("deal_type", "Tipo de negócio", opcoes(DEAL_TYPE_LABEL)),
      { field: "probability", label: "Probabilidade (%)", tipo: "numero" },
      texto("currency", "Moeda"),
    ],
  };
  return [
    ...nativos[entidade],
    ...personalizados.map((definicao): CampoDeCondicao => {
      const tipo = TIPO_DO_PERSONALIZADO[definicao.fieldType];
      return {
        field: `custom:${definicao.id}`,
        label: definicao.label,
        tipo,
        opcoes:
          tipo === "logico"
            ? SIM_NAO
            : definicao.options.map((o) => ({ value: o.id, label: o.label })),
      };
    }),
  ];
}

const LINHA_NOVA: LinhaDeCondicao = { field: "", op: "eq", value: "", tipo: "texto" };

function Linha({
  numero,
  linha,
  campos,
  onChange,
  onRemover,
}: {
  numero: number;
  linha: LinhaDeCondicao;
  campos: CampoDeCondicao[];
  onChange: (linha: LinhaDeCondicao) => void;
  onRemover: () => void;
}) {
  const id = `auto-condicao-${numero}`;
  const itens = campos.find((c) => c.field === linha.field)?.opcoes ?? [];
  // valor gravado que saiu da lista (pessoa inativa, etapa desativada) continua selecionado
  const comAtual =
    linha.value && !itens.some((o) => o.value === linha.value)
      ? [...itens, { value: linha.value, label: "Valor atual (fora da lista)" }]
      : itens;
  return (
    <div data-largura="inteiro" className="formulario-grade items-end">
      <Field label={`Campo ${numero}`} htmlFor={`${id}-campo`} largura="curto">
        <Select
          id={`${id}-campo`}
          value={linha.field}
          onValueChange={(field) =>
            onChange({
              ...LINHA_NOVA,
              field,
              tipo: campos.find((c) => c.field === field)?.tipo ?? "texto",
            })
          }
          options={campos.map((c) => ({ value: c.field, label: c.label }))}
        />
      </Field>
      <Field label={`Operador ${numero}`} htmlFor={`${id}-operador`} largura="curto">
        <Select
          id={`${id}-operador`}
          value={linha.op}
          onValueChange={(op) => onChange({ ...linha, op })}
          options={OPERADORES[linha.tipo]}
        />
      </Field>
      {pedeValor(linha.op) ? (
        <Field label={`Valor ${numero}`} htmlFor={`${id}-valor`} largura="curto">
          {linha.tipo === "lista" || linha.tipo === "logico" ? (
            <Select
              id={`${id}-valor`}
              value={linha.value}
              onValueChange={(value) => onChange({ ...linha, value })}
              options={comAtual}
            />
          ) : (
            <Input
              id={`${id}-valor`}
              type={linha.tipo === "data" ? "date" : "text"}
              inputMode={linha.tipo === "numero" ? "decimal" : undefined}
              value={linha.value}
              onChange={(event) => onChange({ ...linha, value: event.target.value })}
            />
          )}
        </Field>
      ) : (
        <div data-largura="curto" />
      )}
      <div data-largura="curto" className="self-end">
        <Button variant="secondary" onClick={onRemover} aria-label={`Remover condição ${numero}`}>
          Remover
        </Button>
      </div>
    </div>
  );
}

/**
 * `editada === null` = ninguém mexeu: a condição gravada segue intacta no salvar. Quando ela não
 * cabe nos campos, aparece em texto e só é trocada se a pessoa pedir.
 */
export function CondicaoDaRegra({
  entidade,
  gatilho,
  original,
  editada,
  onChange,
}: {
  entidade: CustomFieldEntityType;
  gatilho: AutomationTriggerType;
  original: Record<string, unknown> | null;
  editada: CondicaoEmCampos | null;
  onChange: (condicao: CondicaoEmCampos) => void;
}) {
  const definicoes = useCustomFieldDefinitions(entidade);
  const { data: listas, error } = useAsyncData(async (): Promise<ListasDaCondicao> => {
    const oportunidade = entidade === "opportunity";
    const [usuarios, funis, verticais] = await Promise.all([
      listUsers({ assignable: true }),
      oportunidade ? listPipelines() : [],
      oportunidade ? listVerticals() : [],
    ]);
    return {
      pessoas: usuarios.map((u) => ({ value: u.id, label: u.name })),
      funis,
      verticais: verticais.map((v) => ({ value: v.id, label: v.name })),
    };
  }, [entidade]);

  const titulo = <h3 className="font-mono text-xs font-bold text-text">Condição (opcional)</h3>;
  if (error || !listas || !definicoes) {
    return (
      <div data-largura="inteiro" className="flex flex-col gap-1">
        {titulo}
        <p className="type-aux text-text-muted">
          {error
            ? "Não foi possível carregar as listas. A condição gravada não muda ao salvar."
            : "Carregando os campos…"}
        </p>
      </div>
    );
  }

  const campos = camposDaCondicao(entidade, gatilho, listas, definicoes);
  const emCampos = editada ?? condicaoParaCampos(original, campos);

  if (!emCampos) {
    const frase = condicaoEmFrase(
      original,
      (field) => campos.find((c) => c.field === field)?.label ?? textoLegivel(field),
      (field, valor) =>
        campos.find((c) => c.field === field)?.opcoes?.find((o) => o.value === valor)?.label,
    );
    return (
      <div data-largura="inteiro" className="flex flex-col items-start gap-2">
        {titulo}
        <p className="type-aux text-text" data-testid="auto-condition-frase">
          {frase ? `A regra dispara quando ${frase}.` : JSON.stringify(original)}
        </p>
        <p className="type-aux text-text-muted">
          Esta condição não cabe nos campos. Ela fica como está ao salvar.
        </p>
        <Button variant="secondary" onClick={() => onChange({ combinador: "all", linhas: [] })}>
          Substituir por campos
        </Button>
      </div>
    );
  }

  const { combinador, linhas } = emCampos;
  return (
    <div data-largura="inteiro" className="flex flex-col items-start gap-2">
      {titulo}
      {linhas.length === 0 ? (
        <p className="type-aux text-text-muted">Sem condição: a regra dispara sempre.</p>
      ) : null}
      {linhas.length > 1 ? (
        <Field label="Disparar quando valer" htmlFor="auto-condicao-combinador">
          <Select
            id="auto-condicao-combinador"
            value={combinador}
            onValueChange={(valor) =>
              onChange({ linhas, combinador: valor as CondicaoEmCampos["combinador"] })
            }
            options={[
              { value: "all", label: "Todas as condições" },
              { value: "any", label: "Qualquer uma" },
            ]}
          />
        </Field>
      ) : null}
      <div className="flex w-full flex-col gap-3">
        {linhas.map((linha, indice) => (
          <Linha
            key={indice}
            numero={indice + 1}
            linha={linha}
            campos={campos}
            onChange={(nova) =>
              onChange({ combinador, linhas: linhas.map((l, i) => (i === indice ? nova : l)) })
            }
            onRemover={() =>
              onChange({ combinador, linhas: linhas.filter((_, i) => i !== indice) })
            }
          />
        ))}
      </div>
      <Button
        variant="secondary"
        onClick={() => onChange({ combinador, linhas: [...linhas, LINHA_NOVA] })}
      >
        Adicionar condição
      </Button>
    </div>
  );
}
