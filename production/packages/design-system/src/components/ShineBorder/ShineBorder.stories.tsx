import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import { ShineBorder } from "./ShineBorder";

const meta: Meta<typeof ShineBorder> = {
  title: "Fundação/ShineBorder",
  component: ShineBorder,
};

export default meta;

type Story = StoryObj<typeof ShineBorder>;

function Card({ children }: { children: ReactNode }) {
  return (
    <div className="relative w-64 overflow-hidden rounded-ds border border-border bg-surface p-4 shadow-ds-card">
      {children}
    </div>
  );
}

export const Colorida: Story = {
  render: () => (
    <Card>
      <ShineBorder shineColor={["#A07CFE", "#FE8FB5", "#FFBE7B"]} />
      <p className="font-sans text-xs text-text">Etapa aberta do pipeline</p>
    </Card>
  ),
};

export const Ganha: Story = {
  render: () => (
    <Card>
      <ShineBorder shineColor="var(--success)" />
      <p className="font-sans text-xs text-text">Oportunidade ganha</p>
    </Card>
  ),
};

export const Perdida: Story = {
  render: () => (
    <Card>
      <ShineBorder shineColor="var(--danger)" />
      <p className="font-sans text-xs text-text">Oportunidade perdida</p>
    </Card>
  ),
};
