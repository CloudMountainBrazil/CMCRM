// Esteira: gera SQL a partir de migrações Kysely (.ts) para o squawk ler.
// uso: tsx esteira_migracoes_sql.mjs SAIDA arq1.ts arq2.ts ...
// Cada migração roda up(db) contra um Kysely com driver FALSO (nada toca banco); o SQL emitido é gravado.
// Limite: é o SQL do caminho "banco vazio"; migração que ramifica por dado lido pode divergir do real.
// Falha fechada: migração que não vira SQL sai com código 1 (scanner que não rodou = falha).
import { Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler, DummyDriver } from "kysely";
import { writeFileSync, mkdirSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [saida, ...arquivos] = process.argv.slice(2);
if (!saida || arquivos.length === 0) {
  console.log("uso: esteira_migracoes_sql.mjs SAIDA arq.ts [...]");
  process.exit(2);
}
mkdirSync(saida, { recursive: true });
let falha = 0;
for (const arq of arquivos) {
  const stmts = [];
  const db = new Kysely({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (d) => new PostgresIntrospector(d),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    log: (e) => { if (e.level === "query") stmts.push(e.query.sql.trim().replace(/;?$/, ";")); },
  });
  try {
    const m = await import(pathToFileURL(resolve(arq)).href);
    if (typeof m.up !== "function") throw new Error("migração sem função up exportada");
    await m.up(db);
    // O Migrator do Kysely roda as migrações numa transação (Postgres). Sem `begin`/`commit` aqui o
    // squawk julgaria cada comando como solto, que não é o que executa.
    const corpo = ["begin;", ...stmts, "commit;"].join("\n") + "\n";
    writeFileSync(`${saida}/${basename(arq, ".ts")}.sql`, corpo);
  } catch (e) {
    falha++;
    console.log("FALHA", basename(arq), String(e && e.message).slice(0, 160));
  }
}
if (falha) process.exit(1);
console.log(`SQL gerado de ${arquivos.length - falha} migração(ões) em ${saida}`);
