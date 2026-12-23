import { createContext } from "react";
import { temCapacidade, type ShellUser } from "../../shell/useSession.js";
import { GRUPOS, type AdminGroup, type AdminSection } from "./grupos.js";

/**
 * CRM-F (G-01) — quem vê cada seção da Administração. Única fonte do menu (`AppBar`,
 * `NavDrawer`), do menu lateral e das abas (`AdminLayout`) e da guarda de rota (`GuardaAdmin`).
 *
 * ## A regra é a do servidor, página a página
 *
 * Esconder uma seção que o perfil PODE usar é tão errado quanto mostrar a que ele não pode: cada
 * linha abaixo espelha o guard da API que a página chama para CARREGAR e para AGIR (o front só
 * decide o que o servidor já decidiu — nunca amplia). Levantado em 07/12/2026:
 *
 * - `org_admin` — o carregamento ou toda escrita da página passa por `OrgAdminGuard`
 *   (organização, saúde, subscrição, atualizações, usuários/equipes, integrações, regras
 *   comerciais, pipelines, campos personalizados, automações, conhecimento da IA, trilha geral,
 *   retenção). Páginas cuja LEITURA é aberta mas que só têm ação de administrador entram aqui:
 *   abrir uma tela inteira de formulários que o servidor recusa não é "ver", é tropeçar.
 * - `ai.governance` — `AiGovernanceGuard` em `/ai/agents`, `/ai/org-settings`, `/ai/autonomy/*`,
 *   `/ai-runs`, `/ai-memory` e `/billing/ai-usage`: skills, autonomia, consumo, execuções,
 *   auditoria de IA e privacidade da IA. É o que mantém o Gestor (que tem a capacidade) nas
 *   páginas de IA e só nelas.
 *
 * Decisão de contrato (CRM-F): a Administração é a área de configuração. Duplicatas e a fila do
 * Read.ai têm leitura aberta e ação por `business.write`, mas são telas de administração da
 * base — ficam com o `org_admin`, para o menu "Administração" não aparecer a quem só vende
 * (Executivo, Diretor). "Ações da IA" é página de IA e segue `ai.governance`.
 *
 * `org_admin` passa em tudo (papel estrutural, como `temCapacidade`).
 */
export type ExigenciaAdmin = { tipo: "org_admin" } | { tipo: "capacidade"; chave: string };

const ORG_ADMIN: ExigenciaAdmin = { tipo: "org_admin" };
const IA: ExigenciaAdmin = { tipo: "capacidade", chave: "ai.governance" };

export const EXIGENCIA_POR_SECAO: Record<AdminSection, ExigenciaAdmin> = {
  organizacao: ORG_ADMIN,
  "saude-do-sistema": ORG_ADMIN,
  subscricao: ORG_ADMIN,
  atualizacoes: ORG_ADMIN,
  usuarios: ORG_ADMIN,
  equipes: ORG_ADMIN,
  integracoes: ORG_ADMIN,
  "readai-fila": ORG_ADMIN,
  comercial: ORG_ADMIN,
  pipelines: ORG_ADMIN,
  "campos-personalizados": ORG_ADMIN,
  automacoes: ORG_ADMIN,
  verticais: ORG_ADMIN,
  "ia-skills": IA,
  "ia-conhecimento": ORG_ADMIN,
  "ia-autonomia": IA,
  "ia-consumo": IA,
  "ia-execucoes": IA,
  "ia-acoes": IA,
  privacidade: IA,
  retencao: ORG_ADMIN,
  auditoria: IA,
  "auditoria-geral": ORG_ADMIN,
  duplicatas: ORG_ADMIN,
};

/** Rótulos do catálogo de capacidades (`capability.ts`) — para dizer o que falta, em português. */
const ROTULO_DA_CAPACIDADE: Record<string, string> = {
  "ai.governance": "Governar a IA",
};

export function podeVerSecao(user: ShellUser | null, section: AdminSection): boolean {
  if (!user) return false;
  const exigencia = EXIGENCIA_POR_SECAO[section];
  if (exigencia.tipo === "org_admin") return user.role === "org_admin";
  return temCapacidade(user, exigencia.chave);
}

/** O que a pessoa precisa ter para abrir a seção — a frase do estado "Sem acesso". */
export function exigenciaEmPalavras(section: AdminSection): string {
  const exigencia = EXIGENCIA_POR_SECAO[section];
  if (exigencia.tipo === "org_admin") return "Esta área é do Administrador da organização.";
  const rotulo = ROTULO_DA_CAPACIDADE[exigencia.chave] ?? exigencia.chave;
  return `Esta área exige a permissão “${rotulo}” no seu perfil de acesso.`;
}

/**
 * Caminho -> seção, para a guarda decidir ANTES de montar a página. Vem dos próprios `GRUPOS`
 * (uma fonte só) mais as rotas que não têm item de menu. Caminho desconhecido cai em
 * `organizacao` (= `org_admin`): na dúvida, a regra mais estrita — a API decide de qualquer jeito.
 */
const CAMINHOS_FORA_DOS_GRUPOS: Record<string, AdminSection> = {
  "/app/admin/teams": "usuarios",
  "/app/admin/ai/agents/communication/test": "ia-skills",
};

export function secaoDoCaminho(pathname: string): AdminSection {
  const limpo = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  for (const group of GRUPOS) {
    const page = group.pages.find((candidate) => candidate.path === limpo);
    if (page) return page.section;
  }
  return CAMINHOS_FORA_DOS_GRUPOS[limpo] ?? "organizacao";
}

/** Os grupos com só as páginas que o usuário abre; grupo sem página nenhuma some. */
export function gruposVisiveis(user: ShellUser | null): AdminGroup[] {
  return GRUPOS.map((group) => ({
    ...group,
    pages: group.pages.filter((page) => podeVerSecao(user, page.section)),
  })).filter((group) => group.pages.length > 0);
}

/** Primeira página que o usuário abre — destino do item "Administração"; `null` = item some. */
export function primeiraRotaDeAdministracao(user: ShellUser | null): string | null {
  return gruposVisiveis(user)[0]?.pages[0]?.path ?? null;
}

/**
 * O usuário que `GuardaAdmin` já resolveu. `AdminLayout` o lê daqui em vez de esperar a PRÓPRIA
 * busca de sessão: sem isto o menu lateral nasceria vazio por um instante em toda página. Fora de
 * uma rota guardada (teste, página montada solta) fica `null` e o layout usa `useShellData`.
 */
export const UsuarioDaAdministracao = createContext<ShellUser | null>(null);
