import type { Meta, StoryObj } from "@storybook/react-vite";
import { MeterTile, Sparkline, StatTile } from "./Sparkline";

const meta: Meta<typeof StatTile> = {
  title: "Dados/KPI (Sparkline)",
  component: StatTile,
};

export default meta;

type Story = StoryObj<typeof StatTile>;

export const FaixaDeKPIs: Story = {
  render: () => (
    <div className="grid max-w-[560px] grid-cols-2 gap-2.5">
      <StatTile
        label="Pipeline sob sua responsabilidade"
        value="R$ 1,48M"
        delta={{ text: "▲ 12%", trend: "positivo" }}
        sparklinePoints={[16, 17, 14, 15, 11, 12, 7, 8]}
      />
      <StatTile
        label="Tempo médio de resposta"
        value="3,2 h"
        delta={{ text: "▼ 18%", trend: "positivo" }}
        sparklinePoints={[4, 6, 9, 8, 12, 13, 17, 18]}
      />
      <StatTile
        label="Aprovação das recomendações de IA"
        value="86%"
        delta={{ text: "▲ 4 pts", trend: "positivo" }}
        sparklinePoints={[13, 12, 14, 10, 11, 8, 9, 6]}
      />
      <MeterTile
        label="Cobertura de stakeholders"
        valueLabel="68%"
        pct={68}
        caption="17 de 25 oportunidades com decisor mapeado"
      />
    </div>
  ),
};

export const SparklineIsolada: Story = {
  render: () => (
    <div className="w-40">
      <Sparkline points={[16, 17, 14, 15, 11, 12, 7, 8]} />
    </div>
  ),
};
