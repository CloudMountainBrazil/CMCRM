import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, Button, DataTable, EmptyState, Select, SkeletonStack } from "design-system";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import {
  assignUnassignedOpportunity,
  listUnassignedOpportunities,
  type OpportunityListItemDto,
} from "../../api/opportunities.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { formatCloseDate, formatCurrencyBRL, opportunityValueNumber } from "./format.js";

/**
 * F6 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (D13, ADR 0014 §2.10) — a FILA DE
 * OPORTUNIDADES SEM DONO.
 *
 * ## Por que esta tela é metade de uma decisão, e não um relatório
 *
 * A D13 diz que a oportunidade criada pelo caminho secundário nasce com o dono da EMPRESA e, não
 * havendo dono da empresa, **sem dono** — porque nascer com um dono arbitrário distorceria o
 * relatório de quem vende. Sem um lugar onde ela apareça, "sem dono" não seria um estado: seria
 * uma oportunidade perdida dentro do banco, que ninguém trabalha porque ninguém a vê. Esta tela é
 * o que torna a outra metade verdadeira.
 *
 * ## Ela não é só do caminho secundário
 *
 * Toda oportunidade aberta sem responsável entra aqui, tenha vindo do Pre-Sales, de uma
 * importação ou de um cadastro que ninguém terminou. Restringir a fila à origem `presales` faria
 * a tela mentir por omissão sobre o próprio funil — e o problema que ela resolve é o mesmo.
 */
const SEM_USUARIOS: UserDto[] = [];
const SEM_OPORTUNIDADES: OpportunityListItemDto[] = [];

export function UnassignedOpportunitiesPage() {
  const fila = useAsyncData<OpportunityListItemDto[]>(listUnassignedOpportunities, []);
  const usuarios = useAsyncData<UserDto[]>(() => listUsers(), []);
  const [escolha, setEscolha] = useState<Record<string, string>>({});
  const [atribuindo, setAtribuindo] = useState<string | null>(null);
  const [erroDaAcao, setErroDaAcao] = useState<string | null>(null);

  const oportunidades = fila.data ?? SEM_OPORTUNIDADES;
  const opcoes = useMemo(
    () =>
      (usuarios.data ?? SEM_USUARIOS)
        .filter((u) => u.status !== "inativo")
        .map((u) => ({ value: u.id, label: u.name || u.email })),
    [usuarios.data],
  );

  async function atribuir(oportunidade: OpportunityListItemDto) {
    const dono = escolha[oportunidade.id];
    if (!dono) return;
    setAtribuindo(oportunidade.id);
    setErroDaAcao(null);
    try {
      await assignUnassignedOpportunity(oportunidade.id, dono);
      fila.refetch();
    } catch (err) {
      /*
       * O 409 de "já tem dono" é o caso normal de duas pessoas na mesma fila, e não uma falha do
       * produto: a mensagem tem de dizer isso, e a lista tem de ser relida — insistir sobre uma
       * linha que já saiu da fila é o que faria a pessoa achar que o botão não funciona.
       */
      setErroDaAcao(
        err instanceof Error ? err.message : "não foi possível atribuir esta oportunidade",
      );
      fila.refetch();
    } finally {
      setAtribuindo(null);
    }
  }

  const columns: ColumnDef<OpportunityListItemDto>[] = [
    {
      id: "oportunidade",
      header: "Oportunidade",
      accessorFn: (o) => o.name,
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="font-semibold text-text">{row.original.name}</span>
          <span className="text-[11px] text-text-muted">{row.original.companyName}</span>
        </div>
      ),
    },
    {
      id: "origem",
      header: "Origem",
      accessorFn: (o) => o.origin ?? "—",
      cell: ({ row }) =>
        row.original.origin === "presales" ? (
          /*
           * O emblema não é decoração: é o que diz ao gerente que esta linha veio de alguém
           * trabalhando um edital do outro lado, e não de um cadastro esquecido pela metade. As
           * duas espécies convivem nesta fila e pedem conversas diferentes.
           */
          <Badge variant="success">Pre-Sales</Badge>
        ) : (
          <span className="text-text-muted">{row.original.origin ?? "—"}</span>
        ),
    },
    { id: "etapa", header: "Etapa", accessorFn: (o) => o.stageName },
    {
      id: "valor",
      header: "Valor",
      accessorFn: (o) => opportunityValueNumber(o),
      meta: { align: "right" },
      cell: ({ row }) => <span>{formatCurrencyBRL(opportunityValueNumber(row.original))}</span>,
    },
    {
      id: "fechamento",
      header: "Fechamento previsto",
      accessorFn: (o) => o.expectedCloseDate ?? "",
      cell: ({ row }) => <span>{formatCloseDate(row.original.expectedCloseDate)}</span>,
    },
    {
      id: "atribuir",
      header: "Atribuir a",
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          {/*
            `placeholder` do componente, e NÃO uma opção de valor vazio na lista: a captura da
            prova mostrou o seletor em branco, sem rótulo nenhum — o Radix não desenha uma opção
            de valor "" como texto do gatilho, e quem olha a fila não vê que ali há uma lista de
            pessoas. Sem isto, a coluna que existe para adotar a oportunidade parece um campo
            morto.
          */}
          <Select
            aria-label={`Responsável para ${row.original.name}`}
            value={escolha[row.original.id] ?? undefined}
            onValueChange={(v) => setEscolha((atual) => ({ ...atual, [row.original.id]: v }))}
            options={opcoes}
            placeholder="Escolher responsável…"
            className="w-52"
          />
          <Button
            variant="secondary"
            className="h-8 px-2.5 text-xs"
            disabled={!escolha[row.original.id] || atribuindo === row.original.id}
            onClick={() => void atribuir(row.original)}
          >
            {atribuindo === row.original.id ? "Atribuindo…" : "Atribuir"}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div>
        <h2 className="text-xl font-semibold text-text">Oportunidades sem dono</h2>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">
          {fila.loading
            ? "Carregando…"
            : `${oportunidades.length} ${
                oportunidades.length === 1 ? "oportunidade aberta" : "oportunidades abertas"
              } esperando responsável`}
        </p>
      </div>

      {erroDaAcao ? <InlineError message={erroDaAcao} variant="banner" /> : null}

      {fila.loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : fila.error ? (
        <InlineError
          message={mensagemDeCarregamento(fila.error, "a fila de oportunidades sem dono")}
          variant="banner"
        />
      ) : oportunidades.length === 0 ? (
        <EmptyState
          title="Nenhuma oportunidade sem dono"
          description="Toda oportunidade aberta desta organização tem responsável. As criadas pelo Pre-Sales aparecem aqui quando a empresa ainda não tem dono."
        />
      ) : (
        <DataTable
          columns={columns}
          data={oportunidades}
          getRowId={(o) => o.id}
          pageSize={20}
          caption="Oportunidades sem dono"
        />
      )}
    </div>
  );
}
