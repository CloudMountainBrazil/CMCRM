import { useId, useMemo } from "react";
import type { UserDto } from "../api/users-teams.js";

/**
 * ES1 (dono da conta, 16/11/2026) — seletor de responsável reutilizável.
 *
 * Existe porque seis telas repetiam `useState + listUsers()` + um `<select>` à mão, e as duas
 * regras novas (dono precisa estar ATIVO; trocar dono existente exige `companies.owner.reassign`)
 * não podem ser reimplementadas seis vezes. É apresentacional: quem chama carrega os usuários
 * (`listUsers()` devolve só os ativos) e decide `disabled`/`disabledReason` com `temCapacidade`.
 *
 * `<select>` nativo, não o Radix `Select` do repo: o Radix reserva `value=""` para "nada
 * selecionado" e não mostra no gatilho fechado o rótulo de um item com valor vazio — exatamente
 * o caso de "Sem responsável". O nativo também serve em linha de tabela ("um Select por linha +
 * botão Atribuir") e deixa a opção do dono inativo `disabled` sem artifício.
 *
 * Valor: `string` = id do usuário, `null` = sem responsável. `onChange` devolve o mesmo contrato.
 */
export interface OwnerOption {
  id: string;
  name: string;
  /** Qualquer coisa diferente de `ativo` vira opção desabilitada "Nome (inativo)". Omitido = ativo. */
  status?: UserDto["status"];
}

export interface OwnerSelectProps {
  /** Id do dono escolhido; `null` = sem responsável. */
  value: string | null;
  onChange: (ownerUserId: string | null) => void;
  /** Usuários que podem ser escolhidos (os ativos da organização). */
  users: OwnerOption[];
  /**
   * Dono que a conta tem hoje, quando já veio de fora da lista de `users` (ex.: usuário inativo,
   * que `listUsers()` não devolve). Aparece como opção desabilitada "Fulano (inativo)" e continua
   * selecionado, para a tela mostrar a verdade em vez de cair em "Sem responsável".
   */
  currentOwner?: { id: string; name: string } | null;
  /** Liga a opção explícita "Sem responsável" (valor `null`). Desligada: placeholder não escolhível. */
  allowUnassigned?: boolean;
  unassignedLabel?: string;
  /** Texto do item vazio quando `allowUnassigned` é falso e nada está escolhido. */
  placeholder?: string;
  disabled?: boolean;
  /** Por que está bloqueado — vai para `title` e para a descrição acessível, nunca só cor. */
  disabledReason?: string;
  id?: string;
  "aria-label"?: string;
  className?: string;
}

export const SEM_RESPONSAVEL_LABEL = "Sem responsável";

const EMPTY = "";

export function OwnerSelect({
  value,
  onChange,
  users,
  currentOwner,
  allowUnassigned = false,
  unassignedLabel = SEM_RESPONSAVEL_LABEL,
  placeholder = "Escolher responsável…",
  disabled = false,
  disabledReason,
  id,
  "aria-label": ariaLabel,
  className,
}: OwnerSelectProps) {
  const reasonId = useId();
  const bloqueado = disabled;
  const motivo = bloqueado ? disabledReason : undefined;

  const options = useMemo(() => {
    const list = users.map((user) => ({
      id: user.id,
      label: user.status && user.status !== "ativo" ? `${user.name} (inativo)` : user.name,
      inactive: Boolean(user.status && user.status !== "ativo"),
    }));
    if (currentOwner && !list.some((option) => option.id === currentOwner.id)) {
      list.unshift({
        id: currentOwner.id,
        label: `${currentOwner.name} (inativo)`,
        inactive: true,
      });
    }
    return list;
  }, [users, currentOwner]);

  return (
    <>
      <select
        id={id}
        aria-label={ariaLabel}
        aria-describedby={motivo ? reasonId : undefined}
        title={motivo}
        disabled={bloqueado}
        value={value ?? EMPTY}
        onChange={(event) => onChange(event.target.value === EMPTY ? null : event.target.value)}
        className={`h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent disabled:cursor-not-allowed disabled:opacity-60 ${className ?? ""}`}
      >
        {allowUnassigned ? (
          <option value={EMPTY}>{unassignedLabel}</option>
        ) : (
          <option value={EMPTY} disabled={value !== null}>
            {placeholder}
          </option>
        )}
        {options.map((option) => (
          <option key={option.id} value={option.id} disabled={option.inactive}>
            {option.label}
          </option>
        ))}
      </select>
      {motivo ? (
        <span id={reasonId} className="sr-only">
          {motivo}
        </span>
      ) : null}
    </>
  );
}
