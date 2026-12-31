import { randomUUID } from "node:crypto";
import { cifrarTexto, decifrarTexto, withTenant } from "db";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/** R11-05: a ocultação alcança a conversa comercial e a conversa privada, ambas cifradas. */
const NOME = "Zuleica Onze Prado";
const EMAIL = "zuleica.r1105@exemplo.invalid";
const TEXTO = `${NOME} <${EMAIL}> confirmou; Zuleica Lima não.`;
const OCULTO = "[removido] <[removido]> confirmou; Zuleica Lima não.";

describe("R11-05: ocultação nas conversas cifradas", () => {
  const db = () => getMigratorDb();
  const orgs: SyntheticOrg[] = [];
  let alvo: SyntheticOrg;
  let outra: SyntheticOrg;

  async function semear(org: SyntheticOrg) {
    const a = await createSyntheticUser(org, `a-${randomUUID()}@r1105.test`, "org_admin");
    const b = await createSyntheticUser(org, `b-${randomUUID()}@r1105.test`);
    const stage = await createSyntheticPipelineStage(org);
    const empresa = await createSyntheticCompany(org, "Empresa R1105");
    const opp = await createSyntheticOpportunity(org, empresa, stage, "Opp R1105");
    const thread = await db()
      .insertInto("opportunity_message_threads")
      .values({ organization_id: org.id, opportunity_id: opp })
      .returning("id")
      .executeTakeFirstOrThrow();
    const preview = cifrarTexto(org.id, "opportunity_message_threads.preview", thread.id, TEXTO);
    await db()
      .updateTable("opportunity_message_threads")
      .set({ last_message_preview: preview.valor, cifra_chave: preview.chave })
      .where("id", "=", thread.id)
      .execute();
    const corpoId = randomUUID();
    const corpo = cifrarTexto(org.id, "opportunity_messages.body", corpoId, TEXTO);
    await db()
      .insertInto("opportunity_messages")
      .values({
        id: corpoId,
        organization_id: org.id,
        thread_id: thread.id,
        opportunity_id: opp,
        sender_side: "comercial",
        sender_user_id: a.id,
        sender_display_name: "Vendedor",
        body: corpo.valor,
        cifra_chave: corpo.chave,
        delivery_status: "pendente",
      } as never)
      .execute();
    const cartaId = randomUUID();
    const carta = cifrarTexto(org.id, "team_letters.envelope", cartaId, TEXTO);
    await sql`insert into team_letters
      (id, organization_id, sender, recipient, request_id, envelope, cifra_chave)
      values (${cartaId}, ${org.id}, ${a.id}, ${b.id}, ${randomUUID()}, ${carta.valor}, ${carta.chave})`.execute(
      db(),
    );
  }

  /** O que as três colunas cifradas guardam, já abertas. */
  async function abertos(org: SyntheticOrg): Promise<string[]> {
    const de = async (
      coluna: Parameters<typeof decifrarTexto>[1],
      consulta: ReturnType<typeof sql<{ id: string; v: string; k: string }>>,
    ) =>
      (await consulta.execute(db())).rows.map((r) => decifrarTexto(org.id, coluna, r.id, r.v, r.k));
    return [
      ...(await de(
        "opportunity_messages.body",
        sql`select id, body v, cifra_chave k from opportunity_messages where organization_id = ${org.id}`,
      )),
      ...(await de(
        "opportunity_message_threads.preview",
        sql`select id, last_message_preview v, cifra_chave k from opportunity_message_threads where organization_id = ${org.id}`,
      )),
      ...(await de(
        "team_letters.envelope",
        sql`select id, envelope v, cifra_chave k from team_letters where organization_id = ${org.id}`,
      )),
    ];
  }

  const esquecer = async (org: SyntheticOrg, pessoa: string) =>
    withTenant(getAppDb(), tenantOf(org), (trx) =>
      new PrivacyService(getAppDb(), {} as never).anonymizePerson(trx, pessoa),
    );

  beforeAll(async () => {
    alvo = await createSyntheticOrg("r1105");
    outra = await createSyntheticOrg("r1105-outra");
    orgs.push(alvo, outra);
    await semear(alvo);
    await semear(outra);
  });

  afterAll(async () => {
    for (const org of orgs) await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("troca o titular nas três colunas; o outro nome e a outra organização ficam", async () => {
    const pessoa = await createSyntheticPerson(alvo, NOME, [EMAIL]);
    await createSyntheticPerson(outra, NOME, [EMAIL]);
    const r = await esquecer(alvo, pessoa);
    expect(r.trocas.map((t) => t.lugar)).toEqual(
      expect.arrayContaining(["Mensagens dos negócios", "Mensagens da equipe"]),
    );
    expect(await abertos(alvo)).toEqual([OCULTO, OCULTO, OCULTO]);
    expect(await abertos(outra)).toEqual([TEXTO, TEXTO, TEXTO]);
  });

  it("com homônimo cadastrado, o nome fica, o e-mail do titular sai e o resultado avisa", async () => {
    const org = await createSyntheticOrg("r1105-homonimo");
    orgs.push(org);
    await semear(org);
    const pessoa = await createSyntheticPerson(org, NOME, [EMAIL]);
    await createSyntheticPerson(org, NOME, ["outra.zuleica@exemplo.invalid"]);
    const r = await esquecer(org, pessoa);
    for (const texto of await abertos(org)) {
      expect(texto).toContain(NOME);
      expect(texto).not.toContain(EMAIL);
    }
    expect(r.podeFicar.join(" ")).toContain("há outro cadastro com o mesmo nome");
  });
});
