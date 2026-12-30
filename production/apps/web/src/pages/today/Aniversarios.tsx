import { useEffect, useState } from "react";
import { listarAniversarios, type AniversarioDto } from "../../api/people.js";
import { MESES } from "../people/camposPessoais.js";

const quando = (dias: number) => (dias === 0 ? "hoje" : dias === 1 ? "amanhã" : `em ${dias} dias`);

/** R4-3-007: só aparece quando há aniversário próximo num contato sob minha responsabilidade. */
export function Aniversarios({ onAbrir }: { onAbrir: (personId: string) => void }) {
  const [lista, setLista] = useState<AniversarioDto[]>([]);
  useEffect(() => {
    let vivo = true;
    void (async () => {
      try {
        const dados = await listarAniversarios();
        if (vivo && Array.isArray(dados)) setLista(dados);
      } catch {
        /* lembrete é acessório: falha não derruba o Meu Dia */
      }
    })();
    return () => {
      vivo = false;
    };
  }, []);
  if (lista.length === 0) return null;
  return (
    <section
      aria-label="Aniversários"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-border bg-surface px-4 py-2 shadow-sm"
    >
      <h3 className="type-eyebrow text-text-muted">Aniversários</h3>
      {lista.map((a) => (
        <button
          key={a.personId}
          type="button"
          className="min-h-8 text-left type-aux text-text hover:text-accent"
          onClick={() => onAbrir(a.personId)}
        >
          <span className="font-semibold">{a.name}</span> · {a.day} de {MESES[a.month - 1]} (
          {quando(a.inDays)})
        </button>
      ))}
    </section>
  );
}
