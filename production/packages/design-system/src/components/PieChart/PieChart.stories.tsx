import type { Meta, StoryObj } from "@storybook/react-vite";
import { DistributionPieChart, PieChart } from "./PieChart";

/*
 * Fase 10 (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md §3) — adaptação de
 * `sized-pie-chart` (21st.dev). Dado de exemplo ilustrativo (não é dado real de
 * organização) — o dado real entra via `overview.distributionBy*`
 * (`ReportsPage`) e via `getProposal(id).items` (`ProposalsPanel`).
 */

const meta: Meta<typeof DistributionPieChart> = {
  title: "Dados/Distribuição em pizza (Fase 10)",
  component: DistributionPieChart,
};

export default meta;

type Story = StoryObj<typeof DistributionPieChart>;

const demoSlices = [
  { key: "novo-lead", label: "Novo Lead", value: 120_000 },
  { key: "qualificacao", label: "Qualificação", value: 210_000 },
  { key: "diagnostico", label: "Diagnóstico", value: 60_000 },
  { key: "proposta-enviada", label: "Proposta Enviada", value: 340_000 },
  { key: "negociacao", label: "Negociação", value: 95_000 },
];

export const OportunidadesPorEstagio: Story = {
  render: () => (
    <div className="w-[360px]">
      <DistributionPieChart slices={demoSlices} />
    </div>
  ),
};

export const ComposicaoDeProposta: Story = {
  render: () => (
    <div className="w-[360px]">
      <DistributionPieChart
        slices={[
          { key: "prod-1", label: "Licença Enterprise", value: 48_000 },
          { key: "prod-2", label: "Onboarding assistido", value: 12_000 },
          { key: "prod-3", label: "Suporte premium (12m)", value: 24_000 },
        ]}
      />
    </div>
  ),
};

export const SemDado: Story = {
  render: () => (
    <div className="w-[360px]">
      <DistributionPieChart slices={[]} />
      <p className="mt-2 font-sans text-xs text-text-muted">
        Sem fatias (retorna null) — mesmo comportamento de organização sem pipeline aberto ou
        proposta sem itens.
      </p>
    </div>
  ),
};

export const PrimitivoComCorPersonalizada: Story = {
  render: () => (
    <div className="w-[360px]">
      <PieChart
        data={[
          { key: "a", label: "Categoria A", value: 10, color: "var(--chart-2)" },
          { key: "b", label: "Categoria B", value: 40, color: "var(--chart-5)" },
          { key: "c", label: "Categoria C", value: 25, color: "var(--chart-3)" },
        ]}
      />
    </div>
  ),
};
