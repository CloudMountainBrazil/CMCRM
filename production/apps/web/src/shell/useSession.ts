import { mensagemDeCarregamento } from "../shared/mensagens.js";
import { useEffect, useState } from "react";
import { apiGet } from "../api/client.js";
import { listApprovals } from "../api/approvals.js";
import { listCommunications } from "../api/communications.js";
import { listLeads } from "../api/leads.js";
import { getMyOrganization } from "../api/organizations.js";
import { getIntegrationCatalog } from "../api/integrations.js";

export interface ShellUser {
  id: string;
  name: string;
  email: string;
  role: "org_admin" | "member";
  /** Fase 12 ampliada (11/08/2026): preenchido pelo próprio usuário em "Minha conta", usado na assinatura de e-mail padrão. */
  phone: string | null;
  jobTitle: string | null;
}

export interface ShellOrganization {
  id: string;
  name: string;
  slug: string;
  /** Fase 12 ampliada (11/08/2026): modelo de assinatura de e-mail padrão (migration 0034). */
  emailSignatureTemplate: string | null;
  /**
   * Fase 3 do doc 14 (escopo 6 / auditoria A6): limite de upload da organização, em bytes. Era
   * `10 * 1024 * 1024` cravado em `main.ts` e invisível para a tela — o usuário só descobria o
   * limite quando o envio falhava. Agora o `FileDropzone` recusa antes de gastar rede e mostra o
   * número real desta organização.
   */
  uploadMaxBytes: number;
}

export interface NavCounts {
  communications: number;
  approvals: number;
  leads: number;
  messages: number;
}

export interface ShellData {
  organization: ShellOrganization | null;
  user: ShellUser | null;
  navCounts: NavCounts;
  /** Fase 11.4 Parte C: sinal real (não mock) de que a organização tem WhatsApp Cloud API wireado — `organization.whatsappPhoneNumberId` já existe no backend desde a Fase 5, só não estava exposto no frontend. Gate condicional do item de nav "Mensagens" (mesmo padrão de `requiresManageTeam` já usado para "Administração"). */
  whatsappConfigured: boolean;
  /**
   * Fase 3 do doc 14 (escopo 4, D21) — integração Pre-Sales habilitada. Gate de Produtos e
   * Propostas no menu e nas rotas, mesmo mecanismo de `whatsappConfigured`.
   */
  presalesConfigured: boolean;
  loading: boolean;
  /**
   * Fase 8 do doc 19: o carregamento do shell **falhou**. É diferente de `loading` (ainda não
   * voltou) e de tudo estar vazio (voltou sem dado): aqui ninguém sabe o que existe, e quem
   * consome precisa poder dizer isso em vez de mostrar um esqueleto eterno ou um contador
   * zerado que parece dado real.
   */
  indisponivel: boolean;
  /**
   * A frase que explica a indisponibilidade. Não basta saber QUE falhou: um 403 aqui significa
   * que a pessoa não tem acesso, e dizer "não foi possível carregar" nesse caso é chamar de
   * falha o que é o recorte de permissão funcionando.
   */
  motivoDaIndisponibilidade: string | null;
}

interface SessionResponse {
  organization: { id: string; name: string; slug: string } | null;
  user: {
    id: string;
    email: string;
    name: string;
    role: "org_admin" | "member";
    status: string;
    phone: string | null;
    jobTitle: string | null;
  } | null;
}

const EMPTY_COUNTS: NavCounts = { communications: 0, approvals: 0, leads: 0, messages: 0 };

/**
 * Dados de sessão/organização/contadores de nav do App Shell real (Fase 0 do plano de
 * fidelidade de interface, `docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md`) — adaptado
 * de `prototype/apps/web/src/shell/useSession.ts`: troca os endpoints mock
 * (`/api/organization`, `/api/users/me`, `/api/communications`, `/api/approvals`,
 * `/api/leads`) pelos endpoints reais já existentes (`GET /session`,
 * `GET /organizations/me`, `listCommunications`/`listApprovals`/`listLeads`), e remove o
 * conceito de troca de organização simulada — produção não tem multi-org por sessão.
 *
 * Contador de comunicações usa o status real `"aguardando_humano"` (equivalente real de
 * "precisa de atenção humana" do protótipo, que usava o status mock `"novo"`, inexistente
 * em produção). Contador de leads conta todos os leads, mesmo comportamento do protótipo
 * (não filtra por status "novo").
 *
 * Não existe `session.permissions.canManageTeam` em produção — o `Sidebar` decide exibir
 * "Administração" a partir de `user.role === "org_admin"` diretamente.
 */
export function useShellData(): ShellData {
  const [data, setData] = useState<
    Omit<ShellData, "loading" | "indisponivel" | "motivoDaIndisponibilidade">
  >({
    organization: null,
    user: null,
    navCounts: EMPTY_COUNTS,
    whatsappConfigured: false,
    presalesConfigured: false,
  });
  const [motivoDaIndisponibilidade, setMotivo] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiGet<SessionResponse>("/session"),
      getMyOrganization(),
      listCommunications({ status: "aguardando_humano" }),
      listApprovals(),
      listLeads(),
      /**
       * Fase 3 do doc 14 (escopo 3/4): o catálogo de integrações é a fonte única dos gates de
       * navegação. `whatsappConfigured` passa a vir daqui em vez de ser deduzido de
       * `organization.whatsappPhoneNumberId` no frontend — quem decide o que conta como
       * "configurado" é o backend (para o WhatsApp, ter `phone_number_id`, sem o qual o webhook
       * não resolve o tenant), e duplicar essa regra na tela é como ela sai de sincronia.
       */
      getIntegrationCatalog(),
    ])
      .then(([session, organization, communications, approvals, leads, catalog]) => {
        if (cancelled) return;
        setData({
          organization: {
            id: organization.id,
            name: organization.name,
            slug: organization.slug,
            emailSignatureTemplate: organization.emailSignatureTemplate,
            uploadMaxBytes: organization.uploadMaxBytes,
          },
          user: session.user
            ? {
                id: session.user.id,
                name: session.user.name,
                email: session.user.email,
                role: session.user.role,
                phone: session.user.phone,
                jobTitle: session.user.jobTitle,
              }
            : null,
          navCounts: {
            communications: communications.length,
            approvals: approvals.filter((item) => item.status === "pendente").length,
            leads: leads.length,
            messages: communications.filter((item) => item.channel === "whatsapp").length,
          },
          whatsappConfigured: catalog.unlocked.messages,
          presalesConfigured: catalog.unlocked.productsProposals,
        });
      })
      .catch((erro: unknown) => {
        /*
         * `setState` dentro de `.catch()` não é `setState` síncrono no corpo do efeito — a regra
         * `react-hooks/set-state-in-effect` não o flagra, e é o mesmo motivo pelo qual
         * `useAsyncData` escreve o resultado dentro do `.then()` (ver o cabeçalho daquele arquivo).
         */
        if (!cancelled) setMotivo(mensagemDeCarregamento(erro, "os dados da organização"));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return {
    ...data,
    loading: data.organization === null && motivoDaIndisponibilidade === null,
    indisponivel: motivoDaIndisponibilidade !== null,
    motivoDaIndisponibilidade,
  };
}
