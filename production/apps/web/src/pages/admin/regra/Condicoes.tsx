import { Fragment, type ReactNode } from "react";
import {
  closestCorners,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  CornerDownRight,
  CornerUpLeft,
  GripVertical,
  Plus,
  Trash2,
} from "lucide-react";
import {
  comOperador,
  duplicarNo,
  faltaNoBloco,
  moverNo,
  moverPara,
  novaCondicao,
  novoGrupo,
  OPERADORES,
  pedeDias,
  pedeValor,
  trocarNo,
  type CampoDeCondicao,
  type Condicao,
  type Grupo,
  type Movimento,
  type No,
} from "../../../shared/condicaoCampos.js";
import { valorDoRegistro } from "../../../shared/regra.js";
import { Button, Select } from "../ui.js";
import { Falta } from "./Blocos.js";
import { ListaDeCampos } from "./ListaDeCampos.js";
import { ValorDoCampo } from "./ValorDoCampo.js";

/** Resultado do teste por id de bloco. */
export type Resultados = Record<string, { passou: boolean; valor?: unknown }>;

interface Contexto {
  raiz: Grupo;
  campos: CampoDeCondicao[];
  resultados: Resultados | null;
  /** O aviso em vermelho só depois de sair do bloco ou de tentar salvar. */
  mostrarFalta: (id: string) => boolean;
  onChange: (raiz: Grupo) => void;
}

const colisao: CollisionDetection = (args) => {
  const sob = pointerWithin(args);
  return sob.length > 0 ? sob : closestCorners(args);
};

const BOTAO_DE_BLOCO =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-muted hover:bg-mist hover:text-text disabled:cursor-not-allowed disabled:opacity-30 max-md:h-11 max-md:w-10";

function Acao({
  rotulo,
  onClick,
  desabilitado = false,
  children,
}: {
  rotulo: string;
  onClick: () => void;
  desabilitado?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={BOTAO_DE_BLOCO}
      aria-label={rotulo}
      title={rotulo}
      disabled={desabilitado}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Selo({ resultado }: { resultado: { passou: boolean } | undefined }) {
  if (!resultado) return null;
  return (
    <span
      className={`rounded-full px-2.5 py-1 type-badge ${resultado.passou ? "bg-success-bg text-success" : "bg-danger-bg text-danger"}`}
    >
      {resultado.passou ? "Passa" : "Não passa"}
    </span>
  );
}

/** Casca comum de condição e grupo: alça de arrastar, mover, duplicar, remover e destino. */
function Casca({
  no,
  nome,
  ctx,
  children,
}: {
  no: No;
  nome: string;
  ctx: Contexto;
  children: ReactNode;
}) {
  const {
    setNodeRef: refDoArrasto,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    isDragging,
  } = useDraggable({ id: no.id });
  const { setNodeRef: refDoDestino, isOver } = useDroppable({ id: no.id });
  const incompleto = ctx.mostrarFalta(no.id) ? faltaNoBloco(no, ctx.campos) : null;
  const botao = (movimento: Movimento, rotulo: string, icone: ReactNode) => {
    const novo = moverNo(ctx.raiz, no.id, movimento);
    return (
      <Acao
        rotulo={`${rotulo} ${nome}`}
        desabilitado={!novo}
        onClick={() => novo && ctx.onChange(novo)}
      >
        {icone}
      </Acao>
    );
  };
  const resultado = ctx.resultados?.[no.id];
  const campo = no.tipo === "condicao" ? ctx.campos.find((x) => x.field === no.field) : undefined;
  const atual =
    no.tipo === "condicao" && campo && resultado
      ? valorDoRegistro(campo, resultado.valor, no.op)
      : null;
  return (
    <div
      ref={(el) => {
        refDoArrasto(el);
        refDoDestino(el);
      }}
      role="group"
      aria-label={nome}
      data-testid={`bloco-${no.tipo}`}
      data-bloco={no.id}
      style={
        transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined
      }
      className={`flex min-w-0 flex-col gap-2 rounded-lg border p-2 max-md:p-1.5 ${incompleto ? "border-dashed border-danger" : "border-border-strong"} ${no.tipo === "grupo" ? "bg-mist/40" : "bg-surface"} ${isOver && !isDragging ? "ring-2 ring-accent" : ""} ${isDragging ? "relative z-10 opacity-80 shadow-sm" : ""}`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Arrastar ${nome}`}
          className={`${BOTAO_DE_BLOCO} cursor-grab touch-none`}
        >
          <GripVertical size={16} aria-hidden="true" />
        </button>
        {no.tipo === "condicao" ? (
          <Corpo no={no} nome={nome} ctx={ctx} />
        ) : (
          <span className="type-aux font-semibold text-text">
            Grupo: {no.combinador === "all" ? "todas" : "qualquer uma"}
          </span>
        )}
        <Selo resultado={resultado} />
        <div className="ml-auto flex flex-wrap items-center">
          {botao("subir", "Subir", <ArrowUp size={15} aria-hidden="true" />)}
          {botao("descer", "Descer", <ArrowDown size={15} aria-hidden="true" />)}
          {botao(
            "entrar",
            "Pôr no grupo ao lado",
            <CornerDownRight size={15} aria-hidden="true" />,
          )}
          {botao("sair", "Tirar do grupo", <CornerUpLeft size={15} aria-hidden="true" />)}
          <Acao
            rotulo={`Duplicar ${nome}`}
            onClick={() => ctx.onChange(duplicarNo(ctx.raiz, no.id))}
          >
            <Copy size={15} aria-hidden="true" />
          </Acao>
          <Acao
            rotulo={`Remover ${nome}`}
            onClick={() => ctx.onChange(trocarNo(ctx.raiz, no.id, () => null))}
          >
            <Trash2 size={15} aria-hidden="true" />
          </Acao>
        </div>
      </div>
      {children}
      {atual ? <p className="type-aux text-text-muted">Neste registro: {atual}</p> : null}
      {incompleto ? <Falta>{incompleto}</Falta> : null}
    </div>
  );
}

function Corpo({ no, nome, ctx }: { no: Condicao; nome: string; ctx: Contexto }) {
  const campo = ctx.campos.find((c) => c.field === no.field)!;
  const trocar = (parte: Partial<Condicao>) =>
    ctx.onChange(trocarNo(ctx.raiz, no.id, (atual) => ({ ...(atual as Condicao), ...parte })));
  return (
    <>
      <ListaDeCampos
        campos={ctx.campos}
        onEscolher={(novo) =>
          trocar({ field: novo.field, op: OPERADORES[novo.tipo][0]!.value, value: "" })
        }
      >
        <button
          type="button"
          aria-label={`Campo da ${nome}: ${campo.label}`}
          className="h-[34px] rounded-lg border border-border-strong bg-mist px-2.5 text-xs font-semibold text-text max-md:h-11"
        >
          {campo.label}
        </button>
      </ListaDeCampos>
      {/* a largura vai no invólucro: `.formulario` estica todo campo a 100% */}
      <div className="w-48 max-md:w-full">
        <Select
          aria-label={`Comparação da ${nome}`}
          value={no.op}
          onValueChange={(op) => trocar(comOperador(no, op))}
          options={OPERADORES[campo.tipo]}
        />
      </div>
      {pedeValor(no.op) ? (
        <div className={pedeDias(no.op) ? "w-36 max-md:w-full" : "w-56 max-md:w-full"}>
          <ValorDoCampo
            operador={no.op}
            id={`${no.id}-valor`}
            rotulo={`Valor da ${nome}`}
            campo={campo}
            valor={no.value}
            onChange={(value) => trocar({ value })}
          />
        </div>
      ) : null}
    </>
  );
}

function Lista({ grupo, prefixo, ctx }: { grupo: Grupo; prefixo: string; ctx: Contexto }) {
  const { setNodeRef: refDoFim, isOver: sobreOFim } = useDroppable({ id: `fim:${grupo.id}` });
  const conector = grupo.combinador === "all" ? "e" : "ou";
  const outro = grupo.combinador === "all" ? "ou" : "e";
  const sufixo = prefixo ? ` no grupo ${prefixo.slice(0, -1)}` : "";
  const acrescentar = (no: No) =>
    ctx.onChange(
      trocarNo(ctx.raiz, grupo.id, (g) => ({
        ...(g as Grupo),
        filhos: [...(g as Grupo).filhos, no],
      })),
    );
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {grupo.filhos.map((no, indice) => {
        const numero = `${prefixo}${indice + 1}`;
        const nome = no.tipo === "grupo" ? `grupo ${numero}` : `condição ${numero}`;
        return (
          <Fragment key={no.id}>
            {indice > 0 ? (
              <button
                type="button"
                aria-label={`Ligação "${conector}". Trocar para "${outro}"`}
                title={`Trocar para "${outro}"`}
                className="h-7 w-12 self-start rounded-full border border-border-strong bg-surface text-xs font-semibold text-text hover:bg-mist max-md:h-11 max-md:w-16"
                onClick={() =>
                  ctx.onChange(
                    trocarNo(ctx.raiz, grupo.id, (g) => ({
                      ...(g as Grupo),
                      combinador: grupo.combinador === "all" ? "any" : "all",
                    })),
                  )
                }
              >
                {conector}
              </button>
            ) : null}
            <Casca no={no} nome={nome} ctx={ctx}>
              {no.tipo === "grupo" ? (
                <div className="pl-3 max-md:pl-0">
                  <Lista grupo={no} prefixo={`${numero}.`} ctx={ctx} />
                </div>
              ) : null}
            </Casca>
          </Fragment>
        );
      })}
      <div
        ref={refDoFim}
        className={`flex flex-wrap gap-2 rounded-lg ${sobreOFim ? "ring-2 ring-accent" : ""}`}
      >
        <ListaDeCampos campos={ctx.campos} onEscolher={(c) => acrescentar(novaCondicao(c))}>
          <Button variant="secondary" aria-label={`Adicionar condição${sufixo}`}>
            <Plus size={14} aria-hidden="true" /> Condição
          </Button>
        </ListaDeCampos>
        <Button
          variant="secondary"
          aria-label={`Adicionar grupo${sufixo}`}
          onClick={() => acrescentar(novoGrupo(grupo.combinador === "all" ? "any" : "all"))}
        >
          <Plus size={14} aria-hidden="true" /> Grupo
        </Button>
      </div>
    </div>
  );
}

export function Condicoes(ctx: Contexto) {
  const sensores = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );
  function soltar({ active, over }: DragEndEvent) {
    if (!over) return;
    const alvo = String(over.id);
    const noFim = alvo.startsWith("fim:");
    ctx.onChange(moverPara(ctx.raiz, String(active.id), noFim ? alvo.slice(4) : alvo, noFim));
  }
  return (
    <DndContext
      sensors={sensores}
      collisionDetection={colisao}
      onDragEnd={soltar}
      accessibility={{
        screenReaderInstructions: {
          draggable:
            "Para mover o bloco, aperte espaço, use as setas e aperte espaço de novo. Esc cancela.",
        },
        announcements: {
          onDragStart: () => "Bloco levantado.",
          onDragOver: () => undefined,
          onDragEnd: () => "Bloco solto.",
          onDragCancel: () => "Movimento cancelado.",
        },
      }}
    >
      <Lista grupo={ctx.raiz} prefixo="" ctx={ctx} />
    </DndContext>
  );
}
