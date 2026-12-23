import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Input, Select } from "./ui.js";
import { ApiError } from "../../api/client.js";
import { inviteUser, type PermissionProfileDto, type TeamDto } from "../../api/users-teams.js";
import { useShellData } from "../../shell/useSession.js";
import { Acoes, Grade } from "../../shared/Formulario.js";

const MOTIVO_SOMENTE_ORG_ADMIN = "Apenas o Administrador da Organização pode fazer isso";

/** Radix `Select.Item` proíbe `value=""` (reservado para "limpar seleção") — sentinelas não vazias, convertidas de volta para "" só no `setValue`, igual `AdminAuditTrailPage.tsx`. */
const SELECIONE_PERFIL = "selecione-perfil";
const SEM_EQUIPE = "sem-equipe";

const inviteSchema = z.object({
  name: z.string().min(2, "Informe o nome."),
  email: z.string().min(1, "Informe o e-mail.").email("Informe um e-mail válido."),
  permissionProfileSlug: z.string().min(1, "Selecione um perfil de acesso."),
  teamId: z.string().optional(),
});

type InviteFormValues = z.infer<typeof inviteSchema>;

export interface InviteUserDialogProps {
  teams: TeamDto[];
  /**
   * Fase 1 do doc 14 — achado real desta fase: este seletor usava `PERFIL_OPTIONS`, uma lista
   * HARDCODED dos 4 perfis originais (`pages/setup/steps.ts`). Com perfis agora editáveis por
   * organização (migration 0036), isso significaria criar um perfil novo e nunca conseguir
   * atribuí-lo a ninguém pela tela de convite — a funcionalidade inteira ficaria decorativa.
   * Passa a vir do banco, via a mesma listagem que a página já carrega.
   */
  profiles: PermissionProfileDto[];
  onInvited: () => void;
}

/**
 * "Convidar usuário real" (doc 10 §3, Fase 1) — cria de verdade no Keycloak (senha
 * temporária) + linha em `users`. No protótipo (Gate D, Fase 11) este botão só abria um
 * toast "fora de escopo"; aqui é a ação real que faltava (doc 10 §2 item 7: evolução, não
 * redesenho — mesmo botão, mesma posição, agora com efeito real).
 */
export function InviteUserDialog({ teams, profiles, onInvited }: InviteUserDialogProps) {
  // CMCRM-018 (QA F2): `POST /users/invite` já é só-`org_admin` no servidor
  // (`OrgAdminGuard`) — até aqui o botão ficava ativo para qualquer um, que só descobria a
  // recusa depois do clique.
  const { user } = useShellData();
  const podeConvidar = user?.role === "org_admin";
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<InviteFormValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { name: "", email: "", permissionProfileSlug: "", teamId: "" },
  });

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
      setTemporaryPassword(null);
    }
  }

  async function onSubmit(values: InviteFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const result = await inviteUser({
        name: values.name,
        email: values.email,
        permissionProfileSlug: values.permissionProfileSlug,
        teamId: values.teamId || undefined,
      });
      setTemporaryPassword(result.temporaryPassword);
      onInvited();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível convidar o usuário.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button
          type="button"
          variant="primary"
          disabled={!podeConvidar}
          title={podeConvidar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN}
        >
          Convidar usuário
        </Button>
      }
      title="Convidar usuário"
      description="Cria uma conta de acesso real, com senha temporária (o convidado troca no primeiro login)."
      tamanho="curto"
      open={open}
      onOpenChange={handleOpenChange}
    >
      {temporaryPassword ? (
        <div className="flex flex-col gap-3">
          <p className="font-sans type-aux text-text">
            Usuário criado. Senha temporária, válida por 24 horas e para uma única entrada (repasse
            por um canal seguro — não há envio de e-mail nesta fase):
          </p>
          <code className="rounded-lg bg-neutral-100 px-2 py-1.5 type-body text-text">
            {temporaryPassword}
          </code>
          <Button type="button" onClick={() => handleOpenChange(false)}>
            Concluir
          </Button>
        </div>
      ) : (
        <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
          <Grade>
            <Field
              label="Nome"
              htmlFor="invite-name"
              largura="inteiro"
              error={Boolean(errors.name)}
              help={errors.name?.message}
            >
              <Input id="invite-name" error={Boolean(errors.name)} {...register("name")} />
            </Field>
            <Field
              label="E-mail"
              htmlFor="invite-email"
              largura="inteiro"
              error={Boolean(errors.email)}
              help={errors.email?.message}
            >
              <Input
                id="invite-email"
                type="email"
                error={Boolean(errors.email)}
                {...register("email")}
              />
            </Field>
            <Field
              label="Perfil de acesso"
              htmlFor="invite-perfil"
              largura="metade"
              error={Boolean(errors.permissionProfileSlug)}
              help={errors.permissionProfileSlug?.message}
            >
              <Select
                id="invite-perfil"
                value={watch("permissionProfileSlug") || SELECIONE_PERFIL}
                onValueChange={(value) =>
                  setValue("permissionProfileSlug", value === SELECIONE_PERFIL ? "" : value, {
                    shouldValidate: true,
                  })
                }
                options={[
                  { value: SELECIONE_PERFIL, label: "Selecione…" },
                  ...profiles.map((profile) => ({ value: profile.slug, label: profile.name })),
                ]}
              />
            </Field>
            <Field label="Equipe (opcional)" htmlFor="invite-team" largura="metade">
              <Select
                id="invite-team"
                value={watch("teamId") || SEM_EQUIPE}
                onValueChange={(value) => setValue("teamId", value === SEM_EQUIPE ? "" : value)}
                options={[
                  { value: SEM_EQUIPE, label: "Sem equipe" },
                  ...teams.map((team) => ({ value: team.id, label: team.name })),
                ]}
              />
            </Field>
          </Grade>
          {error ? <InlineError message={error} /> : null}
          <Acoes rotulo="Convidar" rotuloEnviando="Convidando…" enviando={submitting} />
        </form>
      )}
    </Dialog>
  );
}
