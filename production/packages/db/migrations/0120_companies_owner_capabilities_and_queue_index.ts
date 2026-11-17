import { sql, type Kysely } from "kysely";

/**
 * Obra 1 (dono da conta) — decisão do dono de 16/11/2026, caminho (a): duas permissões novas na
 * matriz de perfis que já existe (`permission_profiles.capabilities`, migration 0036), em vez de
 * tabela/tela de configuração própria.
 *
 *  - `companies.owner.reassign` — trocar ou limpar o responsável de uma conta que JÁ tem
 *    responsável.
 *  - `companies.owner.queue` — ver e atender a fila de contas sem responsável (D3: "sem dono" é
 *    `companies.owner_user_id IS NULL`).
 *
 * **Backfill por capacidade, não por slug** (mesmo molde da 0045): hoje qualquer perfil com
 * `business.write` troca o dono da conta, e a migration copia exatamente esse comportamento para
 * `reassign` — em perfil de sistema ou personalizado, para ninguém perder o que já podia.
 * `queue` é nova (o card não existe ainda), então só entra nos perfis de SISTEMA executivo,
 * gestor e diretor (D1: o diretor ganha por padrão); pré-vendas, visualizador e perfis
 * personalizados ficam sem — o administrador liga na matriz se quiser.
 *
 * **Idempotente e não destrutivo**: `where not capabilities ? 'chave'` só acrescenta onde falta;
 * um perfil de sistema que o administrador já editou mantém o que tem, e rodar duas vezes não
 * duplica chave. `SYSTEM_PROFILE_SEEDS` leva as mesmas chaves, para organização nova nascer igual
 * à migrada.
 *
 * O índice parcial serve a consulta do contador/painel (`owner_user_id is null and archived_at is
 * null order by created_at desc limit 5`); molde da 0116 (`companies_not_archived_idx`).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create index if not exists companies_sem_dono_idx on companies (organization_id, created_at desc)
    where owner_user_id is null and archived_at is null
  `.execute(db);

  await sql`
    update permission_profiles
       set capabilities = capabilities || '["companies.owner.reassign"]'::jsonb
     where capabilities ? 'business.write'
       and not capabilities ? 'companies.owner.reassign'
  `.execute(db);

  await sql`
    update permission_profiles
       set capabilities = capabilities || '["companies.owner.queue"]'::jsonb
     where is_system
       and slug in ('executivo-comercial', 'gestor-comercial', 'diretor-comercial')
       and not capabilities ? 'companies.owner.queue'
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists companies_sem_dono_idx`.execute(db);
  await sql`
    update permission_profiles
       set capabilities = capabilities - 'companies.owner.reassign' - 'companies.owner.queue'
     where capabilities ? 'companies.owner.reassign' or capabilities ? 'companies.owner.queue'
  `.execute(db);
}
