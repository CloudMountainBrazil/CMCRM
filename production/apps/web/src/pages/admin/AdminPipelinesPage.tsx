import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { ConfirmarDialog } from "../../shared/ConfirmarDialog.js";
import { mensagemDeCarregamento, podeAfirmarVazio } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useContext, useEffect, useState } from "react";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  SectionCard,
  Select,
  SkeletonStack,
} from "./ui.js";
import { ApiError } from "../../api/client.js";
import {
  createPipeline,
  createStage,
  deletePipeline,
  deleteStage,
  listPipelines,
  renamePipeline,
  reorderStage,
  setDefaultPipeline,
  setStageActive,
  updateStage,
  type PipelineDto,
  type PipelineStageDto,
  type PipelineStageType,
  DEAL_TYPE_LABEL,
  type DealType,
} from "../../api/pipelines.js";
import { AdminLayout } from "./AdminLayout.js";
import { MotivosDePerdaCard } from "./MotivosDePerdaCard.js";
import { temCapacidade } from "../../shell/useSession.js";
import { UsuarioDaAdministracao } from "./acesso.js";
import { Acoes, Grade, InputNumero } from "../../shared/Formulario.js";
import { avisoDoNumero, lerInteiro } from "../../shared/numero.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

/** Radix `Select.Item` proíbe `value=""` (reservado internamente para "limpar seleção") — sentinela não vazia, convertida para `null` só na chamada (mesmo padrão de `AdminAuditTrailPage.tsx`/`AdminAiRunsPage.tsx`). */
const NO_DEAL_TYPE = "sem-alvo";

const STAGE_TYPE_OPTIONS = [
  { value: "aberta", label: "Aberta" },
  { value: "ganha", label: "Ganha" },
  { value: "perdida", label: "Perdida" },
];

interface StageDraft {
  name: string;
  type: PipelineStageType;
  entryCriteria: string;
  exitTrigger: string;
  suggestedProbability: string;
}

const EMPTY_STAGE_DRAFT: StageDraft = {
  name: "",
  type: "aberta",
  entryCriteria: "",
  exitTrigger: "",
  suggestedProbability: "",
};

const MOTIVO_SOMENTE_ORG_ADMIN = "Apenas o Administrador da Organização pode fazer isso";

/**
 * `/app/admin/pipelines` (Fase 22, doc 12 §3/§6) — CRUD real de pipeline/etapas, religando
 * `a tela navegável de validação do Gate E/src/pages/admin/AdminPipelinesPage.tsx` (wireframe do Gate D, Fase 11):
 * mesma disposição visual (cartão por pipeline, "Editar etapas" expansível, diálogo de
 * criar/editar etapa), agora contra o backend real (`PipelinesController`, `OrgAdminGuard`).
 *
 * O proprietário do produto decidiu suportar MÚLTIPLOS pipelines por organização nesta fase
 * (decisão tomada explicitamente antes de implementar, doc 12 §6) — diferente do wireframe,
 * que tratava "+ Pipeline" como fora de escopo do protótipo. Só o pipeline marcado "Padrão"
 * dirige o Kanban de Oportunidades e as oportunidades novas
 * (`OpportunitiesService.resolveDefaultPipelineAndStage`) — criar um pipeline novo não muda
 * nada no funil até ele virar padrão.
 *
 * Toda mutação (criar/renomear pipeline, marcar padrão, criar/editar/reordenar/ativar-
 * desativar etapa) chama `refresh()` depois — sem reconciliar estado local a partir da
 * resposta — mais simples e sem risco de divergir do banco após uma reordenação que afeta
 * várias linhas de uma vez.
 */
export function AdminPipelinesPage() {
  const criar = useChaveDeCriacao();
  // RESTO da U-CRMA-18 (QA F2, 08/11/2026): `POST /pipelines` já é só-`org_admin` no
  // servidor (`OrgAdminGuard`) — até aqui o botão "+ Pipeline" ficava ativo para
  // qualquer um que abrisse a tela, que só descobria a recusa depois de preencher o
  // diálogo e enviar.
  // CRM-L3 (item 1): o usuário é o que `GuardaAdmin` JÁ resolveu (só `GET /session`) antes de montar
  // esta página. Antes a página abria o próprio `useShellData()` — sete chamadas, `user` nulo até
  // TODAS voltarem — e qualquer uma que falhasse (429 do limitador, 5xx) deixava `user` nulo para
  // sempre: o fail-closed de `podeVer` virava "área restrita" para `org_admin` com `business.write`.
  const user = useContext(UsuarioDaAdministracao);
  const podeAdministrar = user?.role === "org_admin";
  // CMCRM-018 + F4-008 (QA F4, 10/11/2026): o Visualizador (único perfil de sistema sem
  // `business.write`) lia esta tela de configuração inteira por URL, enquanto Usuários,
  // Saúde e Agentes já negam — mesma fronteira usada em toda ação de escrita comercial,
  // aplicada aqui à tela de configuração em si, não só aos botões dela.
  const podeVer = temCapacidade(user, "business.write");
  const { pedir, dialogo } = useConfirmacao();
  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  const [creatingPipeline, setCreatingPipeline] = useState(false);
  const [renamingPipelineId, setRenamingPipelineId] = useState<string | null>(null);
  const [pipelineNameDraft, setPipelineNameDraft] = useState("");

  const [creatingStageForPipeline, setCreatingStageForPipeline] = useState<string | null>(null);
  const [editingStage, setEditingStage] = useState<PipelineStageDto | null>(null);
  const [exclusao, setExclusao] = useState<{
    tipo: "pipeline" | "etapa";
    id: string;
    nome: string;
  } | null>(null);
  const [stageDraft, setStageDraft] = useState<StageDraft>(EMPTY_STAGE_DRAFT);

  function refresh() {
    return listPipelines()
      .then((data) => {
        setPipelines(data);
        setError(null);
      })
      .catch((err) => setError(mensagemDeCarregamento(err, "os pipelines")))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    // `podeVer` já decide o retorno antecipado no render abaixo, antes de chequar `loading`
    // — não precisa zerar o estado aqui (e fazê-lo causaria render em cascata).
    if (!podeVer) return;
    void refresh();
  }, [podeVer]);

  async function runAction(action: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh();
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível concluir a ação.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitCreatePipeline() {
    if (!pipelineNameDraft.trim()) return;
    const ok = await runAction(() =>
      criar((chave) => createPipeline({ name: pipelineNameDraft.trim() }, chave)),
    );
    if (ok) {
      setCreatingPipeline(false);
      setPipelineNameDraft("");
    }
  }

  function openRenamePipeline(pipeline: PipelineDto) {
    setPipelineNameDraft(pipeline.name);
    setRenamingPipelineId(pipeline.id);
  }

  async function submitRenamePipeline() {
    if (!renamingPipelineId || !pipelineNameDraft.trim()) return;
    const ok = await runAction(() =>
      renamePipeline(renamingPipelineId, { name: pipelineNameDraft.trim() }),
    );
    if (ok) {
      setRenamingPipelineId(null);
      setPipelineNameDraft("");
    }
  }

  function openCreateStage(pipelineId: string) {
    setStageDraft(EMPTY_STAGE_DRAFT);
    setCreatingStageForPipeline(pipelineId);
  }

  async function submitCreateStage() {
    if (!creatingStageForPipeline || !stageDraft.name.trim()) return;
    // o aviso fica no próprio campo; sem isto o valor errado viraria `null` no envio
    if (avisoDoNumero(stageDraft.suggestedProbability, true)) return;
    const suggestedProbability = stageDraft.suggestedProbability.trim()
      ? lerInteiro(stageDraft.suggestedProbability)
      : undefined;
    const ok = await runAction(() =>
      criar((chave) =>
        createStage(
          creatingStageForPipeline,
          {
            name: stageDraft.name.trim(),
            type: stageDraft.type,
            entryCriteria: stageDraft.entryCriteria.trim() || undefined,
            exitTrigger: stageDraft.exitTrigger.trim() || undefined,
            suggestedProbability,
          },
          chave,
        ),
      ),
    );
    if (ok) setCreatingStageForPipeline(null);
  }

  function openEditStage(stage: PipelineStageDto) {
    setStageDraft({
      name: stage.name,
      type: stage.type,
      entryCriteria: stage.entryCriteria ?? "",
      exitTrigger: stage.exitTrigger ?? "",
      suggestedProbability:
        stage.suggestedProbability !== null ? String(stage.suggestedProbability) : "",
    });
    setEditingStage(stage);
  }

  async function submitEditStage() {
    if (!editingStage || !stageDraft.name.trim()) return;
    // o aviso fica no próprio campo; sem isto o valor errado viraria `null` no envio
    if (avisoDoNumero(stageDraft.suggestedProbability, true)) return;
    const suggestedProbability = stageDraft.suggestedProbability.trim()
      ? lerInteiro(stageDraft.suggestedProbability)
      : undefined;
    const ok = await runAction(() =>
      updateStage(editingStage.id, {
        name: stageDraft.name.trim(),
        type: stageDraft.type,
        entryCriteria: stageDraft.entryCriteria.trim(),
        exitTrigger: stageDraft.exitTrigger.trim(),
        suggestedProbability,
      }),
    );
    if (ok) setEditingStage(null);
  }

  function moveStageOrder(pipeline: PipelineDto, stage: PipelineStageDto, direction: -1 | 1) {
    const ordered = [...pipeline.stages].sort((a, b) => a.order - b.order);
    const index = ordered.findIndex((candidate) => candidate.id === stage.id);
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= ordered.length) return;
    void runAction(() => reorderStage(stage.id, targetIndex + 1));
  }

  if (!podeVer) {
    return (
      <AdminLayout active="pipelines" title="Pipelines e etapas" publishTitle>
        <InlineError
          message="Esta área é restrita a quem tem permissão de escrita em dados comerciais."
          variant="banner"
        />
      </AdminLayout>
    );
  }

  if (loading) {
    return (
      <AdminLayout active="pipelines" title="Pipelines e etapas" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="pipelines"
      title="Pipelines e etapas"
      publishTitle
      description={`${pipelines.length} pipeline${pipelines.length === 1 ? "" : "s"} — o marcado "Padrão" dirige o Kanban de Oportunidades e as oportunidades novas.`}
      actions={
        <Button
          variant="primary"
          disabled={busy || !podeAdministrar}
          title={podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN}
          onClick={() => {
            setPipelineNameDraft("");
            setCreatingPipeline(true);
          }}
        >
          + Pipeline
        </Button>
      }
    >
      {error ? <InlineError message={error} /> : null}

      {pipelines.length === 0 && podeAfirmarVazio(error) ? (
        <EmptyState
          title="Nenhum pipeline configurado"
          description="Crie o primeiro pipeline para começar a vender."
        />
      ) : (
        <div className="flex flex-col gap-3">
          {pipelines.map((pipeline) => (
            <PipelineCard
              key={pipeline.id}
              pipeline={pipeline}
              expanded={Boolean(expanded[pipeline.id])}
              busy={busy}
              onToggleExpand={() =>
                setExpanded((current) => ({ ...current, [pipeline.id]: !current[pipeline.id] }))
              }
              onRename={() => openRenamePipeline(pipeline)}
              podeAdministrar={podeAdministrar}
              onDelete={() =>
                setExclusao({ tipo: "pipeline", id: pipeline.id, nome: pipeline.name })
              }
              onDeleteStage={(stage) =>
                setExclusao({ tipo: "etapa", id: stage.id, nome: stage.name })
              }
              onSetDefault={() =>
                pedir({
                  titulo: `Tornar "${pipeline.name}" o funil padrão`,
                  texto:
                    "Os novos negócios passam a entrar neste funil. Os que já existem não mudam.",
                  rotulo: "Tornar padrão",
                  acao: () => runAction(() => setDefaultPipeline(pipeline.id)),
                })
              }
              onSetDealType={(dealType) =>
                void runAction(() => renamePipeline(pipeline.id, { dealType }))
              }
              onCreateStage={() => openCreateStage(pipeline.id)}
              onEditStage={openEditStage}
              onMoveStage={(stage, direction) => moveStageOrder(pipeline, stage, direction)}
              onToggleStageActive={(stage) =>
                pedir({
                  titulo: `${stage.isActive ? "Desativar" : "Ativar"} a etapa "${stage.name}"`,
                  texto: stage.isActive
                    ? "A etapa deixa de ser oferecida. Os negócios e o histórico dela ficam. Dá para reativar."
                    : "A etapa volta a ser oferecida nos negócios.",
                  rotulo: stage.isActive ? "Desativar" : "Ativar",
                  acao: () => runAction(() => setStageActive(stage.id, !stage.isActive)),
                })
              }
            />
          ))}
        </div>
      )}

      {podeAdministrar ? (
        <div className="mt-3">
          <MotivosDePerdaCard />
        </div>
      ) : null}

      {exclusao ? (
        <ConfirmarDialog
          titulo={exclusao.tipo === "pipeline" ? "Excluir pipeline" : "Excluir etapa"}
          texto={`Excluir "${exclusao.nome}"? Não tem volta. Havendo oportunidade nele, o sistema recusa.`}
          rotulo="Excluir"
          onFechar={() => setExclusao(null)}
          onConfirmar={async () => {
            await (exclusao.tipo === "pipeline" ? deletePipeline : deleteStage)(exclusao.id);
            await runAction(() => Promise.resolve());
          }}
        />
      ) : null}

      <Dialog
        open={creatingPipeline}
        onOpenChange={setCreatingPipeline}
        title="Novo pipeline"
        description="Cria um pipeline vazio — adicione etapas depois de criado."
      >
        <Field label="Nome" htmlFor="pipeline-new-name">
          <Input
            id="pipeline-new-name"
            value={pipelineNameDraft}
            onChange={(event) => setPipelineNameDraft(event.target.value)}
            placeholder="Ex.: Vendas Enterprise"
          />
        </Field>
        <Acoes
          rotulo="Criar pipeline"
          desabilitado={!pipelineNameDraft.trim() || busy}
          onConfirmar={() => void submitCreatePipeline()}
          onCancelar={() => setCreatingPipeline(false)}
        />
      </Dialog>

      <Dialog
        open={renamingPipelineId !== null}
        onOpenChange={(open) => !open && setRenamingPipelineId(null)}
        title="Renomear pipeline"
      >
        <Field label="Nome" htmlFor="pipeline-rename-name">
          <Input
            id="pipeline-rename-name"
            value={pipelineNameDraft}
            onChange={(event) => setPipelineNameDraft(event.target.value)}
          />
        </Field>
        <Acoes
          rotulo="Salvar"
          desabilitado={!pipelineNameDraft.trim() || busy}
          onConfirmar={() => void submitRenamePipeline()}
          onCancelar={() => setRenamingPipelineId(null)}
        />
      </Dialog>

      <Dialog
        tamanho="longo"
        open={creatingStageForPipeline !== null}
        onOpenChange={(open) => !open && setCreatingStageForPipeline(null)}
        title="Nova etapa"
      >
        <StageForm draft={stageDraft} onChange={setStageDraft} />
        <Acoes
          rotulo="Criar etapa"
          desabilitado={!stageDraft.name.trim() || busy}
          onConfirmar={() => void submitCreateStage()}
          onCancelar={() => setCreatingStageForPipeline(null)}
        />
      </Dialog>

      <Dialog
        tamanho="longo"
        open={editingStage !== null}
        onOpenChange={(open) => !open && setEditingStage(null)}
        title="Editar etapa"
        description={editingStage?.name}
      >
        <StageForm draft={stageDraft} onChange={setStageDraft} />
        <Acoes
          rotulo="Salvar"
          desabilitado={!stageDraft.name.trim() || busy}
          onConfirmar={() => void submitEditStage()}
          onCancelar={() => setEditingStage(null)}
        />
      </Dialog>
      {dialogo}
    </AdminLayout>
  );
}

function PipelineCard({
  pipeline,
  expanded,
  busy,
  onToggleExpand,
  onRename,
  podeAdministrar,
  onDelete,
  onDeleteStage,
  onSetDefault,
  onCreateStage,
  onSetDealType,
  onEditStage,
  onMoveStage,
  onToggleStageActive,
}: {
  pipeline: PipelineDto;
  expanded: boolean;
  busy: boolean;
  onToggleExpand: () => void;
  onRename: () => void;
  podeAdministrar: boolean;
  onDelete: () => void;
  onDeleteStage: (stage: PipelineStageDto) => void;
  onSetDefault: () => void;
  onCreateStage: () => void;
  onSetDealType: (dealType: DealType | null) => void;
  onEditStage: (stage: PipelineStageDto) => void;
  onMoveStage: (stage: PipelineStageDto, direction: -1 | 1) => void;
  onToggleStageActive: (stage: PipelineStageDto) => void;
}) {
  const stages = [...pipeline.stages].sort((a, b) => a.order - b.order);

  return (
    <SectionCard bodyClassName="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="type-card-title text-text">{pipeline.name}</span>
          {pipeline.isDefault ? <Badge variant="success">Padrão</Badge> : null}
          {/*
            Doc 14 Fase 5 escopo 2 (D19): é o tipo de negócio que faz o multi-pipeline
            funcionar. Um pipeline sem tipo continua utilizável, mas nada cai nele sozinho —
            e dizer isso na tela evita o admin criar um funil de renovação e concluir, com
            razão, que "criar pipeline novo não muda nada".
          */}
          <Select
            aria-label={`Tipo de negócio de ${pipeline.name}`}
            value={pipeline.dealType ?? NO_DEAL_TYPE}
            onValueChange={(value) =>
              onSetDealType(value === NO_DEAL_TYPE ? null : (value as DealType))
            }
            options={[
              { value: NO_DEAL_TYPE, label: "Sem tipo de negócio" },
              ...(Object.keys(DEAL_TYPE_LABEL) as DealType[]).map((key) => ({
                value: key,
                label: `Recebe: ${DEAL_TYPE_LABEL[key]}`,
              })),
            ]}
            className="w-56 max-w-full"
          />
        </div>
        <div className="flex items-center gap-1.5">
          {!pipeline.isDefault ? (
            <Button
              variant="ghost"
              className="px-2.5 py-1 type-button-sm"
              disabled={busy}
              onClick={onSetDefault}
            >
              Tornar padrão
            </Button>
          ) : null}
          <Button
            variant="ghost"
            className="px-2.5 py-1 type-button-sm"
            disabled={busy}
            onClick={onRename}
          >
            Renomear
          </Button>
          {!pipeline.isDefault ? (
            <Button
              variant="ghost"
              className="px-2.5 py-1 type-button-sm"
              disabled={busy || !podeAdministrar}
              onClick={onDelete}
            >
              Excluir
            </Button>
          ) : null}
        </div>
      </div>
      <p className="font-sans type-aux text-text-muted">
        {stages.length} etapa{stages.length === 1 ? "" : "s"}
        {stages.length > 0
          ? `: ${stages.map((stage) => stage.name).join(" → ")}`
          : " — nenhuma ainda"}
      </p>
      <div className="flex justify-end">
        <Button variant="secondary" onClick={onToggleExpand}>
          {expanded ? "Ocultar etapas" : "Editar etapas"}
        </Button>
      </div>

      {expanded ? (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          {stages.map((stage, index) => (
            <div
              key={stage.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
            >
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="font-sans text-xs font-medium text-text">
                    {stage.order}. {stage.name}
                  </span>
                  {!stage.isActive ? <Badge variant="inactive">Desativada</Badge> : null}
                  {stage.suggestedProbability !== null ? (
                    <span className="type-aux text-text-muted">{stage.suggestedProbability}%</span>
                  ) : null}
                </div>
                {stage.entryCriteria ? (
                  <span className="type-aux text-text-muted">Entrada: {stage.entryCriteria}</span>
                ) : null}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  aria-label={`Mover ${stage.name} para cima`}
                  className="h-7 w-7 p-0 type-aux"
                  disabled={busy || index === 0}
                  onClick={() => onMoveStage(stage, -1)}
                >
                  ↑
                </Button>
                <Button
                  variant="ghost"
                  aria-label={`Mover ${stage.name} para baixo`}
                  className="h-7 w-7 p-0 type-aux"
                  disabled={busy || index === stages.length - 1}
                  onClick={() => onMoveStage(stage, 1)}
                >
                  ↓
                </Button>
                <Button
                  variant="ghost"
                  className="px-2.5 py-1 type-button-sm"
                  disabled={busy}
                  onClick={() => onEditStage(stage)}
                >
                  Editar
                </Button>
                <Button
                  variant="ghost"
                  className="px-2.5 py-1 type-button-sm"
                  disabled={busy}
                  onClick={() => onToggleStageActive(stage)}
                >
                  {stage.isActive ? "Desativar" : "Ativar"}
                </Button>
                <Button
                  variant="ghost"
                  aria-label={`Excluir a etapa ${stage.name}`}
                  className="px-2.5 py-1 type-button-sm"
                  disabled={busy || !podeAdministrar}
                  onClick={() => onDeleteStage(stage)}
                >
                  Excluir
                </Button>
              </div>
            </div>
          ))}
          <div className="flex justify-end pt-1">
            <Button variant="secondary" onClick={onCreateStage}>
              + Etapa
            </Button>
          </div>
        </div>
      ) : null}
    </SectionCard>
  );
}

function StageForm({
  draft,
  onChange,
}: {
  draft: StageDraft;
  onChange: (updater: (current: StageDraft) => StageDraft) => void;
}) {
  return (
    <Grade>
      <Field label="Nome" htmlFor="stage-name" largura="largo">
        <Input
          id="stage-name"
          value={draft.name}
          onChange={(event) => onChange((current) => ({ ...current, name: event.target.value }))}
          placeholder="Ex.: Validação técnica"
        />
      </Field>
      <p className="col-span-full type-aux text-text-muted">
        Etapa que já teve negócio não muda de tipo, para não recalcular vendas passadas.
      </p>
      <Field label="Tipo" htmlFor="stage-type" largura="curto">
        <Select
          id="stage-type"
          value={draft.type}
          onValueChange={(value) =>
            onChange((current) => ({ ...current, type: value as PipelineStageType }))
          }
          options={STAGE_TYPE_OPTIONS}
          aria-label="Tipo da etapa"
        />
      </Field>
      <Field label="Probabilidade sugerida (%)" htmlFor="stage-probability" largura="curto">
        <InputNumero
          inteiro
          id="stage-probability"
          value={draft.suggestedProbability}
          onChange={(event) =>
            onChange((current) => ({ ...current, suggestedProbability: event.target.value }))
          }
          placeholder="0-100"
        />
      </Field>
      <Field label="Critério de entrada" htmlFor="stage-entry" largura="inteiro">
        <Input
          id="stage-entry"
          value={draft.entryCriteria}
          onChange={(event) =>
            onChange((current) => ({ ...current, entryCriteria: event.target.value }))
          }
        />
      </Field>
      <Field label="Gatilho de saída" htmlFor="stage-exit" largura="inteiro">
        <Input
          id="stage-exit"
          value={draft.exitTrigger}
          onChange={(event) =>
            onChange((current) => ({ ...current, exitTrigger: event.target.value }))
          }
        />
      </Field>
    </Grade>
  );
}
