import crypto, { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool, type Database } from "db";
import type { Kysely } from "kysely";
import {
  canonicalJsonDeep,
  verifyCommandsSignature,
  verifyMessagesSignature,
  type HeartbeatResponse,
} from "../src/platform/cmsaas-client.js";
import { processarEntradaDoHeartbeat } from "../src/platform/heartbeat-inbox.js";
import { montarPayloadDoHeartbeat } from "../src/platform/heartbeat-payload.js";

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../packages/db/.env.test"), quiet: true });
config({ path: path.resolve(here, "../.env"), quiet: true });

const contrato = JSON.parse(
  readFileSync(path.join(here, "fixtures/cmsaas-contrato/heartbeat-campos.json"), "utf8"),
) as {
  pedido: string[];
  resposta: string[];
};

let db: Kysely<Database>;
let dbMigrator: Kysely<Database>;
const id = `cmd_contrato_${randomUUID()}`;
beforeAll(() => {
  db = createDb(createPool(process.env.APP_DATABASE_URL!, 2));
  dbMigrator = createDb(createPool(process.env.MIGRATOR_DATABASE_URL!, 2));
});
afterAll(async () => {
  await dbMigrator.deleteFrom("platform_commands").where("cmsaas_command_id", "=", id).execute();
});

/** Assina como o `postHeartbeatHandler` do CMSaaS para instalação sem keyset: comandos com `kid`, mensagens sem. */
const par = crypto.generateKeyPairSync("ed25519");
const legada = par.publicKey.export({ type: "spki", format: "der" }).toString("base64");
const assinar = (v: unknown) =>
  crypto.sign(null, Buffer.from(canonicalJsonDeep(v), "utf8"), par.privateKey).toString("base64");

describe("contrato de nomes com o CMSaaS (heartbeat)", () => {
  it("o pedido do CMCRM só usa campos que o CMSaaS lê", async () => {
    const { body } = await montarPayloadDoHeartbeat(db);
    expect(Object.keys(body).filter((campo) => !contrato.pedido.includes(campo))).toEqual([]);
  });

  it("a resposta no formato do CMSaaS confere com o verificador real; com `kid` no lugar de `commands_signing_kid`, não", async () => {
    const commands = [{ id, type: "force_kb_sync" }];
    const emitida = new Date().toISOString();
    const amarra = { installation_id: "inst_contrato", issued_at: emitida };
    const resposta = {
      success: true,
      license: {
        ...amarra,
        status: "active",
        modules: [],
        valid_until: emitida,
        customer_name: "Cliente",
      },
      commands,
      latest_release: null,
      messages: [],
      commands_signing_kid: "key_exemplo",
      commands_signature_v3: assinar({
        type: "cmsaas.commands",
        ...amarra,
        commands,
        latest_release: null,
        kid: "key_exemplo",
      }),
      messages_signature_v2: assinar({ type: "cmsaas.messages", ...amarra, messages: [] }),
    } satisfies HeartbeatResponse;
    expect(Object.keys(resposta).filter((campo) => !contrato.resposta.includes(campo))).toEqual([]);

    const ctx = { estado: { tipo: "nenhum" } as const, legada };
    const deps = {
      ackCommand: vi.fn(async () => ({ ok: true })),
      verifyCommands: (d: HeartbeatResponse) => verifyCommandsSignature(d, ctx),
      verifyMessages: (d: HeartbeatResponse) => verifyMessagesSignature(d, ctx),
    };
    const { commands_signing_kid, ...semNome } = resposta;
    const antiga = await processarEntradaDoHeartbeat(
      db,
      { ...semNome, kid: commands_signing_kid } as HeartbeatResponse,
      deps,
    );
    expect(antiga.commandsSignatureOk).toBe(false);

    const certa = await processarEntradaDoHeartbeat(db, resposta, deps);
    expect(certa).toMatchObject({
      commandsSignatureOk: true,
      messagesSignatureOk: true,
      comandosConfirmados: 1,
    });
  });
});
