import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syncRole, type RoleSpec } from "../scripts/roles-sync.js";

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
  });

  it("role existente com senha X + .env com senha Y, duas rodadas: segue autenticando com X", async () => {
    expect(await syncRole(admin, spec("f3t_app", SENHA_Y), false)).toBe("kept");
    expect(await syncRole(admin, spec("f3t_app", SENHA_Y), false)).toBe("kept");
    expect(await autentica("f3t_app", SENHA_X)).toBe(true);
    expect(await autentica("f3t_app", SENHA_Y)).toBe(false);
  });

  it("role criada por migration sem senha (password null): recebe a senha inicial uma única vez", async () => {
    await admin.query("create role f3t_sem_senha nologin password null");
    expect(await syncRole(admin, spec("f3t_sem_senha", SENHA_X, false), false)).toBe(
      "password-initial",
    );
    expect(await autentica("f3t_sem_senha", SENHA_X)).toBe(true);
    expect(await syncRole(admin, spec("f3t_sem_senha", SENHA_Y, false), false)).toBe("kept");
    expect(await autentica("f3t_sem_senha", SENHA_X)).toBe(true);
  });

  it("role ausente e não criável (nasce em migration): ignorada, sem erro", async () => {
    expect(await syncRole(admin, spec("f3t_inexistente", SENHA_X, false), false)).toBe("absent");
  });

  it("comando explícito (force): é o ÚNICO caminho que troca a senha", async () => {
    expect(await syncRole(admin, spec("f3t_app", SENHA_Y), true)).toBe("password-forced");
    expect(await autentica("f3t_app", SENHA_Y)).toBe(true);
    expect(await autentica("f3t_app", SENHA_X)).toBe(false);
  });
});
