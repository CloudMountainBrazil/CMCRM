import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  LayoutDashboard,
  Users,
  Target,
  Activity,
  MessageSquare,
  FileText,
  Package,
  Sparkles,
  History,
} from "lucide-react";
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

const empresa360DockTabs = [
  { value: "visao-geral", label: "Visão geral", icon: <LayoutDashboard /> },
  { value: "pessoas", label: "Pessoas", icon: <Users /> },
  { value: "oportunidades", label: "Oportunidades", icon: <Target /> },
  { value: "atividades", label: "Atividades", icon: <Activity /> },
  { value: "comunicacoes", label: "Comunicações", icon: <MessageSquare /> },
  { value: "documentos", label: "Documentos", icon: <FileText /> },
  { value: "produtos", label: "Produtos", icon: <Package /> },
  { value: "inteligencia", label: "Inteligência", icon: <Sparkles /> },
  { value: "historico", label: "Histórico", icon: <History /> },
].map(({ value, label, icon }) => ({
  value,
  label,
  icon,
  content: <p className="text-text-soft">Conteúdo de exemplo da aba “{label}”.</p>,
}));

/*
 * Fase 11+++ (magicui.design Dock, código real colado pelo proprietário do
 * produto) — mesma mecânica de magnificação por distância do cursor,
 * ícone+texto sempre visíveis (decisão do usuário: "ícones e texto,
 * proporcional pequeno" — não o tooltip-on-hover do Dock original).
 */
export const Empresa360Dock: Story = {
  args: {
    items: empresa360DockTabs,
    ariaLabel: "Abas da Empresa 360",
    variant: "dock",
  },
};
