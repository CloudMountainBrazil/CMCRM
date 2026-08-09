import type { Meta, StoryObj } from "@storybook/react-vite";
import { EventManager, type CalendarEvent } from "./EventManager";

/*
 * Dado 100% mockado local (prop `events`), mesmo padrão do `demo.tsx`
 * original do 21st.dev — nenhuma integração de backend/Google/Microsoft
 * nesta fase (Fase 11.1/11.2). Datas relativas a "hoje" (não fixas em
 * 2025) para que Month/Week/Day mostrem eventos reais sem precisar navegar
 * ao abrir a story.
 */
function at(dayOffset: number, hour: number, minute = 0): Date {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  date.setHours(hour, minute, 0, 0);
  return date;
}

const demoEvents: CalendarEvent[] = [
  {
    id: "1",
    title: "Daily do time",
    description: "Sincronização diária com o time de engenharia sobre progresso e bloqueios",
    startTime: at(0, 9, 0),
    endTime: at(0, 9, 30),
    color: "azul",
    category: "Reunião",
    attendees: ["Ana", "Bruno", "Carla"],
    tags: ["Trabalho", "Equipe"],
  },
  {
    id: "2",
    title: "Revisão de design do produto",
    description: "Revisar novos mockups do redesenho do dashboard com stakeholders",
    startTime: at(0, 14, 0),
    endTime: at(0, 15, 30),
    color: "roxo",
    category: "Reunião",
    attendees: ["Sara", "Miguel"],
    tags: ["Importante", "Cliente"],
  },
  {
    id: "3",
    title: "Revisão de código",
    description: "Revisar pull requests da feature de autenticação",
    startTime: at(1, 10, 0),
    endTime: at(1, 11, 0),
    color: "verde",
    category: "Tarefa",
    tags: ["Trabalho", "Urgente"],
  },
  {
    id: "4",
    title: "Apresentação ao cliente",
    description: "Apresentar roadmap do Q4 e novidades aos stakeholders-chave",
    startTime: at(2, 15, 0),
    endTime: at(2, 16, 30),
    color: "ciano",
    category: "Reunião",
    attendees: ["João", "Emma", "David"],
    tags: ["Importante", "Cliente"],
  },
  {
    id: "5",
    title: "Academia",
    description: "Treino noturno na academia",
    startTime: at(0, 18, 0),
    endTime: at(0, 19, 0),
    color: "rosa",
    category: "Pessoal",
    tags: ["Pessoal"],
  },
  {
    id: "6",
    title: "Planejamento de sprint",
    description: "Planejar tarefas e estimar pontos da próxima sprint",
    startTime: at(3, 10, 0),
    endTime: at(3, 12, 0),
    color: "azul",
    category: "Reunião",
    attendees: ["Time"],
    tags: ["Trabalho", "Equipe", "Importante"],
  },
  {
    id: "7",
    title: "Consulta médica",
    description: "Checkup anual",
    startTime: at(4, 11, 0),
    endTime: at(4, 12, 0),
    color: "vermelho",
    category: "Pessoal",
    tags: ["Pessoal", "Importante"],
  },
  {
    id: "8",
    title: "Deploy em produção",
    description: "Publicar versão 2.5.0 com novas funcionalidades e correções",
    startTime: at(5, 16, 0),
    endTime: at(5, 17, 0),
    color: "verde",
    category: "Tarefa",
    tags: ["Trabalho", "Urgente"],
  },
  {
    id: "9",
    title: "Café com Sara",
    description: "Bater papo no café novo do centro",
    startTime: at(6, 15, 0),
    endTime: at(6, 16, 0),
    color: "rosa",
    category: "Pessoal",
    tags: ["Pessoal"],
  },
  {
    id: "10",
    title: "Revisão de orçamento",
    description: "Revisão trimestral de orçamento com o time financeiro",
    startTime: at(-1, 13, 0),
    endTime: at(-1, 14, 30),
    color: "ciano",
    category: "Reunião",
    attendees: ["Time financeiro"],
    tags: ["Trabalho", "Importante"],
  },
];

const meta: Meta<typeof EventManager> = {
  title: "Dados/Calendário (Fase 11)",
  component: EventManager,
};

export default meta;

type Story = StoryObj<typeof EventManager>;

export const Mes: Story = {
  args: { events: demoEvents, defaultView: "month" },
};

export const Semana: Story = {
  args: { events: demoEvents, defaultView: "week" },
};

export const Dia: Story = {
  args: { events: demoEvents, defaultView: "day" },
};

export const Lista: Story = {
  args: { events: demoEvents, defaultView: "list" },
};

export const Vazio: Story = {
  args: { events: [], defaultView: "list" },
};
