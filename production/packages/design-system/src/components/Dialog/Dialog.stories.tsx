import type { Meta, StoryObj } from "@storybook/react-vite";
import { Dialog, DialogClose } from "./Dialog";
import { Button } from "../Button/Button";

const meta: Meta<typeof Dialog> = {
  title: "Fundação/Dialog",
  component: Dialog,
};

export default meta;

type Story = StoryObj<typeof Dialog>;

export const PacoteDeAprovacao: Story = {
  render: () => (
    <Dialog
      trigger={<Button variant="primary">Abrir dialog de aprovação</Button>}
      title="Aprovar atualização da Atlas Engenharia?"
    >
      <table className="w-full font-sans text-xs">
        <tbody>
          <tr className="border-b border-border">
            <th scope="row" className="py-1.5 text-left font-normal text-text-soft">
              Fechamento
            </th>
            <td className="py-1.5">
              <span className="text-text-muted line-through">30/08/2026</span>
              {" → "}
              <span className="font-semibold text-success">15/09/2026</span>
            </td>
          </tr>
          <tr>
            <th scope="row" className="py-1.5 text-left font-normal text-text-soft">
              Risco
            </th>
            <td className="py-1.5">
              <span className="font-semibold text-success">Aprovação de compras</span>
            </td>
          </tr>
        </tbody>
      </table>
      <div className="flex flex-wrap gap-2.5">
        <DialogClose asChild>
          <Button variant="secondary">Rejeitar</Button>
        </DialogClose>
        <DialogClose asChild>
          <Button variant="primary">Aprovar</Button>
        </DialogClose>
      </div>
    </Dialog>
  ),
};
