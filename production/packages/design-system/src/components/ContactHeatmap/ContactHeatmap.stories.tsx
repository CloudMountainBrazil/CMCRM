import type { Meta, StoryObj } from "@storybook/react-vite";
import { ContactHeatmap, type ContactHeatmapCell } from "./ContactHeatmap";

const meta: Meta<typeof ContactHeatmap> = {
  title: "Dados/Mapa de contato",
  component: ContactHeatmap,
};

export default meta;

type Story = StoryObj<typeof ContactHeatmap>;

/**
 * Semana com a forma que uma base real tem: concentração em horário comercial de segunda a
 * sexta, uma cauda no início da noite e quase nada no fim de semana. Gerada por regra (e não
 * sorteada) para a story ser idêntica a cada abertura — o Storybook é usado como referência
 * visual, e um mapa que muda sozinho não serve de referência.
 */
function respostasEm(weekday: number, hour: number): number {
  const diaUtil = weekday >= 1 && weekday <= 5;
  if (!diaUtil) return hour >= 10 && hour <= 16 ? (weekday + hour) % 2 : 0;
  if (hour >= 9 && hour <= 18) return 4 + ((weekday * 3 + hour) % 9);
  if (hour >= 19 && hour <= 21) return 1 + ((hour + weekday) % 3);
  return 0;
}

function semanaComercial(): ContactHeatmapCell[] {
  const cells: ContactHeatmapCell[] = [];
  for (let weekday = 0; weekday < 7; weekday += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      const count = respostasEm(weekday, hour);
      if (count > 0) cells.push({ weekday, hour, count });
    }
  }
  return cells;
}

export const SemanaComercial: Story = {
  args: { cells: semanaComercial(), timezone: "America/Sao_Paulo" },
};

/** Base que ainda não recebeu resposta nenhuma — a grade existe e diz que está vazia. */
export const SemRespostas: Story = {
  args: { cells: [], timezone: "America/Sao_Paulo" },
};

/** Todas as horas empatadas: a legenda vira um degrau só, sem insinuar variação. */
export const UmValorSo: Story = {
  args: {
    cells: [
      { weekday: 1, hour: 9, count: 1 },
      { weekday: 2, hour: 14, count: 1 },
      { weekday: 4, hour: 16, count: 1 },
    ],
    timezone: "America/Sao_Paulo",
  },
};
