import type { Meta, StoryObj } from "@storybook/react-vite";
import { MetricLineChart } from "./LineChart";

/*
 * Fase 19 (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md §3, Parte A + Parte B). Dado de
 * exemplo ilustrativo — o dado real entra via `ReportDataDto.series` (`win_rate_trend`, motor
 * manual) e via os blocos de gráfico da Análise de IA (ex. "win rate por trimestre, ano atual
 * vs. anterior").
 */

const meta: Meta<typeof MetricLineChart> = {
  title: "Dados/Gráfico de linha (Fase 19)",
  component: MetricLineChart,
};

export default meta;

type Story = StoryObj<typeof MetricLineChart>;

export const WinRateMensal: Story = {
  render: () => (
    <div className="w-[560px]">
      <MetricLineChart
        series={[
          {
            key: "win_rate",
            label: "Win rate",
            points: [
              { x: "2026-01", y: 38 },
              { x: "2026-02", y: 45 },
              { x: "2026-03", y: 41 },
              { x: "2026-04", y: 52 },
            ],
          },
        ]}
        formatValue={(v) => `${v}%`}
      />
    </div>
  ),
};

export const WinRatePorTrimestreComparativo: Story = {
  render: () => (
    <div className="w-[560px]">
      <MetricLineChart
        series={[
          {
            key: "ano_atual",
            label: "2026",
            points: [
              { x: "T1", y: 41 },
              { x: "T2", y: 52 },
              { x: "T3", y: 48 },
              { x: "T4", y: 55 },
            ],
          },
          {
            key: "ano_anterior",
            label: "2025",
            points: [
              { x: "T1", y: 35 },
              { x: "T2", y: 40 },
              { x: "T3", y: 38 },
              { x: "T4", y: 44 },
            ],
          },
        ]}
        formatValue={(v) => `${v}%`}
      />
    </div>
  ),
};
