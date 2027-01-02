import { useState } from "react";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { ApiError } from "../../api/client.js";
import {
  createCustomFieldDefinition,
  CUSTOM_FIELD_ENTITY_TYPES,
  CUSTOM_FIELD_TYPES,
  listCustomFieldDefinitions,
  removeCustomFieldDefinition,
  updateCustomFieldDefinition,
  type CustomFieldDefinitionDto,
  type CustomFieldEntityType,
  type CustomFieldType,
} from "../../api/custom-fields.js";
import { AdminLayout } from "./AdminLayout.js";
import { useShellData } from "../../shell/useSession.js";
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  Field,
  Input,
  Select,
  SectionCard,
  SkeletonStack,
  Textarea,
} from "./ui.js";
import { Acoes } from "../../shared/Formulario.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

const ENTITY_LABEL: Record<CustomFieldEntityType, string> = {
  company: "Empresa",
  person: "Pessoa",
  lead: "Lead",
  opportunity: "Oportunidade",
};

const FIELD_TYPE_LABEL: Record<CustomFieldType, string> = {
  text: "Texto",
  number: "Número",
  date: "Data",
  boolean: "Sim/Não",
  select: "Seleção única",
};

const MOTIVO_SOMENTE_ORG_ADMIN = "Apenas o Administrador da Organização pode fazer isso";

interface FormState {
  entityType: CustomFieldEntityType;
  key: string;
  label: string;
  fieldType: CustomFieldType;
  required: boolean;
  showInForm: boolean;
  showInDetail: boolean;
  showInList: boolean;
  showInFilter: boolean;
  optionsText: string;
}

function emptyForm(entityType: CustomFieldEntityType): FormState {
  return {
    entityType,
    key: "",
    label: "",
    fieldType: "text",
    required: false,
    showInForm: true,
    showInDetail: true,
    showInList: false,
    showInFilter: false,
    optionsText: "",
  };
}

/**
 * U-CRMB-22 onda 3 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026) — cadastro de campo
 * personalizado por entidade (tipo, obrigatório, opções, onde aparece). As guardas de
 * `org_admin` já existem no backend (`CustomFieldDefinitionsController`, `OrgAdminGuard`
 * no `POST`/`PATCH`/`DELETE`, leitura liberada) — esta tela só desliga os controles de
 * escrita para quem não é Administrador, nunca confia nisso como guarda real. Busca via
 * `useAsyncData` (mesmo padrão de `AdminAiUsagePage`) — reset de `loading`/`error` ao trocar
 * `entityFilter` acontece DURANTE o render, nunca síncrono dentro do efeito (`react-hooks/
 * set-state-in-effect`).
 */
export function AdminCustomFieldsPage() {
  const { user } = useShellData();
  const podeAdministrar = user?.role === "org_admin";

  const [entityFilter, setEntityFilter] = useState<CustomFieldEntityType>("company");
  const { data, loading, error, refetch } = useAsyncData(
    () => listCustomFieldDefinitions(entityFilter),
    [entityFilter],
  );
  const definitions: CustomFieldDefinitionDto[] = data ?? [];
  const loadError = error ? mensagemDeCarregamento(error, "os campos personalizados") : null;

  const [dialogOpen, setDialogOpen] = useState(false);
  const criar = useChaveDeCriacao(dialogOpen);
  const [editing, setEditing] = useState<CustomFieldDefinitionDto | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm("company"));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [aExcluir, setAExcluir] = useState<CustomFieldDefinitionDto | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm(entityFilter));
    setFormError(null);
    setDialogOpen(true);
  }

  function openEdit(def: CustomFieldDefinitionDto) {
    setEditing(def);
    setForm({
      entityType: def.entityType,
      key: def.key,
      label: def.label,
      fieldType: def.fieldType,
      required: def.required,
      showInForm: def.showInForm,
      showInDetail: def.showInDetail,
      showInList: def.showInList,
      showInFilter: def.showInFilter,
      optionsText: def.options.map((o) => o.label).join("\n"),
    });
    setFormError(null);
    setDialogOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    setFormError(null);
    try {
      const options =
        form.fieldType === "select"
          ? form.optionsText
              .split("\n")
              .map((line) => line.trim())
              .filter((line) => line.length > 0)
          : undefined;

      if (editing) {
        await updateCustomFieldDefinition(editing.id, {
          label: form.label,
          required: form.required,
          showInForm: form.showInForm,
          showInDetail: form.showInDetail,
          showInList: form.showInList,
          showInFilter: form.showInFilter,
          options,
        });
      } else {
        await criar((chave) =>
          createCustomFieldDefinition(
            {
              entityType: form.entityType,
              key: form.key,
              label: form.label,
              fieldType: form.fieldType,
              required: form.required,
              showInForm: form.showInForm,
              showInDetail: form.showInDetail,
              showInList: form.showInList,
              showInFilter: form.showInFilter,
              options,
            },
            chave,
          ),
        );
      }
      setDialogOpen(false);
      refetch();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Não foi possível salvar o campo.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove(def: CustomFieldDefinitionDto) {
    setAExcluir(null);
    setRemoveError(null);
    try {
      await removeCustomFieldDefinition(def.id);
      refetch();
    } catch (err) {
      setRemoveError(err instanceof ApiError ? err.message : "Não foi possível excluir o campo.");
    }
  }

  return (
    <AdminLayout
      active="campos-personalizados"
      title="Campos personalizados"
      publishTitle
      description="Campo adicional por empresa, pessoa, lead ou oportunidade — tipo, obrigatoriedade, opções e onde ele aparece."
    >
      <SectionCard bodyClassName="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Field label="Entidade" htmlFor="custom-fields-entity-filter" className="w-56">
            <Select
              id="custom-fields-entity-filter"
              value={entityFilter}
              onValueChange={(value) => setEntityFilter(value as CustomFieldEntityType)}
              options={CUSTOM_FIELD_ENTITY_TYPES.map((entityType) => ({
                value: entityType,
                label: ENTITY_LABEL[entityType],
              }))}
            />
          </Field>
          <Button
            variant="primary"
            disabled={!podeAdministrar}
            title={podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN}
            onClick={openCreate}
          >
            Novo campo
          </Button>
        </div>

        {loadError ? <InlineError message={loadError} onRetry={refetch} /> : null}
        {removeError ? <InlineError message={removeError} /> : null}
        <Dialog
          title="Confirmar exclusão"
          open={aExcluir !== null}
          onOpenChange={(open) => {
            if (!open) setAExcluir(null);
          }}
        >
          <p className="type-aux text-text-soft">
            {aExcluir
              ? `Excluir o campo "${aExcluir.label}"? O valor já gravado é preservado.`
              : ""}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setAExcluir(null)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (aExcluir) handleRemove(aExcluir);
              }}
            >
              Excluir
            </Button>
          </div>
        </Dialog>

        {loading ? (
          <SkeletonStack />
        ) : definitions.length === 0 ? (
          <p className="type-aux text-text-muted">
            Nenhum campo personalizado para {ENTITY_LABEL[entityFilter].toLowerCase()}.
          </p>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[40rem] border-collapse font-sans text-xs">
              <thead>
                <tr className="text-left text-text-muted">
                  <th className="py-1.5 pr-3 type-th text-text-muted">Rótulo</th>
                  <th className="py-1.5 pr-3 type-th text-text-muted">Chave</th>
                  <th className="py-1.5 pr-3 type-th text-text-muted">Tipo</th>
                  <th className="py-1.5 pr-3 type-th text-text-muted">Obrigatório</th>
                  <th className="py-1.5 pr-3 type-th text-text-muted">Onde aparece</th>
                  <th className="py-1.5 type-th text-text-muted" />
                </tr>
              </thead>
              <tbody>
                {definitions.map((def) => (
                  <tr key={def.id} className="border-t border-border text-text">
                    <td className="py-1.5 pr-3">{def.label}</td>
                    <td className="py-1.5 pr-3 font-mono text-text-soft">custom:{def.key}</td>
                    <td className="py-1.5 pr-3">{FIELD_TYPE_LABEL[def.fieldType]}</td>
                    <td className="py-1.5 pr-3">
                      {def.required ? <Badge variant="warning">obrigatório</Badge> : "—"}
                    </td>
                    <td className="py-1.5 pr-3 text-text-soft">
                      {[
                        def.showInForm && "formulário",
                        def.showInDetail && "detalhe",
                        def.showInList && "lista",
                        def.showInFilter && "filtro",
                      ]
                        .filter(Boolean)
                        .join(", ") || "—"}
                    </td>
                    <td className="py-1.5 text-right">
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="ghost"
                          disabled={!podeAdministrar}
                          title={podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN}
                          onClick={() => openEdit(def)}
                        >
                          Editar
                        </Button>
                        <Button
                          variant="danger"
                          disabled={!podeAdministrar}
                          title={podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN}
                          onClick={() => setAExcluir(def)}
                        >
                          Excluir
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <Dialog
        title={editing ? "Editar campo personalizado" : "Novo campo personalizado"}
        tamanho="longo"
        open={dialogOpen}
        onOpenChange={setDialogOpen}
      >
        <div className="formulario-grade">
          {!editing ? (
            <>
              <Field label="Entidade" htmlFor="cf-entity" largura="curto">
                <Select
                  id="cf-entity"
                  value={form.entityType}
                  onValueChange={(value) =>
                    setForm((f) => ({ ...f, entityType: value as CustomFieldEntityType }))
                  }
                  options={CUSTOM_FIELD_ENTITY_TYPES.map((entityType) => ({
                    value: entityType,
                    label: ENTITY_LABEL[entityType],
                  }))}
                />
              </Field>
              <Field label="Tipo" htmlFor="cf-type" largura="curto">
                <Select
                  id="cf-type"
                  value={form.fieldType}
                  onValueChange={(value) =>
                    setForm((f) => ({ ...f, fieldType: value as CustomFieldType }))
                  }
                  options={CUSTOM_FIELD_TYPES.map((fieldType) => ({
                    value: fieldType,
                    label: FIELD_TYPE_LABEL[fieldType],
                  }))}
                />
              </Field>
            </>
          ) : null}

          <Field
            label="Rótulo (exibido na tela)"
            htmlFor="cf-label"
            largura={editing ? "inteiro" : "metade"}
          >
            <Input
              id="cf-label"
              value={form.label}
              onChange={(event) => setForm((f) => ({ ...f, label: event.target.value }))}
            />
          </Field>
          {!editing ? (
            <Field
              label="Código do campo (minúsculo, sem espaço; não muda depois)"
              htmlFor="cf-key"
              largura="metade"
            >
              <Input
                id="cf-key"
                value={form.key}
                onChange={(event) => setForm((f) => ({ ...f, key: event.target.value }))}
              />
            </Field>
          ) : null}

          {form.fieldType === "select" ? (
            <Field label="Opções (uma por linha)" htmlFor="cf-options" largura="inteiro">
              <Textarea
                id="cf-options"
                rows={4}
                value={form.optionsText}
                onChange={(event) => setForm((f) => ({ ...f, optionsText: event.target.value }))}
              />
            </Field>
          ) : null}

          <label className="flex items-start gap-2.5 self-end pb-2">
            <Checkbox
              id="cf-required"
              checked={form.required}
              onChange={(event) => setForm((f) => ({ ...f, required: event.target.checked }))}
            />
            <span className="font-sans type-aux text-text">Obrigatório</span>
          </label>

          <div data-largura="inteiro" className="flex flex-col gap-1.5">
            <span className="font-sans type-aux font-semibold text-text">Onde aparece</span>
            <label className="flex items-start gap-2.5">
              <Checkbox
                id="cf-show-in-form"
                checked={form.showInForm}
                onChange={(event) => setForm((f) => ({ ...f, showInForm: event.target.checked }))}
              />
              <span className="font-sans type-aux text-text">Formulário de cadastro/edição</span>
            </label>
            <label className="flex items-start gap-2.5">
              <Checkbox
                id="cf-show-in-detail"
                checked={form.showInDetail}
                onChange={(event) => setForm((f) => ({ ...f, showInDetail: event.target.checked }))}
              />
              <span className="font-sans type-aux text-text">Tela de detalhe</span>
            </label>
            <label className="flex items-start gap-2.5">
              <Checkbox
                id="cf-show-in-list"
                checked={form.showInList}
                onChange={(event) => setForm((f) => ({ ...f, showInList: event.target.checked }))}
              />
              <span className="font-sans type-aux text-text">Coluna na lista</span>
            </label>
            <label className="flex items-start gap-2.5">
              <Checkbox
                id="cf-show-in-filter"
                checked={form.showInFilter}
                onChange={(event) => setForm((f) => ({ ...f, showInFilter: event.target.checked }))}
              />
              <span className="font-sans type-aux text-text">Filtro da lista</span>
            </label>
          </div>

          {formError ? (
            <div data-largura="inteiro">
              <InlineError message={formError} />
            </div>
          ) : null}

          <Acoes rotulo="Salvar" enviando={saving} onConfirmar={() => void handleSave()} />
        </div>
      </Dialog>
    </AdminLayout>
  );
}
