import type { Meta, StoryObj } from "@storybook/react-vite";
import { Placeholder } from "./Placeholder";

const meta: Meta<typeof Placeholder> = {
  title: "Fase 0/Placeholder",
  component: Placeholder,
};

export default meta;

type Story = StoryObj<typeof Placeholder>;

export const Default: Story = {
  args: {
    label: "Design system — Fase 0 (bootstrap). Tokens e primitivas chegam na Fase 1.",
  },
};
