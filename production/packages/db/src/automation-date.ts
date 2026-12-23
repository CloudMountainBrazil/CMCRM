/**
 * "Quando chegar a data": o registro vence no dia `data do campo + deslocamento` (negativo = antes).
 * A varredura de hora em hora (`infra/temporal`) enfileira em `automation_runs`; o executor é o de
 * sempre. Mora em `db` porque o "Testar" da API conta com a mesma consulta.
 */
import { sql, type Transaction } from "kysely";
import {
  diaNoFuso,
  evaluateAutomationCondition,
  somarDias,
  type AutomationCondition,
} from "./automation-condition.js";
import {
  buildAutomationSnapshot,
  CAMPOS_DE_DATA_NATIVOS,
  readNativeFields,
  TABELA_DA_AUTOMACAO,
} from "./automation-snapshot.js";
import type { EntidadeDaTarefa } from "./automation-task.js";
import type { Database } from "./types.js";

/** Dias de queda que a varredura recupera. */
export const DIAS_RECUPERADOS = 3;
/** Teto de disparos por regra em uma varredura; o resto entra na seguinte. */
export const LIMITE_POR_REGRA_NA_VARREDURA = 50;

export interface AlvoDeData {
  entityType: EntidadeDaTarefa;
  /** Data nativa do registro ou `custom:<id>` de um campo personalizado do tipo data. */
  field: string;
}

export interface RegraDeData extends AlvoDeData {
  id: string;
  offsetDays: number;
  condition: AutomationCondition | null;
  /** Desde quando a regra está ligada com este campo e prazo; nada vence antes deste dia. */
  activatedAt: Date;
}

const idDoCampo = (field: string): string | null =>
  field.startsWith("custom:") ? field.slice("custom:".length) : null;

/**
 * Registros vivos cuja data está entre `de` e `ate`, da mais antiga à mais nova. Com `semRegra`,
 * ficam de fora os que essa regra já disparou para o mesmo valor de data. Arquivado (ou negócio
 * excluído) não entra, como nos outros gatilhos; ganho e perdido entram, também como neles.
 */
export async function registrosComData(
  trx: Transaction<Database>,
  alvo: AlvoDeData,
  de: string,
  ate: string,
  semRegra?: string,
): Promise<{ id: string; data: string }[]> {
  const { entityType, field } = alvo;
  const tabela = sql.table(TABELA_DA_AUTOMACAO[entityType]);
  const vivo =
    entityType === "opportunity" ? sql`e.deleted_at is null` : sql`e.archived_at is null`;
  const personalizado = idDoCampo(field);
  if (!personalizado && !CAMPOS_DE_DATA_NATIVOS[entityType].includes(field)) return [];
  const coluna = personalizado ? sql.ref("v.value_date") : sql.ref(`e.${field}`);
  const origem = personalizado
    ? sql`${tabela} as e
        join custom_field_values as v on v.entity_id = e.id
        join custom_field_definitions as d on d.id = v.field_definition_id
          and d.id = ${personalizado} and d.entity_type = ${entityType}
          and d.field_type = 'date' and d.deleted_at is null`
    : sql`${tabela} as e`;
  const jaDisparou = semRegra
    ? sql`and not exists (
        select 1 from automation_runs r
        where r.idempotency_key =
          ${`${semRegra}:${entityType}:`}::text || e.id::text
          || ${`:chegar_data:${field}:`}::text || ${coluna}::text
      )`
    : sql``;
  const { rows } = await sql<{ id: string; data: string }>`
    select e.id as id, ${coluna}::text as data
    from ${origem}
    where ${vivo} and ${coluna} between ${de}::date and ${ate}::date ${jaDisparou}
    order by ${coluna}, e.id
  `.execute(trx);
  return rows;
}

/** O SE, reavaliado agora sobre o registro. Etapa e situação entram, como no "mudar de etapa". */
export async function passaNaCondicaoDeData(
  trx: Transaction<Database>,
  entityType: EntidadeDaTarefa,
  entityId: string,
  condition: AutomationCondition | null,
  hoje: string,
): Promise<boolean> {
  if (condition === null) return true;
  const nativos = await readNativeFields(trx, entityType, entityId);
  if (!nativos) return false;
  if (entityType === "opportunity") {
    Object.assign(
      nativos,
      await trx
        .selectFrom("opportunities")
        .select(["stage_id", "status"])
        .where("id", "=", entityId)
        .executeTakeFirstOrThrow(),
    );
  }
  const retrato = await buildAutomationSnapshot(trx, entityType, entityId, nativos);
  return evaluateAutomationCondition(condition, retrato, hoje);
}

/**
 * Enfileira o que venceu para uma regra. Chame dentro de `withTenant`. A trava por regra faz dois
 * disparos simultâneos virarem um depois do outro; o índice único de `idempotency_key` (regra,
 * registro, campo, data) é o que impede repetir.
 */
export async function enfileirarPorData(
  trx: Transaction<Database>,
  organizationId: string,
  regra: RegraDeData,
  fuso: string,
  agora: Date,
): Promise<number> {
  const trava = `automacao-data:${regra.id}`;
  await sql`select pg_advisory_xact_lock(hashtextextended(${trava}, 0))`.execute(trx);
  const hoje = diaNoFuso(agora, fuso);
  const ativacao = diaNoFuso(regra.activatedAt, fuso);
  const recuo = somarDias(hoje, -DIAS_RECUPERADOS);
  const primeiroDia = recuo > ativacao ? recuo : ativacao;
  const candidatos = await registrosComData(
    trx,
    regra,
    somarDias(primeiroDia, -regra.offsetDays),
    somarDias(hoje, -regra.offsetDays),
    regra.id,
  );
  let enfileirados = 0;
  for (const { id, data } of candidatos) {
    if (enfileirados >= LIMITE_POR_REGRA_NA_VARREDURA) break;
    if (!(await passaNaCondicaoDeData(trx, regra.entityType, id, regra.condition, hoje))) continue;
    const gravado = await trx
      .insertInto("automation_runs")
      .values({
        organization_id: organizationId,
        rule_id: regra.id,
        entity_type: regra.entityType,
        entity_id: id,
        trigger_event: `${regra.entityType}.date_reached:${regra.field}:${data}`,
        idempotency_key: `${regra.id}:${regra.entityType}:${id}:chegar_data:${regra.field}:${data}`,
        status: "pendente",
      })
      .onConflict((oc) => oc.column("idempotency_key").doNothing())
      .executeTakeFirst();
    enfileirados += Number(gravado.numInsertedOrUpdatedRows ?? 0);
  }
  return enfileirados;
}

/** "Testar": quantos registros vencem hoje e passam no SE, se a regra estivesse ligada. */
export async function contarQuePegariaHoje(
  trx: Transaction<Database>,
  alvo: AlvoDeData & { offsetDays: number; condition: AutomationCondition | null },
  fuso: string,
  agora: Date = new Date(),
): Promise<number> {
  const hoje = diaNoFuso(agora, fuso);
  const data = somarDias(hoje, -alvo.offsetDays);
  let total = 0;
  for (const { id } of await registrosComData(trx, alvo, data, data)) {
    if (await passaNaCondicaoDeData(trx, alvo.entityType, id, alvo.condition, hoje)) total += 1;
  }
  return total;
}
