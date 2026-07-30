import { useState } from "react";
import { Badge, Button, Dialog, Field, Input, Select, SkeletonStack } from "design-system";
import type { Stage, StageType } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { AdminLayout } from "./AdminLayout";
import { useAdminData } from "./useAdminData";

interface StagesOverride {
  [pipelineId: string]: Stage[];
}

const STAGE_TYPE_OPTIONS = [
  { value: "aberta", label: "Aberta" },
  { value: "ganha", label: "Ganha" },
  { value: "perdida", label: "Perdida" },
];

/**
 * Pipelines e etapas (Fase 11, `/app/admin/pipelines`, doc 05 §9.7: "editar
 * pipeline"/"criar etapa"). Edita o pipeline real `pipeline-vendas-diretas`
 * (7 etapas, doc 08 decisão estrutural 15) via estado local com override —
 * mesmo padrão de `OpportunitiesPage`/`CompaniesPage` — resetado ao trocar
 * de cenário. "+ Pipeline" (criar um segundo pipeline) não é uma das 4
 * interações desta fase — abre toast honesto de fora de escopo.
 */
export function AdminPipelinesPage() {
  const data = useAdminData();
  const { showToast } = useToast();
  const [expanded, setExpanded] = useState(false);
  const [overrides, setOverrides] = useState<StagesOverride>({});
  const [editingStage, setEditingStage] = useState<Stage | null>(null);
  const [creatingStage, setCreatingStage] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftEntry, setDraftEntry] = useState("");
  const [draftExit, setDraftExit] = useState("");
  const [draftType, setDraftType] = useState<StageType>("aberta");

  if (data.loading) {
    return (
      <AdminLayout active="pipelines" title="Pipelines e etapas">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  const pipeline = data.pipelines[0];
  if (!pipeline) {
    return (
      <AdminLayout active="pipelines" title="Pipelines e etapas">
        <p className="font-sans text-xs text-text-muted">Nenhum pipeline configurado.</p>
      </AdminLayout>
    );
  }

  const stages = (overrides[pipeline.id] ?? pipeline.stages).slice().sort((a, b) => a.order - b.order);

  function setStages(next: Stage[]) {
    setOverrides((current) => ({ ...current, [pipeline!.id]: next }));
  }

  function openEdit(stage: Stage) {
    setEditingStage(stage);
    setDraftName(stage.name);
    setDraftEntry(stage.entryCriteria);
    setDraftExit(stage.exitTrigger);
  }

  function saveEdit() {
    if (!editingStage) return;
    setStages(stages.map((stage) => (stage.id === editingStage.id ? { ...stage, name: draftName, entryCriteria: draftEntry, exitTrigger: draftExit } : stage)));
    showToast(`Etapa "${draftName}" atualizada.`);
    setEditingStage(null);
  }

  function openCreate() {
    setDraftName("");
    setDraftEntry("");
    setDraftExit("");
    setDraftType("aberta");
    setCreatingStage(true);
  }

  function saveCreate() {
    if (!draftName.trim()) return;
    const openStages = stages.filter((stage) => stage.type === "aberta");
    const insertOrder = (openStages.at(-1)?.order ?? 0) + 1;
    const shifted = stages.map((stage) => (stage.order >= insertOrder ? { ...stage, order: stage.order + 1 } : stage));
    const slug = draftName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    let newStageId = `stage-${slug}`;
    let suffix = 2;
    while (stages.some((stage) => stage.id === newStageId)) {
      newStageId = `stage-${slug}-${suffix}`;
      suffix += 1;
    }
    const newStage: Stage = {
      id: newStageId,
      name: draftName,
      order: insertOrder,
      type: draftType,
      description: "",
      entryCriteria: draftEntry || "Definido pela equipe.",
      exitTrigger: draftExit || "Definido pela equipe.",
      suggestedProbability: 0,
    };
    setStages([...shifted, newStage]);
    showToast(`Etapa "${draftName}" criada.`);
    setCreatingStage(false);
  }

  return (
    <AdminLayout
      active="pipelines"
      title="Pipelines e etapas"
      description="1 pipeline ativo"
      actions={
        <Button variant="primary" onClick={() => showToast("Criar um segundo pipeline fica fora do escopo deste protótipo.")}>
          + Pipeline
        </Button>
      }
    >
      <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="font-sans text-[13px] font-semibold text-text">{pipeline.name}</span>
          {pipeline.isDefault ? <Badge variant="success">Padrão</Badge> : null}
        </div>
        <p className="font-sans text-xs text-text-muted">{stages.length} etapas: {stages.map((stage) => stage.name).join(" → ")}</p>
        <div className="flex justify-end">
          <Button variant="secondary" onClick={() => setExpanded((current) => !current)}>
            {expanded ? "Ocultar etapas" : "Editar etapas"}
          </Button>
        </div>

        {expanded ? (
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            {stages.map((stage) => (
              <div key={stage.id} className="flex items-center justify-between gap-2 rounded-ds border border-border px-3 py-2">
                <div className="flex flex-col">
                  <span className="font-sans text-xs font-medium text-text">
                    {stage.order}. {stage.name}
                  </span>
                  <span className="font-sans text-[11px] text-text-muted">Entrada: {stage.entryCriteria}</span>
                </div>
                <Button variant="ghost" className="h-7 px-2.5 text-xs" onClick={() => openEdit(stage)}>
                  Editar
                </Button>
              </div>
            ))}
            <div className="flex justify-end pt-1">
              <Button variant="secondary" onClick={openCreate}>
                + Etapa
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <Dialog
        trigger={<span />}
        open={editingStage !== null}
        onOpenChange={(open) => !open && setEditingStage(null)}
        title="Editar etapa"
        description={editingStage?.name}
      >
        <Field label="Nome" htmlFor="stage-edit-name">
          <Input id="stage-edit-name" value={draftName} onChange={(event) => setDraftName(event.target.value)} />
        </Field>
        <Field label="Critério de entrada" htmlFor="stage-edit-entry">
          <Input id="stage-edit-entry" value={draftEntry} onChange={(event) => setDraftEntry(event.target.value)} />
        </Field>
        <Field label="Gatilho de saída" htmlFor="stage-edit-exit">
          <Input id="stage-edit-exit" value={draftExit} onChange={(event) => setDraftExit(event.target.value)} />
        </Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={() => setEditingStage(null)}>
            Cancelar
          </Button>
          <Button variant="primary" onClick={saveEdit}>
            Salvar
          </Button>
        </div>
      </Dialog>

      <Dialog trigger={<span />} open={creatingStage} onOpenChange={setCreatingStage} title="Nova etapa" description={pipeline.name}>
        <Field label="Nome" htmlFor="stage-new-name">
          <Input id="stage-new-name" value={draftName} onChange={(event) => setDraftName(event.target.value)} placeholder="Ex.: Validação técnica" />
        </Field>
        <Field label="Tipo" htmlFor="stage-new-type">
          <Select id="stage-new-type" value={draftType} onValueChange={(value) => setDraftType(value as StageType)} options={STAGE_TYPE_OPTIONS} aria-label="Tipo da etapa" />
        </Field>
        <Field label="Critério de entrada" htmlFor="stage-new-entry">
          <Input id="stage-new-entry" value={draftEntry} onChange={(event) => setDraftEntry(event.target.value)} />
        </Field>
        <Field label="Gatilho de saída" htmlFor="stage-new-exit">
          <Input id="stage-new-exit" value={draftExit} onChange={(event) => setDraftExit(event.target.value)} />
        </Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={() => setCreatingStage(false)}>
            Cancelar
          </Button>
          <Button variant="primary" disabled={!draftName.trim()} onClick={saveCreate}>
            Criar etapa
          </Button>
        </div>
      </Dialog>
    </AdminLayout>
  );
}
