import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ApiError } from "../../api/client.js";
import { createPerson, type PersonListItemDto } from "../../api/people.js";
import {
  CustomFieldsCreateFields,
  type CustomFieldScalarValue,
} from "../../shared/CustomFieldsSection.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";
import { CompanySearchField } from "../opportunities/CompanySearchField.js";

const createPersonSchema = z.object({
  name: z.string().min(1, "Informe o nome."),
  title: z.string().optional(),
  department: z.string().optional(),
  email: z.string().email("Informe um e-mail válido.").optional().or(z.literal("")),
  phone: z.string().optional(),
});

type CreatePersonFormValues = z.infer<typeof createPersonSchema>;

export interface CreatePersonDialogProps {
  /** Quando presente, a pessoa criada já nasce vinculada a esta empresa (mesmo `POST /people` com `companyId`). */
  companyId?: string;
  triggerLabel?: string;
  onCreated: (person: PersonListItemDto) => void;
}

/**
 * "Pessoas" real (Fase 2, doc 10 §3, módulo `people`) — reaproveitado tanto na lista standalone
 * quanto na aba "Pessoas" da Empresa 360.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): diálogo via `radix-ui`
 * direto, classes Tailwind inline, sem o pacote compartilhado — mesma técnica de
 * `CreateEconomicGroupDialog.tsx`.
 */
function CreatePersonDialogInterno({
  companyId,
  triggerLabel = "+ Pessoa",
  onCreated,
}: CreatePersonDialogProps) {
  const podeEscrever = usePodeEscrever();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Só no cadastro aberto fora de uma empresa: qual foi escolhida e o que está escrito. */
  const [empresaEscolhida, setEmpresaEscolhida] = useState<string | null>(null);
  const [textoDaEmpresa, setTextoDaEmpresa] = useState("");
  const [customFieldValues, setCustomFieldValues] = useState<
    Record<string, CustomFieldScalarValue>
  >({});
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreatePersonFormValues>({
    resolver: zodResolver(createPersonSchema),
    defaultValues: { name: "", title: "", department: "", email: "", phone: "" },
  });

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
      setCustomFieldValues({});
      setEmpresaEscolhida(null);
      setTextoDaEmpresa("");
    }
  }

  async function onSubmit(values: CreatePersonFormValues) {
    // Nome digitado e não escolhido criaria a pessoa sem empresa, calado.
    if (!companyId && !empresaEscolhida && textoDaEmpresa.trim()) {
      setError("Escolha a empresa na lista ou apague o campo.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const person = await createPerson({
        name: values.name,
        title: values.title || undefined,
        department: values.department || undefined,
        emails: values.email ? [values.email] : undefined,
        phones: values.phone ? [values.phone] : undefined,
        companyId: companyId ?? empresaEscolhida ?? undefined,
        customFields: Object.keys(customFieldValues).length > 0 ? customFieldValues : undefined,
      });
      onCreated(person);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a pessoa.");
    } finally {
      setSubmitting(false);
    }
  }

  const escrita = useEscritaBloqueada();

  // CRM-AUD2: criar/editar exige `business.write` (BusinessWriteGuard no servidor).
  if (!podeEscrever) return null;

  return (
    <FormDialog
      trigger={
        <button
          type="button"
          disabled={escrita.desabilitado}
          title={escrita.dica}
          className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          {triggerLabel}
        </button>
      }
      title="Nova pessoa"
      tamanho="longo"
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Grade>
          <Campo
            label="Nome"
            htmlFor="person-name"
            largura="metade"
            error={Boolean(errors.name)}
            help={errors.name?.message}
          >
            <Input id="person-name" error={Boolean(errors.name)} {...register("name")} />
          </Campo>
          {!companyId ? (
            <Campo label="Empresa (opcional)" htmlFor="person-company" largura="metade">
              <CompanySearchField
                id="person-company"
                onSelect={(empresa) => {
                  setEmpresaEscolhida(empresa.id);
                  setTextoDaEmpresa(empresa.name);
                  setError(null);
                }}
                onDigitar={(texto) => {
                  setEmpresaEscolhida(null);
                  setTextoDaEmpresa(texto);
                }}
              />
            </Campo>
          ) : null}
          <Campo
            label="E-mail (opcional)"
            htmlFor="person-email"
            largura="metade"
            error={Boolean(errors.email)}
            help={errors.email?.message}
          >
            <Input
              id="person-email"
              type="email"
              error={Boolean(errors.email)}
              {...register("email")}
            />
          </Campo>
          <Campo label="Telefone (opcional)" htmlFor="person-phone" largura="curto">
            <Input id="person-phone" type="tel" {...register("phone")} />
          </Campo>
          <Campo label="Cargo (opcional)" htmlFor="person-title" largura="curto">
            <Input id="person-title" {...register("title")} />
          </Campo>
          <Campo label="Departamento (opcional)" htmlFor="person-department" largura="metade">
            <Input id="person-department" {...register("department")} />
          </Campo>
          <CustomFieldsCreateFields
            entityType="person"
            values={customFieldValues}
            onChange={(definitionId, value) =>
              setCustomFieldValues((prev) => ({ ...prev, [definitionId]: value }))
            }
          />
        </Grade>
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Criar pessoa" rotuloEnviando="Criando…" enviando={submitting} />
      </form>
    </FormDialog>
  );
}

/**
 * CRM-FINAL1 D2: quem só lê (Visualizador) não vê o gatilho de criação em NENHUMA lista — a
 * decisão mora aqui, uma vez, e não em cada tela que monta o diálogo.
 */
export function CreatePersonDialog(props: ComponentProps<typeof CreatePersonDialogInterno>) {
  return (
    <ComEscrita>
      <CreatePersonDialogInterno {...props} />
    </ComEscrita>
  );
}
