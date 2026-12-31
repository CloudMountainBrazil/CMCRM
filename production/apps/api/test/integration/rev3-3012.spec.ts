import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { cifrarTexto, contarEmClaro, decifrarTexto } from "db";
import { AiActionExecutorService } from "../../src/modules/ai-action-execution/ai-action-executor.service.js";
import { AiAutomaticActionService } from "../../src/modules/ai-autonomy/automatic-action.service.js";
import { validarProposta } from "../../src/modules/presales-inbound/inbound-contract.js";
import { AtendimentoTitularService } from "../../src/modules/privacy/atendimento-titular.service.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import { situacaoDoCertame } from "../../src/modules/radar/lembretes.js";
import { withTenant } from "db";
import { runRetentionSweep } from "../../../../infra/temporal/src/privacy/retention-sweep.js";
import { objectPathFor } from "../../../../infra/temporal/src/storage/filesystem-storage.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** CMCRM-FECHAREV3: os achados da terceira revisão. Dado fictício. */
const migrator = getMigratorDb();
const db = getAppDb();
const storage = mkdtempSync(join(tmpdir(), "rev3-"));
process.env.FILESYSTEM_STORAGE_ROOT = storage;
const orgs: SyntheticOrg[] = [];
let org: SyntheticOrg;
let admin: SyntheticUser;

beforeAll(async () => {
  org = await createSyntheticOrg("rev3");
  orgs.push(org);
  admin = await createSyntheticUser(org, `a-${randomUUID()}@exemplo.invalid`, "org_admin");
});
afterAll(async () => {
  for (const o of orgs) await deleteSyntheticOrg(o.id);
  await closeTestDbConnections();
  rmSync(storage, { recursive: true, force: true });
});

const politica = (tipo: string) =>
  sql`insert into data_retention_policies (organization_id, data_type, retention_days, enabled)
    values (${org.id}, ${tipo}, 30, true) on conflict do nothing`.execute(migrator);
const varrer = () => runRetentionSweep({ db, storageRoot: storage, organizationId: org.id });
const um = async <T>(q: { execute(d: typeof migrator): Promise<{ rows: T[] }> }) =>
  (await q.execute(migrator)).rows[0]!;

describe("M2: retenção não religa certame com lead", () => {
  it("cancelamento aprovado fica, com ou sem lead (REVISAO-4, baixo 2)", async () => {
    const certame = async (comLead: boolean) => {
      const { id: bid } = await um(
        sql<{ id: string }>`insert into bids (organization_id, agency_name, year, process)
          values (${org.id}, 'Órgão inventado', 2030, ${randomUUID()}) returning id`,
      );
      if (comLead) {
        const { id } = await um(
          sql<{ id: string }>`insert into leads (organization_id, origin, channel_handle)
            values (${org.id}, 'licitacao', 'x') returning id`,
        );
        await sql`insert into bid_leads (organization_id, bid_id, lead_id)
          values (${org.id}, ${bid}, ${id})`.execute(migrator);
      }
      await sql`insert into supplier_events
          (organization_id, bid_id, dedupe, fingerprint, proposal, state, created_at, decided_at)
        values (${org.id}, ${bid}, ${randomUUID()}, 'f', '{"kind":"cancelamento"}', 'approved',
          now() - interval '40 days', now() - interval '40 days')`.execute(migrator);
      return bid;
    };
    const comLead = await certame(true);
    const semLead = await certame(false);
    await politica("supplier_events");
    expect((await varrer()).errors).toEqual([]);
    const estado = (bid: string) =>
      withTenant(
        db,
        { organizationId: org.id },
        async (trx) => (await situacaoDoCertame(trx, bid)).estado,
      );
    expect(await estado(comLead)).toBe("cancelado");
    expect(await estado(semLead)).toBe("cancelado");
  });
});

describe("B7: o arquivo só sai depois do commit", () => {
  const documento = async () => {
    const key = randomUUID();
    const caminho = objectPathFor(storage, org.id, key);
    mkdirSync(dirname(caminho), { recursive: true });
    writeFileSync(caminho, "x");
    await sql`insert into documents
        (organization_id, file_name, storage_key, declared_mime_type, size_bytes, created_at)
      values (${org.id}, 'a.pdf', ${key}, 'application/pdf', 1, now() - interval '40 days')`.execute(
      migrator,
    );
    return { key, caminho };
  };

  it("se a exclusão no banco falha, o arquivo continua; na volta, sai", async () => {
    const doc = await documento();
    await politica("documents");
    await sql`create function rev3_barra() returns trigger language plpgsql as
      $$begin raise exception 'barrado pelo teste'; end$$`.execute(migrator);
    await sql`create trigger rev3_barra before delete on documents
      for each row execute function rev3_barra()`.execute(migrator);
    try {
      expect((await varrer()).errors.join()).toContain("barrado pelo teste");
      expect(existsSync(doc.caminho)).toBe(true);
    } finally {
      await sql`drop trigger rev3_barra on documents`.execute(migrator);
      await sql`drop function rev3_barra`.execute(migrator);
    }
    expect((await varrer()).errors).toEqual([]);
    expect(existsSync(doc.caminho)).toBe(false);
  });

  it("órfão deixado na fila é apagado na varredura seguinte, mesmo sem a política", async () => {
    const key = randomUUID();
    const caminho = objectPathFor(storage, org.id, key);
    mkdirSync(dirname(caminho), { recursive: true });
    writeFileSync(caminho, "x");
    await sql`delete from data_retention_policies where organization_id = ${org.id}`.execute(
      migrator,
    );
    await sql`insert into retention_file_queue (organization_id, storage_key)
      values (${org.id}, ${key})`.execute(migrator);
    expect((await varrer()).storageObjectsDeleted).toBe(1);
    expect(existsSync(caminho)).toBe(false);
    const fila = await um(
      sql<{ n: number }>`select count(*)::int as n from retention_file_queue
        where organization_id = ${org.id}`,
    );
    expect(fila.n).toBe(0);
  });
});

describe("M3: cifrar o que ficou em claro, com cartas e mensagens misturadas", () => {
  const scripts = fileURLToPath(new URL("../../../../packages/db", import.meta.url));
  const rodar = (id: string, chaves = process.env.MESSAGE_ENCRYPTION_KEYS!) =>
    execFileSync(process.execPath, ["--import", "tsx", "scripts/cifrar-mensagens.ts", id], {
      cwd: scripts,
      env: { ...process.env, MESSAGE_ENCRYPTION_KEYS: chaves },
      encoding: "utf8",
      stdio: "pipe",
    });

  it("confere a chave, conta antes e depois e não deixa texto em claro", async () => {
    const colega = await createSyntheticUser(org, `c-${randomUUID()}@exemplo.invalid`, "member");
    const stage = await createSyntheticPipelineStage(org);
    const empresa = await createSyntheticCompany(org, "Empresa Cifra");
    const opp = await createSyntheticOpportunity(org, empresa, stage, "Cifra");
    const { id: thread } = await um(
      sql<{ id: string }>`insert into opportunity_message_threads
          (organization_id, opportunity_id, last_message_preview)
        values (${org.id}, ${opp}, 'previa em claro') returning id`,
    );
    const mensagem = (body: string, chave: string | null, id: string = randomUUID()) =>
      sql`insert into opportunity_messages
          (id, organization_id, thread_id, opportunity_id, sender_user_id, sender_display_name,
           sender_side, body, cifra_chave)
        values (${id}, ${org.id}, ${thread}, ${opp}, ${admin.id}, 'A', 'comercial', ${body}, ${chave})`.execute(
        migrator,
      );
    await mensagem("antiga um", null);
    await mensagem("antiga dois", null);
    const novaId = randomUUID();
    const nova = cifrarTexto(org.id, "opportunity_messages.body", novaId, "já cifrada");
    await mensagem(nova.valor, nova.chave, novaId);
    const cartaId = randomUUID();
    const carta = cifrarTexto(org.id, "team_letters.envelope", cartaId, "carta");
    await sql`insert into team_letters
        (id, organization_id, sender, recipient, request_id, envelope, cifra_chave)
      values (${cartaId}, ${org.id}, ${admin.id}, ${colega.id}, ${randomUUID()}, ${carta.valor}, ${carta.chave})`.execute(
      migrator,
    );

    const outra = `${carta.chave}:${Buffer.alloc(32, 7).toString("base64")}`;
    expect(() => rodar(org.id, outra)).toThrow(/não confere com a chave/);
    expect((await contarEmClaro(db, org.id))["opportunity_messages.body"]).toBe(2);
    expect(() => rodar(randomUUID())).toThrow(/organização não encontrada/);

    const saida = rodar(org.id);
    expect(saida).toContain("chave conferida contra 2 amostra(s)");
    expect(saida).toContain('"opportunity_messages.body":2');
    expect(saida).toContain("3 registro(s) cifrado(s)");
    expect(Object.values(await contarEmClaro(db, org.id))).toEqual([0, 0, 0, 0]);
    expect(rodar(org.id)).toContain("0 registro(s) cifrado(s)");
    const linhas = await sql<{
      id: string;
      body: string;
      cifra_chave: string;
    }>`select id, body, cifra_chave
      from opportunity_messages where organization_id = ${org.id}`.execute(migrator);
    expect(
      linhas.rows
        .map((l) => decifrarTexto(org.id, "opportunity_messages.body", l.id, l.body, l.cifra_chave))
        .sort(),
    ).toEqual(["antiga dois", "antiga um", "já cifrada"]);
  }, 60_000);
});

describe("M4: reunião nunca é automática e etapa final pede pessoa", () => {
  it("promoção gravada não vale para sync_meeting_to_crm", async () => {
    const autonomy = {
      listAutomaticActionTypes: async () => new Set(["sync_meeting_to_crm", "create_task"]),
    };
    const automatico = new AiAutomaticActionService(
      db,
      autonomy as never,
      {} as never,
      {} as never,
    );
    const ctx = tenantOf(org, admin);
    expect(await automatico.resolveExecutionMode(ctx, "create_task")).toBe("automatico");
    expect(await automatico.resolveExecutionMode(ctx, "sync_meeting_to_crm")).toBe("aprovacao");
  });

  it("sem aprovação de pessoa, a etapa não vai a ganha nem perdida", async () => {
    const aberta = await createSyntheticPipelineStage(org);
    const etapa = async (type: string) =>
      (
        await um(
          sql<{ id: string }>`insert into stages
              (organization_id, pipeline_id, key, name, stage_order, type)
            values (${org.id}, ${aberta.pipelineId}, ${type}, ${type},
              ${type === "ganha" ? 90 : 91}, ${type}) returning id`,
        )
      ).id;
    const moveStage = vi.fn(async () => ({}));
    const executor = Object.assign(Object.create(AiActionExecutorService.prototype), {
      db,
      opportunities: { moveStage },
      recordUndo: async () => {},
    });
    for (const type of ["ganha", "perdida"]) {
      const falhas: string[] = [];
      await executor.syncMeetingStageChange(
        { tenantContext: tenantOf(org, admin), approvalId: null, performedByUserId: null },
        "run",
        { stageChangeSuggestion: { toStageId: await etapa(type) } },
        "opp",
        { stageId: null },
        {},
        falhas,
        [],
      );
      expect(falhas.join()).toContain("só com aprovação de uma pessoa");
    }
    expect(moveStage).not.toHaveBeenCalled();
  });
});

describe("changed_at adiantado", () => {
  const validar = (changed_at: string) => {
    const r = validarProposta({
      presales_proposal_id: "p",
      version: 1,
      status: "sent",
      total_value: 10,
      currency: "BRL",
      items: [],
      changed_at,
    });
    if (!r.ok) throw new Error(JSON.stringify(r.erro));
    return Date.parse(r.valor.changed_at!);
  };

  it("além da tolerância vale a hora do recebimento; dentro dela, o informado", () => {
    const antes = Date.now();
    const recebido = validar(new Date(antes + 86_400_000).toISOString());
    expect(recebido).toBeGreaterThanOrEqual(antes);
    expect(recebido).toBeLessThanOrEqual(Date.now());
    const perto = new Date(Date.now() + 60_000).toISOString();
    expect(validar(perto)).toBe(Date.parse(perto));
  });
});

describe("arquivo do titular: o que é do próprio usuário", () => {
  it("leva os acessos e as análises de IA que pediu, sem o resumo da sessão", async () => {
    await sql`insert into user_sessions
        (organization_id, user_id, refresh_token_hash, expires_at, ip, user_agent)
      values (${org.id}, ${admin.id}, 'HASH-QUE-NAO-SAI', now(), '203.0.113.9', 'Navegador-Teste')`.execute(
      migrator,
    );
    const { id } = await um(
      sql<{
        id: string;
      }>`insert into ai_analysis_threads (organization_id, created_by_user_id, title)
        values (${org.id}, ${admin.id}, 't') returning id`,
    );
    await sql`insert into ai_analysis_turns (organization_id, thread_id, role, content)
      values (${org.id}, ${id}, 'user', 'PERGUNTA-DA-ANALISE')`.execute(migrator);
    const privacidade = new PrivacyService(db, {} as never);
    const pedido = await privacidade.createDataSubjectRequest(tenantOf(org, admin), {
      kind: "acesso",
      subjectType: "usuario",
      subjectId: admin.id,
    });
    const arquivo = await new AtendimentoTitularService(db).preparar(
      tenantOf(org, admin),
      pedido.id,
    );
    for (const t of ["203.0.113.9", "Navegador-Teste", "PERGUNTA-DA-ANALISE"])
      expect(arquivo.conteudo).toContain(t);
    expect(arquivo.conteudo).not.toContain("HASH-QUE-NAO-SAI");
  });
});
