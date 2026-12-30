import { MESES, type CamposPessoaisValor } from "./camposPessoais.js";

const CAIXA =
  "h-9 w-full min-w-0 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent";

export function CamposPessoais({
  value,
  onChange,
}: {
  value: CamposPessoaisValor;
  onChange: (value: CamposPessoaisValor) => void;
}) {
  const mudar = (parte: Partial<CamposPessoaisValor>) => onChange({ ...value, ...parte });
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="font-mono text-xs font-bold text-text-soft">
          Nascimento (opcional)
        </legend>
        <div className="grid grid-cols-[4rem_minmax(0,1fr)_5rem] gap-2">
          <input
            aria-label="Dia do nascimento"
            inputMode="numeric"
            placeholder="Dia"
            maxLength={2}
            className={CAIXA}
            value={value.dia}
            onChange={(e) => mudar({ dia: e.target.value.replace(/\D/g, "") })}
          />
          <select
            aria-label="Mês do nascimento"
            className={CAIXA}
            value={value.mes}
            onChange={(e) => mudar({ mes: e.target.value })}
          >
            <option value="">Mês</option>
            {MESES.map((nome, i) => (
              <option key={nome} value={String(i + 1)}>
                {nome}
              </option>
            ))}
          </select>
          <input
            aria-label="Ano do nascimento (opcional)"
            inputMode="numeric"
            placeholder="Ano"
            maxLength={4}
            className={CAIXA}
            value={value.ano}
            onChange={(e) => mudar({ ano: e.target.value.replace(/\D/g, "") })}
          />
        </div>
        <label className="flex min-h-8 items-center gap-2 type-aux text-text">
          <input
            type="checkbox"
            className="h-4 w-4 shrink-0 accent-accent"
            checked={value.lembrete && value.dia !== ""}
            disabled={value.dia === ""}
            onChange={(e) => mudar({ lembrete: e.target.checked })}
          />
          Lembrar o aniversário no Meu Dia de quem é responsável
        </label>
      </fieldset>
      <label className="flex flex-col gap-1">
        <span className="font-mono text-xs font-bold text-text-soft">LinkedIn (opcional)</span>
        <input
          type="url"
          aria-label="LinkedIn"
          placeholder="https://www.linkedin.com/in/…"
          className={CAIXA}
          value={value.linkedin}
          onChange={(e) => mudar({ linkedin: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-mono text-xs font-bold text-text-soft">Outras redes (opcional)</span>
        <textarea
          aria-label="Outras redes"
          rows={2}
          placeholder="Um link por linha"
          className="w-full rounded-lg border border-border-strong bg-surface px-2.5 py-2 font-sans text-xs text-text focus:border-accent"
          value={value.redes}
          onChange={(e) => mudar({ redes: e.target.value })}
        />
      </label>
    </div>
  );
}
