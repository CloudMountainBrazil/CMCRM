import type { Meta, StoryObj } from "@storybook/react-vite";
import { FunnelChart, PipelineFunnelChart } from "./FunnelChart";

/*
 * Fase 9 (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md §3) — adaptação de
 * `funnel-chart-five` (21st.dev). Dado de exemplo ilustrativo (não é dado real de
 * organização) — o dado real entra via `overview.funnel`/`metrics.pipelineOwned.funnel`
 * nas páginas reais (`ReportsPage`/`TodayPage`).
 */

const meta: Meta<typeof PipelineFunnelChart> = {
  title: "Dados/Funil de conversão (Fase 9)",
  component: PipelineFunnelChart,
};

export default meta;

type Story = StoryObj<typeof PipelineFunnelChart>;

const demoStages = [
  { key: "novo-lead", label: "Novo Lead", value: 480_000 },
  { key: "qualificacao", label: "Qualificação", value: 340_000 },
  { key: "diagnostico", label: "Diagnóstico", value: 210_000 },
  { key: "proposta-enviada", label: "Proposta Enviada", value: 150_000 },
  { key: "negociacao", label: "Negociação", value: 95_000 },
  { key: "ganhas", label: "Ganha", value: 42_000 },
];

export const PipelineDeVendas: Story = {
  render: () => (
    <div className="w-[720px]">
      <PipelineFunnelChart stages={demoStages} />
    </div>
  ),
};

export const FunilVertical: Story = {
  render: () => (
    <div className="h-[520px] w-[280px]">
      <FunnelChart
        orientation="vertical"
        data={demoStages.map((s) => ({
          label: s.label,
          value: s.value,
          gradient: [
            { offset: "0%", color: "var(--chart-1)" },
            { offset: "100%", color: "var(--chart-3)" },
          ],
        }))}
      />
    </div>
  ),
};

export const SemDado: Story = {
  render: () => (
    <div className="w-[720px]">
      <PipelineFunnelChart stages={[]} />
      <p className="mt-2 font-sans text-xs text-text-muted">
        Nenhum estágio (retorna null) — mesmo comportamento de organização sem pipeline configurado.
      </p>
    </div>
  ),
};
