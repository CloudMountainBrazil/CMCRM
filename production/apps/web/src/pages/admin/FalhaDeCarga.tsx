import { Button } from "./ui.js";
import { InlineError } from "../../shared/InlineError.js";

/**
 * O que a tela mostra quando não conseguiu ler o que ia editar: o aviso e "Tentar de novo". Sem o
 * formulário, para ninguém salvar por cima do que não foi carregado.
 */
export function FalhaDeCarga({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <InlineError message={message} variant="banner" className="self-stretch" />
      <Button variant="secondary" onClick={onRetry}>
        Tentar de novo
      </Button>
    </div>
  );
}
