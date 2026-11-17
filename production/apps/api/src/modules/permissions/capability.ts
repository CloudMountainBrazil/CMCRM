import { ForbiddenException } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import type { CmcrmTokenClaims } from "../auth/token-claims.js";

/**
 * Fase 1 do plano de produção (doc 14 §2 item 2). Até aqui a autorização real do CMCRM era
 * uma comparação de string com o SLUG do perfil, hardcoded em quatro guards
 * (`business-write.guard.ts:59`, `ai-governance.guard.ts:59`,
 * `sales-target-write.guard.ts:51`, `approvals/approval-decider.guard.ts:53-54`) — criar um
 * perfil novo não mudava permissão nenhuma, porque nenhum guard olhava para a coluna
 * `permissions`. Agora a permissão é DADO: `permission_profiles.capabilities` (migration
 * 0036) e os guards perguntam ao banco "este usuário tem esta capacidade?".
 *
 * **Regra do catálogo**: uma chave só entra aqui se existir um guard que a aplique de
 * verdade. Capability sem enforcement é permissão de mentira na tela do admin — e o doc 14
 * §1.2 princípio 5 ("honestidade sobre dado ausente") vale também para a UI de permissão.
 */
export const CAPABILITY_CATALOG = [
  {
    key: "business.write",
    label: "Criar e editar dados comerciais",
    category: "Empresas, pessoas e oportunidades",
    description:
      "Criar/editar empresas, pessoas, leads, oportunidades, tarefas, atividades, reuniões, documentos, propostas e comunicações. Sem esta permissão o acesso é somente leitura.",
  },
  {
    key: "reports.view",
    label: "Ver relatórios e analytics",
    category: "Relatórios",
    description:
      "Abrir a área de Relatórios (funil, risco de pipeline, qualidade de dados, previsão) e usar relatórios salvos.",
  },
  {
    key: "sales_targets.write",
    label: "Definir metas de venda",
    category: "Relatórios",
    description: "Criar e alterar as metas de venda da organização.",
  },
  {
    key: "approvals.decide",
    label: "Decidir aprovações",
    category: "Aprovações",
    description:
      "Aprovar ou recusar itens em fila de aprovação, dentro da faixa de alçada que exige esta capacidade.",
  },
  {
    /**
     * Fase 3 (doc 14 §2, escopo 5) — **segunda alçada**, a que faltava para o §4.3 item 5 deixar
     * de ser um beco sem saída. Entra no catálogo porque existe enforcement real:
     * `ApprovalTiersService.assertCanDecideDiscount()` a exige na faixa que a declara
     * (`approval_tiers.required_capability`), e `ProposalsService.markItemDiscountApproved`
     * passou a chamar essa verificação em vez de bloquear tudo acima do teto.
     */
    key: "approvals.decide.exception",
    label: "Decidir aprovações de exceção",
    category: "Aprovações",
    description:
      "Aprovar desconto nas faixas de alçada mais altas — acima do que a decisão de aprovação comum cobre. Sem esta capacidade, um desconto na faixa de exceção não pode ser aprovado por ninguém além do Administrador da Organização.",
  },
  {
    key: "ai.governance",
    label: "Governar a IA",
    category: "Inteligência artificial",
    description:
      "Configurar agentes, autonomia e memória da IA, e ver o trace de execução e o custo das execuções.",
  },
  {
    /**
     * Obra 1 (dono da conta, decisão do dono de 16/11/2026, caminho (a)): entra no catálogo junto
     * com o enforcement que a regra deste arquivo exige — `CompaniesService` (atribuição pelo card
     * de contas sem dono) e o contador "Contas sem dono" do Meu Dia a consultam por
     * `hasCapability`. "Sem dono" é `companies.owner_user_id IS NULL` (D3).
     */
    key: "companies.owner.queue",
    label: "Atender a fila de contas sem responsável",
    category: "Empresas, pessoas e oportunidades",
    description:
      "Ver e atender a fila de contas sem responsável: o contador no Meu Dia, o painel e o botão Atribuir no card. Sem esta permissão a fila não aparece para a pessoa.",
  },
  {
    key: "companies.owner.reassign",
    label: "Trocar o responsável de uma conta",
    category: "Empresas, pessoas e oportunidades",
    description:
      "Trocar ou limpar o responsável de uma conta que já tem responsável. Sem esta permissão, quem já tem responsável não pode ser trocado; atribuir uma conta sem responsável continua valendo para quem edita dados comerciais.",
  },
] as const;

export type CapabilityKey = (typeof CAPABILITY_CATALOG)[number]["key"];

export const CAPABILITY_KEYS: readonly string[] = CAPABILITY_CATALOG.map((c) => c.key);

export function isCapabilityKey(value: string): value is CapabilityKey {
  return CAPABILITY_KEYS.includes(value);
}

type GuardedRequest = FastifyRequest & {
  tenantContext?: TenantContext;
  authClaims?: CmcrmTokenClaims;
};

/**
 * Enforcement compartilhado pelos 5 guards de capacidade. Mantém, sem exceção, as três
 * propriedades que a revisão de segurança da Fase 3 impôs aos guards antigos (CMCRM-P3-007):
 * exige tenant, exige e-mail identificável no token, e é **fail-closed** — erro de banco na
 * verificação vira 403 com mensagem neutra, nunca 500 com mensagem crua do driver e nunca
 * "deixa passar".
 *
 * `org_admin` continua passando sempre: é o papel estrutural do doc 01 §13.2, superset dos
 * perfis de negócio, e não tem `permission_profile_id`.
 *
 * **Mudança de comportamento consciente**: um `member` SEM perfil atribuído agora é negado em
 * tudo. No modelo antigo, `business-write.guard.ts` perguntava `profileSlug !== "visualizador"`
 * — e `null !== "visualizador"` é verdadeiro, então quem não tinha perfil nenhum tinha escrita
 * comercial plena, por acidente do operador de comparação. Verificado contra o banco real
 * antes de mudar: todos os usuários sem perfil são `org_admin` (papel estrutural, passa
 * sempre), então nenhuma organização existente perde acesso — e o fluxo de convite
 * (`POST /users/invite`) sempre exigiu perfil, de modo que um `member` sem perfil só existe
 * por inserção manual no banco.
 *
 * Usuário desativado/removido nunca passa: o `JwtAuthGuard` já barra o token de quem foi
 * desligado (Fase 1, migration 0037), e repetir a checagem aqui evita que um caminho futuro
 * que não passe por ele reabra a porta. `convite-pendente` continua permitido de propósito —
 * é o estado de quem ainda não abriu a sessão pela primeira vez (o flip para `ativo` está em
 * `identity.controller.ts:51`), e barrá-lo transformaria o convite num usuário inútil.
 */
const BLOCKED_STATUSES = new Set(["inativo", "removido"]);
/**
 * Núcleo de `assertCapability`, sem lançar: usado tanto pelos guards (que decidem 403) quanto
 * por telas que precisam saber, de antemão, se o usuário logado decide algo — ex.
 * `opportunity-enrichment-suggestions.service.ts`, que esconde os botões de aceitar/rejeitar
 * (em vez de deixar a pessoa clicar e só então descobrir, por um 403, que não pode). Mesma
 * regra de fail-closed de `assertCapability`: erro de banco devolve `false`, nunca propaga.
 */
export async function hasCapability(
  db: Kysely<Database>,
  tenantContext: TenantContext,
  email: string,
  capability: CapabilityKey,
): Promise<boolean> {
  try {
    return await withTenant(db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select(["users.role", "users.status", "permission_profiles.capabilities as capabilities"])
        .where("users.email", "=", email)
        .executeTakeFirst();
      if (!user) return false;
      if (BLOCKED_STATUSES.has(user.status)) return false;
      if (user.role === "org_admin") return true;
      const capabilities = Array.isArray(user.capabilities) ? user.capabilities : [];
      return capabilities.includes(capability);
    });
  } catch {
    return false;
  }
}

export async function assertCapability(
  db: Kysely<Database>,
  context: { switchToHttp(): { getRequest<T>(): T } },
  capability: CapabilityKey,
  denialMessage: string,
): Promise<boolean> {
  const request = context.switchToHttp().getRequest<GuardedRequest>();
  const tenantContext = request.tenantContext;
  if (!tenantContext) {
    throw new ForbiddenException("sessão sem tenant identificado");
  }
  const email = request.authClaims?.email ?? request.authClaims?.preferred_username;
  if (!email) {
    throw new ForbiddenException("token sem e-mail identificável");
  }

  let allowed: boolean;
  try {
    allowed = await withTenant(db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select(["users.role", "users.status", "permission_profiles.capabilities as capabilities"])
        .where("users.email", "=", email)
        .executeTakeFirst();
      if (!user) return false;
      if (BLOCKED_STATUSES.has(user.status)) return false;
      if (user.role === "org_admin") return true;
      const capabilities = Array.isArray(user.capabilities) ? user.capabilities : [];
      return capabilities.includes(capability);
    });
  } catch {
    throw new ForbiddenException(`não foi possível verificar permissão (${capability})`);
  }

  if (!allowed) {
    throw new ForbiddenException(denialMessage);
  }
  return true;
}
