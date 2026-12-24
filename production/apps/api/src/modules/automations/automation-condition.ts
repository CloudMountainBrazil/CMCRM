/** O avaliador vive em `db`: a API (gancho e teste) e o worker (varredura de data) usam o mesmo. */
export {
  AUTOMATION_CONDITION_OPS,
  CUSTOM_FIELD_CONDITION_FIELD_PATTERN,
  MAXIMO_DE_DIAS,
  avaliarPorNo,
  collectCustomFieldConditionIds,
  condicaoBemFormada,
  diaNoFuso,
  evaluateAutomationCondition,
  isCustomFieldConditionField,
} from "db";
export type {
  AutomationCondition,
  AutomationConditionAll,
  AutomationConditionAny,
  AutomationConditionClause,
  AutomationConditionOp,
  ResultadoDaCondicao,
} from "db";
