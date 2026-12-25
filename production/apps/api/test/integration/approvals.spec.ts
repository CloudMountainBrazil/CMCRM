import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import type { TenantContext } from "db";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApprovalsModule } from "../../src/modules/approvals/approvals.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { PermissionsModule } from "../../src/modules/permissions/permissions.module.js";
import { ApprovalTiersService } from "../../src/modules/permissions/approval-tiers.service.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  setOrgDiscountThreshold,
  setOrgDiscountEscalationEnabled,
  setOrgDiscountSelfDecisionAllowed,
  setOrgTopTierCeiling,
  assignProfileBySlug,
  assignUserToTeam,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Teste de INTEGRAÇÃO real de API (Supertest, plano operacional item 5 da Fase 2): sobe um
 * NestJS real (Fastify) só com `ApprovalsModule` + `DbModule` — os módulos que ele importa
 * de verdade (`ProposalsModule`, `OpportunitiesModule`, `IdentityModule`, etc.) entram
 * juntos via DI real, nada mockado exceto `JwtAuthGuard` (a fronteira de autenticação —
 * verificar assinatura de JWT contra um Keycloak de verdade está fora do escopo deste
 * teste; a fronteira de AUTORIZAÇÃO depois dela, `BusinessWriteGuard`/`ApprovalDeciderGuard`,
 * roda de verdade, contra o banco de teste real). Cobre o fluxo real de "desconto acima do
 * limite" (doc 10 §3, Fase 9): dentro do limite aplica direto; acima, cria fila de
 * aprovação real; decisão tem efeito financeiro real na proposta.
 */
function overrideAuthAs(user: SyntheticUser, org: SyntheticOrg) {
  return {
    canActivate: (context: ExecutionContext) => {
      const req = context.switchToHttp().getRequest();
      req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
      req.authClaims = { email: user.email, sub: user.id };
      return true;
    },
  };
}

describe("approvals: fluxo real de desconto acima do limite (Supertest)", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let admin: SyntheticUser;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase02-approvals");
    admin = await createSyntheticUser(org, "admin@approvals.test", "org_admin");
    await setOrgDiscountThreshold(org, 10);
    /**
     * U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033): este `describe` autentica TODA requisição
     * como `admin` — submete E decide com a mesma identidade. Sem ligar a exceção aqui, a
     * segregação nova bloquearia (409) toda decisão da suíte ANTES de qualquer outra
     * checagem (faixa, interruptor de escalonamento etc.), que é o que os testes abaixo
     * (que não são sobre autoaprovação) continuam exercitando. A regra em si tem suíte
     * própria (`U-CRMB-14` abaixo), que liga/desliga o interruptor explicitamente.
     */
    await setOrgDiscountSelfDecisionAllowed(org, true);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        ApprovalsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(overrideAuthAs(admin, org))
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    // U-CRMB-14 (QA F2, 08/11/2026): o MESMO pipe global de `main.ts` -- sem ele, class-validator
    // nunca roda e o DTO que exige `justification` (ver decide-approval-item.dto.ts) nao e
    // exercitado, igual ao padrao ja usado em billing.spec.ts.
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("desconto DENTRO do limite: envia direto, nunca cria fila de aprovação", async () => {
    const pipelineStage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa dentro do limite");
    const opportunityId = await createSyntheticOpportunity(org, companyId, pipelineStage, "Opp 1");
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Licença", unitPrice: 1000, discountPercent: 5 },
    ]);

    const res = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token-nao-verificado-guard-mockado")
      .send({ proposalId: proposal.id })
      .expect(201);

    expect(res.body.requiresApproval).toBe(false);

    const proposalRow = await getMigratorDb()
      .selectFrom("proposals")
      .select(["status"])
      .where("id", "=", proposal.id)
      .executeTakeFirstOrThrow();
    expect(proposalRow.status).toBe("enviada");

    const listRes = await request(app.getHttpServer())
      .get("/approvals")
      .set("Authorization", "Bearer fake-token-nao-verificado-guard-mockado")
      .expect(200);
    expect(
      listRes.body.some((a: { relatedProposalId: string }) => a.relatedProposalId === proposal.id),
    ).toBe(false);
  });

  it("desconto ACIMA do limite: cria fila de aprovação real, proposta fica aguardando_aprovacao", async () => {
    const pipelineStage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa acima do limite");
    const opportunityId = await createSyntheticOpportunity(org, companyId, pipelineStage, "Opp 2");
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Licença premium", unitPrice: 5000, discountPercent: 30 },
    ]);

    const res = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token")
      .send({ proposalId: proposal.id })
      .expect(201);

    expect(res.body.requiresApproval).toBe(true);
    expect(res.body.approval.status).toBe("pendente");
    expect(res.body.approval.items).toHaveLength(1);

    const proposalRow = await getMigratorDb()
      .selectFrom("proposals")
      .select(["status"])
      .where("id", "=", proposal.id)
      .executeTakeFirstOrThrow();
    expect(proposalRow.status).toBe("aguardando_aprovacao");

    // uma segunda submissão enquanto a primeira está pendente é 400 real, não duplica a fila
    // (índice único parcial, achado documentado no próprio ApprovalsService).
    await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token")
      .send({ proposalId: proposal.id })
      .expect(400);
  });

  // CMCRM-P4-001 (Alto, decidido em 12/08/2026 no fechamento do programa): antes desta
  // correção, este teste esperava 200 -- um único gestor-comercial aprovava sozinho um
  // desconto de 25% mesmo com o teto da organização configurado em 10%, sem NENHUM segundo
  // nível de alçada. Decisão do dono do produto: bloquear a aprovação de 1 nível para
  // qualquer item acima do teto (não existe hoje uma segunda alçada real) -- como
  // `submitForSending` só cria fila de aprovação para itens JÁ acima do teto, isso significa
  // que a aprovação de 1 nível fica bloqueada por design para todo item que chega a este
  // fluxo, até uma segunda alçada existir (fora do escopo desta correção).
  /**
   * **Prova do fix da pendência §4.3 item 5** (Fase 3, doc 14 §2 escopo 5).
   *
   * Antes desta fase este teste afirmava o contrário: aprovar um item acima do teto dava 403,
   * porque o único teto existente era simultaneamente o que colocava o item na fila e o que
   * impedia aprová-lo — a fila só permitia REJEITAR. Agora quem decide é a FAIXA: 25% cai na
   * faixa 2 (10-30%), que exige `approvals.decide`, e um Gestor Comercial de verdade aprova.
   *
   * O usuário aqui é um `member` com o perfil `gestor-comercial` de propósito — `org_admin`
   * passaria por ser papel estrutural e não provaria nada sobre a alçada.
   */
  /**
   * **Prova do fix da pendência §4.3 item 5** (Fase 3, doc 14 §2 escopo 5), no fluxo HTTP real.
   *
   * Antes desta fase este teste afirmava o contrário: aprovar um item acima do teto dava 403,
   * porque o único teto existente era simultaneamente o que colocava o item na fila e o que
   * impedia aprová-lo — a fila só permitia REJEITAR. Agora quem decide é a FAIXA: com o teto de
   * auto-aprovação em 10%, um item de 25% cai na faixa 2 e **é aprovável**, com efeito
   * financeiro real (o desconto sobrevive em 25%, não é capado).
   */
  it("aprovar item na faixa 2: aprovação real com efeito financeiro (fila deixa de ser só-rejeitar)", async () => {
    const pipelineStage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa faixa 2");
    const opportunityId = await createSyntheticOpportunity(org, companyId, pipelineStage, "Opp 3");
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Licença enterprise", unitPrice: 8000, discountPercent: 25 },
    ]);

    const submit = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token")
      .send({ proposalId: proposal.id })
      .expect(201);
    const approvalId = submit.body.approval.id;
    const itemId = submit.body.approval.items[0].id;

    await request(app.getHttpServer())
      .patch(`/approvals/${approvalId}/items/${itemId}`)
      .set("Authorization", "Bearer fake-token")
      .send({ decision: "aprovado", justification: "motivo de teste" })
      .expect(200);

    const itemRow = await getMigratorDb()
      .selectFrom("proposal_items")
      .select(["discount_approved", "discount_percent"])
      .where("id", "=", proposal.itemIds[0])
      .executeTakeFirstOrThrow();
    expect(itemRow.discount_approved).toBe(true);
    expect(Number(itemRow.discount_percent)).toBe(25);

    const proposalRow = await getMigratorDb()
      .selectFrom("proposals")
      .select(["status"])
      .where("id", "=", proposal.id)
      .executeTakeFirstOrThrow();
    expect(proposalRow.status).toBe("enviada");
  });

  /**
   * U-CRMB-18 (QA F3, 09/11/2026, CMCRM-045) -- a notificacao "Aprovacao pendente: ..."
   * (criada por `notifyOrgAdminsOfApproval` no submit) ficava com `read_at` nulo para sempre
   * depois do item ser decidido, porque nada no fluxo de decisao a resolvia -- so o clique no
   * sino (`PATCH /notifications/:id/read`) fazia isso, nunca a decisao em si.
   *
   * CMCRM-F4-007 (QA F4, 10/11/2026): marcar lida resolvia o sino, mas o TITULO continuava
   * "Aprovacao pendente: ..." para sempre -- quem abria a notificacao depois de decidida lia
   * uma frase que ja nao era verdade.
   */
  it("decidir o unico item da aprovacao resolve (marca lida) e atualiza o titulo da notificacao real ligada a ela", async () => {
    const pipelineStage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa notificacao resolvida");
    const opportunityId = await createSyntheticOpportunity(
      org,
      companyId,
      pipelineStage,
      "Opp notificacao",
    );
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Licença enterprise", unitPrice: 8000, discountPercent: 25 },
    ]);

    const submit = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token")
      .send({ proposalId: proposal.id })
      .expect(201);
    const approvalId = submit.body.approval.id;
    const itemId = submit.body.approval.items[0].id;

    const antesDeDecidir = await getMigratorDb()
      .selectFrom("notifications")
      .select(["id", "read_at", "title"])
      .where("source_table", "=", "approvals")
      .where("source_id", "=", approvalId)
      .execute();
    expect(antesDeDecidir.length).toBeGreaterThan(0);
    expect(antesDeDecidir.every((n) => n.read_at === null)).toBe(true);
    expect(antesDeDecidir.every((n) => n.title.startsWith("Aprovação pendente:"))).toBe(true);

    await request(app.getHttpServer())
      .patch(`/approvals/${approvalId}/items/${itemId}`)
      .set("Authorization", "Bearer fake-token")
      .send({ decision: "aprovado", justification: "motivo de teste" })
      .expect(200);

    const depoisDeDecidir = await getMigratorDb()
      .selectFrom("notifications")
      .select(["id", "read_at", "title"])
      .where("source_table", "=", "approvals")
      .where("source_id", "=", approvalId)
      .execute();
    expect(depoisDeDecidir).toHaveLength(antesDeDecidir.length);
    expect(depoisDeDecidir.every((n) => n.read_at !== null)).toBe(true);
    expect(depoisDeDecidir.every((n) => n.title.startsWith("Aprovação aprovada:"))).toBe(true);
    expect(depoisDeDecidir.every((n) => !n.title.includes("pendente"))).toBe(true);
  });

  /**
   * **Fase 8 (doc 14 §8.2, D30) — a mudança central da fase.** Quem decide não é mais "qualquer
   * usuário com a capacidade da faixa" — é SEMPRE o gestor real do vendedor que criou a
   * proposta (`teams.manager_user_id`, resolvido a partir de `proposals.created_by_user_id`). A
   * capacidade continua exigida, mas só DO gestor real: ele precisa SER o gestor E TER a
   * alçada.
   *
   * Cenário: `vendedorA` está numa equipe gerida por `gestor` (tem `approvals.decide`, não tem
   * `approvals.decide.exception`); `vendedorB` está numa OUTRA equipe gerida por `diretor` (tem
   * `approvals.decide.exception`) — duas equipes porque `teams.manager_user_id` é uma pessoa só
   * por equipe, e o teste precisa comparar os dois gestores.
   *
   * Por que aqui e não por HTTP: `approvals` herda o recorte de visibilidade de `opportunities`,
   * então um `member` que não é dono da oportunidade sintética recebe 404 antes de qualquer
   * checagem de alçada — o 404 é o recorte funcionando, não a alçada. O gate de identidade é o
   * que mudou nesta fase, e é ele que este teste isola. O recorte por escopo já tem cobertura
   * própria (`tenant-isolation.spec.ts`, e o último teste deste arquivo).
   */
  it("faixa 2/3: só o gestor real do vendedor decide, e só se tiver a alçada da faixa (Fase 8)", async () => {
    const gestor = await createSyntheticUser(org, "gestor-real@approvals.test", "member");
    await assignProfileBySlug(org, gestor.id, "gestor-comercial");
    const diretor = await createSyntheticUser(org, "diretor-real@approvals.test", "member");
    await assignProfileBySlug(org, diretor.id, "diretor-comercial");
    const outroGestor = await createSyntheticUser(org, "outro-gestor@approvals.test", "member");
    await assignProfileBySlug(org, outroGestor.id, "gestor-comercial");

    const vendedorA = await createSyntheticUser(org, "vendedorA@approvals.test", "member");
    const equipeA = await createSyntheticTeam(org, "Equipe A (Fase 8)", gestor.id);
    await assignUserToTeam(vendedorA.id, equipeA);

    const vendedorB = await createSyntheticUser(org, "vendedorB@approvals.test", "member");
    const equipeB = await createSyntheticTeam(org, "Equipe B (Fase 8)", diretor.id);
    await assignUserToTeam(vendedorB.id, equipeB);

    const vendedorSemGestor = await createSyntheticUser(
      org,
      "vendedor-sem-gestor@approvals.test",
      "member",
    );
    const equipeSemGestor = await createSyntheticTeam(org, "Equipe sem gestor (Fase 8)");
    await assignUserToTeam(vendedorSemGestor.id, equipeSemGestor);

    const tiersRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, PermissionsModule],
    }).compile();
    const tiers = tiersRef.get(ApprovalTiersService);
    const ctx = { organizationId: org.id } as TenantContext;

    try {
      // Faixa 2 (10-30% com o teto da suíte): o gestor REAL de vendedorA decide.
      const tier2 = await tiers.assertCanDecideDiscount(ctx, gestor.email, 25, vendedorA.id);
      expect(tier2.requiredCapability).toBe("approvals.decide");

      // Faixa 3 (30-50%): o MESMO gestor é o real, mas só tem `approvals.decide` — sem
      // hierarquia recursiva de equipes, não há "gestor do gestor" para escalonar (limitação
      // documentada no fechamento da Fase 8).
      await expect(
        tiers.assertCanDecideDiscount(ctx, gestor.email, 35, vendedorA.id),
      ).rejects.toThrow(/gestor deste vendedor.*não tem a alçada exigida/);

      // Alguém com a capacidade CERTA para a faixa 2 (outroGestor tem approvals.decide, igual
      // gestor) mas que NÃO é o gestor real de vendedorA é recusado — é isto que muda na Fase 8.
      await expect(
        tiers.assertCanDecideDiscount(ctx, outroGestor.email, 25, vendedorA.id),
      ).rejects.toThrow(/só o gestor direto do vendedor/);

      // vendedorB é gerido por `diretor`, que TEM approvals.decide.exception — a faixa 3 é
      // decidível quando o gestor real também tem a alçada certa.
      const tier3 = await tiers.assertCanDecideDiscount(ctx, diretor.email, 35, vendedorB.id);
      expect(tier3.requiredCapability).toBe("approvals.decide.exception");
      expect(tier3.deadlineHours).toBe(48);

      // Vendedor sem gestor configurado: ninguém além de org_admin decide.
      await expect(
        tiers.assertCanDecideDiscount(ctx, gestor.email, 25, vendedorSemGestor.id),
      ).rejects.toThrow(/não tem um gestor configurado/);

      // `org_admin` é papel estrutural e passa em qualquer faixa, com ou sem vendedor
      // resolvível (mesma postura de `assertCapability`) — registrado para não parecer acidente.
      const asAdmin = await tiers.assertCanDecideDiscount(ctx, admin.email, 35, vendedorA.id);
      expect(asAdmin.level).toBe(3);
      const asAdminNoCreator = await tiers.assertCanDecideDiscount(ctx, admin.email, 35, null);
      expect(asAdminNoCreator.level).toBe(3);

      // Acima da última faixa: ninguém decide, nem o admin.
      await expect(tiers.assertCanDecideDiscount(ctx, admin.email, 80, null)).rejects.toThrow(
        /acima da última alçada/,
      );

      // Dentro da faixa automática: não há o que decidir.
      await expect(tiers.assertCanDecideDiscount(ctx, admin.email, 5, null)).rejects.toThrow(
        /aprovação automática/,
      );
    } finally {
      await tiersRef.close();
    }
  });

  /**
   * **Fase 8 (doc 14 §8.2, D30, migration 0063)** — o interruptor por organização. Prova o
   * segundo critério de aceite da fase: desligado, a fila volta a só permitir rejeitar, mesmo
   * para `org_admin` (que sempre passaria em qualquer faixa) — comportamento idêntico ao que a
   * fila tinha antes da Fase 3 (§4.3 item 5).
   */
  it("interruptor desligado: ninguém aprova acima do teto, nem org_admin — só rejeitar continua funcionando", async () => {
    await setOrgDiscountEscalationEnabled(org, false);
    try {
      const pipelineStage = await createSyntheticPipelineStage(org);
      const companyId = await createSyntheticCompany(org, "Empresa interruptor desligado");
      const opportunityId = await createSyntheticOpportunity(
        org,
        companyId,
        pipelineStage,
        "Opp interruptor desligado",
      );
      const proposal = await createSyntheticProposal(org, opportunityId, [
        { description: "Licença", unitPrice: 4000, discountPercent: 25 },
      ]);

      const submit = await request(app.getHttpServer())
        .post("/approvals/proposal-submissions")
        .set("Authorization", "Bearer fake-token")
        .send({ proposalId: proposal.id })
        .expect(201);
      const approvalId = submit.body.approval.id;
      const itemId = submit.body.approval.items[0].id;

      // org_admin — que sempre passaria em qualquer faixa — é recusado enquanto o interruptor
      // estiver desligado.
      await request(app.getHttpServer())
        .patch(`/approvals/${approvalId}/items/${itemId}`)
        .set("Authorization", "Bearer fake-token")
        .send({ decision: "aprovado", justification: "motivo de teste" })
        .expect(403);

      // Rejeitar continua funcionando exatamente como hoje — capa no teto de auto-aprovação
      // atual da suíte (10%, ajustado em `beforeAll`).
      await request(app.getHttpServer())
        .patch(`/approvals/${approvalId}/items/${itemId}`)
        .set("Authorization", "Bearer fake-token")
        .send({ decision: "rejeitado", justification: "motivo de teste" })
        .expect(200);

      const itemRow = await getMigratorDb()
        .selectFrom("proposal_items")
        .select(["discount_approved", "discount_percent"])
        .where("id", "=", proposal.itemIds[0])
        .executeTakeFirstOrThrow();
      expect(itemRow.discount_approved).toBe(false);
      expect(Number(itemRow.discount_percent)).toBe(10);
    } finally {
      await setOrgDiscountEscalationEnabled(org, true);
    }
  });

  it("acima da última faixa: envio recusado (400), nenhuma fila criada", async () => {
    const pipelineStage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa acima do teto");
    const opportunityId = await createSyntheticOpportunity(org, companyId, pipelineStage, "Opp 3d");
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Licença enterprise", unitPrice: 8000, discountPercent: 60 },
    ]);

    await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token")
      .send({ proposalId: proposal.id })
      .expect(400);

    const queued = await getMigratorDb()
      .selectFrom("approvals")
      .select(["id"])
      .where("related_proposal_id", "=", proposal.id)
      .execute();
    expect(queued).toHaveLength(0);

    const proposalRow = await getMigratorDb()
      .selectFrom("proposals")
      .select(["status"])
      .where("id", "=", proposal.id)
      .executeTakeFirstOrThrow();
    expect(proposalRow.status).toBe("rascunho");
  });

  /**
   * O teto é lido do banco a cada decisão, nunca congelado no momento do envio. Reescrito na
   * Fase 3 para exercitar o limite que hoje de fato bloqueia: o teto da ÚLTIMA faixa. Antes
   * desta fase o mesmo teste elevava o teto único para liberar uma aprovação que só era
   * bloqueada porque não existia segunda alçada — condição que deixou de existir.
   */
  it("teto da última faixa é reavaliado em tempo real: baixá-lo bloqueia o envio, elevá-lo libera", async () => {
    const pipelineStage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa teto reavaliado");
    const opportunityId = await createSyntheticOpportunity(org, companyId, pipelineStage, "Opp 3b");
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Licença enterprise", unitPrice: 8000, discountPercent: 35 },
    ]);

    // Teto da última faixa abaixado para 34%: 35% deixa de ser coberto por qualquer alçada.
    // (34 e não 30 porque a faixa 3 começa em 30 e o check `approval_tiers_range_valid` da
    // migration 0042 exige `max_percent > min_percent` — a constraint está certa; o teste é que
    // precisava de um valor dentro da faixa.)
    await setOrgTopTierCeiling(org, 34);
    await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token")
      .send({ proposalId: proposal.id })
      .expect(400);

    // Dono da organização eleva o teto de exceção para 50% — decisão de negócio real, fora
    // deste fluxo. A checagem usa o valor ATUAL do banco, por isso o mesmo envio agora passa.
    await setOrgTopTierCeiling(org, 50);
    const submit = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token")
      .send({ proposalId: proposal.id })
      .expect(201);
    expect(submit.body.approval.items).toHaveLength(1);

    const proposalRow = await getMigratorDb()
      .selectFrom("proposals")
      .select(["status"])
      .where("id", "=", proposal.id)
      .executeTakeFirstOrThrow();
    expect(proposalRow.status).toBe("aguardando_aprovacao");
  });

  it("rejeitar o item: desconto real é CAPADO no limite da organização, não zerado", async () => {
    const pipelineStage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa aprovação rejeitada");
    const opportunityId = await createSyntheticOpportunity(org, companyId, pipelineStage, "Opp 4");
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Licença corporate", unitPrice: 3000, discountPercent: 40 },
    ]);

    const submit = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token")
      .send({ proposalId: proposal.id })
      .expect(201);
    const approvalId = submit.body.approval.id;
    const itemId = submit.body.approval.items[0].id;

    await request(app.getHttpServer())
      .patch(`/approvals/${approvalId}/items/${itemId}`)
      .set("Authorization", "Bearer fake-token")
      .send({ decision: "rejeitado", justification: "motivo de teste" })
      .expect(200);

    const itemRow = await getMigratorDb()
      .selectFrom("proposal_items")
      .select(["discount_approved", "discount_percent"])
      .where("id", "=", proposal.itemIds[0])
      .executeTakeFirstOrThrow();
    expect(itemRow.discount_approved).toBe(false);
    // capado no limite real da organização (10%), nunca no valor bruto solicitado (40%) nem
    // zerado — efeito financeiro real e específico, não um "cancelamento" genérico.
    expect(Number(itemRow.discount_percent)).toBe(10);

    // O cartão diz o cliente e o negócio; o decidido diz quem decidiu.
    const fila = await request(app.getHttpServer())
      .get("/approvals")
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    const cartao = (fila.body as Array<Record<string, unknown>>).find(
      (a) => a.id === approvalId,
    ) as {
      companyName: string;
      opportunityName: string;
      items: Array<{ decidedByUserName: string | null }>;
    };
    expect(cartao.companyName).toBe("Empresa aprovação rejeitada");
    expect(cartao.opportunityName).toBe("Opp 4");
    expect(cartao.items[0]?.decidedByUserName).toBeTruthy();
  });

  it("aprovação de outro tenant: 404 real, nunca vaza dado nem deixa decidir (isolamento cross-tenant no próprio fluxo de negócio)", async () => {
    const otherOrg = await createSyntheticOrg("fase02-approvals-other");
    const otherAdmin = await createSyntheticUser(otherOrg, "admin@other.test", "org_admin");
    try {
      const pipelineStage = await createSyntheticPipelineStage(org);
      const companyId = await createSyntheticCompany(org, "Empresa do tenant A");
      const opportunityId = await createSyntheticOpportunity(
        org,
        companyId,
        pipelineStage,
        "Opp 5",
      );
      const proposal = await createSyntheticProposal(org, opportunityId, [
        { description: "Item", unitPrice: 1000, discountPercent: 50 },
      ]);
      const submit = await request(app.getHttpServer())
        .post("/approvals/proposal-submissions")
        .set("Authorization", "Bearer fake-token")
        .send({ proposalId: proposal.id })
        .expect(201);
      const approvalId = submit.body.approval.id;

      const moduleRefOther = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true }),
          EventEmitterModule.forRoot(),
          DbModule,
          ApprovalsModule,
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue(overrideAuthAs(otherAdmin, otherOrg))
        .compile();
      const otherApp = moduleRefOther.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      await otherApp.init();
      await otherApp.getHttpAdapter().getInstance().ready();
      try {
        const res = await request(otherApp.getHttpServer())
          .get(`/approvals/${approvalId}`)
          .set("Authorization", "Bearer fake-token")
          .expect(404);
        expect(res.body.message).toMatch(/não encontrada/);
      } finally {
        await otherApp.close();
      }
    } finally {
      await deleteSyntheticOrg(otherOrg.id);
    }
  });

  /**
   * U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033) — D-AUTOAPROVACAO (dono, 08/11/2026): "PROIBIR
   * o solicitante de decidir o próprio desconto; exceção CONFIGURÁVEL nas regras comerciais
   * (approval-settings); toda decisão exige justificativa". Neste `describe`, `admin` é
   * sempre quem submete E quem decide (única identidade autenticada) — o cenário real de
   * autoaprovação sem precisar de um segundo usuário.
   */
  describe("U-CRMB-14: segregação de quem decide a própria aprovação de desconto (CMCRM-033)", () => {
    it("exceção desligada (default): quem solicitou não decide a própria — 409, nem aprovar nem rejeitar", async () => {
      await setOrgDiscountSelfDecisionAllowed(org, false);
      try {
        const pipelineStage = await createSyntheticPipelineStage(org);
        const companyId = await createSyntheticCompany(org, "Empresa autoaprovação bloqueada");
        const opportunityId = await createSyntheticOpportunity(
          org,
          companyId,
          pipelineStage,
          "Opp autoaprovação bloqueada",
        );
        const proposal = await createSyntheticProposal(org, opportunityId, [
          { description: "Licença", unitPrice: 4000, discountPercent: 25 },
        ]);

        const submit = await request(app.getHttpServer())
          .post("/approvals/proposal-submissions")
          .set("Authorization", "Bearer fake-token")
          .send({ proposalId: proposal.id })
          .expect(201);
        const approvalId = submit.body.approval.id;
        const itemId = submit.body.approval.items[0].id;
        // `admin` é quem acabou de submeter (mesma identidade autenticada da suíte inteira).
        expect(submit.body.approval.requestedByUserId).toBe(admin.id);
        // A tela nasce com o botão travado pela mesma regra que recusa abaixo.
        const visto = await request(app.getHttpServer())
          .get(`/approvals/${approvalId}`)
          .set("Authorization", "Bearer fake-token")
          .expect(200);
        expect(visto.body.viewerIsRequester).toBe(true);
        // ...e o contador não o cobra de quem pediu.
        const contar = async () =>
          (
            await request(app.getHttpServer())
              .get("/approvals/pending-count")
              .set("Authorization", "Bearer fake-token")
              .expect(200)
          ).body.count as number;
        const semEle = await contar();
        await setOrgDiscountSelfDecisionAllowed(org, true);
        expect(await contar()).toBeGreaterThan(semEle);
        await setOrgDiscountSelfDecisionAllowed(org, false);

        const res = await request(app.getHttpServer())
          .patch(`/approvals/${approvalId}/items/${itemId}`)
          .set("Authorization", "Bearer fake-token")
          .send({ decision: "aprovado", justification: "motivo de teste" })
          .expect(409);
        expect(res.body.message).toMatch(/não pode decidir o próprio desconto/);

        // Rejeitar a própria também é recusado — a regra é sobre QUEM decide, não sobre o
        // sentido da decisão.
        const resRejeitar = await request(app.getHttpServer())
          .patch(`/approvals/${approvalId}/items/${itemId}`)
          .set("Authorization", "Bearer fake-token")
          .send({ decision: "rejeitado", justification: "motivo de teste" })
          .expect(409);
        expect(resRejeitar.body.message).toMatch(/não pode decidir o próprio desconto/);

        const itemRow = await getMigratorDb()
          .selectFrom("approval_items")
          .select(["status"])
          .where("id", "=", itemId)
          .executeTakeFirstOrThrow();
        expect(itemRow.status).toBe("pendente");
      } finally {
        await setOrgDiscountSelfDecisionAllowed(org, true);
      }
    });

    it("sem justificativa: 400, mesmo quando a exceção de autoaprovação está ligada", async () => {
      const pipelineStage = await createSyntheticPipelineStage(org);
      const companyId = await createSyntheticCompany(org, "Empresa sem justificativa");
      const opportunityId = await createSyntheticOpportunity(
        org,
        companyId,
        pipelineStage,
        "Opp sem justificativa",
      );
      const proposal = await createSyntheticProposal(org, opportunityId, [
        { description: "Licença", unitPrice: 4000, discountPercent: 25 },
      ]);

      const submit = await request(app.getHttpServer())
        .post("/approvals/proposal-submissions")
        .set("Authorization", "Bearer fake-token")
        .send({ proposalId: proposal.id })
        .expect(201);
      const approvalId = submit.body.approval.id;
      const itemId = submit.body.approval.items[0].id;

      // `setOrgDiscountSelfDecisionAllowed(org, true)` já está em vigor (herdado do
      // `beforeAll`) — ainda assim, sem `justification`, a validação do DTO recusa (400)
      // antes de a decisão ser considerada.
      const res = await request(app.getHttpServer())
        .patch(`/approvals/${approvalId}/items/${itemId}`)
        .set("Authorization", "Bearer fake-token")
        .send({ decision: "aprovado" })
        .expect(400);
      expect(res.body.message).toBeDefined();

      const itemRow = await getMigratorDb()
        .selectFrom("approval_items")
        .select(["status"])
        .where("id", "=", itemId)
        .executeTakeFirstOrThrow();
      expect(itemRow.status).toBe("pendente");
    });

    it("exceção ligada: quem solicitou decide a própria, com justificativa — efeito real", async () => {
      const pipelineStage = await createSyntheticPipelineStage(org);
      const companyId = await createSyntheticCompany(org, "Empresa autoaprovação permitida");
      const opportunityId = await createSyntheticOpportunity(
        org,
        companyId,
        pipelineStage,
        "Opp autoaprovação permitida",
      );
      const proposal = await createSyntheticProposal(org, opportunityId, [
        { description: "Licença", unitPrice: 4000, discountPercent: 25 },
      ]);

      const submit = await request(app.getHttpServer())
        .post("/approvals/proposal-submissions")
        .set("Authorization", "Bearer fake-token")
        .send({ proposalId: proposal.id })
        .expect(201);
      const approvalId = submit.body.approval.id;
      const itemId = submit.body.approval.items[0].id;

      // `discount_self_decision_allowed` já está `true` (herdado do `beforeAll`) — a mesma
      // identidade que submeteu agora decide, com justificativa.
      await request(app.getHttpServer())
        .patch(`/approvals/${approvalId}/items/${itemId}`)
        .set("Authorization", "Bearer fake-token")
        .send({ decision: "aprovado", justification: "desconto combinado com o cliente em call" })
        .expect(200);

      const itemRow = await getMigratorDb()
        .selectFrom("approval_items")
        .select(["status", "decision_justification"])
        .where("id", "=", itemId)
        .executeTakeFirstOrThrow();
      expect(itemRow.status).toBe("aprovado");
      expect(itemRow.decision_justification).toBe("desconto combinado com o cliente em call");
    });
  });
});
