import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "./ChartContainer";

/*
 * Stub mínimo da Fase 8 (fundação de gráficos) — prova que tokens
 * --chart-1..6/--chart-grid + recharts + ChartContainer funcionam nos dois
 * temas do CMCRM antes de qualquer religação de tela real (isso é Fase 9/10).
 * Dado de exemplo ilustrativo (oportunidades por estágio), não é o
 * FunnelChart/gráfico de pizza reais — esses adaptam o componente 21st.dev
 * de origem e entram nas próprias fases.
 */

const demoData = [
  { estagio: "Prospecção", oportunidades: 18 },
  { estagio: "Qualificação", oportunidades: 13 },
  { estagio: "Proposta", oportunidades: 9 },
  { estagio: "Negociação", oportunidades: 5 },
  { estagio: "Fechamento", oportunidades: 3 },
];

const demoConfig = {
  oportunidades: { label: "Oportunidades", color: "var(--chart-1)" },
} satisfies ChartConfig;

const meta: Meta<typeof ChartContainer> = {
  title: "Dados/Fundação de gráficos (Fase 8)",
  component: ChartContainer,
};

export default meta;

type Story = StoryObj<typeof ChartContainer>;

export const ExemploMinimoBarras: Story = {
  render: () => (
    <div className="w-[420px]">
      <ChartContainer config={demoConfig} className="aspect-auto h-[220px]">
        <BarChart data={demoData}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="estagio" tickLine={false} axisLine={false} />
          <YAxis tickLine={false} axisLine={false} width={28} />
          <ChartTooltip content={<ChartTooltipContent />} />
          <ChartLegend content={<ChartLegendContent />} />
          <Bar dataKey="oportunidades" fill="var(--color-oportunidades)" radius={4} />
        </BarChart>
      </ChartContainer>
    </div>
  ),
};

const multiSerieConfig = {
  s1: { label: "Série 1", color: "var(--chart-1)" },
  s2: { label: "Série 2", color: "var(--chart-2)" },
  s3: { label: "Série 3", color: "var(--chart-3)" },
  s4: { label: "Série 4", color: "var(--chart-4)" },
  s5: { label: "Série 5", color: "var(--chart-5)" },
  s6: { label: "Série 6", color: "var(--chart-6)" },
} satisfies ChartConfig;

export const PaletaCategorica: Story = {
  render: () => (
    <div className="flex flex-wrap gap-3">
      {Object.entries(multiSerieConfig).map(([key, item]) => (
        <div
          key={key}
          className="flex items-center gap-2 rounded-ds border border-border bg-surface px-3 py-2"
        >
          <span className="h-3 w-3 rounded-[2px]" style={{ backgroundColor: item.color }} />
          <span className="font-sans text-xs text-text">
            {item.label}{" "}
            <span className="text-text-muted">
              ({key === "s1" ? "--chart-1" : `--chart-${key.slice(1)}`})
            </span>
          </span>
        </div>
      ))}
    </div>
  ),
};
