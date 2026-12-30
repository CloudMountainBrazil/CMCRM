import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { up } from "../migrations/0212_apaga_senha_de_caixa_pessoal.js";
import { createDb, createPool } from "../src/db.js";

const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../.env.test"), quiet: true });
if (!process.env.MIGRATOR_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error("MIGRATOR_DATABASE_URL não aponta para o banco de TESTE (porta 5546).");
}

const pool = createPool(process.env.MIGRATOR_DATABASE_URL, 1);
const db = createDb(pool);
afterAll(() => pool.end());

const DESFAZER = new Error("desfazer");

describe("0212: apaga só a senha das caixas pessoais", () => {
  it("duas organizações, caixa da organização intacta, trilha por quantidade, repetível", async () => {
    // Tudo numa transação desfeita no fim: o banco de teste é compartilhado.
    await db
      .transaction()
      .execute(async (trx) => {
        const q = async <T>(query: ReturnType<typeof sql<T>>) => (await query.execute(trx)).rows;
        const usar = (org: string) => q(sql`select set_config('app.current_org_id', ${org}, true)`);

        const criarOrg = async (slug: string, pessoais: number) => {
          const [org] = await q(
            sql<{ id: string }>`insert into organizations (name, slug)
              values (${slug}, ${slug}) returning id`,
          );
          await usar(org!.id);
          const caixa = (userId: string | null, conta: string) =>
            q(sql`insert into integration_custom_email_connections
              (organization_id, user_id, smtp_host, smtp_port, username, password_encrypted, status)
              values (${org!.id}, ${userId}, 'smtp.exemplo.test', 587, ${conta},
                ${"cifrado-" + conta}, 'conectado')`);
          await caixa(null, `${slug}-organizacao`);
          for (let i = 0; i < pessoais; i++) {
            const email = `${slug}-${i}@exemplo.test`;
            const [user] = await q(
              sql<{ id: string }>`insert into users (organization_id, name, email)
                values (${org!.id}, 'Pessoa', ${email}) returning id`,
            );
            await caixa(user!.id, `${slug}-pessoal-${i}`);
          }
          return org!.id;
        };
        const a = await criarOrg("p0-caixa-a", 2);
        const b = await criarOrg("p0-caixa-b", 1);

        const caixas = async (org: string) => {
          await usar(org);
          return q(
            sql<Record<string, unknown>>`select to_jsonb(c) - 'updated_at' as linha
              from integration_custom_email_connections c
              where organization_id = ${org} order by username`,
          );
        };
        const trilha = async (org: string) => {
          await usar(org);
          return q(
            sql<{ id: string; action: string; changes: unknown; actor: string | null }>`
              select id, action, changes, actor_service as actor from audit_log
              where organization_id = ${org} order by id`,
          );
        };
        const antes = { a: await caixas(a), trilhaA: await trilha(a), trilhaB: await trilha(b) };
        await usar("");

        // Sem superusuário o RLS vale: é o caso mais apertado para a migração.
        await q(sql`set local role cmcrm_app`);
        await up(trx);
        await q(sql`reset role`);

        const semSenhaPessoal = (linhas: { linha?: unknown }[]) =>
          linhas.map((l) => {
            const linha = l.linha as { user_id: string | null; password_encrypted: string };
            return { linha: linha.user_id ? { ...linha, password_encrypted: "" } : linha };
          });
        expect(await caixas(a)).toEqual(semSenhaPessoal(antes.a));
        const orgB = (await caixas(b)).map((l) => l.linha as Record<string, unknown>);
        expect(orgB.map((l) => l.password_encrypted)).toEqual([
          "cifrado-p0-caixa-b-organizacao",
          "",
        ]);

        for (const [org, quantidade, anterior] of [
          [a, 2, antes.trilhaA],
          [b, 1, antes.trilhaB],
        ] as const) {
          const depois = await trilha(org);
          // Nada do que havia some nem muda.
          expect(depois).toEqual(expect.arrayContaining(anterior));
          const registro = depois.filter((r) => r.action === "privacy.mailbox_password_erased");
          expect(registro).toHaveLength(1);
          expect(registro[0]).toMatchObject({ changes: { quantidade }, actor: "migracao-0212" });
          const novas = depois.filter((r) => !anterior.some((x) => x.id === r.id));
          expect(JSON.stringify(novas)).not.toMatch(/cifrado-|@exemplo\.test|-pessoal-/);
        }

        const primeira = { a: await caixas(a), trilhaA: await trilha(a) };
        await usar("");
        await up(trx); // como o migrador de teste, que ignora o RLS
        expect(await caixas(a)).toEqual(primeira.a);
        expect(await trilha(a)).toEqual(primeira.trilhaA);
        throw DESFAZER;
      })
      .catch((err: unknown) => {
        if (err !== DESFAZER) throw err;
      });
  });
});
