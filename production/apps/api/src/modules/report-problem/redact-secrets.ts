/**
 * Redação de segredo do relato de problema (B4a, PEÇA 1) — a peça que não se corta. Aplicada a
 * tudo que sai da instalação rumo ao CMSaaS: a descrição digitada e o contexto do front.
 *
 * A regra é a ÚNICA do produto (`packages/integrations-security/src/redaction.ts`), a mesma dos
 * registros; aqui só ficam os nomes que o relato já usava.
 */
export {
  redactText as redactFreeText,
  redactData as redactStructuredFields,
} from "integrations-security";
