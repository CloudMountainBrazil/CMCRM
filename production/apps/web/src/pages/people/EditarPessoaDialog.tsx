import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ApiError } from "../../api/client.js";
import { updatePerson, type PersonDetailDto } from "../../api/people.js";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { FotoDoCadastro } from "../../shared/FotoDoCadastro.js";
import { CamposPessoais } from "./CamposPessoais.js";
import { lerCamposPessoais, valorDaPessoa } from "./camposPessoais.js";

const schema = z.object({
  name: z.string().trim().min(1, "Informe o nome."),
  email: z.string().trim().email("Informe um e-mail válido.").optional().or(z.literal("")),
  phone: z.string().trim(),
  title: z.string().trim(),
});

type Valores = z.infer<typeof schema>;

/** O formulário mostra o primeiro e-mail/telefone; os demais da lista são preservados. */
function trocarPrimeiro(lista: string[], novo: string): string[] {
  return novo ? [novo, ...lista.slice(1)] : lista.slice(1);
}

function Editar({ person, onSaved }: { person: PersonDetailDto; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [lidoEm, setLidoEm] = useState(person.updatedAt);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const escrita = useEscritaBloqueada();
  const [pessoais, setPessoais] = useState(() => valorDaPessoa(person));
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, dirtyFields },
  } = useForm<Valores>({ resolver: zodResolver(schema) });

  function handleOpenChange(next: boolean) {
    if (next) {
      // O que a pessoa está vendo ao abrir: é contra isto que o conflito é conferido.
      reset({
        name: person.name,
        email: person.emails[0] ?? "",
        phone: person.phones[0] ?? "",
        title: person.title ?? "",
      });
      setLidoEm(person.updatedAt);
      setPessoais(valorDaPessoa(person));
      setError(null);
    }
    setOpen(next);
  }

  async function onSubmit(values: Valores) {
    const extras = lerCamposPessoais(pessoais);
    if (extras.erro !== null) {
      setError(extras.erro);
      return;
    }
    // Só vai o que mudou em relação ao que estava na ficha.
    const antes = lerCamposPessoais(valorDaPessoa(person));
    const mudou = (chave: "birth" | "birthdayReminder" | "linkedinUrl" | "socialLinks") =>
      antes.erro !== null || JSON.stringify(antes[chave]) !== JSON.stringify(extras[chave]);
    setSubmitting(true);
    setError(null);
    try {
      // Só o que mudou vai no PATCH: não dispara automação de campo que ninguém tocou.
      await updatePerson(person.id, {
        expectedUpdatedAt: lidoEm,
        ...(dirtyFields.name ? { name: values.name } : {}),
        ...(dirtyFields.title ? { title: values.title || null } : {}),
        ...(dirtyFields.email ? { emails: trocarPrimeiro(person.emails, values.email ?? "") } : {}),
        ...(dirtyFields.phone ? { phones: trocarPrimeiro(person.phones, values.phone) } : {}),
        ...(mudou("birth") ? { birth: extras.birth } : {}),
        ...(mudou("birth") || mudou("birthdayReminder")
          ? { birthdayReminder: extras.birthdayReminder }
          : {}),
        ...(mudou("linkedinUrl") ? { linkedinUrl: extras.linkedinUrl } : {}),
        ...(mudou("socialLinks") ? { socialLinks: extras.socialLinks } : {}),
      });
      setOpen(false);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar a pessoa.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <FormDialog
      trigger={
        <button
          type="button"
          disabled={escrita.desabilitado}
          title={escrita.dica}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
        >
          Editar
        </button>
      }
      title="Editar pessoa"
      tamanho="longo"
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(onSubmit)}>
        <FotoDoCadastro tipo="person" id={person.id} nome={person.name} editar />
        <Grade>
          <Campo
            label="Nome"
            htmlFor="edit-person-name"
            largura="metade"
            error={Boolean(errors.name)}
            help={errors.name?.message}
          >
            <Input id="edit-person-name" error={Boolean(errors.name)} {...register("name")} />
          </Campo>
          <Campo
            label="E-mail"
            htmlFor="edit-person-email"
            largura="metade"
            error={Boolean(errors.email)}
            help={errors.email?.message}
          >
            <Input
              id="edit-person-email"
              type="email"
              error={Boolean(errors.email)}
              {...register("email")}
            />
          </Campo>
          <Campo label="Telefone" htmlFor="edit-person-phone" largura="metade">
            <Input id="edit-person-phone" type="tel" {...register("phone")} />
          </Campo>
          <Campo label="Cargo" htmlFor="edit-person-title" largura="metade">
            <Input id="edit-person-title" {...register("title")} />
          </Campo>
        </Grade>
        <CamposPessoais value={pessoais} onChange={setPessoais} />
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Salvar alterações" enviando={submitting} />
      </form>
    </FormDialog>
  );
}

/** Quem só lê não vê o gatilho (o servidor também recusa: `BusinessWriteGuard`). */
export function EditarPessoaDialog(props: { person: PersonDetailDto; onSaved: () => void }) {
  return (
    <ComEscrita>
      <Editar {...props} />
    </ComEscrita>
  );
}
