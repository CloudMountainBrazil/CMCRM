import { BadRequestException, ConflictException, Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_BOOTSTRAP_DB, KYSELY_DB } from "../../db/db.module.js";
import { CnpjEnrichmentService } from "../cnpj-enrichment/cnpj-enrichment.service.js";
import { sanitizeOutboundEmailHtml } from "../communications/outbound-email-sanitize.js";
import { AuthService } from "../auth/auth.service.js";
import { hashPassword } from "../auth/password-hash.js";
import {
  POLITICA_PADRAO,
  mensagemDeViolacao,
  violacoesDaPolitica,
} from "../password-policy/password-policy.core.js";
import { PermissionProfilesService } from "../permissions/permission-profiles.service.js";
import { insertApprovalTierSeeds } from "../permissions/approval-tiers.seed.js";
import { PipelinesService } from "../pipelines/pipelines.service.js";
import { UsersTeamsService } from "../users-teams/users-teams.service.js";
import type { BootstrapOrganizationDto } from "./dto/bootstrap-organization.dto.js";
import type { UpdateOperationalSettingsDto } from "./dto/update-operational-settings.dto.js";
import {
  ORGANIZATION_NAME_MAX_LENGTH,
  type UpdateOrganizationNameDto,
} from "./dto/update-organization-name.dto.js";
import { insertTaxonomySeeds } from "./taxonomy.seed.js";

// U+0300-U+036F = marcas diacríticas combinantes (resultado de normalize("NFD") separar
// acento de letra base) — escape unicode explícito, não o caractere literal, por
// robustez de encoding em qualquer editor/terminal que abrir este arquivo depois.
const COMBINING_DIACRITICS = /[̀-ͯ]/g;

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(COMBINING_DIACRITICS, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/**
 * Dona de `organizations` (doc 10 §2 item 3). `bootstrap()` é o único método que precisa
 * do pool privilegiado `KYSELY_BOOTSTRAP_DB` (migration 0003) — todo o resto do módulo lê
 * sob `withTenant()`/`KYSELY_DB` como qualquer outro.
 */
@Injectable()
export class OrganizationsService {
  private readonly logger = new Logger(OrganizationsService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(KYSELY_BOOTSTRAP_DB) private readonly bootstrapDb: Kysely<Database>,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(UsersTeamsService) private readonly usersTeams: UsersTeamsService,
    @Inject(PipelinesService) private readonly pipelines: PipelinesService,
    @Inject(CnpjEnrichmentService) private readonly cnpjEnrichment: CnpjEnrichmentService,
    @Inject(PermissionProfilesService)
    private readonly permissionProfiles: PermissionProfilesService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  /** Único uso legítimo de leitura fora de `withTenant()`: não existe tenant ainda. */
  async hasAnyOrganization(): Promise<boolean> {
    const row = await this.bootstrapDb
      .selectFrom("organizations")
      .select("id")
      .limit(1)
      .executeTakeFirst();
    return row !== undefined;
  }

  async findMine(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("organizations")
        .select([
          "id",
          "name",
          "slug",
          "legal_name",
          "tax_id",
          "country",
          "timezone",
          "currency",
          // Fase 3 (doc 14 §2, escopo 5) — configurações que só existiam no código/env var.
          // `timezone`/`currency` já existiam desde a migration 0003 e nunca tiveram tela.
          "locale",
          "sla_reassign_threshold_days as slaReassignThresholdDays",
          "sla_alert_threshold_days as slaAlertThresholdDays",
          "business_hours as businessHours",
          "business_days_only as businessDaysOnly",
          "upload_max_bytes as uploadMaxBytes",
          "cnae_code as cnaeCode",
          "cnae_description as cnaeDescription",
          "cnae_secondary as cnaeSecondary",
          "registration_status as registrationStatus",
          "legal_nature as legalNature",
          "company_size as companySize",
          "address",
          "enrichment_source as enrichmentSource",
          "enriched_at as enrichedAt",
          "created_at",
          "email_signature_template as emailSignatureTemplate",
          // Fase 8 (doc 14 §8.2, migration 0063) — a tela de Regras comerciais lê isto para
          // mostrar o interruptor de "aprovação acima do teto é permitida".
          "discount_escalation_enabled as discountEscalationEnabled",
          // U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033, migration 0096) — exceção de
          // autoaprovação, mesmo padrão do interruptor acima.
          "discount_self_decision_allowed as discountSelfDecisionAllowed",
        ])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow(),
    );
  }

  /**
   * Fase 3 do plano de produção (doc 14 §2, escopo 5 / auditoria A3, A4, A6, A7) — grava as
   * configurações operacionais que antes só existiam em variável de ambiente ou cravadas no
   * código. `OrgAdminGuard` no controller.
   *
   * As validações que não cabem no DTO moram aqui porque dependem de contexto que o
   * `class-validator` não tem: o teto de instalação (uma linha de `platform_settings`), a base de
   * fusos do runtime, e a forma interna do jsonb de horário comercial.
   */
  async updateOperationalSettings(tenantContext: TenantContext, dto: UpdateOperationalSettingsDto) {
    // A4: valida a forma do horário comercial. Um jsonb malformado aqui viraria SLA contando
    // errado em silêncio no worker, que é o tipo de bug que só aparece semanas depois.
    if (dto.businessHours !== undefined) {
      for (const [day, hours] of Object.entries(dto.businessHours)) {
        if (!/^[1-7]$/.test(day)) {
          throw new BadRequestException(
            `dia inválido em businessHours: "${day}" (esperado "1" a "7", ISO: 1=segunda, 7=domingo)`,
          );
        }
        const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
        if (
          typeof hours !== "object" ||
          hours === null ||
          !timePattern.test(String(hours.start)) ||
          !timePattern.test(String(hours.end))
        ) {
          throw new BadRequestException(
            `horário inválido no dia "${day}": esperado { start: "HH:MM", end: "HH:MM" }`,
          );
        }
        if (hours.end <= hours.start) {
          throw new BadRequestException(
            `no dia "${day}", o fim (${hours.end}) tem de ser depois do início (${hours.start})`,
          );
        }
      }
    }

    // A7: fuso conferido contra a base de fusos do próprio runtime — uma lista fixa aqui ficaria
    // desatualizada, e um fuso inválido gravado quebraria a contagem de dias úteis do worker.
    if (dto.timezone !== undefined) {
      try {
        new Intl.DateTimeFormat("en-CA", { timeZone: dto.timezone });
      } catch {
        throw new BadRequestException(`fuso horário desconhecido: ${dto.timezone}`);
      }
    }

    return withTenant(this.db, tenantContext, async (trx) => {
      // A6: o limite de negócio nunca pode passar do teto de borda do processo — acima dele o
      // `@fastify/multipart` corta o upload antes de qualquer regra de negócio rodar, e a tela
      // prometeria um limite que o servidor não honra.
      if (dto.uploadMaxBytes !== undefined) {
        const platform = await trx
          .selectFrom("platform_settings")
          .select(["upload_max_bytes_ceiling as ceiling"])
          .executeTakeFirst();
        const ceiling = platform?.ceiling ?? 25 * 1024 * 1024;
        if (dto.uploadMaxBytes > ceiling) {
          throw new BadRequestException(
            `limite de upload (${Math.round(dto.uploadMaxBytes / 1024 / 1024)}MB) acima do teto ` +
              `desta instalação (${Math.round(ceiling / 1024 / 1024)}MB)`,
          );
        }
      }

      const patch: Record<string, unknown> = {};
      if (dto.slaAlertThresholdDays !== undefined)
        patch.sla_alert_threshold_days = dto.slaAlertThresholdDays;
      if (dto.slaReassignThresholdDays !== undefined)
        patch.sla_reassign_threshold_days = dto.slaReassignThresholdDays;
      if (dto.businessHours !== undefined) patch.business_hours = JSON.stringify(dto.businessHours);
      if (dto.businessDaysOnly !== undefined) patch.business_days_only = dto.businessDaysOnly;
      if (dto.uploadMaxBytes !== undefined) patch.upload_max_bytes = dto.uploadMaxBytes;
      if (dto.timezone !== undefined) patch.timezone = dto.timezone;
      if (dto.currency !== undefined) patch.currency = dto.currency;
      if (dto.locale !== undefined) patch.locale = dto.locale;

      if (Object.keys(patch).length > 0) {
        await trx
          .updateTable("organizations")
          .set(patch)
          .where("id", "=", tenantContext.organizationId)
          .execute();
      }

      return trx
        .selectFrom("organizations")
        .select([
          "id",
          "timezone",
          "currency",
          "locale",
          "sla_alert_threshold_days as slaAlertThresholdDays",
          "sla_reassign_threshold_days as slaReassignThresholdDays",
          "business_hours as businessHours",
          "business_days_only as businessDaysOnly",
          "upload_max_bytes as uploadMaxBytes",
        ])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * Renomear a organização (decisão do dono, 07/12/2026). Só `name` muda: `slug` é identidade
   * técnica e fica como nasceu. `OrgAdminGuard` no controller.
   *
   * Auditoria: o gatilho `audit_organizations` (migration 0138) já grava o UPDATE com o valor
   * antes e depois (`changes.old.name`/`changes.new.name`) e o autor, então nada é gravado à mão
   * aqui. Mandar o mesmo nome de volta não gera linha (o gatilho ignora UPDATE sem mudança).
   */
  async updateName(tenantContext: TenantContext, dto: UpdateOrganizationNameDto) {
    const name = dto.name.trim();
    if (name.length === 0) {
      throw new BadRequestException("o nome da organização é obrigatório");
    }
    if (name.length > ORGANIZATION_NAME_MAX_LENGTH) {
      throw new BadRequestException(
        `o nome da organização pode ter no máximo ${ORGANIZATION_NAME_MAX_LENGTH} caracteres`,
      );
    }
    return withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .updateTable("organizations")
        .set({ name })
        .where("id", "=", tenantContext.organizationId)
        .execute();
      return trx
        .selectFrom("organizations")
        .select(["id", "name", "slug"])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * Fase 9 (doc 10 §3/§6) → **reescrito na Fase 3 do doc 14** (escopo 5).
   *
   * O "limite real de desconto sem escalonamento" deixou de ser
   * `organizations.discount_approval_threshold_percent` (uma coluna, um número global) e passou a
   * ser o `max_percent` da **faixa automática** de `approval_tiers` (migration 0042) — porque um
   * único percentual não conseguia representar "quem aprova acima do teto e até quanto", que é a
   * pendência §4.3 item 5.
   *
   * Este endpoint continua existindo e continua fazendo a coisa mais próxima do que fazia: move
   * o teto de auto-aprovação. É o atalho de um campo para o caso comum; a edição completa das
   * faixas (aprovador, prazo, escalonamento) é `PUT /approval-tiers`.
   *
   * A faixa seguinte é **empurrada junto** (`min_percent` = novo teto) para as faixas nunca
   * ficarem com um vão entre elas: com 0-10 / 10-30, subir o teto para 15 sem ajustar a segunda
   * deixaria descontos entre 10% e 15% cobertos por duas faixas ao mesmo tempo.
   */
  async updateApprovalSettings(
    tenantContext: TenantContext,
    dto: {
      discountApprovalThresholdPercent: number;
      discountEscalationEnabled?: boolean;
      discountSelfDecisionAllowed?: boolean;
    },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      // Fase 8 (doc 14 §8.2, D30, migration 0063) — interruptor separado das faixas em si:
      // desligar não apaga a configuração (prazo, capacidade exigida), só bloqueia decidir
      // "aprovado" enquanto estiver desligado (`ApprovalTiersService.assertCanDecideDiscount`).
      if (dto.discountEscalationEnabled !== undefined) {
        await trx
          .updateTable("organizations")
          .set({ discount_escalation_enabled: dto.discountEscalationEnabled })
          .where("id", "=", tenantContext.organizationId)
          .execute();
      }

      // U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033, migration 0096) — mesmo padrão: interruptor
      // separado, só muda quando explicitamente enviado.
      if (dto.discountSelfDecisionAllowed !== undefined) {
        await trx
          .updateTable("organizations")
          .set({ discount_self_decision_allowed: dto.discountSelfDecisionAllowed })
          .where("id", "=", tenantContext.organizationId)
          .execute();
      }

      const auto = await trx
        .selectFrom("approval_tiers")
        .select(["id", "level"])
        .where("auto_approve", "=", true)
        .executeTakeFirst();
      if (!auto) {
        throw new BadRequestException(
          "esta organização não tem faixa de aprovação automática — edite as faixas em PUT /approval-tiers",
        );
      }

      const next = await trx
        .selectFrom("approval_tiers")
        .select(["id", "max_percent as maxPercent"])
        .where("level", "=", auto.level + 1)
        .executeTakeFirst();
      if (next && dto.discountApprovalThresholdPercent >= Number(next.maxPercent)) {
        throw new BadRequestException(
          `o teto de auto-aprovação (${dto.discountApprovalThresholdPercent}%) tem de ser menor ` +
            `que o teto da faixa seguinte (${Number(next.maxPercent)}%)`,
        );
      }

      await trx
        .updateTable("approval_tiers")
        .set({ max_percent: dto.discountApprovalThresholdPercent })
        .where("id", "=", auto.id)
        .execute();
      if (next) {
        await trx
          .updateTable("approval_tiers")
          .set({ min_percent: dto.discountApprovalThresholdPercent })
          .where("id", "=", next.id)
          .execute();
      }

      const current = await trx
        .selectFrom("organizations")
        .select([
          "discount_escalation_enabled as discountEscalationEnabled",
          "discount_self_decision_allowed as discountSelfDecisionAllowed",
        ])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();

      return {
        id: tenantContext.organizationId,
        discountApprovalThresholdPercent: String(dto.discountApprovalThresholdPercent),
        discountEscalationEnabled:
          dto.discountEscalationEnabled ?? current.discountEscalationEnabled,
        discountSelfDecisionAllowed:
          dto.discountSelfDecisionAllowed ?? current.discountSelfDecisionAllowed,
      };
    });
  }

  /**
   * Wireframe de e-mail (11/08/2026, artifact `c413b355-...`) — modelo único de assinatura
   * por organização (migration 0034), placeholders `{{nome}}`/`{{cargo}}`/`{{telefone}}`/
   * `{{email}}`/`{{empresa}}` substituídos no FRONTEND (nunca aqui — este método só
   * persiste o texto do modelo). HTML sanitizado no servidor antes de gravar
   * (`sanitizeOutboundEmailHtml`, mesma allowlist já usada no envio de e-mail) — defesa em
   * profundidade mesmo sendo o admin quem digitou. String vazia normalizada para `null`
   * (mesma disciplina de "não persistir lixo" do resto do módulo).
   */
  async updateEmailSignatureTemplate(
    tenantContext: TenantContext,
    dto: { emailSignatureTemplate?: string },
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      let sanitized: string | null | undefined;
      if (dto.emailSignatureTemplate === undefined) {
        sanitized = undefined;
      } else if (dto.emailSignatureTemplate.trim().length > 0) {
        sanitized = sanitizeOutboundEmailHtml(dto.emailSignatureTemplate);
      } else {
        sanitized = null;
      }
      await trx
        .updateTable("organizations")
        .set({ ...(sanitized !== undefined ? { email_signature_template: sanitized } : {}) })
        .where("id", "=", tenantContext.organizationId)
        .execute();
      return trx
        .selectFrom("organizations")
        .select(["id", "email_signature_template as emailSignatureTemplate"])
        .where("id", "=", tenantContext.organizationId)
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * "Um tenant novo criado do zero pela UI de Setup real persiste no Postgres" (doc 10 §3,
   * critério de validação da Fase 1). Uma transação só, no pool `cmcrm_bootstrap`. Sem
   * Temporal: é uma requisição síncrona de instalação única, não um job longo (doc 10 §2 item 6
   * só exige Temporal para execução longa).
   *
   * **F4: o passo "Keycloak primeiro" acabou, e com ele um modo de falha inteiro.** A instalação
   * criava organization e usuário no realm ANTES do Postgres, porque `ensure*` é idempotente e um
   * retry reaproveitava o que já existia. Agora não há dois sistemas para manter em acordo: a
   * organização, o administrador e a senha dele nascem na MESMA transação, e um erro no meio não
   * deixa metade de um tenant de pé em lugar nenhum.
   *
   * Com `modoIntegrado` (dono, 25/12/2026) a instalação nasce `managed`, SEM conta nenhuma: o
   * primeiro administrador é escolhido no CMIaM (migration 0182, `iam_nascer_integrado`). Ninguém
   * entra até lá. Quem instala só cadastra as chaves de máquina (`cmiam-integration keys add`).
   *
   * A senha do administrador é validada contra a política ANTES de qualquer escrita. A
   * organização ainda não tem linha em `password_policies`, então vale `POLITICA_PADRAO` — é
   * exatamente o que a F3 combinou ("linha ausente = padrão de fábrica"), e é o que faz o wizard
   * recusar uma senha fraca na hora, em vez de criar a instalação e trancar o dono na primeira
   * troca obrigatória.
   *
   * Achado CRÍTICO da revisão de segurança independente da Fase 14 (doc 10 §6): este
   * endpoint nunca teve `@UseGuards` (não podia — não existe sessão antes do primeiro
   * tenant) nem checagem de singleton no BACKEND, só no frontend (`bootstrap-status`,
   * usado apenas para decidir `/setup` vs `/login`, nunca chamado por este método). Um
   * cliente sem sessão podia chamar `bootstrap` indefinidamente, e pior: se o e-mail do
   * admin já existisse como usuário Keycloak de OUTRA organização real, `ensureUser`
   * (idempotente por design, para o cenário legítimo de retry após falha parcial) devolvia
   * o id existente e o vinculava à organização nova forjada, sem consentimento nem troca
   * de senha. A checagem abaixo fecha os dois: com `hasAnyOrganization()` true, nenhum
   * bootstrap novo passa.
   *
   * **F4: a metade "sequestro de conta existente" desse achado deixou de ser possível por
   * construção.** Não há mais nada de idempotente a reaproveitar: um bootstrap cria uma linha
   * NOVA em `users`, com senha nova, e a unicidade é `organization_id + email`. O e-mail de
   * alguém que já trabalha noutra organização desta instalação continua sendo recusado — mas
   * agora na hora do CONVITE (`AuthService.emailJaUsadoEmOutraOrganizacao`), e por outro motivo:
   * duas contas com o mesmo e-mail deixariam o login ambíguo. A checagem de singleton continua
   * aqui, e continua sendo o que impede a criação em massa de organizações.
   *
   * `ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE` existe só para o
   * ambiente de desenvolvimento/e2e (`apps/api/.env` em `cmcrm-dev-01`, nunca em
   * `infra/dedicated/api.env` nem em qualquer env de SaaS real) — a suíte e2e depende de
   * criar dezenas de organizações na mesma base de dados compartilhada de longa duração;
   * o checklist de release-readiness (doc 11) verifica explicitamente que esta variável
   * está ausente em todo ambiente real antes do release.
   */
  async bootstrap(dto: BootstrapOrganizationDto) {
    if (
      this.config.get<string>("ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE") !== "true" &&
      (await this.hasAnyOrganization())
    ) {
      throw new ConflictException(
        "esta instalação já possui uma organização — bootstrap é single-shot (doc 10 §6)",
      );
    }

    /**
     * Antes de criar coisa nenhuma: a senha do administrador cumpre a política? Um `BadRequest`
     * aqui é uma mensagem no wizard; a mesma recusa depois do INSERT seria uma organização
     * criada com um administrador que não consegue entrar.
     */
    const admin = dto.admin;
    let senha: string | undefined;
    if (dto.modoIntegrado) {
      // Recusar, e não ignorar: quem manda administrador acharia que ele vale.
      if (admin !== undefined && admin !== null) {
        throw new BadRequestException(
          "no modo integrado a instalação nasce sem administrador: não envie admin",
        );
      }
    } else {
      senha = admin?.senha;
      if (!senha) throw new BadRequestException("a senha do administrador é obrigatória");
      const violacoes = violacoesDaPolitica(senha, POLITICA_PADRAO);
      if (violacoes.length > 0) throw new BadRequestException(mensagemDeViolacao(violacoes));
    }

    const organizationId = randomUUID();
    const slug = `${slugify(dto.organization.nomeExibicao)}-${organizationId.slice(0, 8)}`;
    // O domínio do e-mail alimentava `domains` da organization no Keycloak, que sumiu. A
    // validação fica: um e-mail sem domínio nunca poderia entrar depois, e recusar aqui é
    // recusar na única tela em que alguém ainda pode corrigi-lo.
    if (admin && !admin.email.includes("@")) {
      throw new ConflictException("e-mail do administrador inválido");
    }

    /**
     * Fase 15 (doc 12 §3): enriquecimento real por CNPJ — "melhor esforço" (`tryEnrich` nunca
     * lança), nunca bloqueia a instalação do tenant se a fonte externa estiver indisponível.
     *
     * F4: rodava em `Promise.all` com a criação da organization no Keycloak, que era a outra
     * chamada externa desta função. Sobrou uma só, e o paralelismo com ela.
     */
    const [enrichment, passwordHash] = await Promise.all([
      this.cnpjEnrichment.tryEnrich(dto.organization.cnpj, organizationId),
      // ~100ms de scrypt fora da transação, e não dentro: uma transação aberta segurando uma
      // conexão do pool privilegiado enquanto o CPU deriva uma chave é desperdício puro.
      senha ? hashPassword(senha) : null,
    ]);

    const teamNames = dto.teams.map((t) => t.nome);

    const resultado = await withTenant(this.bootstrapDb, { organizationId }, async (trx) => {
      // Achado MÉDIO da revisão de segurança independente da Fase 14: a checagem de
      // `hasAnyOrganization()` acima roda ANTES desta transação — sob concorrência real
      // (N requisições `POST /organizations/bootstrap` em paralelo, único endpoint público
      // sem sessão desta API), duas ou mais podiam passar pela checagem antes de qualquer
      // INSERT commitar (TOCTOU), criando múltiplas organizações reais. `pg_advisory_xact_lock`
      // serializa toda transação de bootstrap concorrente (libera sozinho no commit/rollback,
      // sem tabela/linha de lock dedicada) — a segunda requisição fica bloqueada até a
      // primeira commitar, então a releitura abaixo, agora dentro do lock, sempre vê o
      // resultado real da primeira antes de decidir se segue. Chave arbitrária fixa (não
      // depende de nenhuma linha existir ainda, ao contrário de `SELECT ... FOR UPDATE`).
      await sql`select pg_advisory_xact_lock(727001)`.execute(trx);
      if (this.config.get<string>("ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE") !== "true") {
        const already = await trx
          .selectFrom("organizations")
          .select("id")
          .limit(1)
          .executeTakeFirst();
        if (already)
          throw new ConflictException(
            "esta instalação já possui uma organização — bootstrap é single-shot (doc 10 §6)",
          );
      }

      await trx
        .insertInto("organizations")
        .values({
          id: organizationId,
          name: dto.organization.nomeExibicao,
          slug,
          legal_name: dto.organization.razaoSocial,
          tax_id: dto.organization.cnpj,
          country: dto.organization.pais,
          timezone: dto.organization.fusoHorario,
          currency: dto.organization.moeda,
          cnae_code: enrichment?.cnaeCode ?? null,
          cnae_description: enrichment?.cnaeDescription ?? null,
          cnae_secondary: JSON.stringify(enrichment?.cnaeSecondary ?? []),
          registration_status: enrichment?.registrationStatus ?? null,
          legal_nature: enrichment?.legalNature ?? null,
          company_size: enrichment?.companySize ?? null,
          address: enrichment?.address ? JSON.stringify(enrichment.address) : null,
          enrichment_source: enrichment?.source ?? null,
          enriched_at: enrichment ? new Date().toISOString() : null,
        })
        .execute();

      // Fase 1 do doc 14: os perfis de acesso de sistema (hoje 5) deixaram de ser catálogo global e passaram a
      // ser dado da organização (migration 0036) — todo tenant novo precisa nascer com eles,
      // senão "Perfis de acesso" abre vazia e nenhum convite consegue atribuir perfil.
      // Antes do usuário admin de propósito: `insertAdminUser` não referencia perfil, mas a
      // ordem deixa explícito que o catálogo da organização existe desde o primeiro INSERT.
      await this.permissionProfiles.insertSystemProfiles(trx, organizationId);
      /**
       * F4: o administrador fundador nasce COM a senha que ele mesmo escolheu no wizard, mas
       * `must_change_password` nasce `true` (ordem do dono, 19/09/2026) — a senha do wizard é
       * escolha de quem instala, não do dono do sistema, e nenhuma instalação pode deixar essa
       * credencial valendo indefinidamente sem que o titular saiba. Igual ao convidado, que já
       * recebe uma temporária.
       */
      if (admin) {
        await this.usersTeams.insertAdminUser(trx, {
          organizationId,
          email: admin.email,
          name: admin.nomeCompleto,
          passwordHash,
        });
      } else {
        await sql`select iam_nascer_integrado(${organizationId}::uuid)`.execute(trx);
      }
      await this.usersTeams.insertTeams(trx, organizationId, teamNames);
      // Fase 3 (doc 10 §6): todo tenant novo já nasce com o funil de vendas pronto — sem
      // isso, Oportunidades ficaria vazia até um passo manual de setup que não existe em
      // nenhum wireframe (doc 04/05 nunca desenharam "criar pipeline" como etapa do wizard).
      await this.pipelines.seedDefaultPipeline(trx, organizationId);
      /**
       * Fase 3 (doc 14 §2, escopo 5): as migrations 0042/0043 semearam alçadas e taxonomias das
       * organizações que já existiam. Sem estas duas linhas, toda organização criada depois
       * nasceria sem faixa de aprovação (teto de auto-aprovação 0, nenhuma alçada decidível — o
       * §4.3 item 5 de volta, só para tenants novos) e com as listas de escolha vazias.
       */
      await insertApprovalTierSeeds(trx, organizationId);
      await insertTaxonomySeeds(trx, organizationId);

      return { organizationId, slug };
    });

    /**
     * A primeira senha entra no histórico de reuso, DEPOIS do commit e fora do pool de bootstrap
     * — `cmcrm_bootstrap` só tem GRANT INSERT em `users` (migration 0003), de propósito, e dar a
     * ele acesso a `password_history` ampliaria uma role cuja única razão de existir é criar o
     * primeiro tenant.
     *
     * **Best-effort, e a escolha é consciente.** Se esta gravação falhar, o efeito é que o
     * fundador poderá reusar a primeira senha uma vez. Derrubar por isso uma instalação já
     * commitada — que `hasAnyOrganization()` impede de refazer — trocaria um incômodo por um
     * bloqueio. O erro vai para o log, não para a resposta.
     */
    if (!admin || passwordHash === null) return resultado;
    try {
      await this.auth.registrarSenhaNoHistoricoPorEmail(
        { organizationId: resultado.organizationId },
        admin.email,
        passwordHash,
      );
    } catch (erro) {
      this.logger.error(
        `organização ${resultado.organizationId} criada, mas a primeira senha não entrou no histórico de reuso: ${erro instanceof Error ? erro.message : String(erro)}`,
      );
    }

    return resultado;
  }
}
