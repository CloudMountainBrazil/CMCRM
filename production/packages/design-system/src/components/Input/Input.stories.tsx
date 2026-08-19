import type { Meta, StoryObj } from "@storybook/react-vite";
import { Input } from "./Input";
import { Field } from "./Field";

const meta: Meta<typeof Input> = {
  title: "Fundação/Input",
  component: Input,
};

export default meta;

type Story = StoryObj<typeof Input>;

export const Padrao: Story = {
  render: () => (
    <Field label="Nome da oportunidade" htmlFor="ds-nome" help="Visível para a equipe Enterprise">
      <Input id="ds-nome" type="text" defaultValue="Expansão Data Center" />
    </Field>
  ),
};

export const ComErro: Story = {
  render: () => (
    <Field label="Valor (R$)" htmlFor="ds-valor" help="Informe o valor para avançar de etapa" error>
      <Input id="ds-valor" type="text" error />
    </Field>
  ),
};

export const LinhaDeCampos: Story = {
  render: () => (
    <div className="flex flex-wrap gap-5">
      <Field
        label="Nome da oportunidade"
        htmlFor="ds-nome-2"
        help="Visível para a equipe Enterprise"
      >
        <Input id="ds-nome-2" type="text" defaultValue="Expansão Data Center" />
      </Field>
      <Field
        label="Valor (R$)"
        htmlFor="ds-valor-2"
        help="Informe o valor para avançar de etapa"
        error
      >
        <Input id="ds-valor-2" type="text" error />
      </Field>
    </div>
  ),
};
