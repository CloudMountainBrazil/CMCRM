import { textoDaIA } from "../../shared/textoDaIA.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { Dialog } from "./ui.js";
import {
  Acoes,
  Campo,
  FormDialog,
  Grade,
  Input as CampoDeTexto,
  InputDeReais,
} from "../../shared/Formulario.js";
import { OpportunityMessagingPanel } from "./OpportunityMessagingPanel.js";
import { PresalesPanel } from "./PresalesPanel.js";
import { ValueTrailPanel } from "./ValueTrailPanel.js";
import { usePresalesLiveUpdates } from "./usePresalesLiveUpdates.js";
import { useAbasDoCmpcp } from "./useAbasDoCmpcp.js";
import { resumoDaProposta } from "../proposals/format.js";
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Tabs as RadixTabs } from "radix-ui";
import {
  Activity,
  CalendarClock,
  FileSearch,
  FileSignature,
  FileText,
  History,
  LayoutDashboard,
  MessageSquare,
  MessagesSquare,
  Package,
  Users,
} from "lucide-react";
import {
  HISTORICO_RESTRITO_DESCRICAO,
  HISTORICO_RESTRITO_TITULO,
  entradaDoHistorico,
} from "../../shared/historicoDeAuditoria.js";
import { type AuditLogEntryDto, listAuditLog } from "../../api/audit.js";
import { ApiError } from "../../api/client.js";
import {
  type CommunicationDto,
  type CommunicationStatus,
  listCommunications,
} from "../../api/communications.js";
import {
  type MeetingDto,
  getMeeting,
  listMeetings,
  uploadOpportunityVoiceNote,
} from "../../api/meetings.js";
import {
  deleteOpportunity,
  listOpportunityReopenings,
  listOpportunityTimeline,
  type OpportunityTimelineItemDto,
  getOpportunity,
  moveOpportunityStage,
  type MoveOpportunityStagePayload,
  opportunityOriginLabel,
  OPPORTUNITY_ORIGIN_LABEL,
  OPPORTUNITY_ORIGINS,
  type OpportunityListItemDto,
  type OpportunityReopeningDto,
  rerouteOpportunity,
  updateOpportunity,
} from "../../api/opportunities.js";
import {
  DEAL_TYPE_LABEL,
  listPipelines,
  type PipelineDto,
  type PipelineStageDto,
} from "../../api/pipelines.js";
import { ActivityTimeline } from "../activities/ActivityTimeline.js";
import { DocumentsPanel } from "../documents/DocumentsPanel.js";
import {
  MEETING_STATUS_LABEL,
  MEETING_STATUS_VARIANT,
  formatMeetingDateLabel,
} from "../meetings/format.js";
import { ProposalsPanel } from "../proposals/ProposalsPanel.js";
import { EnrichmentSuggestionsPanel } from "./EnrichmentSuggestionsPanel.js";
import { OpportunityProductsPanel } from "./OpportunityProductsPanel.js";
import { StakeholdersPanel } from "./StakeholdersPanel.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import {
  OPPORTUNITY_RISK_BADGE_VARIANT,
  OPPORTUNITY_RISK_LABEL,
  ehGanhoNovo,
  dadosDaData,
  formatCloseDate,
  formatCurrencyBRL,
  initialCloseDateValue,
  avisoDeDataFutura,
  pedeData,
  rotuloDaData,
  opportunityRiskLevel,
  opportunityValueNumber,
  outcomeBadge,
} from "./format.js";
import { CampoJustificativa, ClosedBanner, formatDiaDaVenda } from "./DataDaVenda.js";
import { CampoMotivoDaPerda } from "./CampoMotivoDaPerda.js";
import { lerPrevia } from "./previa.js";
import { nomeNoCatalogo } from "../../shared/vertical.js";
import {
  AvisoSemVertical,
  catalogoVazio,
  useVerticals,
  VerticalFields,
  type EscolhaDeVertical,
} from "../../shared/VerticalFields.js";
import { AccountCard, CardEmpty, ListRow } from "../../shared/DetailCard.js";
import { CustomFieldsDetailSection } from "../../shared/CustomFieldsSection.js";
import { podeTrocarResponsavel, useShellData } from "../../shell/useSession.js";
import { ProximaAcaoPedida } from "./DefinirProximaAcaoDialog.js";
import { TrocarResponsavelDialog } from "../../shared/TrocarResponsavelDialog.js";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { lerNumero } from "../../shared/numero.js";
import { BotaoArquivo } from "../../shared/BotaoArquivo.js";
import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";

/** Variante do selo local — equivalente ao `BadgeVariant` do pacote compartilhado, sem importar de lá. */
export type BadgeVariant = "success" | "warning" | "danger" | "inactive";

const badgeToneClasses: Record<BadgeVariant, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  inactive: "bg-inactive-bg text-inactive",
};

const badgeDotClasses: Record<BadgeVariant, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  inactive: "bg-inactive",
};

/** Selo local — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 type-badge ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

type ButtonVariant = "primary" | "secondary" | "danger";

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
  danger: "border-danger bg-surface text-danger hover:bg-danger-bg",
};

/** Botão local — mesmo papel do `Button` do pacote compartilhado, sem o import. */
function Button({
  variant = "primary",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-button transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className ?? ""}`}
      {...props}
    />
  );
}

/** Campo local — mesmo papel do `Input` do pacote compartilhado, sem o import. */
function Input({
  error,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { error?: boolean }) {
  return (
    <input
      className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${error ? "border-danger" : "border-border-strong"} ${className ?? ""}`}
      {...props}
    />
  );
}

/** Vazio de rota local — mesmo papel do `EmptyState` do pacote compartilhado, sem o import. */
function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
      {action ? <div className="pt-2">{action}</div> : null}
    </div>
  );
}

/** Esqueleto de carregamento local — mesmo papel do `SkeletonStack` do pacote compartilhado, sem o import. */
function SkeletonStack({ widths }: { widths: string[] }) {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

interface TabItem {
  value: string;
  label: string;
  content: ReactNode;
  icon?: ReactNode;
  /** Esconde o rotulo de texto (nome acessivel segue via `sr-only` + `title`) -- hoje so a aba PreSales usa, que mostra a logo sozinha. */
  hideLabel?: boolean;
}

/**
 * Abas locais — `radix-ui` direto (mesma técnica já usada por `InfoPopover` nesta pasta), sem o
 * `Tabs` do pacote compartilhado e sem a camada de animação (`motion/react`), que não é
 * dependência direta de `apps/web`. Decisão do dono em 11/10 (D.. aba endereçável por `?tab=`):
 * passou a ser controlado por `value`/`onValueChange` — quem decide a aba ativa é
 * `OpportunityDetailPage`, não mais um `useState` interno aqui.
 */
function Tabs({
  items,
  ariaLabel,
  value,
  onValueChange,
}: {
  items: TabItem[];
  ariaLabel: string;
  value: string;
  onValueChange: (value: string) => void;
}) {
  return (
    <RadixTabs.Root value={value} onValueChange={onValueChange}>
      <RadixTabs.List
        aria-label={ariaLabel}
        className="flex flex-shrink-0 gap-1 overflow-x-auto rounded-full bg-mist p-1"
      >
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            title={item.hideLabel ? item.label : undefined}
            className="group relative flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 type-button-sm text-text-soft [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:flex-shrink-0 hover:text-text data-[state=active]:bg-accent data-[state=active]:font-semibold data-[state=active]:text-accent-contrast"
          >
            <span aria-hidden="true">{item.icon}</span>
            <span className={item.hideLabel ? "sr-only" : undefined}>{item.label}</span>
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {items.map((item) => (
        <RadixTabs.Content
          key={item.value}
          value={item.value}
          className="pt-4 font-sans type-aux text-text"
        >
          {item.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}

const COMMUNICATION_STATUS_LABEL: Record<CommunicationStatus, string> = {
  aguardando_humano: "Aguardando humano",
  em_atendimento: "Em atendimento",
  resolvida: "Resolvida",
};

const COMMUNICATION_STATUS_VARIANT: Record<CommunicationStatus, BadgeVariant> = {
  aguardando_humano: "warning",
  em_atendimento: "success",
  resolvida: "inactive",
};

interface PendingAdvance {
  targetStageId: string;
  nextAction: string;
  expectedCloseDate: string;
  outcomeReason: string;
  justification?: string;
}

/** CMCRM-026: "Editar" não existia em lugar nenhum (nem no Kanban) — campos mínimos, sem
 * `companyId`/`dealType`/`ownerUserId` (reclassificar tem seu próprio botão "Mover para…", e
 * reatribuir dono tem a fila dedicada de oportunidades sem dono; editar aqui não deve pular
 * nenhum dos dois fluxos). */
interface EditOpportunityForm {
  name: string;
  value: string;
  origin: string;
  vertical: EscolhaDeVertical;
}

interface OpportunityCoreData {
  opportunity: OpportunityListItemDto;
  pipelines: PipelineDto[];
  meetings: MeetingDto[];
  communications: CommunicationDto[];
}

/**
 * Fase 2.5 (doc 18 §2.5 item 1): busca oportunidade + pipelines + reuniões + comunicações em
 * paralelo, extraída do `useEffect` de carga de `OpportunityDetailPage` (o corpo inline do
 * efeito contribuía para a complexidade cognitiva do componente, cc46 → decomposto). Mesmo
 * contrato de antes: `onError` dispara em qualquer falha (404 real ou erro de rede — o
 * `catch` original também não distinguia), `isCancelled` evita `setState` após desmontagem.
 */
async function loadOpportunityCore(
  opportunityId: string,
  isCancelled: () => boolean,
  onLoaded: (data: OpportunityCoreData) => void,
  onError: () => void,
): Promise<void> {
  try {
    const [opportunityData, pipelinesData, meetingsData, communicationsData] = await Promise.all([
      getOpportunity(opportunityId),
      listPipelines(),
      listMeetings({ opportunityId }),
      listCommunications({ opportunityId }),
    ]);
    if (!isCancelled()) {
      onLoaded({
        opportunity: opportunityData,
        pipelines: pipelinesData,
        meetings: meetingsData,
        communications: communicationsData,
      });
    }
  } catch {
    if (!isCancelled()) onError();
  }
}

/**
 * `GET /audit-log` é restrito a `org_admin` (Fase 11 do Gate F, decisão original) — buscado à
 * parte para um 403 real (perfil sem a permissão) não derrubar o resto da página, só a aba
 * "Histórico" (mesmo padrão de `CompanyDetailPage`). Extraída pelo mesmo motivo de
 * `loadOpportunityCore` acima.
 */
/**
 * O pipeline que ATENDE o tipo de negócio desta oportunidade, quando não é o pipeline em que
 * ela está. `undefined` nos dois casos em que não há nada a oferecer: já está no funil certo,
 * ou nenhum pipeline declara atender aquele tipo. Extraída de `OpportunityDetailPage`
 * (Fase 2.5, doc 18 §2.5 item 1).
 */
function findWrongPipeline(
  pipelines: PipelineDto[],
  opportunity: OpportunityListItemDto,
): PipelineDto | undefined {
  return pipelines.find(
    (pipeline) =>
      pipeline.dealType === opportunity.dealType && pipeline.id !== opportunity.pipelineId,
  );
}

/** Próxima etapa aberta do pipeline, na ordem — extraída de `OpportunityDetailPage`. */
function findNextOpenStage(
  stages: PipelineStageDto[],
  opportunity: OpportunityListItemDto,
): PipelineStageDto | undefined {
  const openStagesOrdered = stages
    .filter(
      (stage) =>
        stage.pipelineId === opportunity.pipelineId && stage.type === "aberta" && stage.isActive,
    )
    .sort((a, b) => a.order - b.order);
  const currentOpenIndex = openStagesOrdered.findIndex(
    (candidate) => candidate.id === opportunity.stageId,
  );
  if (currentOpenIndex < 0 || currentOpenIndex >= openStagesOrdered.length - 1) return undefined;
  return openStagesOrdered[currentOpenIndex + 1];
}

/** Negócio fechado volta para a última etapa aberta do funil dele, com a mesma confirmação. */
function reabertura(
  stages: PipelineStageDto[],
  opportunity: OpportunityListItemDto,
  abrir: (stage: PipelineStageDto) => void,
): (() => void) | undefined {
  if (opportunity.status === "aberta") return undefined;
  const ultima = stages
    .filter((s) => s.pipelineId === opportunity.pipelineId && s.type === "aberta" && s.isActive)
    .sort((a, b) => b.order - a.order)[0];
  return ultima ? () => abrir(ultima) : undefined;
}

/**
 * Etapa de ganho/perda do MESMO pipeline da oportunidade — CMCRM-026: o detalhe só oferecia
 * "Avançar" (que nunca sai de etapas `aberta`); ganhar/perder só existiam arrastando o cartão
 * no Kanban. Mesmo filtro por `pipelineId` do `findNextOpenStage` (CMCRM-041), para não repetir
 * o mesmo vazamento entre pipelines diferentes.
 */
function findOutcomeStage(
  stages: PipelineStageDto[],
  opportunity: OpportunityListItemDto,
  type: "ganha" | "perdida",
): PipelineStageDto | undefined {
  return stages
    .filter(
      (stage) =>
        stage.pipelineId === opportunity.pipelineId && stage.type === type && stage.isActive,
    )
    .sort((a, b) => a.order - b.order)[0];
}

async function loadAuditTrail(
  opportunityId: string,
  isCancelled: () => boolean,
  onEntries: (items: AuditLogEntryDto[]) => void,
  onForbidden: () => void,
): Promise<void> {
  try {
    const page = await listAuditLog({ entityTable: "opportunities", entityId: opportunityId });
    if (!isCancelled()) onEntries(page.items);
  } catch (err) {
    if (!isCancelled() && err instanceof ApiError && err.status === 403) onForbidden();
  }
}

type AdvancePayload = Omit<MoveOpportunityStagePayload, "stageId">;

/**
 * Fase 2.5 (doc 18 §2.5 item 1): monta o payload de avanço a partir dos campos do formulário
 * pendente, extraída de `submitAdvance` (função aninhada contribuía para a complexidade
 * cognitiva de `OpportunityDetailPage`, cc46 → decomposto). `null` = campo obrigatório não
 * preenchido, mesmo critério de validação de antes.
 */
function buildAdvancePayload(
  stage: PipelineStageDto,
  pendingAdvance: PendingAdvance,
  status: string,
): AdvancePayload | null {
  const payload: AdvancePayload = {};
  if (stage.requiresNextAction) {
    if (!pendingAdvance.nextAction.trim()) return null;
    payload.nextAction = pendingAdvance.nextAction.trim();
  }
  // D-GANHO-PERDA (dono, 08/11/2026): ganho também exige data de fechamento, não só as
  // etapas que o pipeline já marcava com `requiresExpectedCloseDate` — o backend
  // (`moveStage`) recusa sem ela; aqui é o mesmo campo pedido ANTES do 400, não um
  // segundo round-trip.
  const data = dadosDaData(
    stage,
    status,
    pendingAdvance.expectedCloseDate,
    pendingAdvance.justification,
  );
  if (!data) return null;
  Object.assign(payload, data);
  if (stage.type === "perdida") {
    if (!pendingAdvance.outcomeReason.trim()) return null;
    payload.outcomeReason = pendingAdvance.outcomeReason.trim();
  }
  return payload;
}

/**
 * Fase 2.5 (doc 18 §2.5 item 1): campos condicionais do formulário de avanço pendente,
 * extraídos da IIFE original dentro do `return` de `OpportunityDetailPage` (cc46 → decomposto
 * em subcomponentes). Nenhuma marcação JSX mudou.
 */
function PendingAdvanceFields({
  pendingAdvance,
  stage,
  onChangeNextAction,
  onChangeCloseDate,
  onChangeOutcomeReason,
  onChangeJustification,
  statusAtual,
}: {
  onChangeJustification: (value: string) => void;
  statusAtual: string;
  pendingAdvance: PendingAdvance;
  stage: PipelineStageDto | undefined;
  onChangeNextAction: (value: string) => void;
  onChangeCloseDate: (value: string) => void;
  onChangeOutcomeReason: (value: string) => void;
}) {
  if (!stage) return null;
  return (
    <>
      {stage.requiresNextAction ? (
        <label className="flex flex-col gap-1.5 font-sans">
          <span className="type-eyebrow text-text-soft">Próxima ação</span>
          <Input
            value={pendingAdvance.nextAction}
            onChange={(event) => onChangeNextAction(event.target.value)}
            error={pendingAdvance.nextAction.trim().length === 0}
          />
        </label>
      ) : null}
      {pedeData(stage) ? (
        <label className="flex flex-col gap-1.5 font-sans">
          <span className="type-eyebrow text-text-soft">{rotuloDaData(stage, statusAtual)}</span>
          <Input
            type="date"
            value={pendingAdvance.expectedCloseDate}
            onChange={(event) => onChangeCloseDate(event.target.value)}
            error={stage.type !== "aberta" && pendingAdvance.expectedCloseDate.trim().length === 0}
          />
          {avisoDeDataFutura(stage, pendingAdvance.expectedCloseDate, statusAtual) ? (
            <span role="status" className="font-sans type-aux text-warning">
              {avisoDeDataFutura(stage, pendingAdvance.expectedCloseDate, statusAtual)}
            </span>
          ) : null}
        </label>
      ) : null}
      {ehGanhoNovo(stage, statusAtual) ? (
        <CampoJustificativa
          id="avanco-justificativa"
          data={pendingAdvance.expectedCloseDate}
          value={pendingAdvance.justification ?? ""}
          mostrarErro
          onChange={onChangeJustification}
        />
      ) : null}
      {stage.type === "perdida" ? (
        <CampoMotivoDaPerda
          id="avanco-motivo"
          value={pendingAdvance.outcomeReason}
          mostrarErro
          onChange={onChangeOutcomeReason}
        />
      ) : null}
    </>
  );
}

/** Bloco inteiro do formulário de avanço pendente (aviso + campos + ações) — extraído de `OpportunityDetailPage`. */
function PendingAdvanceBlock({
  pendingAdvance,
  stages,
  onChangeNextAction,
  onChangeCloseDate,
  onChangeOutcomeReason,
  onChangeJustification,
  statusAtual,
  erro,
  onCancel,
  onSubmit,
}: {
  onChangeJustification: (value: string) => void;
  statusAtual: string;
  erro: string | null;
  pendingAdvance: PendingAdvance;
  stages: PipelineStageDto[];
  onChangeNextAction: (value: string) => void;
  onChangeCloseDate: (value: string) => void;
  onChangeOutcomeReason: (value: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const stage = stages.find((s) => s.id === pendingAdvance.targetStageId);
  // Quem tinha o foco quando o bloco montou (botão Ganhar/Perder/Avançar ou o sino). O Radix sem
  // Trigger não sabe devolver o foco sozinho, então o retorno é explícito (ver Dialog em ui.tsx).
  const openerRef = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  // HML85c: diálogo modal do projeto (Radix, `./ui.tsx`) — o foco entra, fica preso, Esc cancela
  // e devolve o foco a quem estava focado; role="dialog", aria-modal e aria-labelledby (Title).
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={`Confirmar mudança para ${stage?.name ?? ""}?`}
      description="Preencha os campos abaixo, se houver algum, e confirme para continuar — isto muda a etapa da oportunidade."
      className="max-w-[560px]"
      onCloseAutoFocus={(event) => {
        const opener = openerRef.current;
        if (opener?.isConnected && opener !== document.body) {
          event.preventDefault();
          opener.focus();
        }
      }}
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancelar
          </Button>
          <Button variant="primary" onClick={onSubmit}>
            Confirmar
          </Button>
        </div>
      }
    >
      <div className="formulario flex flex-col gap-3">
        {erro ? <InlineError message={erro} variant="banner" /> : null}
        <PendingAdvanceFields
          statusAtual={statusAtual}
          onChangeJustification={onChangeJustification}
          pendingAdvance={pendingAdvance}
          stage={stage}
          onChangeNextAction={onChangeNextAction}
          onChangeCloseDate={onChangeCloseDate}
          onChangeOutcomeReason={onChangeOutcomeReason}
        />
      </div>
    </Dialog>
  );
}

/**
 * Bloco de edição (nome/valor/origem) — CMCRM-026: reusa `updateOpportunity` (`PATCH
 * /opportunities/:id`), que já existia no cliente da API sem nenhuma tela que o chamasse.
 * Popup da peça comum, como o de editar empresa (padrão CMPCP §5: registro curto em popup).
 */
function EditOpportunityBlock({
  form,
  submitting,
  error,
  onChangeName,
  onChangeValue,
  onChangeOrigin,
  onChangeVertical,
  textoAntigo,
  onCancel,
  onSubmit,
}: {
  form: EditOpportunityForm;
  submitting: boolean;
  error: string | null;
  onChangeName: (value: string) => void;
  onChangeValue: (value: string) => void;
  onChangeOrigin: (value: string) => void;
  onChangeVertical: (value: EscolhaDeVertical) => void;
  textoAntigo?: string | null;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const semNome = form.name.trim().length === 0;
  const { verticals, falhou } = useVerticals(true);
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title="Editar oportunidade"
      tamanho="longo"
      initialFocusId="edit-opportunity-name"
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <Grade>
          <Campo
            label="Nome"
            htmlFor="edit-opportunity-name"
            largura="metade"
            error={semNome}
            help={semNome ? "Informe o nome." : undefined}
          >
            <CampoDeTexto
              id="edit-opportunity-name"
              value={form.name}
              onChange={(event) => onChangeName(event.target.value)}
              error={semNome}
            />
          </Campo>
          <Campo label="Valor" htmlFor="edit-opportunity-value" largura="curto">
            <InputDeReais
              id="edit-opportunity-value"
              placeholder="0,00"
              value={form.value}
              onChange={(event) => onChangeValue(event.target.value)}
            />
          </Campo>
          <Campo label="Origem" htmlFor="edit-opportunity-origin" largura="curto">
            {/* CMCRM-014: lista fechada (D-LEGADO do dono, 08/11/2026) — era texto livre, e
              "Indicacao"/"Indicação" viravam duas chaves na pizza de origem. */}
            <select
              id="edit-opportunity-origin"
              className="border-border-strong bg-surface text-text"
              value={form.origin}
              onChange={(event) => onChangeOrigin(event.target.value)}
            >
              <option value="">Não informado</option>
              {OPPORTUNITY_ORIGINS.map((value) => (
                <option key={value} value={value}>
                  {OPPORTUNITY_ORIGIN_LABEL[value]}
                </option>
              ))}
              {form.origin === "lead-convertido" ? (
                <option value="lead-convertido">
                  {OPPORTUNITY_ORIGIN_LABEL["lead-convertido"]}
                </option>
              ) : null}
              {form.origin === "presales" ? (
                <option value="presales">{OPPORTUNITY_ORIGIN_LABEL["presales"]}</option>
              ) : null}
            </select>
          </Campo>
          <VerticalFields
            idPrefix="edit-opportunity"
            verticals={verticals}
            falhou={falhou}
            value={form.vertical}
            onChange={onChangeVertical}
            textoAntigo={textoAntigo}
            opcional
          />
        </Grade>
        {catalogoVazio(verticals) ? <AvisoSemVertical /> : null}
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Salvar" enviando={submitting} onCancelar={onCancel} />
      </form>
    </FormDialog>
  );
}

/**
 * CMCRM-026 (QA F4, 10/11/2026) — D-EXCLUIR-OPORTUNIDADE (dono, 08/11/2026): confirmação +
 * auditoria, mesmo estilo de bloco inline do `PendingAdvanceBlock`/`EditOpportunityBlock`
 * (este arquivo não usa diálogo modal). A auditoria não é um passo extra desta tela — o
 * `UPDATE` de `deleted_at` já cai no trigger genérico `audit_opportunities` no servidor.
 */
function DeleteOpportunityBlock({
  opportunityName,
  submitting,
  error,
  onCancel,
  onSubmit,
}: {
  opportunityName: string;
  submitting: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2.5 rounded-lg border border-danger bg-danger-bg px-3.5 py-2.5 font-sans type-aux text-danger">
        <span aria-hidden="true">⚠</span>
        <span>
          Excluir "{opportunityName}"? A oportunidade some das telas e relatórios — ganha/perdida
          não se desfazem, e esta ação não tem como ser desfeita depois de confirmada.
        </span>
      </div>
      <div className="flex max-w-[420px] flex-col gap-3 rounded-lg border border-border bg-surface px-3.5 py-3">
        {error ? <InlineError message={error} /> : null}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={submitting}>
            Cancelar
          </Button>
          <Button variant="danger" onClick={onSubmit} disabled={submitting}>
            {submitting ? "Excluindo…" : "Excluir"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Trocar o responsável (negócio aberto) e reabrir (negócio fechado). */
function AcoesDeResponsavelEReabertura({
  opportunity,
  onOwnerChanged,
  onReopen,
}: {
  opportunity: OpportunityListItemDto;
  onOwnerChanged: (atualizado: OpportunityListItemDto) => void;
  onReopen?: () => void;
}) {
  const usuario = useShellData().user;
  const escrita = useEscritaBloqueada();
  if (opportunity.status !== "aberta") {
    if (!onReopen) return null;
    return (
      <Button
        variant="secondary"
        onClick={onReopen}
        disabled={escrita.desabilitado}
        title={escrita.dica}
      >
        Reabrir
      </Button>
    );
  }
  if (!podeTrocarResponsavel(usuario, opportunity)) return null;
  return (
    <TrocarResponsavelDialog
      negocios={[opportunity]}
      trigger={
        <Button variant="secondary" disabled={escrita.desabilitado} title={escrita.dica}>
          Trocar responsável
        </Button>
      }
      onTrocado={([atualizado]) => atualizado && onOwnerChanged(atualizado)}
    />
  );
}

/** Cabeçalho (nome/badge/ações/resumo) — extraído de `OpportunityDetailPage`. */
function OpportunityHeader({
  opportunity,
  closedBadge,
  isClosed,
  wrongPipeline,
  nextStage,
  winStage,
  loseStage,
  rerouting,
  rerouteError,
  onReroute,
  onAdvance,
  onWin,
  onLose,
  onEdit,
  podeExcluir,
  onDelete,
  onOwnerChanged,
  onReopen,
}: {
  opportunity: OpportunityListItemDto;
  closedBadge: ReturnType<typeof outcomeBadge>;
  isClosed: boolean;
  wrongPipeline: PipelineDto | undefined;
  nextStage: PipelineStageDto | undefined;
  winStage: PipelineStageDto | undefined;
  loseStage: PipelineStageDto | undefined;
  rerouting: boolean;
  rerouteError: string | null;
  onReroute: () => void;
  onAdvance: () => void;
  onWin: () => void;
  onLose: () => void;
  onEdit: () => void;
  /** D-EXCLUIR-OPORTUNIDADE (dono, 08/11/2026): só Administrador da Organização. */
  podeExcluir: boolean;
  onDelete: () => void;
  onOwnerChanged: (atualizado: OpportunityListItemDto) => void;
  /** Ausente quando o funil não tem etapa aberta para onde voltar. */
  onReopen?: () => void;
}) {
  const escrita = useEscritaBloqueada();
  const linhaDeContexto = [
    opportunity.stageName,
    formatCurrencyBRL(opportunityValueNumber(opportunity), opportunity.currency),
    isClosed ? undefined : `Fechamento ${formatCloseDate(opportunity.expectedCloseDate)}`,
    opportunity.ownerName,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex flex-col gap-1">
      {/* PageHeader do pacote compartilhado, inline — único uso nesta página. */}
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-border bg-surface px-4 py-3.5 shadow-sm">
        <div className="min-w-0">
          <div className="type-eyebrow text-text-muted">Oportunidade</div>
          <h2 className="type-page-title text-text">
            {opportunity.name} · {opportunity.companyName}
          </h2>
          <p className="mt-0.5 font-sans text-xs text-text-soft">
            <span className="flex flex-wrap items-center gap-2">
              {closedBadge ? (
                <Badge variant={closedBadge.variant}>{closedBadge.label}</Badge>
              ) : null}
              <span>{linhaDeContexto}</span>
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ComEscrita>
            <AcoesDeResponsavelEReabertura
              opportunity={opportunity}
              onOwnerChanged={onOwnerChanged}
              onReopen={onReopen}
            />
            {/*
            Doc 14 Fase 5 escopo 2: reclassificar o tipo NÃO move a oportunidade (regra da
            migration 0052 — negócio real não troca de funil sozinho). Este botão é a ação
            humana explícita que move, e só aparece quando há de fato outro destino.
          */}
            {!isClosed && wrongPipeline ? (
              <Button
                variant="secondary"
                onClick={onReroute}
                disabled={rerouting || escrita.desabilitado}
                title={escrita.dica}
              >
                {rerouting ? "Movendo…" : `Mover para ${wrongPipeline.name}`}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              onClick={onEdit}
              disabled={escrita.desabilitado}
              title={escrita.dica}
            >
              Editar
            </Button>
            {/*
            CMCRM-026: ganhar/perder só existiam arrastando o cartão no Kanban — o detalhe só
            tinha "Avançar", que nunca sai de uma etapa `aberta`. Mesmos destinos (filtrados
            pelo pipeline da própria oportunidade, `findOutcomeStage`), mesmo diálogo de
            confirmação que "Avançar" já usa.
          */}
            {!isClosed && loseStage ? (
              <Button
                variant="danger"
                onClick={onLose}
                disabled={escrita.desabilitado}
                title={escrita.dica}
              >
                Perder
              </Button>
            ) : null}
            {!isClosed && winStage ? (
              <Button
                variant="secondary"
                onClick={onWin}
                disabled={escrita.desabilitado}
                title={escrita.dica}
              >
                Ganhar
              </Button>
            ) : null}
            {!isClosed && nextStage ? (
              <Button
                variant="primary"
                onClick={onAdvance}
                disabled={escrita.desabilitado}
                title={escrita.dica}
              >
                Avançar
              </Button>
            ) : null}
          </ComEscrita>
          {!isClosed && podeExcluir ? (
            <Button
              variant="danger"
              onClick={onDelete}
              disabled={escrita.desabilitado}
              title={escrita.dica}
            >
              Excluir
            </Button>
          ) : null}
        </div>
      </header>
      {rerouteError ? <InlineError message={rerouteError} /> : null}
    </div>
  );
}

/** Banner de "oportunidade fechada" — extraído de `OpportunityDetailPage`. */
/** 0174: vertical e subvertical; o texto antigo só aparece enquanto não ligado ao cadastro. */
function VerticalRows({ opportunity }: { opportunity: OpportunityListItemDto }) {
  if (!opportunity.verticalName) {
    return (
      <>
        <ListRow name="Vertical" meta="Sem vertical" />
        {opportunity.verticalText ? (
          <ListRow name="Informada antes" meta={opportunity.verticalText} />
        ) : null}
      </>
    );
  }
  return (
    <>
      <ListRow
        name="Vertical"
        meta={nomeNoCatalogo(opportunity.verticalName, opportunity.verticalActive)}
      />
      <ListRow
        name="Subvertical"
        meta={
          opportunity.subverticalName
            ? nomeNoCatalogo(opportunity.subverticalName, opportunity.subverticalActive)
            : "—"
        }
      />
    </>
  );
}

/** Aba "Visão geral" — extraída de `OpportunityDetailPage`. */
function OverviewTab({
  opportunity,
  riskLevel,
  isClosed,
  refreshKey,
}: {
  refreshKey: number;
  opportunity: OpportunityListItemDto;
  riskLevel: ReturnType<typeof opportunityRiskLevel>;
  isClosed: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <AccountCard title="Situação atual">
        {opportunity.latestProposalSummary ? (
          <p className="font-sans type-body text-text">
            {resumoDaProposta(
              opportunity.latestProposalSummary,
              opportunity.latestProposalPresalesEstado,
            )}
          </p>
        ) : (
          <CardEmpty>Sem resumo de situação registrado para esta oportunidade ainda.</CardEmpty>
        )}
      </AccountCard>
      <AccountCard title="Detalhes comerciais">
        <ListRow name="Etapa" meta={opportunity.stageName} />
        <ListRow name="Tipo de negócio" meta={DEAL_TYPE_LABEL[opportunity.dealType]} />
        <VerticalRows opportunity={opportunity} />
        <ListRow
          name="Valor"
          meta={formatCurrencyBRL(opportunityValueNumber(opportunity), opportunity.currency)}
        />
        <ListRow name="Origem" meta={opportunityOriginLabel(opportunity.origin)} />
        {opportunity.presalesUserName ? (
          <ListRow name="Pré-vendas" meta={opportunity.presalesUserName} />
        ) : null}
      </AccountCard>
      <AccountCard title="Campos personalizados">
        <CustomFieldsDetailSection entityType="opportunity" entityId={opportunity.id} />
      </AccountCard>
      <AccountCard title={isClosed ? "Encerramento" : "Próxima ação"}>
        {isClosed ? (
          <ListRow
            name={
              opportunity.status === "ganha"
                ? `Venda em ${formatDiaDaVenda(opportunity.saleClosedAt)}`
                : formatCloseDate(opportunity.expectedCloseDate)
            }
            meta={opportunity.outcomeReason ?? undefined}
          />
        ) : opportunity.nextAction ? (
          <ListRow name={opportunity.nextAction} meta={opportunity.ownerName ?? undefined} />
        ) : (
          <CardEmpty>Nenhuma próxima ação registrada.</CardEmpty>
        )}
      </AccountCard>
      {/*
        F4 do doc 16 (D21): a trilha fica na Visão geral, ao lado do card que mostra o Valor, porque
        é ela que EXPLICA aquele número. O valor vindo do Pre-Sales sobrescreve o do vendedor; sem a
        trilha aqui, ele abriria a oportunidade e encontraria um número que não digitou, sem nada
        dizendo quem o mudou.
      */}
      <ValueTrailPanel key={refreshKey} opportunityId={opportunity.id} />
      <AccountCard title="Riscos">
        <div className="flex items-center justify-between">
          <span className="type-eyebrow text-text-muted">Nível</span>
          <Badge variant={OPPORTUNITY_RISK_BADGE_VARIANT[riskLevel]}>
            {OPPORTUNITY_RISK_LABEL[riskLevel]}
          </Badge>
        </div>
        {opportunity.risks && opportunity.risks.length > 0 ? (
          opportunity.risks.map((risk, index) => (
            <div key={index} className="flex items-start gap-1.5 font-sans type-aux text-warning">
              <span aria-hidden="true">⚠</span>
              <span>{textoDaIA(risk)}</span>
            </div>
          ))
        ) : (
          <CardEmpty>Nenhum risco registrado no momento.</CardEmpty>
        )}
      </AccountCard>
    </div>
  );
}

/** Aba "Comunicações" — extraída de `OpportunityDetailPage`. */
function CommunicationsTab({
  communications,
  onOpenQueue,
}: {
  communications: CommunicationDto[];
  onOpenQueue: () => void;
}) {
  if (communications.length === 0) {
    return (
      <EmptyState
        title="Nenhuma conversa vinculada"
        description="Comunicações associadas a esta oportunidade aparecem aqui."
      />
    );
  }
  return (
    <AccountCard title="Conversas vinculadas">
      {communications.map((communication) => (
        // `communications` não tem rota própria por id (a fila em `/app/communications`
        // usa seleção em painel lateral, não navegação) — leva à fila real em vez de um
        // link morto (mesmo padrão de `CompanyDetailPage`).
        <button
          key={communication.id}
          type="button"
          className="flex w-full items-center justify-between gap-2 py-1 text-left hover:text-accent"
          onClick={onOpenQueue}
        >
          <span className="flex-1 font-sans type-body font-semibold text-text">
            {communication.contactName ?? communication.contactPhone} ·{" "}
            {communication.channel === "whatsapp" ? "WhatsApp" : communication.channel}
          </span>
          <Badge variant={COMMUNICATION_STATUS_VARIANT[communication.status]}>
            {COMMUNICATION_STATUS_LABEL[communication.status]}
          </Badge>
        </button>
      ))}
    </AccountCard>
  );
}

/** Aba "Reuniões" (nota de voz + lista) — extraída de `OpportunityDetailPage`. */
function ResultadoDaNota({ meeting }: { meeting: MeetingDto | null }) {
  if (!meeting) return null;
  return (
    <div className="flex items-center gap-2">
      <span className="font-sans type-aux text-text-muted">{meeting.title}:</span>
      <Badge variant={MEETING_STATUS_VARIANT[meeting.status]}>
        {MEETING_STATUS_LABEL[meeting.status]}
      </Badge>
      {meeting.status === "processando" ? (
        <span className="font-sans type-aux text-text-muted">
          processando — esta aba pode ser fechada.
        </span>
      ) : null}
    </div>
  );
}

/** Fase 7 do doc 14 — nota de voz vira reunião real, mesmo pipeline de gravação. */
function NotaDeVoz({
  canRecordAudio,
  voiceNoteRecording,
  voiceNoteBusy,
  voiceNoteError,
  voiceNoteResult,
  onStartRecording,
  onStopRecording,
  onFileChange,
  fileInputRef,
}: {
  canRecordAudio: boolean;
  voiceNoteRecording: boolean;
  voiceNoteBusy: boolean;
  voiceNoteError: string | null;
  voiceNoteResult: MeetingDto | null;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onFileChange: () => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
}) {
  // A nota de voz é transcrita e resumida por IA paga, como a gravação da reunião.
  const podeEscrever = usePodeEscrever();
  const custo = useCustoDeIa(podeEscrever ? "gravacao" : null);
  return (
    <ComEscrita>
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3.5 py-3">
        <h4 className="type-eyebrow text-text-muted">Nota de voz</h4>
        <AvisoDeCustoDeIa custo={custo}>A transcrição e o resumo usam IA.</AvisoDeCustoDeIa>
        <div className="flex flex-wrap items-center gap-2">
          {canRecordAudio ? (
            <Button
              variant={voiceNoteRecording ? "danger" : "secondary"}
              className="px-2.5 py-1 type-button-sm"
              disabled={voiceNoteBusy || (custo.bloqueado && !voiceNoteRecording)}
              onClick={() => (voiceNoteRecording ? onStopRecording() : onStartRecording())}
            >
              {voiceNoteRecording
                ? "Parar gravação"
                : voiceNoteBusy
                  ? "Enviando…"
                  : "Gravar nota de voz"}
            </Button>
          ) : null}
          <span className="font-sans type-aux text-text-muted">
            {canRecordAudio ? "ou" : "Gravação indisponível neste navegador —"} envie um arquivo de
            áudio:
          </span>
          <BotaoArquivo
            inputRef={fileInputRef}
            accept="audio/*"
            disabled={voiceNoteBusy || voiceNoteRecording || custo.bloqueado}
            onChange={onFileChange}
          />
        </div>
        {voiceNoteRecording ? (
          <p className="font-sans type-aux text-warning">
            Gravando… clique em "Parar gravação" quando terminar.
          </p>
        ) : null}
        {voiceNoteError ? <InlineError message={voiceNoteError} className="type-aux" /> : null}
        <ResultadoDaNota meeting={voiceNoteResult} />
      </div>
    </ComEscrita>
  );
}

function MeetingsTab({
  canRecordAudio,
  voiceNoteRecording,
  voiceNoteBusy,
  voiceNoteError,
  voiceNoteResult,
  meetings,
  onStartRecording,
  onStopRecording,
  onFileChange,
  fileInputRef,
  onOpenMeeting,
}: {
  canRecordAudio: boolean;
  voiceNoteRecording: boolean;
  voiceNoteBusy: boolean;
  voiceNoteError: string | null;
  voiceNoteResult: MeetingDto | null;
  meetings: MeetingDto[];
  onStartRecording: () => void;
  onStopRecording: () => void;
  onFileChange: () => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onOpenMeeting: (meetingId: string) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <NotaDeVoz
        {...{
          canRecordAudio,
          voiceNoteRecording,
          voiceNoteBusy,
          voiceNoteError,
          voiceNoteResult,
          onStartRecording,
          onStopRecording,
          onFileChange,
          fileInputRef,
        }}
      />

      {meetings.length === 0 ? (
        <EmptyState
          title="Nenhuma reunião vinculada"
          description="Reuniões associadas a esta oportunidade aparecem aqui."
        />
      ) : (
        <AccountCard title="Reuniões">
          {meetings.map((meeting) => (
            <button
              key={meeting.id}
              type="button"
              className="flex w-full items-center justify-between gap-2 py-1 text-left hover:text-accent"
              onClick={() => onOpenMeeting(meeting.id)}
            >
              <span className="flex-1 font-sans type-body font-semibold text-text">
                {meeting.title} · {formatMeetingDateLabel(meeting.scheduledAt)}
              </span>
              <Badge variant={MEETING_STATUS_VARIANT[meeting.status]}>
                {MEETING_STATUS_LABEL[meeting.status]}
              </Badge>
            </button>
          ))}
        </AccountCard>
      )}
    </div>
  );
}

/**
 * U-INT-14-cmcrm (QA F3, 09/11/2026, INT-021): o diff gravado por `audit_log_capture()`
 * (trigger de banco, migration 0013) é genérico — guarda `stage_id` como o UUID cru, porque o
 * trigger não sabe o que é um "nome de etapa". `summarizeChanges`/`formatFieldValue`
 * (`AdminAuditTrailPage.tsx`, trilha de outra sessão desta fase) também não resolvem, de
 * propósito: são genéricos para QUALQUER tabela/campo, não só `opportunities.stage_id`. Em vez
 * de tornar o util genérico ciente de uma coluna específica, a troca do UUID pelo nome da etapa
 * (já carregado nesta página via `GET /pipelines`) acontece aqui, só para esta aba — o mesmo
 * dado que o Kanban já usa para rotular a etapa.
 */
function withResolvedStageNames(
  changes: AuditLogEntryDto["changes"],
  stageNameById: Map<string, string>,
): AuditLogEntryDto["changes"] {
  function resolve(row: Record<string, unknown> | null): Record<string, unknown> | null {
    if (!row || !("stage_id" in row)) return row;
    const stageId = row.stage_id;
    if (typeof stageId !== "string") return row;
    return { ...row, stage_id: stageNameById.get(stageId) ?? "etapa removida" };
  }
  return { old: resolve(changes.old), new: resolve(changes.new) };
}

/**
 * CRM-G3b: reaberturas visíveis a quem vê a oportunidade (não dependem da trilha de auditoria,
 * restrita ao administrador) — o desfecho desfeito e o motivo da perda não se perdem.
 */
function ReopeningsCard({
  reopenings,
  stageNameById,
}: {
  reopenings: OpportunityReopeningDto[];
  stageNameById: Map<string, string>;
}) {
  if (reopenings.length === 0) return null;
  return (
    <AccountCard title="Reaberturas">
      {reopenings.map((r) => (
        <div
          key={r.id}
          className="flex flex-col gap-0.5 border-b border-border py-1.5 last:border-0"
          data-testid="reopening-row"
        >
          <div className="flex items-center gap-2 font-sans type-aux text-text-muted">
            <span>{formatEventTimestamp(r.changedAt)}</span>
            <span>·</span>
            <span>{r.changedByName ?? "Automático (sistema)"}</span>
          </div>
          <span className="font-sans type-body text-text">
            {`Reaberta (era ${r.previousStatus === "ganha" ? "ganha" : "perdida"}`}
            {r.fromStageId ? ` em ${stageNameById.get(r.fromStageId) ?? "etapa removida"}` : ""}
            {`) para ${stageNameById.get(r.toStageId) ?? "etapa removida"}`}
            {r.previousStatus === "perdida" && r.previousOutcomeReason
              ? `. Motivo da perda: ${r.previousOutcomeReason}`
              : ""}
          </span>
        </div>
      ))}
    </AccountCard>
  );
}

/**
 * CRM-CADEIA (decisão do dono, 14/12/2026): linha do tempo do NEGÓCIO, para todo perfil que vê a
 * oportunidade. Só marcos que o vendedor entende (criação, proposta enviada, aprovações, aceite ou
 * recusa, ganho ou perda, troca de responsável); a trilha técnica completa segue do Administrador.
 */
function BusinessTimelineCard({ timeline }: { timeline: OpportunityTimelineItemDto[] }) {
  if (timeline.length === 0) return null;
  return (
    <AccountCard title="Linha do tempo do negócio">
      {timeline.map((item) => (
        <div
          key={item.id}
          className="flex flex-col gap-0.5 border-b border-border py-1.5 last:border-0"
          data-testid="timeline-row"
        >
          <div className="flex items-center gap-2 font-sans type-aux text-text-muted">
            <span>{formatEventTimestamp(item.at)}</span>
            <span>·</span>
            <span>{item.actorName ?? "Automático (sistema)"}</span>
          </div>
          <span className="font-sans type-body text-text">{item.title}</span>
          {item.detail ? (
            <span className="font-sans type-aux text-text-muted">{textoDaIA(item.detail)}</span>
          ) : null}
        </div>
      ))}
    </AccountCard>
  );
}

/** Aba "Histórico" — linha do tempo do negócio (CRM-CADEIA) + reaberturas (G3b) + trilha de auditoria. */
function HistoryTab({
  auditForbidden,
  auditEntries,
  stages,
  reopenings,
  timeline,
  podeVerTrilha,
}: {
  timeline: OpportunityTimelineItemDto[];
  podeVerTrilha: boolean;
  auditForbidden: boolean;
  auditEntries: AuditLogEntryDto[];
  stages: PipelineStageDto[];
  reopenings: OpportunityReopeningDto[];
}) {
  const stageNameById = new Map(stages.map((stage) => [stage.id, stage.name]));
  return (
    <div className="flex flex-col gap-3">
      <BusinessTimelineCard timeline={timeline} />
      <ReopeningsCard reopenings={reopenings} stageNameById={stageNameById} />
      {podeVerTrilha ? (
        <AuditHistory auditForbidden={auditForbidden} auditEntries={auditEntries} stages={stages} />
      ) : reopenings.length === 0 && timeline.length === 0 ? (
        // Sem trilha para este perfil, sem linha do tempo e sem reaberturas: nunca deixar a aba em branco.
        <EmptyState title={HISTORICO_RESTRITO_TITULO} description={HISTORICO_RESTRITO_DESCRICAO} />
      ) : null}
    </div>
  );
}

function AuditHistory({
  auditForbidden,
  auditEntries,
  stages,
}: {
  auditForbidden: boolean;
  auditEntries: AuditLogEntryDto[];
  stages: PipelineStageDto[];
}) {
  if (auditForbidden) {
    return (
      <EmptyState title={HISTORICO_RESTRITO_TITULO} description={HISTORICO_RESTRITO_DESCRICAO} />
    );
  }
  if (auditEntries.length === 0) {
    return (
      <EmptyState
        title="Nenhuma alteração registrada"
        description="O histórico de criação/edição desta oportunidade aparecerá aqui."
      />
    );
  }
  const stageNameById = new Map(stages.map((stage) => [stage.id, stage.name]));
  return (
    <AccountCard title="Histórico de alterações">
      {auditEntries.map((entry) => {
        const { acao, summary, title } = entradaDoHistorico(
          entry,
          withResolvedStageNames(entry.changes, stageNameById),
        );
        return (
          <div
            key={entry.id}
            className="flex flex-col gap-0.5 border-b border-border py-1.5 last:border-0"
            title={title}
          >
            <div className="flex items-center gap-2 font-sans type-aux text-text-muted">
              <span>{formatEventTimestamp(entry.createdAt)}</span>
              <span>·</span>
              {/* U-INT-14-cmcrm-ATOR (QA F3, 09/11/2026, resto do INT-021 — decisão do
               * agent-master): `actorUserId` nulo cobre qualquer escrita sem ator humano (a
               * integração PreSales incluída, decisão D34, mas também qualquer outra —
               * um agente de IA, por exemplo, se um dia mexer em `stage_id` direto). O dado
               * não sustenta afirmar "integração PreSales" especificamente; "Automático
               * (sistema)" descreve o que o audit_log de fato garante: ninguém decidiu isso
               * manualmente. */}
              <span>{entry.actorUserName ?? "Automático (sistema)"}</span>
              <span>·</span>
              <span>{acao}</span>
            </div>
            <span className="font-sans type-body text-text">{summary}</span>
          </div>
        );
      })}
    </AccountCard>
  );
}

/**
 * Oportunidade 360 (Fase 3, doc 10 §3) — evolução real de `OpportunityDetailPage.tsx` do
 * protótipo: dado real via `GET /opportunities/:id` + `GET /pipelines` (para achar a
 * próxima etapa aberta e seus requisitos). "Visão geral"/"Detalhes" (Fase 3),
 * "Atividades" (Fase 4), "Documentos" (Fase 6), "Propostas" (Fase 8, `ProposalsPanel`),
 * "Stakeholders" (F2 do programa CMCRM, `StakeholdersPanel`) e, desde a F3 do mesmo programa,
 * "Produtos" (`OpportunityProductsPanel` — vínculo direto produto↔oportunidade, fora de uma
 * proposta, com "Promover a Proposta" migrando o rascunho para uma Proposta real) têm dado
 * real — só "PreSales" segue dependendo de decisões que moram noutro módulo (mesmo raciocínio
 * de `CompanyDetailPage`, doc 10 §2 item 9).
 *
 * doc 12 Fase 5 (auditoria de fidelidade): "Comunicações" e "Histórico" mostravam
 * `ModuleNotBuiltYet` apontando para fases do Gate F que já tinham fechado havia muito tempo
 * (Fase 5, Fase 11) — mesmo achado já registrado para a Empresa 360 na Fase 4 deste plano.
 * Religadas para `listCommunications({opportunityId})` (endpoint ganhou o filtro nesta fase,
 * mesmo padrão do `companyId` já existente) e `listAuditLog({entityTable:"opportunities"})`
 * (Fase 11 do Gate F, trigger genérico, mesmo componente reaproveitado de
 * `AdminAuditTrailPage`/`CompanyDetailPage`). A aba "Reuniões" nem existia no array de abas
 * (divergência real contra o protótipo, que sempre teve essa aba) — adicionada usando
 * `listMeetings({opportunityId})`, já real desde o Gate F, só nunca consumida aqui.
 */

/**
 * Valores aceitos em `?tab=` — mantenha em sincronia com os `items` do `<Tabs>` no fim do
 * arquivo. Decisão do dono em 11/10: a nova tela de Propostas (`pages/proposals/ProposalsPage`)
 * navega para aqui com `search: { tab: "propostas" }`, mesmo idioma de `?tab=` já usado por
 * `routes/app/reports/index.tsx`. O primeiro valor é o padrão — sem o parâmetro (link antigo,
 * ou link sem `tab` nenhum) continua abrindo exatamente a aba de hoje.
 */
const TAB_VALUES = [
  "visao",
  "stakeholders",
  "atividades",
  "comunicacoes",
  "reunioes",
  "produtos",
  "propostas",
  "documentos",
  "presales",
  "mensagens",
  "historico",
  // CRM-ENT: a aba existe nos `items` do `<Tabs>` desde a C2 e nunca esteve aqui — `?tab=enriquecimento`
  // caía na primeira aba.
  "enriquecimento",
];
/** `TAB_VALUES[0]` sem o `| undefined` do `noUncheckedIndexedAccess` (tsconfig.base.json). */
const FIRST_TAB: string = TAB_VALUES[0] ?? "visao";

export function OpportunityDetailPage() {
  const params = useParams({ strict: false }) as { opportunityId?: string };
  const navigate = useNavigate();
  const opportunityId = params.opportunityId;
  const abasCmpcp = useAbasDoCmpcp(opportunityId);
  // CMCRM-026 (QA F4, 10/11/2026) — D-EXCLUIR-OPORTUNIDADE (dono, 08/11/2026): só
  // Administrador da Organização, igual ao `OrgAdminGuard` do servidor.
  const { user: quemVe } = useShellData();
  const podeExcluir = quemVe?.role === "org_admin";
  /** A trilha de auditoria geral tem o mesmo corte (`OrgAdminGuard` em `GET /audit-log`). */
  const podeVerTrilha = podeExcluir;
  const searchTab = useSearch({
    from: "/app/opportunities/$opportunityId",
    select: (search) => search.tab,
  });
  const resolvedSearchTab = TAB_VALUES.includes(searchTab ?? "") ? searchTab! : FIRST_TAB;
  /**
   * `activeTab` espelha a URL, mas não é lido direto dela: esta página (ao contrário de
   * `ReportsPage`) é testada sem `RouterProvider` real, então um clique precisa trocar de aba
   * já no mesmo render, sem depender do router re-renderizar com um `search` novo. Ajuste de
   * estado durante a renderização (padrão oficial do React para "estado derivado de uma prop
   * que mudou") em vez de `useEffect` — o lint da casa (`react-hooks/set-state-in-effect`)
   * proíbe o `useEffect(() => setActiveTab(...), [searchTab])` que seria a forma óbvia disto.
   */
  const [activeTab, setActiveTab] = useState(resolvedSearchTab);
  const [lastAppliedSearchTab, setLastAppliedSearchTab] = useState(resolvedSearchTab);
  if (resolvedSearchTab !== lastAppliedSearchTab) {
    setLastAppliedSearchTab(resolvedSearchTab);
    setActiveTab(resolvedSearchTab);
  }

  function handleTabChange(next: string) {
    setActiveTab(next);
    void navigate({
      to: "/app/opportunities/$opportunityId",
      params: { opportunityId: opportunityId ?? "" },
      search: next === FIRST_TAB ? {} : { tab: next },
      replace: true,
    });
  }

  const [opportunity, setOpportunity] = useState<OpportunityListItemDto | null>(null);
  const [stages, setStages] = useState<PipelineStageDto[]>([]);
  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);
  const [rerouting, setRerouting] = useState(false);
  const [rerouteError, setRerouteError] = useState<string | null>(null);
  const [meetings, setMeetings] = useState<MeetingDto[]>([]);
  const [communications, setCommunications] = useState<CommunicationDto[]>([]);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntryDto[]>([]);
  const [auditForbidden, setAuditForbidden] = useState(false);
  const [reopenings, setReopenings] = useState<OpportunityReopeningDto[]>([]);
  const [timeline, setTimeline] = useState<OpportunityTimelineItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [pendingAdvance, setPendingAdvance] = useState<PendingAdvance | null>(null);
  // CMPCP item 3: `?ganhar=1` (aviso de aceite do cliente) abre o diálogo de ganho UMA vez.
  const ganharPedido = useSearch({
    from: "/app/opportunities/$opportunityId",
    select: (search) => search.ganhar === true,
  });
  const [ganharAberto, setGanharAberto] = useState(false);
  const podeEscreverAqui = usePodeEscrever();
  const [advanceError, setAdvanceError] = useState<string | null>(null);
  const [editingOpportunity, setEditingOpportunity] = useState<EditOpportunityForm | null>(null);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Fase 7 do doc 14 — nota de voz vira reunião real (`POST /opportunities/:id/voice-note`,
  // mesmo pipeline de scan/transcrição/briefing/agente Reuniões da gravação de reunião).
  const [voiceNoteRecording, setVoiceNoteRecording] = useState(false);
  const [voiceNoteBusy, setVoiceNoteBusy] = useState(false);
  const [voiceNoteError, setVoiceNoteError] = useState<string | null>(null);
  const [voiceNoteResult, setVoiceNoteResult] = useState<MeetingDto | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const voiceNoteFileInputRef = useRef<HTMLInputElement>(null);
  const canRecordAudio =
    typeof window !== "undefined" &&
    "MediaRecorder" in window &&
    Boolean(navigator.mediaDevices?.getUserMedia);

  async function uploadVoiceNoteBlob(blob: Blob, fileName: string) {
    if (!opportunityId) return;
    setVoiceNoteBusy(true);
    setVoiceNoteError(null);
    try {
      const created = await uploadOpportunityVoiceNote(opportunityId, blob, fileName);
      setVoiceNoteResult(created);
      setMeetings((current) => [created, ...current]);
    } catch (err) {
      setVoiceNoteError(
        err instanceof ApiError ? err.message : "Não foi possível enviar a nota de voz.",
      );
    } finally {
      setVoiceNoteBusy(false);
    }
  }

  async function startVoiceRecording() {
    setVoiceNoteError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        void uploadVoiceNoteBlob(blob, `nota-de-voz-${Date.now()}.webm`);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setVoiceNoteRecording(true);
    } catch {
      setVoiceNoteError("Não foi possível acessar o microfone — use o envio de arquivo abaixo.");
    }
  }

  function stopVoiceRecording() {
    mediaRecorderRef.current?.stop();
    setVoiceNoteRecording(false);
  }

  function handleVoiceNoteFileChange() {
    const file = voiceNoteFileInputRef.current?.files?.[0];
    if (!file) return;
    void uploadVoiceNoteBlob(file, file.name);
    if (voiceNoteFileInputRef.current) voiceNoteFileInputRef.current.value = "";
  }

  function applyVoiceNoteUpdate(updated: MeetingDto) {
    setVoiceNoteResult(updated);
    setMeetings((current) =>
      current.map((meeting) => (meeting.id === updated.id ? updated : meeting)),
    );
  }

  async function pollVoiceNote(meetingId: string) {
    const updated = await getMeeting(meetingId).catch(() => null);
    if (updated) applyVoiceNoteUpdate(updated);
  }

  // Mesmo padrão de polling de `MeetingDetailPage`: a nota de voz processa de verdade no
  // Temporal (transcrição + briefing); esta aba reflete o status real sem WebSocket.
  useEffect(() => {
    if (voiceNoteResult?.status !== "processando") return;
    const meetingId = voiceNoteResult.id;
    const interval = window.setInterval(() => void pollVoiceNote(meetingId), 15_000);
    return () => window.clearInterval(interval);
  }, [voiceNoteResult]);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — popula 5
   * estados (opportunity/pipelines/stages/meetings/communications) a partir de DUAS chamadas
   * paralelas (`loadOpportunityCore`+`loadAuditTrail`, cada uma com seu próprio fallback:
   * 404 vira `notFound`, 403 no audit vira `auditForbidden`). `useAsyncData` devolve um único
   * `data`; encaixar isso exigiria um tipo composto artificial só para desmontar de novo no
   * render, sem ganho real sobre o `cancelled`/callbacks já extraídos para funções nomeadas
   * (não contribuem para a complexidade cognitiva do componente, ver Fase 2.5 item 1).
   */
  useEffect(() => {
    if (!opportunityId) return;
    let cancelled = false;
    const isCancelled = () => cancelled;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: carga de 5 estados via 2 fetches paralelos, não um caso simples de `useAsyncData`.
    setLoading(true);
    setNotFound(false);
    void loadOpportunityCore(
      opportunityId,
      isCancelled,
      (data) => {
        setOpportunity(data.opportunity);
        setPipelines(data.pipelines);
        setStages(data.pipelines.flatMap((pipeline) => pipeline.stages));
        setMeetings(data.meetings);
        setCommunications(data.communications);
        setLoading(false);
      },
      () => {
        setNotFound(true);
        setLoading(false);
      },
    );
    // CRM-G3b: falha de leitura das reaberturas não derruba a aba (a trilha segue).
    listOpportunityReopenings(opportunityId)
      .then((items) => {
        if (!isCancelled()) setReopenings(items);
      })
      .catch(() => undefined);
    // CRM-CADEIA: linha do tempo do negócio; falha de leitura não derruba a aba.
    listOpportunityTimeline(opportunityId)
      .then(({ items }) => {
        if (!isCancelled()) setTimeline(items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [opportunityId]);

  /*
   * CRM-AUD: `GET /audit-log` é do Administrador da Organização. A trilha só é pedida a quem pode
   * lê-la; os demais perfis ficam com as reaberturas (que o servidor entrega a quem vê a
   * oportunidade) e nenhuma chamada que volte 403.
   */
  useEffect(() => {
    if (!opportunityId || !podeVerTrilha) return;
    let cancelled = false;
    void loadAuditTrail(
      opportunityId,
      () => cancelled,
      setAuditEntries,
      () => setAuditForbidden(true),
    );
    return () => {
      cancelled = true;
    };
  }, [opportunityId, podeVerTrilha]);

  /*
   * CRM-ENT (item 6c): o canal ao vivo do PreSales (SSE) só alimentava a aba PreSales. Agora a
   * própria página escuta: quando a proposta (ou um evento) chega, o cabeçalho, a Visão geral
   * (valor e trilha), Produtos, Propostas e Documentos se atualizam sem recarregar a página.
   * A primeira conexão não recarrega nada (a página acabou de carregar); as seguintes, sim — é o
   * que fecha a janela de "o que chegou enquanto o canal estava caído".
   */
  const [entregaAoVivo, setEntregaAoVivo] = useState(0);
  const jaConectou = useRef(false);
  const adiamentoAoVivo = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recarregarAoVivo = useCallback(() => {
    if (adiamentoAoVivo.current) clearTimeout(adiamentoAoVivo.current);
    adiamentoAoVivo.current = setTimeout(() => {
      if (!opportunityId) return;
      getOpportunity(opportunityId)
        .then(setOpportunity)
        .catch(() => undefined);
      setEntregaAoVivo((n) => n + 1);
    }, 400);
  }, [opportunityId]);
  const aoConectarAoVivo = useCallback(() => {
    if (jaConectou.current) recarregarAoVivo();
    jaConectou.current = true;
  }, [recarregarAoVivo]);
  usePresalesLiveUpdates(opportunityId, aoConectarAoVivo, recarregarAoVivo);
  useEffect(
    () => () => {
      if (adiamentoAoVivo.current) clearTimeout(adiamentoAoVivo.current);
    },
    [],
  );

  if (loading) {
    const previa = lerPrevia(opportunityId);
    return (
      <div
        className="flex w-full flex-col gap-3 px-4 py-6 lg:px-6 lg:py-8"
        aria-live="polite"
        aria-busy="true"
      >
        {previa ? (
          <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface px-3.5 py-3">
            <h2 className="type-card-title text-text">{previa.name}</h2>
            <p className="font-sans type-aux text-text-muted">
              {previa.companyName} · {previa.stageName}
            </p>
            <p className="font-sans type-body font-semibold text-text">
              {formatCurrencyBRL(opportunityValueNumber(previa), previa.currency)}
            </p>
            <p className="font-sans type-aux text-text-muted">
              Responsável: {previa.ownerName ?? "—"}
            </p>
          </div>
        ) : null}
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (notFound || !opportunity) {
    return (
      <div className="flex w-full flex-col gap-4 px-4 py-6 lg:px-6 lg:py-8">
        <EmptyState
          title="Oportunidade não encontrada"
          description="Esta oportunidade não existe ou você não tem acesso a ela."
          action={
            <Button variant="secondary" onClick={() => navigate({ to: "/app/opportunities" })}>
              Voltar para Oportunidades
            </Button>
          }
        />
      </div>
    );
  }

  const isClosed = opportunity.status !== "aberta";
  const closedBadge = outcomeBadge(opportunity);
  const wrongPipeline = findWrongPipeline(pipelines, opportunity);

  async function handleReroute() {
    setRerouting(true);
    try {
      const updated = await rerouteOpportunity(opportunity!.id);
      setOpportunity(updated);
    } catch (err) {
      setRerouteError(
        err instanceof ApiError ? err.message : "Não foi possível mover a oportunidade.",
      );
    } finally {
      setRerouting(false);
    }
  }
  const riskLevel = opportunityRiskLevel(opportunity);
  const nextStage = findNextOpenStage(stages, opportunity);
  const winStage = findOutcomeStage(stages, opportunity, "ganha");
  const loseStage = findOutcomeStage(stages, opportunity, "perdida");

  async function attemptAdvance(stageId: string, extra: AdvancePayload): Promise<boolean> {
    if (!opportunity) return false;
    try {
      const updated = await moveOpportunityStage(opportunity.id, { stageId, ...extra });
      setOpportunity(updated);
      setAdvanceError(null);
      // CRM-G3b: uma reabertura acabou de gravar a linha no histórico.
      listOpportunityReopenings(opportunity.id)
        .then(setReopenings)
        .catch(() => undefined);
      listOpportunityTimeline(opportunity.id)
        .then(({ items }) => setTimeline(items))
        .catch(() => undefined);
      return true;
    } catch (err) {
      setAdvanceError(
        err instanceof ApiError ? err.message : "Não foi possível avançar a oportunidade.",
      );
      return false;
    }
  }

  /**
   * CMCRM-026: "Avançar" movia de etapa direto no primeiro clique, sem confirmar — agora toda
   * mudança de etapa (avançar, ganhar, perder) passa por `pendingAdvance`/`PendingAdvanceBlock`,
   * que já existia só para o caso de campo obrigatório faltando. Mesmo diálogo, agora aberto
   * SEMPRE, não só quando falta algo.
   */
  function openPendingMove(targetStage: PipelineStageDto) {
    if (!opportunity) return;
    setPendingAdvance({
      targetStageId: targetStage.id,
      nextAction: opportunity.nextAction ?? "",
      expectedCloseDate: initialCloseDateValue(opportunity.expectedCloseDate, targetStage),
      outcomeReason: "",
    });
  }

  function handleAdvance() {
    if (!nextStage) return;
    openPendingMove(nextStage);
  }

  // O diálogo abre; quem confirma é o vendedor. Sem permissão de escrita, oportunidade já fechada
  // ou sem etapa de ganho, o pedido é ignorado. Ajuste de estado na renderização (o lint da casa
  // proíbe `useEffect` + `setState`).
  if (ganharPedido && !ganharAberto && podeEscreverAqui && !isClosed && winStage) {
    setGanharAberto(true);
    openPendingMove(winStage);
  }

  function handleWin() {
    if (!winStage) return;
    openPendingMove(winStage);
  }

  function handleLose() {
    if (!loseStage) return;
    openPendingMove(loseStage);
  }

  async function submitAdvance() {
    if (!pendingAdvance) return;
    const stage = stages.find((candidate) => candidate.id === pendingAdvance.targetStageId);
    if (!stage) return;
    const payload = buildAdvancePayload(stage, pendingAdvance, opportunity?.status ?? "");
    if (!payload) return;
    const success = await attemptAdvance(stage.id, payload);
    if (success) setPendingAdvance(null);
  }

  function openEdit() {
    if (!opportunity) return;
    setEditError(null);
    setEditingOpportunity({
      name: opportunity.name,
      value: opportunityValueNumber(opportunity) ? String(opportunityValueNumber(opportunity)) : "",
      origin: opportunity.origin ?? "",
      vertical: {
        verticalId: opportunity.verticalId ?? "",
        subverticalId: opportunity.subverticalId ?? "",
      },
    });
  }

  async function submitEdit() {
    if (!editingOpportunity || !opportunity) return;
    if (!editingOpportunity.name.trim()) return;
    if (Number.isNaN(lerNumero(editingOpportunity.value))) {
      setEditError("Valor inválido. Use o formato 1.234,56.");
      return;
    }
    setEditSubmitting(true);
    setEditError(null);
    try {
      const parsedValue = editingOpportunity.value.trim()
        ? lerNumero(editingOpportunity.value)
        : undefined;
      const { verticalId, subverticalId } = editingOpportunity.vertical;
      const mudouVertical =
        verticalId !== (opportunity.verticalId ?? "") ||
        subverticalId !== (opportunity.subverticalId ?? "");
      const updated = await updateOpportunity(opportunity.id, {
        ...(mudouVertical
          ? { verticalId: verticalId || null, subverticalId: subverticalId || null }
          : {}),
        name: editingOpportunity.name.trim(),
        origin: editingOpportunity.origin.trim() || undefined,
        value: parsedValue !== undefined && Number.isFinite(parsedValue) ? parsedValue : undefined,
      });
      setOpportunity(updated);
      setEditingOpportunity(null);
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : "Não foi possível salvar a edição.");
    } finally {
      setEditSubmitting(false);
    }
  }

  async function submitDelete() {
    if (!opportunity) return;
    setDeleteSubmitting(true);
    setDeleteError(null);
    try {
      await deleteOpportunity(opportunity.id);
      // Some de toda leitura (D-EXCLUIR-OPORTUNIDADE) — não há mais ficha para mostrar.
      void navigate({ to: "/app/opportunities" });
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Não foi possível excluir.");
      setDeleteSubmitting(false);
    }
  }

  return (
    <div className="flex w-full flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <OpportunityHeader
        opportunity={opportunity}
        closedBadge={closedBadge}
        isClosed={isClosed}
        wrongPipeline={wrongPipeline}
        nextStage={nextStage}
        winStage={winStage}
        loseStage={loseStage}
        rerouting={rerouting}
        rerouteError={rerouteError}
        onReroute={handleReroute}
        onAdvance={handleAdvance}
        onWin={handleWin}
        onLose={handleLose}
        onEdit={openEdit}
        podeExcluir={podeExcluir}
        onDelete={() => {
          setDeleteError(null);
          setConfirmingDelete(true);
        }}
        onReopen={reabertura(stages, opportunity, openPendingMove)}
        onOwnerChanged={(atualizado) => {
          setOpportunity(atualizado);
          // A linha do tempo ganha o marco "Responsável passou a ser…" sem recarregar a página.
          listOpportunityTimeline(atualizado.id)
            .then(({ items }) => setTimeline(items))
            .catch(() => undefined);
        }}
      />

      {advanceError && !pendingAdvance ? (
        <InlineError message={advanceError} variant="banner" />
      ) : null}

      <ClosedBanner
        rotulo={closedBadge?.label}
        opportunity={opportunity}
        podeCorrigir={podeEscreverAqui}
        onCorrigida={setOpportunity}
      />

      {confirmingDelete ? (
        <DeleteOpportunityBlock
          opportunityName={opportunity.name}
          submitting={deleteSubmitting}
          error={deleteError}
          onCancel={() => setConfirmingDelete(false)}
          onSubmit={() => void submitDelete()}
        />
      ) : null}

      <ProximaAcaoPedida
        opportunity={opportunity}
        pode={podeEscreverAqui && !isClosed}
        onSalva={setOpportunity}
      />

      {editingOpportunity ? (
        <EditOpportunityBlock
          form={editingOpportunity}
          submitting={editSubmitting}
          error={editError}
          onChangeName={(value) => setEditingOpportunity({ ...editingOpportunity, name: value })}
          onChangeValue={(value) => setEditingOpportunity({ ...editingOpportunity, value })}
          onChangeOrigin={(value) =>
            setEditingOpportunity({ ...editingOpportunity, origin: value })
          }
          onChangeVertical={(vertical) =>
            setEditingOpportunity({ ...editingOpportunity, vertical })
          }
          textoAntigo={opportunity.verticalText}
          onCancel={() => setEditingOpportunity(null)}
          onSubmit={() => void submitEdit()}
        />
      ) : null}

      {pendingAdvance ? (
        <PendingAdvanceBlock
          pendingAdvance={pendingAdvance}
          stages={stages}
          statusAtual={opportunity.status}
          erro={advanceError}
          onChangeJustification={(justification) =>
            setPendingAdvance({ ...pendingAdvance, justification })
          }
          onChangeNextAction={(value) =>
            setPendingAdvance({ ...pendingAdvance, nextAction: value })
          }
          onChangeCloseDate={(value) =>
            setPendingAdvance({ ...pendingAdvance, expectedCloseDate: value })
          }
          onChangeOutcomeReason={(value) =>
            setPendingAdvance({ ...pendingAdvance, outcomeReason: value })
          }
          onCancel={() => setPendingAdvance(null)}
          onSubmit={() => void submitAdvance()}
        />
      ) : null}

      <Tabs
        ariaLabel={`Abas de ${opportunity.name}`}
        value={activeTab}
        onValueChange={handleTabChange}
        items={[
          {
            value: "visao",
            label: "Visão geral",
            icon: <LayoutDashboard />,
            content: (
              <OverviewTab
                opportunity={opportunity}
                riskLevel={riskLevel}
                isClosed={isClosed}
                refreshKey={entregaAoVivo}
              />
            ),
          },
          {
            value: "stakeholders",
            label: "Stakeholders",
            icon: <Users />,
            // F2 do programa CMCRM: candidatos automáticos (todo contato da empresa) +
            // confirmação explícita por clique — nunca inclusão silenciosa.
            content: <StakeholdersPanel opportunityId={opportunityId} />,
          },
          {
            value: "atividades",
            label: "Atividades",
            icon: <Activity />,
            content: <ActivityTimeline opportunityId={opportunityId} />,
          },
          {
            value: "comunicacoes",
            label: "Comunicações",
            icon: <MessageSquare />,
            content: (
              <CommunicationsTab
                communications={communications}
                onOpenQueue={() => void navigate({ to: "/app/communications" })}
              />
            ),
          },
          {
            value: "reunioes",
            label: "Reuniões",
            icon: <CalendarClock />,
            content: (
              <MeetingsTab
                canRecordAudio={canRecordAudio}
                voiceNoteRecording={voiceNoteRecording}
                voiceNoteBusy={voiceNoteBusy}
                voiceNoteError={voiceNoteError}
                voiceNoteResult={voiceNoteResult}
                meetings={meetings}
                onStartRecording={() => void startVoiceRecording()}
                onStopRecording={stopVoiceRecording}
                onFileChange={handleVoiceNoteFileChange}
                fileInputRef={voiceNoteFileInputRef}
                onOpenMeeting={(meetingId) => void navigate({ to: `/app/meetings/${meetingId}` })}
              />
            ),
          },
          {
            value: "produtos",
            label: "Produtos",
            icon: <Package />,
            // F3 do programa CMCRM: vínculo direto produto↔oportunidade, fora de uma proposta —
            // rascunho/pré-proposta informal. "Promover a Proposta" migra os itens de rascunho
            // para uma Proposta real (recalcula o preço pelo catálogo atual) — dispara o mesmo
            // refresh de resumo da aba Propostas, já que a promoção também atualiza
            // `latestProposalSummary`.
            content: (
              <OpportunityProductsPanel
                opportunityId={opportunityId}
                refreshKey={entregaAoVivo}
                onPromoted={() => {
                  if (opportunityId) getOpportunity(opportunityId).then(setOpportunity);
                }}
              />
            ),
          },
          {
            value: "enriquecimento",
            label: "Enriquecimento",
            icon: <FileSearch />,
            // Fase 2 do roadmap, tarefa C2: revisão das sugestões de campo vindas da leitura
            // de edital por IA ou do enriquecimento de CNPJ (`opportunity_enrichment_
            // suggestions`). Aba dedicada, não dentro de "Visão geral": diferente da trilha
            // de valor (informativa), aqui há ação por item (aceitar/rejeitar/desfazer).
            content: (
              <EnrichmentSuggestionsPanel
                opportunityId={opportunityId}
                onEscolherNaLista={openEdit}
                onDecidido={() => {
                  if (opportunityId) getOpportunity(opportunityId).then(setOpportunity);
                }}
              />
            ),
          },
          {
            value: "propostas",
            label: "Propostas",
            icon: <FileSignature />,
            content: (
              <ProposalsPanel
                opportunityId={opportunityId}
                refreshKey={entregaAoVivo}
                onSummaryChanged={() => {
                  if (opportunityId) getOpportunity(opportunityId).then(setOpportunity);
                }}
              />
            ),
          },
          {
            value: "documentos",
            label: "Documentos",
            icon: <FileText />,
            content: <DocumentsPanel opportunityId={opportunityId} refreshKey={entregaAoVivo} />,
          },
          // Sem integração e sem demanda enviada não há com quem falar nem o que ler.
          ...(abasCmpcp.visiveis
            ? [
                {
                  value: "presales",
                  label: "CMPCP",
                  hideLabel: true,
                  // F2 do doc 16: deixa de ser promessa e passa a ser o envio — estado do par, botão
                  // (só no modo integrado, D07) e o histórico de demandas da oportunidade (D26).
                  //
                  // F14 (2ª rodada) tirou o rótulo de texto e deixou só o wordmark inteiro (símbolo +
                  // palavra + subtítulo) — ficou ilegível nessa escala. Pedido do dono em 12/10: tira o
                  // texto "PreSales" ao lado (redundante com o nome da aba) e o subtítulo minúsculo
                  // "Compliance Platform" (ilegível a 20px); fica só símbolo + palavra PRESALES,
                  // levemente maior. O recorte (`presales-logo-trim-*.svg`) reaproveita os paths do
                  // símbolo e do grupo da palavra do wordmark oficial e recalcula o viewBox pela caixa
                  // real do conteúdo (bbox dos paths), com ~1,5px de respiro — não sobrava margem
                  // vazia além do espaço do subtítulo removido.
                  // Nome acessível vem do `sr-only` do rótulo (`hideLabel`, ver `Tabs` acima) + `title`
                  // para a dica ao passar o mouse; `alt=""` nas imagens evita leitura duplicada.
                  // Duas versões de logo porque o SVG do PreSales tem cor de texto fixa, não
                  // `currentColor`: a clara por padrão (classe `.presales-tab-wordmark-light`), a
                  // escura só quando `data-theme="dark"` (`.presales-tab-wordmark-dark`, tokens.css) —
                  // mesmo par de classes que já troca o wordmark completo em F14 (1ª rodada), reusado
                  // aqui em vez de inventar classe nova sem CSS. O chip `bg-surface` atrás da logo só
                  // aparece com a aba ativa (próprio `group-data-[state=active]`) — sem ele a logo (que
                  // tem trechos escuros) perde contraste sobre a pílula `bg-accent`.
                  icon: (
                    <span className="inline-flex items-center justify-center rounded-full px-1.5 py-0.5 group-data-[state=active]:bg-surface">
                      <img
                        src="/brand/presales-logo-trim-light.svg"
                        alt=""
                        className="presales-tab-wordmark-light h-5 w-auto"
                      />
                      <img
                        src="/brand/presales-logo-trim-dark.svg"
                        alt=""
                        className="presales-tab-wordmark-dark h-5 w-auto"
                      />
                    </span>
                  ),
                  content: (
                    <PresalesPanel
                      opportunityId={opportunityId}
                      onEnviado={() => {
                        if (opportunityId) getOpportunity(opportunityId).then(setOpportunity);
                      }}
                    />
                  ),
                },
                {
                  value: "mensagens",
                  label: "Mensagens",
                  icon: <MessagesSquare />,
                  // F5: mensageria interna Comercial↔PreSales desta oportunidade — thread própria,
                  // separada das conversas com contato externo da aba "Comunicações" acima.
                  content: (
                    <OpportunityMessagingPanel
                      opportunityId={opportunityId}
                      somenteLeitura={abasCmpcp.somenteLeitura}
                    />
                  ),
                },
              ]
            : []),
          {
            value: "historico",
            label: "Histórico",
            icon: <History />,
            content: (
              <HistoryTab
                podeVerTrilha={podeVerTrilha}
                auditForbidden={auditForbidden}
                auditEntries={auditEntries}
                stages={stages}
                reopenings={reopenings}
                timeline={timeline}
              />
            ),
          },
        ]}
      />
    </div>
  );
}
