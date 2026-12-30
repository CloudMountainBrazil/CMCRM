import { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  getTaskPerformance,
  type DesempenhoDto,
  type LinhaDeDesempenhoDto,
  type TaskScope,
} from "../../api/tasks.js";
import type { UserDto } from "../../api/users-teams.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { DataTable, EmptyState, KpiCard, KpiRow, Select, SkeletonStack } from "./ui.js";
import { formatDueAt } from "./format.js";

const PERIODOS = [
  { value: "30", label: "Últimos 30 dias" },
  { value: "90", label: "Últimos 90 dias" },
  { value: "180", label: "Últimos 180 dias" },
  { value: "365", label: "Último ano" },
];

const SITUACAO = {
  "no-prazo": "No prazo",
  "com-atraso": "Concluída com atraso",
  "em-atraso": "Em atraso",
} as const;

const TODOS = "todos";

const porcento = (v: number | null) => (v === null ? "Sem base" : `${v}%`);

export function duracaoUtil(minutos: number | null): string {
  if (minutos === null) return "Sem base";
  if (minutos < 60) return `${minutos} min`;
  const resto = minutos % 60;
  const horas = `${Math.floor(minutos / 60)} h`;
  return resto ? `${horas} ${resto} min` : horas;
}

function resposta(linha: LinhaDeDesempenhoDto): string {
  if (!linha.resposta) return "—";
  return linha.resposta.minutosUteis === null
    ? "Sem resposta confirmada"
    : `${duracaoUtil(linha.resposta.minutosUteis)} úteis`;
}

const colunasDeDetalhe: ColumnDef<LinhaDeDesempenhoDto>[] = [
  { id: "tarefa", header: "Tarefa", accessorFn: (l) => l.titulo },
  { id: "responsavel", header: "Responsável", accessorFn: (l) => l.responsavel ?? "—" },
  { id: "cliente", header: "Cliente", accessorFn: (l) => l.cliente ?? "—" },
  {
    id: "prazo",
    header: "Prazo",
    accessorFn: (l) => l.prazo ?? "",
    cell: ({ row }) => formatDueAt(row.original.prazo),
  },
  {
    id: "vencimento",
    header: "Vencimento",
    accessorFn: (l) => (l.vencimento ? SITUACAO[l.vencimento] : "—"),
  },
  { id: "resposta", header: "1ª resposta", accessorFn: resposta },
];

type PorResponsavel = DesempenhoDto["porResponsavel"][number];

const colunasPorResponsavel: ColumnDef<PorResponsavel>[] = [
  {
    id: "responsavel",
    header: "Responsável",
    accessorFn: (l) => l.responsavel ?? "Sem responsável",
  },
  {
    id: "atraso",
    header: "Atraso histórico",
    accessorFn: (l) =>
      `${porcento(l.atraso.percentual)} (${l.atraso.comAtraso + l.atraso.emAtraso} de ${l.atraso.base})`,
  },
  { id: "abertas", header: "Em atraso agora", accessorFn: (l) => l.atraso.emAtraso },
  {
    id: "mediana",
    header: "1ª resposta (mediana)",
    accessorFn: (l) => duracaoUtil(l.resposta.medianaMinutosUteis),
  },
  { id: "pendentes", header: "Sem resposta", accessorFn: (l) => l.resposta.pendentes },
];

/** R4-3-004: desempenho do período, separado do andamento atual da lista. */
export function Desempenho({
  usuarios,
  recorte,
  geracao,
}: {
  usuarios: UserDto[];
  recorte: TaskScope;
  geracao: number;
}) {
  const [dias, setDias] = useState("90");
  const [responsavel, setResponsavel] = useState(TODOS);
  const [lido, setLido] = useState<{ chave: string; dados?: DesempenhoDto; erro?: string }>();
  const chave = `${dias}|${responsavel}|${geracao}`;
  // Resposta de outro filtro não se mostra: enquanto a nova não chega, é carregamento.
  const atual = lido?.chave === chave ? lido : undefined;
  const dados = atual?.dados;
  const erro = atual?.erro;

  useEffect(() => {
    let cancelado = false;
    const from = new Date(Date.now() - (Number(dias) - 1) * 86_400_000).toLocaleDateString("sv-SE");
    getTaskPerformance({
      from,
      assigneeUserId: responsavel === TODOS ? undefined : responsavel,
    }).then(
      (r) => {
        if (!cancelado) setLido({ chave, dados: r });
      },
      (e: unknown) => {
        if (!cancelado) setLido({ chave, erro: mensagemDeCarregamento(e, "o desempenho") });
      },
    );
    return () => {
      cancelado = true;
    };
  }, [dias, responsavel, chave]);

  const data = (d: string) => d.split("-").reverse().join("/");

  return (
    <section aria-label="Desempenho das tarefas" className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <Select
          aria-label="Período"
          value={dias}
          onValueChange={setDias}
          options={PERIODOS}
          className="w-48"
        />
        <Select
          aria-label="Responsável"
          value={responsavel}
          onValueChange={setResponsavel}
          options={[
            { value: TODOS, label: "Responsável: todos" },
            // Na própria carteira não há outros responsáveis a escolher.
            ...(recorte === "carteira" ? [] : usuarios).map((u) => ({
              value: u.id,
              label: u.name,
            })),
          ]}
          className="w-56"
        />
        {dados ? (
          <p className="font-sans type-aux text-text-soft">
            {data(dados.periodo.from)} a {data(dados.periodo.to)}
          </p>
        ) : null}
      </div>

      {erro ? <InlineError message={erro} variant="banner" /> : null}
      {!dados && !erro ? <SkeletonStack widths={["30%", "70%", "50%"]} /> : null}

      {dados ? (
        <>
          <KpiRow columns={4}>
            <KpiCard
              label="Atraso histórico"
              value={porcento(dados.atraso.percentual)}
              caption={`${dados.atraso.comAtraso + dados.atraso.emAtraso} de ${dados.atraso.base} vencimentos`}
            />
            <KpiCard
              label="Em atraso agora"
              value={String(dados.atraso.emAtraso)}
              caption="vencidas no período e ainda abertas"
            />
            <KpiCard
              label="1ª resposta ao cliente"
              value={duracaoUtil(dados.resposta.medianaMinutosUteis)}
              caption={`mediana em horas úteis de ${dados.resposta.respondidas} respondidas`}
            />
            <KpiCard
              label="Sem resposta confirmada"
              value={String(dados.resposta.pendentes)}
              caption="tarefas ligadas a cliente, atribuídas no período"
            />
          </KpiRow>
          {dados.detalhes.length === 0 ? (
            <EmptyState
              title="Sem base no período"
              description="Nenhum prazo vencido e nenhuma tarefa de cliente atribuída nestas datas."
              action={null}
            />
          ) : (
            <>
              <h2 className="font-sans text-sm font-semibold text-text">Por responsável</h2>
              <DataTable
                columns={colunasPorResponsavel}
                data={dados.porResponsavel}
                getRowId={(l) => l.responsavelId ?? "sem"}
                caption="Desempenho por responsável"
              />
              <h2 className="font-sans text-sm font-semibold text-text">Detalhes</h2>
              <DataTable
                columns={colunasDeDetalhe}
                data={dados.detalhes}
                getRowId={(l) => l.id}
                pageSize={20}
                caption="Detalhes do desempenho"
              />
              {dados.detalhesOmitidos > 0 ? (
                <p className="font-sans type-aux text-text-soft">
                  {dados.detalhesOmitidos} tarefas fora desta lista. Reduza o período ou escolha um
                  responsável.
                </p>
              ) : null}
            </>
          )}
        </>
      ) : null}
    </section>
  );
}
