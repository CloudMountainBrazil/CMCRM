import { Kysely, sql } from "kysely";

/**
 * Fase 5 do doc 14 — dois achados da revisão de segurança dedicada.
 *
 * --- (1) Médio M3: a meta PESSOAL vazava inteira pelo `audit_log` -----------------------------
 * `SalesTargetsService` promete, no próprio cabeçalho, que a meta pessoal é "visível só para ele
 * — nem o gestor, nem o admin", e o serviço cumpre isso: filtro separado na `list()`, e 404 (não
 * 403) em leitura alheia, para a meta não ser nem enumerável.
 *
 * Só que `sales_targets` carrega o trigger genérico `audit_log_capture()` desde a migration 0025,
 * e ele grava `to_jsonb(new)` inteiro. O revisor autenticou-se como `org_admin` e leu, em
 * `GET /audit-log?entityTable=sales_targets`, a linha completa de uma meta pessoal de outro
 * usuário: `source`, `user_id`, `metric_key` e `target_value`.
 *
 * Ou seja: a garantia que justifica o desenho inteiro não existia na prática. Duas saídas
 * possíveis — redigir o ledger, ou corrigir a promessa. **Escolhida a primeira**, porque a
 * promessa é a decisão de produto (D22: "metas pessoais que o próprio usuário define, visíveis
 * só para ele"), e porque o ledger é exportado com o tenant (§4.3 item 9): manter lá o conteúdo
 * de uma meta pessoal espalha o dado para fora do único lugar onde ele deveria estar.
 *
 * O que a auditoria de `sales_targets` precisa responder é **"quem mexeu em meta, e quando"**.
 * Para meta de LIDERANÇA — que é pública dentro do escopo do perfil — nada muda: a linha inteira
 * continua no ledger, porque é dado organizacional e o histórico de quem alterou a quota importa.
 * Para meta PESSOAL, a projeção guarda só `id`, `organization_id`, `user_id`, `source`,
 * `created_at`/`updated_at`: dá para provar que existiu e quem a criou, sem publicar a métrica e
 * o número que a pessoa definiu para si.
 *
 * Mesmo padrão de `audit_log_capture_company_enrichment_fields` (0051) e
 * `audit_log_capture_integration_settings` (0044) — a diferença é que aqui a projeção é
 * **condicional**, decidida linha a linha por `source`.
 *
 * ⚠ O histórico já gravado não é apagado aqui: apagar linha de `audit_log` exige a role
 * `cmcrm_retention` e é operação de expurgo, não de schema (mesma nota da 0051).
 *
 * --- (2) Baixo B2: o `down()` da 0052 era irreversível numa base que usou a cascata ------------
 * A 0052 relaxou o check de alvo para permitir meta da ORGANIZAÇÃO (`user_id` e `team_id` nulos),
 * que é o topo da cascata. O `down()` dela recria o check XOR original — e qualquer linha
 * org-level viola esse check, então o rollback falha com dado real. O revisor mediu **12 linhas**
 * nessa situação no banco de desenvolvimento. O teste de ciclo de vida das migrations não pega
 * porque roda contra banco vazio.
 *
 * Esta migration não conserta o passado da 0052 (uma migration não edita outra), mas registra o
 * fato onde quem for reverter vai olhar: **antes de `migrate:down` até a 0052, apague ou
 * reatribua as metas de organização** (`delete from sales_targets where user_id is null and
 * team_id is null`). O `down()` desta migration faz exatamente isso para as suas próprias
 * mudanças, e o comentário acima é o aviso operacional.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create or replace function audit_log_capture_sales_targets() returns trigger as $$
    declare
      v_org_id uuid;
      v_actor uuid;
      v_request_id text;
      v_trace_id text;
      v_old jsonb;
      v_new jsonb;
    begin
      v_org_id := coalesce(new.organization_id, old.organization_id);
      begin
        v_actor := nullif(current_setting('app.current_actor_user_id', true), '')::uuid;
      exception when others then
        v_actor := null;
      end;
      v_request_id := nullif(current_setting('app.current_request_id', true), '');
      v_trace_id := nullif(current_setting('app.current_trace_id', true), '');

      -- Meta pessoal: só o esqueleto. Meta de liderança: linha inteira, como sempre foi.
      if tg_op = 'INSERT' then
        v_old := null;
      elsif old.source = 'pessoal' then
        v_old := jsonb_build_object(
          'id', old.id, 'organization_id', old.organization_id, 'user_id', old.user_id,
          'source', old.source, 'created_at', old.created_at, 'updated_at', old.updated_at);
      else
        v_old := to_jsonb(old);
      end if;

      if tg_op = 'DELETE' then
        v_new := null;
      elsif new.source = 'pessoal' then
        v_new := jsonb_build_object(
          'id', new.id, 'organization_id', new.organization_id, 'user_id', new.user_id,
          'source', new.source, 'created_at', new.created_at, 'updated_at', new.updated_at);
      else
        v_new := to_jsonb(new);
      end if;

      insert into audit_log (organization_id, actor_user_id, action, entity_table, entity_id, changes, request_id, trace_id)
      values (
        v_org_id, v_actor, lower(tg_op), tg_table_name, coalesce(new.id, old.id),
        jsonb_build_object('old', v_old, 'new', v_new), v_request_id, v_trace_id
      );
      return coalesce(new, old);
    end;
    $$ language plpgsql
  `.execute(db);

  await sql`drop trigger if exists audit_sales_targets on sales_targets`.execute(db);
  await sql`
    create trigger audit_sales_targets
      after insert or update or delete on sales_targets
      for each row execute function audit_log_capture_sales_targets()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop trigger if exists audit_sales_targets on sales_targets`.execute(db);
  await sql`
    create trigger audit_sales_targets
      after insert or update or delete on sales_targets
      for each row execute function audit_log_capture()
  `.execute(db);
  await sql`drop function if exists audit_log_capture_sales_targets()`.execute(db);
}
