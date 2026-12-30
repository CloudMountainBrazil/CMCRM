import { useState, type ReactNode } from "react";
import { Button } from "./ui.js";

const VISOES = [
  ["lista", "Lista"],
  ["desempenho", "Desempenho"],
] as const;

/** R4-3-004: o desempenho do período fica separado do andamento atual. */
export function VisaoDasTarefas({
  lista,
  desempenho,
}: {
  lista: ReactNode;
  desempenho: ReactNode;
}) {
  const [visao, setVisao] = useState<(typeof VISOES)[number][0]>("lista");
  return (
    <>
      <div className="flex gap-1.5" role="group" aria-label="Visão das tarefas">
        {VISOES.map(([valor, rotulo]) => (
          <Button
            key={valor}
            variant={visao === valor ? "primary" : "secondary"}
            className="min-h-10 px-3 type-button-sm"
            aria-pressed={visao === valor}
            onClick={() => setVisao(valor)}
          >
            {rotulo}
          </Button>
        ))}
      </div>
      {visao === "lista" ? lista : desempenho}
    </>
  );
}
