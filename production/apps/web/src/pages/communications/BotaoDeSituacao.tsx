import { Button } from "./ui.js";

/** Resolver ou reabrir a conversa (`PATCH /communications/:id`). */
export function BotaoDeSituacao({
  status,
  podeEscrever,
  onClick,
}: {
  status: string;
  podeEscrever: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="secondary"
      className="px-2.5 py-1 type-button-sm"
      disabled={!podeEscrever}
      title={podeEscrever ? undefined : "Seu perfil de acesso não escreve em comunicações"}
      onClick={onClick}
    >
      {status === "resolvida" ? "Reabrir" : "Resolver"}
    </Button>
  );
}
