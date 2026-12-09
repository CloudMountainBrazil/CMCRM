import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { toDateOnly } from "../../common/date-only.js";
import { KYSELY_DB } from "../../db/db.module.js";
import type { CreateSalesTargetDto } from "./dto/create-sales-target.dto.js";
import type { UpdateSalesTargetDto } from "./dto/update-sales-target.dto.js";
import { isOwnRowsProfile } from "../permissions/row-scope.js";
import { findMetric } from "./metric-catalog.js";

interface ViewerScope {
  userId: string;
  role: string;
  profileSlug: string | null;
  teamId: string | null;
  status: string;
  /** `permission_profiles.capabilities` (migration 0036) — a permissão é DADO, não slug. */
  capabilities: string[];
}

const DETAIL_COLUMNS = [
  "sales_targets.id",
  "sales_targets.user_id as userId",
  "target_user.name as userName",
  "sales_targets.team_id as teamId",
  "target_team.name as teamName",
  "sales_targets.period_start as periodStart",
  "sales_targets.period_end as periodEnd",
  "sales_targets.target_value as targetValue",
  "sales_targets.metric_key as metricKey",
  "sales_targets.unit",
  "sales_targets.direction",
  "sales_targets.source",
  "sales_targets.parent_target_id as parentTargetId",
  "sales_targets.label",
  "sales_targets.currency",
  "sales_targets.created_by_user_id as createdByUserId",
  "sales_targets.created_at as createdAt",
] as const;

/**
 * Dona de `sales_targets`. Criada na Fase 18 do doc 12 como quota monetária; **generalizada na
 * Fase 5 do doc 14** (escopo 4, D22) para métrica qualquer, cascata e meta pessoal.
 *
 * Três regras de acesso convivem aqui, e a diferença entre elas é o ponto todo do escopo 4:
 *
 * 1. **Meta de liderança** (`source = 'lider'`): só `org_admin`/`executivo-comercial` criam,
 *    editam e apagam (capacidade `sales_targets.write`). É o forecast oficial.
 * 2. **Meta pessoal** (`source = 'pessoal'`): **qualquer** usuário cria para si mesmo, e só ele
 *    a altera. Leem-na também Gestor, Diretor e Administrador (CRM-V: veem TODAS as metas);
 *    Executivo, Visualizador e Pré-vendas só a própria.
 * 3. **Alvo organização** (`user_id` e `team_id` nulos): topo da cascata, criado pela liderança.
 *
 * ⚠ A meta pessoal força `user_id = viewer` no servidor. Aceitar `userId` do corpo deixaria
 * qualquer vendedor criar "meta pessoal" no nome de outro — e, como meta pessoal só é visível
 * ao dono e à liderança, o alvo nunca saberia.
 */
@Injectable()
export class SalesTargetsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  private async resolveViewer(trx: Transaction<Database>, email: string): Promise<ViewerScope> {
    const user = await trx
      .selectFrom("users")
      .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
      .select([
        "users.id",
        "users.role",
        "users.status",
        "users.team_id as teamId",
        "permission_profiles.slug as profileSlug",
        "permission_profiles.capabilities as capabilities",
      ])
      .where("users.email", "=", email)
      .executeTakeFirst();
    if (!user) throw new ForbiddenException("usuário autenticado não encontrado na organização");
    // Baixo B4 da revisão de segurança da Fase 5: `assertCapability` recusa usuário desligado, e
    // esta checagem passou a viver aqui quando a autorização saiu do guard. Hoje o
    // `JwtAuthGuard` já barra antes — repetir evita que um caminho futuro que não passe por ele
    // reabra a porta, exatamente o mesmo argumento de `capability.ts`.
    if (user.status === "inativo" || user.status === "removido") {
      throw new ForbiddenException("usuário sem acesso ativo na organização");
    }
    return {
      userId: user.id,
      role: user.role,
      profileSlug: user.profileSlug ?? null,
      teamId: user.teamId,
      status: user.status,
      capabilities: Array.isArray(user.capabilities) ? (user.capabilities as string[]) : [],
    };
  }

  /**
   * Meta de LIDERANÇA. A fonte de verdade é a capacidade `sales_targets.write` de
   * `permission_profiles.capabilities` — a mesma que `SalesTargetWriteGuard` aplicava antes da
   * Fase 5 (migration 0036, Fase 1 do doc 14).
   *
   * ⚠ A verificação saiu do guard e veio para cá porque o guard é binário e não distingue meta
   * de liderança de meta PESSOAL (que qualquer usuário cria para si). O que **não** podia
   * acontecer era a permissão voltar a ser slug hardcoded: isso desfaria a Fase 1, em que
   * permissão virou dado configurável, e um perfil personalizado com a capacidade perderia
   * acesso em silêncio. `org_admin` passa sempre, mesmo critério de `assertCapability`.
   */
  private canManage(viewer: ViewerScope): boolean {
    return viewer.role === "org_admin" || viewer.capabilities.includes("sales_targets.write");
  }

  /** Meta PESSOAL — ver o achado M2 no `create()`. */
  private canWriteBusinessData(viewer: ViewerScope): boolean {
    return viewer.role === "org_admin" || viewer.capabilities.includes("business.write");
  }

  /** Executivo e Visualizador (CRM-B): além de ler só a própria meta, não escrevem a de outro alvo. */
  private seesOnlyOwn(viewer: ViewerScope): boolean {
    return isOwnRowsProfile({ role: viewer.role, profileSlug: viewer.profileSlug });
  }

  /**
   * CRM-V (dono, 07/12/2026, "Cada um no seu papel": "gestor e admin veem TODAS"; interpretação da
   * GERENTE: o Diretor também, acima do Gestor). Gestor, Diretor e Administrador leem TODAS as metas
   * da organização, de qualquer tipo (liderança ou pessoal) e alvo (organização, equipe, vendedor);
   * todo outro perfil (Executivo, Visualizador, Pré-vendas) lê só a própria.
   */
  private seesAllTargets(viewer: ViewerScope): boolean {
    return (
      viewer.role === "org_admin" ||
      viewer.profileSlug === "gestor-comercial" ||
      viewer.profileSlug === "diretor-comercial"
    );
  }

  /**
   * CRM-L3 (item 3, dono, 09/12/2026): o Visualizador (somente leitura) VÊ as metas da organização —
   * as de liderança sem alvo de equipe nem de vendedor (`user_id` e `team_id` nulos). Antes caía no
   * "só as próprias" (CRM-B) e a tela mostrava "Nenhuma meta da organização" com metas cadastradas.
   * É só leitura: criar/alterar/remover seguem em `canManage`/`canWriteBusinessData`, que ele não tem.
   * Executivo e Pré-vendas continuam só com as próprias (CRM-V). Equipe e vendedor de outros, não.
   */
  private seesOrganizationTargets(viewer: ViewerScope): boolean {
    return viewer.profileSlug === "visualizador";
  }

  /** Gestor, Diretor e Administrador: todas. Os demais: só as metas do próprio usuário (liderança e pessoais); o Visualizador soma as da organização. */
  async list(tenantContext: TenantContext, viewerEmail: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const sees = this.seesAllTargets(viewer);

      return trx
        .selectFrom("sales_targets")
        .leftJoin("users as target_user", "target_user.id", "sales_targets.user_id")
        .leftJoin("teams as target_team", "target_team.id", "sales_targets.team_id")
        .select(DETAIL_COLUMNS)
        .$if(!sees, (qb) =>
          this.seesOrganizationTargets(viewer)
            ? qb.where(
                sql<boolean>`(sales_targets.user_id = ${viewer.userId} or (sales_targets.user_id is null and sales_targets.team_id is null and sales_targets.source = 'lider'))`,
              )
            : qb.where(sql<boolean>`sales_targets.user_id = ${viewer.userId}`),
        )
        .orderBy("sales_targets.period_start", "desc")
        .orderBy("sales_targets.metric_key", "asc")
        .execute();
    });
  }

  private async assertParent(
    trx: Transaction<Database>,
    parentTargetId: string,
    metricKey: string,
    childId: string | null,
  ) {
    const parent = await trx
      .selectFrom("sales_targets")
      .select([
        "id",
        "metric_key as metricKey",
        "source",
        "user_id as userId",
        "team_id as teamId",
        "parent_target_id as parentTargetId",
      ])
      .where("id", "=", parentTargetId)
      .executeTakeFirst();
    if (!parent) throw new BadRequestException("meta superior informada não existe");
    if (parent.metricKey !== metricKey)
      throw new BadRequestException("a meta superior precisa ser da mesma métrica");
    if (parent.source !== "lider")
      throw new BadRequestException("meta pessoal não participa da cascata oficial");
    // Cascata é organização → equipe → vendedor: um vendedor pode pendurar em equipe ou
    // organização, uma equipe só na organização. Sem isso, dá para montar equipe sob vendedor.
    if (parent.userId !== null)
      throw new BadRequestException("uma meta de vendedor não pode ser meta superior de outra");
    if (childId) {
      // Ciclo direto (A→B→A) e cadeia: `parent_target_id` é uma árvore, e nada no banco impede
      // um ciclo (o check só barra a auto-referência). Sobe a cadeia inteira antes de aceitar.
      let cursor: string | null = parent.parentTargetId;
      let guard = 0;
      while (cursor) {
        if (cursor === childId) throw new BadRequestException("ciclo na cascata de metas");
        const next: { parentTargetId: string | null } | undefined = await trx
          .selectFrom("sales_targets")
          .select("parent_target_id as parentTargetId")
          .where("id", "=", cursor)
          .executeTakeFirst();
        cursor = next?.parentTargetId ?? null;
        guard += 1;
        if (guard > 20) throw new BadRequestException("cascata de metas profunda demais");
      }
    }
    return parent;
  }

  /**
   * `sales_targets_unique_scope_idx` (migration 0052) barra meta repetida no mesmo escopo e
   * período. O 23505 aborta a transação: por isso é traduzido FORA do `withTenant` (A-C-06).
   */
  private isUniqueScopeViolation(error: unknown): boolean {
    return (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: string }).code === "23505"
    );
  }

  async create(tenantContext: TenantContext, viewerEmail: string, dto: CreateSalesTargetDto) {
    try {
      return await this.createInTenant(tenantContext, viewerEmail, dto);
    } catch (error) {
      if (this.isUniqueScopeViolation(error))
        throw new ConflictException("já existe uma meta para este escopo e período");
      throw error;
    }
  }

  private async createInTenant(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: CreateSalesTargetDto,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const source = dto.source ?? "lider";
      if (source === "lider" && !this.canManage(viewer))
        throw new ForbiddenException("perfil sem permissão para cadastrar metas da organização");
      // CRM-V: quem só enxerga a própria meta não cadastra meta de liderança de outro alvo
      // (vendedor alheio, equipe ou organização): não poderia nem vê-la depois.
      if (source === "lider" && this.seesOnlyOwn(viewer) && (dto.userId ?? null) !== viewer.userId)
        throw new ForbiddenException("perfil só cadastra meta de liderança do próprio usuário");
      /**
       * Achado M2 da revisão de segurança da Fase 5. Meta pessoal é escrita de qualquer usuário
       * — mas "qualquer usuário" nunca quis dizer "inclusive quem é somente leitura". Antes da
       * fase, o `SalesTargetWriteGuard` barrava a rota inteira; ao tirá-lo para liberar a meta
       * pessoal, o `visualizador` (cujo catálogo diz "sem esta permissão o acesso é somente
       * leitura") passou a conseguir gravar. `business.write` é o corte natural de "usuário que
       * opera o CRM", e é o mesmo que já protege tarefa, oportunidade e comunicação.
       */
      if (source === "pessoal" && !this.canWriteBusinessData(viewer))
        throw new ForbiddenException("perfil sem permissão de escrita para definir metas pessoais");

      const metricKey = dto.metricKey ?? "receita_ganha";
      const metric = findMetric(metricKey);
      if (!metric) throw new BadRequestException("métrica desconhecida");

      // Meta pessoal é sempre do próprio viewer — ver o cabeçalho desta classe.
      const userId = source === "pessoal" ? viewer.userId : (dto.userId ?? null);
      const teamId = source === "pessoal" ? null : (dto.teamId ?? null);
      if (userId && teamId)
        throw new BadRequestException("informe no máximo um alvo: vendedor OU equipe");
      if (dto.periodEnd < dto.periodStart)
        throw new BadRequestException("período inválido: data final anterior à inicial");
      if (userId) {
        const exists = await trx
          .selectFrom("users")
          .select("id")
          .where("id", "=", userId)
          .executeTakeFirst();
        if (!exists) throw new BadRequestException("vendedor informado não pertence à organização");
      }
      if (teamId) {
        const exists = await trx
          .selectFrom("teams")
          .select("id")
          .where("id", "=", teamId)
          .executeTakeFirst();
        if (!exists) throw new BadRequestException("equipe informada não pertence à organização");
      }
      if (dto.parentTargetId) {
        if (source === "pessoal")
          throw new BadRequestException("meta pessoal não participa da cascata oficial");
        await this.assertParent(trx, dto.parentTargetId, metricKey, null);
      }

      const inserted = await trx
        .insertInto("sales_targets")
        .values({
          organization_id: tenantContext.organizationId,
          user_id: userId,
          team_id: teamId,
          period_start: dto.periodStart,
          period_end: dto.periodEnd,
          target_value: dto.targetValue,
          metric_key: metricKey,
          unit: metric.unit,
          direction: metric.direction,
          source,
          parent_target_id: dto.parentTargetId ?? null,
          label: dto.label ?? null,
          currency: metric.unit === "BRL" ? (dto.currency ?? "BRL") : "BRL",
          created_by_user_id: viewer.userId,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      return this.selectOne(trx, inserted.id);
    });
  }

  async update(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: UpdateSalesTargetDto,
  ) {
    try {
      return await this.updateInTenant(tenantContext, viewerEmail, id, dto);
    } catch (error) {
      if (this.isUniqueScopeViolation(error))
        throw new ConflictException("já existe uma meta para este escopo e período");
      throw error;
    }
  }

  private async updateInTenant(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: UpdateSalesTargetDto,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      const existing = await this.requireWritable(trx, viewer, id);

      const periodStart = dto.periodStart ?? toDateOnly(existing.periodStart);
      const periodEnd = dto.periodEnd ?? toDateOnly(existing.periodEnd);
      if (periodEnd < periodStart)
        throw new BadRequestException("período inválido: data final anterior à inicial");
      if (dto.parentTargetId) {
        if (existing.source === "pessoal")
          throw new BadRequestException("meta pessoal não participa da cascata oficial");
        await this.assertParent(trx, dto.parentTargetId, existing.metricKey, id);
      }

      const patch = {
        ...(dto.targetValue !== undefined ? { target_value: dto.targetValue } : {}),
        ...(dto.periodStart !== undefined ? { period_start: dto.periodStart } : {}),
        ...(dto.periodEnd !== undefined ? { period_end: dto.periodEnd } : {}),
        ...(dto.parentTargetId !== undefined ? { parent_target_id: dto.parentTargetId } : {}),
        ...(dto.label !== undefined ? { label: dto.label } : {}),
      };
      if (Object.keys(patch).length > 0) {
        await trx
          .updateTable("sales_targets")
          .set({ ...patch, updated_at: sql`now()` })
          .where("id", "=", id)
          .execute();
      }
      return this.selectOne(trx, id);
    });
  }

  async remove(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      await this.requireWritable(trx, viewer, id);
      await trx.deleteFrom("sales_targets").where("id", "=", id).execute();
    });
  }

  /**
   * Meta pessoal: só o dono escreve. Meta de liderança: só quem gerencia, e só dentro do
   * escopo de leitura (CRM-V). O 404 para meta
   * pessoal de outra pessoa é deliberado — 403 confirmaria que ela existe, e meta pessoal
   * não deve ser nem enumerável.
   */
  private async requireWritable(trx: Transaction<Database>, viewer: ViewerScope, id: string) {
    const existing = await trx
      .selectFrom("sales_targets")
      .select([
        "id",
        "source",
        "user_id as userId",
        "metric_key as metricKey",
        "period_start as periodStart",
        "period_end as periodEnd",
      ])
      .where("id", "=", id)
      .executeTakeFirst();
    if (!existing) throw new NotFoundException("meta não encontrada");
    if (existing.source === "pessoal") {
      if (existing.userId !== viewer.userId) {
        // Quem lê todas as metas já sabe que ela existe: 403. Os demais: 404 (nem enumerável).
        if (this.seesAllTargets(viewer))
          throw new ForbiddenException("meta pessoal só o dono altera");
        throw new NotFoundException("meta não encontrada");
      }
      return existing;
    }
    // CRM-V: meta de liderança fora do escopo de leitura = 404, igual à inexistente.
    if (this.seesOnlyOwn(viewer) && existing.userId !== viewer.userId)
      throw new NotFoundException("meta não encontrada");
    if (!this.canManage(viewer))
      throw new ForbiddenException("perfil sem permissão para alterar metas da organização");
    return existing;
  }

  private selectOne(trx: Transaction<Database>, id: string) {
    return trx
      .selectFrom("sales_targets")
      .leftJoin("users as target_user", "target_user.id", "sales_targets.user_id")
      .leftJoin("teams as target_team", "target_team.id", "sales_targets.team_id")
      .select(DETAIL_COLUMNS)
      .where("sales_targets.id", "=", id)
      .executeTakeFirstOrThrow();
  }
}
