import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { DedupService } from "../../src/modules/dedup/dedup.service.js";
import { PeopleModule } from "../../src/modules/people/people.module.js";
import { PeopleService } from "../../src/modules/people/people.service.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Obra 2, I2C (17/11/2026), decisão D7 do dono — o responsável de uma PESSOA segue a regra das
 * contas: usuário `ativo` do mesmo tenant, validado no `create` e no `update`
 * (`assertOwnerAssignable`, a MESMA função de `CompaniesService`).
 *
 * Também trava, um a um, os outros caminhos que tocam `people.owner_user_id`:
 *  - `reassignPortfolio` (desativar/remover usuário) GRAVA em massa: destino só ativo e do tenant;
 *  - criação de contato aprovado (`applyApprovedContactField`, usada pela IA) NÃO grava dono;
 *  - fusão de pessoas (`DedupService.merge`) NÃO mexe no dono do vencedor;
 *  - a importação de tenant (`packages/db/scripts/import-tenant-export.ts`) restaura a linha como
 *    ela foi exportada — fora da regra de propósito, coberta por `tenant-export-roundtrip.spec.ts`.
 */
describe("Dono da pessoa — D7 (I2C)", () => {
  let orgA: SyntheticOrg;
  let orgB: SyntheticOrg;
  let admin: SyntheticUser;
  let ativo: SyntheticUser;
  let inativo: SyntheticUser;
  let pendente: SyntheticUser;
  let deOutroTenant: SyntheticUser;
  let people: PeopleService;
  let users: UsersTeamsService;
  let dedup: DedupService;

  const db = () => getMigratorDb();

  async function usuario(org: SyntheticOrg, email: string, status: string) {
    const user = await createSyntheticUser(org, email, "member");
    await db().updateTable("users").set({ status }).where("id", "=", user.id).execute();
    return user;
  }

  async function donoDe(personId: string): Promise<string | null> {
    const row = await db()
      .selectFrom("people")
      .select("owner_user_id")
      .where("id", "=", personId)
      .executeTakeFirstOrThrow();
    return row.owner_user_id;
  }

  async function pessoaComDono(nome: string, donoId: string): Promise<string> {
    const id = await createSyntheticPerson(orgA, nome);
    await db().updateTable("people").set({ owner_user_id: donoId }).where("id", "=", id).execute();
    return id;
  }

  const contarPessoas = async (nome: string) =>
    (
      await db()
        .selectFrom("people")
        .select("id")
        .where("organization_id", "=", orgA.id)
        .where("name", "=", nome)
        .execute()
    ).length;

  beforeAll(async () => {
    orgA = await createSyntheticOrg("i2c-pessoa-a");
    orgB = await createSyntheticOrg("i2c-pessoa-b");
    admin = await createSyntheticUser(orgA, "admin@i2c.cmcrm", "org_admin");
    ativo = await usuario(orgA, "ativo@i2c.cmcrm", "ativo");
    inativo = await usuario(orgA, "inativo@i2c.cmcrm", "inativo");
    pendente = await usuario(orgA, "pendente@i2c.cmcrm", "convite-pendente");
    deOutroTenant = await usuario(orgB, "foreign@i2c.cmcrm", "ativo");

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PeopleModule,
        UsersTeamsModule,
      ],
    }).compile();
    people = moduleRef.get(PeopleService);
    users = moduleRef.get(UsersTeamsService);
    dedup = moduleRef.get(DedupService, { strict: false });
  }, 60000);

  afterAll(async () => {
    await deleteSyntheticOrg(orgA.id);
    await deleteSyntheticOrg(orgB.id);
    await closeTestDbConnections();
  });

  describe("PeopleService.create", () => {
    it("com usuário ativo do tenant: grava o responsável", async () => {
      const criada = await people.create(tenantOf(orgA, admin), {
        name: "Pessoa com dono ativo",
        ownerUserId: ativo.id,
      });
      expect(await donoDe(criada.id)).toBe(ativo.id);
    });

    it("sem responsável: nasce sem dono (o caminho da IA e do contato aprovado)", async () => {
      const criada = await people.create(tenantOf(orgA, admin), { name: "Pessoa sem dono" });
      expect(await donoDe(criada.id)).toBeNull();
    });

    it.each([
      ["usuário inativo", () => inativo.id],
      ["usuário com convite pendente", () => pendente.id],
      ["usuário de OUTRO tenant", () => deOutroTenant.id],
      ["UUID que não existe", () => "00000000-0000-4000-8000-00000000d7d7"],
    ])("recusa %s com 422 e não cria a pessoa", async (_nome, quem) => {
      const nome = `Pessoa recusada ${_nome}`;
      await expect(
        people.create(tenantOf(orgA, admin), { name: nome, ownerUserId: quem() }),
      ).rejects.toThrow(/usuário ativo desta organização/);
      expect(await contarPessoas(nome)).toBe(0);
    });
  });

  describe("PeopleService.update", () => {
    it("troca para usuário ativo do tenant", async () => {
      const id = await createSyntheticPerson(orgA, "Pessoa update ativo");
      await people.update(tenantOf(orgA, admin), id, { ownerUserId: ativo.id }, admin.email);
      expect(await donoDe(id)).toBe(ativo.id);
    });

    it.each([
      ["usuário inativo", () => inativo.id],
      ["usuário com convite pendente", () => pendente.id],
      ["usuário de OUTRO tenant", () => deOutroTenant.id],
    ])("recusa %s com 422 e o dono não muda", async (_nome, quem) => {
      const id = await pessoaComDono(`Pessoa update ${_nome}`, ativo.id);
      await expect(
        people.update(tenantOf(orgA, admin), id, { ownerUserId: quem() }, admin.email),
      ).rejects.toThrow(/usuário ativo desta organização/);
      expect(await donoDe(id)).toBe(ativo.id);
    });

    it("reenviar o MESMO dono (já inativo) não bloqueia a edição de outro campo", async () => {
      const id = await pessoaComDono("Pessoa dono que saiu", inativo.id);
      await people.update(
        tenantOf(orgA, admin),
        id,
        { ownerUserId: inativo.id, title: "Diretora" },
        admin.email,
      );
      expect(await donoDe(id)).toBe(inativo.id);
    });

    it("limpar o responsável (null) continua permitido", async () => {
      const id = await pessoaComDono("Pessoa limpa dono", ativo.id);
      await people.update(
        tenantOf(orgA, admin),
        id,
        { ownerUserId: null as unknown as string },
        admin.email,
      );
      expect(await donoDe(id)).toBeNull();
    });
  });

  describe("outros caminhos que tocam people.owner_user_id", () => {
    it("reassignPortfolio: a carteira de PESSOAS vai para o destino ativo", async () => {
      const origem = await usuario(orgA, "origem-ativa@i2c.cmcrm", "ativo");
      const id = await pessoaComDono("Pessoa da carteira", origem.id);
      await users.deactivateUser(
        tenantOf(orgA, admin),
        origem.id,
        { reassignToUserId: ativo.id },
        admin.email,
      );
      expect(await donoDe(id)).toBe(ativo.id);
    });

    it("reassignPortfolio: destino com convite pendente é recusado e a pessoa fica com a origem", async () => {
      const origem = await usuario(orgA, "origem-pend@i2c.cmcrm", "ativo");
      const id = await pessoaComDono("Pessoa da carteira recusada", origem.id);
      await expect(
        users.deactivateUser(
          tenantOf(orgA, admin),
          origem.id,
          { reassignToUserId: pendente.id },
          admin.email,
        ),
      ).rejects.toThrow(/precisa estar ativo/);
      expect(await donoDe(id)).toBe(origem.id);
    });

    it("reassignPortfolio: destino de outro tenant é recusado e a pessoa fica com a origem", async () => {
      const origem = await usuario(orgA, "origem-out@i2c.cmcrm", "ativo");
      const id = await pessoaComDono("Pessoa da carteira de fora", origem.id);
      await expect(
        users.removeUser(
          tenantOf(orgA, admin),
          origem.id,
          { reassignToUserId: deOutroTenant.id },
          admin.email,
        ),
      ).rejects.toThrow(/destino não encontrado/);
      expect(await donoDe(id)).toBe(origem.id);
    });

    it("contato aprovado novo (applyApprovedContactField) nasce SEM dono", async () => {
      const empresa = await createSyntheticCompany(orgA, "Empresa do contato aprovado", {});
      const r = await people.applyApprovedContactField(tenantOf(orgA, admin), empresa, {
        email: "novo.contato@i2c.cmcrm",
        name: "Contato Aprovado",
        field: "title",
        value: "Gerente",
      });
      expect(r.created).toBe(true);
      expect(await donoDe(r.person.id)).toBeNull();
    });

    it("fusão de pessoas: o vencedor mantém o próprio dono", async () => {
      const vencedora = await pessoaComDono("Pessoa vencedora", ativo.id);
      const perdedora = await pessoaComDono("Pessoa perdedora", admin.id);
      await dedup.merge(tenantOf(orgA, admin), admin.email, "people", vencedora, perdedora);
      expect(await donoDe(vencedora)).toBe(ativo.id);
    });
  });
});
