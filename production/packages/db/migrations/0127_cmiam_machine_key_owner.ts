import { sql, type Kysely } from "kysely";

/**
 * F3 do CMIaM, M2-4 (19/11/2026) — `cmiam_machine_key_owner(kid)`: em que organização mora uma
 * chave de máquina, para a API devolver `403 TENANT_MISMATCH` (doc 03 §3, passo 3 e §9) em vez do
 * `401 TOKEN_INVALID` que o escopo por RLS produzia.
 *
 * ## O problema
 * `iam_machine_key` tem RLS por `current_org_id()`. O verificador só sabe de onde procurar o `kid`
 * pelo `organization_id` do payload, que ainda não foi verificado. Chave de OUTRO tenant, ou token
 * que afirma outro tenant, não aparece naquele escopo, e a diferença entre "não existe" (401) e
 * "existe, mas em outro tenant" (403) se perdia.
 *
 * ## O que a função faz, e só isso
 * Recebe o `kid` e devolve até DUAS linhas `(organization_id, key_class)` das chaves NÃO revogadas
 * com aquele `kid`. Nada de chave pública, janela de validade, emissor ou quem cadastrou. Duas, e
 * não uma, para a API reconhecer o `kid` repetido entre organizações (a PK é `(organization_id,
 * kid)`) e tratá-lo como ambíguo, sem escolher um dono ao acaso.
 *
 * Quem chama usa o resultado só para abrir `withTenant` na organização indicada e ler a chave por
 * lá, pela RLS de sempre. Depois disso o SDK confere a assinatura ANTES do passo 3: o 403 só sai
 * para quem prova ter a chave privada, e `kid` qualquer ou assinatura inválida continua em 401.
 *
 * ## Por que `SECURITY DEFINER`, e os cuidados
 * A tabela tem RLS FORÇADA, que vale até para o dono. A função só enxerga as linhas de todas as
 * organizações se o DONO tiver `BYPASSRLS` (ou for superusuário): a migration confere isso e
 * FALHA se não tiver, em vez de criar uma função que devolve sempre vazio. O dono é quem roda a
 * migration, fixado por `alter function ... owner to current_user`.
 *
 * - `search_path = pg_catalog, pg_temp`: nenhum objeto de usuário no caminho; a tabela vai
 *   qualificada como `public.iam_machine_key`.
 * - `EXECUTE` revogado de `PUBLIC` e concedido SÓ a `cmcrm_app`, o papel da API.
 * - `STABLE`, `LANGUAGE sql`, sem SQL dinâmico: o único parâmetro entra como valor.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    do $$
    begin
      if not exists (
        select 1 from pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
      ) then
        raise exception 'cmiam_machine_key_owner precisa de dono com BYPASSRLS ou superusuario (current_user=%)', current_user;
      end if;
    end
    $$
  `.execute(db);
  await sql`
    create function public.cmiam_machine_key_owner(p_kid text)
    returns table (organization_id uuid, key_class text)
    language sql
    stable
    security definer
    set search_path = pg_catalog, pg_temp
    as $$
      select k.organization_id, k.key_class
        from public.iam_machine_key k
       where k.kid = p_kid
         and k.revoked_at is null
       order by k.organization_id
       limit 2
    $$
  `.execute(db);
  await sql`alter function public.cmiam_machine_key_owner(text) owner to current_user`.execute(db);
  await sql`revoke all on function public.cmiam_machine_key_owner(text) from public`.execute(db);
  await sql`grant execute on function public.cmiam_machine_key_owner(text) to cmcrm_app`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop function if exists public.cmiam_machine_key_owner(text)`.execute(db);
}
