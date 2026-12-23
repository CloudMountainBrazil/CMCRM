import type { VerticalDto } from "../api/verticals.js";
import { nomeNoCatalogo, SEM_VERTICAL } from "./vertical.js";

export interface FiltroDeVertical {
  /** "" = todas; `sem` = sem vertical; ou o id do item. */
  verticalId: string;
  subverticalId: string;
}

export const SEM_FILTRO_DE_VERTICAL: FiltroDeVertical = { verticalId: "", subverticalId: "" };

const classe =
  "h-[34px] w-48 max-w-full rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent disabled:cursor-not-allowed disabled:opacity-45";

/** Os dois seletores do filtro (tabela, kanban e fila sem responsável). */
export function VerticalFilter({
  verticals,
  falhou,
  value,
  onChange,
}: {
  /** `null` enquanto carrega. */
  verticals: VerticalDto[] | null;
  falhou?: boolean;
  value: FiltroDeVertical;
  onChange: (value: FiltroDeVertical) => void;
}) {
  const escolhida = verticals?.find((v) => v.id === value.verticalId);
  const aviso = falhou ? "indisponível" : verticals === null ? "carregando…" : "todas";
  return (
    <>
      <select
        aria-label="Filtrar por vertical"
        value={value.verticalId}
        disabled={verticals === null}
        onChange={(event) => onChange({ verticalId: event.target.value, subverticalId: "" })}
        className={classe}
      >
        <option value="">Vertical: {aviso}</option>
        <option value={SEM_VERTICAL}>Sem vertical</option>
        {verticals?.map((v) => (
          <option key={v.id} value={v.id}>
            {nomeNoCatalogo(v.name, v.isActive)}
          </option>
        ))}
      </select>
      <select
        aria-label="Filtrar por subvertical"
        value={value.subverticalId}
        disabled={!escolhida}
        onChange={(event) => onChange({ ...value, subverticalId: event.target.value })}
        className={classe}
      >
        <option value="">Subvertical: todas</option>
        <option value={SEM_VERTICAL}>Sem subvertical</option>
        {escolhida?.subverticals.map((s) => (
          <option key={s.id} value={s.id}>
            {nomeNoCatalogo(s.name, s.isActive)}
          </option>
        ))}
      </select>
    </>
  );
}
