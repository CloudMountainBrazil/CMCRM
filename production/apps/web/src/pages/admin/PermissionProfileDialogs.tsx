import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Button, Checkbox, Dialog, Field, Input } from "./ui.js";
import { ApiError } from "../../api/client.js";
import {
  createPermissionProfile,
  deletePermissionProfile,
  updatePermissionProfile,
  type CapabilityDto,
  type PermissionProfileDto,
} from "../../api/users-teams.js";
import { Acoes, Grade } from "../../shared/Formulario.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

/**
 * Fase 1 do doc 14 — a matriz de permissões deixou de ser texto descritivo e virou a lista
 * real de capacidades que os guards do backend consultam. Cada linha aqui corresponde a uma
 * chave que provoca 403 de verdade quando desmarcada; o catálogo vem da API
 * (`GET /permission-profiles/capabilities`), nunca de uma cópia no front — se um dia uma
 * capacidade for adicionada ou removida no backend, esta tela acompanha sozinha.
 */
/**
 * Agrupa o catálogo por categoria, na ordem em que cada categoria aparece primeiro. O catálogo
 * vem da API numa ordem que nem sempre mantém a categoria contígua (a Obra 1 acrescentou duas
 * capacidades de "Empresas, pessoas e oportunidades" ao fim), e a lista plana com 8 linhas
 * passou a misturar assuntos.
 */
export function groupByCategory(capabilities: CapabilityDto[]): [string, CapabilityDto[]][] {
  const groups = new Map<string, CapabilityDto[]>();
  for (const capability of capabilities) {
    const group = groups.get(capability.category);
    if (group) group.push(capability);
    else groups.set(capability.category, [capability]);
  }
  return [...groups.entries()];
}

/**
 * Aviso junto da matriz EDITÁVEL: o preenchimento automático das duas permissões de contas sem
 * responsável (migration 0120) vale só para os perfis que já existiam naquela atualização. Na
 * consulta não aparece: ali não há o que marcar.
 */
export const NEW_PROFILE_NOTICE =
  "As permissões de atender contas sem responsável e de trocar o responsável não entram sozinhas em perfil novo: marque as que este perfil precisa.";

export function CapabilityMatrix({
  capabilities,
  selected,
  onToggle,
  idPrefix,
}: {
  capabilities: CapabilityDto[];
  selected: string[];
  onToggle: (key: string, checked: boolean) => void;
  idPrefix: string;
}) {
  return (
    <div className="flex flex-col gap-3">
      <p className="font-sans type-aux text-text-soft">{NEW_PROFILE_NOTICE}</p>
      {groupByCategory(capabilities).map(([category, items]) => (
        <section key={category} aria-label={category} className="flex flex-col gap-2">
          <h5 className="type-eyebrow text-text-muted">{category}</h5>
          {items.map((capability) => (
            // O `Checkbox` do design system NÃO traz label (só o `<input>`), então o `<label htmlFor>`
            // envolve apenas o nome da capacidade — nunca o controle nem a descrição, o que
            // produziria label aninhado, que é HTML inválido e deixa o alvo de
            // clique ambíguo (achado real: quebrou o e2e desta fase antes de ser corrigido).
            <div
              key={capability.key}
              className="flex items-start gap-2.5 rounded-lg border border-border p-2.5"
            >
              <Checkbox
                id={`${idPrefix}-${capability.key}`}
                checked={selected.includes(capability.key)}
                onChange={(event) => onToggle(capability.key, event.target.checked)}
              />
              <span className="flex flex-col gap-0.5">
                <label
                  htmlFor={`${idPrefix}-${capability.key}`}
                  className="type-body cursor-pointer text-text"
                >
                  {capability.label}
                </label>
                <span className="font-sans type-aux text-text-soft">{capability.description}</span>
              </span>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

export function CreateProfileDialog({
  capabilities,
  onDone,
}: {
  capabilities: CapabilityDto[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const criar = useChaveDeCriacao(open);
  const [name, setName] = useState("");
  const [jobRole, setJobRole] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setName("");
    setJobRole("");
    setSelected([]);
    setError(null);
  }

  async function handleSubmit() {
    setSubmitting(true);
    setError(null);
    try {
      await criar((chave) =>
        createPermissionProfile(
          {
            name: name.trim(),
            ...(jobRole.trim() ? { jobRole: jobRole.trim() } : {}),
            capabilities: selected,
          },
          chave,
        ),
      );
      setOpen(false);
      reset();
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar o perfil.");
    } finally {
      setSubmitting(false);
    }
  }

  // A matriz cresce com o catálogo de capacidades; sem rolagem, o botão de confirmar saía da
  // viewport em telas baixas — achado real desta fase, corrigido antes pelo `max-h`/
  // `overflow-y-auto` daqui. O `Dialog` de `./ui.js` já rola o próprio conteúdo
  // (`max-h-[calc(100dvh-2rem)] overflow-y-auto`), então a correção migrou para lá.
  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary">
          + Novo perfil
        </Button>
      }
      title="Novo perfil de acesso"
      description="Marque só o que este perfil pode fazer. O que ficar desmarcado é recusado pelo sistema, não só escondido na tela."
      tamanho="longo"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <div className="flex flex-col gap-3">
        <Grade>
          <Field label="Nome" htmlFor="profile-name" largura="metade">
            <Input
              id="profile-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field label="Cargo sugerido (opcional)" htmlFor="profile-job-role" largura="metade">
            <Input
              id="profile-job-role"
              value={jobRole}
              onChange={(event) => setJobRole(event.target.value)}
            />
          </Field>
        </Grade>
        <CapabilityMatrix
          idPrefix="create-profile"
          capabilities={capabilities}
          selected={selected}
          onToggle={(key, checked) =>
            setSelected((current) =>
              checked ? [...current, key] : current.filter((c) => c !== key),
            )
          }
        />
        {error ? <InlineError message={error} /> : null}
        <Acoes
          rotulo="Criar perfil"
          rotuloEnviando="Criando…"
          enviando={submitting}
          desabilitado={name.trim().length < 2}
          onConfirmar={handleSubmit}
        />
      </div>
    </Dialog>
  );
}

export function EditProfileDialog({
  profile,
  capabilities,
  onDone,
}: {
  profile: PermissionProfileDto;
  capabilities: CapabilityDto[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(profile.name);
  const [selected, setSelected] = useState<string[]>(profile.capabilities);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    setSubmitting(true);
    setError(null);
    try {
      await updatePermissionProfile(profile.id, { name: name.trim(), capabilities: selected });
      setOpen(false);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar o perfil.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary">
          Editar permissões
        </Button>
      }
      title={`Editar ${profile.name}`}
      description={
        profile.isSystem
          ? "Perfil que nasce com a organização: as permissões são editáveis, o identificador interno e a exclusão não."
          : "Perfil criado por esta organização."
      }
      tamanho="longo"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setName(profile.name);
          setSelected(profile.capabilities);
          setError(null);
        }
      }}
    >
      <div className="flex flex-col gap-3">
        <Field label="Nome" htmlFor={`edit-profile-name-${profile.id}`}>
          <Input
            id={`edit-profile-name-${profile.id}`}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <CapabilityMatrix
          idPrefix={`edit-profile-${profile.id}`}
          capabilities={capabilities}
          selected={selected}
          onToggle={(key, checked) =>
            setSelected((current) =>
              checked ? [...current, key] : current.filter((c) => c !== key),
            )
          }
        />
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Salvar permissões" enviando={submitting} onConfirmar={handleSubmit} />
      </div>
    </Dialog>
  );
}

export function DeleteProfileButton({
  profile,
  onDone,
}: {
  profile: PermissionProfileDto;
  onDone: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setSubmitting(true);
    setError(null);
    try {
      await deletePermissionProfile(profile.id);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível remover o perfil.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" variant="secondary" disabled={submitting} onClick={handleClick}>
        {submitting ? "Excluindo…" : "Remover perfil"}
      </Button>
      {error ? <InlineError message={error} className="type-aux" /> : null}
    </div>
  );
}
