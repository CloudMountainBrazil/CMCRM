import { InlineError } from "../../shared/InlineError.js";
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  useCallback,
  useEffect,
  useState,
} from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { AlertTriangle, Check, Pencil, RefreshCw, X } from "lucide-react";
import { ApiError } from "../../api/client.js";
import type { CompanyDetailDto } from "../../api/companies.js";
import { temCapacidade, useShellData } from "../../shell/useSession.js";
import {
  ENRICHMENT_FIELD_LABELS,
  ENRICHMENT_SOURCE_LABELS,
  getCompanyEnrichment,
  isIrregularRegistration,
  runEnrichment,
  setEnrichmentField,
  type CompanyEnrichmentDto,
  type EnrichmentFieldDto,
  type EnrichmentRunDto,
} from "../../api/enrichment.js";

/*
 * Fecho da pasta Empresas (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline, sem o
 * pacote `design-system`. `Button`/`SectionCard`/`EmptyState` duplicam a mesma anatomia já
 * usada em `pages/admin/ui.tsx`; `Dialog`/`Field`/`Input` duplicam a mesma anatomia já usada
 * em `CreateCompanyDialog.tsx`, nesta mesma pasta.
 */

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

/** Selo — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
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

type ButtonVariant = "primary" | "secondary";

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border-strong bg-surface text-text hover:bg-neutral-100",
};

/** Botão — mesma anatomia já usada em `pages/admin/ui.tsx`, sem o import. */
function Button({
  variant = "primary",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-button transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

/** Rótulo do campo — escala de rótulo (texto curto, nunca a escala de seção). */
function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="type-eyebrow text-text-soft">
        {label}
      </label>
      {children}
    </div>
  );
}

/** Campo de formulário — vocabulário E (`h-[34px] rounded-lg border border-border-strong`). */
function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`h-[34px] w-full rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${className ?? ""}`}
      {...props}
    />
  );
}

interface DialogProps {
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Modal — vocabulário C, a única exceção ao raio de 8px (`rounded-xl shadow-2xl`). */
function Dialog({ trigger, title, description, children, open, onOpenChange }: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none">
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="font-sans text-xs font-semibold text-text">
                {title}
              </RadixDialog.Title>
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

/**
 * Cartão de bloco — porta de `SectionCard.tsx`, mesma anatomia já usada em `pages/admin/
 * ui.tsx`, com `headingLevel` (para aninhar sob o `h2` da ficha) e `bodyClassName` (o corpo
 * deste card é uma pilha, não o padding solto do padrão).
 */
function SectionCard({
  title,
  headingLevel = 4,
  actions,
  children,
  bodyClassName,
}: {
  title?: string;
  headingLevel?: 2 | 3 | 4;
  actions?: ReactNode;
  children: ReactNode;
  bodyClassName?: string;
}) {
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const hasHead = Boolean(title || actions);
  return (
    <section className="flex flex-col rounded-lg border border-border bg-surface shadow-sm">
      {hasHead ? (
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5 pb-0">
          {title ? <Heading className="type-card-title text-text">{title}</Heading> : null}
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`px-4 py-3.5 ${hasHead ? "pt-2.5" : ""} ${bodyClassName ?? ""}`}>
        {children}
      </div>
    </section>
  );
}

/**
 * **Card próprio de dados enriquecidos** na ficha da empresa (doc 14 §2 Fase 4, escopo 4 /
 * decisão D08).
 *
 * O achado que este componente resolve: o backend já devolvia CNAE, situação cadastral, porte e
 * endereço em `GET /companies/:id`, e a UI **não mostrava nada disso**. O dado era buscado numa
 * API externa, gravado, trafegado e descartado no cliente.
 *
 * Três decisões de apresentação que vêm direto dos princípios do §1.2:
 *
 * 1. **Proveniência sempre visível** (princípio 6). Cada linha mostra de onde veio e quando —
 *    e não só "Econodata", mas o `origem` que a própria Econodata dá por dado: funcionários
 *    "segundo o Linkedin", faturamento "segundo Rankings setoriais". Um número de faturamento
 *    sem origem é um número que ninguém defende numa reunião.
 * 2. **Honestidade sobre estimativa** (princípio 5). Faixa é mostrada como faixa
 *    ("30 a 50 funcionários"), nunca como o ponto médio disfarçado de medição. `origem:
 *    "Presumido"` vira confiança baixa, dita na tela.
 * 3. **Situação cadastral irregular é risco comercial**, não detalhe cadastral — por isso ela
 *    sobe para um aviso no topo do card, com cor de alerta, em vez de ficar como a décima linha
 *    de uma lista.
 */

const CONFIDENCE_VARIANT: Record<string, BadgeVariant> = {
  alta: "success",
  media: "warning",
  baixa: "inactive",
};

const CONFIDENCE_LABEL: Record<string, string> = {
  alta: "Confiança alta",
  media: "Confiança média",
  baixa: "Estimativa",
};

const RUN_STATUS: Record<string, { label: string; variant: BadgeVariant }> = {
  concluido: { label: "Concluído", variant: "success" },
  parcial: { label: "Parcial", variant: "warning" },
  falha: { label: "Falhou", variant: "danger" },
  bloqueado_cota: { label: "Bloqueado por cota", variant: "danger" },
  em_execucao: { label: "Em execução", variant: "inactive" },
};

/** Ordem de leitura da ficha: identidade, porte, contato, presença. Não é a ordem alfabética. */
const FIELD_ORDER = [
  "registrationStatus",
  "registrationStatusReason",
  "registrationStatusDate",
  "branchType",
  "legalName",
  "tradeName",
  "cnaeCode",
  "cnaeDescription",
  "legalNature",
  "legalNatureCode",
  "openedOn",
  "companySize",
  "companySizeCode",
  "businessSize",
  "headcount",
  "annualRevenue",
  "groupHeadcount",
  "groupAnnualRevenue",
  "shareCapital",
  "taxRegime",
  "simplesStatus",
  "meiStatus",
  "sectors",
  "activityLevel",
  "phones",
  "registryEmail",
  "sectorEmails",
  "publicEmails",
  "websites",
  "socialProfiles",
  "technologies",
  "partners",
  "decisionMakerCount",
  "address",
  "municipalityIbgeCode",
];

function fieldRank(fieldKey: string): number {
  const index = FIELD_ORDER.indexOf(fieldKey);
  return index === -1 ? FIELD_ORDER.length : index;
}

const numberFormat = new Intl.NumberFormat("pt-BR");
const currencyFormat = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString("pt-BR");
}

interface RangeValue {
  value?: number | null;
  min?: number | null;
  max?: number | null;
  currency?: string | null;
}

function isRange(value: unknown): value is RangeValue {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    ("min" in value || "max" in value) &&
    "value" in value
  );
}

/**
 * Faixa mostrada COMO faixa. A Econodata trabalha em faixa a nível de CNPJ e deriva `valor` do
 * ponto médio — exibir "R$ 40.000.001" a partir de uma faixa de R$ 30M a R$ 50M seria inventar
 * nove dígitos de precisão que a fonte não tem.
 */
function formatRange(range: RangeValue, asCurrency: boolean): string {
  const fmt = (n: number) => (asCurrency ? currencyFormat.format(n) : numberFormat.format(n));
  const { min, max, value } = range;
  if (min !== null && min !== undefined && max !== null && max !== undefined && min !== max) {
    return `${fmt(min)} a ${fmt(max)}`;
  }
  if (value !== null && value !== undefined) return fmt(value);
  if (min !== null && min !== undefined) return `a partir de ${fmt(min)}`;
  return "—";
}

/** Renderização por forma do valor: escalar, faixa, lista de objetos, endereço. */
// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc22 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function formatValue(fieldKey: string, value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (isRange(value)) {
    return formatRange(value, fieldKey.toLowerCase().includes("revenue"));
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "—";
    const items = value.map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        return String(
          record.name ?? record.email ?? record.number ?? record.domain ?? record.description ?? "",
        );
      }
      return String(item);
    });
    // Corta em 3 e diz quantos ficaram — a lista pode ter 35 CNAEs secundários.
    const shown = items.slice(0, 3).filter(Boolean).join(" · ");
    return items.length > 3 ? `${shown} · +${items.length - 3}` : shown || "—";
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (fieldKey === "address") {
      return [record.street, record.neighborhood, record.city, record.state]
        .filter(Boolean)
        .join(", ");
    }
    if (fieldKey === "technologies") {
      const items = Array.isArray(record.items) ? (record.items as unknown[]) : [];
      return items.length > 0 ? items.map(String).slice(0, 4).join(" · ") : "—";
    }
    if (fieldKey === "simplesStatus" || fieldKey === "meiStatus") {
      if (record.optIn === true)
        return `Optante desde ${formatDate(String(record.optInDate)) ?? "—"}`;
      if (record.exclusionDate)
        return `Excluído em ${formatDate(String(record.exclusionDate)) ?? "—"}`;
      return "Não optante";
    }
    // Objeto sem forma conhecida: mostra só os valores simples (texto/número), nunca o JSON.
    const simples = Object.values(record).filter(
      (item): item is string | number =>
        (typeof item === "string" && item.trim() !== "") || typeof item === "number",
    );
    return simples.length > 0 ? simples.join(" · ") : "—";
  }
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (typeof value === "number") {
    return fieldKey === "shareCapital" || fieldKey === "governmentReceipts"
      ? currencyFormat.format(value)
      : numberFormat.format(value);
  }
  const asDate = /^\d{4}-\d{2}-\d{2}/.test(String(value)) ? formatDate(String(value)) : null;
  return asDate ?? String(value);
}

// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc18 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
function FieldRow({
  field,
  onEdit,
  podeEscrever,
  mostrarEconodata,
}: {
  field: EnrichmentFieldDto;
  onEdit: (field: EnrichmentFieldDto) => void;
  podeEscrever: boolean;
  mostrarEconodata: boolean;
}) {
  const label = ENRICHMENT_FIELD_LABELS[field.fieldKey] ?? field.fieldKey;
  // CRM-F3N (ordem do dono, 07/12/2026: "só não mostrar"): sem a Econodata configurada, nenhuma
  // linha a cita — nem o rótulo de origem, nem o detalhe ("Perfil Econodata").
  const esconderOrigem = !mostrarEconodata && field.source === "econodata";
  const sourceLabel =
    field.source && !esconderOrigem
      ? (ENRICHMENT_SOURCE_LABELS[field.source] ?? field.source)
      : null;
  /**
   * Crítica visual da fase: a linha saía como "Receita Federal (BrasilAPI) · via Receita
   * Federal". O `sourceDetail` da BrasilAPI é fixo e repete o nome da fonte — dizer duas vezes
   * a mesma coisa faz o leitor procurar a diferença que não existe. Só mostramos o detalhe
   * quando ele acrescenta ("via Linkedin", "via Rankings setoriais").
   */
  const detail =
    !esconderOrigem &&
    field.sourceDetail &&
    !sourceLabel?.toLowerCase().includes(field.sourceDetail.toLowerCase())
      ? field.sourceDetail
      : null;
  /**
   * `observedAt` é quando a FONTE viu o dado; `updatedAt` é quando NÓS consultamos. Até a
   * TAREFA X2 (Fase 2) a BrasilAPI direta nunca informava o primeiro, e cair no segundo era o
   * comportamento certo; agora o data-proxy do CMSaaS informa `fetched_at` de verdade (inclusive
   * numa resposta `stale` do cache dele — a data antiga É o aviso), então `observedAt` passa a
   * vir preenchido na maioria dos campos cadastrais. O fallback para `updatedAt` continua
   * existindo para quem não tiver a data real (fixture antiga, campo editado à mão).
   */
  const observed = formatDate(field.observedAt);
  const fetched = formatDate(field.updatedAt);

  return (
    <div className="flex flex-col gap-0.5 border-b border-border py-1.5 last:border-b-0">
      {/* Empilha abaixo de `sm`: a 390px o rótulo de largura fixa espremia o valor em 4 linhas. */}
      <div className="flex flex-col gap-0.5 font-sans type-aux sm:flex-row sm:items-start sm:gap-2">
        <span className="text-text-muted sm:w-40 sm:shrink-0">{label}</span>
        <span className="flex-1 font-medium text-text">
          {formatValue(field.fieldKey, field.value)}
        </span>
        <button
          type="button"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center self-start rounded-md text-text-muted hover:bg-mist hover:text-accent disabled:pointer-events-none disabled:opacity-40"
          onClick={() => onEdit(field)}
          disabled={!podeEscrever}
          aria-label={`Corrigir ${label} à mão`}
          title={
            // CMCRM-F4 (QA F4, mesmo gate de business.write do "Enriquecer agora", a4877be1):
            // o lápis de corrigir campo ficava ativo para o Visualizador, que só descobria a
            // recusa no 403 do BusinessWriteGuard depois de salvar.
            podeEscrever
              ? `Corrigir ${label} à mão`
              : "Seu perfil de acesso não escreve em dados comerciais"
          }
        >
          <Pencil aria-hidden className="h-3 w-3" />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 font-sans type-aux text-text-muted sm:pl-40">
        {field.isManual ? (
          <Badge variant="success">Editado por você</Badge>
        ) : (
          <>
            {sourceLabel ? <span>{sourceLabel}</span> : null}
            {detail ? <span>· via {detail}</span> : null}
            {field.confidence && field.confidence !== "alta" ? (
              <Badge variant={CONFIDENCE_VARIANT[field.confidence] ?? "inactive"}>
                {CONFIDENCE_LABEL[field.confidence] ?? field.confidence}
              </Badge>
            ) : null}
          </>
        )}
        {observed ? (
          <span>· observado em {observed}</span>
        ) : fetched ? (
          <span>· consultado em {fetched}</span>
        ) : null}
      </div>
      {field.isManual && field.suggestedValue !== null && field.suggestedValue !== undefined ? (
        <p className="font-sans type-aux text-warning sm:pl-40">
          {(!mostrarEconodata && field.suggestedSource === "econodata"
            ? undefined
            : ENRICHMENT_SOURCE_LABELS[field.suggestedSource ?? ""]) ?? "A fonte"}{" "}
          indica <strong>{formatValue(field.fieldKey, field.suggestedValue)}</strong>
          {formatDate(field.suggestedAt) ? ` em ${formatDate(field.suggestedAt)}` : ""} — seu valor
          foi mantido.
        </p>
      ) : null}
    </div>
  );
}

function QuotaLine({ quota }: { quota: CompanyEnrichmentDto["quota"] }) {
  if (!quota.econodataConfigured) {
    return (
      <p className="font-sans type-aux text-text-muted">
        Fonte: dados públicos da Receita Federal.
      </p>
    );
  }
  const capLabel =
    quota.monthlyTokenCap === null
      ? "sem teto definido"
      : `${numberFormat.format(quota.currentMonthTokens)} de ${numberFormat.format(quota.monthlyTokenCap)} no mês`;
  const exhausted = quota.remaining !== null && quota.remaining <= 0;
  return (
    <p
      className={`font-sans text-xs ${exhausted ? "font-semibold text-danger" : "text-text-muted"}`}
    >
      Consumo: {capLabel}
      {quota.providerBalance !== null
        ? ` · saldo na Econodata: ${numberFormat.format(quota.providerBalance)} tokens`
        : ""}
      {exhausted ? " · teto atingido, novas consultas pagas estão bloqueadas" : ""}
    </p>
  );
}

/**
 * CRM-F3N: rodadas gravadas ANTES do conserto (HML58c, Petrobras) trazem o selo "Parcial" e a
 * frase "Econodata não configurada…" só porque a fonte não estava configurada. Sem a Econodata, a
 * tela tira dos problemas tudo o que a cita e, se não sobrar problema nenhum, mostra "Concluído".
 */
export function semEconodataNaRodada(run: EnrichmentRunDto): EnrichmentRunDto {
  if (!run.errorMessage) return run;
  const restantes = run.errorMessage.split(" | ").filter((parte) => !/econodata/i.test(parte));
  if (restantes.length === run.errorMessage.split(" | ").length) return run;
  return {
    ...run,
    errorMessage: restantes.length > 0 ? restantes.join(" | ") : null,
    status: run.status === "parcial" && restantes.length === 0 ? "concluido" : run.status,
  };
}

/**
 * `showError` fica em falso quando o banner de bloqueio acima já está exibindo a mesma
 * mensagem — o e2e desta fase pegou o texto renderizado duas vezes na mesma tela, e repetir o
 * mesmo aviso em dois pesos diferentes faz o leitor procurar a diferença que não existe.
 */
function RunLine({
  run: runGravada,
  showError,
  mostrarEconodata,
}: {
  run: EnrichmentRunDto;
  showError: boolean;
  mostrarEconodata: boolean;
}) {
  const run = mostrarEconodata ? runGravada : semEconodataNaRodada(runGravada);
  const status = RUN_STATUS[run.status] ?? {
    label: run.status,
    variant: "inactive" as BadgeVariant,
  };
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex flex-wrap items-center gap-1.5 font-sans type-aux text-text-muted">
        <Badge variant={status.variant}>{status.label}</Badge>
        <span>{formatDate(run.startedAt)}</span>
        <span>· {run.triggerType === "agendado" ? "agendado" : "manual"}</span>
        <span>· {run.fieldsWritten} campos atualizados</span>
        {run.fieldsSkippedManual > 0 ? (
          <span>· {run.fieldsSkippedManual} preservados por edição manual</span>
        ) : null}
        {run.tokensCharged > 0 ? (
          <span>· {numberFormat.format(run.tokensCharged)} tokens</span>
        ) : null}
      </div>
      {run.errorMessage && showError ? (
        <p className="font-sans type-aux text-warning">{run.errorMessage}</p>
      ) : null}
    </div>
  );
}

// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc21 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function CompanyEnrichmentCard({
  company,
  onCompanyChanged,
  onCadastrarCnpj,
}: {
  company: CompanyDetailDto;
  onCompanyChanged?: () => void;
  /**
   * F03 (doc 21) — o que fazer quando a empresa não tem CNPJ. Sem isto o card mostrava um
   * "Enriquecer agora" permanentemente desabilitado e uma frase pedindo que o CNPJ fosse
   * cadastrado; quem lê procura o botão, não a frase.
   */
  onCadastrarCnpj?: () => void;
}) {
  // CMCRM-018 (QA F4, 10/11/2026): "Enriquecer agora" ficava ativo para o Visualizador, que
  // só descobria a recusa no 403 do `BusinessWriteGuard` depois de clicar.
  const podeEscrever = temCapacidade(useShellData().user, "business.write");
  const [data, setData] = useState<CompanyEnrichmentDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<EnrichmentFieldDto | null>(null);
  const [editValue, setEditValue] = useState("");
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await getCompanyEnrichment(company.id));
      setError(null);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "não foi possível carregar o enriquecimento",
      );
    } finally {
      setLoading(false);
    }
  }, [company.id]);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — `load` é
   * chamada e AGUARDADA (`await load()`) em `handleRun`/`handleSaveField` ANTES de notificar
   * o pai (`onCompanyChanged?.()`), para o pai só recarregar depois que o card já tem o dado
   * novo. `useAsyncData.refetch()` não é aguardável, mudaria essa ordem.
   */
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: `load` é reaproveitada (aguardada) fora deste efeito também.
    void load();
  }, [load]);

  async function handleRun() {
    setRunning(true);
    setError(null);
    try {
      await runEnrichment(company.id);
      await load();
      onCompanyChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "falha ao enriquecer");
    } finally {
      setRunning(false);
    }
  }

  async function handleSaveField() {
    if (!editing) return;
    try {
      await setEnrichmentField(company.id, editing.fieldKey, editValue);
      setEditing(null);
      await load();
      onCompanyChanged?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "falha ao gravar a correção");
    }
  }

  // Escondida por padrão: só aparece com a Econodata configurada (quota.econodataConfigured).
  const mostrarEconodata = data?.quota.econodataConfigured === true;
  const fields = (data?.fields ?? [])
    .slice()
    .sort((a, b) => fieldRank(a.fieldKey) - fieldRank(b.fieldKey));
  const visible = showAll ? fields : fields.slice(0, 10);
  const registration = fields.find((field) => field.fieldKey === "registrationStatus");
  const irregular = isIrregularRegistration(
    typeof registration?.value === "string" ? registration.value : company.registrationStatus,
  );

  return (
    <SectionCard
      title="Dados enriquecidos"
      headingLevel={3}
      bodyClassName="flex flex-col gap-2.5"
      actions={
        !company.taxId && onCadastrarCnpj ? (
          <Button type="button" variant="secondary" onClick={onCadastrarCnpj}>
            Cadastrar CNPJ
          </Button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleRun()}
            disabled={running || !company.taxId || !podeEscrever}
            title={
              podeEscrever ? undefined : "Seu perfil de acesso não escreve em dados comerciais"
            }
          >
            <RefreshCw aria-hidden className={`h-3.5 w-3.5 ${running ? "animate-spin" : ""}`} />
            {running ? "Enriquecendo…" : "Enriquecer agora"}
          </Button>
        )
      }
    >
      {/**
       * Escopo 4: "situação cadastral irregular é risco comercial — destaque visual". Sobe para
       * o topo com cor de alerta em vez de ficar como mais uma linha da lista.
       */}
      {irregular ? (
        <div className="flex items-start gap-2 rounded-lg border border-danger bg-danger-bg px-2.5 py-2">
          <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
          <div className="font-sans type-aux">
            <p className="font-semibold text-danger">
              Situação cadastral irregular na Receita Federal:{" "}
              {formatValue("registrationStatus", registration?.value ?? company.registrationStatus)}
            </p>
            <p className="type-aux text-text-muted">
              Risco comercial: faturamento, emissão de nota e contratação podem estar comprometidos.
              Confirme antes de avançar a negociação.
            </p>
          </div>
        </div>
      ) : null}

      {!company.taxId ? (
        <p className="font-sans type-aux text-text-muted">
          {mostrarEconodata
            ? "Esta empresa não tem CNPJ cadastrado. O enriquecimento identifica a empresa pelo CNPJ nas duas fontes — cadastre o CNPJ para habilitar."
            : "Esta empresa não tem CNPJ cadastrado. O enriquecimento identifica a empresa pelo CNPJ — cadastre o CNPJ para habilitar."}
        </p>
      ) : null}

      {/**
       * **Bloqueio de cota é aviso, não nota de rodapé** (escopo 3: "consumo visível e bloqueio
       * ao atingir o teto"). Achado do próprio e2e desta fase: a linha de consumo só destacava
       * quando o acumulado chegava ao teto, mas o caso real é outro — o teto pode ter folga e a
       * PRÓXIMA consulta não caber nela. Quem apertou "Enriquecer agora" e não viu nada mudar
       * precisa saber por quê, com o número na frente.
       */}
      {data?.latestRun?.status === "bloqueado_cota" ? (
        <div className="flex items-start gap-2 rounded-lg border border-danger bg-danger-bg px-2.5 py-2">
          <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
          <div className="font-sans type-aux">
            <p className="font-semibold text-danger">
              Enriquecimento bloqueado: teto de cota atingido
            </p>
            <p className="type-aux text-text-muted">
              {data.latestRun.errorMessage ??
                "A consulta paga não foi executada e nada foi cobrado."}{" "}
              Um administrador pode ajustar o teto mensal em Administração.
            </p>
          </div>
        </div>
      ) : null}

      {error ? <InlineError message={error} className="type-aux" /> : null}

      {loading ? (
        <p className="font-sans type-aux text-text-muted">Carregando…</p>
      ) : fields.length === 0 ? (
        <p className="font-sans type-aux text-text-muted">
          {mostrarEconodata
            ? "Nenhum dado enriquecido ainda. Use “Enriquecer agora” para consultar a Receita Federal e a Econodata."
            : "Nenhum dado enriquecido ainda. Use “Enriquecer agora” para consultar os dados públicos da Receita Federal."}
        </p>
      ) : (
        <div className="flex flex-col">
          {visible.map((field) => (
            <FieldRow
              key={field.fieldKey}
              field={field}
              podeEscrever={podeEscrever}
              mostrarEconodata={mostrarEconodata}
              onEdit={(target) => {
                setEditing(target);
                setEditValue(
                  typeof target.value === "string" || typeof target.value === "number"
                    ? String(target.value)
                    : "",
                );
              }}
            />
          ))}
          {fields.length > 10 ? (
            <button
              type="button"
              className="-mb-1 self-start pb-1 pt-1.5 font-sans text-xs text-accent hover:underline"
              onClick={() => setShowAll((current) => !current)}
            >
              {showAll ? "Mostrar menos" : `Mostrar todos os ${fields.length} campos`}
            </button>
          ) : null}
        </div>
      )}

      {data?.latestRun ? (
        <RunLine
          run={data.latestRun}
          showError={data.latestRun.status !== "bloqueado_cota"}
          mostrarEconodata={mostrarEconodata}
        />
      ) : null}
      {data ? <QuotaLine quota={data.quota} /> : null}

      <Dialog
        trigger={null}
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        title={`Corrigir ${editing ? (ENRICHMENT_FIELD_LABELS[editing.fieldKey] ?? editing.fieldKey) : ""}`}
      >
        <div className="flex flex-col gap-3">
          <p className="font-sans type-aux text-text-muted">
            O valor que você gravar aqui passa a ser o oficial. Nenhum enriquecimento futuro vai
            sobrescrevê-lo — o que a fonte trouxer fica registrado ao lado como sugestão.
          </p>
          <Field label="Valor" htmlFor="enrichment-field-value">
            <Input
              id="enrichment-field-value"
              value={editValue}
              onChange={(event) => setEditValue(event.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditing(null)}>
              Cancelar
            </Button>
            <Button type="button" onClick={() => void handleSaveField()}>
              <Check aria-hidden className="h-3.5 w-3.5" />
              Gravar correção
            </Button>
          </div>
        </div>
      </Dialog>
    </SectionCard>
  );
}
