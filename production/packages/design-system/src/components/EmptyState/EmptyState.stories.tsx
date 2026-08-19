import type { Meta, StoryObj } from "@storybook/react-vite";
import { EmptyState } from "./EmptyState";
import { Button } from "../Button/Button";

const meta: Meta<typeof EmptyState> = {
  title: "Fundação/EmptyState",
  component: EmptyState,
};

export default meta;

type Story = StoryObj<typeof EmptyState>;

export const Padrao: Story = {
  args: {
    title: "Nenhuma oportunidade sem próxima ação",
    description:
      "Todas as oportunidades da sua equipe têm uma próxima ação definida. Bom trabalho — nada pendente aqui hoje.",
  },
};

export const ComAcao: Story = {
  args: {
    title: "Nenhuma integração conectada",
    description:
      "Conecte o CRM aos canais de comunicação da equipe para começar a receber conversas.",
    action: <Button variant="secondary">Conectar integração</Button>,
  },
};
