import { useState } from "react";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { ApiError } from "../../api/client.js";
import { CUSTOM_FIELD_ENTITY_TYPES, type CustomFieldEntityType } from "../../api/custom-fields.js";
import { useCustomFieldDefinitions } from "../../shared/CustomFieldsSection.js";
import { textoDeCondicaoEmFrase } from "../../shared/condicao.js";
import { FIELD_LABEL } from "./AdminAuditTrailPage.js";
import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_TRIGGER_TYPES,
  createAutomationRule,
  listAutomationRules,
  listAutomationRuns,
  removeAutomationRule,
  updateAutomationRule,
  type AutomationActionType,
  type AutomationRuleDto,
  type AutomationRunDto,
  type AutomationTriggerType,
} from "../../api/automations.js";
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

const ENTITY_LABEL: Record<CustomFieldEntityType, string> = {
  company: "Empresa",
  person: "Pessoa",
  lead: "Lead",
  opportunity: "Oportunidade",
};

const TRIGGER_LABEL: Record<AutomationTriggerType, string> = {
  registro_criado: "Registro criado",
  mudanca_etapa: "Mudança de etapa",
  mudanca_campo: "Mudança de campo",
};

const ACTION_LABEL: Record<AutomationActionType, string> = {
  criar_tarefa: "Criar tarefa",
  notificar: "Notificar",
  preencher_campo: "Preencher campo personalizado",
  enviar_email: "Enviar e-mail",
  chamar_webhook: "Chamar webhook",
};

const MOTIVO_SOMENTE_ORG_ADMIN = "Apenas o Administrador da Organização pode fazer isso";

interface FormState {
  name: string;
  entityType: CustomFieldEntityType;
  triggerType: AutomationTriggerType;
  triggerField: string;
  conditionText: string;
  actionType: AutomationActionType;
  enabled: boolean;
  // criar_tarefa
  taskTitle: string;
  taskDescription: string;
  taskPriority: "alta" | "media" | "baixa";
  // notificar
  notifyTarget: "fixed" | "org_admins";
  notifyUserId: string;
  notifyTitle: string;
  notifyBody: string;
  notifyRoute: string;
  // preencher_campo
  fieldDefinitionId: string;
  fieldValue: string;
  // enviar_email
  emailTo: string;
  emailSubject: string;
  emailBody: string;
  // chamar_webhook
  webhookUrl: string;
  webhookSecret: string;
}

type SetForm = (updater: (form: FormState) => FormState) => void;

function emptyForm(): FormState {
  return {
    name: "",
    entityType: "company",
    triggerType: "registro_criado",
    triggerField: "",
    conditionText: "",
    actionType: "criar_tarefa",
    enabled: true,
    taskTitle: "",
    taskDescription: "",
    taskPriority: "media",
    notifyTarget: "org_admins",
    notifyUserId: "",
    notifyTitle: "",
    notifyBody: "",
    notifyRoute: "",
    fieldDefinitionId: "",
    fieldValue: "",
    emailTo: "",
    emailSubject: "",
    emailBody: "",
    webhookUrl: "",
    webhookSecret: "",
  };
}

function buildActionPayload(form: FormState): Record<string, unknown> {
  switch (form.actionType) {
    case "criar_tarefa":
      return {
        title: form.taskTitle,
        description: form.taskDescription || null,
        priority: form.taskPriority,
      };
    case "notificar":
      return {
        target: form.notifyTarget,
        userId: form.notifyTarget === "fixed" ? form.notifyUserId : null,
        title: form.notifyTitle,
        body: form.notifyBody || null,
        route: form.notifyRoute,
      };
    case "preencher_campo":
      return { fieldDefinitionId: form.fieldDefinitionId, value: form.fieldValue };
    case "enviar_email":
      return { to: form.emailTo, subject: form.emailSubject, body: form.emailBody };
    case "chamar_webhook": {
      const payload: Record<string, unknown> = { url: form.webhookUrl };
      if (form.webhookSecret) payload.secret = form.webhookSecret;
      return payload;
    }
  }
}

function extractTaskFormFields(payload: Record<string, unknown>): Partial<FormState> {
  return {
    taskTitle: typeof payload.title === "string" ? payload.title : "",
    taskDescription: typeof payload.description === "string" ? payload.description : "",
    taskPriority: (payload.priority as FormState["taskPriority"]) ?? "media",
  };
}

function extractNotifyFormFields(payload: Record<string, unknown>): Partial<FormState> {
  return {
    notifyTarget: (payload.target as FormState["notifyTarget"]) ?? "org_admins",
    notifyUserId: typeof payload.userId === "string" ? payload.userId : "",
    notifyTitle: typeof payload.title === "string" ? payload.title : "",
    notifyBody: typeof payload.body === "string" ? payload.body : "",
    notifyRoute: typeof payload.route === "string" ? payload.route : "",
  };
}

function extractFieldFormFields(payload: Record<string, unknown>): Partial<FormState> {
  return {
    fieldDefinitionId:
      typeof payload.fieldDefinitionId === "string" ? payload.fieldDefinitionId : "",
    fieldValue: "",
  };
}

function extractEmailFormFields(payload: Record<string, unknown>): Partial<FormState> {
  return {
    emailTo: typeof payload.to === "string" ? payload.to : "",
    emailSubject: typeof payload.subject === "string" ? payload.subject : "",
    emailBody: typeof payload.body === "string" ? payload.body : "",
  };
}

function extractWebhookFormFields(payload: Record<string, unknown>): Partial<FormState> {
  return {
    webhookUrl: typeof payload.url === "string" ? payload.url : "",
    webhookSecret: "",
  };
}

/** Espelho de buildActionPayload, na direção contrária (payload gravado para campos do formulário) — mesmo motivo de delegar por actionType a uma função própria por ramo. */
function extractActionFormFields(
  actionType: AutomationActionType,
  payload: Record<string, unknown>,
): Partial<FormState> {
  switch (actionType) {
    case "criar_tarefa":
      return extractTaskFormFields(payload);
    case "notificar":
      return extractNotifyFormFields(payload);
    case "preencher_campo":
      return extractFieldFormFields(payload);
    case "enviar_email":
      return extractEmailFormFields(payload);
    case "chamar_webhook":
      return extractWebhookFormFields(payload);
  }
}

function runStatusBadge(status: AutomationRunDto["status"]) {
  if (status === "concluido") return <Badge variant="success">concluído</Badge>;
  if (status === "falhou") return <Badge variant="danger">falhou</Badge>;
  return <Badge variant="inactive">{status}</Badge>;
}

/** Cada `*Fields` abaixo é a seção de `actionPayload` de UM `actionType` — extraídas da tela
 * principal para que a complexidade condicional de cada ação fique isolada na própria
 * função (`sonarjs/cognitive-complexity`), em vez de somar tudo no componente da página. */
function CriarTarefaFields({ form, setForm }: { form: FormState; setForm: SetForm }) {
  return (
    <>
      <Field label="Título da tarefa" htmlFor="auto-task-title">
        <Input
          id="auto-task-title"
          value={form.taskTitle}
          onChange={(event) => setForm((f) => ({ ...f, taskTitle: event.target.value }))}
        />
      </Field>
      <Field label="Descrição (opcional)" htmlFor="auto-task-description" largura="inteiro">
        <Textarea
          id="auto-task-description"
          rows={2}
          value={form.taskDescription}
          onChange={(event) => setForm((f) => ({ ...f, taskDescription: event.target.value }))}
        />
      </Field>
      <Field label="Prioridade" htmlFor="auto-task-priority">
        <Select
          id="auto-task-priority"
          value={form.taskPriority}
          onValueChange={(value) =>
            setForm((f) => ({ ...f, taskPriority: value as FormState["taskPriority"] }))
          }
          options={[
            { value: "alta", label: "Alta" },
            { value: "media", label: "Média" },
            { value: "baixa", label: "Baixa" },
          ]}
        />
      </Field>
      <p className="type-aux text-text-muted">
        A tarefa vai ao responsável pelo registro que disparou a automação.
      </p>
    </>
  );
}

function NotificarFields({ form, setForm }: { form: FormState; setForm: SetForm }) {
  return (
    <>
      <Field label="Para quem" htmlFor="auto-notify-target">
        <Select
          id="auto-notify-target"
          value={form.notifyTarget}
          onValueChange={(value) =>
            setForm((f) => ({ ...f, notifyTarget: value as FormState["notifyTarget"] }))
          }
          options={[
            { value: "org_admins", label: "Administradores da organização" },
            { value: "fixed", label: "Usuário fixo" },
          ]}
        />
      </Field>
      {form.notifyTarget === "fixed" ? (
        <Field
          label="Id do usuário"
          htmlFor="auto-notify-user"
          help="O id interno do usuário (ver a lista em Usuários e equipes)."
        >
          <Input
            id="auto-notify-user"
            value={form.notifyUserId}
            onChange={(event) => setForm((f) => ({ ...f, notifyUserId: event.target.value }))}
          />
        </Field>
      ) : null}
      <Field label="Título" htmlFor="auto-notify-title">
        <Input
          id="auto-notify-title"
          value={form.notifyTitle}
          onChange={(event) => setForm((f) => ({ ...f, notifyTitle: event.target.value }))}
        />
      </Field>
      <Field label="Mensagem (opcional)" htmlFor="auto-notify-body" largura="inteiro">
        <Textarea
          id="auto-notify-body"
          rows={2}
          value={form.notifyBody}
          onChange={(event) => setForm((f) => ({ ...f, notifyBody: event.target.value }))}
        />
      </Field>
      <Field
        label="Rota ao clicar"
        htmlFor="auto-notify-route"
        help="Obrigatória — para onde a notificação leva, ex. /app/opportunities."
      >
        <Input
          placeholder="/app/opportunities"
          id="auto-notify-route"
          value={form.notifyRoute}
          onChange={(event) => setForm((f) => ({ ...f, notifyRoute: event.target.value }))}
        />
      </Field>
    </>
  );
}

/**
 * CMCRM-F4-005 (achado da F4): era um campo de texto livre pedindo para colar o UUID do
 * campo personalizado ("ver em Campos personalizados", outra tela) — agora é a mesma lista
 * de campos (`useCustomFieldDefinitions`, já usada em Empresas/Pessoas/Leads/Oportunidades),
 * escopada ao tipo de registro da regra (`form.entityType`).
 */
function PreencherCampoFields({ form, setForm }: { form: FormState; setForm: SetForm }) {
  const definitions = useCustomFieldDefinitions(form.entityType);
  return (
    <>
      <Field
        label="Campo personalizado"
        htmlFor="auto-field-id"
        help="O campo que a regra preenche."
      >
        <Select
          id="auto-field-id"
          value={form.fieldDefinitionId}
          onValueChange={(value) => setForm((f) => ({ ...f, fieldDefinitionId: value }))}
          options={[
            { value: "", label: "Escolher campo…" },
            ...(definitions ?? []).map((definition) => ({
              value: definition.id,
              label: definition.label,
            })),
          ]}
        />
      </Field>
      <Field
        label="Valor a gravar"
        htmlFor="auto-field-value"
        help="Deixe em branco para limpar o campo quando a regra disparar."
      >
        <Input
          id="auto-field-value"
          value={form.fieldValue}
          onChange={(event) => setForm((f) => ({ ...f, fieldValue: event.target.value }))}
        />
      </Field>
    </>
  );
}

function EnviarEmailFields({ form, setForm }: { form: FormState; setForm: SetForm }) {
  return (
    <>
      <Field label="Para (e-mail)" htmlFor="auto-email-to" help="O endereço que recebe o e-mail.">
        <Input
          id="auto-email-to"
          value={form.emailTo}
          onChange={(event) => setForm((f) => ({ ...f, emailTo: event.target.value }))}
        />
      </Field>
      <Field label="Assunto" htmlFor="auto-email-subject">
        <Input
          id="auto-email-subject"
          value={form.emailSubject}
          onChange={(event) => setForm((f) => ({ ...f, emailSubject: event.target.value }))}
        />
      </Field>
      <Field largura="inteiro" label="Corpo" htmlFor="auto-email-body">
        <Textarea
          id="auto-email-body"
          rows={3}
          value={form.emailBody}
          onChange={(event) => setForm((f) => ({ ...f, emailBody: event.target.value }))}
        />
      </Field>
      <p className="type-aux text-text-muted">
        Usa a conexão de e-mail compartilhada da organização (Administração &gt; Integrações) — sem
        ela configurada, a execução falha com motivo claro.
      </p>
    </>
  );
}

function ChamarWebhookFields({
  form,
  setForm,
  secretConfigured,
}: {
  form: FormState;
  setForm: SetForm;
  secretConfigured: boolean;
}) {
  const secretLabel = secretConfigured
    ? "Segredo HMAC (definido — deixe em branco para manter)"
    : "Segredo HMAC (assina o corpo com HMAC-SHA256)";
  return (
    <>
      <Field
        label="URL (http ou https)"
        htmlFor="auto-webhook-url"
        help="O endereço que recebe a chamada quando a regra dispara."
      >
        <Input
          id="auto-webhook-url"
          placeholder="https://exemplo.com/webhook"
          value={form.webhookUrl}
          onChange={(event) => setForm((f) => ({ ...f, webhookUrl: event.target.value }))}
        />
      </Field>
      <Field
        label={secretLabel}
        htmlFor="auto-webhook-secret"
        help="Obrigatório — usado para o destino confirmar que a chamada veio desta organização."
      >
        <Input
          id="auto-webhook-secret"
          type="password"
          value={form.webhookSecret}
          onChange={(event) => setForm((f) => ({ ...f, webhookSecret: event.target.value }))}
        />
      </Field>
      <p className="type-aux text-text-muted">
        A URL nunca é resolvida nem chamada fora da organização configurada — rede interna e
        endereço de metadata de nuvem são recusados já ao salvar a regra (quando a URL já é um
        endereço de rede, não um nome) e sempre de novo na execução. O segredo nunca é devolvido por
        esta tela depois de salvo.
      </p>
    </>
  );
}

function ActionPayloadFields({
  form,
  setForm,
  secretConfigured,
}: {
  form: FormState;
  setForm: SetForm;
  secretConfigured: boolean;
}) {
  switch (form.actionType) {
    case "criar_tarefa":
      return <CriarTarefaFields form={form} setForm={setForm} />;
    case "notificar":
      return <NotificarFields form={form} setForm={setForm} />;
    case "preencher_campo":
      return <PreencherCampoFields form={form} setForm={setForm} />;
    case "enviar_email":
      return <EnviarEmailFields form={form} setForm={setForm} />;
    case "chamar_webhook":
      return (
        <ChamarWebhookFields form={form} setForm={setForm} secretConfigured={secretConfigured} />
      );
  }
}

function RulesTable({
  rules,
  entityFilter,
  podeAdministrar,
  onHistory,
  onEdit,
  onRemove,
}: {
  rules: AutomationRuleDto[];
  entityFilter: CustomFieldEntityType;
  podeAdministrar: boolean;
  onHistory: (rule: AutomationRuleDto) => void;
  onEdit: (rule: AutomationRuleDto) => void;
  onRemove: (rule: AutomationRuleDto) => void;
}) {
  if (rules.length === 0) {
    return (
      <p className="type-aux text-text-muted">
        Nenhuma regra de automação para {ENTITY_LABEL[entityFilter].toLowerCase()}.
      </p>
    );
  }
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full min-w-[44rem] border-collapse font-sans text-xs">
        <thead>
          <tr className="text-left text-text-muted">
            <th className="py-1.5 pr-3 type-th text-text-muted">Nome</th>
            <th className="py-1.5 pr-3 type-th text-text-muted">Gatilho</th>
            <th className="py-1.5 pr-3 type-th text-text-muted">Ação</th>
            <th className="py-1.5 pr-3 type-th text-text-muted">Status</th>
            <th className="py-1.5 type-th text-text-muted" />
          </tr>
        </thead>
        <tbody>
          {rules.map((rule) => (
            <tr key={rule.id} className="border-t border-border text-text">
              <td className="py-1.5 pr-3">{rule.name}</td>
              <td className="py-1.5 pr-3">
                {TRIGGER_LABEL[rule.triggerType]}
                {rule.triggerField ? ` (${rule.triggerField})` : ""}
              </td>
              <td className="py-1.5 pr-3">{ACTION_LABEL[rule.actionType]}</td>
              <td className="py-1.5 pr-3">
                {rule.enabled ? (
                  <Badge variant="success">ativa</Badge>
                ) : (
                  <Badge variant="inactive">desligada</Badge>
                )}
              </td>
              <td className="py-1.5 text-right">
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => onHistory(rule)}>
                    Histórico
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={!podeAdministrar}
                    title={podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN}
                    onClick={() => onEdit(rule)}
                  >
                    Editar
                  </Button>
                  <Button
                    variant="danger"
                    disabled={!podeAdministrar}
                    title={podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN}
                    onClick={() => onRemove(rule)}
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
  );
}

function RuleFormDialog({
  open,
  onOpenChange,
  editing,
  form,
  setForm,
  saving,
  formError,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: AutomationRuleDto | null;
  form: FormState;
  setForm: SetForm;
  saving: boolean;
  formError: string | null;
  onSave: () => void;
}) {
  const editingSecretConfigured = Boolean(editing && editing.actionPayload.secretConfigured);
  const definitions = useCustomFieldDefinitions(form.entityType);
  const condicaoEmFrase = textoDeCondicaoEmFrase(form.conditionText, (campo) => {
    if (campo.startsWith("custom:")) {
      const id = campo.slice("custom:".length);
      return (
        definitions?.find((definition) => definition.id === id)?.label ?? "Campo personalizado"
      );
    }
    return FIELD_LABEL[campo] ?? "Outro campo";
  });
  return (
    <Dialog
      title={editing ? "Editar regra de automação" : "Nova regra de automação"}
      open={open}
      onOpenChange={onOpenChange}
      tamanho="longo"
    >
      <div className="formulario-grade">
        <Field label="Nome" htmlFor="auto-name" largura={editing ? "inteiro" : "metade"}>
          <Input
            id="auto-name"
            value={form.name}
            onChange={(event) => setForm((f) => ({ ...f, name: event.target.value }))}
          />
        </Field>

        {!editing ? (
          <>
            <Field label="Entidade" htmlFor="auto-entity" largura="curto">
              <Select
                id="auto-entity"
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
            <Field label="Gatilho" htmlFor="auto-trigger" largura="curto">
              <Select
                id="auto-trigger"
                value={form.triggerType}
                onValueChange={(value) =>
                  setForm((f) => ({ ...f, triggerType: value as AutomationTriggerType }))
                }
                options={AUTOMATION_TRIGGER_TYPES.filter(
                  (t) => t !== "mudanca_etapa" || form.entityType === "opportunity",
                ).map((triggerType) => ({ value: triggerType, label: TRIGGER_LABEL[triggerType] }))}
              />
            </Field>
          </>
        ) : null}

        {form.triggerType === "mudanca_campo" ? (
          <Field
            label="Campo que dispara (nome nativo ou custom:<id>)"
            htmlFor="auto-trigger-field"
            largura="inteiro"
          >
            <Input
              id="auto-trigger-field"
              value={form.triggerField}
              onChange={(event) => setForm((f) => ({ ...f, triggerField: event.target.value }))}
            />
          </Field>
        ) : null}

        <Field
          label="Condição (avançado, opcional)"
          htmlFor="auto-condition"
          largura="inteiro"
          help={
            'Deixe em branco para disparar sempre. Formato JSON, ex.: {"field":"status","op":"eq","value":"ativo"} — combine várias com {"all":[...]} (todas) ou {"any":[...]} (qualquer uma).'
          }
        >
          <Textarea
            id="auto-condition"
            rows={3}
            value={form.conditionText}
            onChange={(event) => setForm((f) => ({ ...f, conditionText: event.target.value }))}
          />
        </Field>
        <p
          data-largura="inteiro"
          className="type-aux text-text-soft"
          data-testid="auto-condition-frase"
        >
          {condicaoEmFrase === null
            ? "Sem condição: a regra dispara sempre."
            : condicaoEmFrase === undefined
              ? "O formato avançado ainda não pôde ser lido como regra."
              : `A regra dispara quando ${condicaoEmFrase}.`}
        </p>

        <div data-largura="inteiro" className="formulario-grade">
          {!editing ? (
            <Field label="Ação" htmlFor="auto-action" largura="metade">
              <Select
                id="auto-action"
                value={form.actionType}
                onValueChange={(value) =>
                  setForm((f) => ({ ...f, actionType: value as AutomationActionType }))
                }
                options={AUTOMATION_ACTION_TYPES.map((actionType) => ({
                  value: actionType,
                  label: ACTION_LABEL[actionType],
                }))}
              />
            </Field>
          ) : (
            <p data-largura="metade" className="type-aux text-text-muted">
              Ação: {ACTION_LABEL[form.actionType]}
            </p>
          )}

          <ActionPayloadFields
            form={form}
            setForm={setForm}
            secretConfigured={editingSecretConfigured}
          />
        </div>

        <label data-largura="inteiro" className="flex items-start gap-2.5">
          <Checkbox
            id="automation-rule-enabled"
            checked={form.enabled}
            onChange={(event) => setForm((f) => ({ ...f, enabled: event.target.checked }))}
          />
          <span className="font-sans type-aux text-text">Regra ativa</span>
        </label>

        {formError ? (
          <div data-largura="inteiro">
            <InlineError message={formError} />
          </div>
        ) : null}

        <Acoes rotulo="Salvar" enviando={saving} onConfirmar={onSave} />
      </div>
    </Dialog>
  );
}

function RunsHistoryDialog({
  rule,
  runs,
  loading,
  error,
  onOpenChange,
}: {
  rule: AutomationRuleDto | null;
  runs: AutomationRunDto[];
  loading: boolean;
  error: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const title = rule ? `Histórico de execução — ${rule.name}` : "Histórico de execução";
  return (
    <Dialog title={title} open={rule !== null} onOpenChange={onOpenChange} tamanho="longo">
      {error ? <InlineError message={error} /> : null}
      {loading ? <SkeletonStack /> : null}
      {!loading && runs.length === 0 ? (
        <p className="type-aux text-text-muted">Nenhuma execução registrada ainda.</p>
      ) : null}
      {!loading && runs.length > 0 ? (
        <div className="max-h-96 min-w-0 overflow-y-auto overflow-x-auto">
          <table className="w-full min-w-[32rem] border-collapse font-sans text-xs">
            <thead>
              <tr className="text-left text-text-muted">
                <th className="py-1.5 pr-3 type-th text-text-muted">Quando</th>
                <th className="py-1.5 pr-3 type-th text-text-muted">Status</th>
                <th className="py-1.5 type-th text-text-muted">Erro</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id} className="border-t border-border text-text">
                  <td className="py-1.5 pr-3 font-mono text-text-soft">
                    {new Date(run.createdAt).toLocaleString("pt-BR")}
                  </td>
                  <td className="py-1.5 pr-3">{runStatusBadge(run.status)}</td>
                  <td className="py-1.5 text-text-soft">{run.error ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Dialog>
  );
}

/**
 * U-CRMB-22 onda 3 (CMCRM-050, D-AUTOMACOES, dono 09/11/2026) — cadastro de regra de
 * automação (gatilho, condição, ação) com histórico de execução/erro por regra. Mesmas
 * guardas de `org_admin` do backend (`AutomationsController`, `OrgAdminGuard` em TODA rota,
 * inclusive leitura — diferente de campo personalizado). `condition` é editada como JSON
 * livre (árvore `all`/`any`/cláusula) — não há tempo/orçamento nesta onda para um construtor
 * visual de condição; o formato já é validado pelo backend contra as definições reais. Lista
 * de regras via `useAsyncData` (mesmo motivo de `AdminCustomFieldsPage`): reset de `loading`
 * ao trocar `entityFilter` acontece durante o render, nunca síncrono no efeito. Tabela,
 * diálogo de criação/edição e diálogo de histórico ficam em componentes próprios — não
 * inline — para a complexidade condicional de cada um não somar na deste componente.
 */
export function AdminAutomationsPage() {
  const { user } = useShellData();
  const podeAdministrar = user?.role === "org_admin";

  const [entityFilter, setEntityFilter] = useState<CustomFieldEntityType>("company");
  const { data, loading, error, refetch } = useAsyncData(
    () => listAutomationRules(entityFilter),
    [entityFilter],
  );
  const rules: AutomationRuleDto[] = data ?? [];
  const loadError = error ? mensagemDeCarregamento(error, "as regras de automação") : null;
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [aExcluir, setAExcluir] = useState<AutomationRuleDto | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<AutomationRuleDto | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [historyRule, setHistoryRule] = useState<AutomationRuleDto | null>(null);
  const [runs, setRuns] = useState<AutomationRunDto[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  const [runsError, setRunsError] = useState<string | null>(null);

  function openCreate() {
    setEditing(null);
    setForm({ ...emptyForm(), entityType: entityFilter });
    setFormError(null);
    setDialogOpen(true);
  }

  function openEdit(rule: AutomationRuleDto) {
    setEditing(rule);
    setForm({
      ...emptyForm(),
      name: rule.name,
      entityType: rule.entityType,
      triggerType: rule.triggerType,
      triggerField: rule.triggerField ?? "",
      conditionText: rule.condition ? JSON.stringify(rule.condition, null, 2) : "",
      actionType: rule.actionType,
      enabled: rule.enabled,
      ...extractActionFormFields(rule.actionType, rule.actionPayload),
    });
    setFormError(null);
    setDialogOpen(true);
  }

  async function handleSave() {
    setSaving(true);
    setFormError(null);
    try {
      let condition: Record<string, unknown> | undefined;
      if (form.conditionText.trim()) {
        try {
          condition = JSON.parse(form.conditionText);
        } catch {
          throw new Error("condição não é um JSON válido");
        }
      }
      const actionPayload = buildActionPayload(form);

      if (editing) {
        await updateAutomationRule(editing.id, {
          name: form.name,
          triggerField: form.triggerField || undefined,
          condition: condition ?? null,
          actionPayload,
          enabled: form.enabled,
        });
      } else {
        await createAutomationRule({
          name: form.name,
          entityType: form.entityType,
          triggerType: form.triggerType,
          triggerField: form.triggerType === "mudanca_campo" ? form.triggerField : undefined,
          condition,
          actionType: form.actionType,
          actionPayload,
          enabled: form.enabled,
        });
      }
      setDialogOpen(false);
      refetch();
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Não foi possível salvar a regra.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove(rule: AutomationRuleDto) {
    setAExcluir(null);
    setRemoveError(null);
    try {
      await removeAutomationRule(rule.id);
      refetch();
    } catch (err) {
      setRemoveError(err instanceof ApiError ? err.message : "Não foi possível excluir a regra.");
    }
  }

  function openHistory(rule: AutomationRuleDto) {
    setHistoryRule(rule);
    setRunsError(null);
    setRunsLoading(true);
    listAutomationRuns(rule.id)
      .then((rows) => setRuns(rows))
      .catch((err) => setRunsError(mensagemDeCarregamento(err, "o histórico de execução")))
      .finally(() => setRunsLoading(false));
  }

  return (
    <AdminLayout
      active="automacoes"
      title="Automações"
      publishTitle
      description="Regra de gatilho, condição e ação por empresa, pessoa, lead ou oportunidade — com histórico de execução e erro."
    >
      <SectionCard bodyClassName="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Field label="Entidade" htmlFor="automations-entity-filter" className="w-56">
            <Select
              id="automations-entity-filter"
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
            Nova regra
          </Button>
        </div>

        {loadError ? <InlineError message={loadError} /> : null}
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
              ? `Excluir a regra "${aExcluir.name}"? O histórico de execução é preservado.`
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
        ) : (
          <RulesTable
            rules={rules}
            entityFilter={entityFilter}
            podeAdministrar={podeAdministrar}
            onHistory={openHistory}
            onEdit={openEdit}
            onRemove={(rule) => setAExcluir(rule)}
          />
        )}
      </SectionCard>

      <RuleFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editing={editing}
        form={form}
        setForm={setForm}
        saving={saving}
        formError={formError}
        onSave={() => void handleSave()}
      />

      <RunsHistoryDialog
        rule={historyRule}
        runs={runs}
        loading={runsLoading}
        error={runsError}
        onOpenChange={(open) => {
          if (!open) setHistoryRule(null);
        }}
      />
    </AdminLayout>
  );
}
