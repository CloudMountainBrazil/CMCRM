import type { Meta, StoryObj } from "@storybook/react-vite";
import { MetricBarChart } from "./BarChart";

/*
 * Fase 19 (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md §3, Parte A). Dado de exemplo
 * ilustrativo (não é dado real de organização) — o dado real entra via
 * `ReportDataDto.slices`/`.series` (`ReportsPage`, motor de relatórios manual) e via os
 * blocos de gráfico da Análise de IA (Parte B).
 */

const meta: Meta<typeof MetricBarChart> = {
  title: "Dados/Gráfico de barras (Fase 19)",
  component: MetricBarChart,
};

export default meta;

type Story = StoryObj<typeof MetricBarChart>;

export const WinRatePorVendedor: Story = {
  render: () => (
    <div className="w-[480px]">
      <MetricBarChart
        slices={[
          { key: "ana", label: "Ana Souza", value: 62 },
          { key: "bruno", label: "Bruno Lima", value: 48 },
          { key: "carla", label: "Carla Dias", value: 35 },
        ]}
        formatValue={(v) => `${v}%`}
      />
    </div>
  ),
};

export const AtividadePorVendedorMultiSerie: Story = {
  render: () => (
    <div className="w-[560px]">
      <MetricBarChart
        series={[
          {
            key: "reunioes",
            label: "Reuniões",
            points: [
              { x: "Ana Souza", y: 12 },
              { x: "Bruno Lima", y: 8 },
              { x: "Carla Dias", y: 15 },
            ],
          },
          {
            key: "tarefas",
            label: "Tarefas concluídas",
            points: [
              { x: "Ana Souza", y: 20 },
              { x: "Bruno Lima", y: 14 },
              { x: "Carla Dias", y: 22 },
            ],
          },
          {
            key: "comunicacoes",
            label: "Comunicações",
            points: [
              { x: "Ana Souza", y: 30 },
              { x: "Bruno Lima", y: 25 },
              { x: "Carla Dias", y: 40 },
            ],
          },
        ]}
      />
    </div>
  ),
};
