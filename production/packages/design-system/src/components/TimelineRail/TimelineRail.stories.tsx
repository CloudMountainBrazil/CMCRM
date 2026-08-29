import type { Meta, StoryObj } from "@storybook/react-vite";
import { TimelineRail, type TimelineItem } from "./TimelineRail";

/*
 * Fase 14 do plano `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — casos de uso
 * cobrem o cenário real que motivou a adaptação (`FaseBar` da aba PreSales, `PresalesPanel.tsx`):
 * itens 100% decorativos (sem `href`/`onClick`), com um subconjunto "já percorrido" (`active`).
 */

const meta: Meta<typeof TimelineRail> = {
  title: "Components/TimelineRail",
  component: TimelineRail,
};
export default meta;

type Story = StoryObj<typeof TimelineRail>;

const marcosDaDemanda: TimelineItem[] = [
  { caption: "Assumida", active: true },
  { caption: "Análise técnica iniciada", active: true },
  { caption: "Precificação pronta", active: true },
];

export const MarcosDaDemanda: Story = {
  args: {
    items: marcosDaDemanda,
    size: "sm",
    gapClassName: "gap-10",
  },
};

export const SemNenhumMarcoAtivo: Story = {
  args: {
    items: [
      { caption: "Assumida" },
      { caption: "Análise técnica iniciada" },
      { caption: "Precificação pronta" },
    ],
    size: "sm",
    gapClassName: "gap-10",
  },
};

export const TrilhoParcial: Story = {
  args: {
    items: [
      { caption: "Assumida", active: true },
      { caption: "Análise técnica iniciada", active: true },
      { caption: "Precificação pronta" },
      { caption: "Enviada ao cliente" },
    ],
    size: "sm",
    gapClassName: "gap-10",
  },
};

export const CincoEtapasComLabelRotacionado: Story = {
  args: {
    items: [
      { label: "Recebida", caption: "09:12", active: true },
      { label: "Assumida", caption: "09:20", active: true },
      { label: "Em análise", caption: "10:05", active: true },
      { label: "Precificada", caption: "14:40" },
      { label: "Enviada", caption: "—" },
    ],
    size: "md",
  },
};

/** Uso interativo (fora do escopo da Fase 14, mas suportado pelo componente): marcador vira link. */
export const ComNavegacaoReal: Story = {
  args: {
    items: [
      { label: "Design", caption: "Semana 1", active: true, href: "#design" },
      { label: "Dev", caption: "Semana 2", active: true, href: "#dev" },
      { label: "Teste", caption: "Semana 3", href: "#teste" },
      { label: "Lançamento", caption: "Semana 4", href: "#lancamento" },
    ],
  },
};
