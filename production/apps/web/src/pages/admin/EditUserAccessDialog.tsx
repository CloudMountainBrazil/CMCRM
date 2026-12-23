import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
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
import { Acoes, Grade } from "../../shared/Formulario.js";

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
  /**
   * CMCRM-049 (QA F4, reteste R3, 10/11/2026): quando informados, substituem o botão e o
   * estado internos — usado pelo menu "Ações" abaixo de 640px (`UserRowActionsMenu`,
   * `AdminUsersPage.tsx`). O item de menu que abre isto precisa estar DENTRO do
   * `DropdownMenu.Content` do menu (para aparecer nele); o diálogo precisa ficar FORA — Radix
   * desmonta o conteúdo do menu ao fechar, e um diálogo aberto como filho dali desmontava
   * antes de aparecer (achado real desta rodada). Por isso o controle vem de fora em vez de
   * um `trigger` aninhado — sem estas duas props, nada muda (botão e estado próprios).
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * U-CRMB-23 (QA F2, 08/11/2026, CMCRM-043): `PATCH /users/:id/assignment` e o cliente web
 * (`updateUserAssignment`, `api/users-teams.ts:83`) já existiam dos dois lados — faltava só o
 * ponto de entrada na UI. Depois do convite, não havia nenhuma ação na linha do usuário que
 * abrisse esse caminho: trocar perfil de acesso ou equipe exigia ir direto ao banco. Mesmo
 * padrão de dialog de `InviteUserDialog.tsx`, mas para editar quem já existe, com os valores
 * atuais pré-selecionados.
 */
export function EditUserAccessDialog({
  user,
  teams,
  profiles,
  onDone,
  open: openProp,
  onOpenChange: onOpenChangeProp,
}: EditUserAccessDialogProps) {
  const { user: actor } = useShellData();
  const podeAdministrar = actor?.role === "org_admin";
  const isControlled = openProp !== undefined;
  const [internalOpen, setInternalOpen] = useState(false);
  const open = isControlled ? openProp : internalOpen;
  const setOpen = isControlled ? (onOpenChangeProp ?? (() => {})) : setInternalOpen;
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

  /**
   * O reset de valores PRECISA acontecer sempre que `open` fica `true`, não só quando ESTE
   * componente decide abrir (`handleOpenChange(true)` abaixo): em modo controlado, quem abre
   * é o estado externo (`UserRowActionsMenu`), e um `useEffect` em `open` é o único jeito de
   * reagir à abertura seja ela qual for a origem.
   */
  useEffect(() => {
    if (open) {
      reset({
        permissionProfileId: user.permissionProfileId ?? "",
        teamId: user.teamId ?? "",
      });
    }
  }, [open, user.permissionProfileId, user.teamId, reset]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) setError(null);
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

  const disabled = !podeAdministrar;
  const title = podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN;

  return (
    <>
      {isControlled ? null : (
        <Button
          type="button"
          variant="secondary"
          disabled={disabled}
          title={title}
          onClick={() => handleOpenChange(true)}
        >
          Editar acesso
        </Button>
      )}
      <Dialog
        title={`Editar acesso de ${user.name}`}
        description="Troca o perfil de acesso e/ou a equipe de um usuário já existente."
        tamanho="curto"
        open={open}
        onOpenChange={handleOpenChange}
      >
        <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
          <Grade>
            <Field
              label="Perfil de acesso"
              htmlFor="edit-access-perfil"
              largura="metade"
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
            <Field label="Equipe" htmlFor="edit-access-team" largura="metade">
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
          </Grade>
          {error ? <InlineError message={error} /> : null}
          <Acoes rotulo="Salvar" enviando={submitting} />
        </form>
      </Dialog>
    </>
  );
}
