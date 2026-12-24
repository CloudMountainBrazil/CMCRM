import { useNavigate } from "@tanstack/react-router";
import { CreateNoteDialog } from "../pages/activities/CreateNoteDialog.js";
import { CreateCompanyDialog } from "../pages/companies/CreateCompanyDialog.js";
import { CreateOpportunityDialog } from "../pages/opportunities/CreateOpportunityDialog.js";
import { CreateTaskDialog } from "../pages/tasks/CreateTaskDialog.js";
import { avisarRegistroCriado } from "../shared/registroCriado.js";

export const CREATE_ITEMS = ["Empresa", "Oportunidade", "Tarefa", "Nota"] as const;
export type ItemDeCriacao = (typeof CREATE_ITEMS)[number];

export interface CriarPelaBarraProps {
  item: ItemDeCriacao | null;
  onFechar: () => void;
}

/**
 * O formulário de cada item do menu "Criar": o mesmo diálogo da tela de cada registro, aberto
 * pela barra. Depois de salvar, leva ao que foi criado.
 */
export function CriarPelaBarra({ item, onFechar }: CriarPelaBarraProps) {
  const navigate = useNavigate();
  const controle = {
    aberto: true,
    aoMudarAbertura: (aberto: boolean) => {
      if (!aberto) onFechar();
    },
  };

  switch (item) {
    case "Empresa":
      return (
        <CreateCompanyDialog
          {...controle}
          onCreated={(company) =>
            void navigate({ to: "/app/companies/$companyId", params: { companyId: company.id } })
          }
        />
      );
    case "Oportunidade":
      return (
        <CreateOpportunityDialog
          {...controle}
          onCreated={(opportunity) =>
            void navigate({
              to: "/app/opportunities/$opportunityId",
              params: { opportunityId: opportunity.id },
            })
          }
        />
      );
    case "Tarefa":
      return (
        <CreateTaskDialog
          {...controle}
          onCreated={() => {
            avisarRegistroCriado("tarefa");
            void navigate({ to: "/app/tasks" });
          }}
        />
      );
    case "Nota":
      return (
        <CreateNoteDialog
          onFechar={onFechar}
          onCreated={(companyId) => {
            onFechar();
            avisarRegistroCriado("atividade");
            void navigate({ to: "/app/companies/$companyId", params: { companyId } });
          }}
        />
      );
    default:
      return null;
  }
}
