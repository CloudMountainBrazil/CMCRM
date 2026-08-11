import { Global, Module } from "@nestjs/common";
import { createDb, createPool } from "db";
import type { Database } from "db";
import type { Kysely } from "kysely";

export const KYSELY_DB = Symbol("KYSELY_DB");
export const KYSELY_BOOTSTRAP_DB = Symbol("KYSELY_BOOTSTRAP_DB");

/**
 * `db` (packages/db) é a fonte única de schema/migrations/RLS (ADR 0002) — este provider
 * só abre o pool de conexão real (role `cmcrm_app`, nunca a `cmcrm_migrator`) e injeta o
 * `Kysely<Database>` no resto da app. Nenhum módulo de negócio consulta o Postgres fora de
 * `withTenant()` (doc 10 §2 item 4).
 *
 * Fase 1 (doc 10 §6, achado novo): `KYSELY_BOOTSTRAP_DB` é um SEGUNDO pool, role
 * `cmcrm_bootstrap` (só INSERT em organizations/users/teams, migration 0003) — existe só
 * porque criar um tenant novo não tem `organization_id` de contexto para `withTenant()`
 * escopar. Usado por UM único caminho (`OrganizationsService.bootstrap`), nunca pelo resto
 * da aplicação — todo o resto continua exclusivamente sob `KYSELY_DB`/`withTenant()`.
 */
@Global()
@Module({
  providers: [
    {
      provide: KYSELY_DB,
      useFactory: (): Kysely<Database> => {
        const connectionString = process.env.APP_DATABASE_URL;
        if (!connectionString)
          throw new Error("APP_DATABASE_URL ausente (copiar .env.example para .env)");
        return createDb(createPool(connectionString, 10));
      },
    },
    {
      provide: KYSELY_BOOTSTRAP_DB,
      useFactory: (): Kysely<Database> => {
        const connectionString = process.env.BOOTSTRAP_DATABASE_URL;
        if (!connectionString)
          throw new Error("BOOTSTRAP_DATABASE_URL ausente (copiar .env.example para .env)");
        return createDb(createPool(connectionString, 2));
      },
    },
  ],
  exports: [KYSELY_DB, KYSELY_BOOTSTRAP_DB],
})
export class DbModule {}
