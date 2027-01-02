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
import { CampoDeFoto } from "../../shared/FotoDoCadastro.js";
import { useFotoNaCriacao } from "../../shared/useFotoNaCriacao.js";
import { CamposPessoais } from "./CamposPessoais.js";
import { CAMPOS_PESSOAIS_VAZIOS, lerCamposPessoais } from "./camposPessoais.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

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
  const criar = useChaveDeCriacao(open);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Só no cadastro aberto fora de uma empresa: qual foi escolhida e o que está escrito. */
  const [empresaEscolhida, setEmpresaEscolhida] = useState<string | null>(null);
  const [textoDaEmpresa, setTextoDaEmpresa] = useState("");
  const [customFieldValues, setCustomFieldValues] = useState<
    Record<string, CustomFieldScalarValue>
  >({});
  const foto = useFotoNaCriacao();
  const [pessoais, setPessoais] = useState(CAMPOS_PESSOAIS_VAZIOS);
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
      setPessoais(CAMPOS_PESSOAIS_VAZIOS);
      foto.limpar();
    }
  }

  async function onSubmit(values: CreatePersonFormValues) {
    // Nome digitado e não escolhido criaria a pessoa sem empresa, calado.
    if (!companyId && !empresaEscolhida && textoDaEmpresa.trim()) {
      setError("Escolha a empresa na lista ou apague o campo.");
      return;
    }
    const extras = lerCamposPessoais(pessoais);
    if (extras.erro !== null) {
      setError(extras.erro);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await foto.conferir();
      const person = await criar((chave) =>
        createPerson(
          {
            name: values.name,
            title: values.title || undefined,
            department: values.department || undefined,
            emails: values.email ? [values.email] : undefined,
            phones: values.phone ? [values.phone] : undefined,
            companyId: companyId ?? empresaEscolhida ?? undefined,
            customFields: Object.keys(customFieldValues).length > 0 ? customFieldValues : undefined,
            ...(extras.birth
              ? { birth: extras.birth, birthdayReminder: extras.birthdayReminder }
              : {}),
            ...(extras.linkedinUrl ? { linkedinUrl: extras.linkedinUrl } : {}),
            ...(extras.socialLinks.length > 0 ? { socialLinks: extras.socialLinks } : {}),
          },
          chave,
        ),
      );
      onCreated(person);
      const semFoto = await foto.enviar("person", person.id);
      if (semFoto) setError(semFoto);
      else handleOpenChange(false);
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
          <div className="col-span-full flex min-w-0 flex-col gap-3">
            <CampoDeFoto onEscolher={foto.setArquivo} />
            <CamposPessoais value={pessoais} onChange={setPessoais} />
          </div>
          <CustomFieldsCreateFields
            entityType="person"
            values={customFieldValues}
            onChange={(definitionId, value) =>
              setCustomFieldValues((prev) => ({ ...prev, [definitionId]: value }))
            }
          />
        </Grade>
        {error ? <InlineError message={error} /> : null}
        {foto.criadoSemFoto ? null : (
          <Acoes rotulo="Criar pessoa" rotuloEnviando="Criando…" enviando={submitting} />
        )}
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
