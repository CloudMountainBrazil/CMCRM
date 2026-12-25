import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { UpdateMeetingDto } from "../../src/modules/meetings/dto/update-meeting.dto.js";
import { MeetingsModule } from "../../src/modules/meetings/meetings.module.js";
import { MeetingsService } from "../../src/modules/meetings/meetings.service.js";
import { PeopleModule } from "../../src/modules/people/people.module.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** Lacunas do manual (24/12/2026): editar pessoa e editar reunião, com conflito e trilha. */
describe("Edição de pessoa e de reunião", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let outro: SyntheticUser;
  let people: PeopleService;
  let meetings: MeetingsService;
  const db = () => getMigratorDb();

  const trilha = async (entityId: string) =>
    (
      await db()
        .selectFrom("audit_log")
        .select("action")
        .where("organization_id", "=", org.id)
        .where("entity_id", "=", entityId)
        .execute()
    ).length;

  beforeAll(async () => {
    org = await createSyntheticOrg("lacunas-edicao");
    admin = await createSyntheticUser(org, "admin@lacunas.cmcrm", "org_admin");
    outro = await createSyntheticUser(org, "outro@lacunas.cmcrm", "member");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PeopleModule,
        MeetingsModule,
      ],
    }).compile();
    people = moduleRef.get(PeopleService);
    meetings = moduleRef.get(MeetingsService);
  }, 60000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("pessoa: cargo acompanha o vínculo que o repetia; conflito e anonimizada recusam", async () => {
    const companyId = await createSyntheticCompany(org, "Empresa Lacunas");
    const criada = await people.create(
      tenantOf(org),
      { name: "Contato Antigo", title: "Analista", companyId },
      admin.email,
    );
    const antes = await people.findById(tenantOf(org), criada.id, admin.email);
    const linhasAntes = await trilha(criada.id);

    // Salvar sem mudar nada não é erro.
    await people.update(
      tenantOf(org),
      criada.id,
      { expectedUpdatedAt: new Date(antes.updatedAt).toISOString() },
      admin.email,
    );

    await people.update(
      tenantOf(org),
      criada.id,
      { title: "Gerente", expectedUpdatedAt: new Date(antes.updatedAt).toISOString() },
      admin.email,
    );
    const depois = await people.findById(tenantOf(org), criada.id, admin.email);
    expect(depois.title).toBe("Gerente");
    expect(depois.companyLinks[0]?.title).toBe("Gerente");
    expect(await trilha(criada.id)).toBeGreaterThan(linhasAntes);

    await expect(
      people.update(
        tenantOf(org),
        criada.id,
        { name: "Sobrescrita", expectedUpdatedAt: new Date(antes.updatedAt).toISOString() },
        admin.email,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect((await people.findById(tenantOf(org), criada.id, admin.email)).name).toBe(
      "Contato Antigo",
    );

    await db()
      .updateTable("people")
      .set({ anonymized_at: new Date().toISOString() })
      .where("id", "=", criada.id)
      .execute();
    await expect(
      people.update(tenantOf(org), criada.id, { name: "De volta" }, admin.email),
    ).rejects.toMatchObject({ status: 409 });
  });

  it("reunião: edita assunto, data e participantes sem duplicar; escopo, conflito e arquivada", async () => {
    const criada = await meetings.create(tenantOf(org), admin.email, {
      title: "Kickoff",
      kind: "externa",
      scheduledAt: "2027-01-10T13:00:00.000Z",
      attendeeNames: ["Ana"],
    });
    const lido = new Date(criada.updatedAt).toISOString();
    const linhasAntes = await trilha(criada.id);

    await meetings.update(tenantOf(org), admin.email, criada.id, { expectedUpdatedAt: lido });

    const editada = await meetings.update(tenantOf(org), admin.email, criada.id, {
      title: "Revisão",
      scheduledAt: "2027-01-11T15:30:00.000Z",
      attendeeNames: ["Ana", "Bia"],
      expectedUpdatedAt: lido,
    });
    expect(editada.id).toBe(criada.id);
    expect(editada.title).toBe("Revisão");
    expect(new Date(editada.scheduledAt).toISOString()).toBe("2027-01-11T15:30:00.000Z");
    expect(editada.attendeeNames).toEqual(["Ana", "Bia"]);
    expect(await trilha(criada.id)).toBeGreaterThan(linhasAntes);
    expect(await meetings.list(tenantOf(org), admin.email, {})).toHaveLength(1);

    await expect(
      meetings.update(tenantOf(org), admin.email, criada.id, {
        title: "x",
        expectedUpdatedAt: lido,
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      meetings.update(tenantOf(org), outro.email, criada.id, { title: "x" }),
    ).rejects.toMatchObject({ status: 404 });

    await meetings.update(tenantOf(org), admin.email, criada.id, { archived: true });
    await expect(
      meetings.update(tenantOf(org), admin.email, criada.id, { title: "x" }),
    ).rejects.toMatchObject({ status: 409 });

    const invalido = plainToInstance(UpdateMeetingDto, { title: null, scheduledAt: "ontem" });
    expect((await validate(invalido)).map((e) => e.property).sort()).toEqual([
      "scheduledAt",
      "title",
    ]);
  });
});
