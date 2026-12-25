import { useState } from "react";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { ApiError } from "../../api/client.js";
import { CUSTOM_FIELD_ENTITY_TYPES, type CustomFieldEntityType } from "../../api/custom-fields.js";
import { useCustomFieldDefinitions } from "../../shared/CustomFieldsSection.js";
import { cartoes } from "../../shared/cartoes.js";
import { ACAO_LABEL, camposDaRegra, ENTIDADE_LABEL } from "../../shared/regra.js";
import {
  listAutomationRules,
  listAutomationRuns,
  removeAutomationRule,
  type AutomationRuleDto,
  type AutomationRunDto,
  type AutomationTriggerType,
} from "../../api/automations.js";
import { AdminLayout } from "./AdminLayout.js";
import { DialogoDaRegra } from "./regra/DialogoDaRegra.js";
import { useShellData } from "../../shell/useSession.js";
import { Badge, Button, Dialog, Field, Select, SectionCard, SkeletonStack } from "./ui.js";

const TRIGGER_LABEL: Record<AutomationTriggerType, string> = {
  registro_criado: "Registro criado",
  mudanca_etapa: "Mudança de etapa",
  mudanca_campo: "Mudança de campo",
  chegar_data: "Chegar a data",
};

const MOTIVO_SOMENTE_ORG_ADMIN = "Apenas o Administrador da Organização pode fazer isso";

/** Só os rótulos: a tabela não precisa das listas de pessoas, funis e verticais. */
const SEM_LISTAS = { pessoas: [], funis: [], verticais: [] };

/** "30 dias antes de ", "no dia de ", só nas regras de data. */
function prazoCurto(dias: number | null | undefined): string {
  if (dias === null || dias === undefined) return "";
  if (dias === 0) return "no dia de ";
  const n = Math.abs(dias);
  return `${n} ${n === 1 ? "dia" : "dias"} ${dias < 0 ? "antes" : "depois"} de `;
}

function runStatusBadge(status: AutomationRunDto["status"]) {
  if (status === "concluido") return <Badge variant="success">concluído</Badge>;
  if (status === "falhou") return <Badge variant="danger">falhou</Badge>;
  return <Badge variant="inactive">{status}</Badge>;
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
  const definicoes = useCustomFieldDefinitions(entityFilter);
  const campos = camposDaRegra(entityFilter, "mudanca_campo", SEM_LISTAS, definicoes ?? []);
  const nomeDoCampo = (field: string) =>
    campos.find((c) => c.field === field)?.label ?? "campo que não existe mais";
  if (rules.length === 0) {
    return (
      <p className="type-aux text-text-muted">
        Nenhuma regra de automação para {ENTIDADE_LABEL[entityFilter].toLowerCase()}.
      </p>
    );
  }
  return (
    <div className="min-w-0 overflow-x-auto">
      <table
        className={`w-full min-w-[44rem] border-collapse font-sans text-xs max-md:min-w-0 ${cartoes.bloco}`}
      >
        <thead className={cartoes.cabecalho}>
          <tr className="text-left text-text-muted">
            <th className="py-1.5 pr-3 type-th text-text-muted">Nome</th>
            <th className="py-1.5 pr-3 type-th text-text-muted">Gatilho</th>
            <th className="py-1.5 pr-3 type-th text-text-muted">Ação</th>
            <th className="py-1.5 pr-3 type-th text-text-muted">Status</th>
            <th className="py-1.5 type-th text-text-muted" />
          </tr>
        </thead>
        <tbody className={cartoes.bloco}>
          {rules.map((rule) => (
            <tr key={rule.id} className={`border-t border-border text-text ${cartoes.linha}`}>
              <td className={`py-1.5 pr-3 font-semibold ${cartoes.celula}`}>{rule.name}</td>
              <td data-rotulo="Gatilho: " className={`py-1.5 pr-3 ${cartoes.celula}`}>
                {TRIGGER_LABEL[rule.triggerType]}
                {rule.triggerField
                  ? ` (${prazoCurto(rule.triggerDays)}${nomeDoCampo(rule.triggerField)})`
                  : ""}
              </td>
              <td data-rotulo="Ação: " className={`py-1.5 pr-3 ${cartoes.celula}`}>
                {ACAO_LABEL[rule.actionType]}
              </td>
              <td data-rotulo="Status: " className={`py-1.5 pr-3 ${cartoes.celula}`}>
                {rule.enabled ? (
                  <Badge variant="success">ativa</Badge>
                ) : (
                  <Badge variant="inactive">desligada</Badge>
                )}
              </td>
              <td className={`py-1.5 text-right ${cartoes.celula}`}>
                <div className="flex justify-end gap-2 max-md:justify-start">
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
 * inclusive leitura — diferente de campo personalizado). Criar e editar é montagem por
 * blocos (`regra/DialogoDaRegra`); o backend valida a condição e os campos personalizados. Lista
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

  const [historyRule, setHistoryRule] = useState<AutomationRuleDto | null>(null);
  const [runs, setRuns] = useState<AutomationRunDto[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  const [runsError, setRunsError] = useState<string | null>(null);

  function openCreate() {
    setEditing(null);
    setDialogOpen(true);
  }

  function openEdit(rule: AutomationRuleDto) {
    setEditing(rule);
    setDialogOpen(true);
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
                label: ENTIDADE_LABEL[entityType],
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

      <DialogoDaRegra
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editando={editing}
        entidadeInicial={entityFilter}
        onSalvo={(entidade) => {
          setDialogOpen(false);
          if (entidade === entityFilter) refetch();
          else setEntityFilter(entidade);
        }}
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
