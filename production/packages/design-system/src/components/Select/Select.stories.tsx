import type { Meta, StoryObj } from "@storybook/react-vite";
import { Select } from "./Select";
import { Field } from "../Input/Field";

const meta: Meta<typeof Select> = {
  title: "Fundação/Select",
  component: Select,
};

export default meta;

type Story = StoryObj<typeof Select>;

const etapas = [
  { value: "qualificacao", label: "Qualificação" },
  { value: "negociacao", label: "Negociação" },
  { value: "aprovacao", label: "Aprovação" },
];

export const Padrao: Story = {
  render: () => (
    <Field label="Etapa" htmlFor="ds-etapa">
      <Select id="ds-etapa" options={etapas} defaultValue="negociacao" aria-label="Etapa" />
    </Field>
  ),
};

export const ComPlaceholder: Story = {
  render: () => (
    <Field label="Etapa" htmlFor="ds-etapa-vazio">
      <Select
        id="ds-etapa-vazio"
        options={etapas}
        placeholder="Selecione a etapa"
        aria-label="Etapa"
      />
    </Field>
  ),
};
