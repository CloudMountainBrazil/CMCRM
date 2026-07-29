import { Button, Dialog, DialogClose } from "design-system";
import type { Company } from "mock-data";

export interface ConvertLeadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  company?: Company;
  onConfirm: () => void;
}

/*
 * Confirmação explícita antes de converter o lead (Roteiro C, doc 05 §10:
 * "nenhum compromisso indevido"). Sem esta confirmação, nada muda — a
 * conversão só acontece com um clique deliberado aqui, nunca como efeito
 * colateral de associar a conversa.
 */
export function ConvertLeadDialog({ open, onOpenChange, company, onConfirm }: ConvertLeadDialogProps) {
  return (
    <Dialog
      trigger={<span />}
      open={open}
      onOpenChange={onOpenChange}
      title="Converter lead"
      description={
        company
          ? `Isso cria uma nova oportunidade vinculada a ${company.name} e marca este lead como qualificado. Nada é enviado ao cliente automaticamente.`
          : "Associe uma empresa antes de converter este lead."
      }
    >
      <div className="mt-1 flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">Cancelar</Button>
        </DialogClose>
        <Button variant="primary" onClick={onConfirm} disabled={!company}>
          Converter
        </Button>
      </div>
    </Dialog>
  );
}
