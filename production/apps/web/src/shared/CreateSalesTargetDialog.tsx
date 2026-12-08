import type { ComponentProps } from "react";
import { ComEscrita } from "./ComEscrita.js";
import { useEffect, useState } from "react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Dialog as RadixDialog, Select as RadixSelect } from "radix-ui";
import { X } from "lucide-react";
import { InlineError } from "./InlineError.js";
import { ApiError } from "../api/client.js";
import { getMetricCatalog, type ForecastDto, type MetricDefinitionDto } from "../api/analytics.js";
import { createSalesTarget } from "../api/sales-targets.js";
import { dateInputValueToIso, formatCurrencyBRL } from "../pages/opportunities/format.js";
import type { TeamDto, UserDto } from "../api/users-teams.js";
import { temCapacidade, useUsuarioDaSessao } from "../shell/useSession.js";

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
 *
 * Fase 3 (Reinventário sem o pacote): `Button`/`Dialog`/`Field`/`Input`/`Select` eram do
 * pacote `design-system`, aqui portados localmente — mesma anatomia, mesma técnica já usada em
 * `pages/admin/ui.tsx` e `pages/reports/ui.tsx` — para `shared/` não depender mais do pacote.
 * Este arquivo tem dois consumidores (`ReportsPage`, `TodayPage`) e nenhum dos dois ainda
 * porta `Dialog`, por isso o porte fica aqui, não duplicado nos dois `ui.tsx`.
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

/** Botão local — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
function Button({
  variant = "primary",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" }) {
  const variantClasses =
    variant === "primary"
      ? "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover"
      : "border-border bg-surface text-text hover:bg-neutral-100";
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-button transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${variantClasses} ${className}`}
      {...props}
    />
  );
}

/** Modal local — mesma anatomia do `Dialog` do pacote compartilhado, radix-ui direto. */
function Dialog({
  trigger,
  title,
  description,
  children,
  open,
  onOpenChange,
}: {
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none">
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="type-card-title text-text">{title}</RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            {description ? (
              <RadixDialog.Description className="font-sans type-aux text-text-soft">
                {description}
              </RadixDialog.Description>
            ) : null}
            {children}
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/** Campo local — mesma anatomia do `Field` do pacote compartilhado, sem o import. */
function Field({
  label,
  htmlFor,
  help,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  help?: string;
  error?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex max-w-80 flex-col gap-1.5">
      <label htmlFor={htmlFor} className="type-eyebrow text-text-soft">
        {label}
      </label>
      {children}
      {help ? (
        <span className={`font-sans type-aux ${error ? "text-danger" : "text-text-muted"}`}>
          {help}
        </span>
      ) : null}
    </div>
  );
}

/** Campo de texto local — mesma anatomia do `Input` do pacote compartilhado, sem o import. */
function Input({
  error,
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { error?: boolean }) {
  return (
    <input
      className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${
        error ? "border-danger" : "border-border-strong"
      } ${className}`}
      {...props}
    />
  );
}

/** Seletor local — mesma anatomia do `Select` do pacote compartilhado, radix-ui direto. */
function Select({
  id,
  value,
  onValueChange,
  options,
  placeholder,
}: {
  id?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
}) {
  return (
    <RadixSelect.Root value={value} onValueChange={onValueChange}>
      <RadixSelect.Trigger
        id={id}
        className="flex h-[34px] w-full items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text data-[placeholder]:text-text-muted focus:border-accent"
      >
        <RadixSelect.Value placeholder={placeholder} />
        <RadixSelect.Icon>
          <SelectChevronIcon />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          className="z-50 overflow-hidden rounded-lg border border-border bg-surface font-sans text-xs text-text shadow-lg"
        >
          <RadixSelect.Viewport className="p-1">
            {options.map((option) => (
              <RadixSelect.Item
                key={option.value}
                value={option.value}
                className="flex cursor-pointer items-center justify-between rounded px-2.5 py-1.5 outline-none data-[highlighted]:bg-mist data-[state=checked]:font-semibold"
              >
                <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator>
                  <SelectCheckIcon />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

function SelectChevronIcon() {
  return (
    <svg width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
      <path
        d="M1 1L5 5L9 1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SelectCheckIcon() {
  return (
    <svg width="10" height="8" viewBox="0 0 10 8" fill="none" aria-hidden="true">
      <path
        d="M1 4L3.5 6.5L9 1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * CRM-AUD: o diálogo só oferece o que o servidor aceita. Meta de LIDERANÇA exige
 * `sales_targets.write` (o Gestor não tem); meta PESSOAL exige `business.write` (o Visualizador
 * não tem). Sem a primeira, o diálogo vira o de meta pessoal; sem a permissão do modo que lhe
 * sobra, nem aparece — antes o botão levava a um 403 ao salvar.
 */
function useModoDaMeta(personalOnly: boolean): { modoPessoal: boolean; podeAbrir: boolean } {
  const { user } = useUsuarioDaSessao();
  const modoPessoal = personalOnly || !temCapacidade(user, "sales_targets.write");
  return { modoPessoal, podeAbrir: !modoPessoal || temCapacidade(user, "business.write") };
}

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
 * CRM-AUD: o botão só aparece a quem o servidor deixa salvar (ver `useModoDaMeta`).
 */
export interface CreateSalesTargetDialogProps {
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
}

function CreateSalesTargetDialogInterno(props: CreateSalesTargetDialogProps) {
  const { modoPessoal, podeAbrir } = useModoDaMeta(props.personalOnly ?? false);
  if (!podeAbrir) return null;
  return <CreateSalesTargetForm {...props} modoPessoal={modoPessoal} />;
}

function CreateSalesTargetForm({
  modoPessoal,
  users = [],
  teams = [],
  existingTargets = [],
  triggerLabel = "+ Meta",
  onCreated,
}: CreateSalesTargetDialogProps & { modoPessoal: boolean }) {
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
      personal: modoPessoal,
    },
  });

  useEffect(() => {
    if (!open || metrics.length > 0) return;
    getMetricCatalog()
      .then(setMetrics)
      .catch(() => setError("Não foi possível carregar o catálogo de métricas."));
  }, [open, metrics.length]);

  const scope = watch("scope");
  const personal = watch("personal") || modoPessoal;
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
        userId: !personal && values.scope === "vendedor" ? values.targetId : undefined,
        teamId: !personal && values.scope === "equipe" ? values.targetId : undefined,
        metricKey: values.metricKey,
        periodStart: dateInputValueToIso(values.periodStart)!,
        periodEnd: dateInputValueToIso(values.periodEnd)!,
        targetValue: Number(values.targetValue),
        parentTargetId: values.parentTargetId || undefined,
        source: personal ? "pessoal" : "lider",
      });
      onCreated();
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a meta.");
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
      title={modoPessoal ? "Nova meta pessoal" : "Nova meta"}
      description={
        modoPessoal
          ? "Meta sua, de qualquer métrica do catálogo: fica fora do forecast oficial e só você vê."
          : "Meta de qualquer métrica do catálogo, para a organização, uma equipe, um vendedor — ou para você."
      }
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        {!modoPessoal ? (
          <label className="flex items-center gap-2 type-body text-text">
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

/**
 * CRM-FINAL1 D2: quem só lê (Visualizador) não vê o gatilho de criação em NENHUMA lista — a
 * decisão mora aqui, uma vez, e não em cada tela que monta o diálogo.
 */
export function CreateSalesTargetDialog(
  props: ComponentProps<typeof CreateSalesTargetDialogInterno>,
) {
  return (
    <ComEscrita>
      <CreateSalesTargetDialogInterno {...props} />
    </ComEscrita>
  );
}
