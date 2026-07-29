import type { Meta, StoryObj } from "@storybook/react-vite";
import { SidePanel } from "./SidePanel";
import { Button } from "../Button/Button";

const meta: Meta<typeof SidePanel> = {
  title: "Fundação/SidePanel",
  component: SidePanel,
};

export default meta;

type Story = StoryObj<typeof SidePanel>;

export const Empresa: Story = {
  render: () => (
    <SidePanel>
      <SidePanel.Header
        title="Atlas Engenharia"
        subtitle="Cliente estratégico · Infraestrutura"
        action={
          <Button variant="ghost" className="h-[26px] px-2">
            Abrir
          </Button>
        }
      />
      <SidePanel.Section>
        <SidePanel.KeyValue label="Responsável" value="Álvaro Sakae" />
        <SidePanel.KeyValue label="Grupo" value="Atlas Holding" />
        <SidePanel.KeyValue label="Última interação" value="há 2 dias" />
      </SidePanel.Section>
      <SidePanel.Section>
        <SidePanel.AIInsight>
          Relacionamento ativo, 3 oportunidades abertas, risco: compras ainda não envolvida.
        </SidePanel.AIInsight>
      </SidePanel.Section>
      <SidePanel.Actions>
        <Button variant="secondary">Criar tarefa</Button>
        <Button variant="secondary">Registrar nota</Button>
      </SidePanel.Actions>
    </SidePanel>
  ),
};
