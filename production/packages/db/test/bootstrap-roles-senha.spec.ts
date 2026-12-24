import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertPasswordWorks, syncRole, type RoleSpec } from "../scripts/roles-sync.js";

/**
 * F3-1b4: o caminho de migração/bootstrap NUNCA troca a senha de role que já tem senha.
 * Roda no Postgres de teste efêmero (porta 5546) com roles SINTÉTICAS (`f3t_*`, cluster-wide, criadas
 * e removidas aqui) e senhas sintéticas — não toca nas roles reais do cluster de teste.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../.env.test"), quiet: true });
if (!process.env.MIGRATOR_DATABASE_URL?.includes(`:${process.env.CMCRM_TEST_PG_PORT ?? "5546"}/`)) {
  throw new Error(
    "MIGRATOR_DATABASE_URL não aponta para o banco de TESTE (porta 5546) — abortando.",
  );
}

// Senha X com aspas simples e Y com outro formato: exercita também o escapeLiteral.
const SENHA_X = "sint-X-orig" + String.fromCharCode(39) + "inal";
const SENHA_Y = "sint-Y-do-env-errado";
const NOMES = ["f3t_app", "f3t_sem_senha"];

let admin: Client;

async function autentica(role: string, senha: string): Promise<boolean> {
  const url = new URL(process.env.MIGRATOR_DATABASE_URL!);
  url.username = role;
  url.password = senha;
  const c = new Client({ connectionString: url.toString() });
  try {
    await c.connect();
    await c.end();
    return true;
  } catch {
    return false;
  }
}

/**
 * Verificador independente do pg_hba: o hash SCRAM guardado em pg_authid. Com `trust` no pg_hba a
 * autenticação aceita qualquer senha, então só o hash prova se a senha mudou. O teste roda como superusuário.
 */
async function hashDe(role: string): Promise<string | null> {
  const r = await admin.query<{ h: string | null }>(
    "select rolpassword as h from pg_authid where rolname = $1",
    [role],
  );
  return r.rows[0]?.h ?? null;
}

const spec = (name: string, password: string, createIfMissing = true): RoleSpec => ({
  name,
  password,
  createIfMissing,
});

async function limpar() {
  // Nomes sintéticos constantes do módulo (NOMES), nunca entrada externa; DDL não aceita bind em identificador.
  // eslint-disable-next-line sonarjs/sql-queries
  for (const n of NOMES) await admin.query(`drop role if exists ${n}`);
}

describe("bootstrap-roles: nunca troca senha de role existente", () => {
  beforeAll(async () => {
    admin = new Client({ connectionString: process.env.MIGRATOR_DATABASE_URL });
    await admin.connect();
    await limpar();
  });
  afterAll(async () => {
    await limpar();
    await admin.end();
  });

  it("role ausente: é criada com a senha do .env (instalador de ambiente novo)", async () => {
    expect(await syncRole(admin, spec("f3t_app", SENHA_X), false)).toBe("created");
    expect(await autentica("f3t_app", SENHA_X)).toBe(true);
    expect(await hashDe("f3t_app")).toMatch(/^SCRAM-SHA-256\$/);
  });

  it("role existente com senha X + .env com senha Y, duas rodadas: segue autenticando com X", async () => {
    const antes = await hashDe("f3t_app");
    expect(antes).not.toBeNull();
    expect(await syncRole(admin, spec("f3t_app", SENHA_Y), false)).toBe("kept");
    expect(await syncRole(admin, spec("f3t_app", SENHA_Y), false)).toBe("kept");
    expect(await hashDe("f3t_app")).toBe(antes);
    expect(await autentica("f3t_app", SENHA_X)).toBe(true);
  });

  it("role criada por migration sem senha (password null): recebe a senha inicial uma única vez", async () => {
    await admin.query("create role f3t_sem_senha nologin password null");
    expect(await syncRole(admin, spec("f3t_sem_senha", SENHA_X, false), false)).toBe(
      "password-initial",
    );
    expect(await autentica("f3t_sem_senha", SENHA_X)).toBe(true);
    const inicial = await hashDe("f3t_sem_senha");
    expect(inicial).not.toBeNull();
    expect(await syncRole(admin, spec("f3t_sem_senha", SENHA_Y, false), false)).toBe("kept");
    expect(await hashDe("f3t_sem_senha")).toBe(inicial);
    expect(await autentica("f3t_sem_senha", SENHA_X)).toBe(true);
  });

  it("role ausente e não criável (nasce em migration): ignorada, sem erro", async () => {
    expect(await syncRole(admin, spec("f3t_inexistente", SENHA_X, false), false)).toBe("absent");
  });

  it("comando explícito (force): é o ÚNICO caminho que troca a senha", async () => {
    const antes = await hashDe("f3t_app");
    expect(await syncRole(admin, spec("f3t_app", SENHA_Y), true)).toBe("password-forced");
    const depois = await hashDe("f3t_app");
    expect(depois).not.toBeNull();
    expect(depois).not.toBe(antes);
    expect(await autentica("f3t_app", SENHA_Y)).toBe(true);
  });

  it("senha do .env que não conecta: falha nomeando a role, sem repetir a senha", async () => {
    const erro = await assertPasswordWorks(
      process.env.MIGRATOR_DATABASE_URL!,
      spec("f3t_app", SENHA_X),
      () => Promise.reject(new Error("28P01")),
    ).catch((e: Error) => e.message);
    expect(erro).toContain("f3t_app");
    expect(erro).not.toContain(SENHA_X);
  });
});
