import type { Meta, StoryObj } from "@storybook/react-vite";
import { Badge, Priority } from "./Badge";

const meta: Meta<typeof Badge> = {
  title: "Fundação/Badge & Priority",
  component: Badge,
};

export default meta;

type Story = StoryObj<typeof Badge>;

export const Status: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant="success">Ativo</Badge>
      <Badge variant="warning">Aguardando</Badge>
      <Badge variant="danger">Erro</Badge>
      <Badge variant="inactive">Pausado</Badge>
    </div>
  ),
};

export const Semantica: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant="success">Saudável</Badge>
      <Badge variant="warning">Atenção</Badge>
      <Badge variant="danger">Risco</Badge>
      <Badge variant="inactive">Inativo</Badge>
    </div>
  ),
};

export const Prioridades: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-4">
      <Priority level="alta" />
      <Priority level="media" />
      <Priority level="baixa" />
    </div>
  ),
};
