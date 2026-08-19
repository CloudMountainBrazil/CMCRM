import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "./Button";

const meta: Meta<typeof Button> = {
  title: "Fundação/Button",
  component: Button,
  args: {
    children: "Aprovar",
  },
};

export default meta;

type Story = StoryObj<typeof Button>;

export const Primary: Story = {
  args: { variant: "primary", children: "Aprovar" },
};

export const Secondary: Story = {
  args: { variant: "secondary", children: "Adiar" },
};

export const Ghost: Story = {
  args: { variant: "ghost", children: "Ver evidência" },
};

export const Danger: Story = {
  args: { variant: "danger", children: "Rejeitar" },
};

export const Disabled: Story = {
  args: { variant: "primary", children: "Enviando…", disabled: true },
};

export const TodasAsVariantes: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2.5">
      <Button variant="primary">Aprovar</Button>
      <Button variant="secondary">Adiar</Button>
      <Button variant="ghost">Ver evidência</Button>
      <Button variant="danger">Rejeitar</Button>
      <Button variant="primary" disabled>
        Enviando…
      </Button>
    </div>
  ),
};
