import type { Meta, StoryObj } from "@storybook/react-vite";
import { Label } from "./Label";
import { Input } from "../Input/Input";

const meta: Meta<typeof Label> = {
  title: "Fundação/Label",
  component: Label,
};

export default meta;
type Story = StoryObj<typeof Label>;

export const Padrao: Story = {
  args: {
    htmlFor: "exemplo",
    children: "Título",
  },
};

export const AssociadoAUmInput: Story = {
  render: () => (
    <div className="flex max-w-80 flex-col gap-1.5">
      <Label htmlFor="titulo-evento">Título</Label>
      <Input id="titulo-evento" placeholder="Nome do evento" />
    </div>
  ),
};
