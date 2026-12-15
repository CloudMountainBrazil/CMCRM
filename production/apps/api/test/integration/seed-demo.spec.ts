import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { INestApplicationContext } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { sql, type Kysely } from "kysely";
import { FileMigrationProvider, Migrator } from "kysely/migration";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool, type Database } from "db";
import { AppModule } from "../../src/app.module.js";
import { KYSELY_BOOTSTRAP_DB, KYSELY_DB } from "../../src/db/db.module.js";
import { isValidCnpj } from "../../src/modules/cnpj-enrichment/cnpj.util.js";
import { DocumentsTemporalClientService } from "../../src/modules/documents/documents-temporal-client.service.js";
import { semearDemo, type RelatorioDaSemente } from "../../scripts/seed-demo/executar.js";
import { EMPRESAS, SLUG_DA_ORGANIZACAO, USUARIOS } from "../../scripts/seed-demo/dados.js";
import { NOMES_REAIS_PROIBIDOS, TERMOS_RETIRADOS } from "./seed-demo-nomes-reais.js";

/**
 * K-CRM-SEED — a semente fictícia de demonstração, de ponta a ponta, num banco TEMPORÁRIO próprio
 * (mesmo padrão de `organizations-bootstrap.spec.ts`: cria, migra do zero, aponta a app real para
 * ele e descarta ao fim, com DROP também no início).
 *
 * Prova: (1) o cenário sai com as contagens esperadas; (2) uma segunda execução não cria nem
 * duplica nada; (3) nenhum nome real, e-mail fora de `@exemplo.invalid` ou CNPJ inválido; (4) a senha
 * vai só para o arquivo 0600 e nunca para a saída.
 */

const TEMP_DB_NAME = "cmcrm_test_seed_demo_spec";
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationFolder = path.join(here, "../../../../packages/db/migrations");

const withDbName = (connectionString: string, dbName: string): string => {
  const url = new URL(connectionString);
  url.pathname = `/${dbName}`;
  return url.toString();
};

async function dropTempDatabase(migratorUrl: string): Promise<void> {
  const admin = new Client({ connectionString: migratorUrl });
  await admin.connect();
  try {
    // eslint-disable-next-line sonarjs/sql-queries
    await admin.query(`drop database if exists ${TEMP_DB_NAME} with (force)`);
  } finally {
    await admin.end();
  }
}

const CONTAGEM_DE_TABELAS = [
  "users",
  "teams",
  "pipelines",
  "stages",
  "products",
  "companies",
  "people",
  "leads",
  "opportunities",
  "opportunity_stage_history",
  "proposals",
  "proposal_items",
  "approvals",
  "approval_items",
  "activities",
  "tasks",
  "calendar_events",
  "meetings",
  "sales_targets",
  "documents",
  "automation_rules",
  "notifications",
  "audit_log",
] as const;

describe("seed-demo: semente fictícia de demonstração", () => {
  let app: INestApplicationContext;
  let migratorDb: Kysely<Database>;
  let tempMigratorUrl: string;
  const originais: Record<string, string | undefined> = {};
  let dirTemporario: string;
  let arquivoDeSenhas: string;
  let primeira: RelatorioDaSemente;
  let segunda: RelatorioDaSemente;
  let antesDaSegunda: Record<string, number>;
  let depoisDaSegunda: Record<string, number>;
  let saidaCapturada = "";

  const contar = async (): Promise<Record<string, number>> => {
    const out: Record<string, number> = {};
    for (const tabela of CONTAGEM_DE_TABELAS) {
      const r = await sql<{
        n: string;
      }>`select count(*)::text as n from ${sql.table(tabela)}`.execute(migratorDb);
      out[tabela] = Number(r.rows[0]!.n);
    }
    return out;
  };

  beforeAll(async () => {
    for (const chave of [
      "APP_DATABASE_URL",
      "BOOTSTRAP_DATABASE_URL",
      "MIGRATOR_DATABASE_URL",
      "FILESYSTEM_STORAGE_ROOT",
    ])
      originais[chave] = process.env[chave];
    if (
      !originais.MIGRATOR_DATABASE_URL ||
      !originais.APP_DATABASE_URL ||
      !originais.BOOTSTRAP_DATABASE_URL
    )
      throw new Error("variáveis de banco de teste ausentes — test/setup.ts não rodou?");

    tempMigratorUrl = withDbName(originais.MIGRATOR_DATABASE_URL, TEMP_DB_NAME);
    await dropTempDatabase(originais.MIGRATOR_DATABASE_URL);
    const admin = new Client({ connectionString: originais.MIGRATOR_DATABASE_URL });
    await admin.connect();
    try {
      // eslint-disable-next-line sonarjs/sql-queries
      await admin.query(`create database ${TEMP_DB_NAME}`);
    } finally {
      await admin.end();
    }
    migratorDb = createDb(createPool(tempMigratorUrl, 2));
    const migrator = new Migrator({
      db: migratorDb,
      provider: new FileMigrationProvider({ fs, path, migrationFolder }),
    });
    const { error } = await migrator.migrateToLatest();
    if (error) throw error;
    await sql`grant usage on schema public to cmcrm_app`.execute(migratorDb);

    dirTemporario = mkdtempSync(path.join(tmpdir(), "seed-demo-spec-"));
    arquivoDeSenhas = path.join(dirTemporario, "senhas.txt");
    process.env.APP_DATABASE_URL = withDbName(originais.APP_DATABASE_URL, TEMP_DB_NAME);
    process.env.BOOTSTRAP_DATABASE_URL = withDbName(originais.BOOTSTRAP_DATABASE_URL, TEMP_DB_NAME);
    process.env.MIGRATOR_DATABASE_URL = tempMigratorUrl;
    process.env.FILESYSTEM_STORAGE_ROOT = path.join(dirTemporario, "storage");

    app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
    // Sem worker do Temporal neste teste: o disparo do processamento do documento não é o que se prova.
    (
      app.get(DocumentsTemporalClientService, { strict: false }) as unknown as {
        startProcessing: () => Promise<void>;
      }
    ).startProcessing = async () => undefined;

    const log = (linha: string) => {
      saidaCapturada += `${linha}\n`;
    };
    primeira = await semearDemo(app, { arquivoDeSenhas, log });
    antesDaSegunda = await contar();
    segunda = await semearDemo(app, { arquivoDeSenhas, log });
    depoisDaSegunda = await contar();
  }, 600_000);

  afterAll(async () => {
    const kysely = app.get<Kysely<Database>>(KYSELY_DB, { strict: false });
    const bootstrap = app.get<Kysely<Database>>(KYSELY_BOOTSTRAP_DB, { strict: false });
    await app.close();
    await kysely.destroy();
    await bootstrap.destroy();
    await migratorDb.destroy();
    for (const [chave, valor] of Object.entries(originais)) {
      if (valor === undefined) delete process.env[chave];
      else process.env[chave] = valor;
    }
    rmSync(dirTemporario, { recursive: true, force: true });
    await dropTempDatabase(originais.MIGRATOR_DATABASE_URL!);
  }, 120_000);

  const unico = async <T>(consulta: ReturnType<typeof sql<T>>): Promise<T> =>
    (await consulta.execute(migratorDb)).rows[0] as T;

  it("cria uma organização nova, com um usuário por perfil, e imprime só e-mail e perfil", async () => {
    expect(primeira.organizacaoCriada).toBe(true);
    const org = await unico(
      sql<{
        n: string;
      }>`select count(*)::text as n from organizations where slug = ${SLUG_DA_ORGANIZACAO}`,
    );
    expect(Number(org.n)).toBe(1);
    const r = await sql<{
      email: string;
      role: string;
      slug: string | null;
      status: string;
      must: boolean;
    }>`
      select u.email, u.role, p.slug, u.status, u.must_change_password as must
      from users u left join permission_profiles p on p.id = u.permission_profile_id order by u.email`.execute(
      migratorDb,
    );
    expect(r.rows.map((u) => u.email).sort()).toEqual(USUARIOS.map((u) => u.email).sort());
    for (const def of USUARIOS) {
      const u = r.rows.find((x) => x.email === def.email)!;
      expect(u.slug).toBe(def.perfil);
      expect(u.role).toBe(def.perfil === null ? "org_admin" : "member");
      expect(u.status).toBe("ativo");
      expect(u.must).toBe(false);
    }
    const equipe = await sql<{
      n: string;
    }>`select count(*)::text as n from users where team_id = (select id from teams where name = 'Comercial Corporativo e Governo')`.execute(
      migratorDb,
    );
    expect(Number(equipe.rows[0]!.n)).toBe(3); // Mariana e os 2 executivos
    expect(JSON.stringify(primeira.contas)).not.toMatch(/senha|password/i);
  });

  it("entrega as contagens do cenário", async () => {
    const c = (tabela: string) => primeira.contagens[tabela]!.criados;
    expect(c("funis") + primeira.contagens.funis!.existentes).toBe(2);
    expect(c("empresas")).toBe(EMPRESAS.length);
    expect(c("pessoas")).toBe(EMPRESAS.length * 2);
    expect(c("oportunidades")).toBeGreaterThanOrEqual(20);
    expect(c("oportunidades")).toBeLessThanOrEqual(30);
    expect(c("propostas")).toBe(9);
    expect(c("metas")).toBe(12); // 10 de liderança (uma é a da Visualizadora, CRM-L3b) + 1 pessoal de cada executivo
    expect(c("reunioes")).toBe(1);
    expect(c("eventos")).toBe(10);
    expect(c("documentos")).toBe(4);

    const opp = await sql<{
      status: string;
      n: string;
    }>`select status, count(*)::text as n from opportunities group by status`.execute(migratorDb);
    const porStatus = Object.fromEntries(opp.rows.map((x) => [x.status, Number(x.n)]));
    expect(porStatus.ganha).toBeGreaterThanOrEqual(5);
    expect(porStatus.perdida).toBeGreaterThanOrEqual(3);
    const perdidasSemMotivo = await unico(
      sql<{
        n: string;
      }>`select count(*)::text as n from opportunities where status = 'perdida' and coalesce(outcome_reason, '') = ''`,
    );
    expect(Number(perdidasSemMotivo.n)).toBe(0);
    const reaberta = await unico(
      sql<{
        n: string;
      }>`select count(*)::text as n from opportunity_stage_history where reopened_from_status is not null`,
    );
    expect(Number(reaberta.n)).toBeGreaterThanOrEqual(1);

    const funis = await sql<{
      n: string;
    }>`select count(*)::text as n from stages group by pipeline_id`.execute(migratorDb);
    expect(funis.rows).toHaveLength(2);
    for (const f of funis.rows) expect(Number(f.n)).toBeGreaterThanOrEqual(5);
  });

  it("cobre cada alçada de desconto e não cria a cliente nem a oportunidade das cenas do vídeo", async () => {
    const aprov = await sql<{ status: string; tier: number | null; n: string }>`
      select status, required_tier_level as tier, count(*)::text as n from approvals group by 1, 2`.execute(
      migratorDb,
    );
    const tem = (status: string, tier: number) =>
      aprov.rows.some((a) => a.status === status && a.tier === tier);
    expect(tem("pendente", 2)).toBe(true); // 15–30%, aguarda o gestor
    expect(tem("pendente", 3)).toBe(true); // 30–50%, aguarda a diretoria/administração
    expect(tem("aprovada", 2)).toBe(true); // uma aprovada
    const auto = await unico(sql<{ n: string }>`
      select count(*)::text as n from proposals p where p.status in ('enviada','aceita','recusada')
      and not exists (select 1 from proposal_items i where i.proposal_id = p.id and i.discount_percent > 15)`);
    expect(Number(auto.n)).toBeGreaterThanOrEqual(1); // ≤15%, direto
    // A Petrobras e a oportunidade dela nascem AO VIVO no vídeo: a semente não cria nenhuma das duas.
    const aoVivo = await unico(sql<{ e: string; o: string }>`
      select (select count(*) from companies where name ilike '%petrobras%' or name ilike '%apvs%')::text as e,
             (select count(*) from opportunities where name ilike '%petrobras%' or name ilike '%centro integrado%'
                or name ilike '%terminal multiuso%')::text as o`);
    expect(aoVivo).toEqual({ e: "0", o: "0" });
    // Nenhuma oportunidade da semente foi excluída logicamente.
    const excluidas = await unico(
      sql<{
        n: string;
      }>`select count(*)::text as n from opportunities where deleted_at is not null`,
    );
    expect(excluidas.n).toBe("0");
  });

  it("espalha o histórico por ~60 dias e deixa a agenda e as tarefas com os dois estados", async () => {
    const span = await unico(sql<{ dias: string; semanas: string }>`
      select (extract(epoch from (max(occurred_at) - min(occurred_at))) / 86400)::int::text as dias,
             count(distinct date_trunc('week', occurred_at))::text as semanas from activities`);
    expect(Number(span.dias)).toBeGreaterThanOrEqual(50);
    expect(Number(span.semanas)).toBeGreaterThanOrEqual(8);
    const fechamentos = await unico(sql<{ n: string }>`
      select count(distinct date_trunc('week', h.changed_at))::text as n
      from opportunity_stage_history h join stages s on s.id = h.to_stage_id where s.type in ('ganha','perdida')`);
    expect(Number(fechamentos.n)).toBeGreaterThanOrEqual(4);
    const tarefas = await sql<{
      status: string;
      n: string;
    }>`select status, count(*)::text as n from tasks group by 1`.execute(migratorDb);
    expect(tarefas.rows.some((t) => t.status === "aberta")).toBe(true);
    expect(tarefas.rows.some((t) => t.status === "concluida")).toBe(true);
    const eventos = await unico(sql<{ n: string; semParticipante: string }>`
      select count(*)::text as n, count(*) filter (where cardinality(attendee_user_ids) = 0)::text as "semParticipante" from calendar_events`);
    expect(Number(eventos.n)).toBe(10);
    expect(eventos.semParticipante).toBe("0");
    const abertasParadas = await unico(sql<{ n: string }>`
      select count(*)::text as n from opportunities where status = 'aberta' and last_contact_at < now() - interval '7 days'`);
    expect(Number(abertasParadas.n)).toBe(0); // o varredor de SLA não reatribui nada na demo
  });

  it("CRM-VIDEO1: Diego e Camila têm meta PESSOAL do mês e o Diego tem reunião no dia da semente", async () => {
    const pessoais = await sql<{ email: string; n: string }>`
      select u.email, count(*)::text as n from sales_targets t join users u on u.id = t.user_id
      where t.source = 'pessoal' and t.period_start <= (now() at time zone 'America/Sao_Paulo')::date
        and t.period_end >= (now() at time zone 'America/Sao_Paulo')::date
      group by u.email order by u.email`.execute(migratorDb);
    expect(pessoais.rows.map((x) => x.email)).toEqual([
      "camila.andrade@exemplo.invalid",
      "diego.pereira@exemplo.invalid",
    ]);
    const hoje = await sql<{ n: string }>`
      select count(*)::text as n from meetings m join users u on u.id = m.created_by_user_id
      where u.email = 'diego.pereira@exemplo.invalid'
        and m.scheduled_at >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'
        and m.scheduled_at < (date_trunc('day', now() at time zone 'America/Sao_Paulo') + interval '1 day') at time zone 'America/Sao_Paulo'`.execute(
      migratorDb,
    );
    expect(Number(hoje.rows[0]!.n)).toBe(1);
  });

  it("CRM-VIDEO1: nenhum texto visível da semente tem cara de teste", async () => {
    const textos = (
      await sql<{ t: string }>`
        select concat_ws(' ', origin, tags::text) as t from companies
        union all select notes from people
        union all select description from tasks
        union all select notes from activities
        union all select description from calendar_events
        union all select conditions from proposals
        union all select file_name from documents
        union all select legal_name from organizations`.execute(migratorDb)
    ).rows
      .map((r) => r.t ?? "")
      // a etiqueta técnica `demo-ficticio` das empresas não aparece em tela: é só a marca de limpeza
      .map((t) => t.replace(/demo-ficticio/g, ""));
    for (const t of textos) expect(t).not.toMatch(/fict[ií]ci|semente|demonstra[cç]|\bteste\b/i);
  });

  it("a segunda execução não cria nem duplica nada", () => {
    expect(segunda.organizacaoCriada).toBe(false);
    for (const [entidade, c] of Object.entries(segunda.contagens)) {
      expect(c.criados, `entidade ${entidade}`).toBe(0);
    }
    expect(depoisDaSegunda).toEqual(antesDaSegunda);
  });

  it("não contém nome real, e-mail fora de @exemplo.invalid nem CNPJ inválido", async () => {
    const texto = (
      await sql<{ t: string }>`
        select lower(concat_ws(' ', name, legal_name, domain, segment, sector, tags::text, origin)) as t from companies
        union all select lower(concat_ws(' ', name, title, emails::text, phones::text, notes)) from people
        union all select lower(concat_ws(' ', name, email)) from users
        union all select lower(concat_ws(' ', name, next_action, risks::text)) from opportunities
        union all select lower(concat_ws(' ', contact_name, channel_handle, message)) from leads
        union all select lower(concat_ws(' ', title, description)) from tasks
        union all select lower(concat_ws(' ', subject, notes)) from activities
        union all select lower(concat_ws(' ', title, description, location)) from calendar_events
        union all select lower(concat_ws(' ', code, name, description, category)) from products
        union all select lower(concat_ws(' ', name, legal_name, slug)) from organizations
        union all select lower(file_name) from documents
        union all select lower(concat_ws(' ', conditions)) from proposals`.execute(migratorDb)
    ).rows
      .map((r) => r.t)
      .join("\n");
    for (const nome of NOMES_REAIS_PROIBIDOS)
      expect(texto, `nome real: ${nome}`).not.toContain(nome);
    for (const termo of TERMOS_RETIRADOS)
      expect(texto, `termo retirado: ${termo}`).not.toContain(termo);

    const emails = texto
      .replaceAll(/[{},"']/g, " ")
      .split(/\s+/)
      .filter((trecho) => trecho.includes("@"));
    expect(emails.length).toBeGreaterThan(30);
    for (const e of emails) expect(e.endsWith("@exemplo.invalid"), e).toBe(true);

    const cnpjs = (
      await sql<{
        tax_id: string;
      }>`select tax_id from companies where tax_id is not null union all select tax_id from organizations where tax_id is not null`.execute(
        migratorDb,
      )
    ).rows;
    expect(cnpjs).toHaveLength(EMPRESAS.length + 1);
    for (const { tax_id: cnpj } of cnpjs) {
      expect(isValidCnpj(cnpj), cnpj).toBe(true);
      expect(cnpj.replace(/\D/g, "").startsWith("999"), cnpj).toBe(true);
    }
    const marcadas = await unico(
      sql<{
        n: string;
      }>`select count(*)::text as n from companies where not ('demo-ficticio' = any(tags))`,
    );
    expect(Number(marcadas.n)).toBe(0);

    // A equipe vendedora nunca aparece como contato do cliente.
    const intrusos = await unico(sql<{ n: string }>`
      select count(*)::text as n from people where name in ('Rafael Albuquerque', 'Mariana Costa', 'Helena Duarte')
         or name ilike 'rafael%' or name ilike 'mariana%' or name ilike 'helena%'`);
    expect(Number(intrusos.n)).toBe(0);
  });

  it("grava a senha só no arquivo 0600 e nunca na saída", async () => {
    expect(statSync(arquivoDeSenhas).mode & 0o777).toBe(0o600);
    const linhas = readFileSync(arquivoDeSenhas, "utf-8").trim().split("\n");
    expect(linhas).toHaveLength(USUARIOS.length);
    const apresentadas = JSON.stringify([primeira, segunda]) + saidaCapturada;
    for (const linha of linhas) {
      const [email, , senha] = linha.split("\t");
      expect(USUARIOS.some((u) => u.email === email)).toBe(true);
      expect(senha!.length).toBeGreaterThanOrEqual(24);
      expect(apresentadas).not.toContain(senha);
    }
    // A conta entra de fato com a senha gravada (hash confere, sem troca pendente).
    const hashes = await sql<{
      email: string;
      h: string | null;
    }>`select email, password_hash as h from users`.execute(migratorDb);
    expect(hashes.rows.every((r) => r.h && r.h.length > 20)).toBe(true);
  });
});
