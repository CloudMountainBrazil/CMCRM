import { useState } from "react";
import { ApiError } from "../../../api/client.js";
import { listCompanies } from "../../../api/companies.js";
import { listLeads } from "../../../api/leads.js";
import { listOpportunities } from "../../../api/opportunities.js";
import { listPeople } from "../../../api/people.js";
import {
  simulateAutomationRule,
  type AutomationSimulationDto,
  type AutomationTriggerType,
} from "../../../api/automations.js";
import type { CustomFieldEntityType } from "../../../api/custom-fields.js";
import { useAsyncData } from "../../../shared/useAsyncData.js";
import type { Opcao } from "../../../shared/condicaoCampos.js";
import { legivel } from "../../../shared/pecas.js";
import { Button, Select } from "../ui.js";

async function registros(entidade: CustomFieldEntityType): Promise<Opcao[]> {
  if (entidade === "company") {
    return (await listCompanies()).map((r) => ({ value: r.id, label: r.name }));
  }
  if (entidade === "person") {
    return (await listPeople()).map((r) => ({ value: r.id, label: r.name }));
  }
  if (entidade === "lead") {
    return (await listLeads()).map((r) => ({
      value: r.id,
      label: r.contactName ?? r.channelHandle ?? "Lead sem contato",
    }));
  }
  return (await listOpportunities()).map((r) => ({ value: r.id, label: r.name }));
}

const NOME: Record<CustomFieldEntityType, string> = {
  company: "Empresa",
  person: "Pessoa",
  lead: "Lead",
  opportunity: "Negócio",
};

function pegariaHojeNaFrase(n: number): string {
  if (n === 0) return "Hoje a regra não pegaria nenhum registro.";
  const base = `Hoje a regra pegaria ${n} ${n === 1 ? "registro" : "registros"}.`;
  return n > 50 ? `${base} São 50 por hora; o restante entra nas horas seguintes.` : base;
}

const PEDIDO = {
  data: "Complete a data e as condições para testar.",
  geral: "Complete as condições para testar.",
};

function ResultadoDoTeste({
  resultado,
  comRegistro,
}: {
  resultado: AutomationSimulationDto;
  comRegistro: boolean;
}) {
  const { pegariaHoje, tarefa } = resultado;
  // sem registro escolhido, o teste de data só conta
  const avaliouRegistro = comRegistro || pegariaHoje === undefined;
  return (
    <>
      {pegariaHoje === undefined ? null : (
        <p
          role="status"
          data-testid="auto-pegaria-hoje"
          className="type-aux font-semibold text-text"
        >
          {pegariaHojeNaFrase(pegariaHoje)}
        </p>
      )}
      {avaliouRegistro ? (
        <p
          role="status"
          className={`type-aux font-semibold ${resultado.passou ? "text-success" : "text-danger"}`}
        >
          {resultado.passou
            ? "Passa nas condições: quando o gatilho acontecer, a ação é feita."
            : "Não passa nas condições: a ação não seria feita."}
        </p>
      ) : null}
      {tarefa?.titulo ? (
        <div data-testid="auto-previa" className="rounded-lg bg-surface p-2 type-aux text-text">
          <p className="text-text-muted">
            Tarefa neste registro, para {tarefa.responsavel ?? "ninguém (sem responsável)"}:
          </p>
          <p className="font-semibold break-words">{legivel(tarefa.titulo)}</p>
          {tarefa.descricao ? (
            <p className="whitespace-pre-wrap break-words">{tarefa.descricao}</p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** Avalia o SE contra um registro existente. Nada é executado nem gravado. */
export function TesteDaRegra({
  entidade,
  gatilho,
  condicao,
  impedido,
  prazo,
  tarefa,
  resultado,
  onResultado,
}: {
  entidade: CustomFieldEntityType;
  gatilho: AutomationTriggerType;
  condicao: Record<string, unknown> | null;
  impedido: boolean;
  /** Só em "chegar a data": sem registro, o teste conta quantos a regra pegaria hoje. */
  prazo: { triggerField: string; triggerDays: number } | null;
  /** Modelos da tarefa, quando a ação é criar tarefa: o teste devolve o texto preenchido. */
  tarefa: { taskTitle: string; taskDescription: string } | null;
  resultado: AutomationSimulationDto | null;
  onResultado: (resultado: AutomationSimulationDto) => void;
}) {
  const [escolhido, setEscolhido] = useState<{ entidade: string; id: string } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [testando, setTestando] = useState(false);
  const { data: itens } = useAsyncData(() => registros(entidade), [entidade]);
  const id = escolhido?.entidade === entidade ? escolhido.id : "";

  const porData = gatilho === "chegar_data";
  async function testar() {
    setErro(null);
    setTestando(true);
    try {
      onResultado(
        await simulateAutomationRule({
          entityType: entidade,
          triggerType: gatilho,
          entityId: id || undefined,
          ...prazo,
          condition: condicao ?? undefined,
          ...tarefa,
        }),
      );
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : "Não foi possível testar agora.");
    } finally {
      setTestando(false);
    }
  }

  return (
    <div
      data-largura="inteiro"
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-mist/40 p-3"
    >
      <h3 className="text-sm font-semibold text-text">Testar com um registro</h3>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="w-72 max-w-full max-md:w-full">
          <Select
            aria-label={`${NOME[entidade]} para testar`}
            value={id}
            onValueChange={(novo) => setEscolhido({ entidade, id: novo })}
            options={itens ?? []}
          />
        </div>
        <Button
          variant="secondary"
          disabled={(!id && !porData) || impedido || testando}
          onClick={() => void testar()}
        >
          {testando ? "Testando…" : "Testar"}
        </Button>
        <span className="type-aux text-text-muted">Não executa a ação.</span>
      </div>
      {impedido ? (
        <p className="type-aux text-text-muted">{PEDIDO[porData ? "data" : "geral"]}</p>
      ) : null}
      {erro ? <p className="type-aux font-semibold text-danger">{erro}</p> : null}
      {resultado ? <ResultadoDoTeste resultado={resultado} comRegistro={Boolean(id)} /> : null}
    </div>
  );
}
