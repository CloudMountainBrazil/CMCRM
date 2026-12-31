import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { finished } from "node:stream/promises";
import { sql, type Kysely } from "kysely";
import { EXPORTED_TABLES, escreverExportacao, withTenant, type Database } from "db";
import { objectPathFor } from "../storage/filesystem-storage.js";

/** O arquivo pronto fica disponível por este tempo (o workflow apaga depois). */
export const VALIDADE_DA_EXPORTACAO_MS = 24 * 3_600_000;

export interface TenantExportInput {
  organizationId: string;
  exportId: string;
  actorUserId: string;
}

export type DesfechoDaExportacao = "pronto" | "cancelado" | "falhou";

class Cancelada extends Error {}

async function registrar(
  db: Kysely<Database>,
  input: TenantExportInput,
  action: string,
  detalhes: Record<string, number>,
): Promise<void> {
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .insertInto("audit_log")
      .values({
        organization_id: input.organizationId,
        actor_user_id: input.actorUserId,
        action,
        entity_table: "tenant_exports",
        entity_id: input.exportId,
        changes: JSON.stringify({ evento: detalhes }),
        request_id: null,
        trace_id: null,
      })
      .execute();
  });
}

async function situacao(
  db: Kysely<Database>,
  input: TenantExportInput,
): Promise<string | undefined> {
  return withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    const linha = await trx
      .selectFrom("tenant_exports")
      .select("status")
      .where("id", "=", input.exportId)
      .executeTakeFirst();
    return linha?.status;
  });
}

async function avisar(
  db: Kysely<Database>,
  input: TenantExportInput,
  title: string,
  body: string,
): Promise<void> {
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .insertInto("notifications")
      .values({
        organization_id: input.organizationId,
        user_id: input.actorUserId,
        kind: "exportacao",
        title,
        body,
        route: "/app/admin/data-retention",
        source_table: "tenant_exports",
        source_id: input.exportId,
      })
      .execute();
  });
}

/** Marca a falha só se ainda estava em preparo: cancelamento não vira falha. */
export async function falharExportacao(
  db: Kysely<Database>,
  storageRoot: string,
  input: TenantExportInput,
): Promise<void> {
  const chave = chaveDoArquivo(input.exportId);
  await rm(objectPathFor(storageRoot, input.organizationId, `${chave}.part`), { force: true });
  const mudou = await withTenant(db, { organizationId: input.organizationId }, (trx) =>
    trx
      .updateTable("tenant_exports")
      .set({ status: "falhou", finished_at: new Date().toISOString() })
      .where("id", "=", input.exportId)
      .where("status", "=", "preparando")
      .returning("id")
      .executeTakeFirst(),
  );
  if (!mudou) return;
  await registrar(db, input, "privacy.export.failed", {});
  await avisar(db, input, "A exportação não terminou", "Peça a exportação de novo.");
}

export function chaveDoArquivo(exportId: string): string {
  return `exports/${exportId}.json`;
}

export async function runTenantExport(params: {
  db: Kysely<Database>;
  storageRoot: string;
  input: TenantExportInput;
  /** Progresso real por tabela; também é o sinal de vida da activity. */
  aoProgredir: (tabelasProntas: number, total: number) => Promise<void>;
}): Promise<DesfechoDaExportacao> {
  const { db, storageRoot, input, aoProgredir } = params;
  if ((await situacao(db, input)) !== "preparando") return "cancelado";
  const chave = chaveDoArquivo(input.exportId);
  const destino = objectPathFor(storageRoot, input.organizationId, chave);
  const parcial = `${destino}.part`;
  await mkdir(dirname(destino), { recursive: true, mode: 0o700 });
  const arquivo = createWriteStream(parcial, { mode: 0o600 });
  let conferidoEm = 0;
  try {
    const manifest = await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
      await sql`set local statement_timeout = '10min'`.execute(trx);
      return escreverExportacao(
        trx,
        input.organizationId,
        async (trecho) => {
          if (!arquivo.write(trecho)) await once(arquivo, "drain");
        },
        async (prontas) => {
          await aoProgredir(prontas, EXPORTED_TABLES.length);
          // O pedido de cancelamento é lido em outra conexão, no máximo uma vez por segundo.
          if (Date.now() - conferidoEm < 1_000) return;
          conferidoEm = Date.now();
          if ((await situacao(db, input)) !== "preparando") throw new Cancelada();
        },
      );
    });
    arquivo.end();
    await finished(arquivo);
    await rename(parcial, destino);
    const { size } = await stat(destino);
    const pronto = await withTenant(db, { organizationId: input.organizationId }, (trx) =>
      trx
        .updateTable("tenant_exports")
        .set({
          status: "pronto",
          storage_key: chave,
          total_rows: manifest.totalRows,
          size_bytes: size,
          finished_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + VALIDADE_DA_EXPORTACAO_MS).toISOString(),
        })
        .where("id", "=", input.exportId)
        .where("status", "=", "preparando")
        .returning("id")
        .executeTakeFirst(),
    );
    if (!pronto) {
      await rm(destino, { force: true });
      return "cancelado";
    }
    const ilegiveis = Object.values(manifest.ilegiveis ?? {}).reduce((a, b) => a + b, 0);
    await registrar(db, input, "privacy.export.completed", {
      registros: manifest.totalRows,
      ...(ilegiveis ? { ilegiveis } : {}),
    });
    await avisar(
      db,
      input,
      ilegiveis ? "A exportação está pronta, com registros ilegíveis" : "A exportação está pronta",
      ilegiveis
        ? `${ilegiveis} registro(s) não puderam ser abertos e saíram cifrados. Baixe em até 24 horas.`
        : "Baixe em até 24 horas.",
    );
    return "pronto";
  } catch (erro) {
    arquivo.destroy();
    await rm(parcial, { force: true });
    if (erro instanceof Cancelada) return "cancelado";
    throw erro;
  }
}

/** Fim do prazo: apaga o arquivo e marca. A linha e a trilha ficam. */
export async function expirarExportacao(
  db: Kysely<Database>,
  storageRoot: string,
  input: TenantExportInput,
): Promise<void> {
  const chave = chaveDoArquivo(input.exportId);
  await rm(objectPathFor(storageRoot, input.organizationId, chave), { force: true });
  await withTenant(db, { organizationId: input.organizationId }, async (trx) => {
    await trx
      .updateTable("tenant_exports")
      .set({ status: "expirado" })
      .where("id", "=", input.exportId)
      .where("status", "=", "pronto")
      .execute();
  });
}
