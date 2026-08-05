import { Global, Module } from "@nestjs/common";
import { createDb, createPool } from "db";
import type { Database } from "db";
import type { Kysely } from "kysely";

export const KYSELY_DB = Symbol("KYSELY_DB");

/**
 * `db` (packages/db) é a fonte única de schema/migrations/RLS (ADR 0002) — este provider
 * só abre o pool de conexão real (role `cmcrm_app`, nunca a `cmcrm_migrator`) e injeta o
 * `Kysely<Database>` no resto da app. Nenhum módulo de negócio consulta o Postgres fora de
 * `withTenant()` (doc 10 §2 item 4).
 */
@Global()
@Module({
  providers: [
    {
      provide: KYSELY_DB,
      useFactory: (): Kysely<Database> => {
        const connectionString = process.env.APP_DATABASE_URL;
        if (!connectionString) throw new Error("APP_DATABASE_URL ausente (copiar .env.example para .env)");
        return createDb(createPool(connectionString, 10));
      },
    },
  ],
  exports: [KYSELY_DB],
})
export class DbModule {}
