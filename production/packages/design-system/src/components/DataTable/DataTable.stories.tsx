import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "./DataTable";
import { SidePanel } from "../SidePanel/SidePanel";
import { Button } from "../Button/Button";

interface Company {
  id: string;
  name: string;
  segment: string;
  owner: string;
  openDeals: number;
  pipeline: number;
  lastInteraction: string;
  nextAction: string;
}

const SEGMENTS = [
  "Infraestrutura",
  "Portos",
  "Mobilidade",
  "Telecom",
  "Energia",
  "Varejo",
  "Saúde",
];
const OWNERS = ["Álvaro Sakae", "Marina Costa", "Bruno Lima", "Carla Nunes"];
const COMPANY_PREFIXES = [
  "Atlas",
  "Porto Sul",
  "Metrovia",
  "Orion",
  "Horizonte",
  "Nova Rota",
  "Vale Norte",
  "Cerrado",
  "Litoral",
  "Serra Azul",
];
const COMPANY_SUFFIXES = [
  "Engenharia",
  "Terminais",
  "Mobilidade",
  "Telecom",
  "Concessões",
  "Mineração",
  "Logística",
];

function pick<T>(list: T[], index: number): T {
  return list[index % list.length] as T;
}

function buildCompanies(count: number): Company[] {
  return Array.from({ length: count }, (_, index) => {
    const prefix = pick(COMPANY_PREFIXES, index);
    const suffix = pick(COMPANY_SUFFIXES, index);
    const daysAgo = (index % 12) + 1;
    return {
      id: `company-${index + 1}`,
      name: `${prefix} ${suffix} ${index + 1}`,
      segment: pick(SEGMENTS, index),
      owner: pick(OWNERS, index),
      openDeals: (index % 5) + 1,
      pipeline: ((index % 12) + 1) * 85000,
      lastInteraction: `${daysAgo} ${daysAgo === 1 ? "dia" : "dias"}`,
      nextAction: index % 3 === 0 ? "Hoje" : index % 3 === 1 ? "Amanhã" : "30/jul",
    };
  });
}

const companies = buildCompanies(52);

const currency = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

const columns: ColumnDef<Company>[] = [
  {
    accessorKey: "name",
    header: "Empresa",
    cell: ({ getValue }) => <span className="font-medium text-text">{getValue<string>()}</span>,
  },
  { accessorKey: "segment", header: "Segmento" },
  { accessorKey: "owner", header: "Responsável" },
  {
    accessorKey: "openDeals",
    header: "Oport.",
    meta: { align: "right" },
  },
  {
    accessorKey: "pipeline",
    header: "Pipeline",
    meta: { align: "right" },
    cell: ({ getValue }) => currency.format(getValue<number>()),
  },
  {
    accessorKey: "lastInteraction",
    header: "Última",
    cell: ({ getValue }) => <span className="text-text-muted">{getValue<string>()}</span>,
  },
  { accessorKey: "nextAction", header: "Próxima" },
];

const meta: Meta<typeof DataTable<Company>> = {
  title: "Dados/DataTable",
  component: DataTable,
};

export default meta;

type Story = StoryObj<typeof DataTable<Company>>;

export const ListaDeEmpresas: Story = {
  render: () => (
    <div className="w-[900px]">
      <DataTable columns={columns} data={companies} caption="Lista de empresas" />
    </div>
  ),
};

export const Selecionavel: Story = {
  render: () => {
    function SelectableTable() {
      const [selected, setSelected] = useState<Company[]>([]);
      return (
        <div className="flex w-[900px] flex-col gap-2">
          <span className="font-sans text-xs text-text-muted">
            {selected.length} selecionada(s)
          </span>
          <DataTable
            columns={columns}
            data={companies}
            selectable
            onSelectionChange={setSelected}
          />
        </div>
      );
    }
    return <SelectableTable />;
  },
};

export const AcionamentoPorLinha: Story = {
  name: "SidePanel acionado por linha",
  render: () => {
    function TableWithSidePanel() {
      const [active, setActive] = useState<Company | null>(null);
      return (
        <div className="w-[900px]">
          <DataTable
            columns={columns}
            data={companies}
            onRowClick={(company) => setActive(company)}
            caption="Lista de empresas com painel lateral"
          />
          <SidePanel.Overlay
            open={active !== null}
            onOpenChange={(open) => !open && setActive(null)}
            title={active?.name ?? ""}
            subtitle={active?.segment}
          >
            {active ? (
              <>
                <SidePanel.Section>
                  <SidePanel.KeyValue label="Responsável" value={active.owner} />
                  <SidePanel.KeyValue
                    label="Oportunidades abertas"
                    value={String(active.openDeals)}
                  />
                  <SidePanel.KeyValue label="Pipeline" value={currency.format(active.pipeline)} />
                  <SidePanel.KeyValue label="Última interação" value={active.lastInteraction} />
                </SidePanel.Section>
                <SidePanel.Section>
                  <SidePanel.AIInsight>
                    Relacionamento ativo, próxima ação prevista para{" "}
                    {active.nextAction.toLowerCase()}.
                  </SidePanel.AIInsight>
                </SidePanel.Section>
                <SidePanel.Actions>
                  <Button variant="secondary">Criar tarefa</Button>
                  <Button variant="secondary">Abrir 360</Button>
                </SidePanel.Actions>
              </>
            ) : null}
          </SidePanel.Overlay>
        </div>
      );
    }
    return <TableWithSidePanel />;
  },
};

export const Vazio: Story = {
  render: () => (
    <div className="w-[900px]">
      <DataTable
        columns={columns}
        data={[]}
        emptyMessage="Nenhuma empresa encontrada para os filtros atuais."
      />
    </div>
  ),
};

/*
 * Story de volume — Gate E, Spike 1 (docs/adr/0001-tabela-de-dados-densos.md).
 * Prova performance com volume real (doc 06 §22 exige 10 mil linhas), não os
 * 52 registros sintéticos das demais stories. Mantida como regressão viva:
 * qualquer troca futura de tecnologia de tabela deve continuar navegável e
 * responsiva aqui antes de ir para produção.
 */
const volumeCompanies = buildCompanies(10000);

export const Volume10Mil: Story = {
  name: "Volume (10 mil linhas)",
  render: () => (
    <div className="w-[900px]">
      <DataTable
        columns={columns}
        data={volumeCompanies}
        pageSize={50}
        caption="Lista de empresas — volume de 10 mil linhas"
      />
    </div>
  ),
};
