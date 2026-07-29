import type { Meta, StoryObj } from "@storybook/react-vite";
import { Tabs } from "./Tabs";

const meta: Meta<typeof Tabs> = {
  title: "Fundação/Tabs",
  component: Tabs,
};

export default meta;

type Story = StoryObj<typeof Tabs>;

const empresa360Tabs = [
  { value: "visao-geral", label: "Visão geral" },
  { value: "pessoas", label: "Pessoas" },
  { value: "oportunidades", label: "Oportunidades" },
  { value: "atividades", label: "Atividades" },
  { value: "comunicacoes", label: "Comunicações" },
  { value: "documentos", label: "Documentos" },
  { value: "inteligencia", label: "Inteligência" },
  { value: "historico", label: "Histórico" },
].map(({ value, label }) => ({
  value,
  label,
  content: <p className="text-text-soft">Conteúdo de exemplo da aba “{label}”.</p>,
}));

export const Empresa360: Story = {
  args: {
    items: empresa360Tabs,
    ariaLabel: "Abas da Empresa 360",
  },
};
