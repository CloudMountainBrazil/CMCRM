import { useState, type FocusEvent } from "react";
import { Filter, Play, Zap } from "lucide-react";
import { ApiError } from "../../../api/client.js";
import {
  AUTOMATION_TRIGGER_TYPES,
  createAutomationRule,
  updateAutomationRule,
  type AutomationRuleDto,
  type AutomationSimulationDto,
  type AutomationSimulationNode,
  type AutomationTriggerType,
} from "../../../api/automations.js";
import {
  CUSTOM_FIELD_ENTITY_TYPES,
  type CustomFieldEntityType,
} from "../../../api/custom-fields.js";
import { listPipelines } from "../../../api/pipelines.js";
import { listUsers } from "../../../api/users-teams.js";
import { listVerticals } from "../../../api/verticals.js";
import { condicaoEmFrase } from "../../../shared/condicao.js";
import {
  faltasDaCondicao,
  gravarCondicao,
  lerCondicao,
  novoGrupo,
  type CampoDeCondicao,
  type Grupo,
} from "../../../shared/condicaoCampos.js";
import { useCustomFieldDefinitions } from "../../../shared/CustomFieldsSection.js";
import { Acoes } from "../../../shared/Formulario.js";
import { InlineError } from "../../../shared/InlineError.js";
import {
  ACAO_VAZIA,
  acaoNaFrase,
  campoPersonalizado,
  camposDaRegra,
  ENTIDADE_LABEL,
  faltasDaAcao,
  fraseDaRegra,
  GATILHO_LABEL,
  gravarAcao,
  grupoNaFrase,
  lerAcao,
  MODELOS,
  quandoNaFrase,
  type AcaoForm,
  type ListasDaRegra,
  type Modelo,
  type Pendencia,
} from "../../../shared/regra.js";
import { useAsyncData } from "../../../shared/useAsyncData.js";
import { Button, Checkbox, Dialog, Field, Input, Select, SkeletonStack } from "../ui.js";
import { Bloco, Falta } from "./Blocos.js";
import { BlocoAcao } from "./BlocoAcao.js";
import { Condicoes, type Resultados } from "./Condicoes.js";
import { TesteDaRegra } from "./TesteDaRegra.js";

interface Rascunho {
  name: string;
  entityType: CustomFieldEntityType;
  triggerType: AutomationTriggerType;
  triggerField: string;
  condicaoOriginal: Record<string, unknown> | null;
  /** `null` = ninguém mexeu nos blocos: a condição gravada não é reenviada nem reescrita. */
  condicaoEditada: Grupo | null;
  acao: AcaoForm;
  enabled: boolean;
}

function rascunhoDe(regra: AutomationRuleDto | null, entidade: CustomFieldEntityType): Rascunho {
  if (!regra) {
    return {
      name: "",
      entityType: entidade,
      triggerType: "registro_criado",
      triggerField: "",
      condicaoOriginal: null,
      condicaoEditada: null,
      acao: ACAO_VAZIA,
      enabled: true,
    };
  }
  return {
    name: regra.name,
    entityType: regra.entityType,
    triggerType: regra.triggerType,
    triggerField: regra.triggerField ?? "",
    condicaoOriginal: regra.condition,
    condicaoEditada: null,
    acao: lerAcao(regra.actionType, regra.actionPayload),
    enabled: regra.enabled,
  };
}

function doModelo(modelo: Modelo): Rascunho {
  return {
    name: modelo.titulo,
    entityType: modelo.entityType,
    triggerType: modelo.triggerType,
    triggerField: modelo.triggerField ?? "",
    condicaoOriginal: modelo.condition,
    condicaoEditada: null,
    acao: lerAcao(modelo.actionType, modelo.actionPayload),
    enabled: true,
  };
}

/** Casa a árvore devolvida pelo teste com os blocos da tela. */
function porBloco(raiz: Grupo, no: AutomationSimulationNode): Resultados {
  const saida: Resultados = {};
  const andar = (grupo: Grupo, filhos: AutomationSimulationNode[]) =>
    grupo.filhos.forEach((bloco, i) => {
      const r = filhos[i];
      if (!r) return;
      saida[bloco.id] = { passou: r.passou, valor: r.valor };
      if (bloco.tipo === "grupo") andar(bloco, r.filhos ?? []);
    });
  // uma condição só é gravada sem grupo em volta
  andar(raiz, no.filhos ?? [no]);
  return saida;
}

/** Depois que a pessoa começa a montar, os modelos se recolhem num botão. */
function Modelos({
  comecou,
  onEscolher,
}: {
  comecou: boolean;
  onEscolher: (modelo: Modelo) => void;
}) {
  const [reaberto, setReaberto] = useState(false);
  if (comecou && !reaberto) {
    return (
      <div data-largura="inteiro">
        <Button variant="secondary" aria-expanded={false} onClick={() => setReaberto(true)}>
          Ver modelos prontos
        </Button>
      </div>
    );
  }
  return (
    <div data-largura="inteiro" className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-text">Comece por um modelo</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {MODELOS.map((modelo) => (
          <button
            key={modelo.id}
            type="button"
            className="min-h-11 rounded-lg border border-border-strong bg-surface px-3 py-2 text-left text-xs text-text hover:bg-mist"
            onClick={() => {
              setReaberto(false);
              onEscolher(modelo);
            }}
          >
            {modelo.titulo}
          </button>
        ))}
      </div>
      <p className="type-aux text-text-muted">
        {comecou
          ? "Escolher um modelo substitui o que você montou."
          : "Ou monte a sua nos blocos abaixo."}
      </p>
    </div>
  );
}

function BlocoQuando({
  rascunho: r,
  travado,
  campos,
  mostrarFalta,
  onRecomecar,
  onMudar,
}: {
  rascunho: Rascunho;
  travado: boolean;
  campos: CampoDeCondicao[];
  mostrarFalta: boolean;
  onRecomecar: (parte: Partial<Rascunho>) => void;
  onMudar: (parte: Partial<Rascunho>) => void;
}) {
  return (
    <Bloco tom="quando" titulo="Quando" icone={Zap} ligado={false}>
      <div className="formulario-grade">
        {travado ? (
          <p data-largura="inteiro" className="type-aux font-semibold text-text">
            {ENTIDADE_LABEL[r.entityType]} {GATILHO_LABEL[r.triggerType]}
          </p>
        ) : (
          <>
            <Field label="Registro" htmlFor="auto-entity" largura="metade">
              <Select
                id="auto-entity"
                value={r.entityType}
                onValueChange={(v) =>
                  onRecomecar({
                    entityType: v as CustomFieldEntityType,
                    triggerType:
                      r.triggerType === "mudanca_etapa" && v !== "opportunity"
                        ? "registro_criado"
                        : r.triggerType,
                    triggerField: "",
                    acao: { ...r.acao, fieldDefinitionId: "", fieldValue: "" },
                  })
                }
                options={CUSTOM_FIELD_ENTITY_TYPES.map((v) => ({
                  value: v,
                  label: ENTIDADE_LABEL[v],
                }))}
              />
            </Field>
            <Field label="Acontecimento" htmlFor="auto-trigger" largura="metade">
              <Select
                id="auto-trigger"
                value={r.triggerType}
                onValueChange={(v) => onRecomecar({ triggerType: v as AutomationTriggerType })}
                options={AUTOMATION_TRIGGER_TYPES.filter(
                  (t) => t !== "mudanca_etapa" || r.entityType === "opportunity",
                ).map((v) => ({ value: v, label: GATILHO_LABEL[v] }))}
              />
            </Field>
          </>
        )}
        {r.triggerType === "mudanca_campo" ? (
          <Field label="Qual campo" htmlFor="auto-trigger-field" largura="metade">
            <Select
              id="auto-trigger-field"
              value={r.triggerField}
              onValueChange={(triggerField) => onMudar({ triggerField })}
              options={campos.map((c) => ({ value: c.field, label: c.label }))}
            />
          </Field>
        ) : null}
      </div>
      {mostrarFalta && r.triggerType === "mudanca_campo" && !r.triggerField ? (
        <Falta>Escolha o campo.</Falta>
      ) : null}
    </Bloco>
  );
}

function BlocoSe({
  lida,
  porExtenso,
  campos,
  resultados,
  mostrarFalta,
  onChange,
}: {
  lida: Grupo | null;
  porExtenso: string | null;
  campos: CampoDeCondicao[];
  resultados: Resultados | null;
  mostrarFalta: (id: string) => boolean;
  onChange: (raiz: Grupo) => void;
}) {
  return (
    <Bloco tom="se" titulo="Se" icone={Filter}>
      {lida ? (
        <>
          {lida.filhos.length === 0 ? (
            <p className="type-aux text-text-muted">Sem condição: a regra vale sempre.</p>
          ) : null}
          <Condicoes
            raiz={lida}
            campos={campos}
            resultados={resultados}
            mostrarFalta={mostrarFalta}
            onChange={onChange}
          />
        </>
      ) : (
        <div className="flex flex-col items-start gap-2">
          <p className="type-aux text-text" data-testid="auto-condition-frase">
            {porExtenso
              ? `A regra vale quando ${porExtenso}.`
              : "A condição gravada usa um formato que os blocos não mostram."}
          </p>
          <p className="type-aux text-text-muted">
            Esta condição não cabe nos blocos. Ela fica como está ao salvar.
          </p>
          <Button variant="secondary" onClick={() => onChange(novoGrupo())}>
            Substituir por blocos
          </Button>
        </div>
      )}
    </Bloco>
  );
}

/** A condição na tela: os blocos (`lida`), o que falta neles e o que iria para o servidor. */
function lerSe(r: Rascunho, campos: CampoDeCondicao[]) {
  const lida = r.condicaoEditada ?? lerCondicao(r.condicaoOriginal, campos);
  if (!lida) {
    const porExtenso = condicaoEmFrase(
      r.condicaoOriginal,
      (field) => campos.find((c) => c.field === field)?.label ?? "um campo que não existe mais",
      (field, valor) =>
        campos.find((c) => c.field === field)?.opcoes?.find((o) => o.value === valor)?.label,
    );
    return { lida, faltas: [] as string[], condicao: r.condicaoOriginal, porExtenso };
  }
  const faltas = faltasDaCondicao(lida, campos);
  const condicao = faltas.length === 0 ? gravarCondicao(lida, campos) : null;
  return { lida, faltas, condicao, porExtenso: null };
}

/** Campos e blocos que a pessoa já deixou: é neles que o aviso pode aparecer. */
function useSaidas() {
  const [saidos, setSaidos] = useState<ReadonlySet<string>>(new Set());
  function aoSair(e: FocusEvent<HTMLElement>) {
    const para = e.relatedTarget;
    // lista suspensa aberta é o mesmo campo
    if (para?.closest("[data-radix-popper-content-wrapper]")) return;
    const deixados: string[] = [];
    if (e.target.id && e.target !== para) deixados.push(e.target.id);
    for (let el: Element | null = e.target; el; el = el.parentElement) {
      const bloco = el.getAttribute("data-bloco");
      if (bloco && !el.contains(para)) deixados.push(bloco);
    }
    if (deixados.some((id) => !saidos.has(id))) {
      setSaidos((atual) => new Set([...atual, ...deixados]));
    }
  }
  return { saidos, aoSair };
}

function faltasDaRegra(r: Rascunho, faltasSe: string[], acao: Pendencia[]): string[] {
  const semCampo = r.triggerType === "mudanca_campo" && !r.triggerField;
  return [
    ...(r.name.trim() ? [] : ["Dê um nome à regra."]),
    ...(semCampo ? ["Escolha o campo do QUANDO."] : []),
    ...faltasSe,
    ...acao.map((f) => f.texto),
  ];
}

async function gravar(
  r: Rascunho,
  editando: AutomationRuleDto | null,
  condicao: Record<string, unknown> | null,
  actionPayload: Record<string, unknown>,
) {
  const triggerField = r.triggerType === "mudanca_campo" ? r.triggerField : undefined;
  if (editando) {
    await updateAutomationRule(editando.id, {
      name: r.name,
      triggerField,
      ...(r.condicaoEditada ? { condition: condicao } : {}),
      actionPayload,
      enabled: r.enabled,
    });
    return;
  }
  await createAutomationRule({
    name: r.name,
    entityType: r.entityType,
    triggerType: r.triggerType,
    triggerField,
    condition: condicao ?? undefined,
    actionType: r.acao.actionType,
    actionPayload,
    enabled: r.enabled,
  });
}

function Formulario({
  editando,
  entidadeInicial,
  onSalvo,
}: {
  editando: AutomationRuleDto | null;
  entidadeInicial: CustomFieldEntityType;
  onSalvo: (entidade: CustomFieldEntityType) => void;
}) {
  const [r, setR] = useState<Rascunho>(() => rascunhoDe(editando, entidadeInicial));
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [teste, setTeste] = useState<{ chave: string; dto: AutomationSimulationDto } | null>(null);
  const [comecou, setComecou] = useState(false);
  const [tentou, setTentou] = useState(false);
  const { saidos, aoSair } = useSaidas();
  const personalizados = useCustomFieldDefinitions(r.entityType);
  const { data: listas, error: erroDasListas } = useAsyncData(async (): Promise<ListasDaRegra> => {
    const oportunidade = r.entityType === "opportunity";
    const [usuarios, funis, verticais] = await Promise.all([
      listUsers({ assignable: true }),
      oportunidade ? listPipelines() : [],
      oportunidade ? listVerticals() : [],
    ]);
    return { pessoas: usuarios.map((u) => ({ value: u.id, label: u.name })), funis, verticais };
  }, [r.entityType]);

  if (erroDasListas) {
    return <InlineError message="Não foi possível carregar as listas. Feche e tente de novo." />;
  }
  if (!listas || !personalizados) return <SkeletonStack />;

  const campos = camposDaRegra(r.entityType, r.triggerType, listas, personalizados);
  const camposDoGatilho = camposDaRegra(r.entityType, "mudanca_campo", listas, personalizados);
  const campoDoGatilho = camposDoGatilho.find((c) => c.field === r.triggerField);
  const { lida, faltas: faltasSe, condicao, porExtenso } = lerSe(r, campos);
  const definicaoAlvo = personalizados.find((d) => d.id === r.acao.fieldDefinitionId);
  const alvo = definicaoAlvo ? campoPersonalizado(definicaoAlvo) : undefined;
  const segredoDefinido = Boolean(editando?.actionPayload.secretConfigured);
  const daAcao = faltasDaAcao(r.acao, segredoDefinido);
  const faltas = faltasDaRegra(r, faltasSe, daAcao);
  const mostrar = (id: string) => tentou || saidos.has(id);

  const frase = fraseDaRegra({
    quando: quandoNaFrase(r.entityType, r.triggerType, campoDoGatilho),
    se: lida ? grupoNaFrase(lida, campos) || null : porExtenso,
    entao: acaoNaFrase(r.acao, alvo, listas.pessoas),
  });

  const tarefa =
    r.acao.actionType === "criar_tarefa"
      ? { taskTitle: r.acao.taskTitle, taskDescription: r.acao.taskDescription }
      : null;
  const chaveDoTeste = JSON.stringify([r.entityType, r.triggerType, condicao, tarefa]);
  const resultado = teste?.chave === chaveDoTeste ? teste.dto : null;
  const resultados = resultado?.condicao && lida ? porBloco(lida, resultado.condicao) : null;

  const mudar = (parte: Partial<Rascunho>) => {
    setComecou(true);
    setR((atual) => ({ ...atual, ...parte }));
  };
  /** Trocar o registro ou o gatilho muda o catálogo: a condição recomeça. */
  const recomecar = (parte: Partial<Rascunho>) =>
    mudar({ ...parte, condicaoOriginal: null, condicaoEditada: null });

  async function salvar() {
    if (faltas.length > 0) {
      setTentou(true);
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await gravar(r, editando, condicao, gravarAcao(r.acao, alvo));
      onSalvo(r.entityType);
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : "Não foi possível salvar a regra.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="formulario-grade" onBlur={aoSair}>
      {!editando ? (
        <Modelos
          comecou={comecou}
          onEscolher={(m) => {
            setComecou(true);
            setTentou(false);
            setR(doModelo(m));
          }}
        />
      ) : null}

      <Field label="Nome da regra" htmlFor="auto-name" largura="inteiro">
        <Input id="auto-name" value={r.name} onChange={(e) => mudar({ name: e.target.value })} />
      </Field>
      {mostrar("auto-name") && !r.name.trim() ? (
        <div data-largura="inteiro">
          <Falta>Dê um nome à regra.</Falta>
        </div>
      ) : null}

      <p
        data-largura="inteiro"
        data-testid="auto-frase"
        aria-live="polite"
        className="rounded-lg bg-mist px-3 py-2 text-sm leading-relaxed text-text"
      >
        {frase}
      </p>

      <BlocoQuando
        rascunho={r}
        travado={Boolean(editando)}
        campos={camposDoGatilho}
        mostrarFalta={mostrar("auto-trigger-field")}
        onRecomecar={recomecar}
        onMudar={mudar}
      />

      <BlocoSe
        lida={lida}
        porExtenso={porExtenso}
        campos={campos}
        resultados={resultados}
        mostrarFalta={mostrar}
        onChange={(condicaoEditada) => mudar({ condicaoEditada })}
      />

      <Bloco tom="entao" titulo="Então" icone={Play}>
        <BlocoAcao
          acao={r.acao}
          onChange={(parte) => {
            setComecou(true);
            setR((a) => ({ ...a, acao: { ...a.acao, ...parte } }));
          }}
          entidade={r.entityType}
          pendencias={daAcao.filter((f) => mostrar(f.campo)).map((f) => f.texto)}
          travado={Boolean(editando)}
          segredoDefinido={segredoDefinido}
          pessoas={listas.pessoas}
          personalizados={personalizados}
        />
      </Bloco>

      <TesteDaRegra
        entidade={r.entityType}
        gatilho={r.triggerType}
        condicao={condicao}
        impedido={faltasSe.length > 0}
        tarefa={tarefa}
        resultado={resultado}
        onResultado={(dto) => setTeste({ chave: chaveDoTeste, dto })}
      />

      <label data-largura="inteiro" className="flex items-center gap-2.5 max-md:min-h-11">
        <Checkbox
          id="automation-rule-enabled"
          checked={r.enabled}
          onChange={(e) => mudar({ enabled: e.target.checked })}
        />
        <span className="font-sans type-aux text-text">Regra ativa</span>
      </label>

      {tentou && faltas.length > 0 ? (
        <p role="alert" data-largura="inteiro" className="type-aux font-semibold text-danger">
          Para salvar, falta: {[...new Set(faltas)].join(" ")}
        </p>
      ) : null}
      {erro ? (
        <div data-largura="inteiro">
          <InlineError message={erro} />
        </div>
      ) : null}

      <Acoes rotulo="Salvar" enviando={salvando} onConfirmar={() => void salvar()} />
    </div>
  );
}

/** Criar e editar regra por blocos QUANDO / SE / ENTÃO. */
export function DialogoDaRegra({
  open,
  onOpenChange,
  editando,
  entidadeInicial,
  onSalvo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editando: AutomationRuleDto | null;
  entidadeInicial: CustomFieldEntityType;
  onSalvo: (entidade: CustomFieldEntityType) => void;
}) {
  return (
    <Dialog
      title={editando ? "Editar regra de automação" : "Nova regra de automação"}
      open={open}
      onOpenChange={onOpenChange}
      tamanho="longo"
    >
      {open ? (
        <Formulario editando={editando} entidadeInicial={entidadeInicial} onSalvo={onSalvo} />
      ) : null}
    </Dialog>
  );
}
