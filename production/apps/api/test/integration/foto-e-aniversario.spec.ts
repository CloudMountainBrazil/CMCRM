import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { escreverExportacao, withTenant } from "db";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { DedupService } from "../../src/modules/dedup/dedup.service.js";
import { DedupModule } from "../../src/modules/dedup/dedup.module.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import { RecordPhotosModule } from "../../src/modules/record-photos/record-photos.module.js";
import { RecordPhotosService } from "../../src/modules/record-photos/record-photos.service.js";
import { aniversariosProximos } from "../../src/modules/people/birthday.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** R4-3-006 (foto privada de cadastro) e R4-3-007 (nascimento sem ano e lembrete). */
describe("foto do cadastro e aniversário", () => {
  interface Lado {
    org: SyntheticOrg;
    admin: SyntheticUser;
    outro: SyntheticUser;
    companyId: string;
    groupId: string;
    personId: string;
  }
  let a: Lado;
  let b: Lado;
  let app: NestFastifyApplication;
  let fotos: RecordPhotosService;
  let pessoas: PeopleService;

  async function lado(nome: string): Promise<Lado> {
    const org = await createSyntheticOrg(nome);
    const admin = await createSyntheticUser(org, `admin@${nome}.test`, "org_admin");
    const outro = await createSyntheticUser(org, `outro@${nome}.test`, "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa (teste)", {});
    const db = getMigratorDb();
    const groupId = (
      await db
        .insertInto("economic_groups")
        .values({ organization_id: org.id, name: "Grupo (teste)" })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const personId = (
      await db
        .insertInto("people")
        .values({ organization_id: org.id, name: "Pessoa (teste)", owner_user_id: admin.id })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    return { org, admin, outro, companyId, groupId, personId };
  }

  const imagem = (cor: string) =>
    sharp({ create: { width: 900, height: 600, channels: 3, background: cor } })
      .withExif({ IFD0: { Copyright: "SEGREDO-EXIF" }, IFD3: { GPSLatitudeRef: "S" } })
      .jpeg()
      .toBuffer();

  beforeAll(async () => {
    a = await lado("foto-a");
    b = await lado("foto-b");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        RecordPhotosModule,
        DedupModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    fotos = app.get(RecordPhotosService, { strict: false });
    pessoas = app.get(PeopleService, { strict: false });
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(a.org.id);
    await deleteSyntheticOrg(b.org.id);
    await closeTestDbConnections();
  });

  const alvos = (l: Lado) =>
    [
      ["person", l.personId],
      ["company", l.companyId],
      ["economic-group", l.groupId],
    ] as const;

  it("guarda sem metadado nos três cadastros; arquivo ruim mantém a anterior", async () => {
    const t = tenantOf(a.org, a.admin);
    for (const [tipo, id] of alvos(a)) {
      expect(await fotos.ler(t, a.admin.email, tipo, id, "full")).toBeNull();
      await fotos.gravar(t, a.admin.email, tipo, id, await imagem("#c00"));
      const full = (await fotos.ler(t, a.admin.email, tipo, id, "full"))!;
      const meta = await sharp(full).metadata();
      expect([meta.format, meta.width, meta.exif]).toEqual(["jpeg", 640, undefined]);
      expect(full.includes(Buffer.from("SEGREDO-EXIF"))).toBe(false);
      expect(
        (await sharp((await fotos.ler(t, a.admin.email, tipo, id, "thumb"))!).metadata()).width,
      ).toBe(128);
      for (const ruim of [Buffer.from("%PDF-1.4 nada"), Buffer.from('<svg xmlns="x"/>')]) {
        await expect(fotos.gravar(t, a.admin.email, tipo, id, ruim)).rejects.toThrow("foto");
      }
      expect((await fotos.ler(t, a.admin.email, tipo, id, "full"))!.equals(full)).toBe(true);
      await fotos.gravar(t, a.admin.email, tipo, id, await imagem("#00c"));
      expect((await fotos.ler(t, a.admin.email, tipo, id, "full"))!.equals(full)).toBe(false);
    }
  });

  it("outra organização não vê original nem miniatura, nem grava ou apaga", async () => {
    const t = tenantOf(b.org, b.admin);
    for (const [tipo, id] of alvos(a)) {
      for (const tam of ["full", "thumb"] as const) {
        await expect(fotos.ler(t, b.admin.email, tipo, id, tam)).rejects.toThrow("não encontrad");
      }
      await expect(fotos.gravar(t, b.admin.email, tipo, id, await imagem("#0c0"))).rejects.toThrow(
        "não encontrad",
      );
      await expect(fotos.remover(t, b.admin.email, tipo, id)).rejects.toThrow("não encontrad");
    }
  });

  it("entra na exportação, fica fora da trilha como imagem e some ao remover", async () => {
    const t = tenantOf(a.org, a.admin);
    let dump = "";
    await withTenant(getAppDb(), t, (trx) =>
      escreverExportacao(trx, a.org.id, async (trecho) => {
        dump += trecho;
      }),
    );
    expect(dump).toContain('"record_photos":[{');
    const trilha = await getMigratorDb()
      .selectFrom("audit_log")
      .selectAll()
      .where("organization_id", "=", a.org.id)
      .where("entity_table", "=", "record_photos")
      .execute();
    expect(trilha.length).toBeGreaterThan(0);
    // JPEG em base64 começa por /9j/.
    expect(JSON.stringify(trilha)).not.toContain("/9j/");
    await fotos.remover(t, a.admin.email, "company", a.companyId);
    expect(await fotos.ler(t, a.admin.email, "company", a.companyId, "full")).toBeNull();
  });

  it("dia e mês sem ano; o lembrete é só do responsável atual e se cancela", async () => {
    const t = tenantOf(a.org, a.admin);
    const agora = new Date("2027-03-10T15:00:00Z");
    await pessoas.update(
      t,
      a.personId,
      { birth: { day: 12, month: 3 }, birthdayReminder: true },
      a.admin.email,
    );
    const p = await pessoas.findById(t, a.personId, a.admin.email);
    expect([p.birthDay, p.birthMonth, p.birthYear, p.birthDate]).toEqual([12, 3, null, null]);
    const meus = (l: Lado, u: SyntheticUser) =>
      aniversariosProximos(getAppDb(), tenantOf(l.org, u), agora);
    expect((await meus(a, a.admin)).map((x) => [x.personId, x.inDays])).toEqual([[a.personId, 2]]);
    expect(await meus(a, a.outro)).toEqual([]);
    expect(await meus(b, b.admin)).toEqual([]);
    await getMigratorDb()
      .updateTable("people")
      .set({ owner_user_id: a.outro.id })
      .where("id", "=", a.personId)
      .execute();
    expect(await meus(a, a.admin)).toEqual([]);
    expect(await meus(a, a.outro)).toHaveLength(1);
    await pessoas.update(t, a.personId, { birth: null }, a.admin.email);
    expect(await meus(a, a.outro)).toEqual([]);
    for (const ruim of [
      { day: 31, month: 4 },
      { day: 29, month: 2, year: 2001 },
    ]) {
      await expect(pessoas.update(t, a.personId, { birth: ruim }, a.admin.email)).rejects.toThrow(
        "nascimento",
      );
    }
  });

  it("juntar duplicados leva a foto para quem fica, e desfazer a devolve", async () => {
    const t = tenantOf(a.org, a.admin);
    const nova = async (nome: string) =>
      (
        await getMigratorDb()
          .insertInto("people")
          .values({ organization_id: a.org.id, name: nome, owner_user_id: a.admin.id })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    const fica = await nova("Fica (teste)");
    const sai = await nova("Sai (teste)");
    await fotos.gravar(t, a.admin.email, "person", sai, await imagem("#0c0"));
    const dedup = app.get(DedupService, { strict: false });
    const { mergeId } = await dedup.merge(t, a.admin.email, "people", fica, sai);
    expect(await fotos.ler(t, a.admin.email, "person", fica, "full")).not.toBeNull();
    await dedup.undo(t, a.admin.email, mergeId);
    expect(await fotos.ler(t, a.admin.email, "person", sai, "full")).not.toBeNull();
    expect(await fotos.ler(t, a.admin.email, "person", fica, "full")).toBeNull();
  });
});
