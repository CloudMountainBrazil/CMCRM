import { Kysely, sql } from "kysely";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5) — backfill do perfil de sistema **"Diretor
 * Comercial"** em toda organização existente.
 *
 * Por que uma migration e não só o seed: `PermissionProfilesService.insertSystemProfiles()` só
 * roda no bootstrap de uma organização NOVA (`POST /organizations/bootstrap`). Adicionar a
 * quinta entrada em `SYSTEM_PROFILE_SEEDS` atende quem nascer daqui em diante e **não atende
 * nenhuma das organizações já existentes** — que ficariam com a faixa de alçada de exceção
 * (`approval_tiers` nível 3, migration 0042) exigindo uma capacidade que nenhum perfil da
 * organização possui. Isso reintroduziria exatamente o defeito do §4.3 item 5: uma faixa de
 * aprovação que ninguém pode decidir.
 *
 * O que este perfil resolve, em uma frase: `org_admin` passa sempre (papel estrutural), mas
 * depender do administrador da instalação para aprovar desconto comercial é contorno, não
 * modelo de alçada.
 *
 * **Idempotente e não destrutivo**: `on conflict do nothing` sobre
 * `permission_profiles_org_slug_key`. Uma organização que já tenha um perfil com o slug
 * `diretor-comercial` (criado à mão antes desta migration) é deixada em paz — inclusive porque
 * sobrescrever as capacidades de um perfil que alguém já configurou seria pior que não fazer
 * nada.
 *
 * **Ninguém é atribuído a ele automaticamente.** O perfil passa a existir e a estar disponível
 * na tela de usuários; quem recebe a alçada de exceção é decisão do administrador de cada
 * organização, não de uma migration. Enquanto ninguém for atribuído, a faixa de exceção segue
 * decidível apenas por `org_admin` — que é estritamente melhor que o estado anterior (ninguém).
 */
const CAPABILITIES = [
  "business.write",
  "reports.view",
  "sales_targets.write",
  "approvals.decide",
  "approvals.decide.exception",
];

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    insert into permission_profiles (organization_id, slug, name, job_role, capabilities, is_system)
    select o.id, 'diretor-comercial', 'Diretor Comercial', 'Diretor',
           ${JSON.stringify(CAPABILITIES)}::jsonb, true
      from organizations o
    on conflict (organization_id, slug) do nothing
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  /**
   * Só remove o perfil onde ele continua sendo o que esta migration criou: de sistema e **sem
   * nenhum usuário atribuído**. Apagar um perfil em uso deixaria `users.permission_profile_id`
   * apontando para nada (a FK recusaria, abortando o rollback inteiro) e, pior, tiraria acesso
   * de gente que o administrador colocou ali de propósito.
   */
  await sql`
    delete from permission_profiles p
     where p.slug = 'diretor-comercial'
       and p.is_system
       and not exists (select 1 from users u where u.permission_profile_id = p.id)
  `.execute(db);
}
