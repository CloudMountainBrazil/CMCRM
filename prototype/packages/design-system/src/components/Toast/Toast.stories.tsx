import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Toast, ToastProvider } from "./Toast";
import { Button } from "../Button/Button";

const meta: Meta<typeof Toast> = {
  title: "Fundação/Toast",
  component: Toast,
};

export default meta;

type Story = StoryObj<typeof Toast>;

function ToastDemo() {
  const [open, setOpen] = useState(true);
  return (
    <ToastProvider>
      <div className="flex flex-col items-start gap-3">
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Reenviar toast
        </Button>
        <Toast open={open} onOpenChange={setOpen} message="Proposta enviada para Carlos Mendes." />
      </div>
    </ToastProvider>
  );
}

export const Padrao: Story = {
  render: () => <ToastDemo />,
};
