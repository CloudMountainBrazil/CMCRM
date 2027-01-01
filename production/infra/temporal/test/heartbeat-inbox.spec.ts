import crypto from "node:crypto";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import {
  processarEntradaDoHeartbeat,
  LIMITE_EM_EXECUCAO_MINUTOS,
} from "../src/platform/heartbeat-inbox.js";
import {
  avaliarKeyset,
  canonicalJsonDeep,
  verifyCommandsSignature,
  verifyMessagesSignature,
  type HeartbeatResponse,
} from "../src/platform/cmsaas-client.js";

/**
 * Fase 2 de `fleet-manager:docs/cdc/14-integracao-cmcrm.md`, itens 1 a 3.
 *
 * A prova de fechamento da fase é explícita: *"um comando com assinatura inválida é recusado — e
 * isso precisa de um teste, não de inspeção de código: é a diferença entre verificar e parecer
 * que verifica"*. Este arquivo é esse teste, e ele roda contra o Postgres de TESTE real (5546),
 * não contra dublê de banco: o que precisa ser provado é que **nada foi gravado**, e só o banco
 * pode dizer isso.
 *
 * As assinaturas são geradas aqui com um par Ed25519 **próprio** — não há como assinar com a
 * chave privada do CMSaaS, que vive só lá. Por isso o arquivo prova duas coisas separadas, e as
 * duas juntas cobrem o caminho inteiro:
 *
 * 1. O **verificador real** (`verifyCommandsSignature`, com a chave pública do CMSaaS embutida)
 *    recusa uma assinatura feita por qualquer outra chave, recusa assinatura ausente e recusa
 *    payload adulterado. Nenhuma injeção, nenhum dublê.
 * 2. O **processamento** (`processarEntradaDoHeartbeat`) se comporta corretamente nos dois
 *    veredictos, com o verificador injetado para poder exercitar o ramo "assinatura válida".
 *
 * A terceira prova, a de ponta a ponta com a assinatura verdadeira do CMSaaS, é o heartbeat real
 * — está no registro de execução (§6), não aqui.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
config({ path: path.resolve(here, "../.env"), quiet: true });

if (!process.env.APP_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "APP_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando (mesma guarda dos demais specs de infra/temporal).",
  );
}

let db: Kysely<Database>;
/**
 * A limpeza usa o papel MIGRATOR, não o do app: a migration 0070 concede a `cmcrm_app` apenas
 * `select, insert, update` nestas tabelas, de propósito — mensagem e comando recebidos são
 * histórico da instalação, e o processo que os recebe não tem por que poder apagá-los. Isso
 * apareceu aqui como "permission denied", que é o privilégio mínimo funcionando.
 */
let dbMigrator: Kysely<Database>;
const idsCriados: string[] = [];

beforeAll(() => {
  db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  dbMigrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});

afterEach(async () => {
  // Limpa só o que este arquivo criou — as tabelas não têm `organization_id`, então um
  // `deleteFrom` sem `where` apagaria o que outra suíte tivesse acabado de gravar.
  if (idsCriados.length === 0) return;
  await dbMigrator
    .deleteFrom("platform_commands")
    .where("cmsaas_command_id", "in", idsCriados)
    .execute();
  await dbMigrator
    .deleteFrom("platform_messages")
    .where("cmsaas_message_id", "in", idsCriados)
    .execute();
  idsCriados.length = 0;
});

/** Par próprio: serve para assinar de verdade um envelope e provar que a chave ERRADA é recusada. */
const parDeTeste = crypto.generateKeyPairSync("ed25519");

function assinarComParDeTeste(envelope: unknown): string {
  return crypto
    .sign(null, Buffer.from(canonicalJsonDeep(envelope), "utf8"), parDeTeste.privateKey)
    .toString("base64");
}

function respostaComComando(commandId: string, codeRef: string): HeartbeatResponse {
  return {
    success: true,
    commands: [
      { id: commandId, type: "apply_update", payload: { release_id: "rel_x", code_ref: codeRef } },
    ],
    latest_release: null,
    messages: [],
  };
}

const LICENCA = {
  installation_id: "inst-inbox",
  issued_at: "2026-12-31T00:00:00.000Z",
} as unknown as NonNullable<HeartbeatResponse["license"]>;

describe("verificador real de assinatura (chave pública do CMSaaS embutida)", () => {
  it("recusa assinatura ausente", () => {
    const data = {
      success: true,
      license: LICENCA,
      commands: [{ id: "c1", type: "apply_update" }],
    };
    expect(verifyCommandsSignature(data)).toBe(false);
    expect(verifyMessagesSignature(data)).toBe(false);
  });

  it("recusa assinatura feita por outra chave — é o caso do CMSaaS falsificado", () => {
    const commands = [{ id: "c1", type: "apply_update", payload: { code_ref: "main" } }];
    const assinaturaDeOutraChave = assinarComParDeTeste({
      type: "cmsaas.commands",
      installation_id: LICENCA.installation_id,
      issued_at: LICENCA.issued_at,
      commands,
      latest_release: null,
    });
    expect(
      verifyCommandsSignature({
        success: true,
        license: LICENCA,
        commands,
        commands_signature_v3: assinaturaDeOutraChave,
      }),
    ).toBe(false);
  });

  it("recusa lixo no lugar da assinatura sem lançar exceção", () => {
    for (const commands_signature_v3 of ["isto-nao-e-base64-de-assinatura", ""]) {
      expect(
        verifyCommandsSignature({ success: true, license: LICENCA, commands_signature_v3 }),
      ).toBe(false);
    }
  });
});

describe("processamento da entrada do heartbeat", () => {
  it("assinatura de comando INVÁLIDA: nada executa nem é confirmado, e a recusa fica na tela e na trilha", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const ackCommand = vi.fn(async () => ({ ok: true }));

    const resultado = await processarEntradaDoHeartbeat(
      db,
      respostaComComando(commandId, "branch-do-atacante"),
      {
        ackCommand,
        // Sem injeção: o verificador REAL roda, e a resposta acima não traz assinatura nenhuma.
      },
    );

    expect(resultado.commandsSignatureOk).toBe(false);
    expect(resultado.comandosRegistrados).toBe(0);
    expect(resultado.comandosConfirmados).toBe(0);
    expect(ackCommand).not.toHaveBeenCalled();

    const gravado = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirstOrThrow();
    expect(gravado).toMatchObject({
      outcome: "recusado_assinatura",
      type: "apply_update",
      payload: null,
      acked_at: null,
    });
  });

  it("recusado repetido não duplica linha nem trilha; assinado depois, executa como novo", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const ackCommand = vi.fn(async () => ({ ok: true }));
    const executar = vi.fn(async () => "feito");
    const resposta: HeartbeatResponse = {
      success: true,
      commands: [{ id: commandId, type: "force_vulnerability_scan" }],
      messages: [],
    };
    const orgId = randomUUID();
    await dbMigrator
      .insertInto("organizations")
      .values({ id: orgId, name: `Org teste ${orgId.slice(0, 8)}`, slug: `org-${orgId}` })
      .execute();
    const trilha = (id: string) =>
      dbMigrator
        .selectFrom("audit_log")
        .select(["action", "organization_id"])
        .where("entity_id", "=", id)
        .where("organization_id", "=", orgId)
        .execute();

    const recusar = () =>
      processarEntradaDoHeartbeat(db, resposta, {
        ackCommand,
        verifyCommands: () => false,
        executores: { forcarScanDeVulnerabilidade: executar },
      });
    await recusar();
    await recusar();
    const linhas = await db
      .selectFrom("platform_commands")
      .select("id")
      .where("cmsaas_command_id", "=", commandId)
      .execute();
    expect(linhas).toHaveLength(1);
    expect(await trilha(linhas[0]!.id)).toEqual([
      { action: "platform.command.rejected", organization_id: orgId },
    ]);
    expect(executar).not.toHaveBeenCalled();

    const aceito = await processarEntradaDoHeartbeat(db, resposta, {
      ackCommand,
      verifyCommands: () => true,
      executores: { forcarScanDeVulnerabilidade: executar },
    });
    expect(executar).toHaveBeenCalledTimes(1);
    expect(aceito.comandosConfirmados).toBe(1);
    const depois = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .execute();
    expect(depois).toHaveLength(1);
    expect(depois[0]).toMatchObject({ id: linhas[0]!.id, outcome: "executado", ack_ok: true });
  });

  it("assinatura de comando VÁLIDA: registra, confirma e diz que não executou", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const ackCommand = vi.fn(async () => ({ ok: true }));

    const resultado = await processarEntradaDoHeartbeat(
      db,
      respostaComComando(commandId, "v1.0.0"),
      {
        ackCommand,
        verifyCommands: () => true,
      },
    );

    expect(resultado.commandsSignatureOk).toBe(true);
    expect(resultado.comandosRegistrados).toBe(1);
    expect(resultado.comandosConfirmados).toBe(1);
    expect(ackCommand).toHaveBeenCalledWith(commandId, {
      status: "failed",
      reason: expect.stringContaining("NÃO aplicado"),
    });

    const gravado = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();
    expect(gravado?.type).toBe("apply_update");
    expect(gravado?.ack_ok).toBe(true);
    // Confirmado ao CMSaaS NÃO significa aplicado — e a linha diz isso, para que ninguém leia
    // `completed` na tela do CMSaaS como "o CMCRM foi atualizado" (Fase 5 / D5).
    expect(gravado?.outcome).toBe("registrado_sem_executor");
    expect(gravado?.outcome_detail).toContain("NÃO aplicado");
  });

  it("comando reentregue não vira linha duplicada", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const deps = { ackCommand: vi.fn(async () => ({ ok: true })), verifyCommands: () => true };

    await processarEntradaDoHeartbeat(db, respostaComComando(commandId, "v1.0.0"), deps);
    const segunda = await processarEntradaDoHeartbeat(
      db,
      respostaComComando(commandId, "v1.0.0"),
      deps,
    );

    expect(segunda.comandosRegistrados).toBe(0);
    const linhas = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .execute();
    expect(linhas).toHaveLength(1);
  });

  it("ack que falha fica registrado como falho, e a reentrega tenta de novo", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const ackQueFalha = vi.fn(async () => ({
      ok: false,
      message: "falha de rede ao confirmar o comando",
    }));

    await processarEntradaDoHeartbeat(db, respostaComComando(commandId, "v1.0.0"), {
      ackCommand: ackQueFalha,
      verifyCommands: () => true,
    });
    const apósFalha = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();
    expect(apósFalha?.ack_ok).toBe(false);
    expect(apósFalha?.ack_error).toContain("falha de rede");

    const ackQueFunciona = vi.fn(async () => ({ ok: true }));
    const segunda = await processarEntradaDoHeartbeat(db, respostaComComando(commandId, "v1.0.0"), {
      ackCommand: ackQueFunciona,
      verifyCommands: () => true,
    });
    expect(ackQueFunciona).toHaveBeenCalledWith(commandId, {
      status: "failed",
      reason: expect.stringContaining("NÃO aplicado"),
    });
    expect(segunda.comandosConfirmados).toBe(1);
    const apósSucesso = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();
    expect(apósSucesso?.ack_ok).toBe(true);
    expect(apósSucesso?.ack_error).toBeNull();
  });

  it("mensagem com assinatura inválida é PERSISTIDA e marcada — a entrega é única", async () => {
    const messageId = `msg_teste_${randomUUID()}`;
    idsCriados.push(messageId);
    const resposta: HeartbeatResponse = {
      success: true,
      commands: [],
      messages: [
        {
          id: messageId,
          audience: "all_users",
          body: "Manutenção às 22h.",
          created_at: new Date().toISOString(),
          expires_at: null,
        },
      ],
    };

    const resultado = await processarEntradaDoHeartbeat(db, resposta, {
      ackCommand: vi.fn(async () => ({ ok: true })),
    });

    expect(resultado.messagesSignatureOk).toBe(false);
    expect(resultado.mensagensNovas).toBe(1);
    expect(resultado.mensagensNaoVerificadas).toBe(1);

    // O ponto todo: descartar aqui destruiria o dado para sempre, porque o CMSaaS já gravou a
    // entrega. Ela fica, marcada — e é a exibição que decide não mostrar a usuário final.
    const gravada = await db
      .selectFrom("platform_messages")
      .selectAll()
      .where("cmsaas_message_id", "=", messageId)
      .executeTakeFirst();
    expect(gravada?.body).toBe("Manutenção às 22h.");
    expect(gravada?.signature_ok).toBe(false);
  });

  it("mensagem verificada é persistida com signature_ok, e reentrega não duplica", async () => {
    const messageId = `msg_teste_${randomUUID()}`;
    idsCriados.push(messageId);
    const resposta: HeartbeatResponse = {
      success: true,
      commands: [],
      messages: [
        {
          id: messageId,
          audience: "admin_only",
          body: "Fatura disponível.",
          created_at: new Date().toISOString(),
          expires_at: null,
        },
      ],
    };
    const deps = { ackCommand: vi.fn(async () => ({ ok: true })), verifyMessages: () => true };

    const primeira = await processarEntradaDoHeartbeat(db, resposta, deps);
    expect(primeira.mensagensNovas).toBe(1);
    expect(primeira.mensagensNaoVerificadas).toBe(0);

    const segunda = await processarEntradaDoHeartbeat(db, resposta, deps);
    expect(segunda.mensagensNovas).toBe(0);

    const linhas = await db
      .selectFrom("platform_messages")
      .selectAll()
      .where("cmsaas_message_id", "=", messageId)
      .execute();
    expect(linhas).toHaveLength(1);
    expect(linhas[0].signature_ok).toBe(true);
    expect(linhas[0].audience).toBe("admin_only");
  });

  it("mensagem chega mesmo quando a assinatura dos COMANDOS falha — os dois envelopes são independentes", async () => {
    const messageId = `msg_teste_${randomUUID()}`;
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(messageId, commandId);
    const resposta: HeartbeatResponse = {
      success: true,
      commands: [{ id: commandId, type: "force_kb_sync" }],
      messages: [
        {
          id: messageId,
          audience: "all_users",
          body: "Aviso.",
          created_at: new Date().toISOString(),
          expires_at: null,
        },
      ],
    };

    const resultado = await processarEntradaDoHeartbeat(db, resposta, {
      ackCommand: vi.fn(async () => ({ ok: true })),
      verifyCommands: () => false,
      verifyMessages: () => true,
    });

    expect(resultado.commandsSignatureOk).toBe(false);
    expect(resultado.comandosRegistrados).toBe(0);
    expect(resultado.mensagensNovas).toBe(1);
  });
});

describe("Fase 3 — os dois comandos que ganharam executor", () => {
  function respostaComTipo(commandId: string, tipo: string): HeartbeatResponse {
    return {
      success: true,
      commands: [{ id: commandId, type: tipo }],
      latest_release: null,
      messages: [],
    };
  }

  it("`force_vulnerability_scan` chama o executor e o outcome deixa de ser 'sem executor'", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const forcarScanDeVulnerabilidade = vi.fn(async () => "Executado: cache invalidado.");
    const forcarColetaDeLogs = vi.fn(async () => "não deveria ser chamado");

    const resultado = await processarEntradaDoHeartbeat(
      db,
      respostaComTipo(commandId, "force_vulnerability_scan"),
      {
        ackCommand: async () => ({ ok: true }),
        verifyCommands: () => true,
        executores: { forcarScanDeVulnerabilidade, forcarColetaDeLogs },
      },
    );

    expect(forcarScanDeVulnerabilidade).toHaveBeenCalledTimes(1);
    // Cada comando aciona o SEU executor. Um despacho que chamasse os dois faria um
    // `force_log_collection` rodar `pnpm audit` sem ninguém pedir.
    expect(forcarColetaDeLogs).not.toHaveBeenCalled();
    expect(resultado.forcamentos).toEqual([
      { idLocal: expect.any(String), tipo: "force_vulnerability_scan" },
    ]);

    const gravado = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();
    expect(gravado?.outcome).toBe("executado");
    expect(gravado?.outcome_detail).toContain("cache invalidado");
    // A regressão que este caso guarda: enquanto o executor não existia, o outcome era
    // `registrado_sem_executor` e a tela dizia "não executado" — sobre algo que agora executa.
    expect(gravado?.outcome).not.toBe("registrado_sem_executor");
  });

  it("`force_log_collection` chama o executor dele, e só ele", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const forcarColetaDeLogs = vi.fn(async () => "Executado: janela recuada.");
    const forcarScanDeVulnerabilidade = vi.fn(async () => "não deveria ser chamado");

    await processarEntradaDoHeartbeat(db, respostaComTipo(commandId, "force_log_collection"), {
      ackCommand: async () => ({ ok: true }),
      verifyCommands: () => true,
      executores: { forcarColetaDeLogs, forcarScanDeVulnerabilidade },
    });

    expect(forcarColetaDeLogs).toHaveBeenCalledTimes(1);
    expect(forcarScanDeVulnerabilidade).not.toHaveBeenCalled();
  });

  it("assinatura inválida NÃO executa nada — é o caso que importa", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const forcarScanDeVulnerabilidade = vi.fn(async () => "não deveria ser chamado");

    // Sem injeção de verificador: o real roda contra uma resposta sem assinatura nenhuma. Um
    // executor disparado antes da verificação seria execução remota de comando não autenticado —
    // menos grave que `apply_update`, mas pela mesma porta.
    const resultado = await processarEntradaDoHeartbeat(
      db,
      respostaComTipo(commandId, "force_vulnerability_scan"),
      {
        ackCommand: async () => ({ ok: true }),
        executores: { forcarScanDeVulnerabilidade },
      },
    );

    expect(resultado.commandsSignatureOk).toBe(false);
    expect(forcarScanDeVulnerabilidade).not.toHaveBeenCalled();
    expect(resultado.forcamentos).toEqual([]);
  });

  it("executor que falha: o comando é confirmado assim mesmo, e a linha diz que falhou", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const ackCommand = vi.fn(async () => ({ ok: true }));

    const resultado = await processarEntradaDoHeartbeat(
      db,
      respostaComTipo(commandId, "force_vulnerability_scan"),
      {
        ackCommand,
        verifyCommands: () => true,
        executores: {
          forcarScanDeVulnerabilidade: async () => {
            throw new Error("registro do pnpm inacessível");
          },
        },
      },
    );

    // O ack acontece: sem ele o CMSaaS reentregaria para sempre um comando cujo executor falha
    // por motivo permanente. O registro local guarda o motivo, que é onde ele é útil.
    expect(ackCommand).toHaveBeenCalledTimes(1);
    expect(ackCommand).toHaveBeenCalledWith(commandId, {
      status: "failed",
      reason: expect.stringContaining("registro do pnpm inacessível"),
    });
    expect(resultado.forcamentos).toEqual([]);

    const gravado = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();
    expect(gravado?.outcome).toBe("falhou");
    expect(gravado?.outcome_detail).toContain("registro do pnpm inacessível");
  });

  it("sem executores injetados, tudo volta a ser registrado sem executor", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);

    await processarEntradaDoHeartbeat(db, respostaComTipo(commandId, "force_vulnerability_scan"), {
      ackCommand: async () => ({ ok: true }),
      verifyCommands: () => true,
    });

    const gravado = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();
    expect(gravado?.outcome).toBe("registrado_sem_executor");
  });

  // A afirmação deste caso VENCEU em 24/08/2026: `apply_update` ganhou executor na Fase 5. O caso
  // foi reescrito, não apagado — o que ele guarda agora é o outro ramo, que continua existindo e
  // continua importando: o reenvio da mesma rodada roda SEM executores de propósito (para não
  // abrir recursão), e um `apply_update` que chegue nele precisa continuar dizendo por que não
  // fez nada. O caminho COM executor está em `update-state.spec.ts`.
  it("`apply_update` sem executor injetado (o reenvio) segue registrado, dizendo por quê", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);

    await processarEntradaDoHeartbeat(db, respostaComComando(commandId, "v1.0.0"), {
      ackCommand: async () => ({ ok: true }),
      verifyCommands: () => true,
      executores: {
        forcarColetaDeLogs: async () => "x",
        forcarScanDeVulnerabilidade: async () => "y",
      },
    });

    const gravado = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();
    expect(gravado?.outcome).toBe("registrado_sem_executor");
    expect(gravado?.outcome_detail).toContain("não existe servidor de produção");
  });
});
describe("contrato 2/2 da idempotência de comando (ordem do dono, 10/10/2026)", () => {
  function respostaComTipo(commandId: string, tipo: string): HeartbeatResponse {
    return {
      success: true,
      commands: [{ id: commandId, type: tipo }],
      latest_release: null,
      messages: [],
    };
  }

  it("mesmo id entregue duas vezes com desfecho `executado`: o executor roda uma vez só, e o ack é repetido", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const executor = vi.fn(async () => "Executado: cache invalidado.");
    const ackCommand = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, message: "falha de rede ao confirmar o comando" })
      .mockResolvedValueOnce({ ok: true });

    const primeira = await processarEntradaDoHeartbeat(
      db,
      respostaComTipo(commandId, "force_vulnerability_scan"),
      {
        ackCommand,
        verifyCommands: () => true,
        executores: { forcarScanDeVulnerabilidade: executor },
      },
    );
    expect(primeira.comandosConfirmados).toBe(0);

    const segunda = await processarEntradaDoHeartbeat(
      db,
      respostaComTipo(commandId, "force_vulnerability_scan"),
      {
        ackCommand,
        verifyCommands: () => true,
        executores: { forcarScanDeVulnerabilidade: executor },
      },
    );

    // A prova central: a reentrega de um desfecho terminal NÃO reexecuta — só repete o ack, que
    // é exatamente o que a reentrega existe para resolver.
    expect(executor).toHaveBeenCalledTimes(1);
    expect(ackCommand).toHaveBeenCalledTimes(2);
    expect(ackCommand).toHaveBeenLastCalledWith(commandId, {
      status: "completed",
      reason: expect.stringContaining("cache invalidado"),
    });
    expect(segunda.comandosConfirmados).toBe(1);

    const gravado = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();
    expect(gravado?.outcome).toBe("executado");
    expect(gravado?.ack_ok).toBe(true);
  });

  it("`em_execucao` com `started_at` de muito tempo atrás: o processo que começou morreu, executa de novo", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const antigoDemais = new Date(
      Date.now() - (LIMITE_EM_EXECUCAO_MINUTOS + 60) * 60 * 1000,
    ).toISOString();
    await db
      .insertInto("platform_commands")
      .values({
        id: randomUUID(),
        cmsaas_command_id: commandId,
        type: "force_vulnerability_scan",
        outcome: "em_execucao",
        outcome_detail: "travado de um processo anterior que morreu",
        started_at: antigoDemais,
      })
      .execute();

    const executor = vi.fn(async () => "Executado: scan refeito.");
    const ackCommand = vi.fn(async () => ({ ok: true }));

    const resultado = await processarEntradaDoHeartbeat(
      db,
      respostaComTipo(commandId, "force_vulnerability_scan"),
      {
        ackCommand,
        verifyCommands: () => true,
        executores: { forcarScanDeVulnerabilidade: executor },
      },
    );

    expect(executor).toHaveBeenCalledTimes(1);
    expect(resultado.comandosConfirmados).toBe(1);
    const gravado = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();
    expect(gravado?.outcome).toBe("executado");
    // started_at foi atualizado para agora antes de reexecutar — não ficou com o carimbo velho.
    expect(gravado!.started_at!.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("`em_execucao` com `started_at` de agora: não executa e não acka nesta rodada", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    await db
      .insertInto("platform_commands")
      .values({
        id: randomUUID(),
        cmsaas_command_id: commandId,
        type: "force_vulnerability_scan",
        outcome: "em_execucao",
        outcome_detail: "começou agora mesmo",
        started_at: new Date().toISOString(),
      })
      .execute();

    const executor = vi.fn(async () => "não deveria ser chamado");
    const ackCommand = vi.fn(async () => ({ ok: true }));

    const resultado = await processarEntradaDoHeartbeat(
      db,
      respostaComTipo(commandId, "force_vulnerability_scan"),
      {
        ackCommand,
        verifyCommands: () => true,
        executores: { forcarScanDeVulnerabilidade: executor },
      },
    );

    // Não terminou: afirmar um desfecho (executando o ack) aqui seria mentira.
    expect(executor).not.toHaveBeenCalled();
    expect(ackCommand).not.toHaveBeenCalled();
    expect(resultado.comandosConfirmados).toBe(0);
    expect(resultado.forcamentos).toEqual([]);

    const gravado = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();
    expect(gravado?.outcome).toBe("em_execucao");
    expect(gravado?.ack_ok).toBeNull();
  });

  it("ack que devolve 409: a linha fica encerrada, e a entrega seguinte não executa nem acka de novo", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const ackVencido = vi.fn(async () => ({ status: 409, ok: false, message: "comando vencido" }));

    const primeira = await processarEntradaDoHeartbeat(
      db,
      respostaComComando(commandId, "v1.0.0"),
      {
        ackCommand: ackVencido,
        verifyCommands: () => true,
      },
    );
    expect(primeira.comandosConfirmados).toBe(1);

    const gravado = await db
      .selectFrom("platform_commands")
      .selectAll()
      .where("cmsaas_command_id", "=", commandId)
      .executeTakeFirst();
    expect(gravado?.ack_ok).toBe(true);
    expect(gravado?.ack_error).toContain("409");

    // Entrega seguinte: ack_ok já é true, cai no `continue` que já existia — sem executor, sem ack.
    const segunda = await processarEntradaDoHeartbeat(db, respostaComComando(commandId, "v1.0.0"), {
      ackCommand: ackVencido,
      verifyCommands: () => true,
    });
    expect(ackVencido).toHaveBeenCalledTimes(1);
    expect(segunda.comandosRegistrados).toBe(0);
    expect(segunda.comandosConfirmados).toBe(0);
  });

  it("o corpo do ack leva `status` e `reason`, truncado em 500", async () => {
    const commandId = `cmd_teste_${randomUUID()}`;
    idsCriados.push(commandId);
    const detalheGigante = "x".repeat(600);
    const ackCommand = vi.fn(async () => ({ ok: true }));

    await processarEntradaDoHeartbeat(db, respostaComTipo(commandId, "force_vulnerability_scan"), {
      ackCommand,
      verifyCommands: () => true,
      executores: { forcarScanDeVulnerabilidade: async () => detalheGigante },
    });

    expect(ackCommand).toHaveBeenCalledTimes(1);
    const corpo = ackCommand.mock.calls[0][1] as { status: string; reason?: string };
    expect(corpo.status).toBe("completed");
    expect(corpo.reason).toHaveLength(500);
    expect(corpo.reason).toBe(detalheGigante.slice(0, 500));
  });
});

/** A resposta OFICIAL do CMSaaS (chaves de teste) passando pelo caminho real. */
describe("o `kid` vem da resposta do CMSaaS com o nome que ele usa", () => {
  const vetores = JSON.parse(
    readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/vetores-assinatura.json"),
      "utf8",
    ),
  );
  const resposta = (nome: string): HeartbeatResponse =>
    JSON.parse(vetores.casos.find((c: { nome: string }) => c.nome === nome).resposta_texto);

  it("comandos assinados com `commands_signing_kid` conferem; adulterado não", async () => {
    const entrega = resposta("heartbeat que entrega o keyset v1");
    const r = resposta("heartbeat com keyset v1 aplicado");
    const agora = new Date(r.license!.issued_at);
    const d = avaliarKeyset({
      keyset: entrega.license_keyset,
      signatureB64: entrega.license_keyset_signature,
      raizes: [vetores.raiz_de_teste_spki_b64],
      atual: null,
      agora,
    });
    if (!d.aplicar) throw new Error(d.motivo);
    const ctx = { estado: { tipo: "aplicado" as const, keyset: d.keyset, hash: d.hash }, agora };
    idsCriados.push(...r.commands!.map((c) => c.id));
    const ackCommand = vi.fn(async () => ({ ok: true }));
    const deps = {
      ackCommand,
      verifyCommands: (x: HeartbeatResponse) => verifyCommandsSignature(x, ctx),
      verifyMessages: (x: HeartbeatResponse) => verifyMessagesSignature(x, ctx),
    };

    const adulterada = { ...r, commands: [{ ...r.commands![0]!, type: "force_kb_sync" }] };
    const recusado = await processarEntradaDoHeartbeat(db, adulterada, deps);
    expect(recusado.commandsSignatureOk).toBe(false);
    expect(ackCommand).not.toHaveBeenCalled();

    const aceito = await processarEntradaDoHeartbeat(db, r, deps);
    expect(aceito.commandsSignatureOk).toBe(true);
    expect(aceito.comandosConfirmados).toBe(r.commands!.length);
  });
});
