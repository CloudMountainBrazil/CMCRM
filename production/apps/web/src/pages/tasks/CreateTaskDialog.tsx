import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useEffect, useState, type ReactNode } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "./ui.js";
import { ApiError } from "../../api/client.js";
import { listCompanies, type CompanyListItemDto } from "../../api/companies.js";
import { listOpportunities, type OpportunityListItemDto } from "../../api/opportunities.js";
import { listPeople, type PersonListItemDto } from "../../api/people.js";
import { createTask, type TaskDto } from "../../api/tasks.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { dateOnlyToIsoBusinessNoon } from "./format.js";
import { Acoes, Campo, FormDialog, Grade, Input, Selecao } from "../../shared/Formulario.js";
import { useAbertura, type AberturaControlada } from "../../shared/useAbertura.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

const NONE = "";

const PRIORITY_OPTIONS = [
  { value: "alta", label: "Alta" },
  { value: "media", label: "Média" },
  { value: "baixa", label: "Baixa" },
];

const createTaskSchema = z.object({
  title: z.string().min(1, "Informe o título."),
  description: z.string().optional(),
  assigneeUserId: z.string().optional(),
  priority: z.string().optional(),
  dueAt: z.string().optional(),
  companyId: z.string().optional(),
  opportunityId: z.string().optional(),
  personId: z.string().optional(),
});

type CreateTaskFormValues = z.infer<typeof createTaskSchema>;

export interface CreateTaskDialogProps extends AberturaControlada {
  onCreated: (task: TaskDto) => void;
  /** Override do elemento que abre o dialog (default: botão "+ Tarefa"). Doc 14 Fase 7 — o ⌘K reaproveita este MESMO componente com um trigger inline ("Criar tarefa") por resultado, em vez de duplicar o formulário. */
  trigger?: ReactNode;
  /** Doc 14 Fase 7 — pré-preenche e trava a empresa/oportunidade quando o dialog é aberto a partir de um resultado de busca já vinculado a um registro (evita o usuário escolher errado). */
  initialCompanyId?: string;
  initialOpportunityId?: string;
}

/**
 * "+ Tarefa" real (Fase 4, doc 10 §3) — o protótipo não tinha formulário de criação nesta
 * tela (só tabela + "Concluir"); aqui é criação real via `POST /tasks`, mesmo padrão de
 * `CreateCompanyDialog`/`CreateOpportunityDialog`. Listas de empresa/oportunidade/pessoa/
 * responsável são carregadas na abertura do dialog (não no mount da página) — mesmo custo
 * de uma consulta real a mais, evitado enquanto o dialog está fechado.
 *
 * Doc 14 Fase 7: `trigger`/`initialCompanyId`/`initialOpportunityId` tornam este MESMO
 * componente reaproveitável pela ação rápida "Criar tarefa" do ⌘K (`CommandMenu`), sem
 * duplicar o formulário — só o elemento que abre e os valores de partida mudam.
 */
function CreateTaskDialogInterno({
  onCreated,
  trigger,
  initialCompanyId,
  initialOpportunityId,
  aberto,
  aoMudarAbertura,
}: CreateTaskDialogProps) {
  const podeEscrever = usePodeEscrever();
  const escrita = useEscritaBloqueada();
  const { open, setOpen, controlado } = useAbertura({ aberto, aoMudarAbertura });
  const criar = useChaveDeCriacao(open);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [companies, setCompanies] = useState<CompanyListItemDto[]>([]);
  const [opportunities, setOpportunities] = useState<OpportunityListItemDto[]>([]);
  const [people, setPeople] = useState<PersonListItemDto[]>([]);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<CreateTaskFormValues>({
    resolver: zodResolver(createTaskSchema),
    defaultValues: {
      title: "",
      description: "",
      assigneeUserId: NONE,
      priority: "media",
      dueAt: "",
      companyId: initialCompanyId ?? NONE,
      opportunityId: initialOpportunityId ?? NONE,
      personId: NONE,
    },
  });

  useEffect(() => {
    if (!open) return;
    listUsers().then(setUsers);
    listCompanies().then(setCompanies);
    listOpportunities().then(setOpportunities);
    listPeople().then(setPeople);
  }, [open]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: CreateTaskFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const task = await criar((chave) =>
        createTask(
          {
            title: values.title,
            description: values.description || undefined,
            assigneeUserId: values.assigneeUserId || undefined,
            priority: (values.priority || "media") as "alta" | "media" | "baixa",
            dueAt: dateOnlyToIsoBusinessNoon(values.dueAt ?? ""),
            companyId: values.companyId || undefined,
            opportunityId: values.opportunityId || undefined,
            personId: values.personId || undefined,
          },
          chave,
        ),
      );
      onCreated(task);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a tarefa.");
    } finally {
      setSubmitting(false);
    }
  }

  // CRM-AUD2: criar/editar exige `business.write` (BusinessWriteGuard no servidor).
  if (!podeEscrever) return null;

  return (
    <FormDialog
      trigger={
        controlado
          ? undefined
          : (trigger ?? (
              <Button
                type="button"
                variant="primary"
                disabled={escrita.desabilitado}
                title={escrita.dica}
              >
                + Tarefa
              </Button>
            ))
      }
      title="Nova tarefa"
      tamanho="longo"
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Grade>
          <Campo
            label="Título"
            htmlFor="task-title"
            largura="metade"
            error={Boolean(errors.title)}
            help={errors.title?.message}
          >
            <Input id="task-title" error={Boolean(errors.title)} {...register("title")} />
          </Campo>
          <Campo label="Responsável (opcional)" htmlFor="task-assignee" largura="metade">
            <Selecao
              id="task-assignee"
              value={watch("assigneeUserId")}
              onValueChange={(value) => setValue("assigneeUserId", value)}
              options={[
                { value: NONE, label: "Sem responsável" },
                ...users.map((u) => ({ value: u.id, label: u.name })),
              ]}
            />
          </Campo>
          <Campo label="Descrição (opcional)" htmlFor="task-description" largura="inteiro">
            <Input id="task-description" {...register("description")} />
          </Campo>
          <Campo label="Prioridade" htmlFor="task-priority" largura="curto">
            <Selecao
              id="task-priority"
              value={watch("priority")}
              onValueChange={(value) => setValue("priority", value)}
              options={PRIORITY_OPTIONS}
            />
          </Campo>
          <Campo label="Prazo (opcional)" htmlFor="task-due" largura="curto">
            <Input id="task-due" type="date" {...register("dueAt")} />
          </Campo>
          <Campo label="Empresa (opcional)" htmlFor="task-company" largura="metade">
            <Selecao
              id="task-company"
              value={watch("companyId")}
              onValueChange={(value) => setValue("companyId", value)}
              options={[
                { value: NONE, label: "Nenhuma" },
                ...companies.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
          </Campo>
          <Campo label="Oportunidade (opcional)" htmlFor="task-opportunity" largura="metade">
            <Selecao
              id="task-opportunity"
              value={watch("opportunityId")}
              onValueChange={(value) => setValue("opportunityId", value)}
              options={[
                { value: NONE, label: "Nenhuma" },
                ...opportunities.map((o) => ({ value: o.id, label: o.name })),
              ]}
            />
          </Campo>
          <Campo label="Pessoa (opcional)" htmlFor="task-person" largura="metade">
            <Selecao
              id="task-person"
              value={watch("personId")}
              onValueChange={(value) => setValue("personId", value)}
              options={[
                { value: NONE, label: "Nenhuma" },
                ...people.map((p) => ({ value: p.id, label: p.name })),
              ]}
            />
          </Campo>
        </Grade>
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Criar tarefa" rotuloEnviando="Criando…" enviando={submitting} />
      </form>
    </FormDialog>
  );
}

/**
 * CRM-FINAL1 D2: quem só lê (Visualizador) não vê o gatilho de criação em NENHUMA lista — a
 * decisão mora aqui, uma vez, e não em cada tela que monta o diálogo.
 */
export function CreateTaskDialog(props: ComponentProps<typeof CreateTaskDialogInterno>) {
  return (
    <ComEscrita>
      <CreateTaskDialogInterno {...props} />
    </ComEscrita>
  );
}
