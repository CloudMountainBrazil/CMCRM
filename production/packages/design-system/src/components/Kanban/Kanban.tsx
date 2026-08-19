import type { KeyboardEvent, ReactNode } from "react";
import {
  DndContext,
  PointerSensor,
  useDroppable,
  useDraggable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { cx } from "../../utils/cx";
import { ShineBorder } from "../ShineBorder/ShineBorder";

export type KanbanColumnTone = "default" | "success" | "danger";

export interface KanbanColumn {
  id: string;
  /**
   * Título da coluna — aceita `ReactNode` (não só `string`) desde a Fase 9,
   * para permitir compor o nome da etapa com um popover de definição
   * (`InfoPopover` local a `pages/opportunities`) sem exigir um slot de
   * cabeçalho separado no componente.
   */
  title: ReactNode;
  meta?: ReactNode;
  tone?: KanbanColumnTone;
}

export interface KanbanCardData {
  id: string;
  columnId: string;
}

export interface KanbanBoardProps<TCard extends KanbanCardData> {
  columns: KanbanColumn[];
  cards: TCard[];
  renderCard: (card: TCard) => ReactNode;
  onCardMove: (cardId: string, toColumnId: string) => void;
  cardAriaLabel?: (card: TCard) => string;
  className?: string;
  /**
   * Largura mínima de cada coluna (`minmax(minColumnWidth, 1fr)`), padrão
   * 180px (decisão da Fase 2). Configurável desde a Fase 9: embutido no App
   * Shell real (sidebar 216px + padding da página), a largura de conteúdo
   * disponível em 1366px (~1100px) é menor que a validada isoladamente no
   * Storybook da Fase 2 (canvas cheio) — um consumidor com mais colunas ou
   * menos largura de conteúdo pode precisar de um valor menor para não
   * forçar rolagem horizontal.
   */
  minColumnWidth?: number;
}

const toneHeadClasses: Record<KanbanColumnTone, string> = {
  default: "",
  success: "border-t-2 border-t-success",
  danger: "border-t-2 border-t-danger",
};

/*
 * Cor do ShineBorder por tom de coluna (magicui.design/docs/components/shine-border,
 * código real colado pelo proprietário do produto) — "default" usa os 3 tons exatos
 * do exemplo "colorful" real do componente (magicui.design/r/shine-border.json), não
 * inventados aqui; success/danger usam os tokens semânticos reais do design-system
 * (--success/--danger), que já se adaptam sozinhos aos dois temas.
 */
const toneShineColor: Record<KanbanColumnTone, string | string[]> = {
  default: ["#A07CFE", "#FE8FB5", "#FFBE7B"],
  success: "var(--success)",
  danger: "var(--danger)",
};

/*
 * Base do Kanban (design-system-v1.html / oportunidades-v1.html `.kanban`,
 * `.kb-col`, `.kb-card`): colunas flexíveis via CSS grid (mesma fórmula do
 * wireframe, `repeat(n, minmax(190px, 1fr))`), sem scroll horizontal forçado
 * — `overflow-x-auto` só entra como rede de segurança abaixo de ~190px por
 * coluna. Drag-and-drop por ponteiro via @dnd-kit; alternativa por teclado
 * (setas esquerda/direita com o card focado) garante a navegação por teclado
 * exigida pelo doc 05 §12 sem depender do sensor de teclado do dnd-kit, cuja
 * heurística de coordenadas por pixel não mapeia bem para colunas discretas.
 *
 * Largura mínima de coluna ajustada para 180px (wireframe usa 190px): com 7
 * colunas, gap e bordas, 190px estoura os 1366px exigidos pelo critério de
 * validação da Fase 2 (7×190 + 6×gap + bordas > 1366); 180px cabe com folga.
 * Decisão local de protótipo, não altera o wireframe (Gate C permanece a
 * referência visual; só a régua de breakpoint do Kanban muda).
 */
export function KanbanBoard<TCard extends KanbanCardData>({
  columns,
  cards,
  renderCard,
  onCardMove,
  cardAriaLabel,
  className,
  minColumnWidth = 180,
}: KanbanBoardProps<TCard>) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  function handleDragEnd(event: DragEndEvent) {
    const overId = event.over?.id;
    if (!overId) return;
    const targetColumn = columns.find((column) => column.id === overId);
    if (!targetColumn) return;
    const card = cards.find((item) => item.id === event.active.id);
    if (!card || card.columnId === targetColumn.id) return;
    onCardMove(String(event.active.id), targetColumn.id);
  }

  function moveByOffset(card: TCard, offset: number) {
    const currentIndex = columns.findIndex((column) => column.id === card.columnId);
    const nextIndex = currentIndex + offset;
    const nextColumn = columns[nextIndex];
    if (currentIndex < 0 || nextIndex < 0 || !nextColumn) return;
    onCardMove(card.id, nextColumn.id);
  }

  return (
    <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
      <div
        className={cx("grid gap-2 overflow-x-auto", className)}
        style={{
          gridTemplateColumns: `repeat(${columns.length}, minmax(${minColumnWidth}px, 1fr))`,
        }}
      >
        {columns.map((column) => (
          <KanbanColumnView
            key={column.id}
            column={column}
            cards={cards.filter((card) => card.columnId === column.id)}
            renderCard={renderCard}
            cardAriaLabel={cardAriaLabel}
            onMove={moveByOffset}
          />
        ))}
      </div>
    </DndContext>
  );
}

interface KanbanColumnViewProps<TCard extends KanbanCardData> {
  column: KanbanColumn;
  cards: TCard[];
  renderCard: (card: TCard) => ReactNode;
  cardAriaLabel?: (card: TCard) => string;
  onMove: (card: TCard, offset: number) => void;
}

function KanbanColumnView<TCard extends KanbanCardData>({
  column,
  cards,
  renderCard,
  cardAriaLabel,
  onMove,
}: KanbanColumnViewProps<TCard>) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });

  return (
    <div className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-ds border border-border bg-neutral-50">
      <ShineBorder shineColor={toneShineColor[column.tone ?? "default"]} />
      <div
        className={cx(
          "flex flex-col gap-0.5 rounded-t-ds px-2.5 py-2",
          toneHeadClasses[column.tone ?? "default"],
        )}
      >
        <span className="font-sans text-xs font-semibold text-text">{column.title}</span>
        <span className="font-sans text-[11px] text-text-muted">{column.meta ?? cards.length}</span>
      </div>
      <div
        ref={setNodeRef}
        className={cx(
          "flex min-h-[120px] flex-1 flex-col gap-2 overflow-y-auto p-2",
          isOver && "bg-mist",
        )}
      >
        {cards.map((card) => (
          <KanbanCardView
            key={card.id}
            card={card}
            label={cardAriaLabel?.(card) ?? card.id}
            onMove={onMove}
          >
            {renderCard(card)}
          </KanbanCardView>
        ))}
      </div>
    </div>
  );
}

interface KanbanCardViewProps<TCard extends KanbanCardData> {
  card: TCard;
  label: string;
  onMove: (card: TCard, offset: number) => void;
  children: ReactNode;
}

/*
 * `relative overflow-hidden` no wrapper (Fase 11++, ShineBorder) — permite
 * que `renderCard` retorne um `<ShineBorder />` como irmão do conteúdo real
 * (ex. Oportunidades, cor por `tone` da etapa) sem precisar de um wrapper
 * extra por consumidor; não muda nada visualmente para quem não usa isso.
 */
function KanbanCardView<TCard extends KanbanCardData>({
  card,
  label,
  onMove,
  children,
}: KanbanCardViewProps<TCard>) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: card.id,
  });

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      onMove(card, 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      onMove(card, -1);
    }
  }

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      tabIndex={0}
      role="group"
      aria-roledescription="cartão do quadro Kanban, use as setas esquerda e direita para mover entre colunas"
      aria-label={label}
      onKeyDown={handleKeyDown}
      className={cx(
        "relative cursor-grab overflow-hidden rounded-md border border-border bg-surface p-2.5 shadow-ds-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent",
        isDragging && "cursor-grabbing opacity-60",
      )}
      style={{ transform: transform ? CSS.Translate.toString(transform) : undefined }}
    >
      {children}
    </div>
  );
}
