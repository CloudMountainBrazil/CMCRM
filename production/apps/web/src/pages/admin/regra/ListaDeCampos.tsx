import { useState, type ReactElement } from "react";
import { Popover } from "radix-ui";
import type { CampoDeCondicao } from "../../../shared/condicaoCampos.js";
import { Input } from "../ui.js";

const semAcento = (t: string) =>
  t
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** Lista de campos agrupada por assunto, com busca. Abre a partir de "+ Condição" ou do campo. */
export function ListaDeCampos({
  campos,
  onEscolher,
  children,
}: {
  campos: CampoDeCondicao[];
  onEscolher: (campo: CampoDeCondicao) => void;
  children: ReactElement;
}) {
  const [aberta, setAberta] = useState(false);
  const [busca, setBusca] = useState("");
  const achados = campos.filter((c) => semAcento(c.label).includes(semAcento(busca.trim())));
  const grupos = [...new Set(achados.map((c) => c.grupo))];
  return (
    <Popover.Root
      modal
      open={aberta}
      onOpenChange={(abrir) => {
        setAberta(abrir);
        setBusca("");
      }}
    >
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          aria-label="Campos"
          className="z-50 flex max-h-[min(24rem,var(--radix-popover-content-available-height))] w-[min(20rem,calc(100vw-1rem))] flex-col gap-2 rounded-lg border border-border bg-surface p-2 font-sans text-xs text-text shadow-sm"
        >
          <Input
            aria-label="Buscar campo"
            placeholder="Buscar campo…"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            className="max-md:h-11"
          />
          <div className="min-h-0 overflow-y-auto">
            {grupos.map((grupo) => (
              <div key={grupo} role="group" aria-label={grupo}>
                <p className="px-2 pt-2 pb-1 font-semibold text-text-muted">{grupo}</p>
                {achados
                  .filter((c) => c.grupo === grupo)
                  .map((c) => (
                    <button
                      key={c.field}
                      type="button"
                      className="block w-full rounded px-2 py-1.5 text-left hover:bg-mist focus-visible:bg-mist max-md:py-3"
                      onClick={() => {
                        onEscolher(c);
                        setAberta(false);
                      }}
                    >
                      {c.label}
                    </button>
                  ))}
              </div>
            ))}
            {achados.length === 0 ? (
              <p className="px-2 py-2 text-text-muted">Nenhum campo com esse nome.</p>
            ) : null}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
