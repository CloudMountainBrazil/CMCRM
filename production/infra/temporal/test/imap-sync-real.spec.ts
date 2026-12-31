import { randomUUID } from "node:crypto";
import net from "node:net";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, withTenant, type Database } from "db";
import type { Kysely } from "kysely";
import { ImapFlow } from "imapflow";
import { connect } from "node:net";
import { createServer as createTlsServer, type Server } from "node:tls";
import { certificadoDeTeste } from "../../../apps/api/test/helpers/smtp-de-captura.js";
import { encryptSecret } from "integrations-security";

/**
 * Doc 18 Fase 3, item 5 (Alto §4.1 #7) — `imap-sync.ts` (487 linhas) tinha ZERO teste de
 * qualquer tipo. Prova REAL contra um servidor IMAP/SMTP de verdade (Greenmail, container
 * Docker efêmero e isolado — nunca contra caixa real de cliente): injeta uma mensagem real via
 * `APPEND` (mesma técnica de `infra/temporal/scripts/append-test-email.ts`), roda
 * `syncCustomEmailConnection` de verdade (protocolo IMAP real via `ImapFlow`, parsing real via
 * `mailparser`, persistência real no Postgres de teste) e prova que a mensagem vira uma
 * `communications`/`communication_messages` real, e que rodar a sincronização duas vezes não
 * duplica nada (dedupe real por `external_message_id`).
 *
 * ⚠ Por que este teste vive em `infra/temporal` (vitest) e não em `e2e` (Playwright), embora o
 * item do doc 18 fale em "gap de e2e": `syncCustomEmailConnection` chama `resolvePublicHost`
 * (host-guard.ts) ANTES de qualquer coisa — bloqueio de SSRF real e SEM bypass por design (achado
 * confirmado lendo o código: nenhuma flag de ambiente desativa isso, de propósito, já que a
 * função existe justamente para impedir configurar IMAP/SMTP contra rede interna). Um Greenmail
 * efêmero só existe em endereço privado (127.0.0.1/rede Docker) — logo NENHUM teste, e2e ou
 * não, consegue exercitar o caminho HTTP real (`PATCH /integrations/custom-email/organization`
 * → poll agendado) contra um servidor de teste local sem violar essa proteção real (e não faria
 * sentido abrir uma exceção só para teste — seria reintroduzir a superfície de SSRF que a Fase
 * 12 fechou). A guarda em si já tem 22 testes dedicados (`packages/integrations-security`,
 * achado da Fase 1 deste programa) — não precisa ser reprovada aqui. Este teste mocka SÓ
 * `resolvePublicHost` (permite o IP privado do Greenmail) para provar a metade que realmente
 * não tinha nenhuma prova: o parsing/threading/persistência reais do e-mail sincronizado.
 *
 * Um único teste cobre os dois cenários (mensagem vira registro real + dedupe em retry) porque
 * o Greenmail deste processo é UM mailbox compartilhado (`e2e-imap-test`) — testes separados
 * chamando `search(since)` no mesmo INBOX veriam mensagens umas das outras (o filtro é por
 * caixa, não por organização), contaminando a contagem de `messagesIngested`.
 */
vi.mock("integrations-security", async () => {
  const actual = await vi.importActual<typeof import("integrations-security")>("integrations-security");
  return {
    ...actual,
    resolvePublicHost: vi.fn(async (host: string) => host),
  };
});

const { syncCustomEmailConnection } = await import("../src/integrations/imap-sync.js");

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
config({ path: path.resolve(here, "../.env"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando (mesma guarda dos demais specs de infra/temporal).",
  );
}
if (!process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY) {
  throw new Error("INTEGRATIONS_TOKEN_ENCRYPTION_KEY ausente — necessário para cifrar a senha de teste do Greenmail de verdade.");
}

const GREENMAIL_HOST = "127.0.0.1";
const GREENMAIL_IMAP_PORT = Number(process.env.CMCRM_TEST_IMAP_PORT ?? 13143);
const GREENMAIL_SMTP_PORT = Number(process.env.CMCRM_TEST_SMTP_PORT ?? 13025);
const GREENMAIL_USER = "e2e-imap-test";
const GREENMAIL_PASS = "e2eImapTest123!";

/**
 * Greenmail é um container Docker efêmero (doc 18 Fase 3, item 5) que este processo NUNCA
 * sobe sozinho — dependência externa pré-existente, alheia aos merges desta fase. Sem ele
 * ouvindo na porta, o teste anterior falhava com ECONNREFUSED: vermelho silencioso que não
 * distinguia "Greenmail ausente neste host" de "o código de sync quebrou". Esta sonda checa a
 * dependência ANTES de tentar usá-la, para pular (com o motivo nomeado no título da suite) em
 * vez de falhar quando ela não existe, e continuar provando de verdade quando existir.
 */
async function isGreenmailReachable(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const finish = (reachable: boolean) => {
      socket.destroy();
      resolve(reachable);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

const greenmailReachable = await isGreenmailReachable(GREENMAIL_HOST, GREENMAIL_IMAP_PORT);
const greenmailSkipReason = `Greenmail IMAP inalcançável em ${GREENMAIL_HOST}:${GREENMAIL_IMAP_PORT} (container ausente neste host — dependência externa pré-existente, não regressão de código)`;
if (!greenmailReachable) {
  console.warn(`[imap-sync-real.spec.ts] PULANDO: ${greenmailSkipReason}.`);
}

let migratorDb: Kysely<Database>;
let appDb: Kysely<Database>;
const createdOrgIds: string[] = [];

const tunel = { porta: 0 } as { porta: number; servidor?: Server };

beforeAll(async () => {
  tunel.servidor = createTlsServer(certificadoDeTeste(), (cliente) => {
    const alvo = connect(GREENMAIL_IMAP_PORT, GREENMAIL_HOST);
    cliente.on("error", () => alvo.destroy());
    alvo.on("error", () => cliente.destroy());
    cliente.pipe(alvo).pipe(cliente);
  });
  await new Promise<void>((pronto) => tunel.servidor!.listen(0, "127.0.0.1", pronto));
  tunel.porta = (tunel.servidor.address() as { port: number }).port;
  migratorDb = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
  appDb = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
});

afterEach(async () => {
  while (createdOrgIds.length > 0) {
    const id = createdOrgIds.pop()!;
    await migratorDb.deleteFrom("organizations").where("id", "=", id).execute();
  }
});

afterAll(async () => {
  tunel.servidor?.close();
  await migratorDb.destroy();
  await appDb.destroy();
});

async function seedOrgWithConnection(namePrefix: string): Promise<{ orgId: string; connectionId: string }> {
  const orgId = randomUUID();
  const slug = `${namePrefix}-${orgId.slice(0, 8)}`;
  await migratorDb
    .insertInto("organizations")
    .values({ id: orgId, name: `${namePrefix} (teste imap sync real)`, slug })
    .execute();
  createdOrgIds.push(orgId);

  const connectionId = randomUUID();
  await migratorDb
    .insertInto("integration_custom_email_connections")
    .values({
      id: connectionId,
      organization_id: orgId,
      user_id: null,
      imap_host: GREENMAIL_HOST,
      // O produto exige proteção: chega ao Greenmail por um túnel TLS do próprio teste.
      imap_port: tunel.porta,
      imap_use_tls: true,
      smtp_host: GREENMAIL_HOST,
      smtp_port: GREENMAIL_SMTP_PORT,
      smtp_use_tls: false,
      username: GREENMAIL_USER,
      password_encrypted: encryptSecret(GREENMAIL_PASS),
      status: "conectado",
    })
    .execute();
  return { orgId, connectionId };
}

/**
 * doc 19 Fase 3: a mensagem passou a ser montada com DOIS destinatários e UM em cópia — é
 * assim que se prova que a lista é lista (ordem preservada, nome separado do endereço) e não
 * um campo de texto com vírgulas dentro.
 */
async function appendRealImapMessage(
  fromAddress: string,
  fromName: string,
  subject: string,
  bodyText: string,
  extras: { to: string[]; cc: string[] } = { to: [], cc: [] },
): Promise<string> {
  const client = new ImapFlow({
    host: GREENMAIL_HOST,
    port: GREENMAIL_IMAP_PORT,
    secure: false,
    auth: { user: GREENMAIL_USER, pass: GREENMAIL_PASS },
    logger: false,
  });
  await client.connect();
  const messageId = `<imap-sync-real-${Date.now()}-${randomUUID().slice(0, 8)}@e2e.cmcrm.local>`;
  const raw = [
    `From: "${fromName}" <${fromAddress}>`,
    `To: ${[`${GREENMAIL_USER}@localhost`, ...extras.to].join(", ")}`,
    ...(extras.cc.length > 0 ? [`Cc: ${extras.cc.join(", ")}`] : []),
    `Subject: ${subject}`,
    `Message-ID: ${messageId}`,
    `Date: ${new Date().toUTCString()}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=utf-8`,
    `Content-Transfer-Encoding: 7bit`,
    ``,
    bodyText,
    ``,
  ].join("\r\n");
  await client.append("INBOX", raw, [], new Date());
  await client.logout();
  return messageId;
}

describe.skipIf(!greenmailReachable)(
  `syncCustomEmailConnection — sincronização IMAP real (doc 18 Fase 3, item 5, contra Greenmail efêmero)${greenmailReachable ? "" : ` [PULADO: ${greenmailSkipReason}]`}`,
  () => {
  it("mensagem real via APPEND vira communications/communication_messages reais, e reprocessar não duplica (dedupe por external_message_id)", async () => {
    const { orgId, connectionId } = await seedOrgWithConnection("fase3-imap-sync");
    const fromAddress = `contato-real-${Date.now()}@imap-sync-teste.com`;
    const fromName = "Contato Real do Teste";
    const subject = `Assunto real do sync IMAP ${Date.now()}`;
    const bodyText = "Corpo real da mensagem de teste, sincronizada via protocolo IMAP de verdade.";

    const outroDestinatario = '"Equipe Comercial" <equipe@imap-sync-teste.com>';
    const emCopia = "diretoria@imap-sync-teste.com";
    await appendRealImapMessage(fromAddress, fromName, subject, bodyText, {
      to: [outroDestinatario],
      cc: [emCopia],
    });

    const connection = await withTenant(appDb, { organizationId: orgId }, (trx) =>
      trx.selectFrom("integration_custom_email_connections").selectAll().where("id", "=", connectionId).executeTakeFirstOrThrow(),
    );

    const first = await syncCustomEmailConnection(appDb, connection);
    expect(first.status).toBe("conectado");
    expect(first.errorMessage).toBeNull();
    expect(first.messagesIngested).toBeGreaterThanOrEqual(1);

    const communication = await withTenant(appDb, { organizationId: orgId }, (trx) =>
      trx.selectFrom("communications").selectAll().where("contact_email", "=", fromAddress).executeTakeFirst(),
    );
    expect(communication, "deveria ter criado uma communication real para o contato novo").toBeTruthy();
    expect(communication!.channel).toBe("email");
    expect(communication!.subject).toBe(subject);
    expect(communication!.contact_name).toBe(fromName);

    const message = await withTenant(appDb, { organizationId: orgId }, (trx) =>
      trx
        .selectFrom("communication_messages")
        .selectAll()
        .where("communication_id", "=", communication!.id)
        .executeTakeFirst(),
    );
    expect(message, "deveria ter criado a communication_message real com o corpo sincronizado").toBeTruthy();
    // mailparser normaliza a parte de texto plano com uma quebra de linha final -- comportamento
    // real e documentado do parser, nao um bug do codigo de sync; comparamos aparado.
    expect(message!.body.trim(), `corpo real recebido: ${JSON.stringify(message!.body)}`).toBe(bodyText);
    expect(message!.direction).toBe("inbound");

    // doc 19 Fase 3 (A05/D08): a anatomia da mensagem, vinda do cabeçalho REAL do e-mail que
    // acabou de trafegar por IMAP. Antes desta fase o dado chegava ao `simpleParser` e era
    // descartado na hora de persistir — que é exatamente o achado A05.
    expect(message!.from_address).toBe(fromAddress);
    expect(message!.from_name).toBe(fromName);
    expect(message!.to_addresses).toEqual([
      { address: `${GREENMAIL_USER}@localhost`, name: null },
      { address: "equipe@imap-sync-teste.com", name: "Equipe Comercial" },
    ]);
    expect(message!.cc_addresses).toEqual([{ address: emCopia, name: null }]);
    // Cco fica NULL de propósito: um e-mail recebido nunca revela quem o remetente pôs em
    // cópia oculta, e `[]` ali afirmaria que conferimos e não havia ninguém.
    expect(message!.bcc_addresses).toBeNull();
    expect(message!.subject).toBe(subject);

    // Reprocessar (retry real, mesma conexão): IMAP SEARCH SINCE tem granularidade de dia
    // (comentário do próprio código-fonte) — a mesma mensagem pode reaparecer na busca do
    // próximo poll; a dedupe real é por `external_message_id`, é isso que a 2ª chamada prova.
    const second = await syncCustomEmailConnection(appDb, connection);
    expect(second.status).toBe("conectado");
    expect(second.messagesIngested).toBe(0);

    const countAfter = await withTenant(appDb, { organizationId: orgId }, (trx) =>
      trx
        .selectFrom("communication_messages")
        .select(({ fn }) => [fn.count<number>("id").as("count")])
        .where("communication_id", "=", communication!.id)
        .executeTakeFirstOrThrow(),
    );
    expect(Number(countAfter.count), "reprocessar não deveria duplicar a mensagem").toBe(1);
  });

  /**
   * Fase 14 Tema 3 (correção do descarte silencioso, 23/09/2026, ordem do dono) — caso real
   * medido em produção em 23/09/2026 no host de demonstração: um e-mail de gmail.com com uma
   * oportunidade real ('Projeto Detran DF') chegou, ficou em `communications`, e a leitura da
   * IA nunca foi disparada — o disparo dependia de `newThreadCompanyId`, e webmail público
   * NUNCA resolve empresa (`PUBLIC_WEBMAIL_DOMAINS`, `resolveOrCreateCompanyByDomain`). Este
   * teste prova as DUAS pontas do defeito de desenho e do conserto, juntas, contra ingestão
   * IMAP real:
   *
   * (1) a leitura da IA passa a ser disparada mesmo sem empresa (`ai_runs` real, sem alvo de
   *     entidade) — o que estava sendo descartado silenciosamente;
   * (2) o bloqueio anticolisão continua de pé: nenhuma linha de `companies` nasce do domínio
   *     `gmail.com` — "de qual empresa é este e-mail" e "este e-mail contém uma oportunidade"
   *     são perguntas separadas, e só a 2ª mudou de resposta.
   */
  it("thread nova de gmail.com com oportunidade real: dispara o agente 'comunicacao' sem empresa, e não cria empresa nenhuma (anticolisão preservada)", async () => {
    const { orgId, connectionId } = await seedOrgWithConnection("fase14tema3-webmail");
    const fromAddress = `consultor.demo.${Date.now()}@gmail.com`;
    const fromName = "Consultor Demo";
    const subject = `Projeto Detran DF ${Date.now()}`;
    const bodyText =
      "Bom dia! Somos consultores e temos uma oportunidade real de projeto para o Detran DF — " +
      "gostaríamos de solicitar uma proposta comercial. Podemos agendar uma conversa?";

    await appendRealImapMessage(fromAddress, fromName, subject, bodyText);

    const connection = await withTenant(appDb, { organizationId: orgId }, (trx) =>
      trx.selectFrom("integration_custom_email_connections").selectAll().where("id", "=", connectionId).executeTakeFirstOrThrow(),
    );

    const result = await syncCustomEmailConnection(appDb, connection);
    expect(result.status).toBe("conectado");
    expect(result.messagesIngested).toBeGreaterThanOrEqual(1);

    const communication = await withTenant(appDb, { organizationId: orgId }, (trx) =>
      trx.selectFrom("communications").selectAll().where("contact_email", "=", fromAddress).executeTakeFirst(),
    );
    expect(communication, "a mensagem real precisa ter sido ingerida mesmo vindo de webmail público").toBeTruthy();

    // Critério de aceite 2 — a sugestão (aqui, o disparo real que a produz) nasce SEM empresa
    // vinculada: a leitura da IA não esperou nenhuma resolução de empresa.
    expect(communication!.company_id, "webmail público nunca resolve empresa — a comunicação nasce sem empresa vinculada").toBeNull();

    // Critério de aceite 3 — anticolisão: gmail.com não pode virar uma linha real de `companies`,
    // nem para este e-mail nem para nenhum outro remetente pessoal do mesmo provedor.
    const companyRow = await withTenant(appDb, { organizationId: orgId }, (trx) =>
      trx.selectFrom("companies").selectAll().where("domain", "=", "gmail.com").executeTakeFirst(),
    );
    expect(companyRow, "webmail público (gmail.com) nunca deveria virar uma empresa real").toBeUndefined();

    // Critério de aceite 2 (continuação) — o agente 'comunicacao' foi disparado de verdade
    // (`ai_runs` real, gravado ANTES da tentativa de iniciar o workflow no Temporal — Fase 13
    // do doc 12), sem empresa como alvo (`target_type`/`target_id` nulos, mesmo padrão de
    // `analise-ia`), e sabendo qual comunicação real ler (`communicationId` no snapshot).
    const aiRun = await withTenant(appDb, { organizationId: orgId }, (trx) =>
      trx
        .selectFrom("ai_runs")
        .selectAll()
        .where("agent_key", "=", "comunicacao")
        .orderBy("created_at", "desc")
        .limit(1)
        .executeTakeFirst(),
    );
    expect(aiRun, "o agente 'comunicacao' deveria ter sido disparado mesmo sem empresa resolvida").toBeTruthy();
    expect(aiRun!.target_type).toBeNull();
    expect(aiRun!.target_id).toBeNull();
    const rawSnapshot = aiRun!.input_snapshot;
    const snapshot = (typeof rawSnapshot === "string" ? JSON.parse(rawSnapshot) : rawSnapshot) as { communicationId?: string };
    expect(snapshot.communicationId).toBe(communication!.id);
  });
});
