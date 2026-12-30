import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NotificationsModule } from "../../src/modules/notifications/notifications.module.js";
import { NotificationsService } from "../../src/modules/notifications/notifications.service.js";
import { DbModule } from "../../src/db/db.module.js";
import { ActivitiesModule } from "../../src/modules/activities/activities.module.js";
import { ActivitiesService } from "../../src/modules/activities/activities.service.js";
import { CommunicationsModule } from "../../src/modules/communications/communications.module.js";
import { CommunicationsService } from "../../src/modules/communications/communications.service.js";
import { DocumentsModule } from "../../src/modules/documents/documents.module.js";
import { DocumentsService } from "../../src/modules/documents/documents.service.js";
import { MeetingsModule } from "../../src/modules/meetings/meetings.module.js";
import { MeetingsService } from "../../src/modules/meetings/meetings.service.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { SearchModule } from "../../src/modules/search/search.module.js";
import { SearchService } from "../../src/modules/search/search.service.js";
import { TasksModule } from "../../src/modules/tasks/tasks.module.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import {
  assignProfileBySlug,
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticTask,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * R5-02 — a carteira vale a ATUAL, na leitura e na decisão. A conta (empresa e oportunidade) troca
 * de vendedor entre abrir e confirmar: o antigo perde, o novo encontra a pendência.
 */
const TOKEN = "Transferida";

describe("R5-02: registro da conta segue o responsável atual", () => {
  let org: SyntheticOrg;
  let outra: SyntheticOrg;
  let app: NestFastifyApplication;
  let antigo: SyntheticUser;
  let novo: SyntheticUser;
  let gestorAntigo: SyntheticUser;
  let gestorNovo: SyntheticUser;
  let preVendas: SyntheticUser;
  let admin: SyntheticUser;
  let deFora: SyntheticUser;
  let company: string;
  let opportunity: string;
  let ids: Record<"task" | "activity" | "meeting" | "communication" | "document", string>;
  let tasks: TasksService;
  let activities: ActivitiesService;
  let meetings: MeetingsService;
  let communications: CommunicationsService;
  let documents: DocumentsService;
  let notifications: NotificationsService;
  let search: SearchService;
  let opportunities: OpportunitiesService;

  async function member(email: string, slug: string): Promise<SyntheticUser> {
    const user = await createSyntheticUser(org, email, "member");
    await assignProfileBySlug(org, user.id, slug);
    return user;
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("r5-02");
    outra = await createSyntheticOrg("r5-02-outra");
    antigo = await member("antigo@r502.test", "executivo-comercial");
    novo = await member("novo@r502.test", "executivo-comercial");
    gestorAntigo = await member("gestor-antigo@r502.test", "gestor-comercial");
    gestorNovo = await member("gestor-novo@r502.test", "gestor-comercial");
    preVendas = await member("pre@r502.test", "pre-vendas");
    admin = await createSyntheticUser(org, "admin@r502.test", "org_admin");
    deFora = await createSyntheticUser(outra, "fora@r502.test", "member");
    await assignProfileBySlug(outra, deFora.id, "executivo-comercial");
    await assignUserToTeam(antigo.id, await createSyntheticTeam(org, "A", gestorAntigo.id));
    await assignUserToTeam(novo.id, await createSyntheticTeam(org, "B", gestorNovo.id));

    const db = getMigratorDb();
    company = await createSyntheticCompany(org, `Empresa ${TOKEN}`);
    const stage = await createSyntheticPipelineStage(org);
    opportunity = await createSyntheticOpportunity(org, company, stage, `Negócio ${TOKEN}`);
    for (const [tabela, id] of [
      ["companies", company],
      ["opportunities", opportunity],
    ] as const) {
      await db.updateTable(tabela).set({ owner_user_id: antigo.id }).where("id", "=", id).execute();
    }
    const tarefa = (title: string, createdByUserId: string) =>
      createSyntheticTask(org, {
        title,
        companyId: company,
        assigneeUserId: antigo.id,
        createdByUserId,
      });
    const base = { organization_id: org.id, company_id: company };
    ids = {
      task: await tarefa(`Tarefa ${TOKEN}`, antigo.id),
      activity: (
        await db
          .insertInto("activities")
          .values({ ...base, kind: "nota", subject: "nota", created_by_user_id: antigo.id })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id,
      meeting: (
        await db
          .insertInto("meetings")
          .values({
            ...base,
            title: "Reunião",
            scheduled_at: new Date().toISOString(),
            created_by_user_id: antigo.id,
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id,
      communication: (
        await db
          .insertInto("communications")
          .values({
            ...base,
            contact_name: "Contato",
            assignee_user_id: antigo.id,
            created_by_user_id: antigo.id,
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id,
      document: (
        await db
          .insertInto("documents")
          .values({
            organization_id: org.id,
            opportunity_id: opportunity,
            file_name: "proposta.pdf",
            storage_key: `teste/${org.id}/r502.pdf`,
            declared_mime_type: "application/pdf",
            size_bytes: 10,
            uploaded_by_user_id: antigo.id,
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id,
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        ActivitiesModule,
        CommunicationsModule,
        DocumentsModule,
        MeetingsModule,
        NotificationsModule,
        OpportunitiesModule,
        SearchModule,
        TasksModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    tasks = app.get(TasksService);
    activities = app.get(ActivitiesService);
    meetings = app.get(MeetingsService);
    communications = app.get(CommunicationsService);
    documents = app.get(DocumentsService);
    notifications = app.get(NotificationsService);
    search = app.get(SearchService);
    opportunities = app.get(OpportunitiesService);
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outra.id);
    await closeTestDbConnections();
  });

  /** Quais dos cinco registros a pessoa lista E abre pelo endereço direto. */
  async function alcance(user: SyntheticUser, o = org): Promise<string[]> {
    const ctx = tenantOf(o, user);
    const servicos = {
      task: tasks,
      activity: activities,
      meeting: meetings,
      communication: communications,
      document: documents,
    };
    const vistos: string[] = [];
    for (const [nome, servico] of Object.entries(servicos)) {
      const id = ids[nome as keyof typeof ids];
      const lista = (await servico.list(ctx, user.email, {})) as { id: string }[];
      const abre = await servico.findById(ctx, user.email, id).then(
        () => true,
        (e: unknown) => {
          if (e instanceof NotFoundException) return false;
          throw e;
        },
      );
      const listado = lista.some((r) => r.id === id);
      expect(`${nome} lista=${listado}`).toBe(`${nome} lista=${abre}`);
      if (abre) vistos.push(nome);
    }
    return vistos;
  }

  const TUDO = ["task", "activity", "meeting", "communication", "document"];
  const meuDia = async (user: SyntheticUser) => {
    const dia = await tasks.listMyDay(tenantOf(org, user), user.email);
    return [...dia.overdue, ...dia.dueToday].map((t) => t.id);
  };

  it("antes da transferência, o responsável e o gestor dele alcançam tudo", async () => {
    await getMigratorDb()
      .updateTable("tasks")
      .set({ due_at: new Date().toISOString() })
      .where("id", "=", ids.task)
      .execute();
    expect(await alcance(antigo)).toEqual(TUDO);
    expect(await alcance(gestorAntigo)).toEqual(TUDO);
    expect(await alcance(novo)).toEqual([]);
    expect(await meuDia(antigo)).toContain(ids.task);
  });

  it("transferida entre abrir e confirmar: o antigo não confirma nada", async () => {
    const ctx = tenantOf(org, antigo);
    await tasks.findById(ctx, antigo.email, ids.task); // abriu
    for (const [tabela, id] of [
      ["companies", company],
      ["opportunities", opportunity],
    ] as const) {
      await getMigratorDb()
        .updateTable(tabela)
        .set({ owner_user_id: novo.id })
        .where("id", "=", id)
        .execute();
    }
    const nf = NotFoundException;
    await expect(
      tasks.update(ctx, antigo.email, ids.task, { status: "concluida" }),
    ).rejects.toBeInstanceOf(nf);
    await expect(
      activities.update(ctx, antigo.email, ids.activity, { subject: "x" }),
    ).rejects.toBeInstanceOf(nf);
    await expect(
      meetings.update(ctx, antigo.email, ids.meeting, { title: "x" }),
    ).rejects.toBeInstanceOf(nf);
    await expect(
      communications.update(ctx, antigo.email, ids.communication, { subject: "x" }),
    ).rejects.toBeInstanceOf(nf);
    await expect(documents.getDownloadUrl(ctx, antigo.email, ids.document)).rejects.toBeInstanceOf(
      nf,
    );
  });

  it("o antigo e o gestor dele perdem leitura, fila do dia e busca", async () => {
    expect(await alcance(antigo)).toEqual([]);
    expect(await alcance(gestorAntigo)).toEqual([]);
    expect(await meuDia(antigo)).not.toContain(ids.task);
    expect(await search.search(tenantOf(org, antigo), antigo.email, TOKEN, 10)).toEqual([]);
  });

  it("o novo responsável e o gestor dele encontram a pendência e a concluem", async () => {
    expect(await alcance(novo)).toEqual(TUDO);
    expect(await alcance(gestorNovo)).toEqual(TUDO);
    const feita = await tasks.update(tenantOf(org, novo), novo.email, ids.task, {
      status: "concluida",
    });
    expect(feita.status).toBe("concluida");
  });

  it("tarefa delegada DEPOIS da transferência continua com quem a recebeu", async () => {
    const delegada = await createSyntheticTask(org, {
      title: "Delegada pela administração",
      companyId: company,
      assigneeUserId: antigo.id,
      createdByUserId: admin.id,
    });
    await expect(
      tasks.findById(tenantOf(org, antigo), antigo.email, delegada),
    ).resolves.toMatchObject({ id: delegada });
  });

  it("com negócio ainda na conta, quem perdeu só a empresa mantém o que fez", async () => {
    const db = getMigratorDb();
    const empresa = await createSyntheticCompany(org, "Conta dividida");
    const stage = await createSyntheticPipelineStage(org);
    const negocio = await createSyntheticOpportunity(org, empresa, stage, "Fica com o antigo");
    for (const [tabela, id] of [
      ["companies", empresa],
      ["opportunities", negocio],
    ] as const) {
      await db.updateTable(tabela).set({ owner_user_id: antigo.id }).where("id", "=", id).execute();
    }
    const tarefa = await createSyntheticTask(org, {
      title: "Na conta dividida",
      companyId: empresa,
      assigneeUserId: antigo.id,
      createdByUserId: antigo.id,
    });
    await db
      .updateTable("companies")
      .set({ owner_user_id: novo.id })
      .where("id", "=", empresa)
      .execute();
    await expect(
      tasks.findById(tenantOf(org, antigo), antigo.email, tarefa),
    ).resolves.toMatchObject({ id: tarefa });
    await expect(tasks.findById(tenantOf(org, novo), novo.email, tarefa)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it("aviso antigo não revela o nome novo do negócio a quem o perdeu", async () => {
    await notifications.create(tenantOf(org, admin), antigo.id, {
      kind: "sistema",
      title: `Alerta de SLA: Negócio ${TOKEN}`,
      route: `/app/opportunities/${opportunity}`,
    });
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ name: "Nome que só o novo dono conhece" })
      .where("id", "=", opportunity)
      .execute();
    await notifications.create(tenantOf(org, admin), novo.id, {
      kind: "sistema",
      title: `Alerta de SLA: Negócio ${TOKEN}`,
      route: `/app/opportunities/${opportunity}`,
    });
    expect(JSON.stringify(await notifications.list(tenantOf(org, novo), novo.email))).toContain(
      "só o novo dono",
    );
    const avisos = await notifications.list(tenantOf(org, antigo), antigo.email);
    expect(JSON.stringify(avisos)).not.toContain("só o novo dono");
    await expect(
      opportunities.findById(tenantOf(org, antigo), antigo.email, opportunity),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it("pré-vendas e administração não mudam; outra organização não vê nada", async () => {
    expect(await alcance(admin)).toEqual(TUDO);
    expect(await alcance(preVendas)).toEqual([]);
    expect(await alcance(deFora, outra)).toEqual([]);
  });
});
