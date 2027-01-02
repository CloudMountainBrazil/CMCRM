import { createHash, randomUUID } from "node:crypto";
import { Client } from "pg";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  NAMESPACE_ENTIDADE_SINTETICA,
  TABELAS_AUDITADAS,
} from "../../../../packages/db/migrations/0154_audit_coverage_all_tenant_tables.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticPipelineStage,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-AUDIT48b — as 57 tabelas de tenant sem auditoria (migration 0154) passam a gravar em
 * `audit_log`: (a) uma amostra por tipo gera linha com ator; (b) coluna sensível fica fora de
 * `changes`; (c) escrita fora de tenant (login/backchannel, role `cmcrm_iam_admin`) não quebra;
 * (d) purga LGPD/retenção (`cmcrm_retention`, sem INSERT em audit_log) roda com os gatilhos ligados;
 * (e) o id sintético é o UUID v5 documentado. O round-trip up/down está em
 * `test/migrations/audit-coverage-0154.spec.ts`.
 */
const db = getMigratorDb();
/**
 * CMPEX F7 (0162/0163). `cmpex_outbox` e `cmpex_opportunity_revisions` ficam de fora da auditoria
 * de propósito: são derivadas de `opportunities`/`proposals` (já auditadas) e o outbox é imutável
 * por gatilho; auditá-las dobraria cada evento em `audit_log`.
 */
const TABELAS_AUDITADAS_CMPEX = ["opportunity_cmpex_projects", "opportunity_addendum_ledger"];
/** 0174 — catálogo de vertical/subvertical e o controle do envio da lista. */
const TABELAS_AUDITADAS_VERTICAL = ["verticals", "subverticals", "vertical_catalog_state"];
/** 0181 — controle da exportação da organização. */
const TABELAS_AUDITADAS_EXPORTACAO = ["tenant_exports"];
/** 0185 — contador de chamadas de IA por execução. */
const TABELAS_AUDITADAS_IA = ["ai_execution_calls", "ai_budget_reservations"];
/** 0188 a 0192 — certame, Radar, fornecedores, revisão e mensagens da equipe. */
const TABELAS_AUDITADAS_L1 = [
  "bids",
  "bid_origins",
  "bid_lots",
  "bid_leads",
  "bid_doubts",
  "radar_profiles",
  "radar_tracks",
  "radar_pending",
  "radar_entries",
  "radar_versions",
  "radar_pdf_imports",
  "supplier_inbox",
  "supplier_events",
  "bid_merges",
  "bid_reminders",
  "bid_lot_values",
  // 0280 — previsão derivada do edital.
  "bid_forecasts",
  // 0281 — o que a caixa de fornecedores isolou.
  "supplier_isolated",
  "document_reviews",
  "team_letters",
  // 0240 — grupos das mensagens da equipe.
  "team_groups",
  "team_group_members",
  // 0290 — avisos de esquecimento entre as pontas.
  "pair_erasure_notices",
  // 0295 — arquivos que a retenção ainda vai apagar.
  "retention_file_queue",
  // 0305 — rotina de envio falhando numa organização.
  "presales_envio_falhas",
  // 0302 — atualizações de demanda a caminho do CMPCP.
  "presales_update_sends",
];
/** 0309 — chave de cada criação pedida pela tela. */
const TABELAS_AUDITADAS_CRIACAO = ["chaves_de_criacao"];
/** 0210 — data efetiva confirmada da venda. */
const TABELAS_AUDITADAS_VENDA = ["opportunity_win_dates"];
/** 0218 — foto de cadastro (a imagem fica fora da trilha). */
const TABELAS_AUDITADAS_FOTO = ["record_photos"];
let org: SyntheticOrg;
let user: SyntheticUser;

async function comRole<T>(
  url: string | undefined,
  orgId: string | null,
  fn: (c: Client) => Promise<T>,
): Promise<T> {
  if (!url) throw new Error("URL da role ausente (packages/db/.env.test)");
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await c.query("begin");
    if (orgId) await c.query("select set_config('app.current_org_id', $1, true)", [orgId]);
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
}

/** Mesma fórmula do banco: UUID v5 (SHA-1) no namespace fixo, nome = tabela US chave1 US chave2. */
function uuidV5(tabela: string, chave: string[]): string {
  const ns = Buffer.from(NAMESPACE_ENTIDADE_SINTETICA.replace(/-/g, ""), "hex");
  // SHA-1 é o que o UUID v5 (RFC 4122) manda; não é uso de segurança, é derivação de id estável.
  // eslint-disable-next-line sonarjs/hashing
  const h = createHash("sha1")
    .update(Buffer.concat([ns, Buffer.from([tabela, ...chave].join("\x1f"), "utf8")]))
    .digest()
    .subarray(0, 16);
  h[6] = ((h[6] ?? 0) & 0x0f) | 0x50;
  h[8] = ((h[8] ?? 0) & 0x3f) | 0x80;
  const x = h.toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

async function trilha(tabela: string, entityId: string) {
  const r = await sql<{
    action: string;
    actor_user_id: string | null;
    organization_id: string;
    changes: { old: Record<string, unknown> | null; new: Record<string, unknown> | null } & Record<
      string,
      unknown
    >;
  }>`select action, actor_user_id, organization_id, changes from audit_log
      where entity_table = ${tabela} and entity_id = ${entityId} order by created_at, id`.execute(
    db,
  );
  return r.rows;
}

/** Escreve como o dono das tabelas (migrator) com o ator no GUC, como o `withTenant` faz. */
async function comAtor<T>(fn: (trx: typeof db) => Promise<T>): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.current_actor_user_id', ${user.id}, true)`.execute(trx);
    return fn(trx as unknown as typeof db);
  });
}

beforeAll(async () => {
  org = await createSyntheticOrg("aud48");
  user = await createSyntheticUser(org, `ator-${randomUUID().slice(0, 8)}@aud48.test`);
});

afterAll(async () => {
  await deleteSyntheticOrg(org.id);
  await closeTestDbConnections();
});

describe("0154: cobertura das 55 tabelas", () => {
  it("a lista cobre exatamente as 56 tabelas de tenant e cada uma tem o gatilho de auditoria", async () => {
    expect(TABELAS_AUDITADAS).toHaveLength(55);
    expect(new Set(TABELAS_AUDITADAS.map((t) => t.tabela)).size).toBe(55);
    const r = await sql<{ tabela: string }>`
      select c.relname as tabela from pg_trigger t join pg_class c on c.oid = t.tgrelid
       where not t.tgisinternal and t.tgfoid::regproc::text = 'audit_log_capture_ext'`.execute(db);
    // CMPEX F7 (0162/0163): duas tabelas de dado do cliente nascidas depois da 0154 também usam a
    // função `audit_log_capture_ext` (vínculo com projetos e livro de aditivos).
    expect(new Set(r.rows.map((x) => x.tabela))).toEqual(
      new Set([
        ...TABELAS_AUDITADAS.map((t) => t.tabela),
        ...TABELAS_AUDITADAS_CMPEX,
        ...TABELAS_AUDITADAS_EXPORTACAO,
        ...TABELAS_AUDITADAS_VERTICAL,
        ...TABELAS_AUDITADAS_IA,
        ...TABELAS_AUDITADAS_L1,
        ...TABELAS_AUDITADAS_VENDA,
        ...TABELAS_AUDITADAS_FOTO,
        ...TABELAS_AUDITADAS_CRIACAO,
      ]),
    );
    // nenhuma tabela de tenant (com organization_id) ficou sem NENHUM gatilho audit_log_capture*
    // 0184: controle da troca de texto do esquecimento. Guardam o identificador procurado e a cópia
    // limpa da demanda; um gatilho levaria o nome para a trilha, por isso não têm, de propósito.
    // 0297: o mesmo vale para os termos que a ocultação procura (erasure_mask_terms).
    const sem = await sql<{ tabela: string }>`
      select c.relname as tabela from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and c.relname not in ('audit_log', 'audit_chain_head', 'audit_chain_tombstone', 'cmpex_outbox', 'cmpex_opportunity_revisions', 'erasure_text_jobs', 'erasure_demand_envelopes', 'erasure_mask_terms')
         and exists (select 1 from pg_attribute a where a.attrelid = c.oid
                      and a.attname = 'organization_id' and not a.attisdropped)
         and not exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
                          where t.tgrelid = c.oid and not t.tgisinternal
                            and p.proname like 'audit_log_capture%')
       order by 1`.execute(db);
    expect(sem.rows.map((x) => x.tabela)).toEqual([]);
  });

  it("0185: criar, somar e apagar o contador de chamadas de IA deixa trilha com o ator", async () => {
    const execucao = `exec-${randomUUID()}`;
    await comAtor(async (trx) => {
      await sql`insert into ai_execution_calls (organization_id, execution_id)
        values (${org.id}, ${execucao})`.execute(trx);
      await sql`update ai_execution_calls set calls = calls + 1
        where organization_id = ${org.id} and execution_id = ${execucao}`.execute(trx);
      await sql`delete from ai_execution_calls
        where organization_id = ${org.id} and execution_id = ${execucao}`.execute(trx);
    });
    const linhas = await trilha(
      "ai_execution_calls",
      uuidV5("ai_execution_calls", [org.id, execucao]),
    );
    expect(linhas.map((l) => l.action).sort()).toEqual(["delete", "insert", "update"]);
    expect(linhas.every((l) => l.actor_user_id === user.id && l.organization_id === org.id)).toBe(
      true,
    );
    expect(linhas.find((l) => l.action === "update")?.changes).toMatchObject({
      old: { calls: 1 },
      new: { calls: 2 },
    });
  });
  it("0193: reservar e liquidar saldo de IA deixa trilha com o ator", async () => {
    const chave = `op-${randomUUID()}`;
    await comAtor(async (trx) => {
      await sql`insert into ai_budget_reservations (organization_id, operation_key, task_type, period_key, reserved_usd)
        values (${org.id}, ${chave}, 'analise-ia', '2026-12', 1)`.execute(trx);
      await sql`update ai_budget_reservations set status = 'liquidada', charged_usd = 0.1
        where organization_id = ${org.id} and operation_key = ${chave}`.execute(trx);
    });
    const linhas = await trilha(
      "ai_budget_reservations",
      uuidV5("ai_budget_reservations", [org.id, chave]),
    );
    expect(linhas.map((l) => l.action).sort()).toEqual(["insert", "update"]);
    expect(linhas.every((l) => l.actor_user_id === user.id)).toBe(true);
  });

  it("(b) toda coluna de nome sensível das 55 está na lista de omitidas", async () => {
    const cols = await sql<{ tabela: string; coluna: string }>`
      select table_name as tabela, column_name as coluna from information_schema.columns
       where table_schema = 'public' and table_name = any(${TABELAS_AUDITADAS.map((t) => t.tabela)})
         and (column_name ~ '(hash|nonce|verifier|_mac$|^salt$|^embedding$|^body|^content$|password|(^|_)token($|_)|secret|public_key|storage_key|^jwks$|^value_)')`.execute(
      db,
    );
    const faltando = cols.rows
      .filter(
        (c) => !TABELAS_AUDITADAS.find((t) => t.tabela === c.tabela)?.omite.includes(c.coluna),
      )
      // `sha256` de arquivo/requisição é impressão digital pública (não segredo) quando não é
      // `*_sha256` de estado/binding; aqui só entram as que casaram com o padrão acima.
      .map((c) => `${c.tabela}.${c.coluna}`);
    expect(faltando).toEqual([]);
    // toda coluna omitida existe de verdade (erro de digitação na lista deixaria o segredo passar)
    const existentes = await sql<{ tabela: string; coluna: string }>`
      select table_name as tabela, column_name as coluna from information_schema.columns
       where table_schema = 'public' and table_name = any(${TABELAS_AUDITADAS.map((t) => t.tabela)})`.execute(
      db,
    );
    const set = new Set(existentes.rows.map((c) => `${c.tabela}.${c.coluna}`));
    const inexistentes = TABELAS_AUDITADAS.flatMap((t) =>
      [...t.omite, ...(t.chave ?? [])].map((c) => `${t.tabela}.${c}`),
    ).filter((x) => !set.has(x));
    expect(inexistentes).toEqual([]);
  });
});

describe("0154 (b2): coluna bytea/jsonb/json das 55 só entra em changes se estiver NA LISTA de permitidas", () => {
  /**
   * Segredo costuma morar em coluna de nome inocente (`metrics`, `value`, `payload`...), por isso o
   * teste olha o TIPO, não o nome: toda coluna bytea/jsonb/json de tabela auditada ou está em
   * `omite` ou está aqui, com o motivo. Coluna nova com esses tipos faz o teste falhar até alguém
   * decidir (e escrever o porquê) se ela pode ir para a trilha.
   */
  const PERMITIDAS: Record<string, string> = {
    // contagens, valores e booleanos calculados pelo worker (account-health-snapshot.ts): sem texto livre
    "account_health_snapshots.metrics": "números e booleanos de saúde da conta",
    // contagens e totais do funil (pipeline-health-snapshot.ts): sem texto livre
    "pipeline_health_snapshots.metrics": "contagens e totais agregados do funil",
  };

  it("bytea/jsonb/json: omitida ou permitida explicitamente; a lista de permitidas não tem item velho", async () => {
    const r = await sql<{ tabela: string; coluna: string }>`
      select table_name as tabela, column_name as coluna from information_schema.columns
       where table_schema = 'public' and table_name = any(${TABELAS_AUDITADAS.map((t) => t.tabela)})
         and udt_name in ('bytea', 'jsonb', 'json') order by 1, 2`.execute(db);
    const fora = r.rows
      .filter(
        (c) => !TABELAS_AUDITADAS.find((t) => t.tabela === c.tabela)?.omite.includes(c.coluna),
      )
      .map((c) => `${c.tabela}.${c.coluna}`);
    expect(fora.filter((x) => !(x in PERMITIDAS))).toEqual([]);
    const todas = new Set(r.rows.map((c) => `${c.tabela}.${c.coluna}`));
    expect(Object.keys(PERMITIDAS).filter((x) => !todas.has(x))).toEqual([]);
  });
});

describe("0154 (a): uma amostra por tipo grava linha com ator", () => {
  it("negócio: account_visits", async () => {
    const companyId = await createSyntheticCompany(org, "Empresa AUD48");
    const id = randomUUID();
    await comAtor((trx) =>
      sql`insert into account_visits (id, organization_id, user_id, company_id)
          values (${id}, ${org.id}, ${user.id}, ${companyId})`.execute(trx),
    );
    const linhas = await trilha("account_visits", id);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({
      action: "insert",
      actor_user_id: user.id,
      organization_id: org.id,
    });
  });

  it("configuração: user_ui_preferences", async () => {
    const id = randomUUID();
    await comAtor((trx) =>
      sql`insert into user_ui_preferences (id, organization_id, user_id, scope, value)
          values (${id}, ${org.id}, ${user.id}, 'aud48', '{"a":1}'::jsonb)`.execute(trx),
    );
    const linhas = await trilha("user_ui_preferences", id);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ action: "insert", actor_user_id: user.id });
  });

  it("conversa: ai_analysis_threads (título omitido)", async () => {
    const id = randomUUID();
    await comAtor((trx) =>
      sql`insert into ai_analysis_threads (id, organization_id, created_by_user_id, title)
          values (${id}, ${org.id}, ${user.id}, 'TITULO-PRIVADO-AUD48')`.execute(trx),
    );
    const linhas = await trilha("ai_analysis_threads", id);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]?.actor_user_id).toBe(user.id);
    expect(JSON.stringify(linhas[0]?.changes)).not.toContain("TITULO-PRIVADO-AUD48");
    expect(linhas[0]?.changes.new).not.toHaveProperty("title");
  });

  it("técnica: notifications (slim) grava só o que mudou", async () => {
    const id = randomUUID();
    await comAtor((trx) =>
      sql`insert into notifications (id, organization_id, user_id, kind, title, body, route)
          values (${id}, ${org.id}, ${user.id}, 'teste', 'TITULO-NOTIF', 'CORPO-NOTIF', '/x')`.execute(
        trx,
      ),
    );
    await comAtor((trx) =>
      sql`update notifications set read_at = now() where id = ${id}`.execute(trx),
    );
    // UPDATE sem mudança nenhuma não grava linha
    await comAtor((trx) => sql`update notifications set kind = kind where id = ${id}`.execute(trx));
    const linhas = await trilha("notifications", id);
    expect(linhas.map((l) => l.action)).toEqual(["insert", "update"]);
    expect(Object.keys(linhas[1]?.changes.new ?? {})).toEqual(["read_at"]);
    expect(Object.keys(linhas[1]?.changes.old ?? {})).toEqual(["read_at"]);
    expect(JSON.stringify(linhas)).not.toMatch(/TITULO-NOTIF|CORPO-NOTIF/);
  });

  it("iam_*: entity_id sintético (UUID v5), tenant da linha e ator", async () => {
    const jti = `jti-${randomUUID()}`;
    await comAtor((trx) =>
      sql`insert into iam_machine_jti (organization_id, jti, expires_at)
          values (${org.id}, ${jti}, now() + interval '1 hour')`.execute(trx),
    );
    const esperado = uuidV5("iam_machine_jti", [org.id, jti]);
    const linhas = await trilha("iam_machine_jti", esperado);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({
      action: "insert",
      actor_user_id: user.id,
      organization_id: org.id,
    });
    expect(esperado[14]).toBe("5"); // versão 5
    expect("89ab").toContain(esperado[19]); // variante RFC 4122
    // o jti (a chave) não aparece em lugar nenhum da linha de trilha
    expect(JSON.stringify(linhas)).not.toContain(jti);
    // estável: a mesma chave dá o mesmo id
    expect(uuidV5("iam_machine_jti", [org.id, jti])).toBe(esperado);
  });
});

describe("0154 (b): coluna sensível fora de changes", () => {
  it("user_sessions (slim): hash, user agent e ip nunca entram; UPDATE de só-segredo lista o NOME da coluna", async () => {
    const id = randomUUID();
    await comAtor((trx) =>
      sql`insert into user_sessions (id, organization_id, user_id, refresh_token_hash, expires_at, user_agent, ip)
          values (${id}, ${org.id}, ${user.id}, 'HASH-SEGREDO-1', now() + interval '1 day', 'UA-SEGREDO', '10.9.8.7')`.execute(
        trx,
      ),
    );
    await comAtor((trx) =>
      sql`update user_sessions set refresh_token_hash = 'HASH-SEGREDO-2' where id = ${id}`.execute(
        trx,
      ),
    );
    await comAtor((trx) =>
      sql`update user_sessions set revoked_at = now(), revoked_reason = 'logout' where id = ${id}`.execute(
        trx,
      ),
    );
    const linhas = await trilha("user_sessions", id);
    expect(linhas.map((l) => l.action)).toEqual(["insert", "update", "update"]);
    expect(JSON.stringify(linhas)).not.toMatch(/HASH-SEGREDO|UA-SEGREDO|10\.9\.8\.7/);
    // rotação do hash: nada de valor, só o nome da coluna que mudou
    expect(linhas[1]?.changes.old).toEqual({});
    expect(linhas[1]?.changes.omitted_columns).toEqual(["refresh_token_hash"]);
    expect(Object.keys(linhas[2]?.changes.new ?? {}).sort()).toEqual([
      "revoked_at",
      "revoked_reason",
    ]);
  });

  it("iam_login_tx: nonce, code_verifier, state e binding fora; chave sintética", async () => {
    const state = `STATE-${randomUUID()}`;
    await comAtor((trx) =>
      sql`insert into iam_login_tx (organization_id, state_sha256, nonce, code_verifier, browser_binding_sha256, expires_at)
          values (${org.id}, ${state}, 'NONCE-SEGREDO', 'VERIFIER-SEGREDO', 'BINDING-SEGREDO', now() + interval '5 minutes')`.execute(
        trx,
      ),
    );
    const linhas = await trilha("iam_login_tx", uuidV5("iam_login_tx", [org.id, state]));
    expect(linhas).toHaveLength(1);
    expect(JSON.stringify(linhas)).not.toMatch(
      /NONCE-SEGREDO|VERIFIER-SEGREDO|BINDING-SEGREDO|STATE-/,
    );
  });

  it("document_chunks (slim): nem texto nem embedding entram", async () => {
    const id = randomUUID();
    const vetor = `[${Array.from({ length: 1536 }, () => "0.123456").join(",")}]`;
    const doc = randomUUID();
    await db.transaction().execute(async (trx) => {
      await sql`select set_config('app.current_actor_user_id', ${user.id}, true)`.execute(trx);
      // FK do documento: usa um documento real mínimo
      await sql`insert into documents (id, organization_id, file_name, storage_key, declared_mime_type, size_bytes, uploaded_by_user_id)
                values (${doc}, ${org.id}, 'a.txt', ${"k-" + doc}, 'text/plain', 1, ${user.id})`.execute(
        trx,
      );
      await sql`insert into document_chunks (id, organization_id, document_id, chunk_index, page, start_offset, end_offset, text, embedding_model, embedding)
                values (${id}, ${org.id}, ${doc}, 0, 1, 0, 10, 'TEXTO-DO-DOCUMENTO', 'm', ${vetor}::vector)`.execute(
        trx,
      );
    });
    const linhas = await trilha("document_chunks", id);
    expect(linhas).toHaveLength(1);
    const json = JSON.stringify(linhas);
    expect(json).not.toContain("TEXTO-DO-DOCUMENTO");
    expect(json).not.toContain("0.123456");
    expect(json.length).toBeLessThan(900);
  });
});

describe("0154 (c): escrita fora de tenant, como no login/backchannel, não falha", () => {
  it("cmcrm_iam_admin (sem INSERT permitido em audit_log pela RLS dele) escreve iam_* e a trilha sai com o tenant da linha", async () => {
    await comRole(process.env.IAM_ADMIN_DATABASE_URL, org.id, async (c) => {
      await c.query(
        "insert into iam_integration (organization_id, integration_mode) values ($1, 'local')",
        [org.id],
      );
    });
    await comRole(process.env.IAM_ADMIN_DATABASE_URL, org.id, async (c) => {
      await c.query("update iam_integration set frozen_at = now() where organization_id = $1", [
        org.id,
      ]);
    });
    const linhas = await trilha("iam_integration", uuidV5("iam_integration", [org.id]));
    expect(linhas.map((l) => l.action)).toEqual(["insert", "update"]);
    expect(linhas.every((l) => l.organization_id === org.id && l.actor_user_id === null)).toBe(
      true,
    );
    expect(Object.keys(linhas[1]?.changes.new ?? {})).toContain("frozen_at");
  });

  it("sem tenant definido (nenhum app.current_org_id): a escrita passa e a trilha usa o tenant da linha", async () => {
    // migrator não define app.current_org_id; o gatilho invoker antigo dependia dele.
    const jti = `jti-${randomUUID()}`;
    await db.transaction().execute(async (trx) => {
      await sql`select set_config('app.current_org_id', '', true)`.execute(trx);
      await sql`insert into iam_machine_jti (organization_id, jti, expires_at) values (${org.id}, ${jti}, now() + interval '1 hour')`.execute(
        trx,
      );
    });
    expect(await trilha("iam_machine_jti", uuidV5("iam_machine_jti", [org.id, jti]))).toHaveLength(
      1,
    );
  });

  it("dono do audit_log SEM bypass de RLS: a policy do dono é o que deixa o definer gravar", async () => {
    const dono = `aud48_dono_${randomUUID().slice(0, 8)}`;
    // as empresas nascem ANTES da transação (ALTER OWNER segura lock em audit_log)
    const empresas = [
      await createSyntheticCompany(org, `Empresa dono A ${dono}`),
      await createSyntheticCompany(org, `Empresa dono B ${dono}`),
    ];
    const c = new Client({ connectionString: process.env.MIGRATOR_DATABASE_URL });
    await c.connect();
    try {
      await c.query("begin");
      // DDL não aceita bind de identificador; `dono` é gerado aqui (nunca entrada externa).
      // eslint-disable-next-line sonarjs/sql-queries
      await c.query(`create role ${dono} nologin`);
      // DDL não aceita bind de identificador; `dono` é gerado aqui (nunca entrada externa).
      // eslint-disable-next-line sonarjs/sql-queries
      await c.query(`alter table audit_log owner to ${dono}`);
      // DDL não aceita bind de identificador; `dono` é gerado aqui (nunca entrada externa).
      // eslint-disable-next-line sonarjs/sql-queries
      await c.query(`alter function audit_log_capture_ext() owner to ${dono}`);
      // SEM app.current_org_id: a policy pública (organization_id = current_org_id()) não vale
      const tentar = async (empresa: string): Promise<string | null> => {
        await c.query("savepoint s");
        try {
          await c.query(
            "insert into account_visits (organization_id, user_id, company_id) values ($1, $2, $3)",
            [org.id, user.id, empresa],
          );
          await c.query("release savepoint s");
          return null;
        } catch (e) {
          await c.query("rollback to savepoint s");
          return (e as Error).message;
        }
      };
      // sem a policy do dono, o INSERT em audit_log (RLS forçada, dono sem bypass) é recusado
      expect(await tentar(empresas[0]!)).toMatch(/row-level security/);
      // a mesma policy que a 0154 cria para o dono, recriada para este dono de teste
      const pol = await c.query<{ with_check: string }>(
        "select with_check from pg_policies where policyname = 'audit_log_owner_definer_insert'",
      );
      expect(pol.rows).toHaveLength(1);
      // eslint-disable-next-line sonarjs/sql-queries
      await c.query(
        `create policy audit_log_dono_teste on audit_log for insert to ${dono} with check (${pol.rows[0]?.with_check})`,
      );
      expect(await tentar(empresas[1]!)).toBeNull();
      await c.query("rollback");
    } finally {
      await c.end();
    }
  });

  it("linha sem organização não é auditada e a transação segue (função direta, sem tenant)", async () => {
    // As 55 tabelas têm organization_id NOT NULL; o ramo é provado numa tabela temporária da transação.
    await db.transaction().execute(async (trx) => {
      await sql`create temp table t_sem_org (id uuid primary key default gen_random_uuid(), organization_id uuid)`.execute(
        trx,
      );
      await sql`create trigger audit_t after insert or update or delete on t_sem_org
                for each row execute function audit_log_capture_ext('', '', 'full')`.execute(trx);
      await sql`insert into t_sem_org (organization_id) values (null)`.execute(trx);
      const n = await sql<{
        n: string;
      }>`select count(*)::text as n from audit_log where entity_table = 't_sem_org'`.execute(trx);
      expect(n.rows[0]?.n).toBe("0");
    });
  });
});

describe("0154 (d): a purga LGPD/retenção roda com os gatilhos ligados", () => {
  it("cmcrm_retention (sem INSERT em audit_log) apaga erasure_value_trail_scrub e não apaga iam_contingency_event; a trilha sai pelo definer", async () => {
    const scrubId = randomUUID();
    const eventoId = randomUUID();
    const companyId = await createSyntheticCompany(org, "Empresa AUD48 purga");
    const ps = await createSyntheticPipelineStage(org);
    const oppId = await createSyntheticOpportunity(org, companyId, ps, "Oportunidade AUD48");
    const trailId = randomUUID();
    await db.transaction().execute(async (trx) => {
      await sql`insert into opportunity_value_trail (id, organization_id, opportunity_id, new_value, source)
                values (${trailId}, ${org.id}, ${oppId}, 1, 'vendedor')`.execute(trx);
    });
    await comAtor((trx) =>
      sql`insert into erasure_value_trail_scrub (id, organization_id, trail_id, new_note)
          values (${scrubId}, ${org.id}, ${trailId}, 'NOTA-APAGADA')`.execute(trx),
    );
    await comAtor((trx) =>
      sql`insert into iam_contingency_event (organization_id, contingency_event_id, local_user_id, identity_epoch, occurred_at)
          values (${org.id}, ${eventoId}, ${user.id}, 1, now())`.execute(trx),
    );
    await comRole(process.env.RETENTION_DATABASE_URL, org.id, async (c) => {
      const a = await c.query("delete from erasure_value_trail_scrub where id = $1", [scrubId]);
      expect(a.rowCount).toBe(1);
    });
    // Em conexão própria: a recusa aborta a transação em que acontece.
    await expect(
      comRole(process.env.RETENTION_DATABASE_URL, org.id, (c) =>
        c.query(
          "delete from iam_contingency_event where organization_id = $1 and contingency_event_id = $2",
          [org.id, eventoId],
        ),
      ),
    ).rejects.toThrow(/permission denied/);
    expect((await trilha("erasure_value_trail_scrub", scrubId)).map((l) => l.action)).toEqual([
      "insert",
      "delete",
    ]);
    const evt = await trilha(
      "iam_contingency_event",
      uuidV5("iam_contingency_event", [org.id, eventoId]),
    );
    expect(evt.map((l) => l.action)).toEqual(["insert"]);
    expect(JSON.stringify(await trilha("erasure_value_trail_scrub", scrubId))).not.toContain(
      "NOTA-APAGADA",
    );
  });

  it("nem a retenção apaga as linhas gravadas pelo definer (ninguém apaga trilha)", async () => {
    await expect(
      comRole(process.env.RETENTION_DATABASE_URL, org.id, (c) =>
        c.query("delete from audit_log where organization_id = $1", [org.id]),
      ),
    ).rejects.toThrow(/permission denied|imutavel/);
  });
});
