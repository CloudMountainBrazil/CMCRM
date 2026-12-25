import { mensagemDeCarregamento } from "../shared/mensagens.js";
import { useContext, useEffect, useState } from "react";
import { SessaoResolvidaContext, ShellDataContext } from "./ShellDataContext.js";
import { aoGravar, apiGet } from "../api/client.js";
import { countPendingApprovals } from "../api/approvals.js";
import { listCommunications } from "../api/communications.js";
import { listLeads } from "../api/leads.js";
import { getMyOrganization } from "../api/organizations.js";
import { getIntegrationCatalog } from "../api/integrations.js";
import { listOpportunityMessageThreads } from "../api/opportunity-messaging.js";

export interface ShellUser {
  id: string;
  name: string;
  email: string;
  role: "org_admin" | "member";
  /** Fase 12 ampliada (11/08/2026): preenchido pelo próprio usuário em "Minha conta", usado na assinatura de e-mail padrão. */
  phone: string | null;
  jobTitle: string | null;
  /**
   * CMCRM-018 (QA F2, U-CRMA-18): capacidades REAIS do usuário logado, as mesmas que
   * `capability.ts` confere no servidor — `org_admin` recebe o catálogo inteiro (papel
   * estrutural), qualquer outro recebe as do próprio perfil (`[]` sem perfil atribuído). Usar
   * `temCapacidade()` abaixo em vez de ler este array direto: ele já cobre o caso `org_admin`
   * sem repetir a condição em cada tela.
   */
  capabilities: string[];
  /**
   * CRM-F (G-02): slug do perfil de acesso (`null` sem perfil, ou ausente em servidor antigo).
   * Existe porque a fila de oportunidades sem dono é liberada POR PERFIL no servidor, não por
   * capacidade — ver `podeAtribuirSemDono`.
   */
  profileSlug?: string | null;
}

/**
 * Único ponto de decisão "este usuário PODE fazer X" no front — espelha exatamente a regra de
 * `hasCapability`/`assertCapability` no servidor (`org_admin` sempre passa, mesmo sem a chave
 * na lista). Usar isto em vez de `user.capabilities.includes(...)` direto evita que uma tela
 * nova esqueça o caso `org_admin` e o reative sem querer (achado da revisão de segurança:
 * "esconder ação de quem PODE usar").
 */
export function temCapacidade(user: ShellUser | null, capability: string): boolean {
  if (!user) return false;
  if (user.role === "org_admin") return true;
  return user.capabilities.includes(capability);
}

/**
 * Espelha `OpportunitiesService.perfilPodeAtribuir` (a fila "Sem dono"): administrador,
 * Executivo, Gestor ou Diretor Comercial (o Diretor entra no CRM-L13, para trocar dono). O
 * servidor decide por slug, então o front decide pelo mesmo critério e
 * nem monta a chamada que vai falhar (G-02: zero erro de console para perfil sem acesso).
 */
export function podeAtribuirSemDono(user: ShellUser | null): boolean {
  if (!user) return false;
  if (user.role === "org_admin") return true;
  return (
    user.profileSlug === "executivo-comercial" ||
    user.profileSlug === "gestor-comercial" ||
    user.profileSlug === "diretor-comercial"
  );
}

/**
 * Trocar o responsável de um negócio (mesma regra de `assignOwner` no servidor): quem atribui na
 * fila "Sem responsável" troca; o Executivo, só o que é dele ou o que está sem ninguém.
 */
export function podeTrocarResponsavel(
  user: ShellUser | null,
  negocio: { ownerUserId: string | null },
): boolean {
  if (!user || !podeAtribuirSemDono(user)) return false;
  if (user.role === "org_admin" || user.profileSlug !== "executivo-comercial") return true;
  return negocio.ownerUserId === null || negocio.ownerUserId === user.id;
}

/**
 * Espelha `SalesTargetsService.seesAllTargets`: Administrador, Gestor e Diretor leem TODAS as
 * metas; Executivo, Pré-vendas e Visualizador leem só a PRÓPRIA (decisão do dono, catálogo §10).
 * Serve ao texto da tela de Metas, que fala "da organização" só para quem de fato vê a organização.
 */
export function veTodasAsMetas(user: ShellUser | null): boolean {
  if (!user) return false;
  if (user.role === "org_admin") return true;
  return user.profileSlug === "gestor-comercial" || user.profileSlug === "diretor-comercial";
}

/**
 * CRM-RES-B (R2): quem arquiva proposta — Administrador, Gestor e Diretor Comercial (espelha
 * `ProposalsService.archive`). O Executivo não vê o botão; o servidor responde 403 de qualquer forma.
 */
export function podeArquivarProposta(user: ShellUser | null): boolean {
  return veTodasAsMetas(user);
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
  /**
   * Fase 3 do doc 14 (escopo 4, D21) — integração Pre-Sales habilitada. Gate de Propostas no
   * menu e nas rotas — e, desde a remoção da integração WhatsApp Cloud API (F5), também de
   * "Mensagens" (que usava `whatsappConfigured`, removido): as duas chaves do catálogo
   * (`unlocked.messages`/`unlocked.proposals`) espelham o mesmo valor em
   * `integration-catalog.service.ts`.
   */
  presalesConfigured: boolean;
  /**
   * F5 do CMIaM — URL da administração do CMIaM, decidida pelo SERVIDOR (`GET /session`): só vem
   * preenchida para `org_admin` com a integração em `managed`. `null` em qualquer outro caso.
   */
  cmiamAdminUrl: string | null;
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
  cmiamAdminUrl?: string | null;
  organization: { id: string; name: string; slug: string } | null;
  user: {
    id: string;
    email: string;
    name: string;
    role: "org_admin" | "member";
    status: string;
    phone: string | null;
    jobTitle: string | null;
    capabilities: string[];
    profileSlug?: string | null;
  } | null;
}

function paraShellUser(user: NonNullable<SessionResponse["user"]>): ShellUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    phone: user.phone,
    jobTitle: user.jobTitle,
    capabilities: user.capabilities,
    profileSlug: user.profileSlug ?? null,
  };
}

export interface UsuarioDaSessao {
  user: ShellUser | null;
  /** Não nulo = identidade no CMIaM (modo gerido). */
  cmiamAdminUrl?: string | null;
  loading: boolean;
  /** A sessão não carregou (rede, 5xx): ninguém sabe o que o perfil pode — não é "sem permissão". */
  erro: string | null;
}

/**
 * CRM-F (G-01/G-02) — SÓ o usuário da sessão (`GET /session`), para as guardas de rota decidirem
 * antes de montar a página. `useShellData` busca mais seis recursos; uma guarda que o chamasse
 * faria, em cada abertura de tela, as mesmas chamadas que a casca já fez.
 */
export function useUsuarioDaSessao(): UsuarioDaSessao {
  const [estado, setEstado] = useState<UsuarioDaSessao>({ user: null, loading: true, erro: null });
  useEffect(() => {
    let cancelado = false;
    apiGet<SessionResponse>("/session")
      .then((session) => {
        if (!cancelado)
          setEstado({
            user: session.user ? paraShellUser(session.user) : null,
            cmiamAdminUrl: session.cmiamAdminUrl ?? null,
            loading: false,
            erro: null,
          });
      })
      .catch((erro: unknown) => {
        if (!cancelado)
          setEstado({
            user: null,
            loading: false,
            erro: mensagemDeCarregamento(erro, "a sua sessão"),
          });
      });
    return () => {
      cancelado = true;
    };
  }, []);
  return estado;
}

/** Releitura sem mudança mantém a referência: formulário aberto não é reposto à toa. */
function seIgual<T>(anterior: T, novo: T): T {
  return JSON.stringify(anterior) === JSON.stringify(novo) ? anterior : novo;
}

const EMPTY_COUNTS: NavCounts = { communications: 0, approvals: 0, leads: 0, messages: 0 };

/**
 * Dados de sessão/organização/contadores de nav do App Shell real (Fase 0 do plano de
 * fidelidade de interface, `docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md`) — adaptado
 * de `a tela navegável de validação do Gate E/src/shell/useSession.ts`: troca os endpoints mock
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
 * Não existe `session.permissions.canManageTeam` em produção — a antiga `Sidebar` decidia exibir
 * "Administração" a partir de `user.role === "org_admin"` diretamente.
 */
export function useShellData(): ShellData {
  // CRM-ADM: dentro de um ancestral que já buscou (ver `ShellDataContext`), só lê — não busca.
  const compartilhado = useContext(ShellDataContext);
  // O que a guarda de rota já resolveu vale desde o primeiro quadro: sem isto a tela nascia como
  // "sem permissão" e "conta local" e trocava de botões quando as sete chamadas voltavam.
  const resolvida = useContext(SessaoResolvidaContext);
  const [data, setData] = useState<
    Omit<ShellData, "loading" | "indisponivel" | "motivoDaIndisponibilidade">
  >({
    organization: null,
    user: null,
    navCounts: EMPTY_COUNTS,
    presalesConfigured: false,
    cmiamAdminUrl: null,
  });
  const [motivoDaIndisponibilidade, setMotivo] = useState<string | null>(null);
  // As telas leem a casca em vez de buscar de novo; quem grava faz a casca reler.
  const [gravacoes, setGravacoes] = useState(0);
  useEffect(() => {
    if (compartilhado) return;
    return aoGravar(() => setGravacoes((n) => n + 1));
  }, [compartilhado]);

  useEffect(() => {
    if (compartilhado) return;
    let cancelled = false;
    Promise.all([
      apiGet<SessionResponse>("/session"),
      getMyOrganization(),
      listCommunications({ status: "aguardando_humano" }),
      countPendingApprovals(),
      listLeads(),
      /**
       * Fase 3 do doc 14 (escopo 3/4): o catálogo de integrações é a fonte única dos gates de
       * navegação — `presalesConfigured` decide "Propostas" e, desde a remoção da integração
       * WhatsApp Cloud API (F5), também "Mensagens" (`unlocked.messages`/`unlocked.proposals`
       * espelhados no backend).
       */
      getIntegrationCatalog(),
      // F5 (mensageria interna Comercial↔PreSales) — o contador do item de nav "Mensagens"
      // passou a ser "quantas threads aguardam resposta do Comercial", mesmo recorte de
      // visibilidade de `listPendingForToday` (Meu Dia), em vez de contar comunicações de
      // canal "whatsapp" (integração descontinuada).
      listOpportunityMessageThreads(),
    ])
      .then(([session, organization, communications, approvals, leads, catalog, threads]) => {
        if (cancelled) return;
        setData((anterior) => ({
          organization: seIgual(anterior.organization, {
            id: organization.id,
            name: organization.name,
            slug: organization.slug,
            emailSignatureTemplate: organization.emailSignatureTemplate,
            uploadMaxBytes: organization.uploadMaxBytes,
          }),
          user: seIgual(
            anterior.user,
            session.user
              ? {
                  id: session.user.id,
                  name: session.user.name,
                  email: session.user.email,
                  role: session.user.role,
                  phone: session.user.phone,
                  jobTitle: session.user.jobTitle,
                  capabilities: session.user.capabilities,
                  profileSlug: session.user.profileSlug ?? null,
                }
              : null,
          ),
          navCounts: {
            communications: communications.length,
            approvals: approvals.count,
            leads: leads.length,
            messages: threads.filter((thread) => thread.awaitingComercialResponse).length,
          },
          presalesConfigured: catalog.unlocked.proposals,
          cmiamAdminUrl: session.cmiamAdminUrl ?? null,
        }));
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
  }, [compartilhado, gravacoes]);

  if (compartilhado) return compartilhado;
  return {
    ...data,
    ...(data.organization === null && resolvida
      ? { user: resolvida.user, cmiamAdminUrl: resolvida.cmiamAdminUrl }
      : {}),
    loading: data.organization === null && motivoDaIndisponibilidade === null,
    indisponivel: motivoDaIndisponibilidade !== null,
    motivoDaIndisponibilidade,
  };
}
