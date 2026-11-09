import { useState } from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { X } from "lucide-react";
import { ApiError } from "../api/client.js";

/**
 * D-ARQUIVAR (decisão do dono, 09/11/2026) — ONDA DE TELA do arquivamento lógico (a API e as
 * migrations já existiam, QA F3 trilha 1b, CMCRM-059): ação "Arquivar"/"Desarquivar" com
 * confirmação, igual nos 9 cadastros raiz (companies, people, leads, tasks, meetings,
 * economic-groups, proposals, documents, activities). O PATCH é sempre `{ archived: boolean }`
 * no `update*` de cada módulo; o 409 com `openOpportunities` só existe em empresa/pessoa (as
 * outras 7 arquivam incondicional) — por isso `conflict.openOpportunities` é sempre lido, mas
 * fica vazio nas outras. Extraído para `shared/` porque é COMPORTAMENTO duplicado nas 9 telas
 * (não só casca visual, que o resto do app mantém local a cada módulo de propósito — ver
 * comentário de `CreateCompanyDialog.tsx`).
 */
export interface ArchiveConflictDto {
  message: string;
  openOpportunities: { id: string; name: string }[];
}

export interface ArchiveTarget {
  id: string;
  label: string;
  mode: "archive" | "unarchive";
}

export function useArchiveAction<T>(
  update: (id: string, payload: { archived: boolean }) => Promise<T>,
) {
  const [target, setTarget] = useState<ArchiveTarget | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ArchiveConflictDto | null>(null);

  function request(id: string, label: string, mode: "archive" | "unarchive") {
    setTarget({ id, label, mode });
    setError(null);
    setConflict(null);
  }

  function close() {
    setTarget(null);
    setError(null);
    setConflict(null);
  }

  async function confirm(onDone: (result: T) => void) {
    if (!target) return;
    setPending(true);
    setError(null);
    setConflict(null);
    try {
      const result = await update(target.id, { archived: target.mode === "archive" });
      onDone(result);
      setTarget(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const details = err.details as Partial<ArchiveConflictDto> | undefined;
        setConflict({
          message: details?.message ?? err.message,
          openOpportunities: details?.openOpportunities ?? [],
        });
      } else {
        setError(err instanceof ApiError ? err.message : "Não foi possível concluir a ação.");
      }
    } finally {
      setPending(false);
    }
  }

  return { target, pending, error, conflict, request, close, confirm };
}

/** Selo "Arquivado" — mesma anatomia do `Badge` local de `CreateCompanyDialog.tsx` (ponto + rótulo), tom "inactive". */
export function ArchivedBadge({ archivedAt }: { archivedAt?: string | null }) {
  if (!archivedAt) return null;
  return (
    <span className="inline-flex h-[22px] items-center gap-1.5 rounded-full bg-inactive-bg px-2.5 font-sans text-xs font-semibold text-inactive">
      <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-inactive" aria-hidden="true" />
      Arquivado
    </span>
  );
}

/** Alternador "Mostrar arquivados" da barra de filtros — default (`checked=false`) esconde arquivado, como o backend já faz. */
export function ArchiveFilterToggle({
  checked,
  onChange,
  id = "mostrar-arquivados",
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  id?: string;
}) {
  return (
    <label htmlFor={id} className="flex items-center gap-1.5 font-sans type-aux text-text-soft">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-[14px] w-[14px] rounded border-border-strong accent-accent"
      />
      Mostrar arquivados
    </label>
  );
}

export function ArchiveConfirmDialog({
  target,
  pending,
  error,
  conflict,
  onConfirm,
  onClose,
}: {
  target: ArchiveTarget | null;
  pending: boolean;
  error: string | null;
  conflict: ArchiveConflictDto | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  if (!target) return null;
  const title = target.mode === "archive" ? "Arquivar" : "Desarquivar";
  return (
    <RadixDialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none">
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="font-sans text-xs font-semibold text-text">
                {title} {target.label}
              </RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            {conflict ? (
              <>
                <p role="alert" className="font-sans type-aux text-danger">
                  {conflict.message}
                </p>
                {conflict.openOpportunities.length > 0 ? (
                  <ul className="flex flex-col gap-1 rounded-lg border border-border bg-mist px-3 py-2 font-sans type-aux text-text-soft">
                    {conflict.openOpportunities.map((opportunity) => (
                      <li key={opportunity.id}>{opportunity.name}</li>
                    ))}
                  </ul>
                ) : null}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100"
                  >
                    Fechar
                  </button>
                </div>
              </>
            ) : (
              <>
                <RadixDialog.Description className="font-sans type-aux text-text-soft">
                  {target.mode === "archive"
                    ? `Tem certeza que deseja arquivar "${target.label}"? O registro some das listas e relatórios, mas continua no histórico e na auditoria.`
                    : `Tem certeza que deseja desarquivar "${target.label}"? O registro volta a aparecer nas listas e relatórios.`}
                </RadixDialog.Description>
                {error ? (
                  <p role="alert" className="font-sans type-aux text-danger">
                    {error}
                  </p>
                ) : null}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={pending}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={onConfirm}
                    disabled={pending}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {pending ? "Aguarde…" : title}
                  </button>
                </div>
              </>
            )}
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
