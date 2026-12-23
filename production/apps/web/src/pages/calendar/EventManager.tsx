import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { Announcements, DragEndEvent } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { DropdownMenu } from "radix-ui";
import { Button, Input, Label, Textarea, Select, Badge } from "./ui.js";
import { InlineError } from "../../shared/InlineError.js";
import {
  CalendarViewIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  FilterIcon,
  GridIcon,
  ListViewIcon,
  SearchIcon,
  XIcon,
} from "./icons";
import { FormDialog } from "../../shared/Formulario.js";

/*
 * Adaptado de `event-manager` (21st.dev, @vaib215) — código-fonte real
 * arquivado em `docs/reference/21stdev-sources/event-manager.md`. Fase 11 do
 * plano de fidelidade de interface (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_
 * v1.0.md §3): fundação do componente no design-system, dado só mockado via
 * prop (mesmo padrão do `demo.tsx` original) — nenhuma integração de
 * backend/Google/Microsoft aqui (isso é Fase 11.1/11.2).
 *
 * Divergências reais da adaptação, registradas na seção 6 do plano:
 *  - `Event` renomeado para `CalendarEvent` (o nome original colide com o
 *    tipo global `Event` do DOM).
 *  - `Card` shadcn não existe no design-system real — trocado por classes
 *    utilitárias diretas (`rounded-lg border border-border bg-surface
 *    shadow-sm`, mesmo tratamento de superfície já usado por
 *    `Dialog`/`Kanban`), sem criar um componente `Card` novo sem necessidade
 *    real.
 *  - `Select`/`Dialog` do CMCRM têm API própria (não compound components do
 *    shadcn) — adaptado para a API real (`options`/`value`/`onValueChange` no
 *    Select; `trigger`/`title`/`description`/`children` no Dialog). O diálogo
 *    de evento é 100% controlado por estado, sem um trigger visual único.
 *    Até a Fase 7 do doc 19 isso era escrito como `trigger={<span />}`, e o
 *    `Dialog.Trigger` do Radix copiava para dentro do `<span>` os atributos
 *    que só existem em botão (`type`, `aria-haspopup`, `aria-expanded`) —
 *    ARIA inválido em toda tela de calendário, medido pelo axe. `trigger`
 *    passou a ser opcional no `Dialog`, e aqui ele simplesmente não existe.
 *  - `defaultColors` (6 cores hardcoded `bg-blue-500`/`text-blue-700` etc.)
 *    substituído pelos 6 tokens categóricos já existentes (`--chart-1..6`,
 *    Fase 8), renomeados para bater com o matiz real de cada token em vez de
 *    forçar os nomes originais em inglês — sem introduzir paleta nova.
 *  - Chips/cartões de evento usam fundo neutro + indicador de cor (ponto +
 *    borda esquerda) em vez de preenchimento sólido da cor + texto branco:
 *    o preenchimento sólido do componente original não foi validado quanto a
 *    contraste no tema escuro (os tokens `--chart-*` do CMCRM ficam mais
 *    claros/vívidos no escuro, ver `tokens.css`) — o padrão de indicador
 *    (mesmo já usado por `Badge`/`Kanban`) evita a lacuna de contraste sem
 *    exigir uma auditoria WCAG por cor × tema nesta fase.
 *  - `lucide-react` não é dependência do pacote — em vez de instalar uma
 *    biblioteca de ícones inteira só para ~8 glifos, `./icons.tsx` segue a
 *    convenção visual já usada pelo catálogo do shell (`.icon`, 16x16,
 *    stroke).
 *  - Drag-and-drop nativo HTML5 (`draggable`/`onDragStart`/`onDrop`)
 *    substituído por `@dnd-kit/core` (mesmo padrão de `Kanban.tsx`:
 *    `DndContext` + `useDraggable`/`useDroppable`, sensor de ponteiro com
 *    `activationConstraint` de 4px). Alternativa de teclado para reagendar:
 *    o card do evento é focável (`tabIndex=0`) e responde a Enter/Espaço
 *    abrindo o mesmo diálogo de edição usado ao clicar — trocar o horário
 *    manualmente lá resolve o reagendamento sem exigir um sensor de teclado
 *    do dnd-kit (mesma disciplina já usada pelo `Kanban`, que usa as setas
 *    do teclado em vez do sensor de teclado nativo do dnd-kit).
 *  - Classes puramente decorativas de um plugin não instalado no projeto
 *    (`tailwindcss-animate`: `animate-in`, `fade-in`, `slide-in-from-*`,
 *    `scrollbar-hide`) foram removidas — seriam no-ops silenciosos.
 *
 * Movido do `design-system` para dentro do app em duas etapas. 10/10/2026: `CalendarPage.tsx`
 * era o último consumidor do pacote — mudança de lugar, não redesenho, com o vocabulário fora
 * do padrão corrigido para o raio e a sombra de cartão do vocabulário (B/C) e a escala
 * nomeada de fonte. Fase 3 do refactor de interface (12/10/2026): `Button`/`Input`/`Label`/
 * `Textarea`/`Select`/`Dialog`/`Badge` deixam o import público do pacote e passam a vir de
 * `./ui.tsx`, porta local — mesma técnica já usada em `pages/products/ui.tsx` e
 * `pages/pipeline/ui.tsx`.
 */

/**
 * `cx` local — o `design-system` resolve conflito de classe Tailwind com `tailwind-merge`
 * (ver `utils/cx.ts` dele), mas essa dependência não é de `apps/web` e instalar uma lib nova
 * no app não é decisão desta mudança de lugar. Join simples (mesma técnica que o próprio
 * `cx.ts` documenta ter usado antes do `tailwind-merge` entrar): nenhuma das chamadas abaixo
 * concatena duas classes que conflitem na mesma propriedade CSS.
 */
function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

export interface CalendarEvent {
  id: string;
  title: string;
  description?: string;
  startTime: Date;
  endTime: Date;
  /**
   * Feedbacks do dono (13/10/2026): evento de dia inteiro não tem hora — a agenda tratava
   * `allDay` como evento com hora (meia-noite local), e um all_day gravado assim mostrava
   * "00:00" nas 4 visões. `allDay` opcional porque o `EventManager` adaptado do 21st.dev
   * nunca teve esse campo: eventos criados pela própria tela (sem seletor de "dia inteiro"
   * no formulário, gap já registrado em `calendar-events.ts`) continuam `undefined`/`false`.
   */
  allDay?: boolean;
  color: string;
  category?: string;
  attendees?: string[];
  tags?: string[];
  /** CRM-V: dono e participantes (ids de usuário) — participantes são persistidos (`attendeeUserIds`). */
  ownerUserId?: string;
  attendeeUserIds?: string[];
  /** CRM-NEG D3: o participante abre o evento só para leitura — só o dono escreve. */
  readOnly?: boolean;
}

export interface ParticipantOption {
  id: string;
  name: string;
}

export interface EventColor {
  name: string;
  value: string;
  /** classe Tailwind gerada a partir de `--color-chart-N` (styles.css `@theme`) */
  dot: string;
  border: string;
}

export type CalendarViewMode = "month" | "week" | "day" | "list";

export interface EventManagerProps {
  events?: CalendarEvent[];
  onEventCreate?: (event: Omit<CalendarEvent, "id">) => Promise<void> | void;
  onEventUpdate?: (id: string, event: Partial<CalendarEvent>) => void;
  onEventDelete?: (id: string) => void;
  categories?: string[];
  colors?: EventColor[];
  defaultView?: CalendarViewMode;
  className?: string;
  availableTags?: string[];
  /** Usuários da organização que podem ser convidados como participantes (CRM-NEG D3). */
  participantOptions?: ParticipantOption[];
}

/**
 * Fase 2 (feedbacks do dono 12/10): "Novo evento" saiu da faixa de ferramentas e foi
 * publicado em `actions` do `PageChrome` por `CalendarPage.tsx` -- mas o estado/handler
 * que abre o dialogo de criacao continua aqui dentro, sem duplicar. Este handle expoe
 * so o suficiente para `CalendarPage` disparar a abertura.
 */
export interface EventManagerHandle {
  openCreateDialog: () => void;
}

export const defaultCalendarColors: EventColor[] = [
  { name: "Azul", value: "azul", dot: "bg-chart-1", border: "border-chart-1" },
  { name: "Roxo", value: "roxo", dot: "bg-chart-2", border: "border-chart-2" },
  { name: "Ciano", value: "ciano", dot: "bg-chart-3", border: "border-chart-3" },
  { name: "Rosa", value: "rosa", dot: "bg-chart-4", border: "border-chart-4" },
  { name: "Verde", value: "verde", dot: "bg-chart-5", border: "border-chart-5" },
  { name: "Vermelho", value: "vermelho", dot: "bg-chart-6", border: "border-chart-6" },
];

const defaultCategories = ["Reunião", "Tarefa", "Lembrete", "Pessoal"];
const defaultTags = ["Importante", "Urgente", "Trabalho", "Pessoal", "Equipe", "Cliente"];

const surfaceCardClass = "overflow-hidden rounded-lg border border-border bg-surface shadow-sm";

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getDate() === b.getDate() &&
    a.getMonth() === b.getMonth() &&
    a.getFullYear() === b.getFullYear()
  );
}

function toLocalInputValue(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/**
 * Feedbacks do dono (13/10/2026): comparador puro usado pelo `.sort()` de Mês e Lista —
 * dia inteiro sempre antes dos eventos com hora; dentro do mesmo grupo, ordena por horário
 * de início (preserva o comportamento anterior da Lista). Exportada para o teste unitário em
 * `EventManager.test.ts`.
 */
export function compararPorDiaInteiroPrimeiro(a: CalendarEvent, b: CalendarEvent): number {
  if (Boolean(a.allDay) !== Boolean(b.allDay)) return a.allDay ? -1 : 1;
  return a.startTime.getTime() - b.startTime.getTime();
}

/**
 * Rótulo visível de horário (Lista, chip "detailed" do Dia). Dia inteiro não tem hora —
 * mostra "Dia inteiro" no lugar de "00:00 - 00:00".
 */
function eventTimeLabel(event: CalendarEvent): string {
  return event.allDay
    ? "Dia inteiro"
    : `${formatTime(event.startTime)} - ${formatTime(event.endTime)}`;
}

/**
 * Mesma regra de `eventTimeLabel`, só que para o `aria-label` do `EventChip` (presente em
 * TODAS as variantes, inclusive Mês/Semana, que não mostram a hora por extenso na tela) —
 * sem isso o leitor de tela anunciaria "00:00 a 00:00" para um evento de dia inteiro.
 */
function eventTimeDescription(event: CalendarEvent): string {
  return event.allDay
    ? "dia inteiro"
    : `${formatTime(event.startTime)} a ${formatTime(event.endTime)}`;
}

/**
 * Contador de id de evento criado na tela.
 *
 * doc 19 Fase 6: era `Math.random().toString(36).slice(2, 11)`. Mesmo raciocínio do
 * `FileDropzone` — é identificador de elemento de UI, nunca de segurança, e um contador
 * garante a unicidade que o aleatório só tornava provável.
 */
let sequenciaDeEventos = 0;
function proximoIdDeEvento(): string {
  sequenciaDeEventos += 1;
  return `evento-${sequenciaDeEventos}`;
}

/**
 * CMCRM-F4-004: try/catch de `handleCreateEvent` extraído para fora do componente — só para
 * não empurrar a complexidade cognitiva de `EventManager` (já no limite) além do permitido.
 * Devolve a mensagem de erro (ou `null` em sucesso) em vez de lançar, porque quem chama já
 * decide o que fazer com cada caso sem precisar de um try/catch próprio.
 */
async function tentarCriarEvento(
  onEventCreate: EventManagerProps["onEventCreate"],
  event: Omit<CalendarEvent, "id">,
): Promise<string | null> {
  try {
    await onEventCreate?.(event);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "Não foi possível criar o evento.";
  }
}

function isReadOnlyEvent(isCreating: boolean, event: CalendarEvent | null): boolean {
  return !isCreating && event?.readOnly === true;
}

function toggleId(ids: string[] | undefined, id: string): string[] {
  return ids?.includes(id) ? ids.filter((current) => current !== id) : [...(ids ?? []), id];
}

/**
 * CRM-NEG D3: campo "Participantes" (usuários da organização) do diálogo do evento. Quem não é
 * o dono (`readOnly`) vê as escolhas travadas e o aviso de que só o dono altera.
 */
function ParticipantsField({
  options,
  selectedIds,
  ownerUserId,
  readOnly,
  onToggle,
}: {
  options: ParticipantOption[];
  selectedIds: string[] | undefined;
  ownerUserId: string | undefined;
  readOnly: boolean;
  onToggle: (userId: string) => void;
}) {
  return (
    <>
      {options.length > 0 || (selectedIds?.length ?? 0) > 0 ? (
        <div className="flex flex-col gap-1.5">
          <Label>Participantes</Label>
          <div className="flex flex-wrap gap-1.5">
            {options
              .filter((person) => person.id !== ownerUserId)
              .map((person) => {
                const isSelected = selectedIds?.includes(person.id) ?? false;
                return (
                  <button
                    key={person.id}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={readOnly}
                    onClick={() => onToggle(person.id)}
                    className={cx(
                      "rounded-full border px-2.5 py-1 type-button-sm transition-colors disabled:cursor-not-allowed",
                      isSelected
                        ? "border-transparent bg-accent text-accent-contrast"
                        : "border-border-strong bg-surface text-text-soft hover:bg-neutral-100",
                    )}
                  >
                    {person.name}
                  </button>
                );
              })}
          </div>
        </div>
      ) : null}
      {readOnly ? (
        <p className="font-sans type-aux text-text-soft">
          Você é participante deste evento: só o responsável pode alterá-lo ou excluí-lo.
        </p>
      ) : null}
    </>
  );
}

/**
 * Rodapé do diálogo do evento. CRM-NEG D3: para o participante (`readOnly`) não há Salvar nem
 * Remover — só Fechar; quem escreve é o dono.
 */
function EventDialogActions({
  createError,
  canDelete,
  readOnly,
  saving,
  saveLabel,
  onDelete,
  onClose,
  onSave,
}: {
  createError: string | null;
  canDelete: boolean;
  readOnly: boolean;
  saving: boolean;
  saveLabel: string;
  onDelete: () => void;
  onClose: () => void;
  onSave: () => void;
}) {
  return (
    <div className="mt-5 flex flex-col gap-2">
      {createError ? <InlineError message={createError} className="break-words" /> : null}
      <div className="flex justify-end gap-2">
        {canDelete && (
          <ComEscrita>
            <Button variant="danger" onClick={onDelete} className="mr-auto">
              Remover
            </Button>
          </ComEscrita>
        )}
        <Button variant="secondary" onClick={onClose}>
          {readOnly ? "Fechar" : <ComEscrita fallback="Fechar">Cancelar</ComEscrita>}
        </Button>
        {readOnly ? null : (
          <ComEscrita>
            <Button onClick={onSave} disabled={saving}>
              {saveLabel}
            </Button>
          </ComEscrita>
        )}
      </div>
    </div>
  );
}

function saveButtonLabelFor(isCreating: boolean, creating: boolean): string {
  if (!isCreating) return "Salvar";
  return creating ? "Criando…" : "Criar";
}

export const EventManager = forwardRef<EventManagerHandle, EventManagerProps>(function EventManager(
  {
    events: initialEvents = [],
    onEventCreate,
    onEventUpdate,
    onEventDelete,
    categories = defaultCategories,
    colors = defaultCalendarColors,
    defaultView = "month",
    className,
    availableTags = defaultTags,
    participantOptions = [],
  },
  ref,
) {
  // CRM-AUD2: criar/editar/arrastar/remover evento exige `business.write` (BusinessWriteGuard).
  const podeEscrever = usePodeEscrever();
  const [events, setEvents] = useState<CalendarEvent[]>(initialEvents);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [view, setView] = useState<CalendarViewMode>(defaultView);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  /**
   * U-CRMB-05 (QA F2, 08/11/2026, CMCRM-060): "Remover evento" executava no 1º clique, sem
   * confirmação — troca o rodapé do dialog por "Tem certeza?" antes de chamar
   * `handleDeleteEvent` de verdade.
   */
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  /**
   * CMCRM-F4-004 (achado da F4): erro de validação real (ex. fim antes do início) fica DENTRO
   * do diálogo, sem fechar nem perder o que foi digitado — `createError` só existe enquanto o
   * diálogo de criação segue aberto; `handleCreateEvent` agora espera `onEventCreate` antes de
   * fechar o diálogo e limpar o rascunho.
   */
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newEvent, setNewEvent] = useState<Partial<CalendarEvent>>({
    title: "",
    description: "",
    color: colors[0]?.value ?? defaultCalendarColors[0]!.value,
    category: categories[0],
    tags: [],
  });

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedColors, setSelectedColors] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const filteredEvents = useMemo(() => {
    return events.filter((event) => {
      if (searchQuery) {
        const query = searchQuery.toLowerCase();
        const matches =
          event.title.toLowerCase().includes(query) ||
          event.description?.toLowerCase().includes(query) ||
          event.category?.toLowerCase().includes(query) ||
          event.tags?.some((tag) => tag.toLowerCase().includes(query));
        if (!matches) return false;
      }
      if (selectedColors.length > 0 && !selectedColors.includes(event.color)) return false;
      if (selectedTags.length > 0 && !event.tags?.some((tag) => selectedTags.includes(tag)))
        return false;
      if (
        selectedCategories.length > 0 &&
        event.category &&
        !selectedCategories.includes(event.category)
      )
        return false;
      return true;
    });
  }, [events, searchQuery, selectedColors, selectedTags, selectedCategories]);

  const hasActiveFilters =
    selectedColors.length > 0 || selectedTags.length > 0 || selectedCategories.length > 0;

  const clearFilters = () => {
    setSelectedColors([]);
    setSelectedTags([]);
    setSelectedCategories([]);
    setSearchQuery("");
  };

  const getColor = useCallback(
    (value: string) =>
      colors.find((c) => c.value === value) ?? colors[0] ?? defaultCalendarColors[0]!,
    [colors],
  );

  /**
   * doc 19 Fase 6: os três `setSelected*(prev => prev.filter(...))` moravam dentro do
   * `onClick` de dentro do `.map` — quatro níveis de função aninhada. Subindo para cá eles
   * ganham nome no ponto de uso e param de ser recriados a cada chip renderizado.
   */
  const removerCorDoFiltro = useCallback((value: string) => {
    setSelectedColors((prev) => prev.filter((c) => c !== value));
  }, []);

  const removerTagDoFiltro = useCallback((tag: string) => {
    setSelectedTags((prev) => prev.filter((t) => t !== tag));
  }, []);

  const removerCategoriaDoFiltro = useCallback((category: string) => {
    setSelectedCategories((prev) => prev.filter((c) => c !== category));
  }, []);

  const openCreateDialog = useCallback(() => {
    setIsCreating(true);
    setIsDialogOpen(true);
    setConfirmingDelete(false);
    setCreateError(null);
  }, []);

  useImperativeHandle(ref, () => ({ openCreateDialog }), [openCreateDialog]);

  const openEventDialog = useCallback((event: CalendarEvent) => {
    setSelectedEvent(event);
    setIsCreating(false);
    setIsDialogOpen(true);
    setConfirmingDelete(false);
  }, []);

  /*
   * Não zera `selectedEvent`/`isCreating` ao fechar — só isso já bastaria
   * para o valor controlado do Select de categoria/cor virar `undefined`
   * enquanto o `Dialog` ainda está desmontando (Radix mantém o conteúdo por
   * um render extra para a transição de saída), disparando o aviso real do
   * React "Select is changing from controlled to uncontrolled" (achado
   * desta fase). `openCreateDialog`/`openEventDialog` já sobrescrevem os
   * dois na abertura seguinte, então não há necessidade funcional de
   * limpar no fechamento.
   */
  const closeDialog = (open: boolean) => {
    setIsDialogOpen(open);
    if (!open) {
      setConfirmingDelete(false);
      setCreateError(null);
    }
  };

  const handleCreateEvent = useCallback(async () => {
    if (!newEvent.title || !newEvent.startTime || !newEvent.endTime) return;
    const event: CalendarEvent = {
      id: proximoIdDeEvento(),
      title: newEvent.title,
      description: newEvent.description,
      startTime: newEvent.startTime,
      endTime: newEvent.endTime,
      color: newEvent.color || colors[0]?.value || defaultCalendarColors[0]!.value,
      category: newEvent.category,
      attendees: newEvent.attendees,
      attendeeUserIds: newEvent.attendeeUserIds ?? [],
      tags: newEvent.tags || [],
    };
    setCreateError(null);
    setCreating(true);
    const erro = await tentarCriarEvento(onEventCreate, event);
    setCreating(false);
    if (erro) {
      setCreateError(erro);
      return;
    }
    setEvents((prev) => [...prev, event]);
    closeDialog(false);
    setNewEvent({
      title: "",
      description: "",
      color: colors[0]?.value ?? defaultCalendarColors[0]!.value,
      category: categories[0],
      tags: [],
      attendeeUserIds: [],
    });
  }, [newEvent, colors, categories, onEventCreate]);

  const handleUpdateEvent = useCallback(() => {
    if (!selectedEvent) return;
    setEvents((prev) => prev.map((e) => (e.id === selectedEvent.id ? selectedEvent : e)));
    onEventUpdate?.(selectedEvent.id, selectedEvent);
    closeDialog(false);
  }, [selectedEvent, onEventUpdate]);

  const handleDeleteEvent = useCallback(
    (id: string) => {
      setEvents((prev) => prev.filter((e) => e.id !== id));
      onEventDelete?.(id);
      closeDialog(false);
    },
    [onEventDelete],
  );

  const rescheduleEvent = useCallback(
    (id: string, date: Date, hour?: number) => {
      setEvents((prev) =>
        prev.map((event) => {
          if (event.id !== id) return event;
          const duration = event.endTime.getTime() - event.startTime.getTime();
          const newStart = new Date(date);
          if (hour !== undefined) newStart.setHours(hour, 0, 0, 0);
          const newEnd = new Date(newStart.getTime() + duration);
          const updated = { ...event, startTime: newStart, endTime: newEnd };
          onEventUpdate?.(id, updated);
          return updated;
        }),
      );
    },
    [onEventUpdate],
  );

  const handleDragEnd = useCallback(
    (dragEvent: DragEndEvent) => {
      const overId = dragEvent.over?.id;
      if (!overId || typeof overId !== "string") return;
      const eventId = String(dragEvent.active.id);
      const [kind, iso, hourRaw] = overId.split("::");
      if (!iso) return;
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return;
      rescheduleEvent(eventId, date, kind === "slot" ? Number(hourRaw) : undefined);
    },
    [rescheduleEvent],
  );

  /**
   * CMCRM-028: sem isto, o dnd-kit anuncia em inglês com o UUID do item
   * ("Picked up draggable item evt-id."). Troca pelo título do evento e o horário de destino.
   */
  const describeDropTarget = useCallback((overId: string): string | null => {
    const [kind, iso, hourRaw] = overId.split("::");
    if (!iso) return null;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    const dateLabel = date.toLocaleDateString("pt-BR", { day: "numeric", month: "long" });
    return kind === "slot" && hourRaw ? `o dia ${dateLabel} às ${hourRaw}h` : `o dia ${dateLabel}`;
  }, []);

  const dragAnnouncements: Announcements = {
    onDragStart({ active }) {
      const event = events.find((candidate) => candidate.id === active.id);
      return event ? `Arrastando o evento ${event.title}.` : undefined;
    },
    onDragOver({ active, over }) {
      const event = events.find((candidate) => candidate.id === active.id);
      const target = over && typeof over.id === "string" ? describeDropTarget(over.id) : null;
      if (!event || !target) return undefined;
      return `${event.title} está sobre ${target}.`;
    },
    onDragEnd({ active, over }) {
      const event = events.find((candidate) => candidate.id === active.id);
      if (!event) return undefined;
      const target = over && typeof over.id === "string" ? describeDropTarget(over.id) : null;
      return target
        ? `${event.title} foi movido para ${target}.`
        : `${event.title} foi solto fora de um horário válido.`;
    },
    onDragCancel({ active }) {
      const event = events.find((candidate) => candidate.id === active.id);
      return event ? `Movimentação de ${event.title} cancelada.` : undefined;
    },
  };

  const navigateDate = useCallback(
    (direction: "prev" | "next") => {
      setCurrentDate((prev) => {
        const next = new Date(prev);
        if (view === "month") next.setMonth(prev.getMonth() + (direction === "next" ? 1 : -1));
        else if (view === "week") next.setDate(prev.getDate() + (direction === "next" ? 7 : -7));
        else if (view === "day") next.setDate(prev.getDate() + (direction === "next" ? 1 : -1));
        return next;
      });
    },
    [view],
  );

  const toggleTag = (tag: string, creating: boolean) => {
    const toggle = (tags: string[] | undefined) =>
      tags?.includes(tag) ? tags.filter((t) => t !== tag) : [...(tags ?? []), tag];
    if (creating) setNewEvent((prev) => ({ ...prev, tags: toggle(prev.tags) }));
    else setSelectedEvent((prev) => (prev ? { ...prev, tags: toggle(prev.tags) } : null));
  };

  const draft = isCreating ? newEvent : selectedEvent;
  const readOnly = isReadOnlyEvent(isCreating, selectedEvent);
  const saveButtonLabel = saveButtonLabelFor(isCreating, creating);
  const setDraft = (patch: Partial<CalendarEvent>) => {
    if (isCreating) setNewEvent((prev) => ({ ...prev, ...patch }));
    else setSelectedEvent((prev) => (prev ? { ...prev, ...patch } : null));
  };
  const toggleAttendee = (userId: string) =>
    setDraft({ attendeeUserIds: toggleId(draft?.attendeeUserIds, userId) });

  let heading = "Todos os eventos";
  if (view === "month") {
    heading = currentDate.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  } else if (view === "week") {
    heading = `Semana de ${currentDate.toLocaleDateString("pt-BR", { month: "short", day: "numeric" })}`;
  } else if (view === "day") {
    heading = currentDate.toLocaleDateString("pt-BR", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  }

  return (
    <div className={cx("flex min-h-0 flex-1 flex-col gap-3", className)}>
      <div className="flex flex-shrink-0 flex-col gap-3 xl:flex-row xl:items-center">
        <div className="flex flex-wrap items-center justify-between gap-2 xl:contents">
          {/* U-CRMB-21 (QA F3, 09/11/2026, CMCRM-049): a 390px os 3 botões + o `heading`
           * (ex.: "quarta-feira, 9 de novembro de 2026" na Visão Dia) não cabem numa linha —
           * sem `min-w-0`/`flex-wrap` o `<h2>` empurrava a caixa para fora da viewport em vez
           * de quebrar para a linha de baixo. */}
          <div className="flex min-w-0 flex-wrap items-center gap-2 xl:order-1">
            <Button
              variant="secondary"
              onClick={() => navigateDate("prev")}
              className="h-8 w-8 px-0"
              aria-label="Período anterior"
            >
              <ChevronLeftIcon />
            </Button>
            <Button variant="secondary" onClick={() => setCurrentDate(new Date())} className="h-8">
              Hoje
            </Button>
            <Button
              variant="secondary"
              onClick={() => navigateDate("next")}
              className="h-8 w-8 px-0"
              aria-label="Próximo período"
            >
              <ChevronRightIcon />
            </Button>
            <h2 className="min-w-0 type-card-title text-text">{heading}</h2>
          </div>

          <div className="flex items-center gap-2 xl:order-3">
            <div className="sm:hidden">
              <Select
                aria-label="Selecionar visualização do calendário"
                value={view}
                onValueChange={(value) => setView(value as CalendarViewMode)}
                options={[
                  { value: "month", label: "Mês" },
                  { value: "week", label: "Semana" },
                  { value: "day", label: "Dia" },
                  { value: "list", label: "Lista" },
                ]}
              />
            </div>

            <div className="hidden items-center gap-1 rounded-lg border border-border-strong bg-surface p-1 sm:flex">
              {(
                [
                  { value: "month", label: "Mês", icon: <CalendarViewIcon /> },
                  { value: "week", label: "Semana", icon: <GridIcon /> },
                  { value: "day", label: "Dia", icon: <ClockIcon /> },
                  { value: "list", label: "Lista", icon: <ListViewIcon /> },
                ] as const
              ).map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setView(item.value)}
                  className={cx(
                    "flex items-center gap-1.5 rounded px-2.5 py-1 type-button-sm transition-colors",
                    view === item.value
                      ? "bg-mist text-accent"
                      : "text-text-muted hover:bg-neutral-100",
                  )}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/*
         * Feedback do dono (F04, doc 21): "organize melhor os filtros, deixa muito espaço vazio;
         * coloque o botão cores, tags, categorias ao lado do campo de busca". Eram duas linhas
         * empilhadas — a busca sozinha na primeira (ocupando ~200px de 1300 disponíveis) e os
         * três filtros na segunda.
         *
         * Uma linha só, com a busca dimensionada pelo que ela precisa em vez de `flex-1`. O
         * `flex-wrap` mantém o comportamento antigo onde ele ainda faz sentido: no telefone os
         * filtros descem para a linha de baixo sozinhos.
         *
         * Fase 2 (feedbacks do dono 12/10): a faixa inteira cabe numa linha só a partir de
         * 1280px (`xl:`) — o wrapper acima (`xl:contents`) sai da caixa e devolve os dois
         * grupos (navegação/seletor de visão) como itens diretos deste flex, reordenados por
         * `xl:order-*` para ficarem nas pontas enquanto este grupo (busca+filtros) ocupa o
         * meio (`xl:flex-1`). "Novo evento" saiu da faixa — vive em `actions` do `PageChrome`
         * (`CalendarPage.tsx`), que é quem decide se cabe.
         */}
        <div className="flex flex-wrap items-center gap-2 xl:order-2 xl:flex-1">
          <div className="relative w-full sm:w-72">
            <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
            <Input
              placeholder="Buscar eventos…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Limpar busca"
                className="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-text-muted hover:bg-neutral-100"
              >
                <XIcon />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Ordem pedida por ele, literalmente: cores, tags, categorias. */}
            <FilterDropdown
              label="Cores"
              count={selectedColors.length}
              items={colors.map((c) => ({ value: c.value, label: c.name, dot: c.dot }))}
              selected={selectedColors}
              onChange={setSelectedColors}
            />
            <FilterDropdown
              label="Tags"
              count={selectedTags.length}
              items={availableTags.map((tag) => ({ value: tag, label: tag }))}
              selected={selectedTags}
              onChange={setSelectedTags}
            />
            <FilterDropdown
              label="Categorias"
              count={selectedCategories.length}
              items={categories.map((category) => ({ value: category, label: category }))}
              selected={selectedCategories}
              onChange={setSelectedCategories}
            />
            {hasActiveFilters && (
              <Button variant="ghost" onClick={clearFilters} className="h-8">
                <XIcon />
                Limpar filtros
              </Button>
            )}
          </div>
        </div>
      </div>

      {hasActiveFilters && (
        <div className="flex flex-shrink-0 flex-wrap items-center gap-2">
          <span className="type-eyebrow text-text-muted">Filtros ativos:</span>
          {selectedColors.map((value) => {
            const color = getColor(value);
            return (
              <Badge key={value} variant="inactive" className="gap-1">
                <span className={cx("h-1.5 w-1.5 rounded-full", color.dot)} />
                {color.name}
                <button
                  type="button"
                  onClick={() => removerCorDoFiltro(value)}
                  aria-label={`Remover filtro de cor ${color.name}`}
                >
                  <XIcon />
                </button>
              </Badge>
            );
          })}
          {selectedTags.map((tag) => (
            <Badge key={tag} variant="inactive" className="gap-1">
              {tag}
              <button
                type="button"
                onClick={() => removerTagDoFiltro(tag)}
                aria-label={`Remover filtro de tag ${tag}`}
              >
                <XIcon />
              </button>
            </Badge>
          ))}
          {selectedCategories.map((category) => (
            <Badge key={category} variant="inactive" className="gap-1">
              {category}
              <button
                type="button"
                onClick={() => removerCategoriaDoFiltro(category)}
                aria-label={`Remover filtro de categoria ${category}`}
              >
                <XIcon />
              </button>
            </Badge>
          ))}
        </div>
      )}

      {/*
       * Item 2 do plano de fidelidade (feedbacks do dono 12/10): com a faixa de ferramentas e
       * os chips de filtro em `flex-shrink-0` acima, esta é a única área elástica da coluna
       * (`min-h-0 flex-1`) — cada visão decide por dentro se rola (Semana/Dia/Lista) ou se
       * encaixa sem rolagem (Mês, por cálculo de quantos eventos cabem por célula).
       */}
      <div className="min-h-0 flex-1 overflow-hidden">
        <DndContext
          sensors={sensors}
          onDragEnd={handleDragEnd}
          accessibility={{ announcements: dragAnnouncements }}
        >
          {view === "month" && (
            <MonthView
              currentDate={currentDate}
              events={filteredEvents}
              onEventClick={openEventDialog}
              getColor={getColor}
            />
          )}
          {view === "week" && (
            <WeekView
              currentDate={currentDate}
              events={filteredEvents}
              onEventClick={openEventDialog}
              getColor={getColor}
            />
          )}
          {view === "day" && (
            <DayView
              currentDate={currentDate}
              events={filteredEvents}
              onEventClick={openEventDialog}
              getColor={getColor}
            />
          )}
        </DndContext>
        {view === "list" && (
          <ListView events={filteredEvents} onEventClick={openEventDialog} getColor={getColor} />
        )}
      </div>

      <FormDialog
        tamanho="longo"
        open={isDialogOpen}
        onOpenChange={closeDialog}
        title={isCreating ? "Criar evento" : "Detalhes do evento"}
        description={
          isCreating
            ? "Adicionar um novo evento ao calendário"
            : podeEscrever && !readOnly
              ? "Ver e editar os detalhes do evento"
              : "Ver os detalhes do evento"
        }
      >
        <fieldset disabled={!podeEscrever} className="formulario-grade m-0 min-w-0 border-0 p-0">
          <div data-largura="metade" className="flex flex-col gap-1.5">
            <Label htmlFor="event-title">Título</Label>
            <Input
              id="event-title"
              className="w-full"
              value={draft?.title ?? ""}
              disabled={readOnly}
              onChange={(e) => setDraft({ title: e.target.value })}
              placeholder="Título do evento"
            />
          </div>

          <div data-largura="metade" className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="event-start">Início</Label>
              <Input
                id="event-start"
                type="datetime-local"
                className="w-full"
                value={draft?.startTime ? toLocalInputValue(draft.startTime) : ""}
                disabled={readOnly}
                onChange={(e) => setDraft({ startTime: new Date(e.target.value) })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="event-end">Fim</Label>
              <Input
                id="event-end"
                type="datetime-local"
                className="w-full"
                value={draft?.endTime ? toLocalInputValue(draft.endTime) : ""}
                disabled={readOnly}
                onChange={(e) => setDraft({ endTime: new Date(e.target.value) })}
              />
            </div>
          </div>

          <div data-largura="inteiro" className="flex flex-col gap-1.5">
            <Label htmlFor="event-description">Descrição</Label>
            <Textarea
              id="event-description"
              className="w-full"
              value={draft?.description ?? ""}
              disabled={readOnly}
              onChange={(e) => setDraft({ description: e.target.value })}
              placeholder="Descrição do evento"
              rows={3}
            />
          </div>

          <div data-largura="metade" className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="event-category">Categoria</Label>
              <Select
                id="event-category"
                value={draft?.category}
                disabled={readOnly}
                onValueChange={(value) => setDraft({ category: value })}
                options={categories.map((category) => ({ value: category, label: category }))}
                placeholder="Selecionar categoria"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="event-color">Cor</Label>
              <Select
                id="event-color"
                value={draft?.color}
                disabled={readOnly}
                onValueChange={(value) => setDraft({ color: value })}
                options={colors.map((color) => ({ value: color.value, label: color.name }))}
                placeholder="Selecionar cor"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label>Tags</Label>
            <div className="flex flex-wrap gap-1.5">
              {availableTags.map((tag) => {
                const isSelected = draft?.tags?.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    disabled={readOnly}
                    onClick={() => toggleTag(tag, isCreating)}
                    className={cx(
                      "rounded-full border px-2.5 py-1 type-badge transition-colors",
                      isSelected
                        ? "border-transparent bg-accent text-accent-contrast"
                        : "border-border-strong bg-surface text-text-soft hover:bg-neutral-100",
                    )}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          <div data-largura="inteiro">
            <ParticipantsField
              options={participantOptions}
              selectedIds={draft?.attendeeUserIds}
              ownerUserId={draft?.ownerUserId}
              readOnly={readOnly}
              onToggle={toggleAttendee}
            />
          </div>
        </fieldset>

        {confirmingDelete && selectedEvent ? (
          <div className="mt-5 flex flex-col gap-3">
            <p className="font-sans type-aux text-text-soft">
              Tem certeza que quer remover <strong>{selectedEvent.title}</strong>? Esta ação não tem
              volta.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirmingDelete(false)}>
                Cancelar
              </Button>
              <Button variant="danger" onClick={() => handleDeleteEvent(selectedEvent.id)}>
                Remover
              </Button>
            </div>
          </div>
        ) : (
          <EventDialogActions
            createError={createError}
            canDelete={!isCreating && selectedEvent !== null && !readOnly}
            readOnly={readOnly}
            saving={creating}
            saveLabel={saveButtonLabel}
            onDelete={() => setConfirmingDelete(true)}
            onClose={() => closeDialog(false)}
            onSave={isCreating ? () => void handleCreateEvent() : handleUpdateEvent}
          />
        )}
      </FormDialog>
    </div>
  );
});

interface FilterDropdownProps {
  label: string;
  count: number;
  items: { value: string; label: string; dot?: string }[];
  selected: string[];
  onChange: (values: string[]) => void;
}

function FilterDropdown({ label, count, items, selected, onChange }: FilterDropdownProps) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="secondary" className="h-8 gap-1.5">
          <FilterIcon />
          {label}
          {count > 0 && (
            <Badge variant="inactive" className="h-4 px-1.5">
              {count}
            </Badge>
          )}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          className="z-50 min-w-[200px] rounded-lg border border-border bg-surface p-1.5 shadow-sm"
        >
          <DropdownMenu.Label className="px-2.5 py-1.5 type-eyebrow text-text-muted">
            Filtrar por {label.toLowerCase()}
          </DropdownMenu.Label>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          {items.map((item) => (
            <DropdownMenu.CheckboxItem
              key={item.value}
              checked={selected.includes(item.value)}
              onCheckedChange={(checked) =>
                onChange(
                  checked ? [...selected, item.value] : selected.filter((v) => v !== item.value),
                )
              }
              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 font-sans text-xs text-text outline-none data-[highlighted]:bg-mist data-[state=checked]:font-semibold"
            >
              {item.dot && <span className={cx("h-2.5 w-2.5 rounded-full", item.dot)} />}
              {item.label}
            </DropdownMenu.CheckboxItem>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

interface EventChipProps {
  event: CalendarEvent;
  onEventClick: (event: CalendarEvent) => void;
  getColor: (value: string) => EventColor;
  variant?: "compact" | "default" | "detailed";
}

function EventChip({ event, onEventClick, getColor, variant = "default" }: EventChipProps) {
  const color = getColor(event.color);
  const podeEscrever = usePodeEscrever();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: event.id,
    disabled: !podeEscrever,
  });

  function handleKeyDown(keyboardEvent: KeyboardEvent<HTMLDivElement>) {
    if (keyboardEvent.key === "Enter" || keyboardEvent.key === " ") {
      keyboardEvent.preventDefault();
      onEventClick(event);
    }
  }

  let sizeClasses = "px-2 py-1 type-aux";
  if (variant === "compact") {
    sizeClasses = "px-1.5 py-0.5 type-aux";
  } else if (variant === "detailed") {
    sizeClasses = "px-2.5 py-2 type-aux";
  }

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      tabIndex={0}
      role="button"
      aria-label={`${event.title}, ${eventTimeDescription(event)}. Enter para abrir e reagendar.`}
      onClick={() => onEventClick(event)}
      onKeyDown={handleKeyDown}
      style={{ transform: transform ? CSS.Translate.toString(transform) : undefined }}
      className={cx(
        "cursor-grab truncate rounded border-l-[3px] bg-neutral-100 font-sans font-medium text-text transition-colors",
        "hover:bg-neutral-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent",
        color.border,
        sizeClasses,
        isDragging && "cursor-grabbing opacity-60",
      )}
    >
      <span className={cx("mr-1.5 inline-block h-1.5 w-1.5 rounded-full", color.dot)} />
      {event.title}
      {variant === "detailed" && (
        <div className="mt-1 flex items-center gap-1 type-aux text-text-muted">
          <ClockIcon />
          {eventTimeLabel(event)}
        </div>
      )}
    </div>
  );
}

interface DayCellProps {
  id: string;
  children: ReactNode;
  className?: string;
}

function DropZone({ id, children, className }: DayCellProps) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div ref={setNodeRef} className={cx(className, isOver && "bg-mist")}>
      {children}
    </div>
  );
}

interface ViewProps {
  currentDate: Date;
  events: CalendarEvent[];
  onEventClick: (event: CalendarEvent) => void;
  getColor: (value: string) => EventColor;
}

const WEEKDAY_LABELS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

/**
 * Item 2 do plano de fidelidade (feedbacks do dono 12/10): "caber na tela sem scroll" exigiu
 * trocar as 6 semanas fixas (42 dias) por só as semanas que o mês realmente ocupa (5 ou 6) —
 * um mês de 6 semanas não pode mais "roubar" linha de um mês de 5. `grid-rows-[...]` precisa
 * das DUAS classes completas aqui, por extenso: o scanner do Tailwind não executa o
 * template literal, só reconhece string literal presente no código-fonte.
 */
function weeksInMonth(currentDate: Date): number {
  const firstDay = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
  const lastDay = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0);
  const startDate = new Date(firstDay);
  startDate.setDate(startDate.getDate() - startDate.getDay());
  const endDate = new Date(lastDay);
  endDate.setDate(endDate.getDate() + (6 - endDate.getDay()));
  const totalDays = Math.round((endDate.getTime() - startDate.getTime()) / 86_400_000) + 1;
  return totalDays / 7;
}

/**
 * Altura aproximada (px) de um chip compacto dentro da célula do mês (variant "compact" do
 * `EventChip`: ~20px de texto+padding) somada ao `space-y-1` (4px) entre chips — usada só
 * para estimar quantos chips cabem antes de medir a célula de verdade pelo `ResizeObserver`
 * abaixo. Overhead da célula = padding `p-1.5` (12px) + número do dia (`h-6 mb-1`, 28px).
 */
const MONTH_CHIP_ROW_PX = 24;
const MONTH_CELL_HEADER_PX = 40;

function MonthView({ currentDate, events, onEventClick, getColor }: ViewProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [rowHeight, setRowHeight] = useState<number | null>(null);
  const weeksCount = weeksInMonth(currentDate);

  /*
   * Mede a altura real da grade (não da célula isolada, que ainda não existe antes do
   * primeiro render) e divide pelo número de semanas — refeito a cada mudança de tamanho da
   * janela/painel pelo próprio ResizeObserver, sem depender de media query.
   */
  useEffect(() => {
    const node = gridRef.current;
    if (!node) return undefined;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setRowHeight(entry.contentRect.height / weeksCount);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [weeksCount]);

  // Antes da primeira medição (SSR/primeiro paint), mantém os 3 de sempre.
  const maxChipsPerCell = rowHeight
    ? Math.max(1, Math.floor((rowHeight - MONTH_CELL_HEADER_PX) / MONTH_CHIP_ROW_PX))
    : 3;

  const startDate = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
  startDate.setDate(startDate.getDate() - startDate.getDay());
  const days: Date[] = [];
  const cursor = new Date(startDate);
  for (let i = 0; i < weeksCount * 7; i += 1) {
    days.push(new Date(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }

  /**
   * Feedbacks do dono (13/10/2026): dia inteiro vem PRIMEIRO na célula — a célula do Mês só
   * mostra o título (nenhuma variante aqui exibe hora), então a ordem é o único jeito de dar
   * destaque ao evento de dia inteiro.
   */
  const eventsByDay = (day: Date) =>
    events.filter((event) => sameDay(event.startTime, day)).sort(compararPorDiaInteiroPrimeiro);
  const rowsClass =
    weeksCount === 6
      ? "grid-rows-[repeat(6,minmax(0,1fr))]"
      : "grid-rows-[repeat(5,minmax(0,1fr))]";

  return (
    <div className={cx(surfaceCardClass, "flex h-full flex-col overflow-hidden")}>
      <div className="grid flex-shrink-0 grid-cols-7 border-b border-border">
        {WEEKDAY_LABELS.map((day) => (
          <div
            key={day}
            className="border-r border-border p-2 text-center type-eyebrow text-text-muted last:border-r-0"
          >
            {day}
          </div>
        ))}
      </div>
      <div ref={gridRef} className={cx("grid min-h-0 flex-1 grid-cols-7", rowsClass)}>
        {days.map((day) => {
          const dayEvents = eventsByDay(day);
          const isCurrentMonth = day.getMonth() === currentDate.getMonth();
          const isToday = sameDay(day, new Date());
          const hasOverflow = dayEvents.length > maxChipsPerCell;
          const visibleEvents = hasOverflow
            ? dayEvents.slice(0, Math.max(1, maxChipsPerCell - 1))
            : dayEvents.slice(0, maxChipsPerCell);
          const hiddenCount = dayEvents.length - visibleEvents.length;
          return (
            <DropZone
              key={dateKey(day)}
              id={`day::${day.toISOString()}`}
              className={cx(
                "flex min-h-0 flex-col border-b border-r border-border p-1.5 transition-colors last:border-r-0",
                !isCurrentMonth && "bg-neutral-50",
              )}
            >
              <div
                className={cx(
                  "mb-1 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full font-sans type-aux",
                  isToday ? "bg-accent font-semibold text-accent-contrast" : "text-text",
                )}
              >
                {day.getDate()}
              </div>
              <div className="min-h-0 flex-1 space-y-1 overflow-hidden">
                {visibleEvents.map((event) => (
                  <EventChip
                    key={event.id}
                    event={event}
                    onEventClick={onEventClick}
                    getColor={getColor}
                    variant="compact"
                  />
                ))}
                {hiddenCount > 0 && (
                  <div className="font-sans type-aux text-text-muted">+{hiddenCount} mais</div>
                )}
              </div>
            </DropZone>
          );
        })}
      </div>
    </div>
  );
}

// `min-h-14` = 3.5rem = 56px — usado só para calcular o scroll inicial (08:00), a altura
// real da linha continua vindo da classe Tailwind, nunca de um cálculo de viewport.
const WEEK_HOUR_PX = 56;

function WeekView({ currentDate, events, onEventClick, getColor }: ViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const startOfWeek = new Date(currentDate);
  startOfWeek.setDate(currentDate.getDate() - currentDate.getDay());
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(startOfWeek);
    day.setDate(startOfWeek.getDate() + i);
    return day;
  });
  const hours = Array.from({ length: 24 }, (_, i) => i);

  // Feedbacks do dono (13/10/2026): dia inteiro não entra na grade de horas.
  const eventsForSlot = (day: Date, hour: number) =>
    events.filter(
      (event) =>
        !event.allDay && sameDay(event.startTime, day) && event.startTime.getHours() === hour,
    );
  const allDayEventsForDay = (day: Date) =>
    events.filter((event) => event.allDay && sameDay(event.startTime, day));
  const hasAnyAllDay = weekDays.some((day) => allDayEventsForDay(day).length > 0);

  // Item 2 do plano (feedbacks do dono 12/10): abre em 08:00 em vez do topo (00:00) — o
  // cabeçalho dos dias e a faixa "Dia inteiro" ficam fora do `scrollRef`, que contém só a
  // grade de horas (ver retorno da função, abaixo).
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 8 * WEEK_HOUR_PX;
  }, [currentDate]);

  return (
    <div className={cx(surfaceCardClass, "flex h-full flex-col overflow-hidden")}>
      <div className="grid flex-shrink-0 grid-cols-8 border-b border-border bg-surface">
        <div className="border-r border-border p-2 text-center type-eyebrow text-text-muted">
          Hora
        </div>
        {weekDays.map((day) => (
          <div
            key={dateKey(day)}
            className="border-r border-border p-2 text-center type-eyebrow text-text last:border-r-0"
          >
            <div>{day.toLocaleDateString("pt-BR", { weekday: "short" })}</div>
            <div className="font-sans type-aux text-text-muted">
              {day.toLocaleDateString("pt-BR", { day: "numeric", month: "short" })}
            </div>
          </div>
        ))}
      </div>
      {/*
       * Feedbacks do dono (13/10/2026): faixa "Dia inteiro" depois do cabeçalho dos dias,
       * ambos fora do `scrollRef` e fixos no topo enquanto a grade rola — sem entrar na
       * conta de `scrollTop` que abre a grade em 08:00. Só aparece quando a semana tem pelo
       * menos um evento de dia inteiro.
       */}
      {hasAnyAllDay && (
        <div className="grid flex-shrink-0 grid-cols-8 border-b border-border">
          <div className="border-r border-border p-2 text-center type-eyebrow text-text-muted">
            Dia inteiro
          </div>
          {weekDays.map((day) => (
            <div
              key={`${dateKey(day)}-allday`}
              className="min-h-8 space-y-1 border-r border-border p-1 last:border-r-0"
            >
              {allDayEventsForDay(day).map((event) => (
                <EventChip
                  key={event.id}
                  event={event}
                  onEventClick={onEventClick}
                  getColor={getColor}
                  variant="compact"
                />
              ))}
            </div>
          ))}
        </div>
      )}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-x-auto overflow-y-auto">
        <div className="grid grid-cols-8">
          {hours.map((hour) => (
            <div key={hour} className="contents">
              <div className="border-b border-r border-border p-1 font-sans type-aux text-text-muted">
                {hour.toString().padStart(2, "0")}:00
              </div>
              {weekDays.map((day) => (
                <DropZone
                  key={`${dateKey(day)}-${hour}`}
                  id={`slot::${day.toISOString()}::${hour}`}
                  className="min-h-14 border-b border-r border-border p-0.5 transition-colors last:border-r-0"
                >
                  <div className="space-y-1">
                    {eventsForSlot(day, hour).map((event) => (
                      <EventChip
                        key={event.id}
                        event={event}
                        onEventClick={onEventClick}
                        getColor={getColor}
                        variant="default"
                      />
                    ))}
                  </div>
                </DropZone>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// `min-h-16` = 4rem = 64px — mesmo papel de WEEK_HOUR_PX, só para o scroll inicial.
const DAY_HOUR_PX = 64;

function DayView({ currentDate, events, onEventClick, getColor }: ViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const hours = Array.from({ length: 24 }, (_, i) => i);
  // Feedbacks do dono (13/10/2026): dia inteiro não entra na grade de horas.
  const eventsForHour = (hour: number) =>
    events.filter(
      (event) =>
        !event.allDay &&
        sameDay(event.startTime, currentDate) &&
        event.startTime.getHours() === hour,
    );
  const allDayEvents = events.filter(
    (event) => event.allDay && sameDay(event.startTime, currentDate),
  );

  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 8 * DAY_HOUR_PX;
  }, [currentDate]);

  return (
    <div className={cx(surfaceCardClass, "flex h-full flex-col overflow-hidden")}>
      {/* Mesma faixa da Semana (ver `WeekView`), fora do contêiner que rola em 08:00. */}
      {allDayEvents.length > 0 && (
        <div className="flex flex-shrink-0 border-b border-border">
          <div className="w-16 flex-shrink-0 border-r border-border p-2 font-sans type-aux text-text-muted">
            Dia inteiro
          </div>
          <div className="flex-1 space-y-1.5 p-1.5">
            {allDayEvents.map((event) => (
              <EventChip
                key={event.id}
                event={event}
                onEventClick={onEventClick}
                getColor={getColor}
                variant="default"
              />
            ))}
          </div>
        </div>
      )}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {hours.map((hour) => (
          <div key={hour} className="flex border-b border-border last:border-b-0">
            <div className="w-16 flex-shrink-0 border-r border-border p-2 font-sans type-aux text-text-muted">
              {hour.toString().padStart(2, "0")}:00
            </div>
            <DropZone
              id={`slot::${currentDate.toISOString()}::${hour}`}
              className="min-h-16 flex-1 p-1.5 transition-colors"
            >
              <div className="space-y-1.5">
                {eventsForHour(hour).map((event) => (
                  <EventChip
                    key={event.id}
                    event={event}
                    onEventClick={onEventClick}
                    getColor={getColor}
                    variant="detailed"
                  />
                ))}
              </div>
            </DropZone>
          </div>
        ))}
      </div>
    </div>
  );
}

function ListView({ events, onEventClick, getColor }: Omit<ViewProps, "currentDate">) {
  // Feedbacks do dono (13/10/2026): dia inteiro antes dos eventos com hora, mesmo comparador do Mês.
  const sorted = [...events].sort(compararPorDiaInteiroPrimeiro);
  const grouped = sorted.reduce<Record<string, CalendarEvent[]>>((acc, event) => {
    const key = event.startTime.toLocaleDateString("pt-BR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    acc[key] ??= [];
    acc[key].push(event);
    return acc;
  }, {});

  if (sorted.length === 0) {
    return (
      <div className={cx(surfaceCardClass, "p-8 text-center font-sans text-xs text-text-muted")}>
        Nenhum evento encontrado
      </div>
    );
  }

  return (
    <div className={cx(surfaceCardClass, "h-full space-y-5 overflow-y-auto p-4")}>
      {Object.entries(grouped).map(([date, dateEvents]) => (
        <div key={date} className="space-y-2">
          <h3 className="type-sub-title text-text-muted">{date}</h3>
          <div className="space-y-2">
            {dateEvents.map((event) => {
              const color = getColor(event.color);
              return (
                <div
                  key={event.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onEventClick(event)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onEventClick(event);
                    }
                  }}
                  className="cursor-pointer rounded-lg border border-border bg-surface p-3 transition-colors hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      className={cx("mt-1 h-2.5 w-2.5 flex-shrink-0 rounded-full", color.dot)}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <h4 className="truncate type-card-title text-text">{event.title}</h4>
                          {event.description && (
                            <p className="mt-0.5 line-clamp-2 font-sans type-aux text-text-muted">
                              {event.description}
                            </p>
                          )}
                        </div>
                        {event.category && <Badge variant="inactive">{event.category}</Badge>}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 font-sans type-aux text-text-muted">
                        <span className="flex items-center gap-1">
                          <ClockIcon />
                          {eventTimeLabel(event)}
                        </span>
                        {event.tags?.map((tag) => (
                          <Badge key={tag} variant="inactive">
                            {tag}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
