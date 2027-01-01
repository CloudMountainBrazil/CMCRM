import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitter2, EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cifrarMensagensAntigas,
  contarMensagensDeNegocioQueCitam,
  createDb,
  createPool,
  criarTrabalhoDeTexto,
  decifrarTexto,
  escreverExportacao,
  RETENTION_DATA_TYPES,
  rodarTrabalhoDeTexto,
  scrubSubjectFreeText,
  TEXTO_ILEGIVEL,
  withTenant,
} from "db";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { OpportunityMessagingService } from "../../src/modules/opportunity-messaging/opportunity-messaging.service.js";
import { AtendimentoTitularService } from "../../src/modules/privacy/atendimento-titular.service.js";
import { PrivacyModule } from "../../src/modules/privacy/privacy.module.js";
import { PrivacyService } from "../../src/modules/privacy/privacy.service.js";
import { UsersController } from "../../src/modules/users-teams/users.controller.js";
import { TenantExportJobService } from "../../src/modules/privacy/tenant-export-job.service.js";
import { runRetentionSweep } from "../../../../infra/temporal/src/privacy/retention-sweep.js";
import { reservarChamadaDeIa } from "../../../../infra/temporal/src/ai/limite-de-chamadas.js";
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
  type SyntheticUser,
} from "../helpers/test-db.js";
import {
  criarDemandaEntregue,
  desligarParComCmpcp,
  ligarParComCmpcp,
} from "../helpers/r10-cmpcp.js";

/**
 * ETAPA3B (parecer de 30/12): R5-03, R5-04, R5-05, R11-02..06. Duas organizações, dado fictício.
 */
const migrator = getMigratorDb();
const MARCA = "MARCADOR-CONVERSA-7731";
const NOME = "Rosalva Quintanilha";
const EMAIL = "rosalva.quintanilha@exemplo.invalid";
const storage = mkdtempSync(join(tmpdir(), "trilha3012-"));
process.env.FILESYSTEM_STORAGE_ROOT = storage;
const chaveOriginal = process.env.MESSAGE_ENCRYPTION_KEYS!;

interface Mundo {
  demanda: string;
  org: SyntheticOrg;
  admin: SyntheticUser;
  vendedor: SyntheticUser;
  opp: string;
}
const mundos: Mundo[] = [];
let a: Mundo;
let b: Mundo;

async function mundo(nome: string): Promise<Mundo> {
  const org = await createSyntheticOrg(nome);
  const admin = await createSyntheticUser(org, `adm-${randomUUID()}@exemplo.invalid`, "org_admin");
  const vendedor = await createSyntheticUser(org, `v-${randomUUID()}@exemplo.invalid`, "member");
  const estagio = await createSyntheticPipelineStage(org);
  const empresa = await createSyntheticCompany(org, `Empresa ${nome}`);
  const opp = await createSyntheticOpportunity(org, empresa, estagio, `Negócio ${nome}`);
  const demanda = (await criarDemandaEntregue(org.id, opp)).id;
  const m = { org, admin, vendedor, opp, demanda };
  mundos.push(m);
  return m;
}

/** O acesso ao negócio é testado no módulo de oportunidades; aqui o alvo é o texto. */
const mensageria = (m: Mundo) =>
  new OpportunityMessagingService(
    getAppDb(),
    { findById: async () => ({}), list: async () => [{ id: m.opp }] } as never,
    { startDelivery: async () => undefined, tentativaDoEnvio: async () => null } as never,
    new EventEmitter2(),
  );
const enviar = (m: Mundo, texto: string, quem = m.vendedor) =>
  mensageria(m).sendComercialMessage(tenantOf(m.org, quem), quem.email, m.opp, {
    body: texto,
    demandId: m.demanda,
    messageId: randomUUID(),
  });
const ler = (m: Mundo) =>
  mensageria(m).getMessages(tenantOf(m.org, m.vendedor), m.vendedor.email, m.opp);
const cru = async (m: Mundo) =>
  (
    await sql<{ body: string; cifra_chave: string | null }>`select body, cifra_chave
      from opportunity_messages where organization_id = ${m.org.id} order by created_at, id`.execute(
      migrator,
    )
  ).rows;
const trilha = async (m: Mundo) =>
  (
    await sql<{ t: string }>`select to_jsonb(x)::text as t from audit_log x
      where organization_id = ${m.org.id}`.execute(migrator)
  ).rows
    .map((l) => l.t)
    .join("\n");
const exportar = async (m: Mundo) => {
  let arquivo = "";
  await withTenant(getAppDb(), tenantOf(m.org), (trx) =>
    escreverExportacao(trx, m.org.id, async (t) => {
      arquivo += t;
    }),
  );
  return arquivo;
};

beforeAll(async () => {
  await ligarParComCmpcp();
  a = await mundo("trilha-a");
  b = await mundo("trilha-b");
});

afterAll(async () => {
  await desligarParComCmpcp();
  process.env.MESSAGE_ENCRYPTION_KEYS = chaveOriginal;
  for (const m of mundos) await deleteSyntheticOrg(m.org.id);
  await closeTestDbConnections();
  rmSync(storage, { recursive: true, force: true });
});

describe("R11-03: conversa cifrada em repouso", () => {
  it("corpo e prévia ficam cifrados; quem tem acesso lê; a trilha não guarda o texto", async () => {
    const m = await mundo("trilha-cifra");
    await enviar(m, `${MARCA} primeira`);
    await withTenant(getAppDb(), tenantOf(m.org), (trx) =>
      mensageria(m).recordFromPresales(trx, {
        organizationId: m.org.id,
        opportunityId: m.opp,
        demandId: m.demanda,
        messageId: randomUUID(),
        authorId: "usr_1",
        senderDisplayName: "Pré-vendas",
        body: `${MARCA} do pré-vendas`,
      }),
    );
    const linhas = await cru(m);
    expect(linhas.map((l) => l.cifra_chave)).toEqual(["t1", "t1"]);
    expect(JSON.stringify(linhas)).not.toContain(MARCA);
    const previa = await sql<{ p: string }>`select last_message_preview p
      from opportunity_message_threads where organization_id = ${m.org.id}`.execute(migrator);
    expect(previa.rows[0]!.p).not.toContain(MARCA);
    const lido = await ler(m);
    expect(lido.messages.map((x) => x.body)).toEqual([
      `${MARCA} primeira`,
      `${MARCA} do pré-vendas`,
    ]);
    expect(lido.lastMessagePreview).toContain(MARCA);
    const caixa = await mensageria(m).listThreads(tenantOf(m.org, m.vendedor), m.vendedor.email);
    expect(caixa[0]!.lastMessagePreview).toContain(MARCA);
    expect(await trilha(m)).not.toContain(MARCA);
    // Outra organização: não lê pela aplicação nem decifra a linha copiada.
    expect((await mensageria(b).getMessages(tenantOf(b.org), "x", m.opp)).messages).toEqual([]);
    expect(() =>
      decifrarTexto(b.org.id, "opportunity_messages.body", linhas[0]!.id, linhas[0]!.body, "t1"),
    ).toThrow(/não confere/);
  });

  it("gira a chave: antigas e novas são lidas; sem a chave não sai texto nem se perde nada", async () => {
    const m = await mundo("trilha-giro");
    await enviar(m, `${MARCA} antes`);
    const nova = `t2:${randomBytes(32).toString("base64")}`;
    process.env.MESSAGE_ENCRYPTION_KEYS = `${nova},${chaveOriginal}`;
    await enviar(m, `${MARCA} depois`);
    expect((await cru(m)).map((l) => l.cifra_chave)).toEqual(["t1", "t2"]);
    expect((await ler(m)).messages.map((x) => x.body)).toEqual([
      `${MARCA} antes`,
      `${MARCA} depois`,
    ]);
    const antes = await cru(m);
    // Só a chave antiga se perdeu: a linha dela aparece marcada e a outra continua legível.
    process.env.MESSAGE_ENCRYPTION_KEYS = nova;
    expect((await ler(m)).messages.map((x) => x.body)).toEqual([TEXTO_ILEGIVEL, `${MARCA} depois`]);
    // Sem chave nenhuma é erro da instalação.
    process.env.MESSAGE_ENCRYPTION_KEYS = "";
    const erro = await ler(m).then(
      () => null,
      (e: Error & { status?: number }) => e,
    );
    expect(erro?.status).toBe(503);
    expect(erro?.message).not.toContain(MARCA);
    await expect(enviar(m, "sem chave")).rejects.toThrow(/indisponíveis/);
    expect(await cru(m)).toEqual(antes);
    process.env.MESSAGE_ENCRYPTION_KEYS = chaveOriginal;
  });

  it("texto de antes da cifra é lido e pode ser cifrado depois, uma vez", async () => {
    const m = await mundo("trilha-antigo");
    await enviar(m, "nova");
    const antigo = `${MARCA} antigo`;
    await sql`update opportunity_messages set body = ${antigo}, cifra_chave = null
      where organization_id = ${m.org.id}`.execute(migrator);
    expect((await ler(m)).messages[0]!.body).toBe(`${MARCA} antigo`);
    expect(await cifrarMensagensAntigas(getAppDb(), m.org.id, 1)).toBe(1);
    expect(await cifrarMensagensAntigas(getAppDb(), m.org.id, 1)).toBe(0);
    expect((await cru(m))[0]!.body).not.toContain(MARCA);
    expect((await ler(m)).messages[0]!.body).toBe(`${MARCA} antigo`);
  });

  it("R11-06: a exportação da organização sai legível e só com o que é dela", async () => {
    const m = await mundo("trilha-exporta");
    await enviar(m, `${MARCA} exportar`);
    const arquivo = await exportar(m);
    expect(arquivo).toContain(`${MARCA} exportar`);
    expect(await exportar(b)).not.toContain(MARCA);
  });
});

describe("R11-05 e R5-04: ocultação alcança a conversa cifrada", () => {
  const TEXTO = `Falar com ${NOME} (${EMAIL}). RESTO-FICA.`;
  const HOMONIMO = `Reunião com ${NOME} Prado.`;

  it("troca no corpo e na prévia, poupa homônimo e outra organização, repete sem estragar", async () => {
    const m = await mundo("trilha-oculta");
    const outra = await mundo("trilha-oculta-b");
    const pessoa = await createSyntheticPerson(m.org, NOME, [EMAIL]);
    await enviar(outra, TEXTO);
    await enviar(m, HOMONIMO);
    await enviar(m, TEXTO);
    expect(
      await withTenant(getAppDb(), tenantOf(m.org), (trx) =>
        contarMensagensDeNegocioQueCitam(trx, m.org.id, { names: [NOME], emails: [EMAIL] }),
      ),
    ).toEqual({ citam: 2, semAbrir: [] });
    await withTenant(getAppDb(), tenantOf(m.org), (trx) =>
      new PrivacyService(getAppDb(), {} as never).anonymizePerson(trx, pessoa),
    );
    const depois = await ler(m);
    expect(depois.messages.map((x) => x.body)).toEqual([
      HOMONIMO,
      "Falar com [removido] ([removido]). RESTO-FICA.",
    ]);
    expect(depois.lastMessagePreview).not.toContain(EMAIL);
    expect((await cru(m)).every((l) => l.cifra_chave === "t1")).toBe(true);
    expect(JSON.stringify(await cru(m))).not.toContain("RESTO-FICA");
    expect((await ler(outra)).messages[0]!.body).toBe(TEXTO);
    const antes = await cru(m);
    await withTenant(getAppDb(), tenantOf(m.org), (trx) =>
      scrubSubjectFreeText(trx, m.org.id, { names: [NOME], emails: [EMAIL] }),
    );
    expect(await cru(m)).toEqual(antes);
  });

  it("em segundo plano: interrompe, retoma e termina, com a trilha intacta", async () => {
    const m = await mundo("trilha-retoma");
    for (let i = 0; i < 5; i++) await enviar(m, `${i} contato ${EMAIL}`);
    const linhasNaTrilha = (await trilha(m)).split("\n").length;
    const jobId = await withTenant(getAppDb(), tenantOf(m.org), (trx) =>
      criarTrabalhoDeTexto(trx, m.org.id, {
        kind: "pessoa",
        subjectId: randomUUID(),
        actorUserId: null,
        ids: { emails: [EMAIL] },
      }),
    );
    let lotes = 0;
    const comUmCorte = rodarTrabalhoDeTexto(getAppDb(), m.org.id, jobId, {
      lote: 2,
      aCadaLote: async () => {
        const abertas = (await ler(m)).messages.filter((x) => x.body!.includes(EMAIL)).length;
        if (abertas > 0 && abertas < 5 && lotes++ === 0) throw new Error("queda");
      },
    });
    await expect(comUmCorte).rejects.toThrow("queda");
    const fim = await rodarTrabalhoDeTexto(getAppDb(), m.org.id, jobId, { lote: 2 });
    expect(fim?.status).toBe("concluido");
    expect((await ler(m)).messages.map((x) => x.body)).toEqual(
      [0, 1, 2, 3, 4].map((i) => `${i} contato [removido]`),
    );
    expect((await trilha(m)).split("\n").length).toBeGreaterThanOrEqual(linhasNaTrilha);
  });

  it("R5-04: depois do esquecimento a exportação pronta deixa de existir", async () => {
    const m = await mundo("trilha-arquivo");
    const id = randomUUID();
    const caminho = join(storage, m.org.id, "exports", `${id}.json`);
    mkdirSync(dirname(caminho), { recursive: true });
    writeFileSync(caminho, TEXTO);
    await sql`insert into tenant_exports (id, organization_id, requested_by_user_id, status,
        storage_key, expires_at)
      values (${id}, ${m.org.id}, ${m.admin.id}, 'pronto', ${`exports/${id}.json`},
        now() + interval '1 day')`.execute(migrator);
    const exportacoes = new TenantExportJobService(getAppDb(), {} as never, {} as never);
    await exportacoes.descartarAposEsquecimento(tenantOf(m.org, m.admin));
    expect(existsSync(caminho)).toBe(false);
    expect((await exportacoes.ultima(tenantOf(m.org, m.admin)))?.status).toBe("expirado");
  });
});

describe("R11-04: retenção da conversa nasce desligada", () => {
  it("só apaga o vencido da organização que ligou, com anexo e prévia; a trilha fica", async () => {
    const m = await mundo("trilha-prazo");
    const outra = await mundo("trilha-prazo-b");
    // R11-04: nenhum prazo sugerido; o campo fica vazio até o administrador definir.
    for (const chave of ["opportunity_messages", "team_letters"]) {
      expect(RETENTION_DATA_TYPES.find((t) => t.key === chave)?.defaultDays).toBeNull();
    }
    await enviar(m, "vencida");
    await enviar(outra, "vencida na outra");
    const velha = (
      await sql<{ id: string }>`select id from opportunity_messages
        where organization_id = ${m.org.id}`.execute(migrator)
    ).rows[0]!.id;
    const chave = `opportunity-messages/${velha}`;
    const arquivo = join(storage, m.org.id, chave);
    mkdirSync(dirname(arquivo), { recursive: true });
    writeFileSync(arquivo, "anexo");
    await sql`insert into opportunity_message_attachments (organization_id, message_id, file_name,
        storage_key, declared_mime_type, size_bytes)
      values (${m.org.id}, ${velha}, 'a.txt', ${chave}, 'text/plain', 5)`.execute(migrator);
    await sql`update opportunity_messages set created_at = now() - interval '40 days'
      where organization_id in (${m.org.id}, ${outra.org.id})`.execute(migrator);
    const varrer = (o: SyntheticOrg) =>
      runRetentionSweep({ db: getAppDb(), storageRoot: storage, organizationId: o.id });
    await varrer(m.org);
    expect(await cru(m)).toHaveLength(1);
    await sql`insert into data_retention_policies (organization_id, data_type, retention_days, enabled)
      values (${m.org.id}, 'opportunity_messages', 30, true)`.execute(migrator);
    const antes = (await trilha(m)).split("\n").length;
    const r = await varrer(m.org);
    expect(r.errors).toEqual([]);
    expect(r.deletedByType.opportunity_messages).toBe(1);
    expect(await cru(m)).toEqual([]);
    expect(existsSync(arquivo)).toBe(false);
    expect((await ler(m)).lastMessagePreview).toBeNull();
    expect(await cru(outra)).toHaveLength(1);
    expect((await trilha(m)).split("\n").length).toBeGreaterThan(antes);
  });
});

describe("R5-03 e R11-06: arquivo do titular", () => {
  const atendimento = () => new AtendimentoTitularService(getAppDb());
  const privacidade = () => new PrivacyService(getAppDb(), {} as never);
  const pedir = (m: Mundo, subjectType: "pessoa" | "usuario", subjectId: string) =>
    privacidade().createDataSubjectRequest(tenantOf(m.org, m.admin), {
      kind: "acesso",
      subjectType,
      subjectId,
    });

  it("o usuário leva o que escreveu, sem a mensagem do colega; a pessoa citada só gera aviso", async () => {
    const m = await mundo("trilha-titular");
    const colega = await createSyntheticUser(m.org, `c-${randomUUID()}@exemplo.invalid`, "member");
    const pessoa = await createSyntheticPerson(m.org, NOME, [EMAIL]);
    await enviar(m, `${MARCA} meu texto`);
    await enviar(m, `DO-COLEGA sobre ${NOME}`, colega);
    const doUsuario = await pedir(m, "usuario", m.vendedor.id);
    const arquivo = await atendimento().preparar(tenantOf(m.org, m.admin), doUsuario.id);
    expect(arquivo.conteudo).toContain(`${MARCA} meu texto`);
    expect(arquivo.conteudo).not.toContain("DO-COLEGA");
    const daPessoa = await pedir(m, "pessoa", pessoa);
    const outro = await atendimento().preparar(tenantOf(m.org, m.admin), daPessoa.id);
    expect(outro.conteudo).not.toContain("DO-COLEGA");
    expect(outro.avisos.join(" ")).toContain("1 mensagem(ns) de conversas de negócio");
    // Outra organização não abre o pedido nem pede o usuário alheio.
    await expect(atendimento().preparar(tenantOf(b.org, b.admin), doUsuario.id)).rejects.toThrow(
      /não encontrado/,
    );
    await expect(pedir(b, "usuario", m.vendedor.id)).rejects.toThrow(/usuário não encontrado/);
    await expect(
      privacidade().createDataSubjectRequest(tenantOf(m.org, m.admin), {
        kind: "esquecimento",
        subjectType: "usuario",
        subjectId: m.vendedor.id,
      }),
    ).rejects.toThrow(/tela de Usuários/);
  });

  it("R11-02: desativado o autor, o colega segue lendo o histórico", async () => {
    const m = await mundo("trilha-saiu");
    await enviar(m, `${MARCA} de quem saiu`);
    await sql`update users set status = 'inativo' where id = ${m.vendedor.id}`.execute(migrator);
    const lido = await mensageria(m).getMessages(tenantOf(m.org, m.admin), m.admin.email, m.opp);
    expect(lido.messages[0]!.body).toBe(`${MARCA} de quem saiu`);
  });

  it("quem não é administrador não prepara arquivo nem mexe em retenção", async () => {
    const modulo = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PrivacyModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (c: ExecutionContext) => {
          const req = c.switchToHttp().getRequest();
          req.tenantContext = tenantOf(a.org, a.vendedor);
          req.authClaims = { email: a.vendedor.email, sub: a.vendedor.id };
          return true;
        },
      })
      .compile();
    const app = modulo.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await request(app.getHttpServer())
      .post(`/privacy/data-subject-requests/${randomUUID()}/file`)
      .expect(403);
    await request(app.getHttpServer()).get("/privacy/retention/preview").expect(403);
    await app.close();
  });
});

describe("L13: cobertura das tabelas do parecer", () => {
  it("R5-03: o arquivo do usuário traz os registros dele no Radar e a citação vira aviso", async () => {
    const m = await mundo("l13-titular");
    const PROPOSTA = JSON.stringify({ process: "7/2030", title: `Falar com ${NOME}` });
    await sql`insert into supplier_events (organization_id, dedupe, fingerprint, proposal, owner_id)
      values (${m.org.id}, 'd1', 'f1', ${PROPOSTA}::jsonb, ${m.vendedor.id})`.execute(migrator);
    const atendimento = new AtendimentoTitularService(getAppDb());
    const pedir = async (tipo: "usuario" | "pessoa", id: string) =>
      (
        await migrator
          .insertInto("data_subject_requests")
          .values({
            organization_id: m.org.id,
            kind: "acesso",
            subject_type: tipo,
            subject_id: id,
            subject_label: "titular",
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    const doUsuario = await atendimento.preparar(
      tenantOf(m.org, m.admin),
      await pedir("usuario", m.vendedor.id),
    );
    expect(doUsuario.conteudo).toContain("7/2030");
    const pessoa = await createSyntheticPerson(m.org, NOME);
    const daPessoa = await atendimento.preparar(
      tenantOf(m.org, m.admin),
      await pedir("pessoa", pessoa),
    );
    expect(daPessoa.conteudo).not.toContain("7/2030");
    expect(daPessoa.avisos.join(" ")).toContain("Caixa de fornecedores");
  });

  it("R5-04: remover um usuário também descarta a exportação pronta", async () => {
    const chamadas: string[] = [];
    const controller = new UsersController(
      { removeUser: async () => chamadas.push("remove") } as never,
      {} as never,
      { descartarAposEsquecimento: async () => chamadas.push("descarta") } as never,
    );
    await controller.remove({ organizationId: "o" }, "u", {} as never, "a@exemplo.invalid");
    expect(chamadas).toEqual(["remove", "descarta"]);
  });

  it("R5-05: pôr e tirar um domínio confiável se reconstrói pela trilha, sem o endereço", async () => {
    const m = await mundo("l13-dominio");
    await sql`insert into supplier_inbox (organization_id, address, domains, updated_by)
      values (${m.org.id}, 'caixa-secreta@exemplo.invalid', '{um.test}', ${m.admin.id})`.execute(
      migrator,
    );
    for (const d of ["{um.test,dois.test}", "{um.test}"])
      await sql`update supplier_inbox set domains = ${d}::text[] where organization_id = ${m.org.id}`.execute(
        migrator,
      );
    const t = await sql<{ t: string }>`select changes::text as t from audit_log
      where organization_id = ${m.org.id} and entity_table = 'supplier_inbox' order by created_at`.execute(
      migrator,
    );
    expect(t.rows.filter((r) => r.t.includes("dois.test"))).toHaveLength(2);
    expect(t.rows.some((r) => r.t.includes("caixa-secreta"))).toBe(false);
  });
});

describe("R5-05: trilha do controle de chamadas de IA", () => {
  it("registra organização, hora e contagem, sem carga, e a aplicação não apaga a trilha", async () => {
    for (const m of [a, b]) {
      await reservarChamadaDeIa(getAppDb(), m.org.id, `exec-${m.org.id}`);
      await reservarChamadaDeIa(getAppDb(), m.org.id, `exec-${m.org.id}`);
      const linhas = await sql<{ action: string; occurred: string; changes: string }>`
        select action, to_jsonb(x)->>'created_at' as occurred, changes::text as changes
        from audit_log x where organization_id = ${m.org.id} and entity_table = 'ai_execution_calls'
        order by 2`.execute(migrator);
      expect(linhas.rows).toHaveLength(2);
      expect(linhas.rows.map((l) => l.changes).join()).toContain("calls");
      const outra = m === a ? b : a;
      expect(linhas.rows.map((l) => l.changes).join()).not.toContain(outra.org.id);
    }
    const retencao = createDb(createPool(process.env.APP_DATABASE_URL!, 1));
    await expect(
      withTenant(retencao, tenantOf(a.org), (trx) => sql`delete from audit_log`.execute(trx)),
    ).rejects.toThrow(/permission denied|permissão negada/);
    await retencao.destroy();
  });
});
