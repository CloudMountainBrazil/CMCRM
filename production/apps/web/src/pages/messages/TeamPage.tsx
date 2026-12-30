import { useNavigate, useSearch } from "@tanstack/react-router";
import { useShellData } from "../../shell/useSession.js";
import { MessagesPage } from "./MessagesPage.js";
import { TeamInboxView } from "./TeamInboxView.js";
import { action, control } from "./team-ui.js";
import { PAGE_FRAME, SkeletonStack } from "./ui.js";

/**
 * Mensagens: conversas da equipe e, com o pré-vendas pareado, a mensagem técnica por
 * oportunidade com o CMPCP. As duas convivem, cada uma com o próprio nome. Com pareamento, a tela
 * abre no CMPCP, como antes; o aviso de mensagem da equipe leva a `?aba=equipe`.
 */
export function TeamPage() {
  const { presalesConfigured, loading } = useShellData();
  const { aba } = useSearch({ strict: false });
  const navigate = useNavigate();
  if (loading) {
    return (
      <div className={PAGE_FRAME}>
        <SkeletonStack widths={["30%", "70%"]} />
      </div>
    );
  }
  const tecnica = presalesConfigured && aba !== "equipe";
  const abrir = (next: "equipe" | "cmpcp") =>
    void navigate({ to: "/app/messages", search: { aba: next } });
  const tabs = presalesConfigured && (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Origem das mensagens">
      <button
        type="button"
        aria-pressed={!tecnica}
        className={tecnica ? control : action}
        onClick={() => abrir("equipe")}
      >
        Equipe
      </button>
      <button
        type="button"
        aria-pressed={tecnica}
        className={tecnica ? action : control}
        onClick={() => abrir("cmpcp")}
      >
        Pré-vendas · CMPCP
      </button>
    </div>
  );
  if (tecnica) {
    return (
      <>
        <div className="px-4 pt-6 lg:px-6">{tabs}</div>
        <MessagesPage />
      </>
    );
  }
  return (
    <div className={PAGE_FRAME}>
      {tabs}
      <TeamInboxView />
    </div>
  );
}
