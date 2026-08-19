import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Input, Select } from "design-system";
import { InlineError } from "./InlineError.js";
import { ApiError } from "../api/client.js";
import { getMetricCatalog, type ForecastDto, type MetricDefinitionDto } from "../api/analytics.js";
import { createSalesTarget } from "../api/sales-targets.js";
import { dateInputValueToIso, formatCurrencyBRL } from "../pages/opportunities/format.js";
import type { TeamDto, UserDto } from "../api/users-teams.js";

/**
 * **O diálogo de criação de meta, uma implementação só** — extraído de `ReportsPage` na Fase 1
 * do doc 19 (Reinventário), sem mudança de comportamento.
 *
 * O bloco "Minhas metas" do Meu Dia mostrava "Você ainda não criou nenhuma meta pessoal." como
 * frase solta: informava e não resolvia. O entregável 3 da fase pede ação real no estado vazio,
 * **reaproveitando o diálogo que já existe** — copiar o formulário para o Meu Dia criaria duas
 * implementações da mesma regra, que é exatamente o tipo de divergência que o Reinventário
 * existe para eliminar.
 *
 * `personalOnly` é o modo do Meu Dia: some com a escolha de alvo e com a cascata (o backend já
 * força o alvo para o próprio usuário quando `source: "pessoal"`) e, com isso, o diálogo não
 * precisa de `users`, `teams` nem do forecast — nenhuma requisição nova entra na tela cujo
 * contrato é *uma* requisição (D-Fase 6 do doc 14).
 *
 * O catálogo de métricas continua carregado **sob demanda**, só quando o diálogo abre.
 */

const TARGET_TYPE_OPTIONS = [
  { value: "organizacao", label: "Organização inteira" },
  { value: "equipe", label: "Equipe" },
  { value: "vendedor", label: "Vendedor" },
] as const;

const METRIC_GROUP_LABEL: Record<NonNullable<ForecastDto["metricGroup"]>, string> = {
  resultado: "Resultado",
  atividade: "Atividade (leading)",
  pipeline: "Pipeline",
  qualidade: "Qualidade",
};

/**
 * Formata o valor **na unidade da métrica** (doc 14 Fase 5 escopo 4). Formatar tudo como
 * moeda era possível quando toda meta era em reais; agora "18 reuniões" viraria "R$ 18,00".
 */
export function formatMetricValue(value: number, unit: string): string {
  switch (unit) {
    case "BRL":
      return formatCurrencyBRL(value);
    case "percent":
      return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
    case "days":
      return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} d`;
    case "hours":
      return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} h`;
    default:
      return value.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
  }
}

const createTargetSchema = z.object({
  scope: z.enum(["organizacao", "equipe", "vendedor"]),
  targetId: z.string(),
  metricKey: z.string().min(1, "Escolha a métrica."),
  periodStart: z.string().min(1, "Informe a data inicial."),
  periodEnd: z.string().min(1, "Informe a data final."),
  targetValue: z.string().min(1, "Informe o valor da meta."),
  parentTargetId: z.string(),
  personal: z.boolean(),
});
type CreateTargetFormValues = z.infer<typeof createTargetSchema>;

/**
 * "+ Meta" (Fase 18 do doc 12, **generalizado na Fase 5 do doc 14**).
 *
 * Três coisas mudaram e cada uma tem uma razão de produto:
 * - **Métrica escolhível** entre os 4 grupos do catálogo, com a unidade e a direção vindas do
 *   backend (o formulário não deixa o usuário decidir que "ciclo de venda" é maior-melhor).
 * - **Alvo pode ser a organização inteira** — é o topo da cascata; sem ele não há de onde
 *   descer para equipe e vendedor.
 * - **Meta pessoal**: qualquer usuário cria para si. O backend força o alvo para o próprio
 *   usuário, então o formulário nem oferece escolher a pessoa.
 *
 * O botão continua visível para todos: quem não tem a capacidade `sales_targets.write` recebe
 * 403 real do backend ao salvar uma meta da organização (mesmo princípio de `OrgAdminGuard`) —
 * e continua podendo salvar a própria meta pessoal.
 */
export function CreateSalesTargetDialog({
  users = [],
  teams = [],
  existingTargets = [],
  personalOnly = false,
  triggerLabel = "+ Meta",
  onCreated,
}: {
  /** Vendedores elegíveis. Não é preciso passar em `personalOnly` — o alvo é o próprio usuário. */
  users?: UserDto[];
  /** Equipes elegíveis. Idem. */
  teams?: TeamDto[];
  /** Metas já existentes, para oferecer cascata. Idem. */
  existingTargets?: ForecastDto[];
  /**
   * Modo do Meu Dia: só meta PESSOAL. Some com a escolha de alvo e com a cascata, que não se
   * aplicam quando o backend força o alvo para o próprio usuário — e evita carregar
   * `users`/`teams`/`forecast` numa tela cujo contrato é uma requisição só.
   */
  personalOnly?: boolean;
  /** Rótulo do gatilho: "+ Meta" no cabeçalho de Relatórios, "Criar meta" no estado vazio. */
  triggerLabel?: string;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<MetricDefinitionDto[]>([]);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<CreateTargetFormValues>({
    resolver: zodResolver(createTargetSchema),
    defaultValues: {
      scope: "vendedor",
      targetId: "",
      metricKey: "receita_ganha",
      periodStart: "",
      periodEnd: "",
      targetValue: "",
      parentTargetId: "",
      personal: personalOnly,
    },
  });

  useEffect(() => {
    if (!open || metrics.length > 0) return;
    getMetricCatalog()
      .then(setMetrics)
      .catch(() => setError("Não foi possível carregar o catálogo de métricas."));
  }, [open, metrics.length]);

  const scope = watch("scope");
  const personal = watch("personal");
  const metricKey = watch("metricKey");
  const selectedMetric = metrics.find((metric) => metric.key === metricKey) ?? null;

  const targetValueLabel = selectedMetric
    ? `Valor da meta (${UNIT_LABEL[selectedMetric.unit]})`
    : "Valor da meta";

  const targetOptions =
    scope === "vendedor"
      ? users.map((u) => ({ value: u.id, label: u.name }))
      : teams.map((t) => ({ value: t.id, label: t.name }));

  /** Só metas de liderança da MESMA métrica, e nunca de vendedor, podem ser pai (o backend
   * aplica a mesma regra — aqui é só para não oferecer o que será recusado). */
  const parentOptions = existingTargets
    .filter(
      (target) =>
        target.source === "lider" &&
        target.metricKey === metricKey &&
        target.targetType !== "vendedor",
    )
    .map((target) => ({
      value: target.id,
      label: `${target.targetName} · ${formatMetricValue(target.targetValue, target.unit)}`,
    }));

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: CreateTargetFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      await createSalesTarget({
        userId: !values.personal && values.scope === "vendedor" ? values.targetId : undefined,
        teamId: !values.personal && values.scope === "equipe" ? values.targetId : undefined,
        metricKey: values.metricKey,
        periodStart: dateInputValueToIso(values.periodStart)!,
        periodEnd: dateInputValueToIso(values.periodEnd)!,
        targetValue: Number(values.targetValue),
        parentTargetId: values.parentTargetId || undefined,
        source: values.personal ? "pessoal" : "lider",
      });
      onCreated();
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível cadastrar a meta.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="primary">
          {triggerLabel}
        </Button>
      }
      title={personalOnly ? "Nova meta pessoal" : "Nova meta"}
      description={
        personalOnly
          ? "Meta sua, de qualquer métrica do catálogo: fica fora do forecast oficial e só você vê."
          : "Meta de qualquer métrica do catálogo, para a organização, uma equipe, um vendedor — ou para você."
      }
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        {!personalOnly ? (
          <label className="flex items-center gap-2 font-sans text-[13px] text-text">
            <input
              type="checkbox"
              checked={personal}
              onChange={(event) => setValue("personal", event.target.checked)}
            />
            Meta pessoal (só você vê, fora do forecast oficial)
          </label>
        ) : null}

        {!personal ? (
          <>
            <Field label="Alvo" htmlFor="target-type">
              <Select
                id="target-type"
                value={scope}
                onValueChange={(value) => {
                  setValue("scope", value as CreateTargetFormValues["scope"]);
                  setValue("targetId", "");
                }}
                options={TARGET_TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              />
            </Field>
            {scope !== "organizacao" ? (
              <Field
                label={scope === "vendedor" ? "Vendedor" : "Equipe"}
                htmlFor="target-id"
                error={Boolean(errors.targetId)}
                help={errors.targetId?.message}
              >
                <Select
                  id="target-id"
                  value={watch("targetId")}
                  onValueChange={(value) => setValue("targetId", value)}
                  options={targetOptions}
                />
              </Field>
            ) : null}
          </>
        ) : null}

        <Field
          label="Métrica"
          htmlFor="target-metric"
          error={Boolean(errors.metricKey)}
          help={selectedMetric?.sourceNote ?? errors.metricKey?.message}
        >
          <Select
            id="target-metric"
            value={metricKey}
            onValueChange={(value) => setValue("metricKey", value)}
            options={metrics.map((metric) => ({
              value: metric.key,
              label: `${METRIC_GROUP_LABEL[metric.group]} · ${metric.label}${metric.direction === "menor_melhor" ? " (menor é melhor)" : ""}`,
            }))}
          />
        </Field>

        {!personal && parentOptions.length > 0 ? (
          <Field
            label="Meta superior (cascata)"
            htmlFor="target-parent"
            help="Opcional. Pendura esta meta abaixo de outra da mesma métrica para acompanhar quanto já foi distribuído."
          >
            <Select
              id="target-parent"
              value={watch("parentTargetId")}
              onValueChange={(value) => setValue("parentTargetId", value)}
              options={[{ value: "", label: "Sem meta superior" }, ...parentOptions]}
            />
          </Field>
        ) : null}

        <Field
          label="Início do período"
          htmlFor="target-period-start"
          error={Boolean(errors.periodStart)}
          help={errors.periodStart?.message}
        >
          <Input id="target-period-start" type="date" {...register("periodStart")} />
        </Field>
        <Field
          label="Fim do período"
          htmlFor="target-period-end"
          error={Boolean(errors.periodEnd)}
          help={errors.periodEnd?.message}
        >
          <Input id="target-period-end" type="date" {...register("periodEnd")} />
        </Field>
        <Field
          label={targetValueLabel}
          htmlFor="target-amount"
          error={Boolean(errors.targetValue)}
          help={errors.targetValue?.message}
        >
          <Input
            id="target-amount"
            type="number"
            min="0"
            step="0.01"
            {...register("targetValue")}
          />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Cadastrando…" : "Cadastrar meta"}
        </Button>
      </form>
    </Dialog>
  );
}

const UNIT_LABEL: Record<MetricDefinitionDto["unit"], string> = {
  BRL: "R$",
  count: "quantidade",
  percent: "%",
  days: "dias",
  hours: "horas",
};
