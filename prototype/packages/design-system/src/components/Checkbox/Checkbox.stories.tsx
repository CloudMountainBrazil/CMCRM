import type { Meta, StoryObj } from "@storybook/react-vite";
import { Checkbox } from "./Checkbox";

const meta: Meta<typeof Checkbox> = {
  title: "Fundação/Checkbox",
  component: Checkbox,
};

export default meta;

type Story = StoryObj<typeof Checkbox>;

export const Desmarcado: Story = {
  render: () => <Checkbox id="ds-cb-desmarcado" defaultChecked={false} />,
};

export const Marcado: Story = {
  render: () => <Checkbox id="ds-cb-marcado" defaultChecked />,
};

export const Desabilitado: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <Checkbox id="ds-cb-disabled-off" disabled />
      <Checkbox id="ds-cb-disabled-on" disabled defaultChecked />
    </div>
  ),
};

export const ComRotulo: Story = {
  render: () => (
    <div className="flex items-center gap-2">
      <Checkbox id="ds-cb-rotulo" defaultChecked />
      <label htmlFor="ds-cb-rotulo" className="cursor-pointer font-sans text-xs text-text">
        Enviar e-mail de confirmação
      </label>
    </div>
  ),
};
