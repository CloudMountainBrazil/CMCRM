import type { ReactNode } from "react";
import type { CustomFieldDefinitionDto } from "../../../api/custom-fields.js";
import { AUTOMATION_ACTION_TYPES, type AutomationActionType } from "../../../api/automations.js";
import type { Opcao } from "../../../shared/condicaoCampos.js";
import {
  ACAO_LABEL,
  campoPersonalizado,
  PRIORIDADES,
  TELAS,
  type AcaoForm,
} from "../../../shared/regra.js";
import { Field, Input, Select, Textarea } from "../ui.js";
import { PECAS_DA_ENTIDADE } from "../../../shared/pecas.js";
import type { CustomFieldEntityType } from "../../../api/custom-fields.js";
import { Falta } from "./Blocos.js";
import { TextoComPecas } from "./TextoComPecas.js";
import { ValorDoCampo } from "./ValorDoCampo.js";

interface Props {
  acao: AcaoForm;
  onChange: (parte: Partial<AcaoForm>) => void;
  segredoDefinido: boolean;
  pessoas: Opcao[];
  personalizados: CustomFieldDefinitionDto[];
  entidade: CustomFieldEntityType;
}

function CriarTarefa({ acao, onChange, entidade }: Props) {
  return (
    <>
      <Field label="Título da tarefa" htmlFor="auto-task-title" largura="inteiro">
        <TextoComPecas
          id="auto-task-title"
          rotulo="Título da tarefa"
          valor={acao.taskTitle}
          pecas={PECAS_DA_ENTIDADE[entidade]}
          onChange={(taskTitle) => onChange({ taskTitle })}
        />
      </Field>
      <Field label="Descrição (opcional)" htmlFor="auto-task-description" largura="inteiro">
        <TextoComPecas
          id="auto-task-description"
          rotulo="Descrição (opcional)"
          linhas={2}
          valor={acao.taskDescription}
          pecas={PECAS_DA_ENTIDADE[entidade]}
          onChange={(taskDescription) => onChange({ taskDescription })}
        />
      </Field>
      <Field label="Prioridade" htmlFor="auto-task-priority">
        <Select
          id="auto-task-priority"
          value={acao.taskPriority}
          onValueChange={(taskPriority) => onChange({ taskPriority })}
          options={PRIORIDADES}
        />
      </Field>
      <p data-largura="inteiro" className="type-aux text-text-muted">
        A tarefa vai ao responsável pelo registro. O dado inserido é preenchido quando a regra
        dispara.
      </p>
    </>
  );
}

function Notificar({ acao, onChange, pessoas }: Props) {
  const telas =
    acao.notifyRoute && !TELAS.some((t) => t.value === acao.notifyRoute)
      ? [...TELAS, { value: acao.notifyRoute, label: "Tela gravada nesta regra" }]
      : TELAS;
  return (
    <>
      <Field label="Para quem" htmlFor="auto-notify-target">
        <Select
          id="auto-notify-target"
          value={acao.notifyTarget}
          onValueChange={(v) => onChange({ notifyTarget: v as AcaoForm["notifyTarget"] })}
          options={[
            { value: "org_admins", label: "Administradores da organização" },
            { value: "fixed", label: "Uma pessoa" },
          ]}
        />
      </Field>
      {acao.notifyTarget === "fixed" ? (
        <Field label="Pessoa" htmlFor="auto-notify-user">
          <Select
            id="auto-notify-user"
            value={acao.notifyUserId}
            onValueChange={(notifyUserId) => onChange({ notifyUserId })}
            options={pessoas}
          />
        </Field>
      ) : null}
      <Field label="Tela que o aviso abre" htmlFor="auto-notify-route">
        <Select
          id="auto-notify-route"
          value={acao.notifyRoute}
          onValueChange={(notifyRoute) => onChange({ notifyRoute })}
          options={telas}
        />
      </Field>
      <Field label="Título" htmlFor="auto-notify-title" largura="inteiro">
        <Input
          id="auto-notify-title"
          value={acao.notifyTitle}
          onChange={(e) => onChange({ notifyTitle: e.target.value })}
        />
      </Field>
      <Field label="Mensagem (opcional)" htmlFor="auto-notify-body" largura="inteiro">
        <Textarea
          id="auto-notify-body"
          rows={2}
          value={acao.notifyBody}
          onChange={(e) => onChange({ notifyBody: e.target.value })}
        />
      </Field>
    </>
  );
}

function PreencherCampo({ acao, onChange, personalizados }: Props) {
  const definicao = personalizados.find((d) => d.id === acao.fieldDefinitionId);
  const alvo = definicao ? campoPersonalizado(definicao) : undefined;
  return (
    <>
      <Field label="Campo personalizado" htmlFor="auto-field-id">
        <Select
          id="auto-field-id"
          value={acao.fieldDefinitionId}
          onValueChange={(fieldDefinitionId) => onChange({ fieldDefinitionId, fieldValue: "" })}
          options={personalizados.map((d) => ({ value: d.id, label: d.label }))}
        />
      </Field>
      {alvo ? (
        <Field
          label="Valor a gravar"
          htmlFor="auto-field-value"
          help="Sem valor, a regra limpa o campo."
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-56 max-w-full">
              <ValorDoCampo
                id="auto-field-value"
                rotulo="Valor a gravar"
                campo={alvo}
                valor={acao.fieldValue}
                onChange={(fieldValue) => onChange({ fieldValue })}
              />
            </div>
            {acao.fieldValue ? (
              <button
                type="button"
                className="type-aux text-text underline max-md:h-11"
                onClick={() => onChange({ fieldValue: "" })}
              >
                Limpar
              </button>
            ) : null}
          </div>
        </Field>
      ) : null}
      {personalizados.length === 0 ? (
        <p data-largura="inteiro" className="type-aux text-text-muted">
          Não há campo personalizado para este registro. Crie um em Campos personalizados.
        </p>
      ) : null}
    </>
  );
}

function EnviarEmail({ acao, onChange }: Props) {
  return (
    <>
      <Field label="Para (e-mail)" htmlFor="auto-email-to">
        <Input
          id="auto-email-to"
          type="email"
          value={acao.emailTo}
          onChange={(e) => onChange({ emailTo: e.target.value })}
        />
      </Field>
      <Field label="Assunto" htmlFor="auto-email-subject">
        <Input
          id="auto-email-subject"
          value={acao.emailSubject}
          onChange={(e) => onChange({ emailSubject: e.target.value })}
        />
      </Field>
      <Field largura="inteiro" label="Corpo" htmlFor="auto-email-body">
        <Textarea
          id="auto-email-body"
          rows={3}
          value={acao.emailBody}
          onChange={(e) => onChange({ emailBody: e.target.value })}
        />
      </Field>
      <p data-largura="inteiro" className="type-aux text-text-muted">
        Usa a conexão de e-mail da organização (Administração &gt; Integrações).
      </p>
    </>
  );
}

function ChamarWebhook({ acao, onChange, segredoDefinido }: Props) {
  return (
    <>
      <Field label="Endereço (http ou https)" htmlFor="auto-webhook-url" largura="metade">
        <Input
          id="auto-webhook-url"
          placeholder="https://exemplo.com/webhook"
          value={acao.webhookUrl}
          onChange={(e) => onChange({ webhookUrl: e.target.value })}
        />
      </Field>
      <Field
        label={
          segredoDefinido ? "Segredo (definido; em branco mantém)" : "Segredo que assina a chamada"
        }
        htmlFor="auto-webhook-secret"
      >
        <Input
          id="auto-webhook-secret"
          type="password"
          autoComplete="new-password"
          value={acao.webhookSecret}
          onChange={(e) => onChange({ webhookSecret: e.target.value })}
        />
      </Field>
      <p data-largura="inteiro" className="type-aux text-text-muted">
        Endereço de rede interna é recusado. O segredo não é mostrado depois de salvo.
      </p>
    </>
  );
}

const CAMPOS_DA_ACAO: Record<AutomationActionType, (props: Props) => ReactNode> = {
  criar_tarefa: CriarTarefa,
  notificar: Notificar,
  preencher_campo: PreencherCampo,
  enviar_email: EnviarEmail,
  chamar_webhook: ChamarWebhook,
};

/** Os campos de ENTÃO. `travado`: a ação de uma regra salva não muda (contrato da API). */
export function BlocoAcao({
  travado,
  pendencias,
  ...props
}: Props & { travado: boolean; pendencias: string[] }) {
  const { acao, onChange } = props;
  const Campos = CAMPOS_DA_ACAO[acao.actionType];
  return (
    <div className="formulario-grade">
      {travado ? (
        <p data-largura="inteiro" className="type-aux font-semibold text-text">
          {ACAO_LABEL[acao.actionType]}
        </p>
      ) : (
        <Field label="O que fazer" htmlFor="auto-action" largura="metade">
          <Select
            id="auto-action"
            value={acao.actionType}
            onValueChange={(v) => onChange({ actionType: v as AutomationActionType })}
            options={AUTOMATION_ACTION_TYPES.map((v) => ({ value: v, label: ACAO_LABEL[v] }))}
          />
        </Field>
      )}

      <Campos {...props} />
      {pendencias.map((texto) => (
        <div key={texto} data-largura="inteiro">
          <Falta>{texto}</Falta>
        </div>
      ))}
    </div>
  );
}
