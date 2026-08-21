import type { Meta, StoryObj } from "@storybook/react-vite";
import { Field } from "../Input/Field";
import { Textarea } from "./Textarea";

const meta: Meta<typeof Textarea> = {
  title: "Fundação/Textarea",
  component: Textarea,
};

export default meta;

type Story = StoryObj<typeof Textarea>;

export const Padrao: Story = {
  render: () => (
    <Field label="Descrição" htmlFor="ds-descricao" help="Visível para os convidados do evento">
      <Textarea id="ds-descricao" defaultValue="Alinhamento semanal do time de engenharia." />
    </Field>
  ),
};

export const ComErro: Story = {
  render: () => (
    <Field label="Descrição" htmlFor="ds-descricao-erro" help="Descrição é obrigatória" error>
      <Textarea id="ds-descricao-erro" error />
    </Field>
  ),
};
