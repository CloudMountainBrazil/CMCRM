import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cifrarTexto, decifrarTexto, OTHER_PLACES, scrubSubjectFreeText, withTenant } from "db";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import { eraseUserAccount } from "../../src/modules/users-teams/erase-user.js";
import { PreviaService } from "../../src/modules/privacy/previa.service.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/** Cada coluna de texto que cita o titular: troca, conta, homônimo e segunda execução. */
const NOME = "Mariana Quinze Lugares";
const EMAIL = "mariana.aud15@exemplo.invalid";
const TEXTO = `Falar com ${NOME} <${EMAIL}>.\nRESTO-FICA`;
const CIFRADAS = {
  "opportunity_messages.body": "opportunity_messages.body",
  "opportunity_message_threads.last_message_preview": "opportunity_message_threads.preview",
  "team_letters.envelope": "team_letters.envelope",
} as Record<string, Parameters<typeof decifrarTexto>[1]>;
const migrator = getMigratorDb();
const orgs: string[] = [];

afterAll(async () => {
  for (const id of orgs) await deleteSyntheticOrg(id);
  await closeTestDbConnections();
});

const entregar = (org: string) =>
  sql`update presales_demands set delivery_status = 'entregue' where organization_id = ${org}`.execute(
    migrator,
  );

async function novaOrg(): Promise<SyntheticOrg> {
  const org = await createSyntheticOrg("aud15");
  orgs.push(org.id);
  return org;
}

/**
 * O que os CHECK amarram entre colunas: o mínimo para a linha existir como o produto a grava. A
 * mensagem da equipe nasce cifrada; a justificativa só existe em lote separado, com autor.
 */
async function minimo(
  org: string,
  table: string,
  column: string,
): Promise<Record<string, unknown>> {
  if (table === "bids") return { year: 2026, number: "123/2026" };
  if (table === "team_letters" && column === "envelope") {
    const id = randomUUID();
    const { valor, chave } = cifrarTexto(org, "team_letters.envelope", id, TEXTO);
    return {
      id,
      envelope: valor,
      cifra_chave: chave,
      recipient: await semear(org, "users", "", ""),
    };
  }
  if (table === "bid_leads" && column === "separation_reason") {
    const bid = await semear(org, "bids", "", "");
    const lot = randomUUID();
    await sql`insert into bid_lots (id, organization_id, bid_id, lot)
      values (${lot}, ${org}, ${bid}, '1')`.execute(migrator);
    return { bid_id: bid, lot_id: lot, separated_by: await semear(org, "users", "", "") };
  }
  return {};
}

/**
 * Linha mínima só para a coluna sob teste: sem gatilho (réplica), o resto é enchimento. O registro pai
 * das chaves obrigatórias existe, porque o Postgres confere a chave quando a mesma transação
 * reescreve ou reinsere a linha, como na eliminação.
 */
async function semear(org: string, table: string, column: string, texto: string): Promise<string> {
  const pais = (
    await sql<{ col: string; pai: string }>`
      select a.attname as col, c.confrelid::regclass::text as pai from pg_constraint c
        join lateral unnest(c.conkey) as k(n) on true
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n
      where c.conrelid = ${table}::regclass and c.contype = 'f' and a.attname <> 'organization_id'
    `.execute(migrator)
  ).rows;
  const cols = (
    await sql<{ n: string; t: string; obrig: boolean; checks: string | null }>`
      select column_name as n, data_type as t,
        (is_nullable = 'NO' and column_default is null) as obrig,
        (select string_agg(pg_get_constraintdef(oid), ' ') from pg_constraint
          where conrelid = ${table}::regclass and contype = 'c'
            and pg_get_constraintdef(oid) ~ ('\\m' || column_name || '\\M')) as checks
      from information_schema.columns where table_schema = 'public' and table_name = ${table}
        and is_identity = 'NO' and is_generated = 'NEVER'
    `.execute(migrator)
  ).rows;
  const fixo = await minimo(org, table, column);
  const row: Record<string, unknown> = {};
  for (const c of cols) {
    const pai = pais.find((p) => p.col === c.n)?.pai;
    if (c.n in fixo) row[c.n] = fixo[c.n];
    else if (c.n === column) {
      row[c.n] = c.t === "jsonb" ? { itens: [{ texto }] } : c.t === "ARRAY" ? [texto] : texto;
    } else if (c.n === "organization_id") row[c.n] = org;
    else if (c.n === "id" && c.t === "uuid") row[c.n] = randomUUID();
    else if (c.obrig && pai && pai !== table) row[c.n] = await semear(org, pai, "", "");
    else if (c.obrig) {
      // A lista de valores aceitos vale mais que um literal de outra regra (ex.: `<> 'chegar_data'`).
      const permitido = (/ARRAY\['([^']*)'::/.exec(c.checks ?? "") ??
        /'([^']*)'::/.exec(c.checks ?? ""))?.[1];
      row[c.n] =
        permitido ??
        (c.t === "uuid"
          ? randomUUID()
          : c.t === "jsonb"
            ? {}
            : c.t === "ARRAY"
              ? []
              : c.t === "boolean"
                ? false
                : /int|numeric|double|real/.test(c.t)
                  ? 1
                  : /timestamp|date/.test(c.t)
                    ? "2026-01-01"
                    : `x${randomUUID().slice(0, 8)}`);
    }
  }
  // Regras de várias colunas (0188), que o enchimento coluna a coluna não vê.
  if (table === "bids") Object.assign(row, { number: "1", year: 2026 });
  if (table === "bid_leads" && column === "separation_reason") {
    row.lot_id = await semear(org, "bid_lots", "", "");
    row.separated_by = await semear(org, "users", "", "");
  }
  // A mensagem da equipe nasce cifrada (0192): `cifra_chave` não aceita nulo.
  if (table === "team_letters" && column === "envelope") {
    const { valor, chave } = cifrarTexto(org, "team_letters.envelope", row.id as string, texto);
    Object.assign(row, { envelope: valor, cifra_chave: chave });
  }
  const names = sql.join(Object.keys(row).map((n) => sql.ref(n)));
  await migrator.transaction().execute(async (trx) => {
    await sql`set local session_replication_role = replica`.execute(trx);
    await sql`insert into ${sql.table(table)} (${names}) select ${names}
      from jsonb_populate_record(null::${sql.table(table)}, ${JSON.stringify(row)}::jsonb)`.execute(
      trx,
    );
  });
  return row.id as string;
}

async function ler(org: string, table: string, column: string): Promise<string> {
  // R11-03: a troca devolve a conversa cifrada; a leitura aqui decifra antes de comparar.
  const coluna = CIFRADAS[`${table}.${column}`];
  if (coluna) {
    const c = await sql<{
      id: string;
      v: string;
      k: string | null;
    }>`select id, ${sql.ref(column)} as v,
      cifra_chave as k from ${sql.table(table)}
      where organization_id = ${org} and ${sql.ref(column)} is not null`.execute(migrator);
    return c.rows.map((x) => decifrarTexto(org, coluna, x.id, x.v, x.k)).join(" ");
  }
  const r = await sql<{ v: string }>`select to_jsonb(${sql.ref(column)})::text as v
    from ${sql.table(table)} where organization_id = ${org} and ${sql.ref(column)} is not null`.execute(
    migrator,
  );
  return r.rows.map((x) => x.v).join(" ");
}

const trocados = OTHER_PLACES.filter((p) => p.write !== "aviso");

describe("AUD15 — esquecimento alcança o texto restante", () => {
  let org: SyntheticOrg;
  beforeAll(async () => {
    org = await novaOrg();
  });

  it.each(trocados.map((p) => [`${p.table}.${p.column}`, p] as const))(
    "%s: troca só a identificação",
    async (chave, p) => {
      await semear(org.id, p.table, p.column, TEXTO);
      const report = await withTenant(getAppDb(), tenantOf(org), (trx) =>
        scrubSubjectFreeText(trx, org.id, { names: [NOME], emails: [EMAIL] }),
      );
      expect(report[chave]).toBe(1);
      // Demanda não entregue: o envelope só muda quando a entrega é confirmada.
      if (chave === "presales_demands.envelope") await entregar(org.id);
      const depois = await ler(org.id, p.table, p.column);
      expect(depois).not.toContain("Quinze");
      expect(depois).not.toContain(EMAIL);
      expect(depois).toContain("RESTO-FICA");
    },
  );

  it("segunda execução não troca nada", async () => {
    const report = await withTenant(getAppDb(), tenantOf(org), (trx) =>
      scrubSubjectFreeText(trx, org.id, { names: [NOME], emails: [EMAIL] }),
    );
    expect(Object.values(report).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("prévia e resultado dizem onde e quantas vezes; primeiro nome sozinho vira aviso", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, [EMAIL]);
    await semear(o.id, "tasks", "title", `Ligar para ${NOME} e ${NOME}`);
    await semear(o.id, "activities", "subject", "Mariana pediu retorno");
    const pedido = await sql<{ id: string }>`
      insert into data_subject_requests (organization_id, kind, subject_type, subject_id, subject_label, status)
      values (${o.id}, 'esquecimento', 'pessoa', ${id}, 'x', 'pendente') returning id`.execute(
      migrator,
    );
    const previa = await new PreviaService(getAppDb()).esquecimento(
      tenantOf(o),
      pedido.rows[0]!.id,
    );
    expect(previa.anonimiza).toContainEqual({ item: "Citações em Tarefas", quantidade: 2 });
    expect(previa.podeFicar.join(" ")).toContain("Atividades: 1 registro com o primeiro nome");
    const service = new PrivacyService(getAppDb(), {} as never);
    const r = await withTenant(getAppDb(), tenantOf(o), (trx) => service.anonymizePerson(trx, id));
    expect(r.trocas).toContainEqual({ lugar: "Tarefas", vezes: 2 });
    expect(JSON.stringify(r)).not.toContain("Mariana");
    expect(await ler(o.id, "activities", "subject")).toContain("Mariana");
  });

  it("homônimo: o nome não é trocado às cegas, o e-mail sai e a tela avisa", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, [EMAIL]);
    await createSyntheticPerson(o, NOME, ["outra@exemplo.invalid"]);
    await semear(o.id, "tasks", "title", TEXTO);
    const service = new PrivacyService(getAppDb(), {} as never);
    const r = await withTenant(getAppDb(), tenantOf(o), (trx) => service.anonymizePerson(trx, id));
    const depois = await ler(o.id, "tasks", "title");
    expect(depois).toContain(NOME);
    expect(depois).not.toContain(EMAIL);
    expect(r.podeFicar.join(" ")).toContain("há outro cadastro com o mesmo nome");
  });

  const pedirEsquecimento = async (org: string, pessoa: string): Promise<string> =>
    (
      await sql<{ id: string }>`
        insert into data_subject_requests (organization_id, kind, subject_type, subject_id, subject_label, status)
        values (${org}, 'esquecimento', 'pessoa', ${pessoa}, 'x', 'pendente') returning id`.execute(
        migrator,
      )
    ).rows[0]!.id;
  const removerUsuario = (o: SyntheticOrg, userId: string) =>
    withTenant(getAppDb(), tenantOf(o), (trx) =>
      eraseUserAccount(trx, {
        organizationId: o.id,
        userId,
        actorUserId: null,
        replacementManagerId: null,
      }),
    );
  const darNome = (userId: string) =>
    sql`update users set name = ${NOME} where id = ${userId}`.execute(migrator);

  it("usuário eliminado com homônimo: o nome do cliente fica, o e-mail do usuário sai", async () => {
    const o = await novaOrg();
    const u = await createSyntheticUser(o, `u-${randomUUID()}@exemplo.invalid`);
    await darNome(u.id);
    await createSyntheticPerson(o, NOME, ["cliente@exemplo.invalid"]);
    await semear(o.id, "tasks", "title", `Ligar para ${NOME}; copiar ${u.email}`);
    const usuarios = new UsersTeamsService(
      getAppDb(),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const previa = await usuarios.previaDaRemocao(tenantOf(o), u.id);
    expect(previa.podeFicar.join(" ")).toContain("há outro cadastro com o mesmo nome");
    await removerUsuario(o, u.id);
    const depois = await ler(o.id, "tasks", "title");
    expect(depois).toContain(NOME);
    expect(depois).not.toContain(u.email);
  });

  it("conversa do titular é apagada: prévia e resultado dão o mesmo número", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, [EMAIL]);
    await semear(o.id, "tasks", "title", `Ligar para ${NOME}`);
    await semear(o.id, "communications", "subject", `Assunto de ${NOME} <${EMAIL}>`);
    await sql`update communications set person_id = ${id} where organization_id = ${o.id}`.execute(
      migrator,
    );
    const previa = await new PreviaService(getAppDb()).esquecimento(
      tenantOf(o),
      await pedirEsquecimento(o.id, id),
    );
    const service = new PrivacyService(getAppDb(), {} as never);
    const r = await withTenant(getAppDb(), tenantOf(o), (trx) => service.anonymizePerson(trx, id));
    expect(r.communicationsDeleted).toBe(1);
    const naPrevia = previa.anonimiza
      .filter((i) => i.item.startsWith("Citações em "))
      .map((i) => ({ lugar: i.item.slice("Citações em ".length), vezes: i.quantidade }));
    expect(naPrevia).toEqual(r.trocas);
    expect(naPrevia).toEqual([{ lugar: "Tarefas", vezes: 1 }]);
    expect(previa.podeFicar.join(" ")).not.toContain("Outro cadastro de pessoa");
    expect(r.podeFicar).toEqual(previa.podeFicar);
  });

  it("histórico de etapas não é trocado e a prévia avisa", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, [EMAIL]);
    await semear(o.id, "opportunity_stage_history", "reopened_from_outcome_reason", TEXTO);
    const previa = await new PreviaService(getAppDb()).esquecimento(
      tenantOf(o),
      await pedirEsquecimento(o.id, id),
    );
    expect(previa.podeFicar.join(" ")).toContain("Histórico de etapas dos negócios");
  });

  it("falha no meio desfaz tudo: nenhum texto nem cadastro fica pela metade", async () => {
    const o = await novaOrg();
    const id = await createSyntheticPerson(o, NOME, [EMAIL]);
    // `activities` é trocada antes; `custom_field_values` fica perto do fim da lista.
    await semear(o.id, "activities", "subject", TEXTO);
    await semear(o.id, "custom_field_values", "value_text", TEXTO);
    await sql`create function aud15_falha() returns trigger language plpgsql as
      $$ begin raise exception 'falha provocada'; end $$`.execute(migrator);
    try {
      await sql`create trigger aud15_falha before update on custom_field_values
        for each row execute function aud15_falha()`.execute(migrator);
      const service = new PrivacyService(getAppDb(), {} as never);
      await expect(
        withTenant(getAppDb(), tenantOf(o), (trx) => service.anonymizePerson(trx, id)),
      ).rejects.toThrow("falha provocada");
    } finally {
      await sql`drop function aud15_falha() cascade`.execute(migrator);
    }
    expect(await ler(o.id, "activities", "subject")).toContain(NOME);
    expect(await ler(o.id, "people", "name")).toContain(NOME);
  });

  it("demanda do CMPCP na remoção de usuário: muda só o texto, não valor, situação nem número", async () => {
    const o = await novaOrg();
    const u = await createSyntheticUser(o, `u-${randomUUID()}@exemplo.invalid`);
    await darNome(u.id);
    await semear(o.id, "presales_demands", "objective", TEXTO);
    const envelope = { valor: 1234.56, numero: 42, situacao: "em_analise", ativo: true };
    await sql`update presales_demands set envelope = ${JSON.stringify({ ...envelope, texto: TEXTO })}::jsonb
      where organization_id = ${o.id}`.execute(migrator);
    const linha = async () =>
      (
        await sql<{ r: Record<string, unknown> }>`select to_jsonb(d.*) as r from presales_demands d
          where organization_id = ${o.id}`.execute(migrator)
      ).rows[0]!.r;
    const antes = await linha();
    await removerUsuario(o, u.id);
    expect((await linha()).envelope).toEqual(antes.envelope);
    await entregar(o.id);
    antes.delivery_status = "entregue";
    const depois = await linha();
    const resto = ({
      envelope: _e,
      objective: _o,
      updated_at: _u,
      ...x
    }: Record<string, unknown>) => x;
    expect(resto(depois)).toEqual(resto(antes));
    expect(depois.envelope).toEqual({
      ...envelope,
      texto: "Falar com [removido] <mariana.aud15@exemplo.invalid>.\nRESTO-FICA",
    });
    expect(depois.objective).not.toContain("Quinze");
  });
});
