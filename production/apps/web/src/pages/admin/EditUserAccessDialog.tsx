import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Select } from "./ui.js";
import { ApiError } from "../../api/client.js";
import {
  updateUserAssignment,
  type PermissionProfileDto,
  type TeamDto,
  type UserDto,
} from "../../api/users-teams.js";
import { useShellData } from "../../shell/useSession.js";

const MOTIVO_SOMENTE_ORG_ADMIN = "Apenas o Administrador da Organização pode fazer isso";

/** Radix `Select.Item` proíbe `value=""` — mesma convenção de `InviteUserDialog.tsx`. */
const SEM_EQUIPE = "sem-equipe";

const editAccessSchema = z.object({
  permissionProfileId: z.string().min(1, "Selecione um perfil de acesso."),
  teamId: z.string().optional(),
});

type EditAccessFormValues = z.infer<typeof editAccessSchema>;

export interface EditUserAccessDialogProps {
  user: UserDto;
  teams: TeamDto[];
  profiles: PermissionProfileDto[];
  onDone: () => void;
}

/**
 * U-CRMB-23 (QA F2, 08/11/2026, CMCRM-043): `PATCH /users/:id/assignment` e o cliente web
 * (`updateUserAssignment`, `api/users-teams.ts:83`) já existiam dos dois lados — faltava só o
 * ponto de entrada na UI. Depois do convite, não havia nenhuma ação na linha do usuário que
 * abrisse esse caminho: trocar perfil de acesso ou equipe exigia ir direto ao banco. Mesmo
 * padrão de dialog de `InviteUserDialog.tsx`, mas para editar quem já existe, com os valores
 * atuais pré-selecionados.
 */
export function EditUserAccessDialog({ user, teams, profiles, onDone }: EditUserAccessDialogProps) {
  const { user: actor } = useShellData();
  const podeAdministrar = actor?.role === "org_admin";
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<EditAccessFormValues>({
    resolver: zodResolver(editAccessSchema),
    defaultValues: {
      permissionProfileId: user.permissionProfileId ?? "",
      teamId: user.teamId ?? "",
    },
  });

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      reset({
        permissionProfileId: user.permissionProfileId ?? "",
        teamId: user.teamId ?? "",
      });
    } else {
      setError(null);
    }
  }

  async function onSubmit(values: EditAccessFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      await updateUserAssignment(user.id, {
        permissionProfileId: values.permissionProfileId,
        teamId: values.teamId || null,
      });
      onDone();
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar o acesso.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button
          type="button"
          variant="secondary"
          disabled={!podeAdministrar}
          title={podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN}
        >
          Editar acesso
        </Button>
      }
      title={`Editar acesso de ${user.name}`}
      description="Troca o perfil de acesso e/ou a equipe de um usuário já existente."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Perfil de acesso"
          htmlFor="edit-access-perfil"
          error={Boolean(errors.permissionProfileId)}
          help={errors.permissionProfileId?.message}
        >
          <Select
            id="edit-access-perfil"
            value={watch("permissionProfileId")}
            onValueChange={(value) =>
              setValue("permissionProfileId", value, { shouldValidate: true })
            }
            options={profiles.map((profile) => ({ value: profile.id, label: profile.name }))}
          />
        </Field>
        <Field label="Equipe" htmlFor="edit-access-team">
          <Select
            id="edit-access-team"
            value={watch("teamId") || SEM_EQUIPE}
            onValueChange={(value) => setValue("teamId", value === SEM_EQUIPE ? "" : value)}
            options={[
              { value: SEM_EQUIPE, label: "Sem equipe" },
              ...teams.map((team) => ({ value: team.id, label: team.name })),
            ]}
          />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Salvando…" : "Salvar"}
        </Button>
      </form>
    </Dialog>
  );
}
