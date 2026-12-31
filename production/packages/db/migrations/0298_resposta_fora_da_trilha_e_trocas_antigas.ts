import { sql, type Kysely } from "kysely";

/**
 * 1. A resposta dada ao titular (texto livre) e os motivos de encerramento antigos deixam de ser
 *    copiados para a trilha: `audit_omitir_pessoais` passa a aceitar caminho com ponto. O que já
 *    está na trilha fica como está (ela não se reescreve).
 * 2. Troca de texto aberta antes da 0297 não tinha `reocultar` nem termos guardados: continuar
 *    gravava o valor antigo na trilha e nada o ocultava. Os dois saem agora do `spec`.
 */
const COLUNAS = ["subject_label", "notes"];
const CAMINHOS = [
  "result.entrega.resposta",
  "result.encerramento.motivo",
  "result.encerradoSemConferir.motivo",
];

const funcaoDeOmitir = (corpo: string) => `
  create or replace function audit_omitir_pessoais(j jsonb, chaves text[]) returns jsonb as $$
  declare k text; r jsonb := j;
  begin
    if j is null or jsonb_typeof(j) <> 'object' then return j; end if;
    foreach k in array chaves loop
      ${corpo}
    end loop;
    return r;
  end;
  $$ language plpgsql immutable`;

async function gatilho(db: Kysely<unknown>, colunas: string[]): Promise<void> {
  await sql`drop trigger audit_data_subject_requests on data_subject_requests`.execute(db);
  const argumentos = colunas.map((c) => `'${c}'`).join(", ");
  await sql
    .raw(
      `create trigger audit_data_subject_requests after insert or update or delete
       on data_subject_requests for each row
       execute function audit_log_capture_omit(${argumentos})`,
    )
    .execute(db);
}

/** Exportada para o teste. As políticas valem só dentro da transação da migração. */
export async function completarTrocasAntigas(db: Kysely<unknown>): Promise<void> {
  for (const tabela of ["erasure_text_jobs", "erasure_mask_terms"]) {
    await sql
      .raw(
        `create policy ${tabela}_migration_0298 on ${tabela} to current_user
         using (true) with check (true)`,
      )
      .execute(db);
  }
  await sql`
    insert into erasure_mask_terms as m (organization_id, subject_id, contains, exact, phones)
    select j.organization_id, j.subject_id,
      array(select lower(btrim(x)) from jsonb_array_elements_text(
              coalesce(j.spec->'emails', '[]') || coalesce(j.spec->'names', '[]')) x
             where length(btrim(x)) >= 5 and (x like '%@%' or btrim(x) like '% %')),
      array(select lower(btrim(x)) from jsonb_array_elements_text(coalesce(j.spec->'names', '[]')) x
             where btrim(x) <> '' and btrim(x) not like '% %'),
      array(select distinct right(regexp_replace(x, '[^0-9]', '', 'g'), 9)
              from jsonb_array_elements_text(coalesce(j.spec->'phones', '[]')) x
             where length(regexp_replace(x, '[^0-9]', '', 'g')) >= 8)
    from erasure_text_jobs j
    where j.spec is not null and not (j.state ? 'reocultar')
    on conflict (organization_id, subject_id) do nothing`.execute(db);
  await sql`
    update erasure_text_jobs j
    set state = j.state || jsonb_build_object('reocultar', p.purga)
      -- a troca que ainda não parou oculta ao terminar; a parada, ao ser continuada
      || case when j.status <> 'incompleto' and not (j.state ? 'purga')
              then jsonb_build_object('purga', p.purga) else '{}'::jsonb end
    from (
      select id, jsonb_build_object('entityIds', jsonb_build_array(subject_id))
        || case when subject_kind = 'usuario'
                then jsonb_build_object('localUserIds', jsonb_build_array(subject_id),
                                        'keepActions', jsonb_build_array('cmiam.user.erase'))
                else '{}'::jsonb end as purga
      from erasure_text_jobs
    ) p
    where p.id = j.id and j.spec is not null and not (j.state ? 'reocultar')`.execute(db);
  for (const tabela of ["erasure_text_jobs", "erasure_mask_terms"]) {
    await sql.raw(`drop policy ${tabela}_migration_0298 on ${tabela}`).execute(db);
  }
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql
    .raw(
      funcaoDeOmitir(`if jsonb_typeof(r #> string_to_array(k, '.')) <> 'null' then
        r := jsonb_set(r, string_to_array(k, '.'), to_jsonb('[omitido]'::text), false);
      end if;`),
    )
    .execute(db);
  await gatilho(db, [...COLUNAS, ...CAMINHOS]);
  await completarTrocasAntigas(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await gatilho(db, COLUNAS);
  await sql
    .raw(
      funcaoDeOmitir(`if r ? k and jsonb_typeof(r->k) <> 'null' then
        r := jsonb_set(r, array[k], to_jsonb('[omitido]'::text), false);
      end if;`),
    )
    .execute(db);
}
